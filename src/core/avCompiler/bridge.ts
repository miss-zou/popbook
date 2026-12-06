import type { Frame } from './player';

export const STRICT_SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

export interface SandboxBridgeCallbacks {
  onGateComplete: (gateId: string) => void;
  onUserInteract?: () => void;
  onHeightChange?: (heightPx: number) => void;
  onReady?: () => void;
}

export interface SandboxSecurityAuditResult {
  passed: boolean;
  violations: string[];
}

const MAX_INBOUND_MSGS_PER_SEC = 120;
const HEIGHT_DEDUP_DELTA_PX = 4;
const MIN_HEIGHT_PX = 240;
const MAX_HEIGHT_PX = 560;

/**
 * Static security & architectural audit for AI-generated standalone sandbox HTML scenes.
 * Rejects network egress, privileged parent access, external scripts, and setTimeout teaching hacks.
 */
export function auditSandboxHtmlSecurity(htmlCode: string): SandboxSecurityAuditResult {
  const violations: string[] = [];
  if (!htmlCode || typeof htmlCode !== 'string') {
    return { passed: false, violations: ['empty_html_code'] };
  }
  if (htmlCode.length > 180_000) {
    violations.push(`html_too_large:${htmlCode.length}`);
  }
  const forbiddenPatterns: Array<[RegExp, string]> = [
    [/<script[^>]+src\s*=/i, 'external_script_src'],
    [/<link[^>]+href\s*=\s*['"]https?:/i, 'external_stylesheet_link'],
    [/\bfetch\s*\(/i, 'network_fetch_forbidden'],
    [/\bXMLHttpRequest\b/i, 'network_xhr_forbidden'],
    [/\bWebSocket\b/i, 'network_websocket_forbidden'],
    [/\bnavigator\.sendBeacon\b/i, 'network_beacon_forbidden'],
    [/\bwindow\.top\b|\btop\.location\b|\bparent\.location\b/i, 'parent_navigation_forbidden'],
    [/\bdocument\.cookie\b|\blocalStorage\b|\bsessionStorage\b/i, 'storage_access_forbidden'],
    [/\beval\s*\(|\bnew\s+Function\s*\(/i, 'dynamic_eval_forbidden'],
    [/\bsetInterval\s*\(/i, 'independent_setInterval_forbidden'],
  ];
  for (const [re, code] of forbiddenPatterns) {
    if (re.test(htmlCode)) {
      violations.push(code);
    }
  }
  if (!htmlCode.includes('BIVVIA_AV_INIT')) {
    violations.push('missing_BIVVIA_AV_INIT_handshake');
  }
  return { passed: violations.length === 0, violations };
}

/**
 * Ensures an AI-generated HTML scene carries the strict zero-egress CSP meta tag.
 */
export function injectStrictSandboxCsp(htmlCode: string): string {
  if (/http-equiv\s*=\s*["']Content-Security-Policy["']/i.test(htmlCode)) {
    return htmlCode;
  }
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${STRICT_SANDBOX_CSP}">`;
  if (/<head[^>]*>/i.test(htmlCode)) {
    return htmlCode.replace(/<head[^>]*>/i, (m) => `${m}\n${metaTag}`);
  }
  if (/<html[^>]*>/i.test(htmlCode)) {
    return htmlCode.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${metaTag}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${metaTag}</head><body>${htmlCode}</body></html>`;
}

/**
 * Private MessageChannel SandboxBridge (Bivvia AV Protocol v1).
 * The iframe is untrusted (`sandbox="allow-scripts"` only):
 * - Transfers a private MessagePort exclusively to `iframe.contentWindow`.
 * - Enforces inbound message flood limiting (`<= 120 msg/s`).
 * - Accepts `GATE_COMPLETE` ONLY when `lastFrame.status === 'gate'` and `id === lastFrame.gateId`.
 * - Deduplicates `HEIGHT` updates (`>= 4px`) to eliminate resize re-render storms.
 */
export class SandboxBridge {
  private port?: MessagePort;
  private epoch = 0;
  private ready = false;
  private lastFrame?: Frame;
  private lastHeight = 380;
  private windowCount = 0;
  private windowStartMs = 0;
  private readonly callbacks: SandboxBridgeCallbacks;

  constructor(
    private iframe: HTMLIFrameElement,
    gateOrCallbacks: ((id: string) => void) | SandboxBridgeCallbacks
  ) {
    this.callbacks =
      typeof gateOrCallbacks === 'function' ? { onGateComplete: gateOrCallbacks } : gateOrCallbacks;
    iframe.addEventListener('load', this.connect);
  }

  private withinRateLimit(): boolean {
    const now = Date.now();
    if (now - this.windowStartMs >= 1000) {
      this.windowStartMs = now;
      this.windowCount = 1;
      return true;
    }
    this.windowCount += 1;
    return this.windowCount <= MAX_INBOUND_MSGS_PER_SEC;
  }

  public connect = (): void => {
    this.close();
    const epoch = ++this.epoch;
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.port.onmessage = (ev) => {
      if (epoch !== this.epoch) return;
      if (!this.withinRateLimit()) return;
      const m = ev.data;
      if (!m || typeof m !== 'object') return;

      if (m.type === 'READY' && m.version === 1) {
        this.ready = true;
        this.callbacks.onReady?.();
        if (this.lastFrame) this.frame(this.lastFrame);
        return;
      }

      if (!this.ready) return;

      if (
        m.type === 'GATE_COMPLETE' &&
        typeof m.id === 'string' &&
        this.lastFrame?.status === 'gate' &&
        m.id === this.lastFrame.gateId
      ) {
        this.callbacks.onGateComplete(m.id);
        return;
      }

      if (m.type === 'USER_INTERACT') {
        this.callbacks.onUserInteract?.();
        return;
      }

      if (m.type === 'HEIGHT' && typeof m.height === 'number' && Number.isFinite(m.height)) {
        const clamped = Math.max(MIN_HEIGHT_PX, Math.min(MAX_HEIGHT_PX, Math.ceil(m.height)));
        if (Math.abs(clamped - this.lastHeight) >= HEIGHT_DEDUP_DELTA_PX) {
          this.lastHeight = clamped;
          this.callbacks.onHeightChange?.(clamped);
        }
      }
    };

    // Opaque sandbox origin requires '*'; only transfer port2 to this exact iframe's window.
    this.iframe.contentWindow?.postMessage({ type: 'BIVVIA_AV_INIT', version: 1 }, '*', [channel.port2]);
  };

  frame(f: Frame): void {
    this.lastFrame = f;
    if (this.ready) {
      this.port?.postMessage({ type: 'FRAME', version: 1, ...f });
    }
  }

  isReady(): boolean {
    return this.ready;
  }

  private close(): void {
    this.ready = false;
    this.port?.close();
    this.port = undefined;
  }

  dispose(): void {
    this.iframe.removeEventListener('load', this.connect);
    this.epoch += 1;
    this.close();
  }
}

// ============================================================================
// V3.1 宿主沙箱协议常量与辅助（仅追加；上方 V1 `SandboxBridge` / `STRICT_SANDBOX_CSP` 行为不变）
// ============================================================================

/** V3.1 宿主沙箱 iframe 权限：只允许脚本；绝不添加 allow-same-origin / allow-top-navigation / allow-popups。 */
export const V31_SANDBOX_IFRAME_POLICY = 'allow-scripts' as const;

/** V3.1 宿主-沙箱消息信封协议版本（信封：`{ protocolVersion, sessionId, seq, type, payload }`）。 */
export const V31_PROTOCOL_VERSION = 2 as const;

/** 初始化超时（BOOTING→READY），说明书 4.1 第 4 步默认值。 */
export const V31_INIT_TIMEOUT_MS = 2000;
/** 单帧渲染看门狗，说明书 4.1 第 4 步默认值。 */
export const V31_FRAME_WATCHDOG_MS = 250;
/** 沙箱入站单条消息 JSON 体积上限（字节近似）。 */
export const V31_MAX_MESSAGE_BYTES = 64 * 1024;
/** `INSPECT_RESULT` 场景树快照单独放宽的体积上限。 */
export const V31_MAX_INSPECT_BYTES = 256 * 1024;
/** 沙箱入站消息速率上限（条/秒），超出即判定泛洪并熔断。 */
export const V31_MAX_MESSAGES_PER_SEC = 240;

/**
 * V3.1 沙箱 CSP：说明书 4.1 第 5 步与 V1 `STRICT_SANDBOX_CSP` 逐指令取更严者的并集。
 * - `script-src 'unsafe-inline'`（不含 blob:，更严）；无 `unsafe-eval` ⇒ `eval` / `new Function` 被浏览器直接拒绝；
 * - `img-src data:`（不含 blob:）；`font-src 'none'`（V1 `default-src 'none'` 隐含，严于说明书的 `data:`）；
 * - 断网：`connect-src` / `media-src` / `frame-src` / `object-src` / `worker-src` / `manifest-src` 全部 `'none'`。
 */
export const V31_SANDBOX_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  "font-src 'none'",
  "connect-src 'none'",
  "media-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "object-src 'none'",
  "worker-src 'none'",
  "manifest-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/** 把 CSP 字符串解析为 `指令 -> 源列表`（指令名小写）。 */
export function parseCspDirectives(csp: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const raw of csp.split(';')) {
    const parts = raw.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) continue;
    const [name, ...sources] = parts;
    out[name.toLowerCase()] = sources;
  }
  return out;
}

/** 某指令的生效源列表：显式声明优先，否则回落 `default-src`。 */
export function effectiveCspSources(directives: Record<string, string[]>, name: string): string[] {
  return directives[name] ?? directives['default-src'] ?? [];
}

/**
 * `candidate` 是否在 `baseline` 声明的每个指令上都不更宽松（源集合是子集，或为 `'none'`）。
 * 用于测试「V3.1 CSP 不比说明书 / V1 任一方宽松」。
 */
export function isCspAtLeastAsStrict(candidate: string, baseline: string): boolean {
  const cand = parseCspDirectives(candidate);
  const base = parseCspDirectives(baseline);
  for (const name of Object.keys(base)) {
    const c = effectiveCspSources(cand, name);
    const b = effectiveCspSources(base, name);
    if (c.length === 1 && c[0] === "'none'") continue;
    if (c.length === 0) return false;
    if (b.length === 1 && b[0] === "'none'") return false;
    if (!c.every((s) => b.includes(s))) return false;
  }
  return true;
}
