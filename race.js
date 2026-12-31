// Race mode: up to four tanks. Friends join with a room code, and bots take any empty places.
// Friends' browsers talk to each other directly (PeerJS); a free public server only introduces them.

// ---------- Things to tweak ----------
const RACE_LENGTH = 3000;
const LIVES = 15;                      // ramming, shells, mines and traps each cost one
const SAFE_TIME = 1.2;                 // seconds you can't be hurt again after losing a life
const BOT_RELOAD = [4, 9];             // seconds between a bot's shots (shortest, longest)
const RAM_TIME = 3;                    // seconds before you can hurt the same tank by ramming it again
const ROW_GAP = 55;                    // distance between things on the track
const BOOST_SPEED = 78;
const PAD_BOOST = 1.3;                 // seconds of boost from a boost pad
const TRICK_BOOST = .7;                // seconds of boost from finishing a trick
const BOT_SKILL = [.95, .98, 1.01];    // how fast each bot drives (1 = the same as you holding W)
const BOT_MISTAKES = .18;              // how often a bot doesn't look where it's going
const RACERS = [
  { name: 'Green', color: null }, { name: 'Red', color: 0xd8412f },
  { name: 'Blue', color: 0x2f7fb8 }, { name: 'Yellow', color: 0xffc93c },
];
const GRID = [-9, -3, 3, 9];
const ROOM_PREFIX = 'motorway-nightmare-';

let R = null;      // the race being driven
let room = null;   // the online room we're in: { host, code, peer, slot, players, conns or conn }
let bestTime = 0;
try { bestTime = +localStorage.getItem('mn-best-race') || 0; } catch {}

const ordinal = n => ['1st', '2nd', '3rd', '4th'][n - 1];
const clock = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

// Everyone builds the same track from the same seed, so it doesn't have to be sent
function seeded(seed) {
  return () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// ---------- Track ----------
function planRace(seed) {
  const rng = seeded(seed), one = a => a[Math.floor(rng() * a.length)], items = [];
  const danger = () => rng() < .5 ? 'mine' : 'trap';
  for (let d = 110; d < RACE_LENGTH - 90; d += ROW_GAP) {
    const roll = rng(), x = one([-8, 0, 8]), others = [-8, 0, 8].filter(o => o !== x);
    if (roll < .35) {
      const side = rng() < .5 ? 0 : 1;
      items.push({ d, kind: 'ramp', size: one(['small', 'small', 'medium', 'medium', 'big']), x }, { d, kind: danger(), x: others[side] });
      if (rng() < .7) items.push({ d, kind: 'fuel', x: others[1 - side] });
    } else if (roll < .65) {
      items.push({ d, kind: 'boost', x }, ...others.map(x => ({ d, kind: danger(), x })));
    } else {
      const spots = [-10, -6, -2, 2, 6, 10];
      for (let i = 0; i < 3; i++) items.push({ d, kind: danger(), x: spots.splice(Math.floor(rng() * spots.length), 1)[0] });
    }
  }
  items.push({ d: RACE_LENGTH, kind: 'finish' });
  return items;
}
function buildRace() {
  while (R.next < R.items.length && R.items[R.next].d - S.dist < -FAR) {
    const { d, kind, x, size } = R.items[R.next++], z = S.dist - d;
    if (kind === 'ramp') addRamp(size, x, z);
    else if (kind === 'boost') addPad(x, z);
    else if (kind === 'fuel') addFuel(x, z);
    else if (kind === 'mine') addMine(x, z);
    else if (kind === 'trap') addTrap(x, z);
    else addFinish(z);
  }
}
function addPad(x, z) {
  const mesh = new THREE.Group();
  part(mesh, BOX, 0x2f7fb8, 6, .06, 7, 0, .03, 0);
  for (const a of [-2, 0, 2]) for (const s of [-1, 1]) part(mesh, BOX, 0xffe04a, 2.6, .06, .6, s, .08, a).rotation.y = -s * .6;
  mesh.position.set(x, 0, z);
  scene.add(mesh); mines.push({ mesh, pad: true });
}
function addFinish(z) {
  const mesh = new THREE.Group();
  for (const s of [-1, 1]) part(mesh, BOX, 0xd8261a, 1.2, 13, 1.2, s * 15, 6.5, 0);
  for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) {
    const color = (i + j) % 2 ? 0x1d1b1a : 0xfff4df;
    part(mesh, BOX, color, 2, 1.6, .8, -15 + i * 2, 11 + j * 1.6, 0);
    if (i > 1 && i < 14) part(mesh, BOX, color, 2, .04, 2, -15 + i * 2, .03, j * 2);
  }
  mesh.position.z = z;
  scene.add(mesh); mines.push({ mesh, finish: true });
}

