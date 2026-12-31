// The shop: spend what you've earned on a new look for your tank. Looks don't change how it drives.

// ---------- Things to tweak ----------
const PRIZES = [20000, 10000, 5000, 2000];   // shop money for coming 1st, 2nd, 3rd and 4th in a race
const STORE = {
  paint: { title: 'Paint', items: {
    army:   { name: 'Army green', price: 0, color: null, swatch: '#7f8749' },
    sand:   { name: 'Desert sand', price: 15000, color: 0xd9b070 },
    red:    { name: 'Fire red', price: 15000, color: 0xd8412f },
    blue:   { name: 'Ocean blue', price: 15000, color: 0x2f7fb8 },
    pink:   { name: 'Hot pink', price: 30000, color: 0xf0609e },
    purple: { name: 'Purple', price: 30000, color: 0x7a4bb0 },
    white:  { name: 'Snow white', price: 50000, color: 0xf2efe6 },
    black:  { name: 'Midnight', price: 50000, color: 0x34363e },
    gold:   { name: 'Solid gold', price: 250000, color: 0xffc81f },
  } },
  topper: { title: 'Toppers', items: {
    none:    { name: 'Nothing', price: 0 },
    flag:    { name: 'Flag', price: 20000 },
    party:   { name: 'Party hat', price: 40000 },
    tophat:  { name: 'Top hat', price: 60000 },
    spikes:  { name: 'Spikes', price: 80000 },
    fin:     { name: 'Shark fin', price: 100000 },
    rockets: { name: 'Rockets', price: 150000 },
    crown:   { name: 'Crown', price: 300000 },
  } },
  shell: { title: 'Cannon shells', items: {
    yellow:  { name: 'Yellow', price: 0, color: 0xffe89a },
    blue:    { name: 'Ice blue', price: 10000, color: 0x5fd0ff },
    green:   { name: 'Slime green', price: 10000, color: 0x7dff5a },
    pink:    { name: 'Bubblegum', price: 20000, color: 0xff7ac8 },
    rainbow: { name: 'Rainbow', price: 100000, swatch: 'linear-gradient(90deg, #f33, #fc3, #3d5, #39f, #c4f)' },
  } },
};

// ---------- What you own (saved in this browser) ----------
const STARTER = { paint: 'army', topper: 'none', shell: 'yellow' };
const load = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key)); return v === null ? fallback : v; } catch { return fallback; } };
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch {} };
let bank = Math.max(0, Number(load('mn-bank', 0)) || 0);
const owned = new Set([].concat(load('mn-owned', [])));
const owns = (part, id) => STORE[part].items[id].price === 0 || owned.has(part + ':' + id);
const look = { ...STARTER }, savedLook = load('mn-look', {}) || {};
for (const p in STARTER) if (Object.hasOwn(STORE[p].items, savedLook[p]) && owns(p, savedLook[p])) look[p] = savedLook[p];
let trying = null;   // something you don't own yet, shown on the tank: { part, id }
function addToBank(n) { bank += n; save('mn-bank', bank); }

// ---------- Dressing the tank ----------
const CONE = new THREE.CylinderGeometry(0, 1, 1, 12);
function wearTopper(group, id) {   // works on any tank, so friends' toppers show in races
  const old = group.getObjectByName('gear');
  if (old) old.parent.remove(old);
  if (id === 'none' || !Object.hasOwn(STORE.topper.items, id)) return;
  const g = new THREE.Group(); g.name = 'gear';
  if (id === 'flag') {
    part(g, CYL, 0xe9e4da, .07, 3, .07, -.9, 2.1, 1.1);
    part(g, BOX, 0xd8261a, .06, .9, 1.5, -.9, 3.1, 1.9);
    part(g, BOX, 0xfff4df, .08, .3, 1.5, -.9, 3.1, 1.9);
  } else if (id === 'party') {
    part(g, CONE, 0xf0609e, .75, 1.7, .75, 0, 1.7, .2);
    part(g, CYL, 0xffe04a, .62, .16, .62, 0, 1.2, .2);
    part(g, BALL, 0xffe04a, .24, .24, .24, 0, 2.6, .2);
  } else if (id === 'tophat') {
    part(g, CYL, 0x26262b, 1.15, .12, 1.15, 0, .95, .2);
    part(g, CYL, 0x26262b, .72, 1.3, .72, 0, 1.6, .2);
    part(g, CYL, 0xd8261a, .75, .28, .75, 0, 1.15, .2);
  } else if (id === 'spikes') {
    for (let i = 0; i < 10; i++) {
      const a = (i + .5) / 10 * Math.PI * 2, s = part(g, CONE, 0xd9dcdc, .2, .95, .2, Math.sin(a) * 1.65, .5, .2 + Math.cos(a) * 1.8);
      s.rotation.set(Math.PI / 2, a, 0, 'YXZ');
    }
  } else if (id === 'fin') {
    const f = part(g, CONE, 0x6f8794, .16, 2.1, 1.05, 0, 1.75, .5);
    f.rotation.x = .3;
  } else if (id === 'rockets') {
    for (const s of [-1, 1]) {
      part(g, CYL, 0xe9e4da, .38, 2.4, .38, s * 1.75, .75, .7).rotation.x = Math.PI / 2;
      part(g, CONE, 0xd8261a, .38, .7, .38, s * 1.75, .75, -.85).rotation.x = -Math.PI / 2;
      part(g, CONE, 0xff9a2f, .3, 1.1, .3, s * 1.75, .75, 2.4).rotation.x = Math.PI / 2;
    }
  } else if (id === 'crown') {
    part(g, CYL, 0xffc81f, .85, .5, .85, 0, 1.2, .2);
    for (let i = 0; i < 7; i++) {
      const a = i / 7 * Math.PI * 2;
      part(g, CONE, 0xffc81f, .24, .7, .24, Math.sin(a) * .68, 1.75, .2 + Math.cos(a) * .68);
      part(g, BALL, i % 2 ? 0x2f7fb8 : 0xd8261a, .13, .13, .13, Math.sin(a) * .86, 1.22, .2 + Math.cos(a) * .86);
    }
  }
  group.children.find(c => c.type === 'Group').add(g);   // the turret
}
const showing = p => trying && trying.part === p ? trying.id : look[p];
function dressTank() {
  tintTank(tank, STORE.paint.items[showing('paint')].color);
  wearTopper(tank, showing('topper'));
}
function shellColor() {
  const id = showing('shell');
  return id === 'rainbow' ? new THREE.Color().setHSL(Math.random(), 1, .62) : new THREE.Color(STORE.shell.items[id].color);
}

