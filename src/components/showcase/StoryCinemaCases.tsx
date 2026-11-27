import React, { useCallback, useEffect, useRef, useState } from 'react';

/* ============================================================================
 * Shared 16:9 Micro-Cinema Player Shell (Timeline, 4-Act Pills, 1x/1.5x, WebM)
 * ============================================================================ */

export interface CinemaActSpec {
  id: number;
  label: string;
  startSec: number;
  endSec: number;
  subtitle: string;
}

interface CinemaShellProps {
  title: string;
  exportFilename: string;
  durationSec: number;
  acts: readonly CinemaActSpec[];
  drawFrame: (ctx: CanvasRenderingContext2D, tSec: number, act: CinemaActSpec, W: number, H: number) => void;
  testIdPrefix: string;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function lerpColor(c1: [number, number, number], c2: [number, number, number], t: number): string {
  const k = clamp01(t);
  return `rgb(${Math.round(c1[0] + (c2[0] - c1[0]) * k)}, ${Math.round(
    c1[1] + (c2[1] - c1[1]) * k
  )}, ${Math.round(c1[2] + (c2[2] - c1[2]) * k)})`;
}

function drawCinemaSubtitleBar(
  ctx: CanvasRenderingContext2D,
  act: CinemaActSpec,
  W: number,
  H: number
) {
  const barH = 54;
  const barY = H - barH - 12;
  const barX = 24;
  const barW = W - 48;

  ctx.save();
  rrect(ctx, barX, barY, barW, barH, 16);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Act pill on left
  rrect(ctx, barX + 12, barY + 12, 92, 30, 15);
  ctx.fillStyle = '#6366f1';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`第 ${act.id} 幕`, barX + 58, barY + 27);

  // Subtitle text
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 16.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(act.subtitle, barX + 118, barY + 27);
  ctx.restore();
}