// ---------- Bots ----------
// Bots are driven live by whoever made the room (or by you, when you play alone)
function driveBot(r, dt) {
  if (r.out !== null) return;
  if (r.d > RACE_LENGTH + 60) { r.v = 0; return; }
  const target = r.boost > 0 ? BOOST_SPEED : 48.3 * r.skill;
  r.v += (target - r.v) * Math.min(1, dt * (r.boost > 0 ? 5 : 1.6));
  r.boost -= dt; r.d += r.v * dt; r.reload -= dt; r.chase -= dt;
  while (r.row < R.rows.length && R.rows[r.row][0].d < r.d - 4) r.row++;
  const row = R.rows[r.row];
  if (row && r.planned !== r.row && row[0].d - r.d < 60) {   // choose a way through the next row
    r.planned = r.row;
    if (Math.random() > BOT_MISTAKES) {
      let bestCost = Infinity;
      for (let c = -10; c <= 10; c++) {
        let cost = Math.abs(c - r.x) + Math.random();
        for (const i of row) {
          const off = Math.abs(i.x - c);
          if ((i.kind === 'mine' || i.kind === 'trap') && off < 3.4) cost += 100;
          if (i.kind === 'boost' && off < 2.5) cost -= 14;
          if (i.kind === 'ramp' && off < 3) cost -= 4;
          if (i.kind === 'fuel' && off < 2.5) cost -= 8;
        }
        if (cost < bestCost) { bestCost = cost; r.goal = c; }
      }
    }
  }
  for (const o of R.racers) {   // swerve into tanks alongside, and shoot tanks ahead
    if (o === r || !racing(o) || R.clock < 3) continue;
    const ahead = o.d - r.d, off = Math.abs(o.x - r.x);
    if (Math.abs(ahead) < 5 && off < 8 && r.chase < -4 && Math.random() < dt * .3) { r.chase = .6; r.chaseX = o.x; }
    if (ahead > 10 && ahead < 70 && off < 2 && r.y < 1 && o.y < 2 && r.reload <= 0) { r.reload = rand(...BOT_RELOAD); raceFire(r); }
  }
  const goal = r.chase > 0 ? r.chaseX : r.goal;
  r.vx += (Math.max(-19, Math.min(19, (goal - r.x) * 5)) - r.vx) * Math.min(1, dt * 9);
  r.x = Math.max(-11, Math.min(11, r.x + r.vx * dt));
  if (r.air) { r.vy -= GRAVITY * dt; r.y += r.vy * dt; if (r.y <= 0) { r.y = 0; r.air = false; } }
  else if (row) for (const i of row) {
    const off = Math.abs(i.x - r.x), along = r.d - i.d;
    if (i.kind === 'ramp' && off < 4.5 && along > 0 && along < 5) { r.air = true; r.vy = RAMPS[i.size].power; r.y = 2; }
    else if (i.kind === 'boost' && off < 3.7 && Math.abs(along) < 4) r.boost = PAD_BOOST;
    else if (i.kind === 'fuel' && off < 3 && Math.abs(along) < 4 && !r.hits.has(i)) { r.hits.add(i); r.boost = FUEL_EACH; }   // bots use it straight away
    else if ((i.kind === 'mine' || i.kind === 'trap') && off < 2.7 && Math.abs(along) < 3.6 && !r.hits.has(i)) { r.hits.add(i); r.v *= .45; loseLife(r, 'danger', 0); }
  }
  if (r.finish === null && r.d >= RACE_LENGTH) r.finish = R.clock;
}