// ---------- The shop screen ----------
const cards = [];
for (const p in STORE) {
  const h = document.createElement('h2'); h.textContent = STORE[p].title;
  const grid = document.createElement('div'); grid.className = 'grid';
  for (const id in STORE[p].items) {
    const item = STORE[p].items[id], b = document.createElement('button'), name = document.createElement('b'), tag = document.createElement('span');
    name.textContent = item.name;
    if (item.swatch || item.color) {
      const dot = document.createElement('i');
      dot.style.background = item.swatch || '#' + item.color.toString(16).padStart(6, '0');
      name.prepend(dot);
    }
    b.append(name, tag);
    b.onclick = () => {
      if (owns(p, id)) { look[p] = id; trying = null; save('mn-look', look); ding([784]); } else trying = { part: p, id };
      drawStore();
    };
    cards.push({ b, tag, p, id });
    grid.append(b);
  }
  $('storeItems').append(h, grid);
}
function drawStore() {
  dressTank();
  $('bank').textContent = cash(bank);
  for (const { b, tag, p, id } of cards) {
    const on = showing(p) === id;
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    tag.textContent = owns(p, id) ? (look[p] === id ? 'Using' : 'Owned') : cash(STORE[p].items[id].price);
  }
  const buy = $('buy'), item = trying && STORE[trying.part].items[trying.id];
  buy.hidden = !item;
  if (item) {
    buy.disabled = bank < item.price;
    buy.textContent = buy.disabled ? `You need ${cash(item.price - bank)} more` : `Buy ${item.name} for ${cash(item.price)}`;
  }
}
function buyLook() {
  if (!trying) return;
  const { part: p, id } = trying, { price } = STORE[p].items[id];
  if (owns(p, id) || bank < price) return;
  addToBank(-price);
  owned.add(p + ':' + id); save('mn-owned', [...owned]);
  look[p] = id; trying = null; save('mn-look', look);
  ding([523, 659, 784, 1047]);
  drawStore();
}
function openStore() {
  startAudio();
  state = 'shop'; $('screen').hidden = true; document.body.classList.add('inStore');
  $('store').hidden = false; $('storeItems').scrollTop = 0;
  drawStore();
}
function leaveStore() {
  if ($('store').hidden) return;
  $('store').hidden = true; document.body.classList.remove('inStore');
  trying = null; dressTank();
  camera.clearViewOffset();
}
function storeCamera() {   // circles the tank, and keeps it clear of the shop panel
  const side = innerWidth > 760, a = calm ? .6 : performance.now() / 2500;
  camera.setViewOffset(innerWidth, innerHeight, side ? 220 : 0, side ? 0 : innerHeight * .27, innerWidth, innerHeight);
  camera.up.set(0, 1, 0);
  const far = side ? 11 : 15;
  camera.position.set(S.x + Math.sin(a) * far, 5.5, Math.cos(a) * far);
  camera.lookAt(S.x, 1.6, 0);
}
$('openStore').onclick = openStore;
$('buy').onclick = buyLook;
$('closeStore').onclick = menu;
dressTank();
