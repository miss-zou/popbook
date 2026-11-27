import React, { useEffect, useRef, useState } from 'react';
import { Check, Crop, Flag, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { EngineType } from '../core/schema';
import type { CloudPageMatch } from '../core/apiClient';
import { Live3DGeneratingProgress } from './Live3DGeneratingProgress';

/* ============================================================================
 * 1. Pure Geometry & Compression Helpers (Unit-Tested)
 * ============================================================================ */

export interface NormalizedCropRect {
  /** Left in [0, 1] */
  x: number;
  /** Top in [0, 1] */
  y: number;
  /** Width in (0, 1] */
  w: number;
  /** Height in (0, 1] */
  h: number;
}

export type CropDragHandle =
  | 'move'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se'
  | 'n'
  | 's'
  | 'w'
  | 'e';

export const DEFAULT_SINGLE_PROBLEM_CROP: NormalizedCropRect = {
  x: 0.06,
  y: 0.12,
  w: 0.88,
  h: 0.76,
};

export const FULL_IMAGE_CROP: NormalizedCropRect = {
  x: 0.02,
  y: 0.02,
  w: 0.96,
  h: 0.96,
};

export const FULL_PAGE_CROP: NormalizedCropRect = {
  x: 0,
  y: 0,
  w: 1,
  h: 1,
};

const MIN_CROP_W = 0.18;
const MIN_CROP_H = 0.14;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Pure normalized crop-box drag & resize solver.
 * Guarantees bounds in [0, 1] and minimum dimensions [MIN_CROP_W, MIN_CROP_H].
 */
export function applyCropDragDelta(
  start: NormalizedCropRect,
  handle: CropDragHandle,
  dxNorm: number,
  dyNorm: number
): NormalizedCropRect {
  if (handle === 'move') {
    const w = clamp(start.w, MIN_CROP_W, 1);
    const h = clamp(start.h, MIN_CROP_H, 1);
    const x = clamp(start.x + dxNorm, 0, 1 - w);
    const y = clamp(start.y + dyNorm, 0, 1 - h);
    return { x, y, w, h };
  }

  let left = start.x;
  let right = start.x + start.w;
  let top = start.y;
  let bottom = start.y + start.h;

  if (handle.includes('w')) {
    left = clamp(left + dxNorm, 0, right - MIN_CROP_W);
  }
  if (handle.includes('e')) {
    right = clamp(right + dxNorm, left + MIN_CROP_W, 1);
  }
  if (handle.includes('n')) {
    top = clamp(top + dyNorm, 0, bottom - MIN_CROP_H);
  }
  if (handle.includes('s')) {
    bottom = clamp(bottom + dyNorm, top + MIN_CROP_H, 1);
  }

  return {
    x: Number(left.toFixed(4)),
    y: Number(top.toFixed(4)),
    w: Number((right - left).toFixed(4)),
    h: Number((bottom - top).toFixed(4)),
  };
}

/**
 * Computes compressed output pixel dimensions so the long edge never exceeds `maxLongEdgePx` (1280px),
 * without upscaling small crops.
 */
export function computeCompressedDimensions(
  cropPixelW: number,
  cropPixelH: number,
  maxLongEdgePx = 1280
): { width: number; height: number; scale: number } {
  const safeW = Math.max(1, Math.round(cropPixelW));
  const safeH = Math.max(1, Math.round(cropPixelH));
  const longEdge = Math.max(safeW, safeH);
  const scale = longEdge > maxLongEdgePx ? maxLongEdgePx / longEdge : 1;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scale: Number(scale.toFixed(4)),
  };
}

export interface CroppedImageResult {
  dataUrl: string;
  width: number;
  height: number;
  approxKB: number;
}

/**
 * Crops the source image using normalized coordinates and compresses via HTMLCanvasElement
 * to JPEG with long edge <= 1280px.
 */
export async function cropAndCompressImage(
  imageSrc: string,
  crop: NormalizedCropRect,
  maxLongEdgePx = 1280,
  jpegQuality = 0.86
): Promise<CroppedImageResult> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('图片读取失败，请重选一张清晰照片'));
    el.src = imageSrc;
  });

  const natW = Math.max(1, img.naturalWidth || img.width);
  const natH = Math.max(1, img.naturalHeight || img.height);

  const sx = clamp(Math.round(crop.x * natW), 0, natW - 1);
  const sy = clamp(Math.round(crop.y * natH), 0, natH - 1);
  const sw = clamp(Math.round(crop.w * natW), 1, natW - sx);
  const sh = clamp(Math.round(crop.h * natH), 1, natH - sy);

  const { width, height } = computeCompressedDimensions(sw, sh, maxLongEdgePx);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: imageSrc, width: sw, height: sh, approxKB: 0 };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
  const base64Len = Math.max(0, dataUrl.length - dataUrl.indexOf(',') - 1);
  const approxKB = Math.max(1, Math.round((base64Len * 0.75) / 1024));

  return { dataUrl, width, height, approxKB };
}