// ---------- Hitting each other ----------
const racing = r => r.finish === null && r.out === null && !away(r);
const ours = r => r.kind === 'me' || (r.kind === 'bot' && R.driveBots);   // does this computer decide what happens to it?
function readMe() { Object.assign(R.me, { d: S.dist, x: S.x, y: S.y, v: S.speed, vx: S.vx }); }

function loseLife(r, how, push) {   // push = which way it gets knocked, -1 or 1
  if (!racing(r) || r.safe > 0 || R.clock < 0) return;
  r.lives--; r.safe = SAFE_TIME;
  const slow = { shot: .5, ram: .8, danger: 1 }[how];
  if (r.kind === 'me') {
    S.speed *= slow; S.vx += push * 24; S.boost = 0; shake = 1.4;
    popup(`Hit! ${r.lives} ${r.lives === 1 ? 'life' : 'lives'} left`, new THREE.Vector3(S.x, S.y + 4, 0), true);
    boom(800, .6, .9);
    if (r.lives <= 0) { r.out = R.clock; explode(r); raceOver(); }
  } else {
    r.v *= slow; r.vx += push * 24; r.boost = 0;
    sparks(r);
    if (r.lives <= 0) { r.out = R.clock; explode(r); }
  }
  drawLives(r);
}
function hit(r, how, push) {   // one of our tanks hit this one
  sparks(r);
  if (ours(r)) loseLife(r, how, push);
  else if (room) {
    const msg = { t: 'hit', to: r.slot, how, push };
    room.host ? tell(room.conns.get(r.slot), msg) : send(msg);
  }
}
const nearby = r => Math.abs(S.dist - r.d) < 200;
function sparks(r) { if (nearby(r)) { puff(r.x, r.y + 1.5, S.dist - r.d, 16, FIRE, 10, .6); boom(1500, .3, .4); } }
function explode(r) { if (nearby(r)) { puff(r.x, r.y + 1.5, S.dist - r.d, 90, FIRE, 20, 1.3); boom(500, 1, 1); } }

function ram(a, dt) {   // a is one of our tanks: bump it off anything it touches
  if (!racing(a)) return;
  for (const b of R.racers) {
    if (b === a || !racing(b)) continue;
    const dx = b.x - a.x, ahead = b.d - a.d;
    if (Math.abs(dx) > 4.1 || Math.abs(ahead) > 6.2 || Math.abs(b.y - a.y) > 2) continue;
    const side = Math.sign(dx) || (a.slot < b.slot ? -1 : 1);
    // whoever drives into the back or side of the other one does the damage
    const attacking = (ahead > 2.5 && a.v > b.v + 4) || (Math.abs(ahead) <= 5 && a.vx * side > 5);
    a.x = Math.max(-11, Math.min(11, a.x - side * (4.1 - Math.abs(dx)) * Math.min(1, dt * 7)));
    if (attacking && !(a.bumped[b.slot] > R.clock)) {
      a.bumped[b.slot] = R.clock + RAM_TIME;
      a.v *= .92; a.vx = -side * 8;
      if (a.kind === 'me') { shake = Math.max(shake, .8); if (b.safe <= 0) popup('Rammed ' + RACERS[b.slot].name + '!', new THREE.Vector3(b.x, 4, S.dist - b.d)); }
      hit(b, 'ram', side);
    }
  }
}

