/**
 * V3.1 可信宿主沙箱控制器（`SandboxHost`）。
 *
 * 职责（说明书第 04 章，ADR-002 D3，LESSONS L-006 / L-011 / L-012）：
 * - 维护严格生命周期状态机：`BOOTING → INIT → READY → RENDERING ⇄ PAUSED_AT_GATE → DISPOSED` + `FAULTED`；
 * - 一次性 `sessionNonce` 握手移交专用 `MessagePort`，强制校验 `{ protocolVersion, sessionId, seq, type, payload }`；
 * - 强制执行 2000 ms 初始化超时与 250 ms 单帧渲染看门狗；
 * - 任何超时、未捕获异常、安全违规或协议滥用均同步触发 `pauseAudio()` + `frameHandle.destroy()`，零残留回调；
 * - 同时支持 Tier-2 隔离 `iframe` 端口驱动与 Tier-1 可信 `SceneModule` 原生托管。
 */

import {
  V31_FRAME_WATCHDOG_MS,
  V31_INIT_TIMEOUT_MS,
  V31_MAX_INSPECT_BYTES,
  V31_MAX_MESSAGE_BYTES,
  V31_MAX_MESSAGES_PER_SEC,
  V31_PROTOCOL_VERSION,
  V31_SANDBOX_IFRAME_POLICY,
} from '../avCompiler/bridge';
import { generateSessionNonce, V31_BOOT_MESSAGE_TYPE } from './bootstrap';
import {
  ALLOWED_HOST_TRANSITIONS,
  type Envelope,
  type FaultCode,
  type FaultInfo,
  type HostFrameState,
  type HostScheduler,
  type HostState,
  type SandboxFrameHandle,
  type SandboxHostHooks,
  type SceneGraphSnapshot,
  type SceneHostContext,
  type SceneModule,
  type SecurityEvent,
  type SecurityEventCode,
  type Viewport,
} from './types';

const HEIGHT_MIN_PX = 240;
const HEIGHT_MAX_PX = 760;
const HEIGHT_DEDUP_DELTA_PX = 4;

const VALID_FAULT_CODES: ReadonlySet<FaultCode> = new Set<FaultCode>([
  'INIT_TIMEOUT',
  'FRAME_WATCHDOG',
  'SCENE_RUNTIME_ERROR',
  'SCENE_UNHANDLED_REJECTION',
  'SCENE_NOT_REGISTERED',
  'SCENE_INVALID_MODULE',
  'SCENE_SYNTAX_ERROR',
  'SANDBOX_VIOLATION',
  'PROTOCOL_ABUSE',
  'MESSAGE_FLOOD',
  'BOOT_FAULT',
  'RENDER_ERROR',
  'G4_LITE_REJECTED',
  'ASSEMBLY_REJECTED',
]);

