// INKBOUND SURVEY — Tactics of the Unfinished Map
// A complete turn-based tactics game on one canvas: a 12x8 parchment
// grid, five surveyor classes against the Redactors, terrain that
// matters (pine cover, contour hills, bridges, trig points), move and
// attack ranges, damage forecasts with counters, flanking, abilities
// on cooldowns, an enemy AI that picks its ground, reinforcements,
// three missions and a boss. Keyboard + mouse, WebAudio synth only,
// zero network requests, no libraries.

import { COLS, ROWS, TERRAIN, CLASSES, MISSIONS } from './data.js';
import { ensureAudio, setMuted, isMuted, sfx } from './audio.js';

const W = 1280, H = 480;
const TILE = 46, BX = 276, BY = 52;           // board origin + tile size
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = W; canvas.height = H;

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
let seed = Number(params.get('seed') ?? (SHOT ? 7 : (Date.now() % 100000)));
function rng() { // mulberry32 — deterministic for screenshots/tests
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const key = (x, y) => x + ',' + y;
const inBoard = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
const tileCX = (x) => BX + x * TILE + TILE / 2;
const tileCY = (y) => BY + y * TILE + TILE / 2;

// ---------------------------------------------------------------- state
const G = {
  screen: 'title', mission: 0, round: 1, phase: 'player',
  units: [], selected: null, cursor: { x: 1, y: 3 }, hover: null,
  mode: 'idle',            // idle | action (moved, choose) | ability
  reach: new Map(), targets: [], forecast: null,
  log: [], particles: [], floaters: [], banner: null, shake: 0,
  help: false, waveAnnounced: false, waveDone: false,
  stats: { kills: 0, losses: 0, rounds: 0 }, unlocked: 1,
  time: 0, busy: false, runToken: 0, prevPos: null, message: '',
};
try { G.unlocked = clamp(Number(localStorage.getItem('inkbound-unlocked') ?? 1), 1, 3); } catch { /* private mode */ }

let nextId = 1;
function makeUnit(cls, name, x, y, team) {
  const c = CLASSES[cls];
  return {
    id: nextId++, cls, name, team, x, y, px: tileCX(x), py: tileCY(y),
    hp: c.hp, maxhp: c.hp, acted: false, cd: 0,
    buffAtk: 0, buffDef: 0, pinned: false, flash: 0, lunge: 0, lx: 0, ly: 0,
  };
}
const alive = (u) => u.hp > 0;
const unitAt = (x, y) => G.units.find((u) => alive(u) && u.x === x && u.y === y) || null;
const players = () => G.units.filter((u) => u.team === 'player' && alive(u));
const enemies = () => G.units.filter((u) => u.team === 'enemy' && alive(u));
const terrainAt = (x, y) => TERRAIN[MISSIONS[G.mission].map[y][x]] || TERRAIN['.'];
const terrainChar = (x, y) => MISSIONS[G.mission].map[y][x];

function log(msg, color = '#d8c9a3') {
  G.log.push({ msg, color });
  if (G.log.length > 40) G.log.shift();
}
function banner(text, sub = '', color = '#f2e6c9') {
  G.banner = { text, sub, color, t: 0 };
}
function floater(x, y, text, color = '#fff', big = false) {
  G.floaters.push({ x: tileCX(x), y: tileCY(y) - 18, text, color, t: 0, big });
}
function burst(x, y, color, n = 16, speed = 90) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, s = speed * (0.3 + rng());
    G.particles.push({ x: tileCX(x), y: tileCY(y), vx: Math.cos(a) * s, vy: Math.sin(a) * s - 30,
                       t: 0, life: 0.45 + rng() * 0.5, color, r: 1.5 + rng() * 2.5 });
  }
}

// ------------------------------------------------------------- missions
function startMission(idx) {
  const m = MISSIONS[idx];
  G.mission = idx; G.round = 1; G.phase = 'player'; G.screen = 'battle';
  G.selected = null; G.mode = 'idle'; G.reach = new Map(); G.targets = [];
  G.forecast = null; G.log = []; G.particles = []; G.floaters = [];
  G.waveAnnounced = false; G.waveDone = !m.wave; G.busy = false;
  G.runToken++; G.help = false; G.prevPos = null;
  nextId = 1;
  G.units = [
    ...m.players.map(([cls, name, x, y]) => makeUnit(cls, name, x, y, 'player')),
    ...m.enemies.map(([cls, name, x, y]) => makeUnit(cls, name, x, y, 'enemy')),
  ];
  G.cursor = { x: m.players[0][2], y: m.players[0][3] };
  log(m.name, '#e8b64c'); log(m.objective);
  banner(m.name, m.intro);
  setStatus(`${m.name}. ${m.objective} Your move.`);
}
function setStatus(s) {
  const el = document.getElementById('status');
  if (el) el.textContent = s;
}

// ------------------------------------------------------------ movement
// Dijkstra over terrain costs. Allies may be passed through but not
// stopped on; enemies block entirely; impassable terrain blocks.
function reachable(u) {
  const mov = u.pinned ? 0 : CLASSES[u.cls].mov;
  const best = new Map([[key(u.x, u.y), { x: u.x, y: u.y, cost: 0, path: [{ x: u.x, y: u.y }] }]]);
  const queue = [best.get(key(u.x, u.y))];
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!inBoard(nx, ny)) continue;
      const step = terrainAt(nx, ny).cost;
      if (!isFinite(step)) continue;
      const occ = unitAt(nx, ny);
      if (occ && occ.team !== u.team) continue;
      const cost = cur.cost + step;
      if (cost > mov) continue;
      const k = key(nx, ny);
      if (!best.has(k) || cost < best.get(k).cost) {
        const node = { x: nx, y: ny, cost, path: [...cur.path, { x: nx, y: ny }] };
        best.set(k, node); queue.push(node);
      }
    }
  }
  // Cannot end on an occupied tile (except staying put).
  for (const [k, node] of [...best]) {
    const occ = unitAt(node.x, node.y);
    if (occ && occ !== u) best.delete(k);
  }
  return best;
}
// Tiles a unit could strike from a given tile (its basic range ring).
function rangeTiles(u, from = u) {
  const [lo, hi] = CLASSES[u.cls].range;
  const out = [];
  for (let x = 0; x < COLS; x++) for (let y = 0; y < ROWS; y++) {
    const d = Math.abs(x - from.x) + Math.abs(y - from.y);
    if (d >= lo && d <= hi) out.push({ x, y });
  }
  return out;
}
function targetsFrom(u, from = u) {
  const [lo, hi] = CLASSES[u.cls].range;
  return G.units.filter((t) => alive(t) && t !== u && dist(from, t) >= lo && dist(from, t) <= hi &&
    (u.cls === 'healer' ? (t.team === u.team || t.team !== u.team) : t.team !== u.team));
}