function raceFire(r) {   // shells that belong to our tanks do damage; everyone else's are just for show
  const mesh = new THREE.Mesh(BALL, new THREE.MeshBasicMaterial({ color: r.kind === 'me' ? shellColor() : 0xffe89a }));
  mesh.scale.set(.32, .32, 1.1);
  scene.add(mesh);
  R.shells.push({ mesh, by: r, live: ours(r), d: r.d + 5.5, x: r.x, y: r.y + 2, v: r.v + 170, vy: -r.y * 1.7, left: 230 });
  if (nearby(r)) { puff(r.x, r.y + 2.3, S.dist - r.d - 5.6, 12, FIRE, 6, .45); boom(1400, .4, r.kind === 'me' ? .7 : .3); }
  if (ours(r) && room && R.online) send({ t: 'shot', slot: r.slot });
}
function moveShells(dt) {
  for (const s of R.shells) {
    const from = s.d;
    s.d += s.v * dt; s.y += s.vy * dt; s.left -= 170 * dt;
    let target = null, at = Infinity;   // hit the nearest thing on the way
    for (const r of R.racers) if (r !== s.by && racing(r) && Math.abs(r.x - s.x) < 2.6 && Math.abs(s.y - r.y - 1.2) < 2.6 && r.d + 3.4 > from && r.d - 3.4 < s.d && r.d < at) { target = r; at = r.d; }
    if (s.by.kind === 'me' && s.y < 4.5) for (const m of mines) {
      const d = S.dist - m.mesh.position.z;
      if (m.lamp && !m.dead && Math.abs(m.mesh.position.x - s.x) < 1.7 && d + 1 > from && d - 4 < s.d && d < at) { target = m; at = d; }
    }
    if (target) {
      s.gone = true;
      if (target.mesh && target.lamp) popMine(target, false);
      else if (s.live) {
        if (s.by.kind === 'me') popup('Hit ' + RACERS[target.slot].name + '!', new THREE.Vector3(target.x, target.y + 4, S.dist - target.d));
        hit(target, 'shot', 0);
      } else sparks(target);
    } else if (s.y < .2 || s.left < 0) s.gone = true;
    s.mesh.position.set(s.x, s.y, S.dist - s.d);
  }
  R.shells = R.shells.filter(s => { if (s.gone) scene.remove(s.mesh); return !s.gone; });
}
function drawLives(r) {   // the number floating over each tank
  if (!r.label) return;
  const c = r.label.material.map.image, g = c.getContext('2d');
  g.clearRect(0, 0, 160, 64);
  g.font = '800 46px "Avenir Next Condensed", "Arial Narrow", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 9; g.strokeStyle = '#3b1d12'; g.lineJoin = 'round'; g.fillStyle = r.lives > 5 ? '#fff4df' : '#ff6a4a';
  g.strokeText('\u2665 ' + r.lives, 80, 34); g.fillText('\u2665 ' + r.lives, 80, 34);
  r.label.material.map.needsUpdate = true;
}
function addLabel(r) {
  const c = document.createElement('canvas'); c.width = 160; c.height = 64;
  r.label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), fog: false }));
  r.label.scale.set(4.5, 1.8, 1); scene.add(r.label);
  drawLives(r);
}

// ---------- Racers ----------
function clearRace() {
  if (R) {
    for (const r of R.racers) {
      if (r.mesh) scene.remove(r.mesh);
      if (r.label) { scene.remove(r.label); r.label.material.map.dispose(); r.label.material.dispose(); }
    }
    for (const s of R.shells) scene.remove(s.mesh);
  }
  tank.visible = true;
  R = null;
  if (window.dressTank) dressTank();
  $('big').textContent = '';
}
function beginRace(seed, friends, me, online) {   // friends = the slots taken by real people
  clearRace();
  mode = 'race';
  const items = planRace(seed);
  R = { items, rows: [...new Set(items.filter(i => i.kind !== 'finish').map(i => i.d))].map(d => items.filter(i => i.d === d)), shells: [], driveBots: !online || me === 0, next: 0, online, clock: -3.5, t0: performance.now() + 3500, sent: 0, shown: 0, beep: 4, overAt: 0, racers: [] };
  RACERS.forEach((_, slot) => {
    const r = { slot, d: 0, x: GRID[slot], y: 0, rx: 0, rz: 0, v: 0, vx: 0, finish: null, out: null, lives: LIVES, safe: 0, bumped: {}, kind: slot === me ? 'me' : friends.includes(slot) ? 'friend' : 'bot' };
    if (r.kind === 'bot') Object.assign(r, { v: 34, vy: 0, air: false, boost: 0, row: 0, planned: -1, goal: r.x, hits: new Set(), chase: 0, chaseX: 0, reload: rand(...BOT_RELOAD), skill: (BOT_SKILL[slot - 1] || 1) * rand(.98, 1.02) });
    if (r.kind !== 'me') { r.at = performance.now(); r.last = { d: 0, x: r.x, y: 0, rx: 0, rz: 0, v: 0 }; }
    if (r.kind !== 'me') { r.mesh = tank.clone(true); wearTopper(r.mesh, r.topper = 'none'); tintTank(r.mesh, RACERS[slot].color); r.mesh.rotation.set(0, 0, 0); r.mesh.position.set(r.x, 0, 0); scene.add(r.mesh); addLabel(r); }
    else R.me = r;
    R.racers.push(r);
  });
  reset();
  S.x = GRID[me]; tank.position.x = S.x;
  tintTank(tank, RACERS[me].color);   // race colours show who is who, but you keep your topper
  buildRace();
  play();
}
function order() {   // finished first, then still racing, then out of lives
  const group = r => r.finish !== null ? 0 : r.out === null ? 1 : 2;
  return [...R.racers].sort((a, b) => group(a) - group(b) || (a.finish !== null ? a.finish - b.finish : b.d - a.d));
}
const away = r => r.kind === 'friend' && (r.left || performance.now() - r.at > 8000);

