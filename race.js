// Race mode: up to four tanks. Friends join with a room code, and bots take any empty places.
// Friends' browsers talk to each other directly (PeerJS); a free public server only introduces them.

// ---------- Things to tweak ----------
const RACE_LENGTH = 3000;
const ROW_GAP = 55;                    // distance between things on the track
const BOOST_SPEED = 78;
const PAD_BOOST = 1.3;                 // seconds of boost from a boost pad
const TRICK_BOOST = .7;                // seconds of boost from finishing a trick
const BOT_SKILL = [.95, .98, 1.01];    // how fast each bot drives (1 = the same as you holding W)
const BOT_MISTAKES = .18;              // how often a bot doesn't look where it's going
const RACERS = [
  { name: 'Green', color: 0x7f8749 }, { name: 'Red', color: 0xd8412f },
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

// Everyone builds the same track and the same bots from the same seed, so neither has to be sent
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
      items.push({ d, kind: 'ramp', size: one(['small', 'small', 'medium', 'medium', 'big']), x }, { d, kind: danger(), x: one(others) });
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
// Drives a bot down the whole track in advance and records it, 15 samples a second
function driveBot(seed, slot, items, skill) {
  const rng = seeded(seed + slot * 7919), dt = 1 / 60, samples = [];
  const rows = [...new Set(items.filter(i => i.kind !== 'finish').map(i => i.d))].map(d => items.filter(i => i.d === d));
  let d = 0, x = GRID[slot], vx = 0, y = 0, vy = 0, air = false, speed = 34, boost = 0, row = 0, planned = -1, goal = x, finish = null;
  for (let n = 0; n < 60 * 400; n++) {
    const target = boost > 0 ? BOOST_SPEED : 48.3 * skill;
    speed += (target - speed) * Math.min(1, dt * (boost > 0 ? 5 : 1.6));
    boost -= dt; d += speed * dt;
    while (row < rows.length && rows[row][0].d < d - 4) row++;
    if (row < rows.length && planned !== row && rows[row][0].d - d < 60) {   // choose a way through the next row
      planned = row;
      if (rng() > BOT_MISTAKES) {
        let bestCost = Infinity;
        for (let c = -10; c <= 10; c++) {
          let cost = Math.abs(c - x) + rng();
          for (const i of rows[row]) {
            const off = Math.abs(i.x - c);
            if ((i.kind === 'mine' || i.kind === 'trap') && off < 3.4) cost += 100;
            if (i.kind === 'boost' && off < 2.5) cost -= 14;
            if (i.kind === 'ramp' && off < 3) cost -= 4;
          }
          if (cost < bestCost) { bestCost = cost; goal = c; }
        }
      }
    }
    vx += (Math.max(-19, Math.min(19, (goal - x) * 5)) - vx) * Math.min(1, dt * 9);
    x += vx * dt;
    if (air) { vy -= GRAVITY * dt; y += vy * dt; if (y <= 0) { y = 0; air = false; } }
    else if (row < rows.length) for (const i of rows[row]) {
      const off = Math.abs(i.x - x), along = d - i.d;
      if (i.hitBy === slot) continue;
      if (i.kind === 'ramp' && off < 4.5 && along > 0 && along < 5) { air = true; vy = RAMPS[i.size].power; y = 2; }
      else if (i.kind === 'boost' && off < 3.7 && Math.abs(along) < 4) boost = PAD_BOOST;
      else if ((i.kind === 'mine' || i.kind === 'trap') && off < 2.7 && Math.abs(along) < 3.6) { speed *= .45; boost = 0; i.hitBy = slot; }
    }
    if (n % 4 === 0) samples.push([d, x, y, vx]);
    if (finish === null && d >= RACE_LENGTH) finish = n * dt;
    if (finish !== null && n * dt > finish + 2) break;
  }
  return { samples, finish };
}

// ---------- Racers ----------
const HULL = [0x6d7440, 0x7f8749, 0x8a9250, 0x747c42, 0x5f6637, 0x585c3c];
function paint(group, slot) {
  group.traverse(o => {
    if (!o.isMesh) return;
    if (o.userData.base === undefined) o.userData.base = o.material.color.getHex();
    const base = o.userData.base;
    if (!HULL.includes(base)) return;
    const shade = (base >> 8 & 255) / 0x87;   // keep the light and dark parts of the tank
    o.material = mat(slot === 0 ? base : new THREE.Color(RACERS[slot].color).multiplyScalar(Math.min(1.05, shade)).getHex());
  });
}
function clearRace() {
  if (R) for (const r of R.racers) if (r.mesh) scene.remove(r.mesh);
  R = null;
  paint(tank, 0);
  $('big').textContent = '';
}
function beginRace(seed, friends, me, online) {   // friends = the slots taken by real people
  clearRace();
  mode = 'race';
  const items = planRace(seed);
  R = { items, next: 0, online, clock: -3.5, t0: performance.now() + 3500, sent: 0, shown: 0, beep: 4, overAt: 0, racers: [] };
  RACERS.forEach((_, slot) => {
    const r = { slot, d: 0, x: GRID[slot], y: 0, rx: 0, rz: 0, v: 0, finish: null, kind: slot === me ? 'me' : friends.includes(slot) ? 'friend' : 'bot' };
    if (r.kind === 'bot') r.bot = driveBot(seed, slot, items, BOT_SKILL[slot - 1] || 1);
    if (r.kind === 'friend') { r.at = performance.now(); r.last = { d: 0, x: r.x, y: 0, rx: 0, rz: 0, v: 0 }; }
    if (r.kind !== 'me') { r.mesh = tank.clone(true); paint(r.mesh, slot); r.mesh.rotation.set(0, 0, 0); r.mesh.position.set(r.x, 0, 0); scene.add(r.mesh); }
    else R.me = r;
    R.racers.push(r);
  });
  reset();
  S.x = GRID[me]; tank.position.x = S.x;
  paint(tank, me);
  buildRace();
  play();
}
function order() {
  return [...R.racers].sort((a, b) =>
    a.finish !== null && b.finish !== null ? a.finish - b.finish : a.finish !== null ? -1 : b.finish !== null ? 1 : b.d - a.d);
}
const away = r => r.kind === 'friend' && (r.left || performance.now() - r.at > 8000);

function raceFrame(real) {
  if (R.online) R.clock = (performance.now() - R.t0) / 1000;
  else if (state !== 'paused') R.clock += real;
  if (state === 'play') {
    if (R.clock >= 0) {
      // small steps, so a slow computer doesn't mean a slow tank
      const n = Math.max(1, Math.ceil(real * 30));
      for (let i = 0; i < n && state === 'play'; i++) step(real / n);
      if (state === 'play') { R.me.d = S.dist; if (S.dist >= RACE_LENGTH) finishRace(); }
    }
    const left = Math.ceil(-R.clock);
    $('big').textContent = R.clock < 0 ? (left > 3 ? `You are ${RACERS[R.me.slot].name}` : left) : R.clock < .8 ? 'Go!' : '';
    if (left < R.beep && left >= 0) { R.beep = left; ding(left ? [523] : [1047]); }
  } else $('big').textContent = '';

  for (const r of R.racers) {
    if (r.kind === 'me') continue;
    if (r.kind === 'bot') {
      const at = Math.max(0, R.clock) * 15, i = Math.min(Math.floor(at), r.bot.samples.length - 2), f = Math.min(1, at - i);
      const a = r.bot.samples[i], b = r.bot.samples[i + 1], mid = k => a[k] + (b[k] - a[k]) * f;
      r.d = mid(0); r.x = mid(1); r.y = mid(2); r.vx = mid(3);
      if (r.finish === null && R.clock >= r.bot.finish) r.finish = r.bot.finish;
    } else {
      const l = r.last, ago = Math.min(.5, (performance.now() - r.at) / 1000), k = Math.min(1, real * 12);
      r.d += l.v * real; r.d += (l.d + l.v * ago - r.d) * k;
      r.x += (l.x - r.x) * k; r.y += (l.y - r.y) * k;
      for (const q of ['rx', 'rz']) r[q] = Math.abs(l[q] - r[q]) > 3 ? l[q] : r[q] + (l[q] - r[q]) * k;
    }
    const z = S.dist - r.d;
    r.mesh.visible = z > FAR && z < 30 && !away(r);
    r.mesh.position.set(r.x, r.y, z);
    r.mesh.rotation.set(r.rx, -(r.vx || 0) * .012, r.rz);
  }

  R.sent += real;
  if (room && R.online && R.sent > 1 / 15) {
    R.sent = 0;
    const turned = v => Math.round(v * 100) / 100;
    send({ t: 's', slot: R.me.slot, d: turned(S.dist), x: turned(S.x), y: turned(S.y), rx: turned(tank.rotation.x), rz: turned(tank.rotation.z), v: state === 'play' && R.clock > 0 ? turned(S.speed) : 0, f: R.me.finish });
  }
  R.shown += real;
  if (state === 'raceover' && R.shown > .25) { R.shown = 0; showResults(); }
}
function finishRace() {
  R.me.finish = R.clock; R.me.d = S.dist; R.overAt = performance.now();
  R.record = !bestTime || R.clock < bestTime;
  if (R.record) { bestTime = R.clock; try { localStorage.setItem('mn-best-race', bestTime); } catch {} }
  state = 'raceover';
  ding([523, 659, 784, 1047, 1319]);
  showResults();
}
function showResults() {
  const list = order(), place = list.indexOf(R.me) + 1;
  const lines = list.map((r, i) => {
    const who = RACERS[r.slot].name + { me: ' (you)', bot: ' (bot)', friend: '' }[r.kind];
    return `${ordinal(i + 1)}: ${who}, ${r.finish !== null ? clock(r.finish) : away(r) ? 'left the race' : 'still racing'}`;
  });
  const busy = R.racers.some(r => r.kind === 'friend' && r.finish === null && !away(r));
  let note = R.record ? 'That is your best time!' : `Your best time is ${clock(bestTime)}.`;
  if (R.online && !room) note += '\nThe room has closed.';
  else if (room && !room.host) note += '\nWaiting for the person who made the room to start another race.';
  else if (busy) note += '\nYou can race again when your friends finish.';
  show(place === 1 ? 'You win!' : `You came ${ordinal(place)}`, lines.join('\n') + '\n\n' + note);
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
  $('combo').textContent = clock(Math.max(0, R.me.finish !== null ? R.me.finish : R.clock)) + (S.boost > 0 ? ', boost!' : '');
  $('speed').textContent = `${R.clock < 0 ? 0 : Math.round(S.speed * 1.4)} mph, ${Math.max(0, Math.ceil(RACE_LENGTH - S.dist)).toLocaleString('en-US')} m to go`;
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
    $('text').textContent = message || 'First tank to the finish wins. Blue pads and air tricks give you a boost. Mines and traps slow you down.\n\nMake a room to race friends, or join theirs with a code. Bots fill any empty places.';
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
  if (!r || r.kind !== 'friend') return;
  r.at = performance.now(); r.left = false;
  r.last = { d: number(m.d, 0, RACE_LENGTH + 500), x: number(m.x, -12, 12), y: number(m.y, 0, 200), rx: number(m.rx, -10, 10), rz: number(m.rz, -10, 10), v: number(m.v, 0, 150) };
  if (r.finish === null && typeof m.f === 'number' && m.f > 0) r.finish = number(m.f, 1, 3600);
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
      if (room !== mine || !m || m.t !== 's') return;
      friendMoved(slot, m);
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
      else if (m.t === 'left') friendLeft(m.slot);
    });
    conn.on('close', () => {
      if (room !== mine) return;
      if (R && R.online) for (const r of R.racers) if (r.kind === 'friend') r.left = true;
      roomFailed('The room has closed.');
    });
  });
}
addEventListener('pagehide', leaveRoom);

$('botsBtn').onclick = raceBots;
$('hostBtn').onclick = hostRoom;
$('raceBtn').onclick = hostStart;
$('joinForm').onsubmit = e => { e.preventDefault(); joinRoom($('codeBox').value); };
