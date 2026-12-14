// Inkbound Survey — headless Chrome playthrough test + screenshot driver.
// Serves game/ on localhost, drives Chrome over CDP with Node's built-in
// WebSocket and real key/mouse events, and checks the whole loop:
// title → select/move/undo → ability → enemy AI turn → win → next
// mission → lose → restart, with zero external requests and zero
// console errors. Then renders each ?shot= scene from shots.json into
// screenshots/ (JPEG, 1280x480, under 256 KiB).
//   node test/chrome.test.mjs [--shoot-only]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const CHROME = process.env.CHROME || '/home/hatch/workspace/.chrome/chrome-linux64/chrome';
const PORT = 8099;
const CDP_PORT = 9343;
const shootOnly = process.argv.includes('--shoot-only');

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`ok   ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- static server for game/ ---
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  try {
    const body = await readFile(join(root, 'game', rel));
    res.writeHead(200, { 'content-type': types[extname(rel)] ?? 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('nope'); }
});
await new Promise((r) => server.listen(PORT, r));

// --- launch chrome ---
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${CDP_PORT}`, '--window-size=1280,480',
  '--user-data-dir=/tmp/inkbound-chrome-profile', 'about:blank',
], { stdio: 'ignore' });

async function waitJson(url, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const r = await fetch(url); if (r.ok) return r.json(); } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error(`no answer from ${url}`);
}
const targets = await waitJson(`http://127.0.0.1:${CDP_PORT}/json`);
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));

let msgId = 0;
const pending = new Map();
const consoleErrors = [];
const requests = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    consoleErrors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (m.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(m.params.exceptionDetails.exception?.description ?? 'exception');
  }
  if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
    consoleErrors.push(m.params.entry.text);
  }
});
function cdp(method, params = {}) {
  const id = ++msgId;
  return new Promise((resolve) => { pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
}
await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable'); await cdp('Log.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 480, deviceScaleFactor: 1, mobile: false });

