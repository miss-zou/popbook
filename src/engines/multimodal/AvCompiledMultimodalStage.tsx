import React, { useEffect, useMemo, useRef, useState } from 'react';
import { bindV31LessonAudio } from '../../core/v31AudioUnlock';
import { getPipeline, type BivviaPipeline } from '../../config/featureFlags';
import type { MultimodalLessonSpec } from '../../core/multimodalSpecAdapter';
import {
  assembleAudio,
  auditSandboxHtmlSecurity,
  compile,
  evaluate,
  findActiveClipAt,
  injectStrictSandboxCsp,
  Player,
  ProgressiveAudioBufferTracker,
  SandboxBridge,
  sha256HexUtf8,
  type AvCompiledLessonSpec,
  type Frame,
  type Timeline,
} from '../../core/avCompiler';
import type { VersionedLessonSpec } from '../../core/avCompiler/avLessonTypes';
import type { BtpV31Bundle, CompiledTimeline } from '../../core/btp/btpTypes';
import type {
  FaultInfo,
  HostFrameState,
  HostState,
  SandboxFrameHandle,
} from '../../core/sandboxHost/types';
import { SANDBOX_IFRAME_POLICY } from './InteractiveSandboxStage';

const FOUR_STEP_TABS = [
  { idx: 0, label: '① 审题' },
  { idx: 1, label: '② 思路' },
  { idx: 2, label: '③ 推演' },
  { idx: 3, label: '④ 巩固' },
] as const;

const PLAYBACK_RATES = [0.75, 1.0, 1.25, 1.5] as const;

export const V31_FEEDBACK_CATEGORIES = [
  ['答案不对', 'answer_wrong'],
  ['画面遮挡', 'visual_overlap'],
  ['没讲明白', 'hard_to_understand'],
  ['题目认错', 'ocr_mismatch'],
] as const;

export function buildV31FeedbackPayload(cacheKey: string, reasonCode: string, userNote: string) {
  return { cacheKey, reasonCode, userNote: userNote.trim() };
}

export interface AvCompiledMultimodalStageProps {
  spec: MultimodalLessonSpec;
  /** V1 视听编译课程（`version === 'av_v1'`）；保持 100% 原路径兼容。 */
  avPlan?: AvCompiledLessonSpec;
  /** V3.1 BTP 课程包（`schemaVersion === 'btp.v3.1'`）；按需动态懒加载宿主与 Tier-1 渲染器。 */
  btpBundle?: BtpV31Bundle;
  /** V3.1 反馈隔离所需的独立缓存键；不写入 additionalProperties:false 的 BTP Bundle。 */
  cacheKey?: string;
  /** 音频 URL 独立于 BTP Bundle，避免违反 alignedAudio.additionalProperties:false。 */
  audioUrl?: string;
  autoPlay?: boolean;
  /** 可选版本化课程联合判别对象（来自 `loadVersionedLesson`）。 */
  versionedLesson?: VersionedLessonSpec;
  /** 可选流水线开关覆盖（用于回滚演练与单测；默认遵循 `getPipeline()`）。 */
  pipelineOverride?: BivviaPipeline;
  voiceEnabled: boolean;
  onOpenFollowUpQuiz?: () => void;
  isLoadingFollowUpQuiz?: boolean;
}

export type ResolvedStageRoute =
  | { mode: 'v1_stage'; avPlan: AvCompiledLessonSpec }
  | { mode: 'v31_stage'; bundle: BtpV31Bundle }
  | { mode: 'v31_rollback_fallback'; bundle: BtpV31Bundle | null; reason: string };

/**
 * 纯函数路由判别器：
 * - `av_v1` 课程始终走 `v1_stage`，绝不混入 V3.1 时钟或双挂载；
 * - 同时提供 `btpBundle` 与 `avPlan` 时按 `pipeline` 严格二选一（`v1` 回滚原路径，`v31` 走新宿主）；
 * - 单独传入 `btp.v3.1` 课程时，若显式强制 `pipelineOverride === 'v1'` 则降级为安全分步图文，否则走 `v31_stage`。
 */
export function resolveStageRoute(
  props: Pick<
    AvCompiledMultimodalStageProps,
    'avPlan' | 'btpBundle' | 'versionedLesson' | 'pipelineOverride'
  >
): ResolvedStageRoute {
  if (props.versionedLesson) {
    if (props.versionedLesson.kind === 'v1_legacy') {
      return { mode: 'v1_stage', avPlan: props.versionedLesson.v1Spec };
    }
    const effective = props.pipelineOverride ?? getPipeline();
    if (effective === 'v1') {
      if (props.avPlan && props.avPlan.version === 'av_v1') {
        return { mode: 'v1_stage', avPlan: props.avPlan };
      }
      return {
        mode: 'v31_rollback_fallback',
        bundle: props.versionedLesson.bundle,
        reason: '已启用 v1 回滚开关，自动展示已验证分步图文板书',
      };
    }
    return { mode: 'v31_stage', bundle: props.versionedLesson.bundle };
  }

  if (props.btpBundle && props.btpBundle.schemaVersion === 'btp.v3.1') {
    if (props.avPlan && props.avPlan.version === 'av_v1') {
      const effective = props.pipelineOverride ?? getPipeline();
      return effective === 'v31'
        ? { mode: 'v31_stage', bundle: props.btpBundle }
        : { mode: 'v1_stage', avPlan: props.avPlan };
    }
    if ((props.pipelineOverride ?? getPipeline()) === 'v1') {
      return {
        mode: 'v31_rollback_fallback',
        bundle: props.btpBundle,
        reason: '已启用 v1 回滚开关，自动展示已验证分步图文板书',
      };
    }
    return { mode: 'v31_stage', bundle: props.btpBundle };
  }

  if (props.avPlan && props.avPlan.version === 'av_v1') {
    return { mode: 'v1_stage', avPlan: props.avPlan };
  }

  return {
    mode: 'v31_rollback_fallback',
    bundle: null,
    reason: '未提供有效的视听课程包',
  };
}