const DEFAULT_SCHEDULER: HostScheduler = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function defaultNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function approxUtf8Bytes(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

function hashSeedKey(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SandboxHostOptions {
  hooks: SandboxHostHooks;
  declaredGates?: readonly string[];
  viewport?: Viewport;
  seed?: number;
  sessionId?: string;
  sessionNonce?: string;
  initTimeoutMs?: number;
  frameWatchdogMs?: number;
  maxMessageBytes?: number;
  maxInspectBytes?: number;
  maxMessagesPerSec?: number;
  scheduler?: HostScheduler;
  nowMs?: () => number;
}

interface PendingInspectRequest {
  resolve: (snap: SceneGraphSnapshot) => void;
  reject: (err: Error) => void;
  timer: unknown;
}

export class SandboxHost {
  private state: HostState = 'BOOTING';
  private faultInfo: FaultInfo | null = null;
  private readonly securityLog: SecurityEvent[] = [];

  private readonly hooks: SandboxHostHooks;
  private readonly declaredGates: Set<string>;
  private viewport: Viewport;
  private readonly seed: number;
  public readonly sessionId: string;
  public readonly sessionNonce: string;

  private readonly initTimeoutMs: number;
  private readonly frameWatchdogMs: number;
  private readonly maxMessageBytes: number;
  private readonly maxInspectBytes: number;
  private readonly maxMessagesPerSec: number;
  private readonly scheduler: HostScheduler;
  private readonly nowMs: () => number;

  private epoch = 0;
  private frameHandle: SandboxFrameHandle | null = null;
  private trustedModule: SceneModule | null = null;
  private port: MessagePort | null = null;

  private outboundSeq = 0;
  private expectedInboundSeq = 1;

  private rateWindowStartMs = 0;
  private rateWindowCount = 0;

  private initTimer: unknown = null;
  private frameWatchdogTimer: unknown = null;

  private nextFrameReqId = 0;
  private readonly pendingFrames = new Map<number, number>(); // frameReqId -> sentAtMs
  private queuedFrameBeforeReady: { timeMs: number; frameState: HostFrameState } | null = null;
  private lastRenderedFrame: { timeMs: number; frameState: HostFrameState } | null = null;

  private activeGateId: string | null = null;
  private lastHeightPx = 420;
  private backgroundSuspended = false;

  private nextInspectReqId = 0;
  private readonly pendingInspects = new Map<number, PendingInspectRequest>();

  constructor(options: SandboxHostOptions) {
    this.hooks = options.hooks;
    this.declaredGates = new Set(options.declaredGates ?? []);
    this.viewport = options.viewport
      ? { ...options.viewport }
      : { width: 390, height: 480, dpr: 1 };
    this.seed = (options.seed ?? 0x51f15e) >>> 0;
    this.sessionId = options.sessionId ?? generateSessionNonce('sess');
    this.sessionNonce = options.sessionNonce ?? generateSessionNonce('nonce');
    this.initTimeoutMs = options.initTimeoutMs ?? V31_INIT_TIMEOUT_MS;
    this.frameWatchdogMs = options.frameWatchdogMs ?? V31_FRAME_WATCHDOG_MS;
    this.maxMessageBytes = options.maxMessageBytes ?? V31_MAX_MESSAGE_BYTES;
    this.maxInspectBytes = options.maxInspectBytes ?? V31_MAX_INSPECT_BYTES;
    this.maxMessagesPerSec = options.maxMessagesPerSec ?? V31_MAX_MESSAGES_PER_SEC;
    this.scheduler = options.scheduler ?? DEFAULT_SCHEDULER;
    this.nowMs = options.nowMs ?? defaultNowMs;
  }

  public getState(): HostState {
    return this.state;
  }

  public getFaultInfo(): FaultInfo | null {
    return this.faultInfo;
  }

  public getSecurityEvents(): readonly SecurityEvent[] {
    return this.securityLog;
  }

  public getActiveGateId(): string | null {
    return this.activeGateId;
  }

  /**
   * 立即以组装期故障（如 L-011 语法预检不通过或能力包越权）熔断宿主。
   */
  public failAssembly(code: FaultCode, message: string): void {
    this.fault(code, message);
  }

  /**
   * 连接隔离 `iframe` 句柄，注入一次性 `sessionNonce` 与专用 `MessagePort`，启动 2000ms 握手超时。
   */
  public connectIframe(frameHandle: SandboxFrameHandle): void {
    if (this.state !== 'BOOTING') {
      this.recordSecurity('DUPLICATE_READY', `connectIframe called in illegal state "${this.state}"`, true);
      this.fault('PROTOCOL_ABUSE', `Duplicate or illegal connectIframe from state "${this.state}"`);
      frameHandle.destroy();
      return;
    }

    this.frameHandle = frameHandle;
    this.transitionTo('INIT');

    const currentEpoch = ++this.epoch;
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.port.onmessage = (ev: MessageEvent) => {
      this.onPortMessage(currentEpoch, ev.data);
    };
    if (typeof this.port.start === 'function') {
      this.port.start();
    }

    this.armInitTimeout(currentEpoch);

    try {
      frameHandle.postInit(
        {
          type: V31_BOOT_MESSAGE_TYPE,
          protocolVersion: V31_PROTOCOL_VERSION,
          sessionId: this.sessionId,
          sessionNonce: this.sessionNonce,
          viewport: { ...this.viewport },
          seed: this.seed,
          declaredGates: Array.from(this.declaredGates),
        },
        [channel.port2]
      );
    } catch (err) {
      this.fault(
        'BOOT_FAULT',
        `postInit failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /**
   * 托管可信宿主内置 `SceneModule`（如 Tier-1 `DeclarativeSceneRenderer`），
   * 走完全相同的状态机、门禁白名单、看门狗耗时约束与 `FAULTED` 熔断保护。
   */
  public mountTrustedModule(module: SceneModule, container: unknown): void {
    if (this.state !== 'BOOTING') {
      this.recordSecurity('DUPLICATE_READY', `mountTrustedModule called in state "${this.state}"`, true);
      this.fault('PROTOCOL_ABUSE', `Duplicate mountTrustedModule from state "${this.state}"`);
      return;
    }

    this.transitionTo('INIT');

    if (
      !module ||
      typeof module.mount !== 'function' ||
      typeof module.renderAt !== 'function' ||
      typeof module.dispose !== 'function'
    ) {
      this.fault('SCENE_INVALID_MODULE', 'Trusted SceneModule missing required lifecycle methods');
      return;
    }

    this.trustedModule = module;
    const currentEpoch = ++this.epoch;
    const ctx = this.createTrustedHostContext(currentEpoch);

    const t0 = this.nowMs();
    try {
      module.mount(container, ctx);
    } catch (err) {
      this.fault(
        'SCENE_RUNTIME_ERROR',
        err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      );
      return;
    }
    const mountElapsed = this.nowMs() - t0;
    if (mountElapsed > this.initTimeoutMs) {
      this.fault('INIT_TIMEOUT', `Trusted module mount exceeded ${this.initTimeoutMs}ms (${mountElapsed.toFixed(1)}ms)`);
      return;
    }

    if (this.getState() === 'INIT') {
      this.transitionTo('READY');
      this.hooks.onReady?.();
    }
  }

  /**
   * 拦截主窗口 `window` 上可能收到的伪造跨窗口握手 / 伪造故障消息（拒绝非专用 MessagePort 通信）。
   */
  public handleWindowMessage(
    event: { source?: unknown; data?: unknown },
    expectedFrameWindow?: unknown
  ): false {
    if (expectedFrameWindow !== undefined && event.source !== expectedFrameWindow) {
      this.recordSecurity('FOREIGN_BOOT_FAULT', 'Rejected message from foreign window source', true);
      return false;
    }
    if (event.data && typeof event.data === 'object') {
      const msgType = String((event.data as Record<string, unknown>).type ?? '');
      this.recordSecurity(
        'FOREIGN_BOOT_FAULT',
        `Rejected unported window.postMessage("${msgType}") bypassing private MessagePort`,
        true
      );
    }
    return false;
  }

  /**
   * 驱动指定绝对毫秒帧渲染（支持高频随机 Seek、倍速与门禁驻留）。
   */
  public renderAt(timeMs: number, frameState: HostFrameState): void {
    if (this.state === 'DISPOSED' || this.state === 'FAULTED') {
      return;
    }
    if (!Number.isFinite(timeMs)) {
      this.fault('RENDER_ERROR', `Invalid non-finite timeMs: ${String(timeMs)}`);
      return;
    }

    if (this.state === 'BOOTING' || this.state === 'INIT') {
      this.queuedFrameBeforeReady = { timeMs, frameState };
      return;
    }

    // 校验门禁目标是否已在 SceneArtifact 中预先声明
    if (frameState.status === 'gate') {
      if (!frameState.gateId || !this.declaredGates.has(frameState.gateId)) {
        this.recordSecurity(
          'UNDECLARED_GATE',
          `Timeline requested undeclared gateId "${String(frameState.gateId)}"`,
          true
        );
        this.fault('PROTOCOL_ABUSE', `Undeclared gateId "${String(frameState.gateId)}"`);
        return;
      }
      this.activeGateId = frameState.gateId;
      if (this.state !== 'PAUSED_AT_GATE') {
        this.transitionTo('PAUSED_AT_GATE');
      }
    } else {
      this.activeGateId = null;
      if (this.state !== 'RENDERING') {
        this.transitionTo('RENDERING');
      }
    }

    this.lastRenderedFrame = { timeMs, frameState };

    // 路径 A：可信内置模块（Tier-1 DeclarativeSceneRenderer）
    if (this.trustedModule) {
      const t0 = this.nowMs();
      try {
        this.trustedModule.renderAt(timeMs, frameState);
      } catch (err) {
        this.fault(
          'RENDER_ERROR',
          err instanceof Error ? `${err.name}: ${err.message}` : String(err)
        );
        return;
      }
      const elapsed = this.nowMs() - t0;
      if (elapsed > this.frameWatchdogMs) {
        this.fault(
          'FRAME_WATCHDOG',
          `Frame render exceeded ${this.frameWatchdogMs}ms watchdog (${elapsed.toFixed(1)}ms)`
        );
      }
      return;
    }

    // 路径 B：隔离沙箱专用端口（Tier-2）
    const frameReqId = ++this.nextFrameReqId;
    const sentAt = this.nowMs();
    const hadPending = this.pendingFrames.size > 0;
    this.pendingFrames.set(frameReqId, sentAt);
    if (!hadPending && !this.backgroundSuspended) {
      this.armFrameWatchdog(this.epoch, this.frameWatchdogMs);
    }

    this.sendEnvelope('RENDER_AT', {
      frameReqId,
      timeMs,
      frameState,
    });
  }

  /**
   * 请求场景在 `timeMs` 处的真实挂载几何快照（供 G2 / G4-Lite 核验）。
   */
  public async inspectSceneGraph(timeMs: number): Promise<SceneGraphSnapshot> {
    if (this.state === 'DISPOSED' || this.state === 'FAULTED') {
      throw new Error(`Cannot inspect scene graph in state "${this.state}"`);
    }

    if (this.trustedModule) {
      if (typeof this.trustedModule.inspectSceneGraph !== 'function') {
        return {
          timeMs,
          canvas: { width: this.viewport.width, height: this.viewport.height },
          elements: [],
          boundRefs: [],
        };
      }
      return this.trustedModule.inspectSceneGraph(timeMs);
    }

    if (this.state === 'BOOTING' || this.state === 'INIT' || !this.port) {
      throw new Error(`Sandbox not ready for inspectSceneGraph (state="${this.state}")`);
    }

    const inspectReqId = ++this.nextInspectReqId;
    const currentEpoch = this.epoch;

    return new Promise<SceneGraphSnapshot>((resolve, reject) => {
      const timer = this.scheduler.setTimeout(() => {
        if (currentEpoch !== this.epoch) return;
        this.pendingInspects.delete(inspectReqId);
        this.fault('FRAME_WATCHDOG', `inspectSceneGraph(${timeMs}) timed out after ${this.frameWatchdogMs}ms`);
        reject(new Error(`inspectSceneGraph(${timeMs}) timed out`));
      }, this.frameWatchdogMs);

      this.pendingInspects.set(inspectReqId, { resolve, reject, timer });
      this.sendEnvelope('INSPECT', { inspectReqId, timeMs });
    });
  }

  /**
   * 移动端 / iOS Safari 切后台与锁屏唤醒处理（`[桌面模拟]` 可测）：
   * - 切入后台时挂起帧看门狗并同步暂停音频，防止后台节流误熔断或后台偷播声音；
   * - 唤醒回到前台时按最后一次 `(timeMs, frameState)` 确定性重绘当前帧并恢复看门狗监控。
   */
  public notifyVisibilityChange(visible: boolean): void {
    if (this.state === 'DISPOSED' || this.state === 'FAULTED') return;
    if (!visible) {
      this.backgroundSuspended = true;
      this.clearFrameWatchdog();
      this.hooks.pauseAudio();
      return;
    }

    this.backgroundSuspended = false;
    if (
      this.lastRenderedFrame &&
      (this.state === 'RENDERING' || this.state === 'PAUSED_AT_GATE')
    ) {
      this.pendingFrames.clear();
      this.renderAt(this.lastRenderedFrame.timeMs, this.lastRenderedFrame.frameState);
    }
  }

  /**
   * 幂等彻底销毁沙箱宿主：清理计时器、关闭端口、移除 iframe、阻断任何后续迟到回调。
   */
  public dispose(): void {
    if (this.state === 'DISPOSED') return;

    const prev = this.state;
    this.state = 'DISPOSED';
    this.epoch += 1;
    this.activeGateId = null;
    this.queuedFrameBeforeReady = null;
    this.pendingFrames.clear();
    this.clearInitTimeout();
    this.clearFrameWatchdog();
    this.rejectAllPendingInspects(new Error('SandboxHost disposed'));

    if (this.trustedModule) {
      try {
        this.trustedModule.dispose();
      } catch {
        // ignore dispose errors during teardown
      }
      this.trustedModule = null;
    }

    if (this.port) {
      try {
        this.outboundSeq += 1;
        this.port.postMessage({
          protocolVersion: V31_PROTOCOL_VERSION,
          sessionId: this.sessionId,
          seq: this.outboundSeq,
          type: 'DISPOSE',
          payload: {},
        });
      } catch {
        // ignore closed port
      }
      try {
        this.port.onmessage = null;
        this.port.close();
      } catch {
        // ignore
      }
      this.port = null;
    }

    if (this.frameHandle) {
      try {
        this.frameHandle.destroy();
      } catch {
        // ignore
      }
      this.frameHandle = null;
    }

    this.hooks.onStateChange?.('DISPOSED', prev);
  }

  // ==========================================================================
  // 内部协议校验、看门狗与熔断核心
  // ==========================================================================

  private createTrustedHostContext(expectedEpoch: number): SceneHostContext {
    return Object.freeze({
      viewport: Object.freeze({ ...this.viewport }),
      seed: this.seed,
      random: (key: string | number) => {
        const combined = (this.seed ^ hashSeedKey(String(key))) >>> 0;
        return createMulberry32(combined);
      },
      emitGate: (gateId: string) => {
        if (expectedEpoch !== this.epoch || this.state === 'DISPOSED' || this.state === 'FAULTED') {
          return;
        }
        this.handleGateIntent(gateId);
      },
      emitUserInteract: () => {
        if (expectedEpoch !== this.epoch || this.state === 'DISPOSED' || this.state === 'FAULTED') {
          return;
        }
        this.hooks.onUserInteract?.();
      },
      reportHeight: (heightPx: number) => {
        if (expectedEpoch !== this.epoch || this.state === 'DISPOSED' || this.state === 'FAULTED') {
          return;
        }
        this.handleHeightReport(heightPx);
      },
    });
  }

  private transitionTo(next: HostState): void {
    const prev = this.state;
    if (prev === next) return;
    const allowed = ALLOWED_HOST_TRANSITIONS[prev];
    if (!allowed.includes(next)) {
      this.fault('PROTOCOL_ABUSE', `Illegal host state transition: ${prev} -> ${next}`);
      return;
    }
    this.state = next;
    this.hooks.onStateChange?.(next, prev);
  }

  private fault(code: FaultCode, message: string): void {
    if (this.state === 'FAULTED' || this.state === 'DISPOSED') {
      return;
    }
    const prev = this.state;
    const info: FaultInfo = {
      code,
      message,
      fromState: prev,
      atMs: this.nowMs(),
    };
    this.state = 'FAULTED';
    this.faultInfo = info;
    this.epoch += 1;
    this.activeGateId = null;
    this.queuedFrameBeforeReady = null;
    this.pendingFrames.clear();
    this.clearInitTimeout();
    this.clearFrameWatchdog();
    this.rejectAllPendingInspects(new Error(`Sandbox faulted (${code}): ${message}`));

    // 1. 铁律：第一时间同步暂停音频，严禁声音继续播放而画面卡死
    try {
      this.hooks.pauseAudio();
    } catch {
      // ensure teardown proceeds even if audio pause throws
    }

    // 2. 立即关闭端口并彻底销毁失控 iframe / 模块
    if (this.trustedModule) {
      try {
        this.trustedModule.dispose();
      } catch {
        // ignore
      }
      this.trustedModule = null;
    }

    if (this.port) {
      try {
        this.port.onmessage = null;
        this.port.close();
      } catch {
        // ignore
      }
      this.port = null;
    }

    if (this.frameHandle) {
      try {
        this.frameHandle.destroy();
      } catch {
        // ignore
      }
      this.frameHandle = null;
    }

    this.hooks.onStateChange?.('FAULTED', prev);
    this.hooks.onFault?.(info);
  }

  private recordSecurity(code: SecurityEventCode, detail: string, notifyHook: boolean): void {
    const event: SecurityEvent = {
      code,
      detail,
      atMs: this.nowMs(),
    };
    this.securityLog.push(event);
    if (notifyHook && this.state !== 'DISPOSED') {
      this.hooks.onSecurityEvent?.(event);
    }
  }

  private withinRateLimit(): boolean {
    const now = this.nowMs();
    if (now - this.rateWindowStartMs >= 1000) {
      this.rateWindowStartMs = now;
      this.rateWindowCount = 1;
      return true;
    }
    this.rateWindowCount += 1;
    return this.rateWindowCount <= this.maxMessagesPerSec;
  }

  private sendEnvelope(type: string, payload: unknown): void {
    if (!this.port || this.state === 'DISPOSED' || this.state === 'FAULTED') return;
    this.outboundSeq += 1;
    const env: Envelope = {
      protocolVersion: V31_PROTOCOL_VERSION,
      sessionId: this.sessionId,
      seq: this.outboundSeq,
      type,
      payload,
    };
    try {
      this.port.postMessage(env);
    } catch (err) {
      this.fault(
        'PROTOCOL_ABUSE',
        `Failed to post envelope "${type}": ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private onPortMessage(msgEpoch: number, raw: unknown): void {
    // 销毁或熔断后迟到的消息：只记内部日志，绝不触发任何业务回调
    if (this.state === 'DISPOSED' || this.state === 'FAULTED' || msgEpoch !== this.epoch) {
      this.recordSecurity('POST_DISPOSE_MESSAGE', 'Ignored late message after teardown/fault', false);
      return;
    }

    if (!this.withinRateLimit()) {
      this.recordSecurity('MESSAGE_FLOOD', `Inbound rate exceeded ${this.maxMessagesPerSec} msg/s`, true);
      this.fault('MESSAGE_FLOOD', `Inbound message flood (> ${this.maxMessagesPerSec} msg/s)`);
      return;
    }

    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      this.recordSecurity('MALFORMED_MESSAGE', 'Inbound message is not a plain object', true);
      this.fault('PROTOCOL_ABUSE', 'Malformed non-object message from sandbox');
      return;
    }

    const env = raw as Partial<Envelope<Record<string, unknown>>>;
    if (
      env.protocolVersion !== V31_PROTOCOL_VERSION ||
      typeof env.type !== 'string' ||
      typeof env.sessionId !== 'string' ||
      typeof env.seq !== 'number' ||
      !Number.isInteger(env.seq) ||
      env.seq < 1 ||
      !env.payload ||
      typeof env.payload !== 'object' ||
      Array.isArray(env.payload)
    ) {
      this.recordSecurity('MALFORMED_MESSAGE', 'Invalid envelope fields or protocolVersion', true);
      this.fault('PROTOCOL_ABUSE', 'Invalid message envelope structure');
      return;
    }

    if (env.sessionId !== this.sessionId) {
      this.recordSecurity(
        'BAD_SESSION',
        `Expected sessionId "${this.sessionId}", got "${env.sessionId}"`,
        true
      );
      this.fault('PROTOCOL_ABUSE', 'Session ID mismatch on private port');
      return;
    }

    let serialized = '';
    try {
      serialized = JSON.stringify(raw);
    } catch {
      this.recordSecurity('MALFORMED_MESSAGE', 'Unserializable message payload', true);
      this.fault('PROTOCOL_ABUSE', 'Unserializable message payload');
      return;
    }

    const byteLimit = env.type === 'INSPECT_RESULT' ? this.maxInspectBytes : this.maxMessageBytes;
    const byteLen = approxUtf8Bytes(serialized);
    if (byteLen > byteLimit) {
      this.recordSecurity(
        'OVERSIZE_MESSAGE',
        `Message "${env.type}" size ${byteLen}B exceeds limit ${byteLimit}B`,
        true
      );
      this.fault('PROTOCOL_ABUSE', `Oversize inbound message (${byteLen}B > ${byteLimit}B)`);
      return;
    }

    if (env.seq !== this.expectedInboundSeq) {
      this.recordSecurity(
        'BAD_SEQ',
        `Expected seq ${this.expectedInboundSeq}, got ${env.seq}`,
        true
      );
      this.fault(
        'PROTOCOL_ABUSE',
        `Out-of-order message sequence (expected ${this.expectedInboundSeq}, got ${env.seq})`
      );
      return;
    }
    this.expectedInboundSeq += 1;

    const payload = env.payload;

    switch (env.type) {
      case 'READY': {
        if (this.state !== 'INIT') {
          this.recordSecurity('DUPLICATE_READY', `READY received in state "${this.state}"`, true);
          this.fault('PROTOCOL_ABUSE', `Duplicate or out-of-phase READY in state "${this.state}"`);
          return;
        }
        this.clearInitTimeout();
        this.transitionTo('READY');
        this.hooks.onReady?.();
        if (this.queuedFrameBeforeReady && this.getState() === 'READY') {
          const queued = this.queuedFrameBeforeReady;
          this.queuedFrameBeforeReady = null;
          this.renderAt(queued.timeMs, queued.frameState);
        }
        return;
      }

      case 'FAULT': {
        const rawCode = typeof payload.code === 'string' ? (payload.code as FaultCode) : 'SCENE_RUNTIME_ERROR';
        const faultCode = VALID_FAULT_CODES.has(rawCode) ? rawCode : 'SCENE_RUNTIME_ERROR';
        const msg = typeof payload.message === 'string' ? payload.message : 'Sandbox reported fault';
        this.fault(faultCode, msg);
        return;
      }

      case 'VIOLATION': {
        const detail = typeof payload.detail === 'string' ? payload.detail : 'Sandbox runtime violation';
        this.recordSecurity('SANDBOX_VIOLATION', detail, true);
        this.fault('SANDBOX_VIOLATION', detail);
        return;
      }

      case 'FRAME_DONE': {
        if (this.state !== 'RENDERING' && this.state !== 'PAUSED_AT_GATE') {
          this.recordSecurity('ILLEGAL_STATE_MESSAGE', `FRAME_DONE in state "${this.state}"`, true);
          this.fault('PROTOCOL_ABUSE', `Unexpected FRAME_DONE in state "${this.state}"`);
          return;
        }
        const ackId = payload.frameReqId;
        if (typeof ackId !== 'number' || !Number.isInteger(ackId) || !this.pendingFrames.has(ackId)) {
          this.recordSecurity('STALE_ACK', `Unknown or stale frameReqId=${String(ackId)}`, true);
          return;
        }
        for (const key of Array.from(this.pendingFrames.keys())) {
          if (key <= ackId) {
            this.pendingFrames.delete(key);
          }
        }
        this.clearFrameWatchdog();
        if (this.pendingFrames.size > 0 && !this.backgroundSuspended) {
          const oldestSentAt = Math.min(...Array.from(this.pendingFrames.values()));
          const remaining = Math.max(1, this.frameWatchdogMs - (this.nowMs() - oldestSentAt));
          this.armFrameWatchdog(this.epoch, remaining);
        }
        return;
      }

      case 'INSPECT_RESULT': {
        const reqId = payload.inspectReqId;
        if (typeof reqId !== 'number' || !this.pendingInspects.has(reqId)) {
          this.recordSecurity('STALE_ACK', `Unknown inspectReqId=${String(reqId)}`, true);
          return;
        }
        const pending = this.pendingInspects.get(reqId)!;
        this.pendingInspects.delete(reqId);
        this.scheduler.clearTimeout(pending.timer);
        pending.resolve(payload.snapshot as SceneGraphSnapshot);
        return;
      }

      case 'GATE_INTENT': {
        if (this.state === 'INIT' || this.state === 'BOOTING') {
          this.recordSecurity('ILLEGAL_STATE_MESSAGE', 'GATE_INTENT before READY', true);
          this.fault('PROTOCOL_ABUSE', 'GATE_INTENT before READY');
          return;
        }
        const gateId = payload.gateId;
        if (typeof gateId !== 'string' || !gateId) {
          this.recordSecurity('MALFORMED_MESSAGE', 'Missing gateId in GATE_INTENT', true);
          this.fault('PROTOCOL_ABUSE', 'Missing gateId in GATE_INTENT');
          return;
        }
        this.handleGateIntent(gateId);
        return;
      }

      case 'USER_INTERACT': {
        if (this.state === 'INIT' || this.state === 'BOOTING') {
          this.recordSecurity('ILLEGAL_STATE_MESSAGE', 'USER_INTERACT before READY', true);
          this.fault('PROTOCOL_ABUSE', 'USER_INTERACT before READY');
          return;
        }
        this.hooks.onUserInteract?.();
        return;
      }

      case 'HEIGHT': {
        if (this.state === 'INIT' || this.state === 'BOOTING') {
          this.recordSecurity('ILLEGAL_STATE_MESSAGE', 'HEIGHT before READY', true);
          this.fault('PROTOCOL_ABUSE', 'HEIGHT before READY');
          return;
        }
        const h = payload.heightPx;
        if (typeof h === 'number' && Number.isFinite(h)) {
          this.handleHeightReport(h);
        }
        return;
      }

      case 'DISPOSED':
        return;

      default: {
        this.recordSecurity('UNKNOWN_MESSAGE_TYPE', `Unknown message type "${env.type}"`, true);
        this.fault('PROTOCOL_ABUSE', `Unknown message type "${env.type}"`);
      }
    }
  }

  private handleGateIntent(gateId: string): void {
    if (!this.declaredGates.has(gateId)) {
      this.recordSecurity(
        'UNDECLARED_GATE',
        `Blocked undeclared gateId "${gateId}"`,
        true
      );
      return;
    }
    if (this.state !== 'PAUSED_AT_GATE' || this.activeGateId !== gateId) {
      this.recordSecurity(
        'GATE_NOT_ACTIVE',
        `Blocked gateId "${gateId}" while state="${this.state}", activeGate="${String(this.activeGateId)}"`,
        true
      );
      return;
    }
    this.activeGateId = null;
    this.transitionTo('RENDERING');
    this.hooks.onGateComplete?.(gateId);
  }

  private handleHeightReport(heightPx: number): void {
    const clamped = Math.max(HEIGHT_MIN_PX, Math.min(HEIGHT_MAX_PX, Math.ceil(heightPx)));
    if (Math.abs(clamped - this.lastHeightPx) >= HEIGHT_DEDUP_DELTA_PX) {
      this.lastHeightPx = clamped;
      this.hooks.onHeightChange?.(clamped);
    }
  }

  private armInitTimeout(expectedEpoch: number): void {
    this.clearInitTimeout();
    this.initTimer = this.scheduler.setTimeout(() => {
      if (expectedEpoch !== this.epoch) return;
      if (this.state === 'BOOTING' || this.state === 'INIT') {
        this.fault(
          'INIT_TIMEOUT',
          `Sandbox failed to complete handshake within ${this.initTimeoutMs}ms`
        );
      }
    }, this.initTimeoutMs);
  }

  private clearInitTimeout(): void {
    if (this.initTimer !== null) {
      this.scheduler.clearTimeout(this.initTimer);
      this.initTimer = null;
    }
  }

  private armFrameWatchdog(expectedEpoch: number, timeoutMs: number): void {
    this.clearFrameWatchdog();
    this.frameWatchdogTimer = this.scheduler.setTimeout(() => {
      if (expectedEpoch !== this.epoch || this.backgroundSuspended) return;
      if (this.pendingFrames.size > 0) {
        this.fault(
          'FRAME_WATCHDOG',
          `Sandbox frame render exceeded ${this.frameWatchdogMs}ms watchdog`
        );
      }
    }, timeoutMs);
  }

  private clearFrameWatchdog(): void {
    if (this.frameWatchdogTimer !== null) {
      this.scheduler.clearTimeout(this.frameWatchdogTimer);
      this.frameWatchdogTimer = null;
    }
  }

  private rejectAllPendingInspects(err: Error): void {
    for (const req of this.pendingInspects.values()) {
      this.scheduler.clearTimeout(req.timer);
      req.reject(err);
    }
    this.pendingInspects.clear();
  }
}

export interface CreateIframeHandleOptions {
  /** 若为新注入 `srcdoc` 的 iframe，等待首次 `load` 事件后再移交 `MessagePort`（期间宿主 2000ms 看门狗已开始计时）。 */
  waitForLoad?: boolean;
}

/**
 * 浏览器真实 `HTMLIFrameElement` 适配句柄：
 * - 强制锁定 `sandbox="allow-scripts"`（绝不附加 `allow-same-origin` / `allow-popups` / `allow-top-navigation`）；
 * - 支持 `waitForLoad` 异步握手机制，使宿主在注入 `srcdoc` 瞬间即可启动 `2000 ms` 初始化看门狗；
 * - `destroy()` 幂等清理事件监听、关闭未移交端口、清空 `srcdoc` 并摘除节点。
 */
export function createIframeSandboxFrameHandle(
  iframe: HTMLIFrameElement,
  options?: CreateIframeHandleOptions
): SandboxFrameHandle {
  iframe.setAttribute('sandbox', V31_SANDBOX_IFRAME_POLICY);
  let destroyed = false;
  let loaded = !options?.waitForLoad;
  let pendingMessage: { message: unknown; transfer: MessagePort[] } | null = null;

  const onLoad = () => {
    loaded = true;
    if (destroyed || !pendingMessage) return;
    const queued = pendingMessage;
    pendingMessage = null;
    iframe.contentWindow?.postMessage(queued.message, '*', queued.transfer);
  };

  if (options?.waitForLoad && typeof iframe.addEventListener === 'function') {
    iframe.addEventListener('load', onLoad);
  } else {
    loaded = true;
  }

  return {
    postInit(message: unknown, transfer: MessagePort[]) {
      if (destroyed) {
        for (const p of transfer) {
          try {
            p.close();
          } catch {
            // ignore
          }
        }
        return;
      }
      if (!loaded) {
        pendingMessage = { message, transfer };
        return;
      }
      iframe.contentWindow?.postMessage(message, '*', transfer);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (typeof iframe.removeEventListener === 'function') {
        try {
          iframe.removeEventListener('load', onLoad);
        } catch {
          // ignore
        }
      }
      if (pendingMessage) {
        for (const p of pendingMessage.transfer) {
          try {
            p.close();
          } catch {
            // ignore
          }
        }
        pendingMessage = null;
      }
      try {
        iframe.removeAttribute('srcdoc');
        iframe.src = 'about:blank';
        iframe.remove();
      } catch {
        // ignore DOM removal race
      }
    },
  };
}

export interface ImperativeIframeMountResult {
  iframe: HTMLIFrameElement;
  frameHandle: SandboxFrameHandle;
  setHeightPx: (heightPx: number) => void;
}

/**
 * 在非 React 托管子节点的专用宿主容器 `<div>` 内命令式创建与挂载隔离 `<iframe>`：
 * - 彻底避免 `destroy()` 调用 `iframe.remove()` 与 React 对账器 `parentNode.removeChild` 发生 DOM 所有权冲突；
 * - 强制 `sandbox="allow-scripts"` 并开启 `waitForLoad`，配合 `host.connectIframe()` 立即启动 2000ms 看门狗。
 */
export function mountSandboxIframeIntoContainer(
  container: {
    ownerDocument?: Document | null;
    appendChild: (node: HTMLIFrameElement) => unknown;
    firstChild?: ChildNode | null;
    removeChild?: (node: ChildNode) => unknown;
  },
  options: {
    srcdoc: string;
    title?: string;
    heightPx?: number;
  }
): ImperativeIframeMountResult {
  const doc = container.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (!doc || typeof doc.createElement !== 'function') {
    throw new Error('Cannot mount sandbox iframe without an ownerDocument');
  }

  // 清空容器内可能残留的旧命令式子节点
  if (typeof container.removeChild === 'function') {
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }
  }

  const iframe = doc.createElement('iframe');
  iframe.setAttribute('sandbox', V31_SANDBOX_IFRAME_POLICY);
  iframe.setAttribute('data-testid', 'v31-tier2-sandbox-iframe');
  iframe.setAttribute('scrolling', 'no');
  iframe.title = options.title ?? 'Bivvia Sandbox Stage';
  const initH = Math.max(240, Math.round(options.heightPx ?? 480));
  if (iframe.style) {
    iframe.style.display = 'block';
    iframe.style.width = '100%';
    iframe.style.height = `${initH}px`;
    iframe.style.border = 'none';
  }

  const frameHandle = createIframeSandboxFrameHandle(iframe, { waitForLoad: true });
  iframe.srcdoc = options.srcdoc;
  container.appendChild(iframe);

  return {
    iframe,
    frameHandle,
    setHeightPx(heightPx: number) {
      if (iframe.style) {
        iframe.style.height = `${Math.max(240, Math.round(heightPx))}px`;
      }
    },
  };
}
