/**
 * V3.1 宿主沙箱：公共类型。
 *
 * 设计要点（说明书第 04 章，ADR-002 D3/D10）：
 * - 场景模块（Tier-1 声明式渲染器 / Tier-2 AI 代码）只实现纯生命周期 `SceneModule`；
 *   绝不触碰通信、时钟、加载。`READY` 仅由宿主 Bootstrap 发出。
 * - 宿主与沙箱之间只通过一次性 nonce 握手移交的专用 `MessagePort` 通信，
 *   所有消息携带 `{ protocolVersion, sessionId, seq, type, payload }`。
 */

/** 宿主生命周期状态机状态。 */
export type HostState =
  | 'BOOTING'
  | 'INIT'
  | 'READY'
  | 'RENDERING'
  | 'PAUSED_AT_GATE'
  | 'DISPOSED'
  | 'FAULTED';

/** 允许的状态迁移（其余一律非法）。任何非终态可进入 FAULTED；FAULTED 只可被清理为 DISPOSED。 */
export const ALLOWED_HOST_TRANSITIONS: Readonly<Record<HostState, readonly HostState[]>> = {
  BOOTING: ['INIT', 'FAULTED', 'DISPOSED'],
  INIT: ['READY', 'FAULTED', 'DISPOSED'],
  READY: ['RENDERING', 'PAUSED_AT_GATE', 'FAULTED', 'DISPOSED'],
  RENDERING: ['PAUSED_AT_GATE', 'FAULTED', 'DISPOSED'],
  PAUSED_AT_GATE: ['RENDERING', 'FAULTED', 'DISPOSED'],
  FAULTED: ['DISPOSED'],
  DISPOSED: [],
};

/** 熔断原因码（确定性错误码，供 G3 / 观测使用）。 */
export type FaultCode =
  | 'INIT_TIMEOUT'
  | 'FRAME_WATCHDOG'
  | 'SCENE_RUNTIME_ERROR'
  | 'SCENE_UNHANDLED_REJECTION'
  | 'SCENE_NOT_REGISTERED'
  | 'SCENE_INVALID_MODULE'
  | 'SCENE_SYNTAX_ERROR'
  | 'SANDBOX_VIOLATION'
  | 'PROTOCOL_ABUSE'
  | 'MESSAGE_FLOOD'
  | 'BOOT_FAULT'
  | 'RENDER_ERROR'
  | 'G4_LITE_REJECTED'
  | 'ASSEMBLY_REJECTED';

export interface FaultInfo {
  code: FaultCode;
  message: string;
  /** 熔断发生时的状态。 */
  fromState: HostState;
  atMs: number;
}

/** 安全事件（被拦截的恶意/畸形输入），用于审计，不一定导致熔断。 */
export type SecurityEventCode =
  | 'MALFORMED_MESSAGE'
  | 'OVERSIZE_MESSAGE'
  | 'BAD_SEQ'
  | 'BAD_SESSION'
  | 'DUPLICATE_READY'
  | 'ILLEGAL_STATE_MESSAGE'
  | 'UNDECLARED_GATE'
  | 'GATE_NOT_ACTIVE'
  | 'UNKNOWN_MESSAGE_TYPE'
  | 'STALE_ACK'
  | 'MESSAGE_FLOOD'
  | 'SANDBOX_VIOLATION'
  | 'POST_DISPOSE_MESSAGE'
  | 'FOREIGN_BOOT_FAULT';

export interface SecurityEvent {
  code: SecurityEventCode;
  detail: string;
  atMs: number;
}

/** 宿主下发给场景的已解算帧状态（来自编译器 `evaluate()` / Player Frame，纯数据）。 */
export interface HostFrameState {
  status: 'paused' | 'playing' | 'gate' | 'exploring' | 'ended';
  gateId?: string;
  rate?: number;
  /** 编译后时间线在 timeMs 处的通道状态（纯数据，JSON 安全）。 */
  state: Record<string, unknown>;
}

export interface Viewport {
  width: number;
  height: number;
  dpr: number;
}