// -------------------------------------------------------------- combat
function flankBonus(att, def) {
  // +2 damage when a second ally of the attacker stands beside the target.
  return G.units.some((u) => alive(u) && u !== att && u.team === att.team && dist(u, def) === 1) ? 2 : 0;
}
function calcHit(att, def, from = att) {
  const a = CLASSES[att.cls];
  const terr = terrainAt(def.x, def.y);
  const ranged = a.range[1] > 1;
  const hill = ranged && terrainChar(from.x, from.y) === 'H';
  const flank = flankBonus(att, def);
  const dmg = Math.max(1, a.atk + att.buffAtk - CLASSES[def.cls].def - def.buffDef - terr.def + (hill ? 1 : 0) + flank);
  const hit = clamp(a.hit - terr.avo + (hill ? 10 : 0) + (flank ? 10 : 0), 5, 100);
  return { dmg, hit, crit: 10, flank, hill, terrDef: terr.def };
}
function forecastFor(att, def) {
  const f = calcHit(att, def);
  const [lo, hi] = CLASSES[def.cls].range;
  const d = dist(att, def);
  const counter = def.cls !== 'healer' && d >= lo && d <= hi ? calcHit(def, att) : null;
  return { att, def, ...f, counter, lethal: f.dmg >= def.hp };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function animateMove(u, path, token) {
  for (const step of path.slice(1)) {
    const sx = u.px, sy = u.py, ex = tileCX(step.x), ey = tileCY(step.y);
    sfx.step();
    for (let i = 1; i <= 6; i++) {
      if (token !== G.runToken) return;
      u.px = sx + (ex - sx) * (i / 6); u.py = sy + (ey - sy) * (i / 6);
      await sleep(16);
    }
    u.x = step.x; u.y = step.y;
  }
  u.px = tileCX(u.x); u.py = tileCY(u.y);
}
async function strike(att, def, token, opts = {}) {
  // One swing/shot: lunge or projectile, hit roll, damage, death.
  const ranged = CLASSES[att.cls].range[1] > 1 && dist(att, def) > 1;
  att.lx = Math.sign(def.x - att.x); att.ly = Math.sign(def.y - att.y);
  att.lunge = 1;
  if (att.cls === 'archer' || att.cls === 'spitter') sfx.bow();
  else if (att.cls === 'mage' || att.cls === 'boss') sfx.magic();
  else if (att.cls === 'healer') sfx.sword();
  else sfx.sword();
  if (ranged) {
    G.particles.push({ proj: true, x: att.px, y: att.py - 8, tx: def.px, ty: def.py - 8, t: 0, life: 0.22,
                       color: CLASSES[att.cls].color, r: 3.5 });
    await sleep(230);
  } else await sleep(170);
  if (token !== G.runToken) return;
  const f = calcHit(att, def);
  const roll = rng() * 100;
  if (roll > f.hit && !opts.sure) {
    floater(def.x, def.y, 'MISS', '#b8c4d4'); sfx.miss();
    log(`${att.name} misses ${def.name} (${f.hit}%).`);
    return;
  }
  const crit = rng() * 100 < f.crit;
  const dmg = crit ? Math.floor(f.dmg * 1.5) : f.dmg;
  def.hp = Math.max(0, def.hp - dmg);
  def.flash = 1; G.shake = Math.max(G.shake, crit ? 5 : 2.5);
  burst(def.x, def.y, CLASSES[def.cls].color, crit ? 26 : 15);
  floater(def.x, def.y, (crit ? 'CRIT ' : '') + '-' + dmg, crit ? '#ffd34d' : '#ff8a7a', crit);
  sfx.hurt();
  log(`${att.name} hits ${def.name} for ${dmg}${crit ? ' (crit)' : ''}${f.flank ? ' [flanked]' : ''}.`,
      att.team === 'player' ? '#a8e6a1' : '#f0a3a3');
  if (def.hp <= 0) await killUnit(def, token);
  else if (opts.pin) { def.pinned = true; floater(def.x, def.y, 'PINNED', '#9fd66e'); }
  // The Editor's Reject stamp splashes onto neighbours of the target.
  if (att.cls === 'boss' && !opts.noSplash) {
    sfx.stamp();
    for (const u of players()) {
      if (u !== def && dist(u, def) === 1) {
        u.hp = Math.max(0, u.hp - 4); u.flash = 1;
        floater(u.x, u.y, '-4 stamp', '#ff8a7a');
        if (u.hp <= 0) await killUnit(u, token);
      }
    }
  }
}
async function killUnit(u, token) {
  burst(u.x, u.y, '#ffffff', 30, 130);
  burst(u.x, u.y, CLASSES[u.cls].color, 24, 100);
  floater(u.x, u.y, u.team === 'enemy' ? 'ERASED' : 'FALLEN', '#ffffff', true);
  sfx.death();
  log(`${u.name} is ${u.team === 'enemy' ? 'erased from the sheet' : 'carried off the map'}.`,
      u.team === 'enemy' ? '#a8e6a1' : '#f0a3a3');
  if (u.team === 'enemy') G.stats.kills++; else G.stats.losses++;
  await sleep(260);
}
async function healUnit(healer, target, amount, token) {
  sfx.heal();
  const healed = Math.min(amount, target.maxhp - target.hp);
  target.hp += healed;
  burst(target.x, target.y, '#a8e6a1', 18, 60);
  floater(target.x, target.y, '+' + healed + ' HP', '#a8e6a1', true);
  log(`${healer.name} mends ${target.name} for ${healed} HP.`, '#a8e6a1');
  await sleep(320);
}

// ---------------------------------------------------------- turn flow
function select(u) {
  G.selected = u; G.mode = 'idle'; G.prevPos = null;
  G.reach = u && u.team === 'player' && !u.acted ? reachable(u) : new Map();
  G.targets = u ? targetsFrom(u) : [];
  G.forecast = null;
  if (u) { G.cursor = { x: u.x, y: u.y }; sfx.select(); }
}
function deselect() {
  G.selected = null; G.mode = 'idle'; G.reach = new Map(); G.targets = []; G.forecast = null; G.prevPos = null;
}
function finishUnit(u) {
  u.acted = true;
  deselect();
  checkEnd();
  if (G.screen === 'battle' && players().every((p) => p.acted)) {
    log('All surveyors have acted — the Redactors move.');
    setTimeout(() => { if (G.phase === 'player' && G.screen === 'battle') endPlayerTurn(); }, 450);
  }
}
async function playerAttack(att, def) {
  const token = G.runToken; G.busy = true; G.forecast = null;
  await strike(att, def, token);
  if (token !== G.runToken) return;
  // Counterattack if the defender lives and can reach back.
  if (alive(def) && alive(att) && def.cls !== 'healer') {
    const [lo, hi] = CLASSES[def.cls].range, d = dist(att, def);
    if (d >= lo && d <= hi) { log(`${def.name} counters!`); await strike(def, att, token); }
  }
  G.busy = false;
  if (token === G.runToken && G.screen === 'battle') finishUnit(att);
}
async function playerAbility(u, targetTile, targetUnit) {
  const token = G.runToken; G.busy = true; G.forecast = null;
  const cd = CLASSES[u.cls].abilityCd;
  if (u.cls === 'captain') {
    sfx.rally();
    for (const a of players()) if (dist(a, u) <= 2) { a.buffAtk = 3; burst(a.x, a.y, '#e8b64c', 12, 55); floater(a.x, a.y, '+3 ATK', '#e8b64c'); }
    log(`${u.name} rallies the crew: +3 ATK nearby.`, '#e8b64c');
    await sleep(420);
  } else if (u.cls === 'pike') {
    u.buffDef = 4; burst(u.x, u.y, '#7fd1c0', 14, 55);
    floater(u.x, u.y, 'BRACED +4 DEF', '#7fd1c0', true); sfx.rally();
    log(`${u.name} braces her pike.`, '#7fd1c0');
    await sleep(360);
  } else if (u.cls === 'archer' && targetUnit) {
    await strike(u, targetUnit, token, { pin: true });
  } else if (u.cls === 'mage' && targetTile) {
    sfx.magic(); await sleep(200); sfx.boom(); G.shake = 6;
    burst(targetTile.x, targetTile.y, '#f08a4b', 42, 150);
    burst(targetTile.x, targetTile.y, '#ffd34d', 24, 100);
    for (const t of [...enemies()]) {
      const d = Math.abs(t.x - targetTile.x) + Math.abs(t.y - targetTile.y);
      if (d <= 1) {
        const dmg = d === 0 ? 9 : 5;
        t.hp = Math.max(0, t.hp - dmg); t.flash = 1;
        floater(t.x, t.y, '-' + dmg + ' inkfire', '#f0a35e', d === 0);
        log(`Inkfire blooms on ${t.name} for ${dmg}.`, '#f0a35e');
        if (t.hp <= 0) await killUnit(t, token);
      }
    }
    await sleep(320);
  } else if (u.cls === 'healer' && targetUnit) {
    await healUnit(u, targetUnit, 11, token);
  }
  if (token !== G.runToken) return;
  u.cd = cd;
  G.busy = false;
  if (G.screen === 'battle') finishUnit(u);
}
function checkEnd() {
  if (G.screen !== 'battle') return false;
  if (players().length === 0) {
    G.screen = 'lost'; banner('THE SHEET IS BLANK', 'The Redactors win this coastline.', '#f0a3a3');
    sfx.defeat(); setStatus('Defeat. Press R to try the sheet again.');
    return true;
  }
  if (enemies().length === 0 && G.waveDone) {
    const last = G.mission === MISSIONS.length - 1;
    G.screen = last ? 'campaign' : 'won';
    G.unlocked = clamp(Math.max(G.unlocked, G.mission + 2), 1, 3);
    try { localStorage.setItem('inkbound-unlocked', String(G.unlocked)); } catch { /* ignore */ }
    banner(last ? 'THE ATLAS IS FINISHED' : 'SHEET COMPLETE',
           last ? 'Every coastline inked. The Editor files for unemployment.' : 'The coastline holds — for now.', '#a8e6a1');
    sfx.victory(); setStatus(last ? 'Campaign complete.' : 'Mission complete. Press Enter for the next sheet.');
    return true;
  }
  return false;
}
async function endPlayerTurn() {
  if (G.phase !== 'player' || G.busy || G.screen !== 'battle') return;
  deselect();
  G.phase = 'enemy'; G.busy = true;
  banner('REDACTORS’ TURN', 'They are rubbing out your work…', '#f0a3a3');
  sfx.enemyTurn();
  const token = G.runToken;
  await sleep(750);
  for (const e of [...enemies()]) {
    if (token !== G.runToken || G.screen !== 'battle') return;
    if (!alive(e)) continue;
    await enemyAct(e, token);
    if (checkEnd()) { G.busy = false; return; }
    await sleep(180);
  }
  if (token !== G.runToken) return;
  // --- new round ---
  G.round++; G.stats.rounds++;
  G.phase = 'player'; G.busy = false;
  for (const u of G.units) {
    u.acted = false; u.buffAtk = 0; u.buffDef = 0;
    if (u.cd > 0) u.cd--;
    if (alive(u) && terrainChar(u.x, u.y) === '*') {
      const healed = Math.min(3, u.maxhp - u.hp);
      if (healed > 0) { u.hp += healed; floater(u.x, u.y, '+3 trig', '#a8e6a1'); }
    }
  }
  for (const e of enemies()) e.pinned = false;
  for (const p of players()) p.pinned = false;
  const m = MISSIONS[G.mission];
  if (m.wave && !G.waveDone && G.round === m.wave.round - 1 && !G.waveAnnounced) {
    G.waveAnnounced = true;
    log('⚠ More Redactors are approaching the east edge!', '#ffd34d');
    banner('SOMETHING APPROACHES', 'Reinforcements arrive next round.', '#ffd34d');
  } else if (m.wave && !G.waveDone && G.round >= m.wave.round) {
    G.waveDone = true;
    for (const [cls, name, x, y] of m.wave.units) {
      let sx = x, sy = y;
      if (unitAt(sx, sy)) { const free = [[x, y - 1], [x, y + 1], [x - 1, y]].find(([a, b]) => inBoard(a, b) && !unitAt(a, b) && isFinite(terrainAt(a, b).cost)); if (free) [sx, sy] = free; }
      const u = makeUnit(cls, name, sx, sy, 'enemy');
      G.units.push(u); burst(sx, sy, '#e05d7a', 20, 80);
    }
    log('Reinforcements have arrived!', '#f0a3a3');
    banner('REINFORCEMENTS', 'Fresh erasers, straight from the margin.', '#f0a3a3');
    sfx.enemyTurn();
  } else {
    banner('ROUND ' + G.round + ' — YOUR MOVE', '', '#a8e6a1');
  }
  sfx.turn();
  setStatus(`Round ${G.round}. Your move. ${enemies().length} Redactors remain.`);
  const first = players().find((p) => !p.acted);
  if (first) G.cursor = { x: first.x, y: first.y };
}

// ------------------------------------------------------------ enemy AI
// Each Redactor scores every tile it can reach: expected damage and
// kill/priority bonuses for the best target from that tile, minus the
// danger of standing there, plus terrain defence. No target in reach
// means advancing on the nearest surveyor, preferring cover.
async function enemyAct(e, token) {
  const reach = reachable(e);
  const [lo, hi] = CLASSES[e.cls].range;
  let best = null;
  for (const node of reach.values()) {
    let score = terrainAt(node.x, node.y).def * 2.2 - node.cost * 0.15;
    // Danger: surveyors who could plausibly strike this tile next round.
    for (const p of players()) {
      const threat = CLASSES[p.cls].mov + CLASSES[p.cls].range[1];
      if (Math.abs(p.x - node.x) + Math.abs(p.y - node.y) <= threat) score -= CLASSES[p.cls].atk * 0.32;
    }
    let target = null, targetScore = -Infinity;
    for (const p of players()) {
      const d = Math.abs(p.x - node.x) + Math.abs(p.y - node.y);
      if (d < lo || d > hi) continue;
      const ghost = { ...e, x: node.x, y: node.y };
      const f = calcHit(ghost, p, node);
      let s = f.dmg * (f.hit / 100) * 2;
      if (f.dmg >= p.hp) s += 46;                       // secure the kill
      if (p.cls === 'healer') s += 11;                   // silence the mending
      if (p.cls === 'mage') s += 7;
      s += (1 - p.hp / p.maxhp) * 9;                     // finish the wounded
      if (e.cls === 'boss') s += players().filter((q) => q !== p && dist(q, p) === 1).length * 6;
      if (s > targetScore) { targetScore = s; target = p; }
    }
    if (target) score += 60 + targetScore;
    else {
      const nearest = Math.min(...players().map((p) => Math.abs(p.x - node.x) + Math.abs(p.y - node.y)));
      score += -nearest * 3.2;
    }
    if (!best || score > best.score) best = { node, target, score };
  }
  if (!best) return;
  if (best.node.path.length > 1) await animateMove(e, best.node.path, token);
  if (token !== G.runToken) return;
  e.acted = true;
  if (best.target && alive(best.target)) {
    await strike(e, best.target, token);
    if (token !== G.runToken) return;
    if (alive(best.target) && alive(e) && best.target.cls !== 'healer') {
      const [plo, phi] = CLASSES[best.target.cls].range, d = dist(e, best.target);
      if (d >= plo && d <= phi) { log(`${best.target.name} counters!`); await strike(best.target, e, token); }
    }
  } else {
    await sleep(140);
  }
}

// --------------------------------------------------------------- input
function tileFromEvent(ev) {
  const r = canvas.getBoundingClientRect();
  const mx = (ev.clientX - r.left) * (W / r.width);
  const my = (ev.clientY - r.top) * (H / r.height);
  return { mx, my, x: Math.floor((mx - BX) / TILE), y: Math.floor((my - BY) / TILE) };
}
function getButtons() {
  const b = [];
  if (G.screen === 'title') {
    MISSIONS.forEach((m, i) => b.push({ id: 'mission' + i, x: 340, y: 252 + i * 58, w: 600, h: 48,
      label: (i < G.unlocked ? '▶  ' : '🔒 ') + m.name, disabled: i >= G.unlocked }));
    return b;
  }
  if (G.screen === 'won') b.push({ id: 'next', x: 490, y: 330, w: 300, h: 48, label: '▶  Next sheet (Enter)' });
  if (G.screen === 'campaign') b.push({ id: 'again', x: 490, y: 330, w: 300, h: 48, label: '↻  Survey again (R)' });
  if (G.screen === 'lost') b.push({ id: 'retry', x: 490, y: 330, w: 300, h: 48, label: '↻  Re-ink this sheet (R)' });
  if (G.screen === 'battle') {
    const u = G.selected;
    b.push({ id: 'end', x: 24, y: 404, w: 104, h: 34, label: 'End turn (E)', disabled: G.phase !== 'player' || G.busy });
    b.push({ id: 'ability', x: 136, y: 404, w: 104, h: 34,
             label: u ? '✦ ' + CLASSES[u.cls].ability.split(' ')[0] + (u.cd > 0 ? ' (' + u.cd + ')' : ' (Q)') : '✦ Ability (Q)',
             disabled: !u || u.acted || u.cd > 0 || G.busy || G.phase !== 'player' });
    b.push({ id: 'wait', x: 24, y: 444, w: 104, h: 30, label: 'Wait (.)', disabled: !u || u.acted || G.busy });
    b.push({ id: 'help', x: 136, y: 444, w: 50, h: 30, label: 'Help' });
    b.push({ id: 'mute', x: 190, y: 444, w: 50, h: 30, label: isMuted() ? '🔇' : '🔊' });
  }
  return b;
}
async function clickTile(x, y) {
  if (!inBoard(x, y) || G.screen !== 'battle' || G.phase !== 'player' || G.busy) return;
  G.cursor = { x, y };
  const clicked = unitAt(x, y);
  const u = G.selected;
  // Ability targeting first.
  if (u && G.mode === 'ability') {
    if (u.cls === 'mage') {
      if (dist(u, { x, y }) <= 2) { G.mode = 'idle'; await playerAbility(u, { x, y }, null); }
      else sfx.deny();
      return;
    }
    if (clicked && ((u.cls === 'archer' && clicked.team === 'enemy' && dist(u, clicked) >= 2 && dist(u, clicked) <= 3) ||
                    (u.cls === 'healer' && clicked.team === 'player' && clicked.hp < clicked.maxhp && dist(u, clicked) >= 1 && dist(u, clicked) <= 2))) {
      G.mode = 'idle'; await playerAbility(u, null, clicked); return;
    }
    sfx.deny(); return;
  }
  if (u && !u.acted) {
    // Attack / mend a target in range from where the unit stands.
    if (clicked && clicked !== u && G.targets.includes(clicked)) {
      if (u.cls === 'healer' && clicked.team === 'player') {
        if (clicked.hp < clicked.maxhp) { await playerAbility(u, null, clicked); return; }
        sfx.deny(); return;
      }
      if (clicked.team === 'enemy') { await playerAttack(u, clicked); return; }
    }
    // Move to a highlighted tile.
    if (G.mode === 'idle' && G.reach.has(key(x, y)) && !(x === u.x && y === u.y)) {
      const node = G.reach.get(key(x, y));
      G.prevPos = { x: u.x, y: u.y };
      G.busy = true;
      await animateMove(u, node.path, G.runToken);
      G.busy = false;
      G.mode = 'action'; G.reach = new Map(); G.targets = targetsFrom(u);
      log(`${u.name} moves to ${'ABCDEFGHIJKL'[x]}${y + 1}. Choose an action, or Wait.`);
      return;
    }
    // Clicking the selected unit again = wait (after moving) / deselect.
    if (clicked === u) {
      if (G.mode === 'action') { finishUnit(u); }
      else deselect();
      return;
    }
  }
  if (clicked && clicked.team === 'player' && !clicked.acted) { select(clicked); return; }
  if (clicked) { // inspect any unit
    G.selected = clicked; G.mode = 'idle'; G.reach = new Map(); G.targets = [];
    G.forecast = null; sfx.cursor(); return;
  }
  if (u && G.mode === 'idle') deselect();
}
function useAbility() {
  const u = G.selected;
  if (!u || u.team !== 'player' || u.acted || u.cd > 0 || G.busy || G.phase !== 'player') { sfx.deny(); return; }
  if (u.cls === 'captain' || u.cls === 'pike') { playerAbility(u, null, null); return; }
  G.mode = 'ability';
  log(u.cls === 'mage' ? 'Choose a tile within 2 for Inkfire Bloom (Esc cancels).'
      : u.cls === 'archer' ? 'Choose an enemy at range 2-3 to pin (Esc cancels).'
      : 'Choose a wounded ally at range 1-2 to mend (Esc cancels).', '#ffd34d');
  sfx.select();
}
canvas.addEventListener('pointermove', (ev) => {
  const t = tileFromEvent(ev);
  G.hover = inBoard(t.x, t.y) ? { x: t.x, y: t.y } : null;
  if (G.hover && G.screen === 'battle') G.cursor = { ...G.hover };
  updateForecast();
});
canvas.addEventListener('pointerdown', (ev) => {
  ensureAudio();
  const t = tileFromEvent(ev);
  for (const b of getButtons()) {
    if (!b.disabled && t.mx >= b.x && t.mx <= b.x + b.w && t.my >= b.y && t.my <= b.y + b.h) {
      pressButton(b.id); return;
    }
  }
  if (G.help) { G.help = false; return; }
  clickTile(t.x, t.y);
});
function pressButton(id) {
  ensureAudio();
  if (id.startsWith('mission')) { startMission(Number(id.slice(7))); sfx.turn(); }
  else if (id === 'next') startMission(Math.min(2, G.mission + 1));
  else if (id === 'again') startMission(0);
  else if (id === 'retry') startMission(G.mission);
  else if (id === 'end') endPlayerTurn();
  else if (id === 'ability') useAbility();
  else if (id === 'wait' && G.selected) finishUnit(G.selected);
  else if (id === 'help') G.help = !G.help;
  else if (id === 'mute') setMuted(!isMuted());
}
function updateForecast() {
  const u = G.selected, h = G.hover;
  G.forecast = null;
  if (!u || !h || u.team !== 'player' || u.acted || G.mode === 'ability') return;
  const t = unitAt(h.x, h.y);
  if (t && t.team === 'enemy' && G.targets.includes(t)) G.forecast = forecastFor(u, t);
}
window.addEventListener('keydown', (ev) => {
  ensureAudio();
  const k = ev.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) ev.preventDefault();
  if (G.screen === 'title') {
    if (k === 'enter' || k === ' ') { startMission(0); sfx.turn(); }
    if (['1', '2', '3'].includes(k) && Number(k) <= G.unlocked) startMission(Number(k) - 1);
    return;
  }
  if (G.screen === 'won' && (k === 'enter' || k === ' ')) { startMission(Math.min(2, G.mission + 1)); return; }
  if ((G.screen === 'lost' || G.screen === 'campaign') && (k === 'r' || k === 'enter')) {
    startMission(G.screen === 'campaign' ? 0 : G.mission); return;
  }
  if (k === 'm') { setMuted(!isMuted()); return; }
  if (k === 'h') { G.help = !G.help; return; }
  if (G.screen !== 'battle') return;
  if (k === 'r') { startMission(G.mission); return; }
  if (G.phase !== 'player' || G.busy) return;
  const move = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0], s: [0, 1] };
  if (k === '.' && G.selected && !G.selected.acted && G.mode !== 'ability') { finishUnit(G.selected); return; }
  if (move[k]) {
    G.cursor.x = clamp(G.cursor.x + move[k][0], 0, COLS - 1);
    G.cursor.y = clamp(G.cursor.y + move[k][1], 0, ROWS - 1);
    G.hover = { ...G.cursor }; sfx.cursor(); updateForecast(); return;
  }
  if (k === 'enter' || k === ' ') { clickTile(G.cursor.x, G.cursor.y); return; }
  if (k === 'tab') {
    ev.preventDefault();
    const ready = players().filter((p) => !p.acted);
    if (ready.length) {
      const i = ready.indexOf(G.selected);
      select(ready[(i + 1) % ready.length]);
    }
    return;
  }
  if (k === 'e') { endPlayerTurn(); return; }
  if (k === 'q') { useAbility(); return; }
  if (k === 'escape') {
    if (G.help) G.help = false;
    else if (G.mode === 'ability') { G.mode = G.prevPos ? 'action' : 'idle'; }
    else if (G.mode === 'action' && G.selected && G.prevPos) {
      const u = G.selected; // undo the move
      u.x = G.prevPos.x; u.y = G.prevPos.y; u.px = tileCX(u.x); u.py = tileCY(u.y);
      select(u); log(`${u.name} steps back.`);
    } else deselect();
  }
});