function raceFrame(real) {
  if (R.online) R.clock = (performance.now() - R.t0) / 1000;
  else if (state !== 'paused') R.clock += real;
  if (state === 'play') {
    if (R.clock >= 0) {
      // small steps, so a slow computer doesn't mean a slow tank
      const n = Math.max(1, Math.ceil(real * 30));
      for (let i = 0; i < n && state === 'play'; i++) {
        step(real / n); readMe();
        ram(R.me, real / n);
        S.x = R.me.x; S.vx = R.me.vx; if (state === 'play') S.speed = R.me.v;
      }
      if (state === 'play' && S.dist >= RACE_LENGTH) finishRace();
    }
    const left = Math.ceil(-R.clock);
    $('big').textContent = R.clock < 0 ? (left > 3 ? `You are ${RACERS[R.me.slot].name}` : left) : R.clock < .8 ? 'Go!' : '';
    if (left < R.beep && left >= 0) { R.beep = left; ding(left ? [523] : [1047]); }
  } else $('big').textContent = '';

  if (R.clock >= 0 && (R.online || state !== 'paused')) {
    if (R.driveBots) for (let n = Math.ceil(real * 60), i = 0; i < n; i++)
      for (const r of R.racers) if (r.kind === 'bot') { driveBot(r, real / n); ram(r, real / n); }
    moveShells(real);
    for (const r of R.racers) r.safe -= real;
  }
  const blink = r => r.safe > 0 && Math.floor(r.safe * 12) % 2 === 1;
  tank.visible = R.me.out === null && !blink(R.me);
  for (const r of R.racers) {
    if (r.kind === 'me') continue;
    if (!ours(r)) {
      const l = r.last, ago = Math.min(.5, (performance.now() - r.at) / 1000), k = Math.min(1, real * 12);
      r.d += l.v * real; r.d += (l.d + l.v * ago - r.d) * k;
      r.x += (l.x - r.x) * k; r.y += (l.y - r.y) * k; r.v = l.v;
      r.ry = r.ry || 0;
      for (const q of ['rx', 'ry', 'rz']) if (l[q] !== undefined) r[q] = Math.abs(l[q] - r[q]) > 3 ? l[q] : r[q] + (l[q] - r[q]) * k;
    }
    const z = S.dist - r.d;
    const seen = z > FAR && z < 30 && !away(r) && r.out === null;
    r.mesh.visible = seen && !blink(r); r.label.visible = seen && z > -120;
    r.label.position.set(r.x, r.y + 4.6, z);
    r.mesh.position.set(r.x, r.y, z);
    r.mesh.rotation.set(r.rx, (r.ry || 0) - (r.vx || 0) * .012, r.rz);
  }

  R.sent += real;
  if (room && R.online && R.sent > 1 / 15) {
    R.sent = 0;
    const turned = v => Math.round(v * 100) / 100, angle = a => turned(Math.atan2(Math.sin(a), Math.cos(a)));
    const report = (r, rx, ry, rz, v) => send({ t: 's', slot: r.slot, d: turned(r.d), x: turned(r.x), y: turned(r.y), rx: angle(rx), ry: angle(ry), rz: angle(rz), v: turned(v), f: r.finish, l: r.lives, o: r.out, k: r.kind === 'me' ? look.topper : 'none' });
    readMe();
    report(R.me, tank.rotation.x, tank.rotation.y, tank.rotation.z, state === 'play' && R.clock > 0 ? S.speed : 0);
    if (room.host) for (const r of R.racers) if (r.kind === 'bot') report(r, 0, 0, 0, R.clock > 0 ? r.v : 0);
  }
  R.shown += real;
  if (state === 'raceover' && R.shown > .25) { R.shown = 0; showResults(); }
}
function finishRace() {
  R.me.finish = R.clock; R.me.d = S.dist;
  R.prize = PRIZES[order().indexOf(R.me)]; addToBank(R.prize);
  R.record = !bestTime || R.clock < bestTime;
  if (R.record) { bestTime = R.clock; try { localStorage.setItem('mn-best-race', bestTime); } catch {} }
  ding([523, 659, 784, 1047, 1319]);
  raceOver();
}
function raceOver() {
  state = 'raceover'; R.overAt = performance.now();
  showResults();
}
function showResults() {
  const list = order(), place = list.indexOf(R.me) + 1;
  const lines = list.map((r, i) => {
    const who = RACERS[r.slot].name + { me: ' (you)', bot: ' (bot)', friend: '' }[r.kind];
    return `${ordinal(i + 1)}: ${who}, ${r.finish !== null ? clock(r.finish) : r.out !== null ? 'out of lives' : away(r) ? 'left the race' : 'still racing'}${r.finish !== null || racing(r) ? `, ${r.lives} ${r.lives === 1 ? 'life' : 'lives'} left` : ''}`;
  });
  const busy = R.racers.some(r => r.kind === 'friend' && racing(r));
  let note = R.record ? 'That is your best time!' : bestTime ? `Your best time is ${clock(bestTime)}.` : '';
  if (R.prize) note += `\nYou won ${cash(R.prize)} to spend in the shop.`;
  if (R.online && !room) note += '\nThe room has closed.';
  else if (room && !room.host) note += '\nWaiting for the person who made the room to start another race.';
  else if (busy) note += '\nYou can race again when your friends finish.';
  show(R.me.out !== null ? 'You are out!' : place === 1 ? 'You win!' : `You came ${ordinal(place)}`, lines.join('\n') + '\n\n' + note);
  $('go').hidden = room ? !room.host || busy : false;
}
const canRestart = () => state === 'raceover' && !$('go').hidden;
function raceAgain() { room ? hostStart() : raceBots(); }
const newSeed = () => Math.floor(Math.random() * 2 ** 31);
function raceBots() { beginRace(newSeed(), [], 0, false); }
function racePause() {
  state = 'paused';
  show('Paused', R.online ? 'Everyone else is still racing!' : 'The bots will wait for you.');
}
function raceHud() {
  if (!R) return;
  $('money').textContent = `${ordinal(order().indexOf(R.me) + 1)} of ${R.racers.length}`;
  $('combo').textContent = clock(Math.max(0, R.me.finish !== null ? R.me.finish : R.clock)) + `, ${R.me.lives} ${R.me.lives === 1 ? 'life' : 'lives'}` + (S.boosting || S.boost > 0 ? ', boost!' : '');
  $('speed').textContent = `${Math.max(0, Math.ceil(RACE_LENGTH - S.dist)).toLocaleString('en-US')} m to go`;
}

