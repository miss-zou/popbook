import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Eraser,
  HelpCircle,
  Keyboard,
  Rocket,
  ShieldAlert,
} from 'lucide-react';
import {
  CloudScanSolveResult,
  CloudUncertainField,
  confirmScanViaCloud,
  solveScanViaCloud,
} from '../core/apiClient';
import { PopbookProblemItem } from '../core/schema';
import { POPBOOK_LIBRARY } from '../data/bsdb_library';
import { RecognizedStemConfirmBanner } from './FamilyTrialLoop';
import { Live3DGeneratingProgress } from './Live3DGeneratingProgress';

export interface TextProblemSampleCapsule {
  id: string;
  label: string;
  fillText: string;
  tone?: 'normal' | 'confirm' | 'fuse';
}

export const DEFAULT_TEXT_PROBLEM_CAPSULES: TextProblemSampleCapsule[] = [
  {
    id: 'make_ten_9_6',
    label: '🧮 凑十法：9+6等于几',
    fillText: '凑十法：9+6等于几',
    tone: 'normal',
  },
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
    id: 'chicken_rabbit_8_26',
    label: '🐓 鸡兔同笼：8头26足',
    fillText: '鸡兔同笼：8头26足',
    tone: 'normal',
  },
  {
    id: 'train_bridge_420',
    label: '🚆 过桥：桥长420米火车长180米每秒20米',
    fillText: '桥长420米火车长180米每秒20米',
    tone: 'normal',
  },
  {
    id: 'circle_area_r4',
    label: '⭕ 圆面积：半径4厘米求圆面积',
    fillText: '半径4厘米求圆面积',
    tone: 'normal',
  },
  {
    id: 'water_disp_50_2',
    label: '🪨 排水：底面积50平方厘米水升2厘米',
    fillText: '底面积50平方厘米水升2厘米',
    tone: 'normal',
  },
  {
    id: 'cone_vol_12_9',
    label: '🍦 圆锥：底面积12高9求圆锥体积',
    fillText: '底面积12高9求圆锥体积',
    tone: 'normal',
  },
  {
    id: 'tea_optim_8_2_1',
    label: '🍵 统筹：烧水8分洗茶杯2分找茶叶1分',
    fillText: '烧水8分洗茶杯2分找茶叶1分',
    tone: 'normal',
  },
  {
    id: 'clock_angle_3_30',
    label: '🕒 钟面夹角：3点30分时针和分针夹角是多少度',
    fillText: '3点30分时针和分针夹角是多少度',
    tone: 'normal',
  },
  {
    id: 'clock_elapsed_840_925',
    label: '⏱️ 经过时间：上午8:40到9:25经过了多少分钟',
    fillText: '上午8:40到9:25经过了多少分钟',
    tone: 'normal',
  },
  {
    id: 'shadow_sq_cir_8',
    label: '🌗 外方内圆：边长8厘米正方形内最大圆求四角阴影面积',
    fillText: '外方内圆边长8厘米正方形内最大圆求四角阴影面积',
    tone: 'normal',
  },
  {
    id: 'map_scale_500k',
    label: '🗺️ 比例尺：比例尺1:500000图上4厘米求实际多少千米',
    fillText: '比例尺1:500000图上4厘米求实际多少千米',
    tone: 'normal',
  },
  {
    id: 'pigeonhole_7_3',
    label: '🕊️ 抽屉原理：把7本书放进3个抽屉总有一个至少放几本',
    fillText: '把7本书放进3个抽屉总有一个抽屉至少放几本',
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
}) => {
  const [rawText, setRawText] = useState<string>(initialText);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isConfirming, setIsConfirming] = useState<boolean>(false);
  const [lastResult, setLastResult] = useState<CloudScanSolveResult | null>(null);
  const [validationHint, setValidationHint] = useState<string | null>(null);

  const handleSelectCapsule = (cap: TextProblemSampleCapsule) => {
    setRawText(cap.fillText);
    setValidationHint(null);
    setLastResult(null);
  };

  const handleSubmit = async (overrideText?: string) => {
    const textToSolve = (overrideText ?? rawText).trim();
    if (!textToSolve) {
      setValidationHint('请先输入或点上方胶囊填入一道小学数学题干');
      return;
    }
    setValidationHint(null);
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
      style={{
        background: '#ffffff',
        border: '1.5px solid #cbd5e1',
        borderRadius: 16,
        padding: compact ? '12px' : '14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        boxShadow: '0 4px 14px rgba(15, 23, 42, 0.04)',
      }}
    >
      {/* Header Row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 13.5,
            fontWeight: 800,
            color: '#0f172a',
          }}
        >
          <Keyboard size={16} color="#2563eb" />
          <span>纯文字题手输 / 粘贴读题</span>
        </div>
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 700,
            color: '#1d4ed8',
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: 999,
            padding: '2px 8px',
            whiteSpace: 'nowrap',
          }}
        >
          相机受限可用 · 0幻觉确定性求解
        </span>
      </div>

      {/* Quick-Fill Sample Capsules */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>
          👇 点选课外新题示例一键填入（或直接手输任意数字变式）：
        </div>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          {DEFAULT_TEXT_PROBLEM_CAPSULES.map((cap) => {
            const isSelected = rawText.trim() === cap.fillText;
            const borderCol =
              cap.tone === 'fuse'
                ? '#fca5a5'
                : cap.tone === 'confirm'
                  ? '#fcd34d'
                  : isSelected
                    ? '#2563eb'
                    : '#cbd5e1';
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
                    ? '#dbeafe'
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
                  padding: '4px 9px',
                  fontSize: 11.5,
                  fontWeight: 700,
                  lineHeight: 1.3,
                  cursor: 'pointer',
                }}
              >
                {cap.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Textarea Input */}
      <div style={{ position: 'relative' }}>
        <textarea
          value={rawText}
          onChange={(e) => {
            setRawText(e.target.value);
            if (validationHint) setValidationHint(null);
          }}
          rows={compact ? 2 : 3}
          placeholder="在此手输或粘贴数学题干，例如：600米甲75乙45相向 / 圆柱斜切35度 / 450米兄80妹50同向追赶…"
          style={{
            width: '100%',
            boxSizing: 'border-box',
            borderRadius: 12,
            border: '1.5px solid #94a3b8',
            background: '#f8fafc',
            padding: '9px 11px 24px',
            fontSize: 13,
            lineHeight: 1.5,
            color: '#0f172a',
            resize: 'vertical',
            fontFamily: 'inherit',
            outline: 'none',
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
              right: 8,
              bottom: 7,
              border: 'none',
              background: 'transparent',
              color: '#64748b',
              fontSize: 11,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              cursor: 'pointer',
              padding: '2px 4px',
            }}
          >
            <Eraser size={12} /> 清空
          </button>
        )}
      </div>

      {validationHint && (
        <div
          style={{
            fontSize: 11.5,
            fontWeight: 700,
            color: '#dc2626',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <AlertTriangle size={13} /> {validationHint}
        </div>
      )}

      {/* Primary Action Button */}
      <button
        type="button"
        disabled={isSubmitting}
        onClick={() => void handleSubmit()}
        style={{
          width: '100%',
          border: 'none',
          borderRadius: 12,
          padding: '11px 14px',
          background: 'linear-gradient(135deg, #4f46e5 0%, #2563eb 100%)',
          color: '#ffffff',
          fontSize: 14,
          fontWeight: 800,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 7,
          boxShadow: '0 4px 12px rgba(79, 70, 229, 0.25)',
          cursor: isSubmitting ? 'wait' : 'pointer',
        }}
      >
        <Rocket size={16} />
        <span>{isSubmitting ? '✨ 正在实时编写专属 Three.js 3D 场景…' : '🚀 实时生成专属 3D 讲题'}</span>
      </button>

      {isSubmitting && <Live3DGeneratingProgress compact />}

      {/* Real Recognition Latency Telemetry Strip */}
      {lastResult && !lastResult.discarded && (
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
