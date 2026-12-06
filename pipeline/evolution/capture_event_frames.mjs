import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i];
  if (!key?.startsWith('--') || !process.argv[i + 1]) throw new Error(`Invalid argument: ${key}`);
  args[key.slice(2)] = process.argv[i + 1];
}
for (const key of ['lesson-file', 'points-json', 'out-dir']) {
  if (!args[key]) throw new Error(`Missing --${key}`);
}
const lessonFile = path.resolve(args['lesson-file']);
const outDir = path.resolve(args['out-dir']);
const distDir = path.resolve(args['dist-dir'] || path.join(repoRoot, 'dist'));
const publicDir = path.resolve(args['public-dir'] || path.join(repoRoot, 'public'));
const lessonBytes = fs.readFileSync(lessonFile);
const points = JSON.parse(fs.readFileSync(args['points-json'], 'utf8'));
if (!Array.isArray(points)) throw new Error('Sampling points must be an array');
const viewportMatch = /^(\d+)x(\d+)$/.exec(args.viewport || '390x844');
if (!viewportMatch) throw new Error('Invalid viewport');
const width = Number(viewportMatch[1]);
const height = Number(viewportMatch[2]);
const chromeCandidates = [
  args['chrome-bin'], process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  path.join(os.homedir(), 'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
];
const chromeBin = chromeCandidates.find(candidate => candidate && fs.existsSync(candidate));
if (!chromeBin) {
  process.stderr.write('Headless Chrome executable not found. Provide --chrome-bin or CHROME_BIN.\n');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2',
};
function contained(root, relative) {
  const candidate = path.resolve(root, relative);
  return candidate === root || candidate.startsWith(root + path.sep) ? candidate : null;
}
const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  } catch {
    res.writeHead(400).end(); return;
  }
  if (pathname === '/av_lessons/__m4_probe__.json') {
    res.writeHead(200, { 'Content-Type': mime['.json'] }).end(lessonBytes); return;
  }
  if (pathname.includes('\0') || pathname.split('/').includes('..')) {
    res.writeHead(403).end(); return;
  }
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  for (const root of [distDir, publicDir]) {
    const file = contained(root, relative);
    if (file && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res); return;
    }
  }
  res.writeHead(404).end();
});

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    this.pending = new Map();
    this.handlers = new Map();
    socket.addEventListener('message', event => {
      let packet;
      try { packet = JSON.parse(event.data); } catch { return; }
      if (packet.id) {
        const pending = this.pending.get(packet.id);
        if (pending) {
          this.pending.delete(packet.id);
          packet.error ? pending.reject(new Error(packet.error.message)) : pending.resolve(packet.result);
        }
      } else if (packet.method) {
        for (const handler of this.handlers.get(packet.method) || []) handler(packet.params || {});
      }
    });
    socket.addEventListener('close', () => {
      for (const pending of this.pending.values()) pending.reject(new Error('CDP socket closed'));
      this.pending.clear();
    });
  }
  on(name, handler) {
    this.handlers.set(name, [...(this.handlers.get(name) || []), handler]);
  }
  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression, awaitPromise = false) {
    const response = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text || 'Page evaluation failed');
    return response.result?.value;
  }
}

async function getDebugPort(chrome) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => { cleanup(); reject(new Error('Chrome debugging port timeout')); }, 10000);
    const onData = chunk => {
      buffer += chunk.toString();
      const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(buffer);
      if (match) { cleanup(); resolve(Number(match[1])); }
      if (buffer.length > 20000) buffer = buffer.slice(-2000);
    };
    const onExit = code => { cleanup(); reject(new Error(`Chrome exited before debugger was ready: ${code}`)); };
    function cleanup() { clearTimeout(timer); chrome.stderr.off('data', onData); chrome.off('exit', onExit); }
    chrome.stderr.on('data', onData);
    chrome.on('exit', onExit);
  });
}

