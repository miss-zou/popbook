/**
 * 沙箱离线能力包统一注册与拓扑组装器（ADR-002 D3 / D10）。
 *
 * 白名单能力包：
 * - `ir-core`      : 纯数学 / 缓动 / 确定性种子随机 / AABB 工具 (`BivviaIR`)
 * - `creative-sdk` : Tier-2 轻量 Canvas 挂载 / 安全标签 / 三区矩形 (`BivviaSDK`，依赖 `ir-core`)
 * - `katex-lite`   : 零外部依赖分式 / 上下标 / 根号排版器 (`BivviaKaTeX`)
 * - `svg-helper`   : 零外联与零 `on*` 事件属性的安全 SVG 构造器 (`BivviaSVG`)
 * - `three-lite`   : 确定性正交 / 等轴测三维线框投影工具 (`BivviaThree`)
 */

import { CREATIVE_SDK_SOURCE } from './creativeSdk';
import { IR_CORE_SOURCE } from './irCore';
import { KATEX_LITE_SOURCE } from './katexLite';
import { SVG_HELPER_SOURCE } from './svgHelper';
import { THREE_LITE_SOURCE } from './threeLite';

export { CREATIVE_SDK_SOURCE, IR_CORE_SOURCE, KATEX_LITE_SOURCE, SVG_HELPER_SOURCE, THREE_LITE_SOURCE };

export type SandboxRuntimeId =
  | 'ir-core'
  | 'creative-sdk'
  | 'katex-lite'
  | 'svg-helper'
  | 'three-lite';

/** 拓扑稳定加载顺序：`ir-core` 始终先于依赖它的 `creative-sdk`。 */
export const ALLOWED_SANDBOX_RUNTIMES: readonly SandboxRuntimeId[] = [
  'ir-core',
  'creative-sdk',
  'katex-lite',
  'svg-helper',
  'three-lite',
];

const RUNTIME_SOURCE_MAP: Readonly<Record<SandboxRuntimeId, string>> = Object.freeze({
  'ir-core': IR_CORE_SOURCE,
  'creative-sdk': CREATIVE_SDK_SOURCE,
  'katex-lite': KATEX_LITE_SOURCE,
  'svg-helper': SVG_HELPER_SOURCE,
  'three-lite': THREE_LITE_SOURCE,
});

const RUNTIME_DEPENDENCIES: Readonly<Record<SandboxRuntimeId, readonly SandboxRuntimeId[]>> = Object.freeze({
  'ir-core': [],
  'creative-sdk': ['ir-core'],
  'katex-lite': [],
  'svg-helper': [],
  'three-lite': [],
});

export interface ResolvedRuntimeBundle {
  id: SandboxRuntimeId;
  source: string;
}

/** 严格自有属性白名单校验（阻断 `constructor` / `__proto__` / `toString` 等原型链键）。 */
export function isAllowedSandboxRuntime(id: unknown): id is SandboxRuntimeId {
  return (
    typeof id === 'string' &&
    Object.prototype.hasOwnProperty.call(RUNTIME_SOURCE_MAP, id)
  );
}

/**
 * 校验并按拓扑依赖顺序解析 `requiredRuntimes`。
 * - 遇到任何非白名单能力包立即抛出带 `UNAUTHORIZED_RUNTIME` 标记的异常。
 * - 自动补齐依赖（如请求 `creative-sdk` 时确保 `ir-core` 先注入）并去重。
 * - 100% 原样保留每个能力包源码中的换行符（防止 L-011 `//` 行注释截断后续代码）。
 */
export function resolveSandboxRuntimes(
  requiredRuntimes: readonly string[]
): ResolvedRuntimeBundle[] {
  if (!Array.isArray(requiredRuntimes)) {
    throw new Error('UNAUTHORIZED_RUNTIME: requiredRuntimes must be an array');
  }

  const needed = new Set<SandboxRuntimeId>();
  for (const rawId of requiredRuntimes) {
    if (!isAllowedSandboxRuntime(rawId)) {
      throw new Error(`UNAUTHORIZED_RUNTIME: "${String(rawId)}" is not in the sandbox runtime whitelist`);
    }
    for (const dep of RUNTIME_DEPENDENCIES[rawId]) {
      needed.add(dep);
    }
    needed.add(rawId);
  }

  const ordered: ResolvedRuntimeBundle[] = [];
  for (const canonicalId of ALLOWED_SANDBOX_RUNTIMES) {
    if (needed.has(canonicalId)) {
      ordered.push({
        id: canonicalId,
        source: RUNTIME_SOURCE_MAP[canonicalId],
      });
    }
  }
  return ordered;
}
