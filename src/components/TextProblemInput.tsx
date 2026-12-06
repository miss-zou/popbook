import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Eraser,
  HelpCircle,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  CloudScanSolveResult,
  CloudUncertainField,
  confirmScanViaCloud,
  solveScanViaCloud,
} from '../core/apiClient';
import { PopbookProblemItem } from '../core/schema';
import { isV31Pipeline } from '../config/featureFlags';
import { primeV31AudioFromUserGesture } from '../core/v31AudioUnlock';
import { buildZeroApiSandboxProblemItem } from '../core/multimodalSpecAdapter';
import { hasQaLabQueryParam } from '../core/scanHelpers';
import { POPBOOK_LIBRARY } from '../data/bsdb_library';
import { RecognizedStemConfirmBanner } from './FamilyTrialLoop';
import { Live3DGeneratingProgress } from './Live3DGeneratingProgress';

export { hasQaLabQueryParam };

export interface TextProblemSampleCapsule {
  id: string;
  label: string;
  fillText: string;
  tone?: 'normal' | 'confirm' | 'fuse';
}

export const DEFAULT_TEXT_PROBLEM_CAPSULES: TextProblemSampleCapsule[] = [
  {
    id: 'trees_both_ends',
    label: '🌳 植树两端都种',
    fillText: '一条笔直的小路长 20 米，在路的一侧每隔 5 米种一棵树，两端都种，一共要种多少棵树？',
  },
  {
    id: 'meet_motion_240',
    label: '🏃 双车相向相遇',
    fillText: '甲、乙两地相距 240 千米，客车每小时行 50 千米，货车每小时行 30 千米，两车同时从两地相向开出，几小时相遇？',
  },
  {
    id: 'surplus_apples',
    label: '🍎 盈亏分苹果',
    fillText: '老师给小朋友分苹果，每人分 4 个多出 6 个，每人分 6 个还差 4 个，有多少个小朋友？',
  },
  {
    id: 'chicken_rabbit_8_26',
    label: '🐓 鸡兔同笼',
    fillText: '鸡兔同笼，共有 8 个头、26 条腿，鸡和兔各有多少只？',
  },
];

export const QA_LAB_TEXT_PROBLEM_CAPSULES: TextProblemSampleCapsule[] = [
  {
    id: 'sum_mult_160',
    label: '🌳 和倍：桃梨共160棵桃比梨3倍多20',
    fillText: '桃梨共160棵桃比梨3倍多20',
    tone: 'normal',
  },
  {
    id: 'fraction_water_18',
    label: '💧 分数：一桶水用去2/5还剩18升',
    fillText: '一桶水用去2/5还剩18升',
    tone: 'normal',
  },
  {
    id: 'eq_3x_5_20',
    label: '⚖️ 方程：3x+5=20',
    fillText: '方程：3x+5=20',
    tone: 'normal',
  },
  {
    id: 'meet_600',
    label: '🏃 行程：600米甲75乙45相向',
    fillText: '600米甲75乙45相向',
    tone: 'normal',
  },
  {
    id: 'ambiguous_dir',
    label: '❓ 缺方向（测1秒微确认）',
    fillText: '600米甲75乙45同时出发',
    tone: 'confirm',
  },
  {
    id: 'diagonal_fuse',
    label: '🛡️ 复杂对角斜折两次（测熔断）',
    fillText: '复杂对角斜折两次（测熔断）',
    tone: 'fuse',
  },
];

export interface TextProblemOpenMeta {
  latencyMs: number;
  routePath: string;
  gatewayMode: 'cloud' | 'offline_fallback';
  sessionId?: string;
}

export interface TextProblemInputProps {
  /** Called immediately when a dynamic or matched PopbookProblemItem is ready to open in the 3D player */
  onOpenProblem: (item: PopbookProblemItem, meta: TextProblemOpenMeta) => void;
  /** Optional custom handler when user taps the recommended standard course card after safety fuse */
  onOpenRecommendedCourse?: (canonicalItemId: string) => void;
  initialText?: string;
  compact?: boolean;
  /** Optional explicit override for QA lab capsules/telemetry (defaults to URL `?qaLab=1`) */
  showQaLab?: boolean;
}