// ---------- Lobby ----------
function lobby(message) {
  clearRace();
  if (mode === 'race') mode = 'destruction';
  state = 'lobby'; reset();
  show('Race mode', '');
  drawLobby(message);
}
function drawLobby(message) {
  if (state !== 'lobby') return;
  $('lobbyStart').hidden = !!room; $('lobbyRoom').hidden = !room || !room.ready;
  if (!room || !room.ready) {
    $('text').textContent = message || `First tank to the finish wins. Blue pads and air tricks give you a boost, and canisters store boost for when you hold Shift.\nYou have ${LIVES} lives. Ram other tanks or shoot them with Space. Getting hit, mines and traps each cost a life.\n\nMake a room to race friends, or join theirs with a code. Bots fill any empty places.`;
    return;
  }
  $('roomCode').textContent = room.code;
  const names = room.players.map(s => RACERS[s].name + (s === room.slot ? ' (you)' : '')).join(', ');
  const bots = RACERS.length - room.players.length;
  $('text').textContent = (message ? message + '\n' : '') + (room.host ? 'Give this code to your friends:' : 'You are in the room:');
  $('roomList').textContent = `In the room: ${names}.\n` + (bots ? `${bots} ${bots > 1 ? 'bots' : 'bot'} will fill the empty places.` : 'The room is full.') + (room.host ? '' : '\nWaiting for the person who made the room to start.');
  $('raceBtn').hidden = !room.host;
}