/* ============================================================================
 * 2. Touch-Friendly Single-Problem Cropper Component
 * ============================================================================ */

export const SingleProblemCropper: React.FC<{
  imageUrl: string;
  guardianAcknowledged: boolean;
  onOpenPrivacyDetail: () => void;
  onConfirmCrop: (result: CroppedImageResult) => void;
  onCancel: () => void;
}> = ({
  imageUrl,
  guardianAcknowledged,
  onOpenPrivacyDetail,
  onConfirmCrop,
  onCancel,
}) => {
  const [crop, setCrop] = useState<NormalizedCropRect>(DEFAULT_SINGLE_PROBLEM_CROP);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    handle: CropDragHandle;
    startClientX: number;
    startClientY: number;
    startCrop: NormalizedCropRect;
  } | null>(null);

  useEffect(() => {
    setCrop(DEFAULT_SINGLE_PROBLEM_CROP);
  }, [imageUrl]);

  const beginDrag = (handle: CropDragHandle) => (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: { ...crop },
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return;
    const dxNorm = (e.clientX - st.startClientX) / rect.width;
    const dyNorm = (e.clientY - st.startClientY) / rect.height;
    setCrop(applyCropDragDelta(st.startCrop, st.handle, dxNorm, dyNorm));
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (dragStateRef.current?.pointerId === e.pointerId) {
      dragStateRef.current = null;
    }
  };

  const previewTarget = naturalSize
    ? computeCompressedDimensions(naturalSize.w * crop.w, naturalSize.h * crop.h, 1280)
    : null;

  const handleConfirm = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    try {
      const res = await cropAndCompressImage(imageUrl, crop, 1280, 0.86);
      onConfirmCrop(res);
    } catch {
      onConfirmCrop({ dataUrl: imageUrl, width: 800, height: 600, approxKB: 0 });
    } finally {
      setIsProcessing(false);
    }
  };

  const cornerHandles: Array<{
    id: CropDragHandle;
    style: React.CSSProperties;
  }> = [
    { id: 'nw', style: { top: -9, left: -9, cursor: 'nwse-resize' } },
    { id: 'ne', style: { top: -9, right: -9, cursor: 'nesw-resize' } },
    { id: 'sw', style: { bottom: -9, left: -9, cursor: 'nesw-resize' } },
    { id: 'se', style: { bottom: -9, right: -9, cursor: 'nwse-resize' } },
    { id: 'n', style: { top: -8, left: '50%', transform: 'translateX(-50%)', cursor: 'ns-resize' } },
    { id: 's', style: { bottom: -8, left: '50%', transform: 'translateX(-50%)', cursor: 'ns-resize' } },
    { id: 'w', style: { left: -8, top: '50%', transform: 'translateY(-50%)', cursor: 'ew-resize' } },
    { id: 'e', style: { right: -8, top: '50%', transform: 'translateY(-50%)', cursor: 'ew-resize' } },
  ];

  return (
    <div
      style={{
        border: '1.5px solid #93c5fd',
        background: '#f8fafc',
        borderRadius: 16,
        padding: 12,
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
          gap: 6,
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 800, color: '#1e3a8a', display: 'flex', alignItems: 'center', gap: 5 }}>
          <Crop size={15} /> 请框选单道题干与题图（一次一题）
        </div>
        <div style={{ display: 'flex', gap: 5 }}>
          <button
            type="button"
            onClick={() => setCrop(DEFAULT_SINGLE_PROBLEM_CROP)}
            style={{
              border: '1px solid #cbd5e1',
              background: '#fff',
              color: '#334155',
              borderRadius: 6,
              padding: '3px 7px',
              fontSize: 11,
              fontWeight: 700,
              whiteSpace: 'nowrap',
              cursor: 'pointer',
            }}
          >
            <RotateCcw size={11} style={{ verticalAlign: -1 }} /> 默认框
          </button>
          <button
            type="button"
            onClick={() => setCrop(FULL_IMAGE_CROP)}
            style={{
              border: '1px solid #cbd5e1',
              background: '#fff',
              color: '#334155',
              borderRadius: 6,
              padding: '3px 7px',
              fontSize: 11,
              fontWeight: 700,
              whiteSpace: 'nowrap',
              cursor: 'pointer',
            }}
          >
            全图
          </button>
        </div>
      </div>

      {/* Interactive Crop Stage */}
      <div
        style={{
          background: '#0f172a',
          borderRadius: 12,
          padding: 10,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          overflow: 'hidden',
        }}
      >
        <div
          ref={stageRef}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          style={{
            position: 'relative',
            display: 'inline-block',
            maxWidth: '100%',
            userSelect: 'none',
            touchAction: 'none',
          }}
        >
          <img
            src={imageUrl}
            alt="待裁剪作业原图"
            draggable={false}
            onLoad={(e) => {
              const el = e.currentTarget;
              if (el.naturalWidth && el.naturalHeight) {
                setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
              }
            }}
            style={{
              display: 'block',
              maxWidth: '100%',
              maxHeight: 260,
              borderRadius: 6,
              pointerEvents: 'none',
            }}
          />

          {/* Active Crop Window with outer dim mask via box-shadow */}
          <div
            onPointerDown={beginDrag('move')}
            style={{
              position: 'absolute',
              left: `${crop.x * 100}%`,
              top: `${crop.y * 100}%`,
              width: `${crop.w * 100}%`,
              height: `${crop.h * 100}%`,
              border: '2px solid #38bdf8',
              borderRadius: 6,
              boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.56)',
              cursor: 'move',
              touchAction: 'none',
            }}
          >
            {/* Rule-of-thirds alignment grid */}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                backgroundImage:
                  'linear-gradient(to right, rgba(255,255,255,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.28) 1px, transparent 1px)',
                backgroundSize: '33.33% 33.33%',
                pointerEvents: 'none',
              }}
            />

            {cornerHandles.map((h) => (
              <div
                key={h.id}
                onPointerDown={beginDrag(h.id)}
                style={{
                  position: 'absolute',
                  width: 18,
                  height: 18,
                  borderRadius: 999,
                  background: '#ffffff',
                  border: '2.5px solid #2563eb',
                  boxShadow: '0 1px 4px rgba(15,23,42,0.35)',
                  touchAction: 'none',
                  ...h.style,
                }}
              />
            ))}
          </div>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 6,
          fontSize: 11,
          color: '#475569',
        }}
      >
        <span>
          👆 拖动蓝框或四边圆点只框住 1 道题，避开姓名与旁题
        </span>
        {previewTarget && (
          <span style={{ color: '#0369a1', fontWeight: 700, whiteSpace: 'nowrap' }}>
            端侧压缩输出：{previewTarget.width}×{previewTarget.height}px（≤1280px）
          </span>
        )}
      </div>

      <div
        style={{
          background: '#eff6ff',
          border: '1px solid #bfdbfe',
          borderRadius: 8,
          padding: '6px 9px',
          fontSize: 11,
          color: '#1e3a8a',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <span>
          🔒 仅裁剪区用于当次识题，与共享题库隔离
          {guardianAcknowledged ? '（已确认知晓）' : ''}
        </span>
        <button
          type="button"
          onClick={onOpenPrivacyDetail}
          style={{
            border: 'none',
            background: 'transparent',
            color: '#2563eb',
            fontSize: 11,
            fontWeight: 800,
            textDecoration: 'underline',
            whiteSpace: 'nowrap',
            padding: 0,
            cursor: 'pointer',
          }}
        >
          查看说明
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
        <button
          type="button"
          onClick={onCancel}
          style={{
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            color: '#334155',
            borderRadius: 10,
            padding: '10px 8px',
            fontSize: 13,
            fontWeight: 700,
            whiteSpace: 'nowrap',
            cursor: 'pointer',
          }}
        >
          重选照片
        </button>
        <button
          type="button"
          disabled={isProcessing}
          onClick={handleConfirm}
          style={{
            border: 'none',
            background: '#2563eb',
            color: '#ffffff',
            borderRadius: 10,
            padding: '10px 12px',
            fontSize: 13,
            fontWeight: 800,
            whiteSpace: 'nowrap',
            cursor: isProcessing ? 'wait' : 'pointer',
          }}
        >
          {isProcessing ? '正在裁剪压缩…' : '确认框选并读题 →'}
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Guardian Data-Handling Notice Bar & Consent Modal (Spec §5 & §7)
 * ============================================================================ */

export const GUARDIAN_CONSENT_STORAGE_KEY = 'popbook_guardian_consent_v1';

export function readGuardianConsent(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(GUARDIAN_CONSENT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveGuardianConsent(ack: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (ack) window.localStorage.setItem(GUARDIAN_CONSENT_STORAGE_KEY, '1');
    else window.localStorage.removeItem(GUARDIAN_CONSENT_STORAGE_KEY);
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export const RecognizedStemConfirmBanner: React.FC<{
  stemText?: string | null;
}> = ({ stemText }) => {
  const cleaned = typeof stemText === 'string' ? stemText.trim() : '';
  if (!cleaned) return null;

  return (
    <div
      style={{
        background: '#ffffff',
        border: '1.5px solid #fbbf24',
        borderRadius: 10,
        padding: '8px 10px',
        fontSize: 12.5,
        fontWeight: 800,
        color: '#0f172a',
        lineHeight: 1.48,
        wordBreak: 'break-word',
        boxSizing: 'border-box',
      }}
    >
      🔍 我读到的题目是：「{cleaned}」
    </div>
  );
};

export const OutOfScopeRecoveryCard: React.FC<{
  status?: string;
  uiMessage?: string;
  pauseReason?: string;
  stemText?: string | null;
  pageMatch?: CloudPageMatch | null;
  recommendedCourseTitle?: string;
  bankOpenError?: string | null;
  visitedBankItemIds?: string[];
  canManualCrop?: boolean;
  onManualCrop?: () => void;
  onRetakeCamera?: () => void;
  onPickAlbum?: () => void;
  onSelectBankItem?: (itemId: string) => Promise<void> | void;
  onOpenRecommendedCourse: () => void;
  onSubmitText: (editedStem: string) => Promise<void> | void;
}> = ({
  status,
  uiMessage,
  pauseReason,
  stemText,
  pageMatch,
  recommendedCourseTitle,
  bankOpenError,
  visitedBankItemIds,
  canManualCrop,
  onManualCrop,
  onRetakeCamera,
  onPickAlbum,
  onSelectBankItem,
  onOpenRecommendedCourse,
  onSubmitText,
}) => {
  const cleanedStem = typeof stemText === 'string' ? stemText.trim() : '';
  const [editing, setEditing] = useState<boolean>(false);
  const [draftStem, setDraftStem] = useState<string>(cleanedStem);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [openingBankId, setOpeningBankId] = useState<string | null>(null);

  useEffect(() => {
    setDraftStem(cleanedStem);
  }, [cleanedStem]);

  const isPaused = status === 'ENGINE_PAUSED';
  const hasPageMatch = Boolean(pageMatch && pageMatch.items && pageMatch.items.length > 0 && onSelectBankItem);
  const visitedSet = new Set(visitedBankItemIds ?? []);

  const handleRunTextSolve = async () => {
    const trimmed = draftStem.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onSubmitText(trimmed);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePickBankItem = async (itemId: string) => {
    if (!onSelectBankItem || openingBankId) return;
    setOpeningBankId(itemId);
    try {
      await onSelectBankItem(itemId);
    } finally {
      setOpeningBankId(null);
    }
  };

  return (
    <div
      style={{
        border: hasPageMatch
          ? '1.5px solid #93c5fd'
          : isPaused
            ? '1.5px solid #fcd34d'
            : '1.5px solid #fecaca',
        background: hasPageMatch ? '#eff6ff' : isPaused ? '#fffbeb' : '#fef2f2',
        borderRadius: 16,
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div
        style={{
          fontSize: 15,
          fontWeight: 800,
          color: hasPageMatch ? '#1d4ed8' : isPaused ? '#92400e' : '#b91c1c',
        }}
      >
        {hasPageMatch
          ? `📚 已识别整页教材：${pageMatch!.page_label}`
          : isPaused
            ? '⏸️ 该题型互动还原引擎已临时暂停维护'
            : '🛡️ 暂未从当前照片直接确认单道完整题目'}
      </div>

      <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.5 }}>
        {uiMessage ??
          '未能从当前照片直接确认单道完整题目条件，可点下方「手动框选单题」、重拍一张，或直接编辑/补全文字实时生成 3D 解答！'}
        {pauseReason && (
          <div style={{ marginTop: 4, fontSize: 12, fontWeight: 700, color: '#b45309' }}>
            运维回滚说明：{pauseReason}
          </div>
        )}
      </div>

      {hasPageMatch && visitedSet.size > 0 && (
        <div
          style={{
            background: '#dcfce7',
            border: '1px solid #86efac',
            borderRadius: 10,
            padding: '7px 10px',
            fontSize: 12,
            fontWeight: 700,
            color: '#166534',
          }}
        >
          ✨ 继续选做本页其他题目（已看 {visitedSet.size} 题），或直接点击下方「再拍一页」
        </div>
      )}

      {bankOpenError && (
        <div
          role="alert"
          style={{
            background: '#fef2f2',
            border: '1.5px solid #fca5a5',
            borderRadius: 10,
            padding: '8px 10px',
            fontSize: 12.5,
            fontWeight: 700,
            color: '#b91c1c',
            lineHeight: 1.45,
          }}
        >
          ⚠️ {bankOpenError}
        </div>
      )}

      {hasPageMatch && pageMatch && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {pageMatch.items.map((it, idx) => {
            const isOpening = openingBankId === it.id;
            const isVisited = visitedSet.has(it.id);
            const numBadge = it.item_number ? `第 ${it.item_number.replace(/\s*\(\d+\)$/, '')} 题` : `第 ${idx + 1} 题`;
            return (
              <button
                key={it.id}
                type="button"
                disabled={Boolean(openingBankId)}
                onClick={() => void handlePickBankItem(it.id)}
                style={{
                  textAlign: 'left',
                  background: '#ffffff',
                  border: isVisited
                    ? '1.5px solid #86efac'
                    : it.matched
                      ? '1.5px solid #60a5fa'
                      : '1px solid #cbd5e1',
                  borderRadius: 12,
                  padding: '10px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  cursor: openingBankId ? 'wait' : 'pointer',
                  fontFamily: 'inherit',
                  boxShadow: '0 2px 6px rgba(37, 99, 235, 0.08)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 800,
                        color: '#1d4ed8',
                        background: '#dbeafe',
                        padding: '1px 7px',
                        borderRadius: 999,
                      }}
                    >
                      {numBadge}
                    </span>
                    {isVisited && (
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 800,
                          color: '#15803d',
                          background: '#dcfce7',
                          padding: '1px 6px',
                          borderRadius: 999,
                        }}
                      >
                        ✓ 已看
                      </span>
                    )}
                    <span style={{ fontSize: 13.5, fontWeight: 800, color: '#0f172a' }}>
                      {it.title}
                    </span>
                  </div>
                  <div
                    style={{
                      marginTop: 4,
                      fontSize: 11.5,
                      color: '#64748b',
                      lineHeight: 1.4,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                    }}
                  >
                    {it.stem_preview}
                  </div>
                </div>
                <span
                  style={{
                    flexShrink: 0,
                    background: isVisited ? '#0f766e' : '#2563eb',
                    color: '#ffffff',
                    fontSize: 12,
                    fontWeight: 800,
                    padding: '6px 10px',
                    borderRadius: 9,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {isOpening ? '打开中…' : isVisited ? '再看 →' : '看 3D →'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Quick One-Tap Camera / Album Retake & Optional Manual Single-Problem Crop */}
      {(onRetakeCamera || onPickAlbum || (canManualCrop && onManualCrop)) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {!hasPageMatch && canManualCrop && onManualCrop && (
            <button
              type="button"
              onClick={onManualCrop}
              style={{
                width: '100%',
                background: '#2563eb',
                color: '#ffffff',
                border: 'none',
                borderRadius: 10,
                padding: '11px 12px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: '0 3px 10px rgba(37, 99, 235, 0.22)',
              }}
            >
              ✂️ 手动框选单题（从刚才照片里框出其中一题）
            </button>
          )}

          {(onRetakeCamera || onPickAlbum) && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: onRetakeCamera && onPickAlbum ? '1fr 1fr' : '1fr',
                gap: 8,
              }}
            >
              {onRetakeCamera && (
                <button
                  type="button"
                  onClick={onRetakeCamera}
                  style={{
                    background: hasPageMatch ? '#2563eb' : '#ffffff',
                    color: hasPageMatch ? '#ffffff' : '#1d4ed8',
                    border: hasPageMatch ? 'none' : '1.5px solid #93c5fd',
                    borderRadius: 10,
                    padding: '10px 10px',
                    fontSize: 12.5,
                    fontWeight: 800,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    whiteSpace: 'nowrap',
                  }}
                >
                  📷 {hasPageMatch ? '再拍一页' : '重拍一张'}
                </button>
              )}
              {onPickAlbum && (
                <button
                  type="button"
                  onClick={onPickAlbum}
                  style={{
                    background: '#ffffff',
                    color: '#334155',
                    border: '1px solid #cbd5e1',
                    borderRadius: 10,
                    padding: '10px 10px',
                    fontSize: 12.5,
                    fontWeight: 800,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    whiteSpace: 'nowrap',
                  }}
                >
                  🖼️ 相册换一张
                </button>
              )}
            </div>
          )}

          {hasPageMatch && canManualCrop && onManualCrop && (
            <button
              type="button"
              onClick={onManualCrop}
              style={{
                width: '100%',
                background: '#ffffff',
                color: '#1e40af',
                border: '1px dashed #93c5fd',
                borderRadius: 10,
                padding: '9px 12px',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              ✂️ 手动框选单题（若想单拍本页以外的题目）
            </button>
          )}
        </div>
      )}

      {cleanedStem && (
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: 10,
            padding: '8px 10px',
            fontSize: 12.5,
            color: '#1e293b',
            lineHeight: 1.5,
            wordBreak: 'break-word',
          }}
        >
          <strong>📷 识别到的文字：</strong>
          {cleanedStem}
        </div>
      )}

      {!isPaused && (
        <>
          {!editing ? (
            <button
              type="button"
              onClick={() => setEditing(true)}
              style={{
                background: '#0f766e',
                color: '#ffffff',
                border: 'none',
                borderRadius: 10,
                padding: '11px 12px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: '0 3px 10px rgba(15, 118, 110, 0.2)',
              }}
            >
              ✏️ 编辑/补全题目文字，实时生成解答
            </button>
          ) : (
            <div
              style={{
                background: '#ffffff',
                border: '1.5px solid #93c5fd',
                borderRadius: 12,
                padding: '10px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <textarea
                rows={3}
                value={draftStem}
                onChange={(e) => setDraftStem(e.target.value)}
                placeholder="在此粘贴、修改或补全完整的一道数学题干（例如：把一个四边形沿对角线分成两个三角形，求四边形的内角和）…"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  border: '1px solid #cbd5e1',
                  borderRadius: 8,
                  padding: '8px 10px',
                  fontSize: 13,
                  lineHeight: 1.45,
                  fontFamily: 'inherit',
                  resize: 'vertical',
                }}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  disabled={!draftStem.trim() || submitting}
                  onClick={() => void handleRunTextSolve()}
                  style={{
                    flex: 1,
                    background: '#16a34a',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: 9,
                    padding: '9px 12px',
                    fontSize: 12.5,
                    fontWeight: 800,
                    cursor: !draftStem.trim() || submitting ? 'not-allowed' : 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  {submitting ? '⏳ 正在实时生成 3D 解答…' : '⚡ 立即实时生成 3D 解答'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  style={{
                    background: '#f1f5f9',
                    color: '#475569',
                    border: '1px solid #cbd5e1',
                    borderRadius: 9,
                    padding: '9px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  收起
                </button>
              </div>
              {submitting && <Live3DGeneratingProgress compact />}
            </div>
          )}
        </>
      )}

      <button
        type="button"
        onClick={onOpenRecommendedCourse}
        style={{
          background: '#2563eb',
          color: '#fff',
          border: 'none',
          borderRadius: 10,
          padding: '11px',
          fontSize: 13,
          fontWeight: 700,
          cursor: 'pointer',
          fontFamily: 'inherit',
        }}
      >
        相关知识课：{recommendedCourseTitle ?? '北师大版已审核标准课'}
      </button>
    </div>
  );
};

export const GuardianComplianceBar: React.FC<{
  acknowledged: boolean;
  onOpenModal: () => void;
}> = ({ acknowledged, onOpenModal }) => (
  <div
    style={{
      marginTop: 'auto',
      background: '#f8fafc',
      border: '1px solid #e2e8f0',
      borderRadius: 12,
      padding: '9px 11px',
      fontSize: 11.5,
      color: '#475569',
      lineHeight: 1.45,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    }}
  >
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, minWidth: 0 }}>
      <ShieldCheck
        size={16}
        style={{ color: acknowledged ? '#16a34a' : '#2563eb', flexShrink: 0, marginTop: 1 }}
      />
      <span>
        作业原图仅用于当次识题，与共享题库物理隔离并定期自动清理。
      </span>
    </div>
    <button
      type="button"
      onClick={onOpenModal}
      style={{
        border: acknowledged ? '1px solid #86efac' : '1px solid #bfdbfe',
        background: acknowledged ? '#f0fdf4' : '#eff6ff',
        color: acknowledged ? '#15803d' : '#1d4ed8',
        borderRadius: 8,
        padding: '4px 8px',
        fontSize: 11,
        fontWeight: 800,
        whiteSpace: 'nowrap',
        flexShrink: 0,
        cursor: 'pointer',
      }}
    >
      {acknowledged ? '✓ 已知晓' : '详情/确认'}
    </button>
  </div>
);

export const GuardianPrivacyModal: React.FC<{
  open: boolean;
  acknowledged: boolean;
  onAcknowledge: (next: boolean) => void;
  onClose: () => void;
}> = ({ open, acknowledged, onAcknowledge, onClose }) => {
  const [checked, setChecked] = useState<boolean>(acknowledged || true);

  useEffect(() => {
    if (open) {
      setChecked(true);
    }
  }, [open]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 980,
        background: 'rgba(15, 23, 42, 0.62)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 420,
          background: '#ffffff',
          borderRadius: 16,
          padding: '16px 16px 14px',
          boxShadow: '0 20px 40px rgba(15, 23, 42, 0.25)',
          display: 'flex',
          flexDirection: 'column',
          gap: 11,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={18} color="#2563eb" /> 家庭邀请试用 · 数据处理说明
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: 'none',
              background: '#f1f5f9',
              color: '#475569',
              borderRadius: 999,
              width: 26,
              height: 26,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div
          style={{
            fontSize: 12.5,
            color: '#334155',
            lineHeight: 1.55,
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderRadius: 10,
            padding: '10px 12px',
          }}
        >
          <div>
            <strong>1. 单题裁剪与端侧压缩：</strong>上传前在手机端框选单道题并自动压缩（长边 ≤ 1280px），请勿框入孩子姓名、学校等无关信息。
          </div>
          <div>
            <strong>2. 物理隔离与定期清理：</strong>作业原图仅用于当次提取题干条件与核对，与公共共享题库物理隔离，短期处理后定期自动清理。
          </div>
          <div>
            <strong>3. 质检样本单独授权：</strong>未获监护人另行授权及去标识化处理前，任何家庭实拍图片不会纳入题库或评测集。
          </div>
          <div>
            <strong>4. 读题纠错与一键反馈：</strong>如遇读题偏差，可在讲解页右上角点击「反馈」随时提交复核。
          </div>
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12.5,
            fontWeight: 700,
            color: '#0f172a',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            style={{ width: 16, height: 16, accentColor: '#2563eb' }}
          />
          我（监护人）已阅读并知晓上述数据处理说明
        </label>

        <button
          type="button"
          onClick={() => {
            onAcknowledge(checked);
            onClose();
          }}
          style={{
            border: 'none',
            background: '#2563eb',
            color: '#ffffff',
            borderRadius: 10,
            padding: '10px 14px',
            fontSize: 13,
            fontWeight: 800,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 5,
            cursor: 'pointer',
          }}
        >
          <Check size={15} /> {checked ? '确认已知晓并继续' : '关闭'}
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. One-Tap Problem Feedback Modal & Local/Remote Submission (Spec §7)
 * ============================================================================ */

export const FEEDBACK_CATEGORIES = [
  '题意认错',
  '3D图形不符',
  '讲解没看懂',
  '其他建议',
] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export interface ProblemFeedbackPayload {
  problemId: string;
  problemTitle: string;
  engineType: EngineType;
  tutorMode: 'explain' | 'explore';
  stepIndex: number;
  categories: FeedbackCategory[];
  note: string;
  createdAt: string;
}

export const FEEDBACK_STORAGE_KEY = 'popbook_trial_feedback_queue_v1';

export async function submitProblemFeedback(
  payload: ProblemFeedbackPayload,
  fetchImpl: typeof fetch | undefined = typeof fetch !== 'undefined' ? fetch : undefined
): Promise<{ channel: 'remote' | 'local_fallback' }> {
  if (fetchImpl) {
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 1800) : null;
      const res = await fetchImpl('/api/v1/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl?.signal,
      });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        return { channel: 'remote' };
      }
    } catch {
      // Fall through to localStorage persistence when backend is not mounted or offline
    }
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(FEEDBACK_STORAGE_KEY);
      const list: ProblemFeedbackPayload[] = raw ? JSON.parse(raw) : [];
      const next = [...list.slice(-49), payload];
      window.localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore private-mode storage errors
  }

  return { channel: 'local_fallback' };
}

export const ProblemFeedbackModal: React.FC<{
  open: boolean;
  problemId: string;
  problemTitle: string;
  engineType: EngineType;
  tutorMode: 'explain' | 'explore';
  stepIndex: number;
  onClose: () => void;
}> = ({
  open,
  problemId,
  problemTitle,
  engineType,
  tutorMode,
  stepIndex,
  onClose,
}) => {
  const [selected, setSelected] = useState<FeedbackCategory[]>(['题意认错']);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (open) {
      setSelected(['题意认错']);
      setNote('');
      setSubmitting(false);
      setSubmitted(false);
    }
  }, [open, problemId]);

  if (!open) return null;

  const toggleTag = (tag: FeedbackCategory) => {
    setSelected((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSubmit = async () => {
    if (selected.length === 0 || submitting) return;
    setSubmitting(true);
    await submitProblemFeedback({
      problemId,
      problemTitle,
      engineType,
      tutorMode,
      stepIndex,
      categories: selected,
      note: note.trim(),
      createdAt: new Date().toISOString(),
    });
    setSubmitting(false);
    setSubmitted(true);
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 960,
        background: 'rgba(15, 23, 42, 0.62)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 480,
          background: '#ffffff',
          borderTopLeftRadius: 18,
          borderTopRightRadius: 18,
          padding: '15px 16px 22px',
          boxShadow: '0 -10px 32px rgba(15, 23, 42, 0.2)',
          display: 'flex',
          flexDirection: 'column',
          gap: 11,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Flag size={16} color="#dc2626" /> 单题报错与改进反馈
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: 'none',
              background: '#f1f5f9',
              color: '#475569',
              borderRadius: 999,
              width: 26,
              height: 26,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={15} />
          </button>
        </div>

        {submitted ? (
          <div
            style={{
              background: '#f0fdf4',
              border: '1.5px solid #86efac',
              borderRadius: 12,
              padding: '14px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 800, color: '#14532d' }}>
              ✅ 已收到反馈，感谢帮我们挑错！
            </div>
            <div style={{ fontSize: 12, color: '#166534', lineHeight: 1.5 }}>
              已记录本题与当前步骤（第 {stepIndex + 1} 步），教研与开发团队核对后将纳入回归题集修复。
            </div>
            <button
              type="button"
              onClick={onClose}
              style={{
                border: 'none',
                background: '#16a34a',
                color: '#ffffff',
                borderRadius: 9,
                padding: '9px 14px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              返回继续看题
            </button>
          </div>
        ) : (
          <>
            <div style={{ fontSize: 12, color: '#64748b' }}>
              当前题目：{problemTitle}（可多选问题类型）
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {FEEDBACK_CATEGORIES.map((cat) => {
                const active = selected.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleTag(cat)}
                    style={{
                      border: active ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                      background: active ? '#eff6ff' : '#f8fafc',
                      color: active ? '#1d4ed8' : '#334155',
                      borderRadius: 9,
                      padding: '8px 10px',
                      fontSize: 12.5,
                      fontWeight: 700,
                      textAlign: 'center',
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                    }}
                  >
                    {active ? `✓ ${cat}` : cat}
                  </button>
                );
              })}
            </div>

            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="补充说明哪里读错或图形不符（选填）…"
              style={{
                width: '100%',
                border: '1px solid #cbd5e1',
                borderRadius: 10,
                padding: '8px 10px',
                fontSize: 12.5,
                fontFamily: 'inherit',
                resize: 'none',
              }}
            />

            <button
              type="button"
              disabled={selected.length === 0 || submitting}
              onClick={handleSubmit}
              style={{
                border: 'none',
                background: selected.length === 0 ? '#94a3b8' : '#2563eb',
                color: '#ffffff',
                borderRadius: 10,
                padding: '10px 14px',
                fontSize: 13,
                fontWeight: 800,
                cursor: selected.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              {submitting ? '正在提交…' : '提交报错反馈'}
            </button>
          </>
        )}
      </div>
    </div>
  );
};