/** 场景模块获得的受限能力：只能发结构化意图，拿不到 port / 时钟 / 网络。 */
export interface SceneHostContext {
  readonly viewport: Viewport;
  /** 宿主下发的固定种子；场景内随机数必须由它派生以保证 Seek 确定性。 */
  readonly seed: number;
  /** 由 `seed` 与 `key` 派生的确定性随机数发生器（mulberry32），同 key 每次返回同一序列。 */
  random(key: string | number): () => number;
  /** 发出已在 SceneArtifact 中声明过的交互门禁完成意图。 */
  emitGate(gateId: string): void;
  /** 通知宿主用户正在自由探索（暂停主线）。 */
  emitUserInteract(): void;
  /** 报告内容高度（宿主夹紧并去抖）。 */
  reportHeight(heightPx: number): void;
}

/** 可见元素（G2 / G4-Lite 使用的真实包围盒）。 */
export interface SceneGraphElement {
  id: string;
  role: string;
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  opacity: number;
  /** 文本字号（px）；非文本元素为 null。 */
  fontPx: number | null;
  text: string;
  zIndex: number;
  /** 该元素文本所对应的 `$sol.entities.*` 绑定溯源。 */
  boundRefs: string[];
  ignoreCollisionWith?: string[];
}

export interface SceneGraphSnapshot {
  timeMs: number;
  canvas: { width: number; height: number };
  elements: SceneGraphElement[];
  /** 整个场景引用到的全部 `$sol.*` 绑定。 */
  boundRefs: string[];
}

/** 受控 `SceneModule` 生命周期接口（纯函数式时间重建：任意 timeMs 确定性重建同一画面）。 */
export interface SceneModule {
  mount(container: unknown, ctx: SceneHostContext): void;
  renderAt(timeMs: number, frameState: HostFrameState): void;
  inspectSceneGraph?(timeMs: number): SceneGraphSnapshot;
  dispose(): void;
}

/** 宿主与沙箱之间的统一消息信封。 */
export interface Envelope<T = unknown> {
  protocolVersion: number;
  sessionId: string;
  seq: number;
  type: string;
  payload: T;
}

export type HostToSandboxType = 'INIT' | 'RENDER_AT' | 'INSPECT' | 'DISPOSE';
export type SandboxToHostType =
  | 'READY'
  | 'FRAME_DONE'
  | 'INSPECT_RESULT'
  | 'GATE_INTENT'
  | 'USER_INTERACT'
  | 'HEIGHT'
  | 'FAULT'
  | 'VIOLATION'
  | 'DISPOSED';

/** 宿主可注入的计时器（测试可替换为确定性假时钟）。 */
export interface HostScheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** 宿主与具体 iframe 的适配：宿主本身不依赖 DOM。 */
export interface SandboxFrameHandle {
  /** 向 iframe 的 window 投递一次性握手消息并转移 `port2`。 */
  postInit(message: unknown, transfer: MessagePort[]): void;
  /** 彻底销毁 iframe（移除节点、释放 srcdoc）。必须幂等。 */
  destroy(): void;
}

export interface SandboxHostHooks {
  /** 熔断时同步暂停音频轨。必须同步完成。 */
  pauseAudio(): void;
  onStateChange?(next: HostState, prev: HostState): void;
  onReady?(): void;
  onGateComplete?(gateId: string): void;
  onUserInteract?(): void;
  onHeightChange?(heightPx: number): void;
  onFault?(info: FaultInfo): void;
  onSecurityEvent?(event: SecurityEvent): void;
}

// ============================================================================
// G4-Lite 报告类型
// ============================================================================

export type G4LiteFindingCode =
  | 'OUT_OF_VIEWPORT'
  | 'TEXT_COLLISION'
  | 'LABEL_OCCLUDED'
  | 'GRAPHIC_OVERLAP'
  | 'FONT_TOO_SMALL'
  | 'PLACEHOLDER_TEXT'
  | 'EMPTY_CANVAS'
  | 'LAST_FRAME_BLANK'
  | 'INSPECT_FAILED'
  | 'G4_LITE_BUDGET_EXCEEDED';

export interface G4LiteFinding {
  code: G4LiteFindingCode;
  timeMs: number;
  elementIds: string[];
  detail: string;
}

export interface G4LiteReport {
  status: 'PASS' | 'REPAIR' | 'REJECT';
  findings: G4LiteFinding[];
  sampleTimesMs: number[];
  elapsedMs: number;
  budgetMs: number;
  withinBudget: boolean;
}