function buildTwoConfirmChoices(
  uf: CloudUncertainField
): Array<{ label: string; value: unknown }> {
  if (Array.isArray(uf.options) && uf.options.length >= 2) {
    return uf.options.slice(0, 2);
  }
  if (uf.confirm_label && uf.alt_label) {
    return [
      { label: uf.confirm_label, value: uf.suggested_value ?? 'meet' },
      { label: uf.alt_label, value: uf.alt_value ?? 'pursuit' },
    ];
  }
  if (uf.field === 'mode') {
    return [
      { label: '🤝 相向而行（相遇）', value: 'meet' },
      { label: '🏃 同向出发（追及）', value: 'pursuit' },
    ];
  }
  if (uf.field === 'foldIndex') {
    const sv = Number(uf.suggested_value ?? 2);
    const av = Number(uf.alt_value ?? Math.max(1, sv - 1));
    return [
      { label: `对，在第 ${sv}｜${sv + 1} 列之间`, value: sv },
      { label: `改到第 ${av}｜${av + 1} 列之间`, value: av },
    ];
  }
  return [
    { label: `确认：${String(uf.suggested_value ?? '默认条件')}`, value: uf.suggested_value },
    { label: `改为：${String(uf.alt_value ?? '备选条件')}`, value: uf.alt_value },
  ];
}

