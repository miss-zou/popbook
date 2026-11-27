import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export interface SpriteBadgeProps {
  text: string;
  subText?: string;
  position?: [number, number, number];
  variant?: 'pill' | 'circle';
  bgColor?: string;
  textColor?: string;
  borderColor?: string;
  subBgColor?: string;
  /** World height of the sprite (width is auto-computed from exact canvas aspect ratio) */
  worldHeight?: number;
  opacity?: number;
  renderOrder?: number;
}

const NOOP_RAYCAST = () => null;

export const SpriteBadge: React.FC<SpriteBadgeProps> = ({
  text,
  subText,
  position = [0, 0, 0],
  variant = 'pill',
  bgColor = '#ffffff',
  textColor = '#0f172a',
  borderColor = '#cbd5e1',
  subBgColor = '#334155',
  worldHeight = 0.28,
  opacity = 1,
  renderOrder = 25,
}) => {
  const { texture, aspect } = useMemo(() => {
    const dpr = 3;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;

    if (variant === 'circle') {
      const hasSub = Boolean(subText);
      const cw = 136 * dpr;
      const ch = (hasSub ? 156 : 116) * dpr;
      canvas.width = cw;
      canvas.height = ch;

      const cx = cw / 2;
      const cy = 54 * dpr;
      const r = 42 * dpr;

      // Soft drop shadow
      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.26)';
      ctx.shadowBlur = 8 * dpr;
      ctx.shadowOffsetY = 3 * dpr;

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = bgColor;
      ctx.fill();
      ctx.restore();

      // Circle border
      ctx.lineWidth = 5 * dpr;
      ctx.strokeStyle = borderColor;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      // Main face digit
      ctx.fillStyle = textColor;
      ctx.font = `900 ${46 * dpr}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx, cy + 2 * dpr);

      // Optional sub-pill below circle
      if (subText) {
        ctx.font = `800 ${24 * dpr}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
        const tw = ctx.measureText(subText).width;
        const pw = Math.max(68 * dpr, tw + 24 * dpr);
        const ph = 34 * dpr;
        const px = cx - pw / 2;
        const py = 104 * dpr;

        drawRoundRect(ctx, px, py, pw, ph, ph / 2);
        ctx.fillStyle = subBgColor;
        ctx.fill();
        ctx.lineWidth = 2.5 * dpr;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(subText, cx, py + ph / 2 + 1 * dpr);
      }

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return { texture: tex, aspect: cw / ch };
    } else {
      // Pill variant
      const fontSize = 30 * dpr;
      const fontSpec = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
      ctx.font = fontSpec;
      const textW = ctx.measureText(text).width;

      const padX = 22 * dpr;
      const pillH = 54 * dpr;
      const pillW = Math.max(72 * dpr, Math.ceil(textW + padX * 2));
      const margin = 8 * dpr;

      canvas.width = pillW + margin * 2;
      canvas.height = pillH + margin * 2;

      const c2 = canvas.getContext('2d')!;
      c2.save();
      c2.shadowColor = 'rgba(15, 23, 42, 0.2)';
      c2.shadowBlur = 6 * dpr;
      c2.shadowOffsetY = 2 * dpr;
      drawRoundRect(c2, margin, margin, pillW, pillH, pillH / 2);
      c2.fillStyle = bgColor;
      c2.fill();
      c2.restore();

      if (borderColor && borderColor !== 'none') {
        c2.lineWidth = 3 * dpr;
        c2.strokeStyle = borderColor;
        drawRoundRect(c2, margin, margin, pillW, pillH, pillH / 2);
        c2.stroke();
      }

      c2.fillStyle = textColor;
      c2.font = fontSpec;
      c2.textAlign = 'center';
      c2.textBaseline = 'middle';
      c2.fillText(text, canvas.width / 2, canvas.height / 2 + 1.5 * dpr);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return { texture: tex, aspect: canvas.width / canvas.height };
    }
  }, [text, subText, variant, bgColor, textColor, borderColor, subBgColor]);

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  return (
    <sprite
      position={position}
      scale={[worldHeight * aspect, worldHeight, 1]}
      renderOrder={renderOrder}
      raycast={NOOP_RAYCAST}
    >
      <spriteMaterial
        map={texture}
        transparent
        opacity={opacity}
        depthTest={false}
        depthWrite={false}
      />
    </sprite>
  );
};