// -------------------------------------------------------------- drawing
function rr(x, y, w, h, r = 8) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(str, x, y, { size = 13, color = '#f2e6c9', bold = false, align = 'left', font = 'Georgia, serif' } = {}) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${font}`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  ctx.fillText(str, x, y);
}
function wrap(str, x, y, maxW, lh, opts = {}) {
  const words = String(str).split(' ');
  let line = '', yy = y;
  ctx.font = `${opts.bold ? 'bold ' : ''}${opts.size ?? 12.5}px Georgia, serif`;
  for (const w of words) {
    const trial = line ? line + ' ' + w : w;
    if (ctx.measureText(trial).width > maxW && line) { text(line, x, yy, opts); line = w; yy += lh; }
    else line = trial;
  }
  if (line) { text(line, x, yy, opts); yy += lh; }
  return yy;
}
const hash2 = (x, y) => { let h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); };

function drawTerrainTile(x, y) {
  const px = BX + x * TILE, py = BY + y * TILE, ch = terrainChar(x, y);
  const base = { '.': '#e6d7ae', 'r': '#d9c08d', 'F': '#cfe0b4', 'H': '#e2cf9e', '~': '#7fb6c9',
                 '=': '#a8c8d4', '*': '#efe0b8', '#': '#b9b3a4', 's': '#ecd9a0' }[ch] || '#e6d7ae';
  ctx.fillStyle = ch === '=' ? '#a8c8d4' : base;
  ctx.fillRect(px, py, TILE, TILE);
  // parchment grain
  ctx.fillStyle = 'rgba(120,90,40,0.10)';
  for (let i = 0; i < 3; i++) ctx.fillRect(px + hash2(x * 3 + i, y) * 40, py + hash2(x, y * 3 + i) * 40, 3, 1.4);
  ctx.strokeStyle = 'rgba(90,70,40,0.35)'; ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
  const cx = px + TILE / 2, cy = py + TILE / 2;
  if (ch === 'F') {
    for (const [ox, oy, s] of [[-11, 4, 1], [9, 6, 0.85], [0, -8, 1.1]]) {
      ctx.fillStyle = '#3f7a4a';
      ctx.beginPath(); ctx.moveTo(cx + ox, cy + oy - 13 * s); ctx.lineTo(cx + ox - 8 * s, cy + oy + 6 * s);
      ctx.lineTo(cx + ox + 8 * s, cy + oy + 6 * s); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#5d4226'; ctx.fillRect(cx + ox - 1.5, cy + oy + 6 * s, 3, 5);
    }
  } else if (ch === 'H') {
    ctx.strokeStyle = '#a97e3f'; ctx.lineWidth = 1.6;
    for (const r of [15, 10, 5]) { ctx.beginPath(); ctx.ellipse(cx, cy + 4, r, r * 0.55, 0, Math.PI, 0); ctx.stroke(); }
    ctx.fillStyle = '#a97e3f'; ctx.beginPath(); ctx.arc(cx, cy - 3, 2, 0, 7); ctx.fill();
  } else if (ch === '~' || ch === '=') {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.6;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      for (let s = 0; s <= 4; s++) {
        const wx = px + 4 + s * 9.5, wy = py + 11 + i * 12 + Math.sin(s * 1.7 + x + i) * 2.4;
        s === 0 ? ctx.moveTo(wx, wy) : ctx.lineTo(wx, wy);
      }
      ctx.stroke();
    }
    if (ch === '=') {
      ctx.fillStyle = '#8a6238'; ctx.fillRect(px, cy - 9, TILE, 18);
      ctx.strokeStyle = '#5d4226'; ctx.lineWidth = 1.4;
      for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(px + 5 + i * 9.5, cy - 9); ctx.lineTo(px + 5 + i * 9.5, cy + 9); ctx.stroke(); }
      ctx.fillStyle = '#6e4f2c'; ctx.fillRect(px, cy - 11, TILE, 3); ctx.fillRect(px, cy + 8, TILE, 3);
    }
  } else if (ch === '*') {
    ctx.strokeStyle = '#b8860b'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy, 11, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - 15); ctx.lineTo(cx, cy + 15); ctx.moveTo(cx - 15, cy); ctx.lineTo(cx + 15, cy); ctx.stroke();
    ctx.fillStyle = '#e8b64c'; ctx.beginPath(); ctx.arc(cx, cy, 4, 0, 7); ctx.fill();
  } else if (ch === '#') {
    ctx.fillStyle = '#8d8778';
    ctx.beginPath(); ctx.moveTo(cx - 15, cy + 12); ctx.lineTo(cx - 6, cy - 11); ctx.lineTo(cx + 5, cy - 15);
    ctx.lineTo(cx + 15, cy + 12); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#a49d8c';
    ctx.beginPath(); ctx.moveTo(cx - 6, cy - 11); ctx.lineTo(cx + 5, cy - 15); ctx.lineTo(cx + 7, cy + 12); ctx.lineTo(cx - 2, cy + 12); ctx.closePath(); ctx.fill();
  } else if (ch === 'r') {
    ctx.strokeStyle = 'rgba(140,105,55,0.6)'; ctx.lineWidth = 2; ctx.setLineDash([5, 5]);
    ctx.beginPath(); ctx.moveTo(cx, py); ctx.lineTo(cx, py + TILE); ctx.stroke(); ctx.setLineDash([]);
  } else if (ch === 's') {
    ctx.fillStyle = 'rgba(160,120,50,0.5)';
    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.arc(px + 6 + hash2(x + i, y * 2) * 34, py + 6 + hash2(x * 2, y + i) * 34, 1.6, 0, 7); ctx.fill(); }
  }
}
function drawGlyph(glyph, cx, cy, s, color) {
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2.7 * s; ctx.lineCap = 'round';
  const p = (dx, dy) => [cx + dx * 13 * s, cy + dy * 13 * s];
  const line = (a, b, c, d) => { ctx.beginPath(); ctx.moveTo(...p(a, b)); ctx.lineTo(...p(c, d)); ctx.stroke(); };
  if (glyph === 'sword') { line(-0.5, 0.6, 0.55, -0.65); line(-0.65, 0.25, -0.15, 0.75); line(0.55, -0.65, 0.3, -0.4); }
  else if (glyph === 'pike') { line(-0.15, 0.75, 0.15, -0.45); ctx.beginPath(); ctx.moveTo(...p(0.15, -0.8)); ctx.lineTo(...p(-0.02, -0.4)); ctx.lineTo(...p(0.32, -0.4)); ctx.closePath(); ctx.fill(); }
  else if (glyph === 'bow') { ctx.beginPath(); ctx.arc(cx - 2 * s, cy, 11 * s, -1.15, 1.15); ctx.stroke(); line(0.28, -0.72, 0.28, 0.72); line(-0.45, 0, 0.62, 0); }
  else if (glyph === 'flame') { ctx.beginPath(); ctx.moveTo(...p(0, -0.8)); ctx.quadraticCurveTo(...p(0.55, -0.1), ...p(0.3, 0.45)); ctx.quadraticCurveTo(...p(0.1, 0.8), ...p(-0.25, 0.6)); ctx.quadraticCurveTo(...p(-0.6, 0.1), ...p(0, -0.8)); ctx.fill(); }
  else if (glyph === 'cross') { ctx.fillRect(cx - 2.4 * s, cy - 10 * s, 4.8 * s, 20 * s); ctx.fillRect(cx - 10 * s, cy - 2.4 * s, 20 * s, 4.8 * s); }
  else if (glyph === 'claw') { for (const o of [-0.4, 0, 0.4]) { ctx.beginPath(); ctx.moveTo(...p(o, -0.65)); ctx.quadraticCurveTo(...p(o + 0.25, 0), ...p(o - 0.1, 0.7)); ctx.stroke(); } }
  else if (glyph === 'fist') { ctx.beginPath(); ctx.arc(cx, cy, 10 * s, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(0,0,0,0.35)'; for (const o of [-0.35, 0, 0.35]) { ctx.beginPath(); ctx.arc(cx + o * 14 * s, cy - 4 * s, 2.6 * s, 0, 7); ctx.fill(); } }
  else if (glyph === 'drop') { ctx.beginPath(); ctx.moveTo(...p(0, -0.8)); ctx.quadraticCurveTo(...p(0.6, 0.25), ...p(0.32, 0.6)); ctx.quadraticCurveTo(...p(0, 0.85), ...p(-0.32, 0.6)); ctx.quadraticCurveTo(...p(-0.6, 0.25), ...p(0, -0.8)); ctx.fill(); }
  else if (glyph === 'eye') { ctx.beginPath(); ctx.ellipse(cx, cy, 13 * s, 7.5 * s, 0, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(cx, cy, 3.6 * s, 0, 7); ctx.fill(); }
  else if (glyph === 'quill') { ctx.beginPath(); ctx.moveTo(...p(-0.55, 0.75)); ctx.quadraticCurveTo(...p(-0.4, -0.55), ...p(0.65, -0.8)); ctx.quadraticCurveTo(...p(0.45, 0.25), ...p(-0.55, 0.75)); ctx.fill(); line(-0.55, 0.75, 0.45, -0.55); }
}
function drawUnit(u) {
  if (!alive(u)) return;
  const c = CLASSES[u.cls];
  const bob = SHOT ? 0 : Math.sin(G.time * 2.4 + u.id * 1.7) * 1.2;
  const lungeOff = u.lunge > 0 ? Math.sin((1 - u.lunge) * Math.PI) * 9 : 0;
  const cx = u.px + u.lx * lungeOff, cy = u.py + bob + u.ly * lungeOff;
  const R = u.cls === 'boss' || u.cls === 'brute' ? 19 : 16.5;
  ctx.fillStyle = 'rgba(40,25,10,0.35)';
  ctx.beginPath(); ctx.ellipse(u.px, u.py + 16, R * 0.85, 5, 0, 0, 7); ctx.fill();
  const grad = ctx.createRadialGradient(cx - 5, cy - 6, 3, cx, cy, R);
  grad.addColorStop(0, u.team === 'player' ? '#fdf6dd' : '#3a2438');
  grad.addColorStop(1, u.team === 'player' ? '#e3d3a8' : '#1d1426');
  ctx.fillStyle = u.flash > 0 ? '#ffffff' : grad;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
  ctx.lineWidth = u === G.selected ? 3.4 : 2.4;
  ctx.strokeStyle = u.acted && u.team === 'player' ? '#8a8578' : c.color;
  ctx.stroke();
  if (u === G.selected) {
    ctx.strokeStyle = 'rgba(255,211,77,' + (0.55 + 0.4 * Math.sin(G.time * 5)) + ')';
    ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, R + 4.5, 0, 7); ctx.stroke();
  }
  ctx.globalAlpha = u.acted && u.team === 'player' ? 0.55 : 1;
  drawGlyph(c.glyph, cx, cy - 1, R / 16, u.team === 'player' ? '#33240e' : c.color);
  ctx.globalAlpha = 1;
  // HP bar + numbers
  const bw = 36, bx = u.px - bw / 2, by = u.py + R + 3;
  ctx.fillStyle = 'rgba(20,16,8,0.75)'; ctx.fillRect(bx - 1, by - 1, bw + 2, 7);
  ctx.fillStyle = u.hp / u.maxhp > 0.5 ? '#7fc95e' : u.hp / u.maxhp > 0.25 ? '#e8b64c' : '#e05d5d';
  ctx.fillRect(bx, by, bw * (u.hp / u.maxhp), 5);
  text(u.hp + '', u.px, by + 5, { size: 9.5, bold: true, color: '#fff', align: 'center', font: 'Arial, sans-serif' });
  if (u.pinned) text('📌', u.px + R - 2, u.py - R + 4, { size: 11, align: 'center' });
  if (u.buffAtk > 0) text('▲ATK', u.px, u.py - R - 3, { size: 9, bold: true, color: '#b8860b', align: 'center', font: 'Arial, sans-serif' });
  if (u.buffDef > 0) text('▲DEF', u.px, u.py - R - 3, { size: 9, bold: true, color: '#2e7a6a', align: 'center', font: 'Arial, sans-serif' });
}
function drawBoard() {
  // frame + coordinate letters
  ctx.fillStyle = '#2a2118'; rr(BX - 10, BY - 10, COLS * TILE + 20, ROWS * TILE + 20, 10); ctx.fill();
  ctx.strokeStyle = '#c9a45c'; ctx.lineWidth = 1.6; rr(BX - 10, BY - 10, COLS * TILE + 20, ROWS * TILE + 20, 10); ctx.stroke();
  for (let x = 0; x < COLS; x++) text('ABCDEFGHIJKL'[x], tileCX(x), BY + ROWS * TILE + 20, { size: 10, color: '#c9a45c', align: 'center', font: 'Arial, sans-serif' });
  for (let y = 0; y < ROWS; y++) text(y + 1 + '', BX - 15, tileCY(y) + 3.5, { size: 10, color: '#c9a45c', align: 'center', font: 'Arial, sans-serif' });
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) drawTerrainTile(x, y);
  const u = G.selected;
  // movement range
  if (u && G.mode === 'idle' && u.team === 'player' && !u.acted) {
    for (const node of G.reach.values()) {
      if (node.x === u.x && node.y === u.y) continue;
      ctx.fillStyle = 'rgba(64,145,220,0.38)';
      ctx.fillRect(BX + node.x * TILE + 2, BY + node.y * TILE + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = 'rgba(30,90,160,0.8)'; ctx.lineWidth = 1.4;
      ctx.strokeRect(BX + node.x * TILE + 2.5, BY + node.y * TILE + 2.5, TILE - 5, TILE - 5);
    }
    // attack ring from current tile
    for (const t of rangeTiles(u)) {
      const occ = unitAt(t.x, t.y);
      ctx.strokeStyle = occ && occ.team === 'enemy' ? 'rgba(224,60,60,1)' : 'rgba(224,60,60,0.75)';
      ctx.lineWidth = occ && occ.team === 'enemy' ? 3.2 : 2.4;
      const px = BX + t.x * TILE, py = BY + t.y * TILE;
      ctx.beginPath();
      ctx.moveTo(px + 4, py + 12); ctx.lineTo(px + 4, py + 4); ctx.lineTo(px + 12, py + 4);
      ctx.moveTo(px + TILE - 12, py + 4); ctx.lineTo(px + TILE - 4, py + 4); ctx.lineTo(px + TILE - 4, py + 12);
      ctx.moveTo(px + TILE - 4, py + TILE - 12); ctx.lineTo(px + TILE - 4, py + TILE - 4); ctx.lineTo(px + TILE - 12, py + TILE - 4);
      ctx.moveTo(px + 12, py + TILE - 4); ctx.lineTo(px + 4, py + TILE - 4); ctx.lineTo(px + 4, py + TILE - 12);
      ctx.stroke();
    }
    // path preview to hovered reachable tile
    if (G.hover && G.reach.has(key(G.hover.x, G.hover.y))) {
      const path = G.reach.get(key(G.hover.x, G.hover.y)).path;
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3; ctx.setLineDash([6, 4]);
      ctx.beginPath();
      path.forEach((s, i) => i === 0 ? ctx.moveTo(tileCX(s.x), tileCY(s.y)) : ctx.lineTo(tileCX(s.x), tileCY(s.y)));
      ctx.stroke(); ctx.setLineDash([]);
    }
  }
  // ability targeting overlay
  if (u && G.mode === 'ability') {
    const tiles = u.cls === 'mage'
      ? Array.from({ length: COLS * ROWS }, (_, i) => ({ x: i % COLS, y: Math.floor(i / COLS) })).filter((t) => dist(u, t) <= 2)
      : rangeTiles({ ...u, cls: u.cls });
    for (const t of tiles) {
      ctx.fillStyle = 'rgba(240,138,75,0.4)';
      ctx.fillRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
    }
    if (u.cls === 'mage' && G.hover && dist(u, G.hover) <= 2) {
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = G.hover.x + dx, y = G.hover.y + dy;
        if (!inBoard(x, y)) continue;
        ctx.fillStyle = dx === 0 && dy === 0 ? 'rgba(255,80,40,0.55)' : 'rgba(255,140,60,0.45)';
        ctx.fillRect(BX + x * TILE + 1, BY + y * TILE + 1, TILE - 2, TILE - 2);
        ctx.strokeStyle = '#ff5a2a'; ctx.lineWidth = 2;
        ctx.strokeRect(BX + x * TILE + 1.5, BY + y * TILE + 1.5, TILE - 3, TILE - 3);
      }
    }
  }
  // targets after moving pulse
  if (u && G.mode === 'action') {
    for (const t of G.targets) {
      ctx.strokeStyle = t.team === 'enemy' ? '#e03c3c' : '#5ea85e';
      ctx.lineWidth = 3;
      ctx.strokeRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
    }
  }
  // cursor
  if (G.screen === 'battle') {
    ctx.strokeStyle = '#fff3c9'; ctx.lineWidth = 2.2;
    ctx.strokeRect(BX + G.cursor.x * TILE + 1, BY + G.cursor.y * TILE + 1, TILE - 2, TILE - 2);
  }
  const sorted = [...G.units].filter(alive).sort((a, b) => a.py - b.py);
  for (const un of sorted) drawUnit(un);
  // enemy intent arrows (who each Redactor is eyeing)
  if (G.phase === 'player' && G.screen === 'battle') {
    ctx.strokeStyle = 'rgba(224,93,122,0.35)'; ctx.lineWidth = 1.6; ctx.setLineDash([3, 5]);
    for (const e of enemies()) {
      const near = players().sort((a, b) => dist(e, a) - dist(e, b))[0];
      if (near && dist(e, near) <= CLASSES[e.cls].mov + CLASSES[e.cls].range[1]) {
        ctx.beginPath(); ctx.moveTo(e.px, e.py); ctx.lineTo(near.px, near.py); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
  }
}
function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(24,30,44,0.92)'; rr(x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(201,164,92,0.55)'; ctx.lineWidth = 1.4; rr(x, y, w, h, 10); ctx.stroke();
}
function drawHeader() {
  ctx.fillStyle = '#141c2a'; ctx.fillRect(0, 0, W, 44);
  ctx.fillStyle = '#c9a45c'; ctx.fillRect(0, 44, W, 2);
  text('INKBOUND SURVEY', 18, 29, { size: 19, bold: true, color: '#f2e6c9' });
  text('Tactics of the Unfinished Map', 252, 29, { size: 13, color: '#9db2c8' });
  if (G.screen !== 'title') {
    const m = MISSIONS[G.mission];
    text(m.name, 560, 29, { size: 15, bold: true, color: '#e8b64c' });
    const phaseTxt = G.screen !== 'battle' ? '' : G.phase === 'player' ? '● YOUR MOVE' : '● REDACTORS';
    text(`Round ${G.round}   ${phaseTxt}   Redactors left: ${enemies().length}${G.waveDone ? '' : ' + more coming'}`,
         1262, 29, { size: 13.5, bold: true, align: 'right', color: G.phase === 'player' ? '#a8e6a1' : '#f0a3a3', font: 'Arial, sans-serif' });
  } else {
    text('3 sheets · 5 surveyors · 1 very rude editor', 1262, 29, { size: 13.5, align: 'right', color: '#9db2c8' });
  }
}
function drawLeftPanel() {
  panel(12, 52, 240, 344);
  const m = MISSIONS[G.mission];
  text('OBJECTIVE', 26, 76, { size: 11, bold: true, color: '#c9a45c', font: 'Arial, sans-serif' });
  let y = wrap(m.objective, 26, 94, 212, 16, { size: 13, color: '#f2e6c9' });
  ctx.strokeStyle = 'rgba(201,164,92,0.4)'; ctx.beginPath(); ctx.moveTo(26, y + 2); ctx.lineTo(238, y + 2); ctx.stroke();
  const u = G.selected || unitAt(G.cursor.x, G.cursor.y);
  if (u) {
    const c = CLASSES[u.cls];
    ctx.fillStyle = u.team === 'player' ? '#fdf6dd' : '#2a1c30';
    ctx.beginPath(); ctx.arc(52, y + 38, 21, 0, 7); ctx.fill();
    ctx.strokeStyle = c.color; ctx.lineWidth = 2.6; ctx.stroke();
    drawGlyph(c.glyph, 52, y + 37, 1.15, u.team === 'player' ? '#4a3a1c' : c.color);
    text(u.name, 84, y + 32, { size: 16, bold: true, color: '#fff' });
    text(c.title + (u.team === 'enemy' ? ' · Redactor' : ''), 84, y + 50, { size: 11.5, color: '#9db2c8' });
    // HP bar
    ctx.fillStyle = 'rgba(255,255,255,0.14)'; rr(26, y + 68, 212, 13, 4); ctx.fill();
    ctx.fillStyle = u.hp / u.maxhp > 0.5 ? '#7fc95e' : u.hp / u.maxhp > 0.25 ? '#e8b64c' : '#e05d5d';
    if (u.hp > 0) { rr(26, y + 68, 212 * (u.hp / u.maxhp), 13, 4); ctx.fill(); }
    text(`HP ${u.hp} / ${u.maxhp}`, 132, y + 78.5, { size: 11, bold: true, align: 'center', color: '#10151f', font: 'Arial, sans-serif' });
    const stats = [
      ['ATK', c.atk + (u.buffAtk ? ' +' + u.buffAtk : '')], ['DEF', c.def + (u.buffDef ? ' +' + u.buffDef : '')],
      ['MOVE', u.pinned ? '0 📌' : c.mov], ['RANGE', c.range[0] === c.range[1] ? c.range[0] : c.range[0] + '–' + c.range[1]],
      ['HIT', c.hit + '%'], ['STATE', u.team === 'enemy' ? 'hostile' : u.acted ? 'acted ✓' : 'ready'],
    ];
    stats.forEach(([k, v], i) => {
      const sx = 26 + (i % 3) * 72, sy = y + 104 + Math.floor(i / 3) * 34;
      text(k, sx, sy, { size: 9.5, bold: true, color: '#8fa3ba', font: 'Arial, sans-serif' });
      text(String(v), sx, sy + 17, { size: 15, bold: true, color: '#f2e6c9', font: 'Arial, sans-serif' });
    });
    let yy = y + 178;
    if (c.ability) {
      text('✦ ' + c.ability + (u.cd > 0 ? `  (cooldown ${u.cd})` : u.team === 'player' ? '  [Q]' : ''),
           26, yy, { size: 13, bold: true, color: u.cd > 0 ? '#8fa3ba' : '#ffd34d' });
      yy = wrap(c.blurb, 26, yy + 17, 212, 15, { size: 11.5, color: '#c8d4e4' });
    } else {
      yy = wrap(c.blurb, 26, yy, 212, 15, { size: 11.5, color: '#c8d4e4' });
    }
  } else {
    wrap('Click a surveyor to see movement (blue) and attack range (red corners). Tab cycles ready units.',
         26, y + 26, 212, 17, { size: 13, color: '#c8d4e4' });
  }
  // terrain under cursor
  const t = terrainAt(G.cursor.x, G.cursor.y);
  ctx.strokeStyle = 'rgba(201,164,92,0.4)'; ctx.beginPath(); ctx.moveTo(26, 330); ctx.lineTo(238, 330); ctx.stroke();
  text(`${'ABCDEFGHIJKL'[G.cursor.x]}${G.cursor.y + 1} · ${t.name}`, 26, 350, { size: 13, bold: true, color: '#e8b64c' });
  wrap(t.blurb, 26, 368, 212, 15, { size: 11.5, color: '#c8d4e4' });
}
function railRow(u, x, y, w) {
  const c = CLASSES[u.cls];
  ctx.fillStyle = u === G.selected ? 'rgba(255,211,77,0.18)' : 'rgba(255,255,255,0.045)';
  rr(x, y, w, 21, 5); ctx.fill();
  ctx.fillStyle = c.color; ctx.beginPath(); ctx.arc(x + 12, y + 10.5, 6.5, 0, 7); ctx.fill();
  drawGlyph(c.glyph, x + 12, y + 10, 0.42, '#141c2a');
  const label = u.name.length > 15 ? c.title.split(' ').slice(-1)[0] : u.name;
  text(label, x + 24, y + 15, { size: 11.5, color: u.acted && u.team === 'player' ? '#7d8ea3' : '#f2e6c9' });
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(x + w - 62, y + 7, 40, 7);
  ctx.fillStyle = u.hp / u.maxhp > 0.5 ? '#7fc95e' : u.hp / u.maxhp > 0.25 ? '#e8b64c' : '#e05d5d';
  ctx.fillRect(x + w - 62, y + 7, 40 * (u.hp / u.maxhp), 7);
  text(u.acted && u.team === 'player' ? '✓' : u.hp + '', x + w - 8, y + 15,
       { size: 11, bold: true, align: 'right', color: '#c8d4e4', font: 'Arial, sans-serif' });
}
function drawRightPanel() {
  panel(836, 52, 432, 344);
  text('TURN ORDER', 852, 74, { size: 11, bold: true, color: '#c9a45c', font: 'Arial, sans-serif' });
  text(G.phase === 'player' ? 'surveyors act, then Redactors' : 'Redactors are moving…', 1252, 74,
       { size: 11, align: 'right', color: '#9db2c8' });
  text('SURVEYORS', 852, 94, { size: 10, bold: true, color: '#a8e6a1', font: 'Arial, sans-serif' });
  text('REDACTORS', 1066, 94, { size: 10, bold: true, color: '#f0a3a3', font: 'Arial, sans-serif' });
  players().forEach((u, i) => railRow(u, 852, 100 + i * 24, 202));
  enemies().slice(0, 7).forEach((u, i) => railRow(u, 1066, 100 + i * 24, 186));
  if (enemies().length > 7) text('+' + (enemies().length - 7) + ' more', 1159, 100 + 7 * 24 + 14, { size: 11, align: 'center', color: '#f0a3a3' });
  const fy = 100 + 7 * 24 + 8;
  ctx.strokeStyle = 'rgba(201,164,92,0.4)'; ctx.beginPath(); ctx.moveTo(852, fy - 6); ctx.lineTo(1252, fy - 6); ctx.stroke();
  if (G.forecast) {
    const f = G.forecast;
    text('⚔ FORECAST', 852, fy + 14, { size: 12, bold: true, color: '#ffd34d', font: 'Arial, sans-serif' });
    text(`${f.att.name}  →  ${f.def.name}`, 1252, fy + 14, { size: 12.5, bold: true, align: 'right', color: '#fff' });
    const bits = [`DMG ${f.dmg}${f.lethal ? ' ☠ LETHAL' : ''}`, `HIT ${f.hit}%`, `CRIT ${f.crit}%`];
    if (f.flank) bits.push('FLANK +2');
    if (f.hill) bits.push('HIGH GROUND');
    if (f.terrDef) bits.push('COVER −' + f.terrDef);
    text(bits.join('   ·   '), 852, fy + 36, { size: 14, bold: true, color: f.lethal ? '#ffd34d' : '#a8e6a1', font: 'Arial, sans-serif' });
    text(f.counter ? `Counter: ${f.counter.dmg} DMG at ${f.counter.hit}% — ${f.att.name} would be left on ${Math.max(0, f.att.hp - f.counter.dmg)} HP`
                   : 'No counterattack — strike freely.',
         852, fy + 56, { size: 12, color: f.counter ? '#f0a3a3' : '#9db2c8' });
  } else if (G.mode === 'ability' && G.selected) {
    text('✦ ' + CLASSES[G.selected.cls].ability.toUpperCase(), 852, fy + 14, { size: 12, bold: true, color: '#ffd34d', font: 'Arial, sans-serif' });
    wrap(CLASSES[G.selected.cls].blurb + ' Click a highlighted tile. Esc cancels.', 852, fy + 36, 400, 16, { size: 12.5, color: '#c8d4e4' });
  } else {
    text('FIELD NOTES', 852, fy + 14, { size: 12, bold: true, color: '#c9a45c', font: 'Arial, sans-serif' });
    const tip = G.selected && G.selected.team === 'player' && !G.selected.acted
      ? (G.mode === 'action' ? 'Now strike a red-framed foe, use ✦ ability (Q), or Wait. Esc undoes the move.'
         : 'Blue tiles: movement. Red corners: attack range. Hover a foe for the forecast, click to strike.')
      : 'Dashed pink lines show who each Redactor is eyeing. Forest and trig points blunt their hits; hills sharpen your shots; a friend beside your target adds FLANK +2.';
    wrap(tip, 852, fy + 36, 400, 16, { size: 12.5, color: '#c8d4e4' });
  }
  // battle log (last 3)
  const ly = 362;
  ctx.strokeStyle = 'rgba(201,164,92,0.4)'; ctx.beginPath(); ctx.moveTo(852, ly - 14); ctx.lineTo(1252, ly - 14); ctx.stroke();
  G.log.slice(-3).forEach((entry, i) => {
    const s = entry.msg.length > 62 ? entry.msg.slice(0, 61) + '…' : entry.msg;
    text(s, 852, ly + i * 16, { size: 11.5, color: entry.color });
  });
}
function drawButtons() {
  for (const b of getButtons()) {
    const hover = G.mouse && G.mouse.mx >= b.x && G.mouse.mx <= b.x + b.w && G.mouse.my >= b.y && G.mouse.my <= b.y + b.h;
    ctx.fillStyle = b.disabled ? 'rgba(60,68,84,0.7)' : hover ? '#8a6238' : '#5d4a2c';
    rr(b.x, b.y, b.w, b.h, 8); ctx.fill();
    ctx.strokeStyle = b.disabled ? '#4a5468' : '#e8b64c'; ctx.lineWidth = 1.6; rr(b.x, b.y, b.w, b.h, 8); ctx.stroke();
    text(b.label, b.x + b.w / 2, b.y + b.h / 2 + 5, { size: b.h > 40 ? 16 : 13.5, bold: true, align: 'center',
         color: b.disabled ? '#8fa3ba' : '#fdf6dd' });
  }
}
function drawFooter() {
  text('Click unit → blue tile to move → foe to strike   ·   Arrows/WASD cursor · Enter confirm · Tab next unit · Q ability · E end turn · Esc cancel/undo · H help · M mute · R restart',
       640, 472, { size: 12, align: 'center', color: '#8fa3ba' });
}
function drawTitle() {
  ctx.fillStyle = 'rgba(10,15,24,0.78)'; ctx.fillRect(0, 46, W, H - 46);
  text('INKBOUND SURVEY', 640, 128, { size: 54, bold: true, align: 'center', color: '#f2e6c9' });
  text('— Tactics of the Unfinished Map —', 640, 158, { size: 18, align: 'center', color: '#e8b64c' });
  wrap('The coastline is being erased. Lead five royal surveyors — captain, pikewoman, crossbow cartographer, ' +
       'pyre-ink alchemist and field chirurgeon — across three sheets of the atlas, and stop the Redactors ' +
       'before the Editor-in-Chief rejects the whole country.',
       390, 186, 500, 19, { size: 14.5, color: '#d8e2f0' });
  // centre the wrapped block visually by drawing a compass rose either side
  for (const cx of [300, 980]) {
    ctx.strokeStyle = 'rgba(201,164,92,0.8)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(cx, 196, 34, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, 196, 24, 0, 7); ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, r1 = i % 2 ? 24 : 34;
      ctx.beginPath(); ctx.moveTo(cx, 196); ctx.lineTo(cx + Math.cos(a) * r1, 196 + Math.sin(a) * r1); ctx.stroke();
    }
    text('N', cx, 152, { size: 13, bold: true, align: 'center', color: '#e8b64c' });
  }
  drawButtons();
  text('Enter starts Sheet I · keys 1–3 pick a sheet · sound on first click', 640, 452, { size: 12.5, align: 'center', color: '#8fa3ba' });
}
function drawEnd() {
  ctx.fillStyle = 'rgba(10,15,24,0.72)'; ctx.fillRect(0, 46, W, H - 46);
  const won = G.screen !== 'lost';
  text(G.screen === 'campaign' ? 'THE ATLAS IS FINISHED' : won ? '✓ SHEET COMPLETE' : '✗ THE SHEET IS BLANK',
       640, 168, { size: 42, bold: true, align: 'center', color: won ? '#a8e6a1' : '#f0a3a3' });
  const line = G.screen === 'campaign'
    ? 'Every coastline inked, every harbour named. The Editor-in-Chief has been filed under “miscellaneous”.'
    : won ? `${MISSIONS[G.mission].name} is safely inked. The survey rolls on.`
          : 'Your crew is scattered and the coast is gone — but a blank sheet can always be redrawn.';
  wrap(line, 440, 196, 400, 19, { size: 14.5, color: '#d8e2f0' });
  text(`Rounds ${G.round}   ·   Redactors erased ${G.stats.kills}   ·   Surveyors lost ${G.stats.losses}   ·   Crew standing ${players().length}/5`,
       640, 262, { size: 15, bold: true, align: 'center', color: '#f2e6c9', font: 'Arial, sans-serif' });
  // surviving crew tokens
  players().forEach((u, i) => {
    const cx = 640 + (i - (players().length - 1) / 2) * 64;
    ctx.fillStyle = '#fdf6dd'; ctx.beginPath(); ctx.arc(cx, 302, 20, 0, 7); ctx.fill();
    ctx.strokeStyle = CLASSES[u.cls].color; ctx.lineWidth = 2.6; ctx.stroke();
    drawGlyph(CLASSES[u.cls].glyph, cx, 301, 1.1, '#4a3a1c');
  });
  drawButtons();
}
function drawHelp() {
  ctx.fillStyle = 'rgba(8,12,20,0.88)'; ctx.fillRect(0, 46, W, H - 46);
  panel(290, 66, 700, 368);
  text('HOW TO SURVEY (AND FIGHT)', 640, 102, { size: 24, bold: true, align: 'center', color: '#f2e6c9' });
  const lines = [
    ['Your turn', 'Each of your 5 surveyors acts once, in any order: move (blue tiles), then strike, mend, use an ability, or Wait. Tab jumps to the next ready unit. E ends your turn.'],
    ['Ranges', 'Red corner marks show attack range from where a unit stands. Archers shoot 2–3 tiles (never point-blank); the alchemist 1–2; melee 1. Hover a foe to see DMG / HIT / CRIT and the counterattack before you commit.'],
    ['Terrain', 'Pine copse +2 DEF and −15% to be hit · contour hill +1 DEF and ranged +1 DMG/+10% hit · trig point +3 DEF and heals 3/round · tidal sand leaves you exposed · rivers need a bridge.'],
    ['Flanking', 'Strike a foe while another of your crew stands beside it: +2 DMG, +10% hit. The Redactors know this trick too — mind your backs.'],
    ['Abilities [Q]', 'Captain rallies (+3 ATK nearby) · pikewoman braces (+4 DEF) · archer pins (no move next round) · alchemist blooms inkfire over a tile and its neighbours · chirurgeon mends 11 HP.'],
    ['The Redactors', 'Erasers, brutes, ink spitters and margin wraiths pick their ground and their victims — they hunt your chirurgeon and finish the wounded. Dashed lines show their intentions. Reinforcements are announced a round ahead.'],
    ['Keys', 'Arrows/WASD cursor · Enter/Space confirm · Tab next · Q ability · . wait · E end turn · Esc cancel / undo move · H help · M mute · R restart sheet.'],
  ];
  let y = 128;
  for (const [head, body] of lines) {
    text(head, 322, y + 12, { size: 13.5, bold: true, color: '#e8b64c' });
    y = wrap(body, 452, y + 12, 506, 16, { size: 12.5, color: '#d8e2f0' }) + 7;
  }
  text('Click or press H to close', 640, 422, { size: 12.5, align: 'center', color: '#8fa3ba' });
}
function draw() {
  ctx.save();
  if (G.shake > 0.2) ctx.translate((rng() - 0.5) * G.shake, (rng() - 0.5) * G.shake);
  ctx.fillStyle = '#10151f'; ctx.fillRect(-8, -8, W + 16, H + 16);
  drawHeader();
  drawBoard();
  if (G.screen !== 'title') { drawLeftPanel(); drawRightPanel(); drawButtons(); drawFooter(); }
  // particles + floaters
  for (const p of G.particles) {
    ctx.globalAlpha = clamp(1 - p.t / p.life, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const f of G.floaters) {
    ctx.globalAlpha = clamp(1.4 - f.t, 0, 1);
    text(f.text, f.x, f.y - f.t * 34, { size: f.big ? 19 : 14.5, bold: true, align: 'center', color: f.color, font: 'Arial, sans-serif' });
  }
  ctx.globalAlpha = 1;
  // phase banner
  if (G.banner && G.screen === 'battle') {
    const a = SHOT ? 1 : clamp(Math.min(G.banner.t * 3, (2.4 - G.banner.t) * 2), 0, 1);
    if (a > 0) {
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(16,21,31,0.82)'; rr(380, 178, 520, G.banner.sub ? 66 : 50, 12); ctx.fill();
      ctx.strokeStyle = '#c9a45c'; ctx.lineWidth = 1.8; rr(380, 178, 520, G.banner.sub ? 66 : 50, 12); ctx.stroke();
      text(G.banner.text, 640, 212, { size: 25, bold: true, align: 'center', color: G.banner.color });
      if (G.banner.sub) text(G.banner.sub, 640, 234, { size: 13.5, align: 'center', color: '#d8e2f0' });
      ctx.globalAlpha = 1;
    }
  }
  if (G.screen === 'title') drawTitle();
  if (['won', 'lost', 'campaign'].includes(G.screen)) drawEnd();
  if (G.help) drawHelp();
  ctx.restore();
}

// ----------------------------------------------------------------- loop
let lastT = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  if (!SHOT) {
    G.time += dt;
    G.shake *= Math.pow(0.001, dt);
    if (G.banner) { G.banner.t += dt; if (G.banner.t > 2.4) G.banner = null; }
    for (const u of G.units) { u.flash = Math.max(0, u.flash - dt * 3); u.lunge = Math.max(0, u.lunge - dt * 4); }
    for (const p of G.particles) {
      p.t += dt;
      if (p.proj) { const k = clamp(p.t / p.life, 0, 1); p.x += (p.tx - p.x) * 0.35; p.y += (p.ty - p.y) * 0.35; if (k >= 1) p.t = p.life; }
      else { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; }
    }
    G.particles = G.particles.filter((p) => p.t < p.life);
    for (const f of G.floaters) f.t += dt;
    G.floaters = G.floaters.filter((f) => f.t < 1.5);
  }
  draw();
  requestAnimationFrame(frame);
}
function fit() {
  const scale = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = Math.floor(W * scale) + 'px';
  canvas.style.height = Math.floor(H * scale) + 'px';
}
addEventListener('resize', fit);
canvas.addEventListener('pointermove', (ev) => { G.mouse = tileFromEvent(ev); });

// ------------------------------------------------------- screenshot rig
// ?shot=range|forecast|bridge|boss freezes a real mid-battle scene
// (same code paths as play) so screenshots are honest renders.
function place(u, x, y, hp) { u.x = x; u.y = y; u.px = tileCX(x); u.py = tileCY(y); if (hp) u.hp = hp; }
function shotSetup(name) {
  if (name === 'range') {
    startMission(0); G.round = 2; G.banner = null;
    const [cap, pike, arch, mage, heal] = players();
    place(cap, 4, 3, 24); place(pike, 5, 4, 27); place(arch, 3, 2, 21);
    place(mage, 2, 5, 15); place(heal, 3, 4, 20);
    const es = enemies();
    place(es[0], 7, 3, 14); place(es[1], 8, 5, 22); place(es[2], 10, 2, 18);
    place(es[3], 7, 6, 17); place(es[4], 9, 4, 29);
    cap.acted = true; pike.buffDef = 4;
    log('Mara Vell hits Eraser for 8.', '#a8e6a1');
    log('Fenwick is ready — blue tiles move, red corners strike.');
    select(arch);
    G.hover = { x: 6, y: 2 }; G.cursor = { x: 6, y: 2 };
  } else if (name === 'forecast') {
    startMission(0); G.round = 3; G.banner = null;
    const [cap, pike, arch, mage, heal] = players();
    place(cap, 6, 3, 19); place(pike, 7, 4, 22); place(arch, 4, 1, 21);
    place(mage, 3, 5, 12); place(heal, 5, 5, 20);
    const es = enemies();
    place(es[0], 7, 3, 9); place(es[1], 8, 5, 16); place(es[2], 10, 2, 11);
    place(es[3], 6, 6, 17); place(es[4], 9, 4, 24);
    cap.buffAtk = 3; arch.acted = true; heal.acted = true;
    log('Mara Vell rallies the crew: +3 ATK nearby.', '#e8b64c');
    log('Odile stands beside the Eraser — flank ready.');
    select(cap);
    G.hover = { x: 7, y: 3 }; G.cursor = { x: 7, y: 3 };
    updateForecast();
    floater(7, 3, 'FLANK +2', '#ffd34d', true);
  } else if (name === 'bridge') {
    startMission(1); G.round = 3; G.waveDone = true;
    const [cap, pike, arch, mage, heal] = players();
    place(cap, 4, 2, 22); place(pike, 4, 5, 18); place(arch, 2, 1, 21);
    place(mage, 1, 4, 19); place(heal, 2, 3, 14);
    const es = enemies();
    place(es[0], 6, 2, 13); place(es[1], 6, 5, 22); place(es[2], 8, 3, 18);
    place(es[3], 7, 6, 9); place(es[4], 8, 4, 31); place(es[5], 9, 1, 18);
    const extra = makeUnit('wraith', 'Margin Wraith', 11, 0, 'enemy'); G.units.push(extra);
    banner('REINFORCEMENTS', 'Fresh erasers, straight from the margin.', '#f0a3a3');
    log('Reinforcements have arrived!', '#f0a3a3');
    log('Odile holds the south bridge alone…');
    select(pike);
    G.hover = { x: 5, y: 5 }; G.cursor = { x: 5, y: 5 };
  } else if (name === 'boss') {
    startMission(2); G.round = 5; G.banner = null; G.waveDone = true;
    const [cap, pike, arch, mage, heal] = players();
    place(cap, 6, 3, 17); place(pike, 6, 4, 20); place(arch, 4, 2, 13);
    place(mage, 7, 5, 19); place(heal, 5, 4, 16);
    const es = enemies();
    place(es[0], 8, 3, 31); place(es[1], 8, 4, 22); place(es[2], 10, 2, 18);
    place(es[3], 10, 5, 7); place(es[4], 7, 1, 17); place(es[5], 7, 6, 12);
    place(es[6], 7, 3, 8);
    cap.buffAtk = 3;
    log('The Editor-in-Chief raises his Reject stamp…', '#f0a3a3');
    log('Sable: “One bloom, three blots. Watch.”', '#f0a35e');
    select(mage);
    G.mode = 'ability';
    G.hover = { x: 8, y: 4 }; G.cursor = { x: 8, y: 4 };
    floater(8, 4, 'INKFIRE?', '#f0a35e', true);
  } else if (name === 'title') {
    startMission(0); G.screen = 'title'; G.banner = null;
  }
  G.time = 1.25;
  for (const f of G.floaters) f.t = 0.25;
}

// ------------------------------------------------------------------ boot
startMission(0);
G.screen = 'title'; G.banner = null;
if (SHOT) shotSetup(SHOT);
fit();
requestAnimationFrame(frame);

// Test hooks (used by test/chrome.test.mjs; harmless in play).
window.__ink = {
  state: () => ({
    screen: G.screen, mission: G.mission, round: G.round, phase: G.phase,
    busy: G.busy, mode: G.mode,
    selected: G.selected ? G.selected.name : null,
    reach: G.reach.size, help: G.help,
    reachTiles: [...G.reach.values()].map((n) => ({ x: n.x, y: n.y })), forecast: G.forecast ? { dmg: G.forecast.dmg, hit: G.forecast.hit } : null,
    players: players().map((u) => ({ name: u.name, cls: u.cls, x: u.x, y: u.y, hp: u.hp, acted: u.acted, cd: u.cd, buffAtk: u.buffAtk })),
    enemies: enemies().map((u) => ({ name: u.name, cls: u.cls, x: u.x, y: u.y, hp: u.hp })),
    log: G.log.slice(-3).map((e) => e.msg),
  }),
  tileCenter: (x, y) => ({ x: tileCX(x), y: tileCY(y) }),
  start: (i) => startMission(i),
  clickTile, endTurn: endPlayerTurn, useAbility,
  weakenEnemies: () => enemies().forEach((e) => { e.hp = 1; }),
  hurtPlayers: () => players().forEach((p) => { p.hp = 1; }),
  setWaveDone: () => { G.waveDone = true; },
};