async function connect(port) {
  let targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  let target = targets.find(item => item.type === 'page');
  if (!target) {
    target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  return new Cdp(socket);
}

const stateExpression = `(() => {
  const slider = document.querySelector('[data-testid="av-seek-slider"]');
  const v31Ready = document.querySelector('[data-testid="v31-sandbox-stage"]')?.getAttribute('data-ready') === 'true';
  const v1Ready = document.querySelector('[data-testid="interactive-sandbox-stage"]')?.getAttribute('data-ready') === 'true';
  const stageReady = Boolean(v31Ready || v1Ready);
  const sliderReady = Boolean(slider && !slider.disabled);
  const isFaulted = !slider && (/已验证分步图文|加载失败/.test(document.body?.innerText || ''));
  return { v31Ready, v1Ready, stageReady, sliderReady, isFaulted, sliderDisabled: !sliderReady };
})()`;
const snapshotExpression = `(() => {
  const slider = document.querySelector('[data-testid="av-seek-slider"]');
  return {
    actualSliderMs: slider ? Number(slider.value) : null,
    activeCaption: document.querySelector('[data-testid="av-active-caption"]')?.textContent?.trim() || '',
    v31GateVisible: Boolean(document.querySelector('[data-testid="v31-gate-card"]')),
    v1GateVisible: Boolean(document.querySelector('[data-testid="av-gate-bar"]')),
    hasCanvas: Boolean(document.querySelector('canvas, iframe')),
  };
})()`;
const stageRectExpression = `(() => {
  const stage = ['[data-testid="v31-declarative-canvas-host"] canvas', '[data-testid="v31-sandbox-stage"] canvas', 'iframe', 'canvas']
    .map(selector => document.querySelector(selector)).find(Boolean);
  if (!stage) return null;
  const rect = stage.getBoundingClientRect();
  return {
    x: Math.max(0, Math.round(rect.x + window.scrollX + 4)),
    y: Math.max(0, Math.round(rect.y + window.scrollY + 4)),
    width: Math.round(rect.width - 8),
    height: Math.round(rect.height - 8),
  };
})()`;
const seekExpression = timeMs => `(async () => {
  const slider = document.querySelector('[data-testid="av-seek-slider"]');
  if (slider && !slider.disabled) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, String(${Math.round(timeMs)}));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 90))));
  }
  return Boolean(slider && !slider.disabled);
})()`;
const clearGateExpression = correctIndex => `(async () => {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const card = document.querySelector('[data-testid="v31-gate-card"]');
  if (card) {
    const buttons = [...card.querySelectorAll('button')].filter(button => !button.textContent?.trim().startsWith('看老师继续讲'));
    (buttons[${Math.max(0, Number(correctIndex) || 0)}] || buttons[0])?.click();
    await wait(80);
    [...document.querySelectorAll('[data-testid="v31-gate-card"] button')].find(button => button.textContent?.trim().startsWith('看老师继续讲'))?.click();
    await wait(80);
    const play = document.querySelector('[data-testid="multimodal-play-pause-btn"]');
    if (play?.textContent?.includes('暂停')) play.click();
  }
  if (document.querySelector('[data-testid="av-gate-bar"]')) {
    document.querySelector('[data-testid="av-gate-complete-btn"]')?.click();
    await wait(80);
    const play = document.querySelector('[data-testid="multimodal-play-pause-btn"]');
    if (play?.textContent?.includes('暂停') || play?.getAttribute('aria-label')?.includes('暂停')) play.click();
  }
  return true;
})()`;

let chrome;
let cdp;
let profile;
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const httpPort = server.address().port;
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bivvia-chrome-profile-'));
  chrome = spawn(chromeBin, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars',
    `--window-size=${width},${height}`, '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  chrome.stdout.resume();
  const port = await getDebugPort(chrome);
  chrome.stderr.resume();
  cdp = await connect(port);
  const consoleErrors = [];
  const pageErrors = [];
  cdp.on('Runtime.exceptionThrown', data => pageErrors.push(data.exceptionDetails?.text || JSON.stringify(data)));
  cdp.on('Runtime.consoleAPICalled', data => {
    if (data.type === 'error') consoleErrors.push(data.args?.map(arg => arg.value || arg.description || '').join(' ') || 'console error');
  });
  cdp.on('Log.entryAdded', data => {
    const entry = data.entry || {};
    if (entry.level === 'error' && !(/\.wav/.test(entry.url || '') && /404/.test(entry.text || '')))
      consoleErrors.push(entry.text || 'resource error');
  });
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${httpPort}/?av_preview=/av_lessons/__m4_probe__.json` });
  let ready = { v31Ready: false, v1Ready: false, stageReady: false, sliderReady: false, isFaulted: false, sliderDisabled: true };
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    try { ready = await cdp.evaluate(stateExpression) || ready; } catch { /* navigation in progress */ }
    if ((ready.stageReady && ready.sliderReady) || ready.isFaulted) break;
    await sleep(100);
  }
  if ((ready.stageReady && ready.sliderReady) || ready.isFaulted) await sleep(180);
  const frames = [];
  for (const [idx, pt] of [...points].sort((a, b) => Number(a.timeMs) - Number(b.timeMs)).entries()) {
    const requestedTimeMs = Number(pt.timeMs) || 0;
    await cdp.evaluate(seekExpression(requestedTimeMs), true);
    const snapshot = await cdp.evaluate(snapshotExpression);
    const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const png = Buffer.from(screenshot.data, 'base64');
    const stageRect = await cdp.evaluate(stageRectExpression);
    let stageSha256 = null;
    if (stageRect && stageRect.width >= 20 && stageRect.height >= 20) {
      const stageScreenshot = await cdp.send('Page.captureScreenshot', {
        format: 'png', clip: { ...stageRect, scale: 1 },
      });
      stageSha256 = crypto.createHash('sha256').update(Buffer.from(stageScreenshot.data, 'base64')).digest('hex');
    }
    const safeTag = String(pt.tag || 'frame').replace(/[^a-zA-Z0-9_-]/g, '_');
    const pngPath = path.join(outDir, `frame_${String(idx).padStart(2, '0')}_${Math.round(requestedTimeMs)}ms_${safeTag}.png`);
    fs.writeFileSync(pngPath, png);
    frames.push({ index: idx, timeMs: snapshot.actualSliderMs ?? requestedTimeMs, requestedTimeMs,
      tag: pt.tag, label: pt.label, sha256: crypto.createHash('sha256').update(png).digest('hex'), stageSha256,
      pngPath, activeCaption: snapshot.activeCaption,
      gateVisible: snapshot.v31GateVisible || snapshot.v1GateVisible,
      byteSize: png.length, hasCanvas: snapshot.hasCanvas });
    if (snapshot.v31GateVisible || snapshot.v1GateVisible) {
      await cdp.evaluate(clearGateExpression(pt.correctOptionIndex ?? 0), true);
    }
  }
  const manifest = { viewport: { width, height, deviceScaleFactor: 2 }, lessonFile,
    stageReady: Boolean(ready.stageReady), isFaulted: Boolean(ready.isFaulted),
    sliderDisabled: Boolean(ready.sliderDisabled), consoleErrors, pageErrors, frames };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
} finally {
  try { cdp?.socket.close(); } catch { /* already closed */ }
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    chrome.kill('SIGTERM');
    await Promise.race([new Promise(resolve => chrome.once('exit', resolve)), sleep(500)]);
    if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill('SIGKILL');
  }
  try {
    server.closeAllConnections?.();
    if (server.listening) {
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 1500);
        server.close(() => { clearTimeout(timer); resolve(); });
      });
    }
  } catch { /* server already closed */ }
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
}