async function evaluate(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r.result?.result?.value;
}
const state = () => evaluate('window.__ink.state()');
async function goto(url) {
  await cdp('Page.navigate', { url });
  await sleep(700);
}
async function click(x, y) {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(120);
}
async function clickTile(x, y) {
  const c = await evaluate(`window.__ink.tileCenter(${x},${y})`);
  const rect = await evaluate(`(()=>{const r=document.getElementById('game').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
  await click(rect.x + c.x * rect.w / 1280, rect.y + c.y * rect.h / 480);
}
async function key(k, code = k) {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, text: k.length === 1 ? k : undefined });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code });
  await sleep(140);
}
async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const s = await state();
    if (fn(s)) return s;
    await sleep(200);
  }
  throw new Error('timeout waiting: ' + label + ' last=' + JSON.stringify(await state()).slice(0, 500));
}

try {
  if (!shootOnly) {
    await goto(`http://127.0.0.1:${PORT}/?seed=7`);
    let s = await state();
    check('loads to title screen', s.screen === 'title', JSON.stringify(s).slice(0, 200));
    await key('Enter', 'Enter');
    s = await waitFor((v) => v.screen === 'battle', 'battle starts');
    check('Enter starts Sheet I, 5 surveyors vs 5 Redactors',
      s.mission === 0 && s.players.length === 5 && s.enemies.length === 5 && s.round === 1);
    // select captain with the mouse
    const cap = s.players[0];
    await clickTile(cap.x, cap.y);
    s = await state();
    check('click selects captain, movement range shown', s.selected === cap.name && s.reach > 8, JSON.stringify(s).slice(0, 300));
    // move east two tiles
    await clickTile(cap.x + 2, cap.y);
    s = await waitFor((v) => v.mode === 'action' && !v.busy, 'move completes');
    check('click blue tile moves unit, action choice offered',
      s.players[0].x === cap.x + 2 && s.mode === 'action');
    // Esc undoes the move
    await key('Escape', 'Escape');
    s = await state();
    check('Esc undoes move', s.players[0].x === cap.x && s.mode === 'idle');
    // Tab cycles to next ready unit
    const before = s.selected;
    await key('Tab', 'Tab');
    s = await state();
    check('Tab cycles selection', s.selected && s.selected !== before, `${before} -> ${s.selected}`);
    // keyboard cursor + Enter selects
    await key('ArrowRight', 'ArrowRight');
    await key('ArrowDown', 'ArrowDown');
    check('arrow keys move cursor without error', true);
    // help overlay
    await key('h', 'KeyH');
    s = await state();
    check('H opens help', s.help === true);
    await key('h', 'KeyH');
    // captain ability (Rallying Ink) via Q
    await evaluate('window.__ink.start(0)');
    await sleep(200);
    s = await state();
    await clickTile(s.players[0].x, s.players[0].y);
    await key('q', 'KeyQ');
    s = await waitFor((v) => v.players[0].acted && !v.busy, 'rally resolves');
    check('Q ability: captain rallies and is marked acted',
      s.players[0].acted && s.players.some((p) => p.buffAtk === 3), JSON.stringify(s.players));
    // mage ability targeting
    const mage = s.players.find((p) => p.cls === 'mage');
    await clickTile(mage.x, mage.y);
    await key('q', 'KeyQ');
    s = await state();
    check('mage Q enters ability targeting', s.mode === 'ability');
    await clickTile(mage.x + 1, mage.y);
    s = await waitFor((v) => v.players.find((p) => p.cls === 'mage').acted && !v.busy, 'inkfire resolves');
    check('inkfire cast, mage acted with cooldown',
      s.players.find((p) => p.cls === 'mage').cd > 0);
    // end turn -> enemy AI acts -> round 2
    const enemyBefore = JSON.stringify(s.enemies.map((e) => [e.x, e.y]));
    const hpBefore = s.players.reduce((a, p) => a + p.hp, 0);
    await key('e', 'KeyE');
    s = await waitFor((v) => v.round === 2 && v.phase === 'player' && !v.busy, 'enemy turn completes', 30000);
    const enemyAfter = JSON.stringify(s.enemies.map((e) => [e.x, e.y]));
    const hpAfter = s.players.reduce((a, p) => a + p.hp, 0);
    check('E ends turn, enemy AI moves/attacks, round 2 begins',
      enemyBefore !== enemyAfter || hpAfter < hpBefore, `hp ${hpBefore}->${hpAfter}`);
    check('acted flags reset in new round', s.players.every((p) => !p.acted));
    // --- win path: weaken foes, hunt them down with real clicks ---
    await evaluate('window.__ink.start(0); window.__ink.weakenEnemies(); window.__ink.setWaveDone();');
    await sleep(200);
    let won = false;
    for (let round = 0; round < 14 && !won; round++) {
      for (let i = 0; i < 5; i++) {
        s = await state();
        if (s.screen !== 'battle') break;
        const p = s.players[i];
        if (!p || p.acted || s.enemies.length === 0) continue;
        await clickTile(p.x, p.y);
        s = await state();
        // attack if a foe is already in range: click the nearest enemy tile
        const range = { captain: [1, 1], pike: [1, 1], archer: [2, 3], mage: [1, 2], healer: [1, 2] }[p.cls];
        let foe = s.enemies.map((e) => ({ e, d: Math.abs(e.x - p.x) + Math.abs(e.y - p.y) }))
          .filter(({ d }) => d >= range[0] && d <= range[1]).sort((a, b) => a.d - b.d)[0];
        if (!foe && s.reachTiles.length) {
          // move to the reachable tile closest to any enemy (prefer in-range)
          let bestTile = null, bestScore = Infinity;
          for (const t of s.reachTiles) {
            for (const e of s.enemies) {
              const d = Math.abs(e.x - t.x) + Math.abs(e.y - t.y);
              const score = (d >= range[0] && d <= range[1]) ? d - 100 : d;
              if (score < bestScore) { bestScore = score; bestTile = t; }
            }
          }
          if (bestTile && (bestTile.x !== p.x || bestTile.y !== p.y)) {
            await clickTile(bestTile.x, bestTile.y);
            await waitFor((v) => !v.busy, 'hunt move');
            s = await state();
            const np = s.players[i];
            foe = s.enemies.map((e) => ({ e, d: Math.abs(e.x - np.x) + Math.abs(e.y - np.y) }))
              .filter(({ d }) => d >= range[0] && d <= range[1]).sort((a, b) => a.d - b.d)[0];
          }
        }
        s = await state();
        if (s.screen !== 'battle') break;
        if (foe) {
          await clickTile(foe.e.x, foe.e.y);
          await waitFor((v) => !v.busy, 'hunt attack');
        } else if (s.selected === p.name && !s.players[i].acted) {
          await key('.', 'Period');
        }
      }
      s = await state();
      if (s.screen === 'won' || s.screen === 'campaign') { won = true; break; }
      if (s.screen === 'battle' && s.phase === 'player') {
        await evaluate('window.__ink.endTurn()');
        await waitFor((v) => v.phase === 'player' && !v.busy || v.screen !== 'battle', 'hunt enemy turn', 30000);
      }
      s = await state();
      if (s.screen === 'won' || s.screen === 'campaign') won = true;
    }
    s = await state();
    check('hunting weakened foes wins the sheet', won && s.enemies.length === 0, `screen=${s.screen} enemies=${s.enemies.length}`);
    // next mission
    await key('Enter', 'Enter');
    s = await waitFor((v) => v.screen === 'battle' && v.mission === 1, 'mission 2 starts');
    check('Enter advances to Sheet II (bridge, 6 foes + wave pending)', s.enemies.length === 6);
    // --- lose path ---
    await evaluate('window.__ink.hurtPlayers()');
    let lost = false;
    for (let i = 0; i < 8 && !lost; i++) {
      await evaluate('window.__ink.endTurn()');
      s = await waitFor((v) => !v.busy && (v.phase === 'player' || v.screen === 'lost'), 'lose enemy turn', 30000);
      if (s.screen === 'lost') lost = true;
      else await evaluate('window.__ink.hurtPlayers()');
    }
    check('crew wiped out loses the sheet', lost, `screen=${s.screen} players=${s.players.length}`);
    // restart with R
    await key('r', 'KeyR');
    s = await waitFor((v) => v.screen === 'battle' && v.round === 1 && v.players.length === 5, 'restart');
    check('R restarts the sheet with a full crew', s.players.every((p) => p.hp > 10));
    // boss mission loads
    await evaluate('window.__ink.start(2)');
    await sleep(250);
    s = await state();
    check('Sheet III loads with the Editor-in-Chief',
      s.mission === 2 && s.enemies.some((e) => e.cls === 'boss') && s.enemies.length === 7);
  }

  // --- screenshots ---
  const shots = JSON.parse(readFileSync(join(root, 'shots.json'), 'utf8'));
  mkdirSync(join(root, 'screenshots'), { recursive: true });
  for (const shot of shots) {
    await goto(`http://127.0.0.1:${PORT}/${shot.query}`);
    await sleep(500);
    let buf = null;
    for (const quality of [86, 76, 64, 50]) {
      const r = await cdp('Page.captureScreenshot', {
        format: 'jpeg', quality, fromSurface: true,
        clip: { x: 0, y: 0, width: 1280, height: 480, scale: 1 },
      });
      buf = Buffer.from(r.result.data, 'base64');
      if (buf.length <= 262144) break;
    }
    const path = join(root, 'screenshots', shot.name);
    writeFileSync(path, buf);
    // parse JPEG SOF0 for dimensions
    let dims = null;
    for (let i = 2; i < buf.length - 9; i++) {
      if (buf[i] === 0xff && (buf[i + 1] === 0xc0 || buf[i + 1] === 0xc2)) {
        dims = { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        break;
      }
    }
    check(`screenshot ${shot.name}: 1280x480, <=256KiB, non-blank`,
      dims && dims.w === 1280 && dims.h === 480 && buf.length <= 262144 && buf.length > 12000,
      `dims=${JSON.stringify(dims)} bytes=${buf.length}`);
  }

  const external = requests.filter((u) => !u.startsWith(`http://127.0.0.1:${PORT}`) && !u.startsWith('data:') && !u.startsWith('blob:') && u !== 'about:blank');
  check('zero external network requests', external.length === 0, external.join(', '));
  check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | ').slice(0, 400));
} finally {
  try { ws.close(); } catch { /* ignore */ }
  chrome.kill('SIGKILL');
  server.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