// ---------- Online rooms ----------
function loadPeer() {   // only loaded if you play online
  return window.Peer ? Promise.resolve() : new Promise((done, fail) => {
    const s = document.createElement('script');
    s.src = 'peerjs.min.js'; s.onload = done; s.onerror = fail;
    document.head.append(s);
  });
}
function leaveRoom() {
  const old = room; room = null;
  if (old) { clearTimeout(old.timer); if (old.peer) old.peer.destroy(); }
}
function roomFailed(message) {
  leaveRoom();
  if (state === 'lobby') { show('Race mode', ''); drawLobby(message); }
}
const NO_SERVER = "Couldn't connect. Check your internet and try again, or race the bots.";
const tell = (conn, msg) => { if (conn && conn.open) conn.send(msg); };
function send(msg) {   // from the host this goes to everyone, otherwise to the host
  if (!room) return;
  if (room.host) for (const c of room.conns.values()) tell(c, msg); else tell(room.conn, msg);
}
const number = (v, lo, hi) => typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0;
function friendMoved(slot, m) {   // never trust what arrives: keep every number in a sensible range
  const r = R && R.online && R.racers[slot];
  if (!r || ours(r)) return;
  r.at = performance.now(); r.left = false;
  r.last = { d: number(m.d, 0, RACE_LENGTH + 500), x: number(m.x, -12, 12), y: number(m.y, 0, 200), rx: number(m.rx, -10, 10), ry: number(m.ry, -10, 10), rz: number(m.rz, -10, 10), v: number(m.v, 0, 150) };
  if (typeof m.k === 'string' && m.k !== r.topper) wearTopper(r.mesh, r.topper = m.k);
  const lives = Math.round(number(m.l, 0, LIVES));
  if (lives < r.lives) { r.lives = lives; r.safe = SAFE_TIME; drawLives(r); }
  if (r.out === null && typeof m.o === 'number') { r.out = number(m.o, 0, 3600); explode(r); }
  if (r.finish === null && typeof m.f === 'number' && m.f > 0) r.finish = number(m.f, 1, 3600);
}
function friendHit(m) {   // someone says they hit one of our tanks
  const r = R && R.online && R.racers[m.to];
  if (r && ours(r) && (m.how === 'shot' || m.how === 'ram')) loseLife(r, m.how, Math.sign(number(m.push, -1, 1)));
}
function friendShot(slot) {
  const r = R && R.online && R.racers[slot];
  if (r && !ours(r) && racing(r) && R.shells.length < 60) raceFire(r);
}
function friendLeft(slot) {
  const r = R && R.online && R.racers[slot];
  if (r && r.kind === 'friend') r.left = true;
}
async function hostRoom() {
  startAudio();
  const mine = room = { host: true, slot: 0, players: [0], conns: new Map(), ready: false };
  drawLobby('Making a room...');
  try { await loadPeer(); } catch { return roomFailed(NO_SERVER); }
  if (room !== mine) return;
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  mine.code = Array.from({ length: 4 }, () => pick([...letters])).join('');
  const peer = mine.peer = new Peer(ROOM_PREFIX + mine.code);
  peer.on('open', () => { if (room === mine) { mine.ready = true; drawLobby(); } });
  peer.on('disconnected', () => { if (room === mine && !peer.destroyed) peer.reconnect(); });
  peer.on('error', e => {
    if (room !== mine) return;
    if (e.type === 'unavailable-id' && !mine.ready) { leaveRoom(); hostRoom(); }
    else if (!mine.ready) roomFailed(NO_SERVER);
  });
  const update = () => {
    mine.players = [0, ...mine.conns.keys()].sort();
    for (const [slot, c] of mine.conns) tell(c, { t: 'lobby', slot, players: mine.players });
    drawLobby();
  };
  peer.on('connection', conn => conn.on('open', () => {
    const slot = [1, 2, 3].find(s => !mine.conns.has(s));
    if (room !== mine || !slot) { tell(conn, { t: 'full' }); setTimeout(() => conn.close(), 500); return; }
    mine.conns.set(slot, conn);
    conn.on('data', m => {
      if (room !== mine || !m) return;
      if (m.t === 'hit') { mine.conns.has(m.to) ? tell(mine.conns.get(m.to), m) : friendHit(m); return; }
      if (m.t === 's') friendMoved(slot, m); else if (m.t === 'shot') friendShot(slot); else return;
      for (const [other, c] of mine.conns) if (other !== slot) tell(c, { ...m, slot });
    });
    conn.on('close', () => {
      if (mine.conns.get(slot) !== conn) return;
      mine.conns.delete(slot);
      if (room !== mine) return;
      friendLeft(slot); send({ t: 'left', slot }); update();
    });
    ding([784, 1047]);
    update();
  }));
}
function hostStart() {
  const seed = newSeed(), players = room.players;
  send({ t: 'start', seed, players });
  beginRace(seed, players, 0, players.length > 1);
}
async function joinRoom(code) {
  code = code.toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 4) return drawLobby('A room code has 4 letters.');
  startAudio();
  const mine = room = { host: false, code, slot: 1, players: [], ready: false };
  drawLobby('Joining room ' + code + '...');
  try { await loadPeer(); } catch { return roomFailed(NO_SERVER); }
  if (room !== mine) return;
  const peer = mine.peer = new Peer();
  mine.timer = setTimeout(() => { if (room === mine && !mine.ready) roomFailed(`Couldn't join room ${code}. Check the code and try again.`); }, 15000);
  peer.on('error', e => {
    if (room !== mine || mine.ready) return;
    roomFailed(e.type === 'peer-unavailable' ? `There is no room called ${code}. Check the code and try again.` : NO_SERVER);
  });
  peer.on('open', () => {
    if (room !== mine) return;
    const conn = mine.conn = peer.connect(ROOM_PREFIX + code, { reliable: true });
    conn.on('data', m => {
      if (room !== mine || !m) return;
      const slots = Array.isArray(m.players) ? m.players.filter(s => [0, 1, 2, 3].includes(s)) : [];
      if (m.t === 'full') roomFailed('That room is full.');
      else if (m.t === 'lobby' && [1, 2, 3].includes(m.slot)) { mine.slot = m.slot; mine.players = slots; mine.ready = true; drawLobby(); }
      else if (m.t === 'start' && mine.ready && typeof m.seed === 'number') beginRace(m.seed | 0, slots, mine.slot, true);
      else if (m.t === 's') friendMoved(m.slot, m);
      else if (m.t === 'shot') friendShot(m.slot);
      else if (m.t === 'hit') friendHit(m);
      else if (m.t === 'left') friendLeft(m.slot);
    });
    conn.on('close', () => {
      if (room !== mine) return;
      if (R && R.online) for (const r of R.racers) if (r.kind === 'friend') r.left = true;
      if (R) R.driveBots = true;   // nobody else is driving the bots now
      roomFailed('The room has closed.');
    });
  });
}
addEventListener('pagehide', leaveRoom);

$('botsBtn').onclick = raceBots;
$('hostBtn').onclick = hostRoom;
$('raceBtn').onclick = hostStart;
$('joinForm').onsubmit = e => { e.preventDefault(); joinRoom($('codeBox').value); };
