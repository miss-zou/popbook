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