export const TextProblemInput: React.FC<TextProblemInputProps> = ({
  onOpenProblem,
  onOpenRecommendedCourse,
  initialText = '',
  compact = false,
  showQaLab,
}) => {
  const qaLabEnabled = showQaLab ?? hasQaLabQueryParam();
  const visibleCapsules = qaLabEnabled
    ? [...DEFAULT_TEXT_PROBLEM_CAPSULES, ...QA_LAB_TEXT_PROBLEM_CAPSULES]
    : DEFAULT_TEXT_PROBLEM_CAPSULES;
  const [rawText, setRawText] = useState<string>(initialText);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isConfirming, setIsConfirming] = useState<boolean>(false);
  const [lastResult, setLastResult] = useState<CloudScanSolveResult | null>(null);
  const [validationHint, setValidationHint] = useState<string | null>(null);

  const handleSelectCapsule = (cap: TextProblemSampleCapsule) => {
    primeV31AudioFromUserGesture();
    setRawText(cap.fillText);
    setValidationHint(null);
    setLastResult(null);
  };

  const handleSubmit = async (overrideText?: string) => {
    primeV31AudioFromUserGesture();
    const textToSolve = (overrideText ?? rawText).trim();
    if (!textToSolve) {
      setValidationHint('请先输入题目，或点下方示例试一试');
      return;
    }
    setValidationHint(null);

    // Pure Bivvia V3.1 fast-path: open the V3.1 director player immediately (0ms)
    // without going through legacy `/api/v1/scan/solve` Live-3D generation.
    if (isV31Pipeline() && !qaLabEnabled) {
      const title = textToSolve.length > 18 ? `${textToSolve.slice(0, 18)}…` : textToSolve;
      const v31Item: PopbookProblemItem = {
        ...POPBOOK_LIBRARY[0],
        id: `v31_text_${Date.now().toString(36)}`,
        title,
        stemText: textToSolve,
        badge: 'Bivvia V3.1',
        engineType: 'UNIVERSAL_MATH_3D',
        multimodalSpec: {
          render_mode: 'planar_25d',
          subtype: 'dynamic_scene',
          title,
          stem: textToSolve,
          answer: '',
          formula_summary: '',
          thinking_guide: {
            step1_understand: textToSolve,
            step2_breakthrough: '',
            step3_derivation: [],
            step4_takeaway: '',
          },
          quiz: {
            prompt: '',
            options: [],
            correct_index: 0,
          },
          payload: {},
        },
      };
      setLastResult(null);
      onOpenProblem(v31Item, {
        latencyMs: 0,
        routePath: 'V31_DIRECT_DIRECTOR',
        gatewayMode: 'cloud',
      });
      return;
    }

    // 0ms fast-path for our 4 curated zero-API interactive sandbox benchmark problems!
    const instantSandboxItem = buildZeroApiSandboxProblemItem(textToSolve);
    if (instantSandboxItem) {
      setLastResult(null);
      onOpenProblem(instantSandboxItem, {
        latencyMs: 0,
        routePath: 'ZERO_API_INTERACTIVE_SANDBOX',
        gatewayMode: 'cloud',
      });
      return;
    }

    setIsSubmitting(true);

    await solveScanViaCloud({
      rawText: textToSolve,
      preferLive3d: true,
      timeoutMs: 65000,
      onFreshResult: (freshRes) => {
        setIsSubmitting(false);
        setLastResult(freshRes);
        if (freshRes.status === 'OK' && freshRes.problemItem) {
          onOpenProblem(freshRes.problemItem, {
            latencyMs: freshRes.telemetry.latency_ms,
            routePath: freshRes.route_path,
            gatewayMode: freshRes.gateway_mode,
            sessionId: freshRes.session_id,
          });
        }
      },
    });
  };

  const handleMicroConfirm = async (choiceValue: unknown) => {
    if (!lastResult?.session_id || !lastResult.uncertain_field) return;
    setIsConfirming(true);
    const fieldName = lastResult.uncertain_field.field;

    await confirmScanViaCloud({
      sessionId: lastResult.session_id,
      confirmedField: fieldName,
      confirmedValue: choiceValue,
      onFreshResult: (confirmedRes) => {
        setIsConfirming(false);
        setLastResult(confirmedRes);
        if (confirmedRes.status === 'OK' && confirmedRes.problemItem) {
          onOpenProblem(confirmedRes.problemItem, {
            latencyMs: confirmedRes.telemetry.latency_ms,
            routePath: confirmedRes.route_path,
            gatewayMode: confirmedRes.gateway_mode,
            sessionId: confirmedRes.session_id,
          });
        }
      },
    });
  };

  const handleOpenCourse = (canonicalId: string) => {
    if (onOpenRecommendedCourse) {
      onOpenRecommendedCourse(canonicalId);
      return;
    }
    const found =
      POPBOOK_LIBRARY.find((it) => it.id === canonicalId) ?? POPBOOK_LIBRARY[0];
    onOpenProblem(found, {
      latencyMs: lastResult?.telemetry.latency_ms ?? 0,
      routePath: 'RECOMMENDED_CANONICAL_COURSE',
      gatewayMode: lastResult?.gateway_mode ?? 'cloud',
    });
  };

  const confirmChoices =
    lastResult?.status === 'NEED_CONFIRM' && lastResult.uncertain_field
      ? buildTwoConfirmChoices(lastResult.uncertain_field)
      : [];

  return (
    <div
      data-testid="text-problem-input-card"
      style={{
        background: '#ffffff',
        border: '1px solid rgba(148, 163, 184, 0.25)',
        borderRadius: 20,
        padding: compact ? '16px' : '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        boxShadow: '0 8px 28px rgba(15, 23, 42, 0.06)',
      }}
    >
      {/* Rounded White Textarea Input */}
      <div style={{ position: 'relative' }}>
        <textarea
          data-testid="text-problem-textarea"
          value={rawText}
          onChange={(e) => {
            setRawText(e.target.value);
            if (validationHint) setValidationHint(null);
          }}
          rows={compact ? 4 : 5}
          placeholder="输入或粘贴一道小学数学题，AI 老师马上画动画讲给你听…"
          style={{
            width: '100%',
            boxSizing: 'border-box',
            borderRadius: 16,
            border: '1.5px solid #cbd5e1',
            background: '#ffffff',
            padding: '13px 14px 30px',
            fontSize: 15,
            lineHeight: 1.6,
            color: '#0f172a',
            resize: 'vertical',
            fontFamily: 'inherit',
            outline: 'none',
            boxShadow: 'inset 0 1px 3px rgba(15, 23, 42, 0.03)',
          }}
        />
        {rawText.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setRawText('');
              setLastResult(null);
              setValidationHint(null);
            }}
            style={{
              position: 'absolute',
              right: 10,
              bottom: 9,
              border: 'none',
              background: 'transparent',
              color: '#64748b',
              fontSize: 12,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              cursor: 'pointer',
              padding: '2px 5px',
            }}
          >
            <Eraser size={13} /> 清空
          </button>
        )}
      </div>

      {/* 4 Clean Kid-Friendly Sample Capsules (+ QA capsules ONLY with ?qaLab=1) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>
          不知道输什么？点一道试试：
        </div>
        <div
          data-testid="text-problem-capsules"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          {visibleCapsules.map((cap) => {
            const isSelected = rawText.trim() === cap.fillText;
            const borderCol =
              cap.tone === 'fuse'
                ? '#fca5a5'
                : cap.tone === 'confirm'
                  ? '#fcd34d'
                  : isSelected
                    ? '#2563eb'
                    : '#e2e8f0';
            const bgCol =
              cap.tone === 'fuse'
                ? isSelected
                  ? '#fee2e2'
                  : '#fef2f2'
                : cap.tone === 'confirm'
                  ? isSelected
                    ? '#fef3c7'
                    : '#fffbeb'
                  : isSelected
                    ? '#eff6ff'
                    : '#f8fafc';
            const textCol =
              cap.tone === 'fuse'
                ? '#b91c1c'
                : cap.tone === 'confirm'
                  ? '#92400e'
                  : isSelected
                    ? '#1d4ed8'
                    : '#334155';

            return (
              <button
                key={cap.id}
                type="button"
                onClick={() => handleSelectCapsule(cap)}
                style={{
                  border: `1px solid ${borderCol}`,
                  background: bgCol,
                  color: textCol,
                  borderRadius: 999,
                  padding: '6px 12px',
                  fontSize: 12.5,
                  fontWeight: 700,
                  lineHeight: 1.3,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {cap.label}
              </button>
            );
          })}
        </div>
      </div>

      {validationHint && (
        <div
          style={{
            fontSize: 12,
            fontWeight: 700,
            color: '#dc2626',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <AlertTriangle size={14} /> {validationHint}
        </div>
      )}

      {/* Primary Action Button */}
      <button
        type="button"
        data-testid="text-problem-submit-btn"
        disabled={isSubmitting}
        onClick={() => void handleSubmit()}
        style={{
          width: '100%',
          border: 'none',
          borderRadius: 14,
          padding: '13px 16px',
          background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
          color: '#ffffff',
          fontSize: 15,
          fontWeight: 800,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 7,
          boxShadow: '0 6px 18px rgba(37, 99, 235, 0.28)',
          cursor: isSubmitting ? 'wait' : 'pointer',
          fontFamily: 'inherit',
        }}
      >
        <Sparkles size={16} />
        <span>{isSubmitting ? '✨ 正在为你准备动画讲题…' : '开始动画讲题'}</span>
      </button>

      {isSubmitting && <Live3DGeneratingProgress compact />}

      {/* Recognition Latency Telemetry Strip — QA Lab ONLY (?qaLab=1) */}
      {qaLabEnabled && lastResult && !lastResult.discarded && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
            padding: '6px 10px',
            borderRadius: 8,
            background: '#f1f5f9',
            fontSize: 11,
            color: '#475569',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
            <Clock size={12} color="#0284c7" />
            真实识别耗时：<strong style={{ color: '#0f172a' }}>{lastResult.telemetry.latency_ms} ms</strong>
          </span>
          <span style={{ fontWeight: 700, color: lastResult.gateway_mode === 'cloud' ? '#15803d' : '#0369a1' }}>
            {lastResult.gateway_mode === 'cloud' ? '☁️ 云端真网关已核验' : '⚡ 本地同构引擎容灾'}
            {' · '}
            {lastResult.route_path}
          </span>
        </div>
      )}

      {/* Inline 1-Second Two-Choice Micro-Confirmation Card (NEED_CONFIRM) */}
      {lastResult?.status === 'NEED_CONFIRM' && lastResult.uncertain_field && (
        <div
          style={{
            border: '1.5px solid #f59e0b',
            background: '#fffbeb',
            borderRadius: 12,
            padding: '11px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 9,
          }}
        >
          <RecognizedStemConfirmBanner stemText={lastResult.stem_text || rawText} />
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 6,
              fontSize: 12.5,
              fontWeight: 800,
              color: '#92400e',
              lineHeight: 1.45,
            }}
          >
            <HelpCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} color="#d97706" />
            <span>{lastResult.uncertain_field.question}</span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 8,
            }}
          >
            {confirmChoices.map((choice, idx) => (
              <button
                key={idx}
                type="button"
                disabled={isConfirming}
                onClick={() => void handleMicroConfirm(choice.value)}
                style={{
                  border: idx === 0 ? 'none' : '1.5px solid #d97706',
                  background: idx === 0 ? '#d97706' : '#ffffff',
                  color: idx === 0 ? '#ffffff' : '#92400e',
                  borderRadius: 10,
                  padding: '9px 8px',
                  fontSize: 12,
                  fontWeight: 800,
                  lineHeight: 1.35,
                  cursor: isConfirming ? 'wait' : 'pointer',
                }}
              >
                {choice.label}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 10.5, color: '#b45309' }}>
            💡 1 秒单点确认后直接走确定性求解器生成 3D 舞台（不重复调用大模型，零猜测出解）
          </div>
        </div>
      )}

      {/* Safety Fuse / Engine Paused Honest Fallback Card */}
      {(lastResult?.status === 'FUSED_OUT_OF_SCOPE' ||
        lastResult?.status === 'ENGINE_PAUSED' ||
        lastResult?.status === 'FUSED_INVARIANT_FAILURE') && (
        <div
          style={{
            border: '1.5px solid #fca5a5',
            background: '#fef2f2',
            borderRadius: 12,
            padding: '11px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 6,
              fontSize: 12.5,
              fontWeight: 800,
              color: '#991b1b',
              lineHeight: 1.45,
            }}
          >
            <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} color="#dc2626" />
            <span>
              {lastResult.status === 'ENGINE_PAUSED'
                ? '该题型互动引擎已由教研运维台临时熔断暂停'
                : '安全熔断拦截：当前题目超出首版确定性还原边界（零误导保护）'}
            </span>
          </div>

          <div style={{ fontSize: 11.5, color: '#7f1d1d', lineHeight: 1.5 }}>
            {lastResult.ui_message ||
              '为确保 100% 算对率与画面真实，系统绝不强行编造答案。你可以先进入对应的北师大版已审核标准课掌握核心方法：'}
            {lastResult.pause_reason ? `（暂停原因：${lastResult.pause_reason}）` : ''}
          </div>

          {lastResult.recommended_course && (
            <button
              type="button"
              onClick={() =>
                handleOpenCourse(lastResult.recommended_course!.canonical_item_id)
              }
              style={{
                border: '1px solid #fecaca',
                background: '#ffffff',
                color: '#1e3a8a',
                borderRadius: 10,
                padding: '9px 11px',
                fontSize: 12,
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                cursor: 'pointer',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textAlign: 'left' }}>
                <BookOpen size={15} color="#2563eb" style={{ flexShrink: 0 }} />
                <span>打开标准课：《{lastResult.recommended_course.title}》</span>
              </span>
              <span style={{ color: '#2563eb', whiteSpace: 'nowrap' }}>进入 →</span>
            </button>
          )}
        </div>
      )}

      {/* Success Quick Re-Open Banner */}
      {lastResult?.status === 'OK' && lastResult.problemItem && (
        <div
          style={{
            border: '1px solid #86efac',
            background: '#f0fdf4',
            borderRadius: 10,
            padding: '8px 10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            fontSize: 11.5,
            color: '#166534',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 700 }}>
            <CheckCircle2 size={14} color="#16a34a" />
            已生成：《{lastResult.problemItem.title}》
          </span>
          <button
            type="button"
            onClick={() =>
              onOpenProblem(lastResult.problemItem!, {
                latencyMs: lastResult.telemetry.latency_ms,
                routePath: lastResult.route_path,
                gatewayMode: lastResult.gateway_mode,
                sessionId: lastResult.session_id,
              })
            }
            style={{
              border: 'none',
              background: '#16a34a',
              color: '#ffffff',
              borderRadius: 7,
              padding: '4px 9px',
              fontSize: 11,
              fontWeight: 800,
              whiteSpace: 'nowrap',
              cursor: 'pointer',
            }}
          >
            打开播放器
          </button>
        </div>
      )}
    </div>
  );
};

export default TextProblemInput;