function formatMs(ms: number): string {
  const safe = Math.max(0, ms / 1000);
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs.toFixed(1)}`;
}

function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, child]) => [key, canonicalJson(child)]));
  }
  return value;
}

function contentDigest(value: unknown, omittedKey?: string): string {
  const clone = omittedKey && value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : value;
  if (omittedKey && clone && typeof clone === 'object' && !Array.isArray(clone)) {
    delete (clone as Record<string, unknown>)[omittedKey];
  }
  return sha256HexUtf8(JSON.stringify(canonicalJson(clone)));
}

function approvedContentIsIntact(bundle: BtpV31Bundle): boolean {
  const approved = bundle.approvedArtifact;
  return approved.sceneHash === contentDigest(bundle.sceneArtifact, 'contentHash')
    && approved.timelineHash === contentDigest(bundle.compiledTimeline, 'timelineHash')
    && approved.solutionHash === contentDigest(bundle.verifiedSolution, 'solutionHash')
    && approved.gateEvidenceHash === contentDigest(bundle.gateResults)
    && approved.audioHash === bundle.alignedAudio.audioHash;
}

function cleanV31SubtitleText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const items: string[] = [];
    const re = /(['"])((?:\\.|(?!\1).)*?)\1/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(trimmed)) !== null) {
      const part = m[2].replace(/\\(['"\\])/g, '$1').trim();
      if (part) items.push(part);
    }
    if (items.length > 0) {
      let joined = '';
      for (const part of items) {
        if (!joined) joined = part;
        else if (/[，。！？；：,.!?;:、—…]$/.test(joined)) joined += part;
        else joined += `，${part}`;
      }
      return joined;
    }
  }
  return trimmed;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesStandaloneCandidate(text: string, candidate: string): boolean {
  if (!candidate) return false;
  const escaped = escapeRegExp(candidate);
  const leftBound = /^[0-9.]/.test(candidate) ? '(?<![0-9./])' : '';
  const rightBound = /[0-9.]$/.test(candidate) ? '(?![0-9./])' : '';
  return new RegExp(`${leftBound}${escaped}${rightBound}`).test(text);
}

function fractionCandidateToDecimalForms(candidate: string): string[] {
  const m = candidate.trim().match(/^(-?\d+)\/([1-9]\d*)(.*)$/);
  if (!m) return [];
  let num = Number(m[1]);
  let den = Number(m[2]);
  const suffix = m[3] ?? '';
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den)) return [];
  const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
  const g = gcd(num, den);
  num /= g;
  den /= g;
  let dec: string;
  if (den === 1) {
    dec = String(num);
  } else {
    let d = den;
    let c2 = 0;
    let c5 = 0;
    while (d % 2 === 0) {
      d /= 2;
      c2 += 1;
    }
    while (d % 5 === 0) {
      d /= 5;
      c5 += 1;
    }
    if (d !== 1) return [];
    const decimals = Math.max(c2, c5);
    if (decimals > 12) return [];
    dec = (num / den).toFixed(decimals).replace(/\.?0+$/, '');
  }
  const forms = [`${dec}${suffix}`.trim()];
  if (suffix.trim()) {
    forms.push(`${dec} ${suffix.trim()}`, `${dec}${suffix.trim()}`);
  }
  return Array.from(new Set(forms.filter(Boolean)));
}

function openingSubtitleLeaksAnswer(bundle: BtpV31Bundle): boolean {
  const answer = bundle.verifiedSolution.finalAnswer;
  const unit = (answer.unit ?? '').trim();
  const rawVal = String(answer.value).trim();
  const displayTrim = answer.displayText.trim();
  const displayCompact = displayTrim.replace(/\s+/g, '');
  const baseCandidates = [displayTrim, displayCompact, rawVal].filter(Boolean);
  const expanded = new Set<string>(baseCandidates);
  for (const item of baseCandidates) {
    for (const decForm of fractionCandidateToDecimalForms(item)) {
      expanded.add(decForm);
    }
  }
  const valueDecForms = fractionCandidateToDecimalForms(rawVal);
  if (unit && rawVal) {
    expanded.add(`${rawVal} ${unit}`);
    expanded.add(`${rawVal}${unit}`);
    for (const decForm of valueDecForms) {
      expanded.add(`${decForm} ${unit}`);
      expanded.add(`${decForm}${unit}`);
    }
  }
  const candidates = Array.from(expanded);
  const stem = bundle.problemSpec.statementText;
  const displayHasUnit = Boolean(
    unit && displayTrim && displayTrim !== rawVal && displayTrim.includes(unit)
  );
  const targetStemForms = unit
    ? Array.from(
        new Set(
          [
            ...(displayHasUnit ? [displayTrim, displayCompact] : []),
            `${rawVal} ${unit}`,
            `${rawVal}${unit}`,
            ...valueDecForms.flatMap((dec) => [`${dec} ${unit}`, `${dec}${unit}`]),
          ].filter(Boolean)
        )
      )
    : candidates;
  const stemHasTargetQuantity = targetStemForms.some((form) =>
    matchesStandaloneCandidate(stem, form)
  );
  const firstGateMs = bundle.compiledTimeline.pausePointsMs[0] ?? Number.POSITIVE_INFINITY;
  const earlyCutoffMs = Math.min(bundle.compiledTimeline.durationMs * 0.25, firstGateMs);

  return bundle.compiledTimeline.subtitles.some((subtitle) => {
    if (subtitle.startMs > 0 && subtitle.startMs >= earlyCutoffMs) return false;
    const isInitialOpening = subtitle.startMs <= 0;
    const scrubbedOrdinalText = subtitle.text.replace(
      /第\s*\d+\s*(?:[轮次步排组层道题行]|个人)(?!\s*(?:是|为))/g,
      ' '
    );
    return candidates.some((candidate) => {
      const conclusion = new RegExp(
        `(?:(?:答案|结果|所以)(?:\\s*(?:是|为))?|等于|=|第\\s*\\d+\\s*[^\\s，。,.]{0,4}(?:是|为))\\s*${escapeRegExp(candidate)}${
          /[0-9.]$/.test(candidate) ? '(?![0-9./])' : ''
        }`
      );
      if (!isInitialOpening) {
        return conclusion.test(subtitle.text);
      }
      const targetText = /^\d+(?:\.\d+)?$/.test(candidate) ? scrubbedOrdinalText : subtitle.text;
      if (!matchesStandaloneCandidate(targetText, candidate)) return false;
      if (stemHasTargetQuantity) {
        return conclusion.test(subtitle.text);
      }
      if (!matchesStandaloneCandidate(stem, candidate)) return true;
      return conclusion.test(subtitle.text);
    });
  });
}

// ============================================================================
// V3.1 编译时间轴纯函数求值与按需懒加载会话控制器（零静态大包依赖！）
// ============================================================================

/** 严格对齐 `src/core/avCompiler/compiler.ts::applyEasing` 的全部缓动枚举与解析公式。 */
export function applyV31KeyframeEasing(t01: number, easing: string): number {
  const p = Math.max(0, Math.min(1, t01));
  if (easing === 'smooth') return p * p * (3 - 2 * p);
  if (easing === 'easeOut' || easing === 'easeOutCubic') {
    const inv = 1 - p;
    return 1 - inv * inv * inv;
  }
  if (easing === 'easeInOut' || easing === 'easeInOutCubic') {
    return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
  }
  if (easing === 'easeOutBack') {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
  }
  return p;
}

export interface EvaluatedV31Frame {
  timeMs: number;
  state: Record<string, unknown>;
  subtitleText: string;
  gateId?: string;
}

/**
 * 纯函数求值 `btp.v3.1` 编译时间轴在任意 `timeMs` 处的通道状态、展示字幕与门禁停驻：
 * - 完整对齐 `compiler.ts` 的 `'linear' | 'smooth' | 'easeOut' | 'easeInOut' | 'easeOutBack' | 'step'`；
 * - `'step'` 严格在区段起始时刻 `startMs` 立即跳变（含零时长瞬变关键帧对）。
 */
export function evaluateV31TimelineAt(
  compiledTimeline: CompiledTimeline,
  timeMs: number,
  completedGates?: ReadonlySet<string>,
  declaredGates?: readonly string[]
): EvaluatedV31Frame {
  const clamped = Math.max(0, Math.min(compiledTimeline.durationMs, timeMs));
  const state: Record<string, unknown> = { ...compiledTimeline.entrySnapshot };

  for (const track of compiledTimeline.tracks) {
    const kfs = track.keyframes;
    if (!kfs || kfs.length === 0) continue;
    if (clamped < kfs[0].timeMs) {
      if (!(track.channel in state)) {
        state[track.channel] = kfs[0].value;
      }
      continue;
    }
    if (kfs.length === 1) {
      state[track.channel] = kfs[0].value;
      continue;
    }
    for (let i = 0; i < kfs.length - 1; i++) {
      const a = kfs[i];
      const b = kfs[i + 1];
      if (clamped < a.timeMs) {
        break;
      }
      const segEasing = b.easing || 'smooth';
      if (segEasing === 'step' || clamped >= b.timeMs) {
        state[track.channel] = b.value;
        continue;
      }
      if (typeof a.value === 'number' && typeof b.value === 'number' && b.timeMs > a.timeMs) {
        const rawP = (clamped - a.timeMs) / (b.timeMs - a.timeMs);
        const eased = applyV31KeyframeEasing(rawP, segEasing);
        state[track.channel] = a.value + (b.value - a.value) * eased;
      } else {
        state[track.channel] = a.value;
      }
      break;
    }
  }

  let subtitleText = '';
  for (const sub of compiledTimeline.subtitles) {
    if (clamped >= sub.startMs && clamped <= sub.endMs) {
      subtitleText = sub.text;
      break;
    }
  }

  let gateId: string | undefined;
  const gates = declaredGates ?? [];
  for (let idx = 0; idx < compiledTimeline.pausePointsMs.length; idx++) {
    const pauseMs = compiledTimeline.pausePointsMs[idx];
    const candidateId = gates[idx] ?? gates[0];
    if (
      candidateId &&
      Math.abs(clamped - pauseMs) <= 25 &&
      !(completedGates && completedGates.has(candidateId))
    ) {
      gateId = candidateId;
      break;
    }
  }

  return {
    timeMs: clamped,
    state,
    subtitleText,
    gateId,
  };
}

export interface V31StageSessionCallbacks {
  pauseAudio: () => void;
  onStateChange?: (next: HostState, prev: HostState) => void;
  onReady?: () => void;
  onGateComplete?: (gateId: string) => void;
  onUserInteract?: () => void;
  onHeightChange?: (heightPx: number) => void;
  onFault?: (info: FaultInfo) => void;
  onTier2SrcdocReady?: (payload: { srcdoc: string; connect: (handle: SandboxFrameHandle) => void }) => void;
}

export interface V31StageSessionHandle {
  getState: () => HostState;
  getFaultInfo: () => FaultInfo | null;
  renderAt: (timeMs: number, frameState: HostFrameState) => void;
  notifyVisibilityChange: (visible: boolean) => void;
  dispose: () => void;
}

/**
 * 动态懒加载 V3.1 宿主沙箱与（仅 Tier-1 时）`DeclarativeSceneRenderer`：
 * - 确保 `src/core/creativeSdk` 与 `src/core/sandboxHost` 完全驻留在异步 chunk，不膨胀首屏主包；
 * - 执行 `VerifiedSolution.status` 核验、Tier-1 G4-Lite `< 80 ms` 审计 + 0-Token 自愈、以及 `FAULTED` 熔断降级。
 */
export async function createV31StageSession(
  bundle: BtpV31Bundle,
  stageContainer: unknown,
  callbacks: V31StageSessionCallbacks,
  options?: {
    viewportWidth?: number;
    viewportHeight?: number;
    isCancelled?: () => boolean;
  }
): Promise<V31StageSessionHandle> {
  const hostMod = await import('../../core/sandboxHost');
  const { SandboxHost, assembleSandboxDocument, mountSandboxIframeIntoContainer } = hostMod;

  let imperativeIframeResize: ((h: number) => void) | null = null;

  const host = new SandboxHost({
    declaredGates: bundle.sceneArtifact.interactionGates,
    viewport: {
      width: options?.viewportWidth ?? 390,
      height: options?.viewportHeight ?? 480,
      dpr: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    },
    hooks: {
      pauseAudio: callbacks.pauseAudio,
      onStateChange: callbacks.onStateChange,
      onReady: callbacks.onReady,
      onGateComplete: callbacks.onGateComplete,
      onUserInteract: callbacks.onUserInteract,
      onHeightChange: (h) => {
        imperativeIframeResize?.(h);
        callbacks.onHeightChange?.(h);
      },
      onFault: callbacks.onFault,
    },
  });

  if (options?.isCancelled?.()) {
    host.dispose();
    return host;
  }

  // 铁律：独立求解未闭合（uncertain / rejected）时绝不播放动画，立即切入安全图文视图
  if (bundle.verifiedSolution.status !== 'verified') {
    host.failAssembly(
      'ASSEMBLY_REJECTED',
      `VerifiedSolution status is "${bundle.verifiedSolution.status}"`
    );
    return host;
  }
  const { validateBtpBundle } = await import('../../core/btp/btpValidator');
  const validation = validateBtpBundle(bundle);
  if (!validation.valid) {
    host.failAssembly('ASSEMBLY_REJECTED', `BTP contract rejected: ${validation.errorCode}`);
    return host;
  }
  if (!approvedContentIsIntact(bundle)
      || !(bundle.approvedArtifact.expiresAtMs > Date.now())
      || bundle.gateResults.length === 0
      || bundle.gateResults.some((gate) => gate.status !== 'PASS')) {
    host.failAssembly('ASSEMBLY_REJECTED', 'BTP approval hashes, expiry, or gates are not trusted');
    return host;
  }
  if (openingSubtitleLeaksAnswer(bundle)) {
    host.failAssembly('ASSEMBLY_REJECTED', 'Opening subtitle reveals the verified answer');
    return host;
  }

  if (bundle.sceneArtifact.tier === 'tier1_ir') {
    if (!bundle.sceneArtifact.sceneTree) {
      host.failAssembly('SCENE_INVALID_MODULE', 'Tier-1 sceneArtifact missing sceneTree');
      return host;
    }

    try {
      const declMod = await import('../../core/creativeSdk/declarativeRenderer');
      if (options?.isCancelled?.()) {
        host.dispose();
        return host;
      }

      const cueAndGateTimesMs: number[] = [...bundle.compiledTimeline.pausePointsMs];
      for (const c of bundle.alignedAudio.cues) {
        cueAndGateTimesMs.push(c.startMs, c.endMs);
      }

      const renderer = new declMod.DeclarativeSceneRenderer({
        sceneTree: {
          durationMs: bundle.compiledTimeline.durationMs,
          ...bundle.sceneArtifact.sceneTree,
          knownPills: Array.isArray(bundle.sceneArtifact.sceneTree.knownPills)
            ? bundle.sceneArtifact.sceneTree.knownPills
            : bundle.verifiedSolution.stage0Warmup.knownConditions.map((text) => ({ text })),
          formulas: Array.isArray(bundle.sceneArtifact.sceneTree.formulas)
            ? bundle.sceneArtifact.sceneTree.formulas
            : [],
        },
        solBag: { entities: bundle.verifiedSolution.entities },
        dataBindings: bundle.sceneArtifact.dataBindings,
        canvasWidth: options?.viewportWidth ?? 390,
        minCanvasH: options?.viewportHeight ?? 480,
        frameStateAt: (timeMs) => ({
          status: 'paused',
          state: evaluateV31TimelineAt(bundle.compiledTimeline, timeMs).state,
        }),
      });

      // Warm the deterministic renderer once so first-use JIT/layout setup is not
      // charged to the 80ms geometry-audit budget.
      renderer.inspectSceneGraph(0);
      const g4Result = declMod.runG4LiteWithAutoHeal(renderer, {
        durationMs: bundle.compiledTimeline.durationMs,
        cueAndGateTimesMs,
      });

      if (g4Result.finalReport.status !== 'PASS') {
        const reason = g4Result.finalReport.findings
          .slice(0, 3)
          .map((f) => `${f.code}@${f.timeMs}ms`)
          .join('; ');
        renderer.dispose();
        host.failAssembly('G4_LITE_REJECTED', `G4-Lite blocked scene: ${reason}`);
        return host;
      }

      host.mountTrustedModule(renderer, stageContainer);
      return host;
    } catch (err) {
      host.failAssembly(
        'SCENE_RUNTIME_ERROR',
        err instanceof Error ? err.message : String(err)
      );
      return host;
    }
  }

  // Tier-2 隔离沙箱路径：前置语法预检 + 安全扫描 + 命令式挂载 + 注入瞬间启动 2000ms 看门狗
  const assembled = assembleSandboxDocument({
    sessionNonce: host.sessionNonce,
    requiredRuntimes: bundle.sceneArtifact.requiredRuntimes,
    moduleCode: bundle.sceneArtifact.moduleCode ?? '',
    title: bundle.problemSpec.problemId,
  });

  if (!assembled.ok) {
    host.failAssembly(assembled.faultCode, assembled.message);
    return host;
  }

  if (
    stageContainer &&
    typeof stageContainer === 'object' &&
    typeof (stageContainer as { appendChild?: unknown }).appendChild === 'function'
  ) {
    try {
      const mounted = mountSandboxIframeIntoContainer(
        stageContainer as {
          ownerDocument?: Document | null;
          appendChild: (node: HTMLIFrameElement) => unknown;
          firstChild?: ChildNode | null;
          removeChild?: (node: ChildNode) => unknown;
        },
        {
          srcdoc: assembled.srcdoc,
          title: bundle.problemSpec.problemId,
          heightPx: options?.viewportHeight ?? 480,
        }
      );
      imperativeIframeResize = mounted.setHeightPx;
      // 注入 srcdoc 当刻立即启动 2000ms 握手超时看门狗，无需等 load 事件才开始计时
      host.connectIframe(mounted.frameHandle);
    } catch (err) {
      host.failAssembly(
        'BOOT_FAULT',
        err instanceof Error ? err.message : String(err)
      );
    }
    return host;
  }

  callbacks.onTier2SrcdocReady?.({
    srcdoc: assembled.srcdoc,
    connect: (frameHandle: SandboxFrameHandle) => {
      if (options?.isCancelled?.()) {
        frameHandle.destroy();
        return;
      }
      host.connectIframe(frameHandle);
    },
  });

  return host;
}

// ============================================================================
// 分步验证图文兜底视图（Stage-0 审题导读 + VerifiedSolution 分步板书，零残次动画强播）
// ============================================================================

export const VerifiedStepFallbackView: React.FC<{
  spec: MultimodalLessonSpec;
  bundle: BtpV31Bundle | null;
  faultInfo?: FaultInfo | null;
  fallbackNotice?: string;
}> = ({ spec, bundle, faultInfo, fallbackNotice }) => {
  const sol = bundle?.verifiedSolution;
  const isVerified = sol?.status === 'verified';
  const [answerOpen, setAnswerOpen] = useState(false);
  const visibleSteps = (sol?.steps ?? []).filter((step) =>
    !/独立双路结果|条件核验|未核验|内部占位/.test(`${step.explanation} ${step.expression}`)
    && String(step.expression).trim().length > 0
  );

  return (
    <div
      data-testid="v31-fault-fallback-view"
      data-fault-code={faultInfo?.code ?? 'FALLBACK'}
      style={{
        background: '#ffffff',
        borderRadius: 14,
        border: '1.5px solid #cbd5e1',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          background: '#f8fafc',
          border: '1px solid #e2e8f0',
          borderRadius: 9,
          padding: '6px 10px',
          fontSize: 12,
          fontWeight: 800,
          color: '#334155',
        }}
      >
        <span>📖 {fallbackNotice || '已为你无缝展开分步验证图文板书'}</span>
      </div>

      {/* Stage-0 审题导读卡（圈出已知条件与核心问题） */}
      {sol?.stage0Warmup ? (
        <div
          data-testid="v31-stage0-warmup-card"
          style={{
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: 10,
            padding: '9px 11px',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 900, color: '#1e3a8a' }}>
            🔍 审题导读：{sol.stage0Warmup.coreQuestion}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {sol.stage0Warmup.knownConditions.map((cond, idx) => (
              <span
                key={idx}
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  background: '#ffffff',
                  color: '#1d4ed8',
                  border: '1px solid #93c5fd',
                  borderRadius: 999,
                  padding: '2px 8px',
                }}
              >
                {cond}
              </span>
            ))}
          </div>
          {sol.stage0Warmup.unitReminder && (
            <div style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>
              单位提醒：{sol.stage0Warmup.unitReminder}
            </div>
          )}
        </div>
      ) : (
        <div style={{ fontSize: 12.5, fontWeight: 700, color: '#1e293b' }}>{spec.stem}</div>
      )}

      {isVerified && sol && !answerOpen && (
        <button type="button" data-testid="v31-reveal-answer" onClick={() => setAnswerOpen(true)}
          style={{ alignSelf: 'flex-start', border: '1px solid #6ee7b7', background: '#ecfdf5', color: '#065f46', borderRadius: 9, padding: '7px 11px', fontSize: 12, fontWeight: 800 }}>
          👀 查看答案与分步验算
        </button>
      )}

      {/* 已独立验证分步推导步骤；若未闭合则诚实提示，绝不猜测答案 */}
      {isVerified && sol && answerOpen ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {visibleSteps.map((st, idx) => (
            <div
              key={idx}
              data-testid={`v31-verified-step-${idx}`}
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: 9,
                padding: '8px 10px',
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                第 {idx + 1} 步：{st.explanation}
              </div>
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 900,
                  color: '#0f172a',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                }}
              >
                {String(st.expression).includes('=') ? st.expression : `${st.expression} = ${String(st.result)}`}
              </div>
            </div>
          ))}
          <div
            data-testid="v31-verified-final-answer"
            style={{
              background: '#ecfdf5',
              border: '1px solid #6ee7b7',
              borderRadius: 9,
              padding: '8px 11px',
              fontSize: 13,
              fontWeight: 900,
              color: '#065f46',
            }}
          >
            ✅ 验算结论：{sol.finalAnswer.displayText}
            {sol.finalAnswer.unit && !sol.finalAnswer.displayText.includes(sol.finalAnswer.unit)
              ? ` ${sol.finalAnswer.unit}`
              : ''}
          </div>
        </div>
      ) : isVerified && sol ? null : (
        <div
          data-testid="v31-uncertain-honest-notice"
          style={{
            background: '#fffbeb',
            border: '1px solid #fcd34d',
            borderRadius: 9,
            padding: '9px 11px',
            fontSize: 12,
            fontWeight: 700,
            color: '#92400e',
          }}
        >
          原题条件尚需进一步确认，为确保数学绝对准确，请补充清晰原图或请教老师。
        </div>
      )}
    </div>
  );
};

// ============================================================================
// V3.1 舞台组件（懒加载 SandboxHost + DeclarativeSceneRenderer + Stage-0 + 熔断兜底）
// ============================================================================

export function v31GateOptionPresentation(choice: number | null, index: number, correctIndex: number) {
  const selected = choice === index;
  const correct = index === correctIndex;
  return {
    prefix: selected ? (correct ? '✓ ' : '✗ ') : '',
    background: selected ? (correct ? '#ecfdf5' : '#fef2f2') : '#ffffff',
    border: selected ? (correct ? '2px solid #10b981' : '2px solid #ef4444') : '1px solid #fcd34d',
    color: selected ? (correct ? '#065f46' : '#991b1b') : '#1e293b',
  };
}

export const V31HeroPlayButton: React.FC<{ onPlay: () => void }> = ({ onPlay }) =>
  <button type="button" data-testid="v31-hero-play-btn" onClick={onPlay}
    style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
      zIndex: 15, minHeight: 48, padding: '12px 22px', borderRadius: 999,
      border: '2px solid rgba(255,255,255,0.85)',
      background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
      color: '#ffffff', fontSize: 14, fontWeight: 800, whiteSpace: 'nowrap',
      boxShadow: '0 10px 28px rgba(37, 99, 235, 0.38)', cursor: 'pointer' }}>
    ▶ 点击开始声画同步讲题
  </button>;

const AvCompiledStageV31: React.FC<{
  spec: MultimodalLessonSpec;
  bundle: BtpV31Bundle;
  cacheKey?: string;
  audioUrl?: string;
  voiceEnabled: boolean;
  autoPlay?: boolean;
  onOpenFollowUpQuiz?: () => void;
  isLoadingFollowUpQuiz?: boolean;
}> = ({ spec, bundle, cacheKey, audioUrl: audioUrlProp, voiceEnabled, autoPlay = true, onOpenFollowUpQuiz, isLoadingFollowUpQuiz = false }) => {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<V31StageSessionHandle | null>(null);
  const rafRef = useRef<number | null>(null);
  const playAnchorRef = useRef<{ wallMs: number; mediaMs: number } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clockRef = useRef<'media' | 'raf' | 'pending'>('raf');
  const timeRef = useRef(0);
  const playingRef = useRef(false);
  const completedRef = useRef<Set<string>>(new Set());
  const mediaProbeRef = useRef<{ mediaMs: number; wallMs: number } | null>(null);
  const pendingAudioSinceRef = useRef(0);
  const startPlaybackRef = useRef<() => void>(() => {});
  const renderFrameRef = useRef<(timeMs: number, status: HostFrameState['status']) => void>(() => {});
  const gateTimerRef = useRef<number | null>(null);
  const gateCardRef = useRef<HTMLDivElement | null>(null);
  const playGenerationRef = useRef(0);
  const autoPlayedBundleRef = useRef<BtpV31Bundle | null>(null);

  const [hostState, setHostState] = useState<HostState>('BOOTING');
  const [faultInfo, setFaultInfo] = useState<FaultInfo | null>(null);
  const [stageHeight, setStageHeight] = useState<number>(480);
  const [timeMs, setTimeMs] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [rate, setRate] = useState<number>(1.0);
  const [completedGates, setCompletedGates] = useState<Set<string>>(() => new Set());
  const [soundOn, setSoundOn] = useState(voiceEnabled);
  const [soundStatus, setSoundStatus] = useState<'ready' | 'loading' | 'fallback'>('ready');
  const [audioNeedsGesture, setAudioNeedsGesture] = useState(false);
  const [activeGate, setActiveGate] = useState<{ id: string; index: number } | null>(null);
  const [gateChoice, setGateChoice] = useState<number | null>(null);
  const [stage0Open, setStage0Open] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackCategory, setFeedbackCategory] = useState('');
  const [feedbackNote, setFeedbackNote] = useState('');
  const [feedbackStatus, setFeedbackStatus] = useState<'idle' | 'sending' | 'sent' | 'local'>('idle');

  const durationMs = Math.max(1, bundle.compiledTimeline.durationMs);
  const audioUrl = audioUrlProp ?? (bundle.alignedAudio as typeof bundle.alignedAudio & { audioUrl?: string }).audioUrl;
  const outputLatencyMs = Math.max(0, Math.min(250,
    Number((bundle.alignedAudio as typeof bundle.alignedAudio & { outputLatencyMs?: number }).outputLatencyMs) || 0
  ));
  const gateTimes = bundle.compiledTimeline.pausePointsMs;
  const gateIds = bundle.sceneArtifact.interactionGates;
  const gateDefinitions = (bundle.sceneArtifact.sceneTree?.interactionGates ?? []) as Array<{
    gateId?: string; prompt?: string; options?: string[]; correctOptionIndex?: number; gentleHint?: string;
  }>;
  const gateIdAt = (index: number) => gateIds[index] ?? `pause-${index}`;
  const firstCueEnd = bundle.alignedAudio.cues[0]?.endMs;
  const firstGateMs = gateTimes[0] ?? durationMs;
  const rawPreviewMs = typeof firstCueEnd === 'number' && firstCueEnd > 0
    ? Math.min(firstCueEnd, 2600)
    : Math.min(2200, Math.max(800, Math.round(durationMs * 0.12)));
  const previewMs = firstGateMs > 600
    ? Math.max(0, Math.min(rawPreviewMs, firstGateMs - 500)) : 0;
  const quizReadyHighlight = timeMs >= durationMs * 0.6 || completedGates.size > 0;
  const activeGateData = activeGate
    ? gateDefinitions.find((gate) => gate.gateId === activeGate.id) ?? gateDefinitions[activeGate.index] ?? null
    : null;

  const renderFrame = (nextMs: number, status: HostFrameState['status'], gateId?: string) => {
    const ev = evaluateV31TimelineAt(bundle.compiledTimeline, nextMs, completedRef.current, gateIds);
    timeRef.current = ev.timeMs;
    setTimeMs(ev.timeMs);
    const declaredGate = gateId && gateIds.includes(gateId);
    sessionRef.current?.renderAt(ev.timeMs, {
      status: status === 'gate' && !declaredGate ? 'paused' : status,
      gateId: declaredGate ? gateId : undefined,
      rate,
      state: ev.state,
    });
  };
  const renderGateFrozenFrame = (gateMs: number, gateId: string) => {
    timeRef.current = gateMs;
    setTimeMs(gateMs);
    const safeVisualMs = Math.max(0, gateMs - 900);
    const visualEval = evaluateV31TimelineAt(bundle.compiledTimeline, safeVisualMs, completedRef.current, gateIds);
    const declaredGate = gateIds.includes(gateId);
    sessionRef.current?.renderAt(safeVisualMs, {
      status: 'gate', gateId: declaredGate ? gateId : undefined, rate, state: visualEval.state,
    });
  };
  renderFrameRef.current = renderFrame;

  const pausePlaybackSync = () => {
    playGenerationRef.current += 1;
    playingRef.current = false;
    setIsPlaying(false);
    audioRef.current?.pause();
    playAnchorRef.current = null;
    if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const startPlayback = () => {
    const currentHost = sessionRef.current?.getState();
    if (currentHost !== 'READY' && currentHost !== 'RENDERING' && currentHost !== 'PAUSED_AT_GATE') return;
    if (timeRef.current >= durationMs) {
      completedRef.current = new Set();
      setCompletedGates(new Set());
      renderFrame(0, 'paused');
    }
    const exactGateIndex = gateTimes.findIndex((gateMs, index) =>
      Math.abs(gateMs - timeRef.current) <= 1 && !completedRef.current.has(gateIdAt(index))
    );
    if (exactGateIndex >= 0) {
      const id = gateIdAt(exactGateIndex);
      renderGateFrozenFrame(gateTimes[exactGateIndex], id);
      setActiveGate({ id, index: exactGateIndex });
      return;
    }
    setActiveGate(null);
    setGateChoice(null);
    playingRef.current = true;
    const playGeneration = ++playGenerationRef.current;
    clockRef.current = soundOn && audioRef.current && audioUrl ? 'pending' : 'raf';
    setSoundStatus(clockRef.current === 'pending' ? 'loading' : 'fallback');
    playAnchorRef.current = { wallMs: performance.now(), mediaMs: timeRef.current };
    setIsPlaying(true);
    const audio = audioRef.current;
    if (soundOn && audio && audioUrl) {
      pendingAudioSinceRef.current = performance.now();
      audio.playbackRate = rate;
      audio.preservesPitch = true;
      audio.currentTime = timeRef.current / 1000;
      void audio.play().then(() => {
        if (playGeneration !== playGenerationRef.current) return;
        if (!playingRef.current || audioRef.current !== audio) {
          audio.pause();
          return;
        }
        clockRef.current = 'media';
        const syncedMs = Number.isFinite(audio.currentTime) ? audio.currentTime * 1000 : timeRef.current;
        mediaProbeRef.current = { mediaMs: syncedMs, wallMs: performance.now() };
        setSoundStatus('ready');
        setAudioNeedsGesture(false);
      }).catch((err) => {
        if (playGeneration !== playGenerationRef.current) return;
        clockRef.current = 'raf';
        playAnchorRef.current = { wallMs: performance.now(), mediaMs: timeRef.current };
        setSoundStatus('fallback');
        if (err?.name === 'NotAllowedError' || /not allowed|user didn't interact/i.test(String(err?.message ?? ''))) {
          setAudioNeedsGesture(true);
        }
      });
    }
  };
  startPlaybackRef.current = startPlayback;

  useEffect(() => {
    let cancelled = false;
    setHostState('BOOTING');
    setFaultInfo(null);
    pausePlaybackSync();
    timeRef.current = 0;
    setTimeMs(0);
    completedRef.current = new Set();
    setCompletedGates(new Set());
    setActiveGate(null);

    void createV31StageSession(
      bundle,
      stageHostRef.current,
      {
        pauseAudio: () => {
          pausePlaybackSync();
        },
        onStateChange: (next) => {
          if (!cancelled) setHostState(next);
        },
        onHeightChange: (h) => {
          if (!cancelled) setStageHeight(h);
        },
        onFault: (info) => {
          if (!cancelled) {
            pausePlaybackSync();
            setFaultInfo(info);
          }
        },
        onGateComplete: (gateId) => {
          if (!cancelled) {
            const next = new Set(completedRef.current);
            next.add(gateId);
            completedRef.current = next;
            setCompletedGates(next);
            setActiveGate(null);
            const gateIndex = gateIds.indexOf(gateId);
            if (gateIndex >= 0 && gateTimes[gateIndex] >= durationMs) {
              renderFrameRef.current(durationMs, 'ended');
            } else {
              startPlaybackRef.current();
            }
          }
        },
        onUserInteract: () => {
          if (!cancelled) pausePlaybackSync();
        },
      },
      {
        viewportWidth: Math.max(280, Math.min(
          stageHostRef.current?.clientWidth || (typeof window !== 'undefined' && window.innerWidth > 0 ? Math.max(280, window.innerWidth - 34) : 390),
          typeof window !== 'undefined' && window.innerWidth > 0 ? Math.max(280, window.innerWidth - 34) : 390,
        )),
        viewportHeight: 480,
        isCancelled: () => cancelled,
      }
    ).then((session) => {
      if (cancelled) {
        session.dispose();
        return;
      }
      sessionRef.current = session;
      setHostState(session.getState());
      setFaultInfo(session.getFaultInfo());

      const previewEval = evaluateV31TimelineAt(
        bundle.compiledTimeline,
        previewMs,
        completedRef.current,
        gateIds
      );
      session.renderAt(previewMs, {
        status: 'paused',
        gateId: undefined,
        rate: 1,
        state: previewEval.state,
      });
    });

    const onVis = () => {
      if (!cancelled && typeof document !== 'undefined') {
        sessionRef.current?.notifyVisibilityChange(document.visibilityState === 'visible');
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }

    return () => {
      cancelled = true;
      pausePlaybackSync();
      if (gateTimerRef.current !== null) window.clearTimeout(gateTimerRef.current);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
      sessionRef.current?.dispose();
      sessionRef.current = null;
    };
  }, [bundle]);

  useEffect(() => {
    const audio = soundOn && audioUrl ? bindV31LessonAudio(audioUrl) : null;
    audioRef.current = audio;
    if (audio) {
      audio.preload = 'auto';
      audio.playbackRate = rate;
      audio.preservesPitch = true;
      audio.onended = () => {
        if (playingRef.current && clockRef.current === 'media') {
          clockRef.current = 'raf';
          playAnchorRef.current = { wallMs: performance.now(), mediaMs: timeRef.current };
          setSoundStatus('fallback');
        }
      };
      audio.onerror = () => {
        if (playingRef.current) {
          clockRef.current = 'raf';
          playAnchorRef.current = { wallMs: performance.now(), mediaMs: timeRef.current };
          setSoundStatus('fallback');
        }
      };
      if (playingRef.current) {
        const playGeneration = ++playGenerationRef.current;
        clockRef.current = 'pending';
        setSoundStatus('loading');
        pendingAudioSinceRef.current = performance.now();
        audio.currentTime = timeRef.current / 1000;
        void audio.play().then(() => {
          if (playGeneration !== playGenerationRef.current) return;
          if (audioRef.current === audio && playingRef.current) {
            clockRef.current = 'media';
            const syncedMs = Number.isFinite(audio.currentTime) ? audio.currentTime * 1000 : timeRef.current;
            mediaProbeRef.current = { mediaMs: syncedMs, wallMs: performance.now() };
            setSoundStatus('ready');
            setAudioNeedsGesture(false);
          } else {
            audio.pause();
          }
        }).catch((err) => {
          if (playGeneration === playGenerationRef.current) {
            clockRef.current = 'raf';
            playAnchorRef.current = { wallMs: performance.now(), mediaMs: timeRef.current };
            setSoundStatus('fallback');
            if (err?.name === 'NotAllowedError' || /not allowed|user didn't interact/i.test(String(err?.message ?? ''))) {
              setAudioNeedsGesture(true);
            }
          }
        });
      }
    }
    return () => {
      audio?.pause();
      if (audio) {
        audio.onended = null;
        audio.onerror = null;
      }
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [audioUrl, bundle, soundOn]);

  useEffect(() => {
    if (!audioNeedsGesture || !isPlaying) return;
    const retryOnGesture = () => {
      const audio = audioRef.current;
      if (!audio || !playingRef.current) return;
      window.removeEventListener('pointerdown', retryOnGesture, true);
      const playGeneration = ++playGenerationRef.current;
      clockRef.current = 'pending';
      pendingAudioSinceRef.current = performance.now();
      setSoundStatus('loading');
      audio.currentTime = timeRef.current / 1000;
      void audio.play().then(() => {
        if (playGeneration !== playGenerationRef.current || !playingRef.current || audioRef.current !== audio) {
          audio.pause();
          return;
        }
        clockRef.current = 'media';
        const syncedMs = Number.isFinite(audio.currentTime) ? audio.currentTime * 1000 : timeRef.current;
        mediaProbeRef.current = { mediaMs: syncedMs, wallMs: performance.now() };
        setSoundStatus('ready');
        setAudioNeedsGesture(false);
      }).catch(() => {
        if (playGeneration !== playGenerationRef.current) return;
        clockRef.current = 'raf';
        playAnchorRef.current = { wallMs: performance.now(), mediaMs: timeRef.current };
        setSoundStatus('fallback');
      });
    };
    window.addEventListener('pointerdown', retryOnGesture, { once: true, capture: true });
    return () => window.removeEventListener('pointerdown', retryOnGesture, true);
  }, [audioNeedsGesture, isPlaying]);

  useEffect(() => {
    if (autoPlay !== false && (hostState === 'READY' || hostState === 'RENDERING') &&
        autoPlayedBundleRef.current !== bundle && !activeGate && !isFaulted) {
      autoPlayedBundleRef.current = bundle;
      startPlaybackRef.current();
    }
  }, [autoPlay, hostState, bundle, activeGate, faultInfo]);

  useEffect(() => {
    if (!isPlaying || hostState === 'FAULTED' || hostState === 'DISPOSED') return;
    if (!playAnchorRef.current) playAnchorRef.current = { wallMs: performance.now(), mediaMs: timeRef.current };

    const tick = (now: number) => {
      if (!playingRef.current) return;
      let nextMs: number;
      const audio = audioRef.current;
      if (clockRef.current === 'pending') {
        if (now - pendingAudioSinceRef.current > 8000) {
          clockRef.current = 'raf';
          playAnchorRef.current = { wallMs: now, mediaMs: timeRef.current };
          setSoundStatus('fallback');
        }
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      if (clockRef.current === 'media' && audio && !audio.paused) {
        const mediaMs = audio.currentTime * 1000;
        const probe = mediaProbeRef.current;
        if (!probe || mediaMs > probe.mediaMs + 2) {
          mediaProbeRef.current = { mediaMs, wallMs: now };
        } else if (audio.readyState < 3 && (!probe || now - probe.wallMs <= 6000)) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        } else if (now - probe.wallMs > 6000) {
          audio.pause();
          clockRef.current = 'raf';
          playAnchorRef.current = { wallMs: now, mediaMs: timeRef.current };
          setSoundStatus('fallback');
        }
        nextMs = Math.max(timeRef.current, mediaMs - outputLatencyMs * rate);
      } else {
        if (clockRef.current === 'media') {
          clockRef.current = 'raf';
          playAnchorRef.current = { wallMs: now, mediaMs: timeRef.current };
          setSoundStatus('fallback');
        }
        const anchor = playAnchorRef.current ?? { wallMs: now, mediaMs: timeRef.current };
        nextMs = anchor.mediaMs + (now - anchor.wallMs) * rate;
      }
      nextMs = Math.min(durationMs, nextMs);
      const crossedGateIndex = gateTimes.findIndex((gateMs, index) =>
        gateMs > timeRef.current && gateMs <= nextMs && !completedRef.current.has(gateIdAt(index))
      );
      if (crossedGateIndex >= 0) {
        const gateMs = gateTimes[crossedGateIndex];
        const gateId = gateIdAt(crossedGateIndex);
        pausePlaybackSync();
        renderGateFrozenFrame(gateMs, gateId);
        setActiveGate({ id: gateId, index: crossedGateIndex });
        setGateChoice(null);
        return;
      }

      if (nextMs >= durationMs) {
        pausePlaybackSync();
        renderFrame(durationMs, 'ended');
        return;
      }

      renderFrame(nextMs, 'playing');
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying, rate, hostState, bundle, durationMs, outputLatencyMs]);

  const evalFrame = useMemo(
    () =>
      evaluateV31TimelineAt(
        bundle.compiledTimeline,
        timeMs,
        completedGates,
        bundle.sceneArtifact.interactionGates
      ),
    [bundle, timeMs, completedGates]
  );

  const handleSeek = (nextMs: number) => {
    if (gateTimerRef.current !== null) window.clearTimeout(gateTimerRef.current);
    const requested = Math.max(0, Math.min(durationMs, nextMs));
    const firstPendingGate = gateTimes.find((gateMs, index) =>
      gateMs <= requested && !completedRef.current.has(gateIdAt(index))
    );
    const clamped = firstPendingGate ?? requested;
    const nextCompleted = new Set(gateTimes
      .map((gateMs, index) => gateMs < clamped && completedRef.current.has(gateIdAt(index)) ? gateIdAt(index) : null)
      .filter((id): id is string => id !== null));
    completedRef.current = nextCompleted;
    setCompletedGates(nextCompleted);
    const exactGateIndex = gateTimes.findIndex((gateMs) => Math.abs(gateMs - clamped) <= 1);
    if (exactGateIndex >= 0) {
      pausePlaybackSync();
      const id = gateIdAt(exactGateIndex);
      setActiveGate({ id, index: exactGateIndex });
      renderGateFrozenFrame(gateTimes[exactGateIndex], id);
      return;
    }
    setActiveGate(null);
    if (isPlaying) {
      playAnchorRef.current = { wallMs: performance.now(), mediaMs: clamped };
    }
    if (audioRef.current) audioRef.current.currentTime = clamped / 1000;
    renderFrame(clamped, isPlaying ? 'playing' : 'paused');
  };

  const isFaulted = hostState === 'FAULTED' || faultInfo !== null;
  useEffect(() => {
    if (activeGate && gateCardRef.current?.scrollIntoView) {
      gateCardRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeGate]);
  const segmentCount = Math.max(1, bundle.avScript.segments.length);
  const segmentAt = (index: number): number | null => {
    if (index === 0) return 0;
    if (index >= segmentCount) return durationMs;
    if (bundle.compiledTimeline.subtitles.length === segmentCount) {
      const sub = bundle.compiledTimeline.subtitles[index];
      if (sub && typeof sub.startMs === 'number') return sub.startMs;
    }
    const cueIds = new Set(bundle.avScript.segments[index]?.spans.map((span) => span.cueId));
    const cueTimes = bundle.alignedAudio.cues
      .filter((cue) => cueIds.has(cue.cueId))
      .map((cue) => cue.startMs);
    if (cueTimes.length) return Math.min(...cueTimes);
    const stepTrack = bundle.compiledTimeline.tracks.find((track) => track.channel === 'stepIndex');
    const stepKeyframe = stepTrack?.keyframes.find((frame) => Number(frame.value) === index);
    return stepKeyframe ? stepKeyframe.timeMs : null;
  };
  const finishGate = () => {
    if (!activeGate) return;
    if (gateTimerRef.current !== null) window.clearTimeout(gateTimerRef.current);
    const next = new Set(completedRef.current);
    next.add(activeGate.id);
    completedRef.current = next;
    setCompletedGates(next);
    setActiveGate(null);
    if (gateTimes[activeGate.index] >= durationMs) {
      renderFrame(durationMs, 'ended');
      return;
    }
    renderFrame(gateTimes[activeGate.index] + 1, 'paused');
    startPlayback();
  };
  const submitFeedback = async () => {
    if (!feedbackCategory || feedbackStatus === 'sending') return;
    setFeedbackStatus('sending');
    const payload = buildV31FeedbackPayload(cacheKey ?? '', feedbackCategory, feedbackNote);
    try {
      const response = await fetch('/api/v1/v31/lesson/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setFeedbackStatus('sent');
    } catch {
      try {
        const key = 'bivvia-v31-feedback-pending';
        const previous = JSON.parse(localStorage.getItem(key) || '[]') as unknown[];
        localStorage.setItem(key, JSON.stringify([...previous, payload]));
      } catch {
        // Storage may be unavailable in private browsing.
      }
      setFeedbackStatus('local');
    }
  };

  return (
    <div
      data-testid="universal-multimodal-stage"
      data-render-mode={spec.render_mode}
      data-av-compiler="v31"
      data-host-state={hostState}
      data-playing={isPlaying ? 'true' : 'false'}
      style={{
        padding: '8px 9px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 7,
        background: '#f8fafc',
        width: '100%',
        maxWidth: '100%',
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
    >
      {/* Stage-0 前置审题导读条（零剧透最终答案） */}
      <div
        data-testid="v31-stage0-header"
        style={{
          background: '#ffffff',
          border: '1px solid #dbeafe',
          borderRadius: 12,
          padding: '7px 9px',
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <button type="button" data-testid="v31-stage0-toggle" aria-expanded={stage0Open}
            onClick={() => setStage0Open((open) => !open)}
            style={{ border: 0, padding: 0, background: 'transparent', color: '#1e3a8a', fontSize: 12, fontWeight: 800, textAlign: 'left', cursor: 'pointer' }}>
            🔍 审题导读 {stage0Open ? '收起 ▴' : '展开 ▾'}
          </button>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: '#334155', overflowWrap: 'anywhere' }}>
            {bundle.verifiedSolution.stage0Warmup.coreQuestion || spec.title}
          </div>
          {stage0Open && <div style={{ marginTop: 5, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {bundle.verifiedSolution.stage0Warmup.knownConditions.map((condition, index) =>
              <span key={index} style={{ fontSize: 10.5, color: '#1d4ed8', background: '#eff6ff', borderRadius: 999, padding: '2px 6px' }}>{condition}</span>
            )}
            {bundle.verifiedSolution.stage0Warmup.unitReminder &&
              <span style={{ fontSize: 10.5, color: '#92400e', background: '#fffbeb', borderRadius: 999, padding: '2px 6px' }}>
                单位：{bundle.verifiedSolution.stage0Warmup.unitReminder}
              </span>}
          </div>}
        </div>
        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
          <button type="button" data-testid="v31-sound-toggle" onClick={() => {
            if (soundOn) {
              audioRef.current?.pause();
              clockRef.current = 'raf';
              playAnchorRef.current = { wallMs: performance.now(), mediaMs: timeRef.current };
              setSoundOn(false);
            } else {
              setSoundOn(true);
              setSoundStatus('ready');
            }
          }} style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 8, padding: '4px 6px', fontSize: 11 }}>
            {soundOn ? '🔊' : '🔇'}
          </button>
          <button type="button" data-testid="v31-feedback-toggle" onClick={() => setFeedbackOpen((open) => !open)}
            style={{ border: '1px solid #fca5a5', background: '#fff7f7', color: '#991b1b', borderRadius: 8, padding: '4px 6px', fontSize: 11, fontWeight: 700 }}>
            ⚠️ 报错
          </button>
        </div>
      </div>

      {feedbackOpen && <div data-testid="v31-feedback-panel" style={{ background: '#fff', border: '1px solid #fecaca', borderRadius: 10, padding: 8, display: 'grid', gap: 6 }}>
        {feedbackStatus === 'sent' ? <strong style={{ color: '#047857', fontSize: 12 }}>已收到反馈：该课已秒级隔离并排入重修队列</strong> : feedbackStatus === 'local' ? <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <strong style={{ color: '#92400e', fontSize: 12 }}>服务暂不可用，反馈已暂存本地，请联网后重新提交。</strong>
          <button type="button" onClick={() => void submitFeedback()} style={{ border: 0, background: '#fef3c7', borderRadius: 6, padding: '4px 7px', fontSize: 11 }}>重试</button>
        </div> : <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {V31_FEEDBACK_CATEGORIES.map(([label, value]) =>
              <button key={value} type="button" onClick={() => setFeedbackCategory(value)} aria-pressed={feedbackCategory === value}
                style={{ border: feedbackCategory === value ? '1px solid #dc2626' : '1px solid #cbd5e1', borderRadius: 999, background: feedbackCategory === value ? '#fee2e2' : '#fff', padding: '4px 8px', fontSize: 11 }}>{label}</button>)}
          </div>
          <textarea aria-label="可选备注" value={feedbackNote} onChange={(e) => setFeedbackNote(e.target.value)} placeholder="可选：哪里没看懂？" maxLength={500}
            style={{ width: '100%', boxSizing: 'border-box', minHeight: 42, resize: 'vertical', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 11 }} />
          <button type="button" disabled={!feedbackCategory || feedbackStatus === 'sending'} onClick={() => void submitFeedback()}
            style={{ justifySelf: 'end', border: 0, background: '#dc2626', color: '#fff', borderRadius: 7, padding: '5px 12px', fontSize: 11 }}>
            {feedbackStatus === 'sending' ? '提交中…' : '提交反馈'}
          </button>
        </>}
      </div>}

      {/* 异常熔断时立即隐藏失控画布/iframe，切换为已验证分步图文兜底视图 */}
      {isFaulted ? (
        <VerifiedStepFallbackView spec={spec} bundle={bundle} faultInfo={faultInfo} />
      ) : (
        <>
          <div
            data-testid="av-timeline-scrubber"
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 2px' }}
          >
            <button type="button" aria-label={isPlaying ? '暂停讲解' : '播放讲解'}
              onClick={() => isPlaying ? pausePlaybackSync() : startPlayback()}
              style={{ minHeight: 34, padding: '4px 10px', borderRadius: 999, border: 'none',
                background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
                color: '#fff', fontWeight: 800, cursor: 'pointer' }}>{isPlaying ? '⏸' : '▶'}</button>
            <span style={{ fontSize: 10.5, fontWeight: 800, color: '#475569', minWidth: 36 }}>
              {formatMs(timeMs)}
            </span>
            <input
              type="range"
              data-testid="av-seek-slider"
              min={0}
              max={Math.max(1, Math.round(durationMs))}
              value={Math.round(timeMs)}
              onChange={(e) => handleSeek(Number(e.target.value))}
              style={{ flex: 1, minWidth: 0, accentColor: '#2563eb', cursor: 'pointer', margin: 0, touchAction: 'none' }}
            />
            <span style={{ fontSize: 10.5, fontWeight: 800, color: '#64748b', minWidth: 36, textAlign: 'right' }}>
              {formatMs(durationMs)}
            </span>
          </div>

          <div data-testid="v31-step-chapters" style={{ display: 'flex', gap: 5, overflowX: 'auto', maxWidth: '100%', paddingBottom: 2 }}>
            {bundle.avScript.segments.map((segment, index) => {
              const start = segmentAt(index);
              const end = segmentAt(index + 1) ?? durationMs;
              const active = start !== null && timeMs >= start && timeMs < end;
              const title = ['① 审题', '② 破题', '③ 推演', '④ 验算'][index] ?? `第${index + 1}步`;
              return <button type="button" key={segment.segmentId} data-testid={`v31-step-${index}`} disabled={start === null} onClick={() => { if (start !== null) handleSeek(start); }}
                style={{ flexShrink: 0, border: active ? '1px solid #2563eb' : '1px solid #cbd5e1', background: active ? '#dbeafe' : '#fff', color: '#1e3a8a', borderRadius: 999, padding: '4px 9px', fontSize: 11, fontWeight: 700 }}>
                {title}
              </button>;
            })}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
            {PLAYBACK_RATES.map((r) => <button key={r} type="button" data-testid={`av-rate-btn-${r}`} aria-pressed={rate === r}
              onClick={() => {
                setRate(r);
                if (audioRef.current) {
                  audioRef.current.playbackRate = r;
                  audioRef.current.preservesPitch = true;
                }
                if (playingRef.current && clockRef.current === 'raf') playAnchorRef.current = { wallMs: performance.now(), mediaMs: timeRef.current };
              }} style={{ border: rate === r ? '1px solid #2563eb' : '1px solid #cbd5e1', background: rate === r ? '#dbeafe' : '#fff', color: '#1e3a8a', borderRadius: 999, padding: '3px 8px', fontSize: 10.5, fontWeight: 800 }}>
              {r}×
            </button>)}
            <span style={{ marginLeft: 'auto', fontSize: 10, color: '#64748b' }}>{soundStatus === 'loading' ? '🔊 语音加载中…' : soundOn && audioUrl && soundStatus === 'ready' ? '音频同步' : '无声继续播放'}</span>
          </div>

          {(() => {
            const cleanedEvalSubtitle = evalFrame.subtitleText ? cleanV31SubtitleText(evalFrame.subtitleText) : '';
            const rawCaption = cleanedEvalSubtitle || bundle.verifiedSolution.stage0Warmup.coreQuestion;
            const waitingGate = Boolean(
              activeGate && activeGateData && gateChoice !== activeGateData.correctOptionIndex
            );
            let displayCaption = rawCaption;
            if (waitingGate && cleanedEvalSubtitle) {
              const correctIdx = activeGateData?.correctOptionIndex;
              const correctOption =
                typeof correctIdx === 'number' && Array.isArray(activeGateData?.options)
                  ? String(activeGateData.options[correctIdx] ?? '').replace(/\s+/g, '')
                  : '';
              const finalAns = String(bundle.verifiedSolution.finalAnswer.value ?? '').trim();
              const normalizedSubtitle = cleanedEvalSubtitle.replace(/\s+/g, '');
              const leaksOption = correctOption.length >= 1 && normalizedSubtitle.includes(correctOption);
              const leaksFinal =
                finalAns.length >= 1 &&
                (cleanedEvalSubtitle.includes(finalAns) ||
                  normalizedSubtitle.includes(finalAns.replace(/\s+/g, '')));
              if (leaksOption || leaksFinal) {
                displayCaption = '👆 先动脑筋想一想下方的互动问题，选对后继续看老师揭晓！';
              }
            }
            return (
              <div
                data-testid="av-active-caption"
                style={{
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 11,
                  padding: '8px 12px',
                  minHeight: 38,
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: '#0f172a',
                }}
              >
                {displayCaption}
              </div>
            );
          })()}

          <div
            data-testid="v31-sandbox-stage"
            data-tier={bundle.sceneArtifact.tier}
            data-ready={hostState === 'READY' || hostState === 'RENDERING' || hostState === 'PAUSED_AT_GATE' ? 'true' : 'false'}
            style={{
              position: 'relative',
              background: '#FAF7F0',
              borderRadius: 14,
              border: '1px solid #e2e8f0',
              overflow: 'hidden',
              minHeight: `${stageHeight}px`,
              maxWidth: '100%',
            }}
          >
            {audioNeedsGesture && <div data-testid="v31-unmute-gesture-banner" style={{ position: 'absolute', top: 6, left: 8, right: 8, zIndex: 21, padding: '7px 10px', borderRadius: 8, background: '#eff6ff', color: '#1d4ed8', fontSize: 12, fontWeight: 700 }}>🔊 点一下屏幕开启真人老师语音讲解</div>}
            {/* Tier-1 与 Tier-2 均统一采用空容器 ref 命令式挂载子节点，彻底杜绝 React 对账 removeChild 冲突 */}
            <div
              ref={stageHostRef}
              data-testid={
                bundle.sceneArtifact.tier === 'tier1_ir'
                  ? 'v31-declarative-canvas-host'
                  : 'v31-tier2-sandbox-host'
              }
              style={{
                width: '100%',
                overflowX: 'auto',
                minHeight: `${stageHeight}px`,
                display: bundle.sceneArtifact.tier === 'tier1_ir' ? 'flex' : 'block',
                justifyContent: 'center',
              }}
            />
            {!isPlaying && timeMs === 0 && !activeGate && (hostState === 'READY' || hostState === 'RENDERING') &&
              <V31HeroPlayButton onPlay={startPlayback} />}
          {activeGate && activeGateData && <div ref={gateCardRef} data-testid="v31-gate-card" role="dialog" aria-label="课堂互动" style={{ position: 'absolute', left: 8, right: 8, bottom: 8, zIndex: 20, background: 'rgba(255, 251, 235, 0.98)', border: '1.5px solid #f59e0b', borderRadius: 12, padding: 12, boxShadow: '0 10px 28px rgba(15, 23, 42, 0.2)', display: 'grid', gap: 8 }}>
            <strong style={{ color: '#92400e', fontSize: 13 }}>先想一想：{activeGateData.prompt}</strong>
            {(activeGateData.options ?? []).map((option, index) => { const presentation = v31GateOptionPresentation(gateChoice, index, activeGateData.correctOptionIndex ?? -1); return <button type="button" key={index} onClick={() => {
              setGateChoice(index);
              if (index === activeGateData.correctOptionIndex) gateTimerRef.current = window.setTimeout(finishGate, 550);
            }} style={{ textAlign: 'left', minHeight: 44, padding: '10px 12px', fontSize: 13,
              fontWeight: 700, borderRadius: 9, cursor: 'pointer',
              background: presentation.background, border: presentation.border, color: presentation.color }}>
              {presentation.prefix}{option}</button>; })}
            {gateChoice !== null && <span style={{ color: gateChoice === activeGateData.correctOptionIndex ? '#047857' : '#b45309', fontSize: 11.5 }}>
              {gateChoice === activeGateData.correctOptionIndex ? '🎉 想对啦！继续听老师往下讲' : (activeGateData.gentleHint || '再想一想。')}
            </span>}
            {gateChoice === activeGateData.correctOptionIndex && <button type="button" onClick={finishGate} style={{ justifySelf: 'end', border: 0, background: '#fef3c7', color: '#92400e', borderRadius: 7, padding: '5px 9px', fontSize: 11 }}>看老师继续讲 →</button>}
          </div>}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <button
              type="button"
              data-testid="multimodal-play-pause-btn"
              disabled={hostState !== 'READY' && hostState !== 'RENDERING' && hostState !== 'PAUSED_AT_GATE'}
              onClick={() => {
                if (isPlaying) {
                  pausePlaybackSync();
                } else {
                  if (activeGate && gateChoice === activeGateData?.correctOptionIndex) finishGate();
                  else startPlayback();
                }
              }}
              style={{
                border: 'none',
                background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
                color: '#ffffff',
                borderRadius: 10,
                padding: '8px 15px',
                fontSize: 12.5,
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {hostState === 'BOOTING' || hostState === 'INIT'
                ? '画面准备中…'
                : isPlaying ? '⏸ 暂停' : timeMs >= durationMs ? '↺ 从头再看' : '▶ 播放'}
            </button>

            {onOpenFollowUpQuiz && (
              <button
                type="button"
                data-testid="multimodal-followup-quiz-btn"
                disabled={isLoadingFollowUpQuiz}
                onClick={onOpenFollowUpQuiz}
                style={{
                  border: quizReadyHighlight ? 'none' : '1.5px solid #6ee7b7',
                  background: quizReadyHighlight ? 'linear-gradient(135deg, #059669 0%, #10b981 100%)' : '#ffffff',
                  color: quizReadyHighlight ? '#ffffff' : '#047857',
                  borderRadius: 10,
                  padding: quizReadyHighlight ? '9px 16px' : '8px 13px',
                  fontSize: quizReadyHighlight ? 13 : 12.5,
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {isLoadingFollowUpQuiz ? '✨ 正在生成同类新题…' : '🏆 做一道同类巩固题'}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
};

// ============================================================================
// V1 原生单时钟舞台（100% 保持历史行为零改动、零退化）
// ============================================================================

const AvCompiledStageV1: React.FC<{
  spec: MultimodalLessonSpec;
  avPlan: AvCompiledLessonSpec;
  voiceEnabled: boolean;
  onOpenFollowUpQuiz?: () => void;
  isLoadingFollowUpQuiz?: boolean;
}> = ({
  spec,
  avPlan,
  voiceEnabled,
  onOpenFollowUpQuiz,
  isLoadingFollowUpQuiz = false,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const playerRef = useRef<Player | null>(null);
  const bridgeRef = useRef<SandboxBridge | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);

  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [iframeHeight, setIframeHeight] = useState<number>(400);
  const [bridgeReady, setBridgeReady] = useState<boolean>(false);
  const [quizSelected, setQuizSelected] = useState<number | null>(null);
  const [quizSolved, setQuizSolved] = useState<boolean>(false);

  // Compile semantic timeline strictly upfront (rejects missing boundaries, overlaps, or speech cuts)
  const compiledResult = useMemo<{ timeline: Timeline | null; error: string | null }>(() => {
    try {
      const timeline = compile(avPlan.plan);
      return { timeline, error: null };
    } catch (err) {
      return {
        timeline: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [avPlan]);

  // Security static audit + CSP enforcement for AI-generated HTML scenes
  const safeHtmlCode = useMemo<{ html: string | undefined; securityError: string | null }>(() => {
    if (!avPlan.htmlCode) return { html: undefined, securityError: null };
    const audited = auditSandboxHtmlSecurity(avPlan.htmlCode);
    if (!audited.passed) {
      return {
        html: undefined,
        securityError: `安全策略拦截沙盒场景：${audited.violations.join(', ')}`,
      };
    }
    return { html: injectStrictSandboxCsp(avPlan.htmlCode), securityError: null };
  }, [avPlan.htmlCode]);

  const initialFrame = useMemo<Frame>(() => {
    const tl = compiledResult.timeline;
    return {
      timeMs: 0,
      state: tl ? evaluate(tl, 0) : {},
      status: 'paused',
      rate: 1,
      outputLatencyMs: 0,
    };
  }, [compiledResult.timeline]);

  const [frame, setFrame] = useState<Frame>(initialFrame);

  // Compute chapter start timestamps (①审题 / ②思路 / ③推演 / ④巩固) directly from compiled clips
  const chapterStarts = useMemo<Record<number, number>>(() => {
    const tl = compiledResult.timeline;
    if (!tl) return { 0: 0, 1: 0, 2: 0, 3: 0 };
    const map: Record<number, number> = { 0: 0 };
    if (avPlan.chapters && avPlan.chapters.length > 0) {
      for (const ch of avPlan.chapters) {
        const clip = tl.clips.find((c) => c.id === ch.clipId);
        if (clip && map[ch.stepIndex] === undefined) {
          map[ch.stepIndex] = clip.offsetMs;
        }
      }
    }
    for (const c of tl.clips) {
      if (typeof c.stepIndex === 'number' && map[c.stepIndex] === undefined) {
        map[c.stepIndex] = c.offsetMs;
      }
    }
    for (let s = 1; s <= 3; s += 1) {
      if (map[s] === undefined) {
        map[s] = Math.round((tl.durationMs * s) / 4);
      }
    }
    return map;
  }, [compiledResult.timeline, avPlan.chapters]);

  // Mount private MessageChannel SandboxBridge BEFORE decoding/starting audio
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    const bridge = new SandboxBridge(iframe, {
      onReady: () => setBridgeReady(true),
      onHeightChange: (h) => setIframeHeight(h),
      onGateComplete: (gateId) => {
        const p = playerRef.current;
        if (p && p.currentStatus === 'gate') {
          void p.completeGate(gateId).catch(() => {});
        }
      },
      onUserInteract: () => {
        const p = playerRef.current;
        if (p && p.currentStatus === 'playing') {
          p.enterExplore();
        }
      },
    });
    bridgeRef.current = bridge;

    // Trigger connect if iframe already finished initial load (srcDoc races)
    if (iframe.contentWindow) {
      bridge.connect();
    }

    return () => {
      bridge.dispose();
      bridgeRef.current = null;
      setBridgeReady(false);
    };
  }, [avPlan.sceneUrl, safeHtmlCode.html]);

  // Fetch + decode all real CosyVoice WAV clips -> assemble single PCM AudioBuffer -> create unified Player
  useEffect(() => {
    const tl = compiledResult.timeline;
    if (!tl || compiledResult.error || safeHtmlCode.securityError) {
      setLoadState('error');
      setLoadError(compiledResult.error || safeHtmlCode.securityError || '无效的视听编译计划');
      return;
    }

    let cancelled = false;
    setLoadState('loading');
    setLoadError(null);

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (typeof AudioCtxCtor !== 'function') {
      setLoadState('error');
      setLoadError('当前浏览器不支持 Web Audio API');
      return;
    }

    const ctx = new AudioCtxCtor();
    ctxRef.current = ctx;

    const tracker = new ProgressiveAudioBufferTracker(tl);

    const bootstrap = async () => {
      const buffers = new Map<string, AudioBuffer>();
      for (const clip of tl.clips) {
        if (cancelled) return;
        const url = clip.audioUrl;
        if (!url) {
          throw new Error(`Missing audioUrl for compiled clip ${clip.id}`);
        }
        const resp = await fetch(url);
        if (!resp.ok) {
          throw new Error(`Audio fetch failed (${resp.status}) for ${clip.id}`);
        }
        const rawBuf = await resp.arrayBuffer();
        const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
        buffers.set(clip.id, decoded);
        tracker.markReady(clip.id);
      }

      if (cancelled) return;
      const assembled = assembleAudio(ctx, tl, buffers, { applyBoundaryFade: true });
      const player = new Player(
        ctx,
        assembled,
        tl,
        (nextFrame) => {
          bridgeRef.current?.frame(nextFrame);
          setFrame(nextFrame);
        },
        { enableProceduralSfx: voiceEnabled, preservePitchOnRateChange: true }
      );
      playerRef.current = player;
      setLoadState('ready');

      // Attempt autoplay smoothly when audio context is already unlocked by user click
      if (ctx.state === 'running') {
        void player.play().catch(() => {});
      }
    };

    bootstrap().catch((err) => {
      if (cancelled) return;
      setLoadState('error');
      setLoadError(err instanceof Error ? err.message : String(err));
    });

    return () => {
      cancelled = true;
      playerRef.current?.dispose();
      playerRef.current = null;
      if (ctxRef.current) {
        void ctxRef.current.close().catch(() => {});
        ctxRef.current = null;
      }
    };
  }, [compiledResult, safeHtmlCode.securityError, voiceEnabled]);

  const timeline = compiledResult.timeline;
  const durationMs = timeline?.durationMs ?? 1;
  const activeClip = timeline ? findActiveClipAt(timeline, frame.timeMs) : null;
  const activeStep: number =
    typeof activeClip?.stepIndex === 'number'
      ? activeClip.stepIndex
      : frame.timeMs >= (chapterStarts[3] ?? durationMs)
        ? 3
        : frame.timeMs >= (chapterStarts[2] ?? durationMs)
          ? 2
          : frame.timeMs >= (chapterStarts[1] ?? durationMs)
            ? 1
            : 0;

  const activeGate =
    frame.status === 'gate' && frame.gateId && timeline
      ? timeline.gates.find((g) => g.id === frame.gateId) ?? null
      : null;

  const captionHeadline =
    typeof frame.state.caption === 'string' && frame.state.caption.trim()
      ? frame.state.caption
      : spec.title;
  const spokenSubtitle = activeClip?.text ?? '';

  const handleTogglePlay = () => {
    const p = playerRef.current;
    if (!p) return;
    if (p.currentStatus === 'playing') {
      p.pause();
    } else if (p.currentStatus === 'exploring') {
      void p.exitExploreAndResume();
    } else if (p.currentStatus === 'gate' && frame.gateId) {
      void p.completeGate(frame.gateId);
    } else {
      void p.play();
    }
  };

  const handleSeek = (nextMs: number) => {
    const p = playerRef.current;
    if (!p) return;
    p.seek(nextMs);
  };

  const handleJumpChapter = (stepIdx: number) => {
    const p = playerRef.current;
    if (!p) return;
    const wasPlaying = p.currentStatus === 'playing';
    p.seek(chapterStarts[stepIdx] ?? 0);
    if (wasPlaying) {
      void p.play();
    }
  };

  const handleRateChange = (nextRate: number) => {
    const p = playerRef.current;
    if (!p) return;
    void p.setRate(nextRate);
  };

  const handleQuizPick = (idx: number) => {
    setQuizSelected(idx);
    if (idx === spec.quiz.correct_index) {
      setQuizSolved(true);
    }
  };

  return (
    <div
      data-testid="universal-multimodal-stage"
      data-render-mode={spec.render_mode}
      data-av-compiler="v1"
      data-playing={frame.status === 'playing' ? 'true' : 'false'}
      data-av-status={frame.status}
      style={{
        padding: '10px 12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        background: '#f8fafc',
      }}
    >
      {/* 1. 4-Step Chapter Navigation Bar (seeks directly on the single compiled timeline) */}
      <div
        role="tablist"
        aria-label="四步解题章节"
        data-testid="thinking-scaffold-nav"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 6,
          background: '#eef2f6',
          padding: 4,
          borderRadius: 11,
        }}
      >
        {FOUR_STEP_TABS.map((st) => {
          const active = activeStep === st.idx;
          const done = activeStep > st.idx;
          return (
            <button
              key={st.idx}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`thinking-step-pill-${st.idx}`}
              onClick={() => handleJumpChapter(st.idx)}
              style={{
                border: 'none',
                background: active ? '#ffffff' : 'transparent',
                color: active ? '#0f172a' : done ? '#2563eb' : '#64748b',
                borderRadius: 8,
                padding: '6px 4px',
                fontSize: 12,
                fontWeight: active ? 900 : 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
                whiteSpace: 'nowrap',
                boxShadow: active ? '0 1px 4px rgba(15, 23, 42, 0.08)' : 'none',
              }}
            >
              {st.label}
            </button>
          );
        })}
      </div>

      {/* 2. Unified Video-Grade Status & Pitch-Preserved Speed Bar */}
      <div
        data-testid="av-compiler-status-bar"
        style={{
          background: '#ffffff',
          border: '1px solid #dbeafe',
          borderRadius: 12,
          padding: '7px 10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #2563eb 0%, #38bdf8 100%)',
              color: '#fff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 13,
              fontWeight: 900,
              flexShrink: 0,
            }}
          >
            🎬
          </span>
          <span
            data-testid="mini-teacher-status"
            style={{
              fontSize: 12,
              fontWeight: 800,
              color: loadState === 'error' ? '#dc2626' : '#1e3a8a',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {loadState === 'loading'
              ? '正在加载真实字级对齐音轨…'
              : loadState === 'error'
                ? loadError || '加载失败'
                : frame.status === 'playing'
                  ? '视听同步讲解中…'
                  : frame.status === 'gate'
                    ? '👆 等你动手点一下！'
                    : frame.status === 'exploring'
                      ? '✨ 自由探索中'
                      : frame.status === 'ended'
                        ? '本课讲完 · 可任意拖动回看'
                        : '已暂停 · 点下方播放'}
          </span>
        </div>

        {/* Pitch-Preserving Speed Selector (0.75x / 1x / 1.25x) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {PLAYBACK_RATES.map((r) => {
            const active = Math.abs(frame.rate - r) < 0.01;
            return (
              <button
                key={r}
                type="button"
                data-testid={`av-rate-btn-${r}`}
                onClick={() => handleRateChange(r)}
                style={{
                  border: active ? '1px solid #2563eb' : '1px solid #e2e8f0',
                  background: active ? '#eff6ff' : '#ffffff',
                  color: active ? '#1d4ed8' : '#64748b',
                  borderRadius: 999,
                  padding: '2px 7px',
                  fontSize: 10.5,
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {r}x
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Continuous Absolute-Time Scrubbing Timeline (with Gate markers!) */}
      <div
        data-testid="av-timeline-scrubber"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 2px',
        }}
      >
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 800,
            color: '#475569',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            minWidth: 36,
          }}
        >
          {formatMs(frame.timeMs)}
        </span>
        <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
          <input
            type="range"
            data-testid="av-seek-slider"
            aria-label="拖动跳转到任意讲解时刻"
            min={0}
            max={Math.max(1, Math.round(durationMs))}
            value={Math.round(frame.timeMs)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            disabled={loadState !== 'ready'}
            style={{ width: '100%', accentColor: '#2563eb', cursor: 'pointer', margin: 0 }}
          />
          {timeline?.gates.map((g) => (
            <span
              key={g.id}
              title={`互动节点：${g.prompt || g.id}`}
              style={{
                position: 'absolute',
                left: `${Math.min(98, Math.max(2, (g.timeMs / Math.max(1, durationMs)) * 100))}%`,
                top: '50%',
                transform: 'translate(-50%, -50%)',
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: '#f59e0b',
                border: '1.5px solid #ffffff',
                pointerEvents: 'none',
              }}
            />
          ))}
        </div>
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 800,
            color: '#64748b',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            minWidth: 36,
            textAlign: 'right',
          }}
        >
          {formatMs(durationMs)}
        </span>
      </div>

      {/* 4. Interactive Gate Prompt Strip */}
      {activeGate && (
        <div
          data-testid="av-gate-bar"
          style={{
            background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
            border: '1.5px solid #f59e0b',
            borderRadius: 11,
            padding: '8px 11px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 800, color: '#92400e', lineHeight: 1.4 }}>
            {activeGate.prompt || '👆 轮到你动手试一试啦！点一下画面中的高亮按钮'}
          </span>
          <button
            type="button"
            data-testid="av-gate-complete-btn"
            onClick={() => void playerRef.current?.completeGate(activeGate.id)}
            style={{
              border: 'none',
              background: '#f59e0b',
              color: '#ffffff',
              borderRadius: 999,
              padding: '5px 11px',
              fontSize: 11.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
            }}
          >
            {activeGate.skipLabel || '完成并继续 →'}
          </button>
        </div>
      )}

      {/* 5. Free Exploration Return Banner */}
      {frame.status === 'exploring' && (
        <div
          data-testid="av-explore-banner"
          style={{
            background: '#eff6ff',
            border: '1px solid #93c5fd',
            borderRadius: 11,
            padding: '7px 11px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 700, color: '#1e40af' }}>
            ✨ 自由探索中，音频与动画已同步暂停
          </span>
          <button
            type="button"
            data-testid="av-resume-guided-btn"
            onClick={() => void playerRef.current?.exitExploreAndResume()}
            style={{
              border: 'none',
              background: '#2563eb',
              color: '#ffffff',
              borderRadius: 999,
              padding: '5px 11px',
              fontSize: 11.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            ▶ 回到老师讲解
          </button>
        </div>
      )}

      {/* 6. Fixed-Height Active Caption Card (Zero Layout Jump!) */}
      <div
        data-testid="av-active-caption"
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 11,
          padding: '8px 12px',
          minHeight: 70,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 2,
        }}
      >
        <div style={{ fontSize: 12.5, fontWeight: 900, color: '#0f172a', lineHeight: 1.4 }}>
          {captionHeadline}
        </div>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', lineHeight: 1.45 }}>
          {spokenSubtitle}
        </div>
      </div>

      {/* 7. Isolated Zero-Same-Origin Sandbox Iframe Driven by Private MessageChannel */}
      <div
        data-testid="interactive-sandbox-stage"
        data-ready={bridgeReady ? 'true' : 'false'}
        data-bridge-version="av1"
        style={{
          background: '#ffffff',
          borderRadius: 14,
          border: '1px solid #e2e8f0',
          overflow: 'hidden',
          boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div
          style={{
            padding: '6px 12px',
            background: 'linear-gradient(90deg, #f0f9ff 0%, #eef2ff 100%)',
            borderBottom: '1px solid #e0e7ff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 11.5,
            fontWeight: 700,
            color: '#1e40af',
          }}
        >
          <span>✨ 视听同步实验室 · {avPlan.interactiveHint || '可任意拖动进度条或动手互动'}</span>
          {avPlan.ttsMeta && (
            <span style={{ fontSize: 10, color: '#64748b' }}>
              {avPlan.ttsMeta.precision === 'word' ? '字级实测对齐' : '句级对齐'} · {avPlan.ttsMeta.voice}
            </span>
          )}
        </div>

        {safeHtmlCode.html || avPlan.sceneUrl ? (
          <iframe
            ref={iframeRef}
            data-testid="interactive-sandbox-iframe"
            title={spec.title}
            sandbox={SANDBOX_IFRAME_POLICY}
            {...(safeHtmlCode.html ? { srcDoc: safeHtmlCode.html } : { src: avPlan.sceneUrl })}
            scrolling="no"
            style={{
              display: 'block',
              width: '100%',
              height: `${iframeHeight}px`,
              border: 'none',
              background: '#ffffff',
              overflow: 'hidden',
            }}
          />
        ) : (
          <div
            style={{
              height: 300,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 13,
              color: '#dc2626',
              fontWeight: 700,
              padding: 16,
            }}
          >
            {safeHtmlCode.securityError || '场景加载中…'}
          </div>
        )}
      </div>

      {/* 8. Zero-Spoiler Step ④ Consolidation Quiz (unlocks only when entering final chapter!) */}
      {activeStep >= 3 && spec.quiz && spec.quiz.options.length > 0 && (
        <div
          data-testid="av-consolidation-quiz"
          style={{
            background: '#ffffff',
            border: '1.5px solid #c7d2fe',
            borderRadius: 12,
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 900, color: '#1e293b' }}>
            🧩 考考你：{spec.quiz.prompt}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {spec.quiz.options.map((opt, idx) => {
              const picked = quizSelected === idx;
              const isCorrect = idx === spec.quiz.correct_index;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleQuizPick(idx)}
                  style={{
                    textAlign: 'left',
                    borderRadius: 9,
                    padding: '8px 10px',
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    border: picked
                      ? isCorrect
                        ? '1.5px solid #10b981'
                        : '1.5px solid #f59e0b'
                      : '1px solid #cbd5e1',
                    background: picked ? (isCorrect ? '#ecfdf5' : '#fffbeb') : '#f8fafc',
                    color: '#0f172a',
                  }}
                >
                  {opt}
                </button>
              );
            })}
          </div>
          {quizSelected !== null && (
            <div
              style={{
                fontSize: 12,
                fontWeight: 800,
                color: quizSolved ? '#047857' : '#b45309',
              }}
            >
              {quizSolved
                ? spec.quiz.feedback_correct || '🎉 答对啦！你彻底搞懂了！'
                : spec.quiz.feedback_retry || '再回头拖一下进度条看一看哦！'}
            </div>
          )}
        </div>
      )}

      {/* 9. Bottom Controls: Play/Pause/Replay + Next Chapter / Follow-up Quiz */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <button
          type="button"
          data-testid="multimodal-play-pause-btn"
          disabled={loadState !== 'ready'}
          onClick={handleTogglePlay}
          style={{
            border: frame.status !== 'playing' ? 'none' : '1px solid #cbd5e1',
            background:
              frame.status !== 'playing'
                ? 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)'
                : '#ffffff',
            color: frame.status !== 'playing' ? '#ffffff' : '#334155',
            borderRadius: 10,
            padding: '8px 15px',
            fontSize: 12.5,
            fontWeight: 800,
            cursor: loadState === 'ready' ? 'pointer' : 'wait',
            fontFamily: 'inherit',
          }}
        >
          {frame.status === 'ended'
            ? '↺ 从头再看'
            : frame.status === 'playing'
              ? '⏸ 暂停'
              : '▶ 播放'}
        </button>

        {activeStep < 3 ? (
          <button
            type="button"
            data-testid="multimodal-continue-btn"
            disabled={loadState !== 'ready'}
            onClick={() => handleJumpChapter(Math.min(3, activeStep + 1))}
            style={{
              border: '1px solid #bfdbfe',
              background: '#eff6ff',
              color: '#1d4ed8',
              borderRadius: 10,
              padding: '8px 15px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            下一幕 →
          </button>
        ) : (
          onOpenFollowUpQuiz && (
            <button
              type="button"
              data-testid="multimodal-followup-quiz-btn"
              disabled={isLoadingFollowUpQuiz}
              onClick={onOpenFollowUpQuiz}
              style={{
                border: 'none',
                background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                color: '#ffffff',
                borderRadius: 10,
                padding: '9px 16px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {isLoadingFollowUpQuiz ? '✨ 正在生成同类新题…' : '🏆 做一道同类巩固题'}
            </button>
          )
        )}
      </div>
    </div>
  );
};

export const AvCompiledMultimodalStage: React.FC<AvCompiledMultimodalStageProps> = (props) => {
  const route = resolveStageRoute(props);

  if (route.mode === 'v1_stage') {
    return (
      <AvCompiledStageV1
        spec={props.spec}
        avPlan={route.avPlan}
        voiceEnabled={props.voiceEnabled}
        onOpenFollowUpQuiz={props.onOpenFollowUpQuiz}
        isLoadingFollowUpQuiz={props.isLoadingFollowUpQuiz}
      />
    );
  }

  if (route.mode === 'v31_stage') {
    return (
      <AvCompiledStageV31
        spec={props.spec}
        bundle={route.bundle}
        cacheKey={props.cacheKey}
        audioUrl={props.audioUrl}
        autoPlay={props.autoPlay}
        voiceEnabled={props.voiceEnabled}
        onOpenFollowUpQuiz={props.onOpenFollowUpQuiz}
        isLoadingFollowUpQuiz={props.isLoadingFollowUpQuiz}
      />
    );
  }

  return (
    <div
      data-testid="universal-multimodal-stage"
      data-render-mode={props.spec.render_mode}
      data-av-compiler="v31-fallback"
      style={{ padding: '10px 12px 14px', background: '#f8fafc' }}
    >
      <VerifiedStepFallbackView
        spec={props.spec}
        bundle={route.bundle}
        fallbackNotice={route.reason}
      />
    </div>
  );
};

export default AvCompiledMultimodalStage;