const CinemaPlayerShell: React.FC<CinemaShellProps> = ({
  exportFilename,
  durationSec,
  acts,
  drawFrame,
  testIdPrefix,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<1 | 1.5>(1);
  const [currentSec, setCurrentSec] = useState<number>(0);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState<boolean>(false);

  const timeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(true);
  const speedRef = useRef<number>(1);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingRef = useRef<boolean>(false);

  isPlayingRef.current = isPlaying;
  speedRef.current = speed;

  const getActAt = useCallback(
    (t: number): CinemaActSpec => {
      for (let i = acts.length - 1; i >= 0; i -= 1) {
        if (t >= acts[i].startSec) return acts[i];
      }
      return acts[0];
    },
    [acts]
  );

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(durationSec, sec));
    timeRef.current = clamped;
    setCurrentSec(clamped);
  };

  const handleExportWebM = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (recordingRef.current) return;
    if (
      typeof MediaRecorder === 'undefined' ||
      typeof canvas.captureStream !== 'function'
    ) {
      setExportStatus('当前浏览器暂不支持 MediaRecorder 录屏导出（建议 Chrome/Edge 桌面端体验）');
      return;
    }

    try {
      const stream = canvas.captureStream(30);
      const preferredMime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(
        (m) => MediaRecorder.isTypeSupported(m)
      );
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime, videoBitsPerSecond: 2_500_000 })
        : new MediaRecorder(stream);

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        recordingRef.current = false;
        setIsRecording(false);
        recorderRef.current = null;
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: preferredMime || 'video/webm' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = exportFilename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          setExportStatus(`✅ 已导出 ${exportFilename}（${(blob.size / 1024).toFixed(0)} KB）`);
        }
      };

      recorderRef.current = recorder;
      recordingRef.current = true;
      setIsRecording(true);
      setExportStatus('🎬 正在从第 1 幕实时录制完整 WebM 短视频…');
      timeRef.current = 0;
      setCurrentSec(0);
      setSpeed(1);
      speedRef.current = 1;
      setIsPlaying(true);
      isPlayingRef.current = true;
      recorder.start(200);
    } catch {
      recordingRef.current = false;
      setIsRecording(false);
      setExportStatus('导出初始化失败，请重试或换用支持 WebM 的现代浏览器');
    }
  };

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore teardown error
        }
      }
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 960;
    const H = 540;
    let rafId = 0;
    let lastNow = performance.now();
    let lastUiSync = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      if (isPlayingRef.current) {
        let nextT = timeRef.current + dt * speedRef.current;
        if (nextT >= durationSec) {
          if (recordingRef.current && recorderRef.current && recorderRef.current.state === 'recording') {
            nextT = durationSec;
            timeRef.current = nextT;
            isPlayingRef.current = false;
            setIsPlaying(false);
            recorderRef.current.stop();
          } else {
            // Loop cleanly for continuous theater viewing
            nextT = 0;
            timeRef.current = 0;
          }
        } else {
          timeRef.current = nextT;
        }
      }

      if (now - lastUiSync > 80) {
        lastUiSync = now;
        setCurrentSec(timeRef.current);
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const act = getActAt(timeRef.current);
      drawFrame(ctx, timeRef.current, act, W, H);
      drawCinemaSubtitleBar(ctx, act, W, H);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [durationSec, drawFrame, getActAt]);

  const activeAct = getActAt(currentSec);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* 4-Act Interactive Chapter Strip */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {acts.map((act) => {
          const isCur = activeAct.id === act.id;
          return (
            <button
              key={act.id}
              type="button"
              data-testid={`${testIdPrefix}-act-${act.id}`}
              onClick={() => {
                seekTo(act.startSec + 0.02);
                setIsPlaying(true);
              }}
              style={{
                border: isCur ? '1.5px solid #4f46e5' : '1px solid #cbd5e1',
                background: isCur
                  ? 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)'
                  : '#ffffff',
                color: isCur ? '#ffffff' : '#334155',
                borderRadius: 10,
                padding: '6px 11px',
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: isCur ? '0 4px 12px rgba(79, 70, 229, 0.25)' : 'none',
              }}
            >
              第{act.id}幕 · {act.label}
            </button>
          );
        })}
      </div>

      {/* 16:9 Widescreen Cinema Stage */}
      <div
        style={{
          borderRadius: 16,
          overflow: 'hidden',
          border: '2px solid #818cf8',
          background: '#0f172a',
          boxShadow: '0 12px 30px rgba(49, 46, 129, 0.16)',
        }}
      >
        <canvas
          ref={canvasRef}
          data-testid={`${testIdPrefix}-canvas`}
          style={{
            width: '100%',
            aspectRatio: '16 / 9',
            display: 'block',
          }}
        />
      </div>

      {/* Scrubbable Timeline + Transport Controls + Speed + Export WebM */}
      <div
        style={{
          background: '#0f172a',
          color: '#f8fafc',
          borderRadius: 14,
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 800,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              color: '#a5b4fc',
              minWidth: 82,
            }}
          >
            {currentSec.toFixed(1)}s / {durationSec.toFixed(1)}s
          </span>
          <input
            type="range"
            aria-label="播放进度条"
            min={0}
            max={durationSec}
            step={0.05}
            value={currentSec}
            onChange={(e) => seekTo(Number(e.target.value))}
            style={{ flex: 1, accentColor: '#818cf8' }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid={`${testIdPrefix}-play-toggle`}
              onClick={() => setIsPlaying((p) => !p)}
              style={{
                border: 'none',
                background: '#6366f1',
                color: '#ffffff',
                borderRadius: 9,
                padding: '6px 13px',
                fontSize: 12.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {isPlaying ? '⏸ 暂停' : '▶ 播放'}
            </button>
            <button
              type="button"
              onClick={() => {
                seekTo(0);
                setIsPlaying(true);
              }}
              style={{
                border: '1px solid #475569',
                background: '#1e293b',
                color: '#e2e8f0',
                borderRadius: 9,
                padding: '6px 11px',
                fontSize: 12.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              ↺ 重播
            </button>
            <button
              type="button"
              data-testid={`${testIdPrefix}-speed-toggle`}
              onClick={() => setSpeed((s) => (s === 1 ? 1.5 : 1))}
              style={{
                border: '1px solid #6366f1',
                background: speed === 1.5 ? '#312e81' : '#1e293b',
                color: '#c7d2fe',
                borderRadius: 9,
                padding: '6px 11px',
                fontSize: 12.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              ⚡ {speed}x 倍速
            </button>
          </div>

          <button
            type="button"
            data-testid={`${testIdPrefix}-export-webm`}
            disabled={isRecording}
            onClick={handleExportWebM}
            style={{
              border: '1px solid #34d399',
              background: isRecording ? '#065f46' : 'rgba(16, 185, 129, 0.18)',
              color: '#a7f3d0',
              borderRadius: 9,
              padding: '6px 12px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: isRecording ? 'wait' : 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {isRecording ? '🔴 录制 WebM 中…' : '📥 导出 WebM 短视频'}
          </button>
        </div>

        {exportStatus && (
          <div style={{ fontSize: 11.5, color: '#fde68a', fontWeight: 700 }}>{exportStatus}</div>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * Case 3A: Classic Trap Word Problem — Snail Climbing 10m Well (13.0s, 4 Acts)
 * ============================================================================ */

const SNAIL_ACTS: readonly CinemaActSpec[] = [
  {
    id: 1,
    label: '误区提问',
    startSec: 0,
    endSec: 2.5,
    subtitle: '井深 10 米，白天爬 3 米、晚上滑 2 米：每天净爬 1 米，真的要 10 天吗？',
  },
  {
    id: 2,
    label: '前 7 天昼夜交替',
    startSec: 2.5,
    endSec: 7.5,
    subtitle: '前 7 天白天奋力爬 +3m、晚上打滑 -2m，标尺稳步推进到「第 7 天末：7 米」！',
  },
  {
    id: 3,
    label: '第 8 天白天冲顶！',
    startSec: 7.5,
    endSec: 10.5,
    subtitle: '第 8 天太阳升起！7m + 3m = 10m 直接翻出井口，爬出去就不再往下滑啦！',
  },
  {
    id: 4,
    label: '顿悟总结',
    startSec: 10.5,
    endSec: 13.0,
    subtitle: '公式秒懂：(10 - 3) ÷ (3 - 2) + 1 = 8 天！（千万别掉进 10 天的陷阱哦）',
  },
];

function drawCuteSnail(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  opts: {
    facingUp: boolean;
    sweating: boolean;
    cheering: boolean;
    time: number;
  }
) {
  ctx.save();
  ctx.translate(x, y);
  if (opts.facingUp && !opts.cheering) {
    ctx.rotate(-Math.PI / 2);
  }
  const bounce = opts.cheering ? Math.abs(Math.sin(opts.time * 9)) * 12 : 0;
  const sy = opts.cheering ? 1 + 0.1 * Math.sin(opts.time * 18) : 1;
  const sx = 1 / Math.sqrt(sy);
  ctx.translate(0, -bounce);
  ctx.scale(sx, sy);

  // Plump mint-cream body
  ctx.fillStyle = '#fde68a';
  ctx.strokeStyle = '#b45309';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.ellipse(2, 10, 26, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Golden spiral shell
  const shellGrad = ctx.createRadialGradient(-10, -8, 4, -6, -4, 22);
  shellGrad.addColorStop(0, '#fcd34d');
  shellGrad.addColorStop(0.65, '#f59e0b');
  shellGrad.addColorStop(1, '#b45309');
  ctx.fillStyle = shellGrad;
  ctx.beginPath();
  ctx.arc(-6, -4, 19, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Spiral line inside shell
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let a = 0; a < Math.PI * 3.6; a += 0.25) {
    const r = 1.6 * a;
    const px = -6 + Math.cos(a) * r;
    const py = -4 + Math.sin(a) * r;
    if (a === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();

  // Cute eye stalks
  const wiggle = Math.sin(opts.time * 6) * 2;
  ctx.strokeStyle = '#b45309';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(18, 2);
  ctx.lineTo(25 + wiggle * 0.4, -12);
  ctx.moveTo(22, 4);
  ctx.lineTo(32 - wiggle * 0.4, -9);
  ctx.stroke();

  // Eyes
  for (const [ex, ey] of [
    [25 + wiggle * 0.4, -14],
    [32 - wiggle * 0.4, -11],
  ]) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex, ey, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(ex + 1, ey, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Happy smile or worried mouth
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (opts.sweating) {
    ctx.arc(24, 12, 4, Math.PI * 1.1, Math.PI * 1.9);
  } else {
    ctx.arc(24, 9, 5, 0.15 * Math.PI, 0.85 * Math.PI);
  }
  ctx.stroke();

  // Sweat drop when slipping at night
  if (opts.sweating) {
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(14, -22);
    ctx.quadraticCurveTo(20, -13, 14, -10);
    ctx.quadraticCurveTo(8, -13, 14, -22);
    ctx.fill();
  }

  ctx.restore();
}

export const StoryCase3ASnailWell: React.FC = () => {
  const drawFrame = useCallback(
    (ctx: CanvasRenderingContext2D, tSec: number, _act: CinemaActSpec, W: number, H: number) => {
      // Compute snail meter height (0m .. 10m), day index (1..8), nightFactor (0=day, 1=night), sweating, cheering
      let heightM = 0;
      let dayNum = 1;
      let nightFactor = 0;
      let sweating = false;
      let cheering = false;
      let completedDays = 0;

      if (tSec < 2.5) {
        heightM = 0;
        dayNum = 1;
        nightFactor = 0;
      } else if (tSec < 7.5) {
        // 7 full days in 5.0 seconds
        const prog = ((tSec - 2.5) / 5.0) * 7;
        const dIdx = Math.min(6, Math.floor(prog));
        const frac = prog - dIdx;
        dayNum = dIdx + 1;
        completedDays = dIdx;
        if (frac < 0.56) {
          // Daytime climb +3m
          const u = frac / 0.56;
          heightM = dIdx + 3 * (u * u * (3 - 2 * u));
          nightFactor = Math.max(0, 1 - u * 4);
        } else {
          // Nighttime slip -2m
          const u = (frac - 0.56) / 0.44;
          heightM = dIdx + 3 - 2 * (u * u * (3 - 2 * u));
          nightFactor = Math.sin(u * Math.PI);
          sweating = true;
          if (u > 0.78) completedDays = dIdx + 1;
        }
      } else if (tSec < 10.5) {
        // Day 8 morning climb from 7m -> 10m and crest over well rim!
        dayNum = 8;
        completedDays = 7;
        nightFactor = 0;
        const u = clamp01((tSec - 7.5) / 1.55);
        const ease = u * u * (3 - 2 * u);
        heightM = 7 + 3 * ease;
        if (tSec >= 9.05) {
          cheering = true;
          heightM = 10;
        }
      } else {
        dayNum = 8;
        completedDays = 7;
        nightFactor = 0;
        heightM = 10;
        cheering = true;
      }

      // 1) Animated Day/Night Sky Gradient
      const skyTop = lerpColor([56, 189, 248], [15, 23, 42], nightFactor);
      const skyBot = lerpColor([254, 243, 199], [30, 58, 138], nightFactor);
      const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
      skyGrad.addColorStop(0, skyTop);
      skyGrad.addColorStop(1, skyBot);
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, W, H);

      // Stars at night
      if (nightFactor > 0.15) {
        ctx.fillStyle = `rgba(254, 249, 195, ${nightFactor * 0.9})`;
        const starCoords = [
          [90, 48], [180, 32], [310, 62], [440, 34], [610, 48], [760, 36], [860, 64],
        ];
        for (const [sx, sy] of starCoords) {
          ctx.beginPath();
          ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Sun / Moon orb
      const orbX = 820;
      const orbY = 72;
      if (nightFactor < 0.5) {
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(orbX, orbY, 32, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
        ctx.lineWidth = 4;
        for (let i = 0; i < 8; i += 1) {
          const a = (i * Math.PI) / 4 + tSec * 0.6;
          ctx.beginPath();
          ctx.moveTo(orbX + Math.cos(a) * 38, orbY + Math.sin(a) * 38);
          ctx.lineTo(orbX + Math.cos(a) * 48, orbY + Math.sin(a) * 48);
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(orbX, orbY, 28, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = skyTop;
        ctx.beginPath();
        ctx.arc(orbX + 12, orbY - 6, 24, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2) Ground & Brick Well Cross-Section (wellRimY = 128 -> wellBotY = 448 => 32px per meter!)
      const wellRimY = 128;
      const wellBotY = 448;
      const pxPerM = (wellBotY - wellRimY) / 10; // 32px/m
      const wellLeft = 170;
      const wellRight = 390;

      // Underground earth
      ctx.fillStyle = '#78350f';
      ctx.fillRect(0, wellRimY, W, H - wellRimY);

      // Lush grass strip along surface
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(0, wellRimY - 12, wellLeft - 14, 24);
      ctx.fillRect(wellRight + 14, wellRimY - 12, W - (wellRight + 14), 24);

      // Dark stone interior shaft
      const shaftGrad = ctx.createLinearGradient(wellLeft, 0, wellRight, 0);
      shaftGrad.addColorStop(0, '#1e293b');
      shaftGrad.addColorStop(0.5, '#334155');
      shaftGrad.addColorStop(1, '#1e293b');
      ctx.fillStyle = shaftGrad;
      ctx.fillRect(wellLeft, wellRimY, wellRight - wellLeft, wellBotY - wellRimY);

      // Stone masonry walls (left & right columns)
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(wellLeft - 24, wellRimY - 10, 24, wellBotY - wellRimY + 18);
      ctx.fillRect(wellRight, wellRimY - 10, 24, wellBotY - wellRimY + 18);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.5;
      for (let row = 0; row < 14; row += 1) {
        const by = wellRimY + row * 24;
        ctx.strokeRect(wellLeft - 24, by, 24, 24);
        ctx.strokeRect(wellRight, by, 24, 24);
      }

      // Well bottom water/stone floor
      ctx.fillStyle = '#64748b';
      ctx.fillRect(wellLeft - 24, wellBotY, wellRight - wellLeft + 48, 16);

      // 3) Crisp Height Ruler (`0m` .. `10m`) right beside the well
      const rulerX = 446;
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(rulerX, wellRimY);
      ctx.lineTo(rulerX, wellBotY);
      ctx.stroke();

      ctx.font = '800 13px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (let m = 0; m <= 10; m += 1) {
        const y = wellBotY - m * pxPerM;
        const isKey = m === 0 || m === 7 || m === 10;
        ctx.strokeStyle = isKey ? '#fbbf24' : '#e2e8f0';
        ctx.lineWidth = isKey ? 3 : 1.5;
        ctx.beginPath();
        ctx.moveTo(rulerX - 8, y);
        ctx.lineTo(rulerX + (isKey ? 14 : 8), y);
        ctx.stroke();

        ctx.fillStyle = isKey ? '#fde047' : '#f1f5f9';
        ctx.fillText(`${m}m`, rulerX + 18, y);

        // Historical milestone dots for completed days 1..7
        if (m >= 1 && m <= completedDays) {
          ctx.fillStyle = m === 7 ? '#fbbf24' : '#38bdf8';
          ctx.beginPath();
          ctx.arc(wellRight - 14, y, m === 7 ? 6 : 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4) Cute Animated Snail!
      const snailY = wellBotY - heightM * pxPerM - (cheering ? 18 : 6);
      const snailX = cheering ? wellRight + 54 : wellLeft + 42;
      drawCuteSnail(ctx, snailX, snailY, {
        facingUp: !cheering && tSec >= 2.5,
        sweating,
        cheering,
        time: tSec,
      });

      // Celebration confetti on Act 3 & 4!
      if (cheering) {
        const colors = ['#f43f5e', '#fbbf24', '#34d399', '#38bdf8', '#a78bfa'];
        for (let i = 0; i < 18; i += 1) {
          const cfX = wellRight + 54 + Math.cos(i * 1.3 + tSec) * (26 + ((i * 19) % 70));
          const cfY = wellRimY - 38 - Math.abs(Math.sin(tSec * 3.2 + i)) * 56;
          ctx.fillStyle = colors[i % colors.length];
          ctx.fillRect(cfX, cfY, 7, 7);
        }
      }

      // 5) Right-Hand Live Telemetry / Storyboard Card (Zero overlap with ruler!)
      const cardX = 535;
      const cardY = 148;
      const cardW = 396;
      const cardH = 304;

      rrect(ctx, cardX, cardY, cardW, cardH, 20);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fill();
      ctx.strokeStyle = cheering ? '#10b981' : '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Day & Phase pill
      rrect(ctx, cardX + 20, cardY + 20, 174, 34, 17);
      ctx.fillStyle = cheering ? '#10b981' : nightFactor > 0.3 ? '#1e3a8a' : '#f59e0b';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 14.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        cheering
          ? '🎉 第 8 天白天 · 冲顶！'
          : `第 ${dayNum} 天 · ${nightFactor > 0.3 ? '🌙 夜晚打滑' : '☀️ 白天攀爬'}`,
        cardX + 107,
        cardY + 37
      );

      // Current height readout
      ctx.textAlign = 'right';
      ctx.fillStyle = '#0f172a';
      ctx.font = '900 28px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`${heightM.toFixed(1)} m`, cardX + cardW - 22, cardY + 39);

      // Dynamic Story Content inside card
      ctx.textAlign = 'left';
      if (tSec < 2.5) {
        ctx.fillStyle = '#991b1b';
        ctx.font = '900 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('❓ 常见陷阱：10 ÷ (3 - 2) = 10 天？', cardX + 22, cardY + 102);
        ctx.fillStyle = '#475569';
        ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('别急着套公式，看看最后一天发生什么！', cardX + 22, cardY + 144);
        ctx.fillText('• 井深：10 米', cardX + 22, cardY + 188);
        ctx.fillText('• 白天向上爬：+3 米', cardX + 22, cardY + 220);
        ctx.fillText('• 晚上向下滑：-2 米', cardX + 22, cardY + 252);
      } else if (tSec < 7.5) {
        ctx.fillStyle = '#0f172a';
        ctx.font = '900 18px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('📈 每日净进展记录：', cardX + 22, cardY + 94);
        ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillStyle = '#334155';
        ctx.fillText('每天白天 +3m，晚上 -2m → 净升 1m', cardX + 22, cardY + 128);
        ctx.fillStyle = '#1d4ed8';
        ctx.font = '800 16px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(`已完成整天：${completedDays} 天 → 停在 ${completedDays} 米处`, cardX + 22, cardY + 174);
        ctx.fillStyle = '#b45309';
        ctx.font = '800 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('🎯 关键节点：第 7 天末到达 7 米！', cardX + 22, cardY + 224);
      } else if (tSec < 10.5) {
        ctx.fillStyle = '#047857';
        ctx.font = '900 21px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('🚀 第 8 天白天：7m + 3m = 10m！', cardX + 22, cardY + 104);
        ctx.fillStyle = '#0f172a';
        ctx.font = '800 16px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('小蜗牛已经爬出井口站上草地啦！', cardX + 22, cardY + 150);
        ctx.fillStyle = '#b45309';
        ctx.font = '900 17px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('✨ 爬出井口后，晚上不再往下滑！', cardX + 22, cardY + 196);
      } else {
        // Act 4: Crisp formula card + red strikethrough over "10天"
        ctx.fillStyle = '#64748b';
        ctx.font = '800 18px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('常见错解：10 天', cardX + 22, cardY + 96);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(cardX + 108, cardY + 96);
        ctx.lineTo(cardX + 172, cardY + 96);
        ctx.stroke();

        ctx.fillStyle = '#047857';
        ctx.font = '900 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('✅ 正确通解（预留最后一天）：', cardX + 22, cardY + 144);

        rrect(ctx, cardX + 20, cardY + 168, cardW - 40, 58, 14);
        ctx.fillStyle = '#ecfdf5';
        ctx.fill();
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.fillStyle = '#065f46';
        ctx.font = '900 18px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('(10 - 3) ÷ (3 - 2) + 1 = 8 天', cardX + cardW * 0.5, cardY + 198);

        ctx.fillStyle = '#475569';
        ctx.font = '700 13.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('前 7 天净爬 7 米 + 第 8 天白天冲刺 3 米 = 10 米', cardX + cardW * 0.5, cardY + 258);
      }
    },
    []
  );

  return (
    <CinemaPlayerShell
      title="小蜗牛爬 10 米深井"
      exportFilename="popbook_snail_well_10m.webm"
      durationSec={13.0}
      acts={SNAIL_ACTS}
      drawFrame={drawFrame}
      testIdPrefix="case3a"
    />
  );
};

/* ============================================================================
 * Case 3B: Classic Word Problem — Chicken & Rabbit Whistle Trick (12.5s, 4 Acts)
 * ============================================================================ */

const CHICK_RABBIT_ACTS: readonly CinemaActSpec[] = [
  {
    id: 1,
    label: '登场数脚',
    startSec: 0,
    endSec: 2.5,
    subtitle: '农场草地上共 5 个头、底下共有 14 只脚，不用方程怎么一眼看穿？',
  },
  {
    id: 2,
    label: '第 1 声哨响 🎵',
    startSec: 2.5,
    endSec: 5.5,
    subtitle: '第 1 声哨响「哔——！」5 只小动物齐刷刷抬起 1 只脚，地上只剩 14 - 5 = 9 只脚！',
  },
  {
    id: 3,
    label: '第 2 声哨响 🎵',
    startSec: 5.5,
    endSec: 9.0,
    subtitle: '第 2 声哨响再抬 1 脚！3 只小鸡两脚抬空“噗通”坐地上（0 脚），兔子还剩 2 脚站着！',
  },
  {
    id: 4,
    label: '真相大白',
    startSec: 9.0,
    endSec: 12.5,
    subtitle: '剩下的 14 - 10 = 4 只脚全是兔子的！兔 4 ÷ 2 = 2 只，鸡 5 - 2 = 3 只！',
  },
];

function drawCuteChick(
  ctx: CanvasRenderingContext2D,
  x: number,
  groundY: number,
  liftStage: number, // 0 = 2 feet down, 1 = 1 foot up, 2 = sitting on grass!
  time: number,
  idx: number
) {
  ctx.save();
  const sitBlend = clamp01(liftStage - 1); // 0 -> 1 when flopping to bottom
  const lift1Blend = clamp01(liftStage); // 0 -> 1 when lifting 1st leg
  const bodyY = groundY - 46 + sitBlend * 26;
  const wobble = sitBlend > 0.5 ? Math.sin(time * 5 + idx) * 0.05 : 0;

  ctx.translate(x, bodyY);
  ctx.rotate(wobble);

  // Soft grass shadow
  ctx.fillStyle = 'rgba(20, 83, 45, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, groundY - bodyY + 2, 34, 9, 0, 0, Math.PI * 2);
  ctx.fill();

  // Legs (2 vivid orange countable legs!)
  ctx.strokeStyle = '#ea580c';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  const legLen = 28;

  // Left leg (lifts on whistle 1)
  const leftLift = lift1Blend * 18;
  ctx.beginPath();
  ctx.moveTo(-11, 20);
  ctx.lineTo(-14 - lift1Blend * 8, 20 + legLen - leftLift);
  ctx.stroke();
  // Left toes
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(-14 - lift1Blend * 8, 20 + legLen - leftLift);
  ctx.lineTo(-22 - lift1Blend * 8, 20 + legLen - leftLift + 3);
  ctx.moveTo(-14 - lift1Blend * 8, 20 + legLen - leftLift);
  ctx.lineTo(-7 - lift1Blend * 8, 20 + legLen - leftLift + 3);
  ctx.stroke();

  // Right leg (lifts on whistle 2 -> sticks forward when sitting!)
  const rightLift = sitBlend * 18;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(11, 20);
  ctx.lineTo(14 + sitBlend * 10, 20 + legLen - rightLift);
  ctx.stroke();
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(14 + sitBlend * 10, 20 + legLen - rightLift);
  ctx.lineTo(7 + sitBlend * 10, 20 + legLen - rightLift + 3);
  ctx.moveTo(14 + sitBlend * 10, 20 + legLen - rightLift);
  ctx.lineTo(22 + sitBlend * 10, 20 + legLen - rightLift + 3);
  ctx.stroke();

  // Plump golden yellow body
  const grad = ctx.createRadialGradient(-8, -12, 6, 0, 0, 34);
  grad.addColorStop(0, '#fef08a');
  grad.addColorStop(0.6, '#facc15');
  grad.addColorStop(1, '#eab308');
  ctx.fillStyle = grad;
  ctx.strokeStyle = '#a16207';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Little wing tuft
  ctx.fillStyle = '#fde047';
  ctx.beginPath();
  ctx.ellipse(-26, 2, 9, 14, -0.35, 0, Math.PI * 2);
  ctx.ellipse(26, 2, 9, 14, 0.35, 0, Math.PI * 2);
  ctx.fill();

  // Cute crest feathers on top
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.ellipse(-3, -31, 4, 8, -0.3, 0, Math.PI * 2);
  ctx.ellipse(4, -31, 4, 8, 0.3, 0, Math.PI * 2);
  ctx.fill();

  // Eyes (happy curved eyes when sitting on grass!)
  ctx.fillStyle = '#0f172a';
  if (sitBlend > 0.55) {
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(-10, -6, 5, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(10, -6, 5, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(-10, -6, 4.2, 0, Math.PI * 2);
    ctx.arc(10, -6, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-8.5, -7.5, 1.6, 0, Math.PI * 2);
    ctx.arc(11.5, -7.5, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Orange beak + playful pink tongue when sitting!
  ctx.fillStyle = '#f97316';
  ctx.beginPath();
  ctx.moveTo(-6, 2);
  ctx.lineTo(6, 2);
  ctx.lineTo(0, 10);
  ctx.closePath();
  ctx.fill();

  if (sitBlend > 0.55) {
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.arc(0, 12, 4.2, 0, Math.PI);
    ctx.fill();
  }

  // Standing feet badge below grass
  const feetOnGround = liftStage < 0.5 ? 2 : liftStage < 1.5 ? 1 : 0;
  ctx.restore();

  rrect(ctx, x - 34, groundY + 14, 68, 24, 12);
  ctx.fillStyle = feetOnGround === 0 ? '#fee2e2' : '#fef3c7';
  ctx.fill();
  ctx.fillStyle = feetOnGround === 0 ? '#b91c1c' : '#92400e';
  ctx.font = '800 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(feetOnGround === 0 ? '0 脚(坐地)' : `${feetOnGround} 只脚`, x, groundY + 26);
}

function drawCuteRabbit(
  ctx: CanvasRenderingContext2D,
  x: number,
  groundY: number,
  liftStage: number, // 0 = 4 feet, 1 = 3 feet, 2 = 2 hind feet standing!
  spotlight: boolean,
  time: number
) {
  ctx.save();
  const lift1 = clamp01(liftStage);
  const lift2 = clamp01(liftStage - 1);
  const bodyY = groundY - 58;

  // Theatrical golden spotlight on Act 4!
  if (spotlight) {
    const spotGrad = ctx.createLinearGradient(x, 90, x, groundY + 18);
    spotGrad.addColorStop(0, 'rgba(253, 224, 71, 0.04)');
    spotGrad.addColorStop(0.75, 'rgba(253, 224, 71, 0.36)');
    spotGrad.addColorStop(1, 'rgba(250, 204, 21, 0.55)');
    ctx.fillStyle = spotGrad;
    ctx.beginPath();
    ctx.moveTo(x - 24, 90);
    ctx.lineTo(x + 24, 90);
    ctx.lineTo(x + 68, groundY + 14);
    ctx.lineTo(x - 68, groundY + 14);
    ctx.closePath();
    ctx.fill();
  }

  ctx.translate(x, bodyY);

  // Grass shadow
  ctx.fillStyle = 'rgba(20, 83, 45, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, groundY - bodyY + 2, 44, 10, 0, 0, Math.PI * 2);
  ctx.fill();

  // 4 clearly separated legs! (2 front paws lift on whistles 1 & 2; 2 hind legs remain planted!)
  const drawLeg = (lx: number, liftPx: number, isHind: boolean) => {
    ctx.fillStyle = isHind && spotlight ? '#fef08a' : '#f8fafc';
    ctx.strokeStyle = isHind && spotlight ? '#d97706' : '#94a3b8';
    ctx.lineWidth = isHind && spotlight ? 3 : 2;
    rrect(ctx, lx - 7, 22 - liftPx, 14, 34, 7);
    ctx.fill();
    ctx.stroke();
    // Cute pink paw pad
    ctx.fillStyle = '#fda4af';
    ctx.beginPath();
    ctx.ellipse(lx, 52 - liftPx, 5, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
  };

  // Back/outer 2 hind legs (always on ground!)
  drawLeg(-28, 0, true);
  drawLeg(28, 0, true);
  // Inner 2 front legs (lift 1 on whistle 1, lift 2 on whistle 2!)
  drawLeg(-10, lift1 * 24, false);
  drawLeg(10, lift2 * 24, false);

  // Fluffy white body
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.ellipse(0, 8, 38, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Cute round head
  ctx.beginPath();
  ctx.arc(0, -24, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Tall floppy white ears with pink insides
  const earWiggle = Math.sin(time * 3.5) * 0.08;
  for (const dir of [-1, 1]) {
    ctx.save();
    ctx.translate(dir * 12, -44);
    ctx.rotate(dir * (0.18 + earWiggle));
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, -18, 8, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fbcfe8';
    ctx.beginPath();
    ctx.ellipse(0, -17, 4, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Eyes, pink nose & cheeks
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(-9, -26, 3.8, 0, Math.PI * 2);
  ctx.arc(9, -26, 3.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-7.8, -27.2, 1.4, 0, Math.PI * 2);
  ctx.arc(10.2, -27.2, 1.4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fb7185';
  ctx.beginPath();
  ctx.arc(0, -19, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(251, 113, 133, 0.38)';
  ctx.beginPath();
  ctx.ellipse(-15, -18, 5, 3, 0, 0, Math.PI * 2);
  ctx.ellipse(15, -18, 5, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // Standing feet badge below grass
  const feetOnGround = liftStage < 0.5 ? 4 : liftStage < 1.5 ? 3 : 2;
  rrect(ctx, x - 40, groundY + 14, 80, 24, 12);
  ctx.fillStyle = spotlight ? '#fef08a' : '#dbeafe';
  ctx.fill();
  ctx.strokeStyle = spotlight ? '#d97706' : 'transparent';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = spotlight ? '#92400e' : '#1e40af';
  ctx.font = '900 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`剩 ${feetOnGround} 只脚`, x, groundY + 26);
}

export const StoryCase3BChickenRabbit: React.FC = () => {
  const drawFrame = useCallback(
    (ctx: CanvasRenderingContext2D, tSec: number, _act: CinemaActSpec, W: number, H: number) => {
      // Smooth liftStage in [0..2]: 0 (Act 1) -> 1 (Act 2 whistle 1) -> 2 (Act 3 whistle 2 & Act 4)
      let liftStage = 0;
      let whistlePulse = 0;
      let whistleLabel = '';
      if (tSec < 2.5) {
        liftStage = 0;
      } else if (tSec < 5.5) {
        const u = clamp01((tSec - 2.9) / 0.8);
        liftStage = u * u * (3 - 2 * u);
        if (tSec < 4.1) {
          whistlePulse = (tSec - 2.5) / 1.6;
          whistleLabel = '🎵 哔——！抬起 1 只脚！';
        }
      } else if (tSec < 9.0) {
        const u = clamp01((tSec - 5.9) / 0.85);
        liftStage = 1 + u * u * (3 - 2 * u);
        if (tSec < 7.2) {
          whistlePulse = (tSec - 5.5) / 1.7;
          whistleLabel = '🎵 再哔一声！再抬 1 只脚！';
        }
      } else {
        liftStage = 2;
      }

      const isSpotlight = tSec >= 9.0;
      const liftedPerAnimal = liftStage < 0.5 ? 0 : liftStage < 1.5 ? 1 : 2;
      const feetGrounded = 14 - liftedPerAnimal * 5; // 14 -> 9 -> 4

      // 1) Sunny Farm Meadow Background (dims slightly during Act 4 spotlight for theatrical clarity!)
      const skyGrad = ctx.createLinearGradient(0, 0, 0, 340);
      skyGrad.addColorStop(0, isSpotlight ? '#1e293b' : '#bae6fd');
      skyGrad.addColorStop(1, isSpotlight ? '#334155' : '#fef9c3');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, W, H);

      // Soft rolling meadow grass
      const grassY = 315;
      const grassGrad = ctx.createLinearGradient(0, grassY, 0, H);
      grassGrad.addColorStop(0, isSpotlight ? '#166534' : '#4ade80');
      grassGrad.addColorStop(1, isSpotlight ? '#14532d' : '#16a34a');
      ctx.fillStyle = grassGrad;
      ctx.fillRect(0, grassY, W, H - grassY);

      // Cute white wooden farm fence in background
      ctx.fillStyle = isSpotlight ? 'rgba(226, 232, 240, 0.35)' : 'rgba(255, 255, 255, 0.82)';
      ctx.fillRect(0, grassY - 38, W, 9);
      ctx.fillRect(0, grassY - 18, W, 9);
      for (let fx = 30; fx < W; fx += 76) {
        rrect(ctx, fx, grassY - 52, 14, 54, 4);
        ctx.fill();
      }

      // 2) Top Scoreboard Banner (Heads = 5, Grounded Feet = 14 -> 9 -> 4, Lifted = 0 -> 5 -> 10)
      rrect(ctx, 28, 18, W - 56, 68, 18);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fill();
      ctx.strokeStyle = isSpotlight ? '#f59e0b' : '#93c5fd';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      const cols = [
        { label: '农场总头数', value: '5 只', color: '#0f172a', x: 165 },
        { label: '当前着地脚数', value: `${feetGrounded} 只脚`, color: feetGrounded === 4 ? '#047857' : '#dc2626', x: 475 },
        { label: '吹哨已抬脚数', value: `${liftedPerAnimal * 5} 只脚`, color: '#4f46e5', x: 785 },
      ];
      for (const col of cols) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#64748b';
        ctx.font = '700 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(col.label, col.x, 38);
        ctx.fillStyle = col.color;
        ctx.font = '900 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(col.value, col.x, 66);
      }

      // 3) Whistle Acoustic Wave Overlay (Act 2 & Act 3)
      if (whistleLabel) {
        const wx = 120;
        const wy = 146;
        for (let r = 1; r <= 3; r += 1) {
          const rad = 20 + ((whistlePulse * 140 + r * 32) % 110);
          ctx.strokeStyle = `rgba(245, 158, 11, ${Math.max(0, 0.75 - rad / 130)})`;
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.arc(wx, wy, rad, -0.7, 0.7);
          ctx.stroke();
        }
        rrect(ctx, 42, 118, 286, 46, 23);
        ctx.fillStyle = '#fef3c7';
        ctx.fill();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.fillStyle = '#92400e';
        ctx.font = '900 17px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(whistleLabel, 185, 141);
      }

      // 4) Draw 3 Chicks (left) + 2 Rabbits (right) clearly countable!
      const groundY = 398;
      drawCuteChick(ctx, 132, groundY, liftStage, tSec, 0);
      drawCuteChick(ctx, 272, groundY, liftStage, tSec, 1);
      drawCuteChick(ctx, 412, groundY, liftStage, tSec, 2);
      drawCuteRabbit(ctx, 616, groundY, liftStage, isSpotlight, tSec);
      drawCuteRabbit(ctx, 792, groundY, liftStage, isSpotlight, tSec);

      // 5) Act 4 Truth Reveal Formula Card (Upper Left above sitting chicks — zero overlap with rabbits!)
      if (isSpotlight) {
        rrect(ctx, 42, 108, 434, 152, 18);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.fill();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#92400e';
        ctx.font = '900 18px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('🔦 聚光灯破案：剩下的 4 只脚全是兔子的！', 62, 138);

        ctx.fillStyle = '#0f172a';
        ctx.font = '800 16px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('① 剩下脚数：14 - 5 × 2 = 4 只', 62, 178);
        ctx.fillStyle = '#047857';
        ctx.font = '900 17px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('② 兔子只数：4 ÷ 2 = 2 只', 62, 210);
        ctx.fillStyle = '#1d4ed8';
        ctx.fillText('③ 小鸡只数：5 - 2 = 3 只', 62, 240);
      }
    },
    []
  );

  return (
    <CinemaPlayerShell
      title="鸡兔同笼 · 吹哨抬脚法"
      exportFilename="popbook_chicken_rabbit_whistle.webm"
      durationSec={12.5}
      acts={CHICK_RABBIT_ACTS}
      drawFrame={drawFrame}
      testIdPrefix="case3b"
    />
  );
};
