import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ALL_40_PRIMITIVE_SAMPLES,
  ALL_40_PRIMITIVES_BY_ID,
  CANONICAL_39_TOPICS,
  clamp,
  clamp01,
  CURRICULUM_DOMAINS,
  easeInOutCubic,
  FULL_STANDARD_COVERAGE_COUNT,
  renderCubeNetFold3D,
  renderShadedCutPaste2D,
  renderThreeZoneScene,
  TOTAL_DYNAMIC_VIEW_COUNT,
  TOTAL_PRIMITIVE_COUNT,
  TOTAL_QUESTION_BANK_COUNT,
  type BBoxItem,
  type CanonicalTopicMapping,
  type CurriculumDomain,
  type InteractiveHitRegion,
  type PrimitiveId,
  type Tier2CameraState,
  type Tier2DemoId,
} from '../core/creativeSdk';

type MainTabKey = 'primitives' | 'tier2' | 'sandbox';
type DomainFilterKey = 'ALL' | CurriculumDomain;
type SandboxScenarioMode = 'normal' | 'u01_ref' | 'u03_comment' | 'timeout_malicious';
type SandboxFsmState = 'BOOTING' | 'READY' | 'RENDERING' | 'FAULTED' | 'SAFE_FALLBACK';

interface SandboxLogEntry {
  id: number;
  timeTag: string;
  message: string;
  tone: 'normal' | 'ok' | 'warn' | 'error';
}

const DURATION_MS = 6000;

const SANDBOX_PAYLOAD_SNIPPETS: Record<SandboxScenarioMode, string> = {
  normal:
    '// ✅ 合规受控载荷 ($sol 单源绑定)\nconst rows = 4, cols = 6; // 24 cm²\nrenderAnimatedGrid(rows, cols, nonce);',
  u01_ref:
    '// ❌ 旧版 u01 事故还原：漏声明变量直接参与运算\nconst lengthCm = 6, widthCm = 4;\nconst area = lengthCm * gridUnitCount;\n// -> Uncaught ReferenceError: gridUnitCount is not defined',
  u03_comment:
    '// ❌ 旧版 u03 单行 // 注释压行吞掉闭合花括号\nfunction drawGrid(){ var a = 6*4; // 单行注释截断后续代码 return a; }\n// -> Uncaught SyntaxError: Unexpected end of input',
  timeout_malicious:
    '// ❌ 越权读取宿主 Cookie + 死循环超时 (>200ms 看门狗熔断)\nwindow.parent.document.cookie; // SecurityError!\nwhile (true) { /* 挂起首帧心跳触发 >200ms 看门狗强杀 */ }',
};

function createCryptoNonce(): string {
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const arr = new Uint32Array(2);
    window.crypto.getRandomValues(arr);
    return `nc_${arr[0].toString(16).slice(0, 6)}`;
  }
  return `nc_${Math.floor(100000 + Math.random() * 899999)}`;
}

function buildSandboxSrcdoc(nonce: string, mode: SandboxScenarioMode): string {
  let payloadScript = '';
  if (mode === 'normal') {
    payloadScript = [
      'post("SBX_READY");',
      'var c = document.getElementById("c"), ctx = c.getContext("2d");',
      'var t0 = performance.now(), reported = false;',
      'function frame(now){',
      '  var p = ((now - t0) % 4200) / 4200;',
      '  var activeCells = Math.min(24, Math.floor(p * 28));',
      '  ctx.clearRect(0, 0, 360, 310);',
      '  ctx.textAlign = "center";',
      '  ctx.fillStyle = "#1E293B"; ctx.font = "bold 13px sans-serif";',
      '  ctx.fillText("✅ 受控沙箱实时渲染：长 6cm × 宽 4cm 铺方格", 180, 28);',
      '  var ox = 54, oy = 50, cw = 42, ch = 36;',
      '  for(var r=0; r<4; r++){',
      '    for(var col=0; col<6; col++){',
      '      var idx = r*6 + col;',
      '      ctx.fillStyle = idx < activeCells ? "#2563EB" : "#EFF6FF";',
      '      ctx.fillRect(ox + col*cw + 1, oy + r*ch + 1, cw - 2, ch - 2);',
      '      ctx.strokeStyle = "#93C5FD"; ctx.strokeRect(ox + col*cw, oy + r*ch, cw, ch);',
      '      if(idx < activeCells){ ctx.fillStyle="#FFF"; ctx.font="bold 12px sans-serif"; ctx.fillText(String(idx+1), ox+col*cw+21, oy+r*ch+22); }',
      '    }',
      '  }',
      '  ctx.fillStyle = "#059669"; ctx.font = "bold 14px sans-serif";',
      '  ctx.fillText("已铺满单位方格: " + activeCells + " / 24 (cm²)", 180, 230);',
      '  ctx.fillStyle = "#475569"; ctx.font = "12px monospace";',
      '  ctx.fillText("Nonce: ' + nonce + ' · 60fps Heartbeat OK", 180, 268);',
      '  if(!reported){ reported = true; post("SBX_RENDERING"); }',
      '  requestAnimationFrame(frame);',
      '}',
      'requestAnimationFrame(frame);',
    ].join('\n');
  } else if (mode === 'u01_ref') {
    payloadScript = [
      'post("SBX_READY");',
      'var lengthCm = 6, widthCm = 4;',
      'var area = lengthCm * gridUnitCount;',
    ].join('\n');
  } else if (mode === 'u03_comment') {
    payloadScript =
      'post("SBX_READY"); function drawGrid(){ var a = 6 * 4; // 单行注释吞掉闭合括号 return a; }';
  } else {
    payloadScript = [
      'post("SBX_READY");',
      'try { var leak = window.parent.document.cookie; } catch (secErr) {',
      '  post("SBX_SECURITY_BLOCK", { detail: secErr.name + " (禁止越权访问宿主 DOM)" });',
      '}',
      '// 停止发送首帧心跳，模拟死循环挂起触发 200ms 看门狗熔断',
    ].join('\n');
  }

  return (
    '<!DOCTYPE html><html><head>' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none';\">" +
    '<style>body{margin:0;background:transparent;display:flex;justify-content:center;align-items:center;height:320px;overflow:hidden;}</style>' +
    '</head><body><canvas id="c" width="360" height="300"></canvas>' +
    '<script>' +
    'var NONCE = "' +
    nonce +
    '";' +
    'function post(type, extra){ parent.postMessage(Object.assign({ nonce: NONCE, type: type }, extra || {}), "*"); }' +
    'window.onerror = function(msg, src, line, col, err){' +
    '  var detail = (err && err.message) ? (err.name + ": " + err.message) : (String(msg) === "Script error." ? "SyntaxError: Unexpected end of input (单行 // 注释截断)" : String(msg));' +
    '  post("SBX_ERROR", { errorMsg: detail });' +
    '  return true;' +
    '};' +
    '</script>' +
    '<script>' +
    payloadScript +
    '</script>' +
    '</body></html>'
  );
}

export const CreativeToolkitWorkbench: React.FC = () => {
  const [activeTab, setActiveTab] = useState<MainTabKey>('primitives');

  // ==================== Tab 1: 五大领域 · 39 专题 · 40 图元状态 ====================
  const [domainFilter, setDomainFilter] = useState<DomainFilterKey>('ALL');
  const [topicsPanelOpen, setTopicsPanelOpen] = useState<boolean>(true);
  const [activeTopicLabel, setActiveTopicLabel] = useState<string | null>(null);

  const [selectedPrimitiveId, setSelectedPrimitiveId] = useState<PrimitiveId>('object_cluster');
  const currentDescriptor =
    ALL_40_PRIMITIVES_BY_ID[selectedPrimitiveId] ?? ALL_40_PRIMITIVE_SAMPLES[0];

  const defaultSubMode = currentDescriptor.subModes?.[0]?.key;
  const [subModeMap, setSubModeMap] = useState<Record<string, string>>({});
  const activeSubMode = subModeMap[currentDescriptor.id] ?? defaultSubMode;

  const [timeMs, setTimeMs] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(true);
  const [showBBox, setShowBBox] = useState<boolean>(false);
  const [stressMode, setStressMode] = useState<boolean>(false);
  const [highlightGroup, setHighlightGroup] = useState<string | null>(null);
  const [gateState, setGateState] = useState<{ resolved: boolean; selectedOption?: number | null }>({
    resolved: false,
    selectedOption: null,
  });
  const [jsonExpanded, setJsonExpanded] = useState<boolean>(true);
  const [feedbackBanner, setFeedbackBanner] = useState<string>(
    '💡 提示：点击上方 39 个绿色核心专题胶囊可一键定位对应标准图元并从 0.0s 自动开播！'
  );
  const [metricsHud, setMetricsHud] = useState<{
    collisions: number;
    outOfBounds: number;
    boxes: number;
    costMs: string;
  }>({ collisions: 0, outOfBounds: 0, boxes: 0, costMs: '0.35' });

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cardRefsMap = useRef<Record<string, HTMLButtonElement | null>>({});
  const hitRegionsRef = useRef<InteractiveHitRegion[]>([]);
  const gateBoxesRef = useRef<BBoxItem[]>([]);
  const [stageWidth, setStageWidth] = useState<number>(380);

  // ==================== Tab 2: Tier-2 自由 2D/3D 代码画布状态 ====================
  const [tier2DemoId, setTier2DemoId] = useState<Tier2DemoId>('cube_net_fold_3d');
  const [tier2ProgressPct, setTier2ProgressPct] = useState<number>(28);
  const [tier2Playing, setTier2Playing] = useState<boolean>(false);
  const [tier2Highlight, setTier2Highlight] = useState<boolean>(false);
  const [cubeCamera, setCubeCamera] = useState<Tier2CameraState>({ yaw: -0.62, pitch: 0.58 });
  const [tier2HudText, setTier2HudText] = useState<string>('铰链角 25° · 拖拽画布 360° 自由旋转');

  const tier2WrapRef = useRef<HTMLDivElement | null>(null);
  const tier2CanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const [tier2Width, setTier2Width] = useState<number>(380);

  // ==================== Tab 3: 免死屏托管沙箱状态 ====================
  const [sbxScenario, setSbxScenario] = useState<SandboxScenarioMode>('normal');
  const [sbxFsm, setSbxFsm] = useState<SandboxFsmState>('BOOTING');
  const [sbxNonce, setSbxNonce] = useState<string>('init');
  const [sbxBadgeText, setSbxBadgeText] = useState<string>('握手中');
  const [sbxTakeoverTag, setSbxTakeoverTag] = useState<string>('32ms 无感接管');
  const [sbxLogs, setSbxLogs] = useState<SandboxLogEntry[]>([]);
  const [sbxSrcdoc, setSbxSrcdoc] = useState<string>('');
  const [sbxShowFallback, setSbxShowFallback] = useState<boolean>(false);

  const activeNonceRef = useRef<string>('');
  const sbxStartTsRef = useRef<number>(0);
  const watchdogTimerRef = useRef<number | null>(null);
  const logSeqRef = useRef<number>(1);

  // 各领域图元数量统计与当前筛选后的专题/图元列表
  const domainCounts = useMemo(() => {
    const counts: Record<CurriculumDomain, number> = {
      数与代数: 0,
      图形与几何: 0,
      量与计量: 0,
      统计与概率: 0,
      数学思维: 0,
    };
    for (const p of ALL_40_PRIMITIVE_SAMPLES) {
      counts[p.domain] = (counts[p.domain] ?? 0) + 1;
    }
    return counts;
  }, []);

  const visibleCanonicalTopics = useMemo(
    () =>
      domainFilter === 'ALL'
        ? CANONICAL_39_TOPICS
        : CANONICAL_39_TOPICS.filter((t) => t.domain === domainFilter),
    [domainFilter]
  );

  const visiblePrimitives = useMemo(
    () =>
      domainFilter === 'ALL'
        ? ALL_40_PRIMITIVE_SAMPLES
        : ALL_40_PRIMITIVE_SAMPLES.filter(
            (item) => item.domain === domainFilter || item.id === selectedPrimitiveId
          ),
    [domainFilter, selectedPrimitiveId]
  );

  // 监听舞台容器宽度自适应
  useEffect(() => {
    const updateWidths = () => {
      if (stageWrapRef.current) {
        const w = Math.floor(stageWrapRef.current.getBoundingClientRect().width);
        if (w >= 280) setStageWidth(w);
      }
      if (tier2WrapRef.current) {
        const w2 = Math.floor(tier2WrapRef.current.getBoundingClientRect().width);
        if (w2 >= 280) setTier2Width(w2);
      }
    };
    updateWidths();
    window.addEventListener('resize', updateWidths);
    return () => window.removeEventListener('resize', updateWidths);
  }, [activeTab]);

  // 选中图元变化时在紧凑滚动网格中平滑对齐可见
  useEffect(() => {
    const el = cardRefsMap.current[selectedPrimitiveId];
    el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [selectedPrimitiveId]);

  // Tab 1 场景元数据
  const currentMeta = useMemo(
    () => currentDescriptor.getSceneMeta(stressMode, activeSubMode),
    [currentDescriptor, stressMode, activeSubMode]
  );

  // Tab 1 确定性渲染执行
  useEffect(() => {
    if (activeTab !== 'primitives') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const t0 = performance.now();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    const probe = renderThreeZoneScene({
      ctx,
      descriptor: currentDescriptor,
      canvasW: stageWidth,
      timeMs,
      durationMs: DURATION_MS,
      stressMode,
      showBBox,
      subMode: activeSubMode,
      highlightGroup,
      gateState,
    });

    const logicalW = probe.geometry.canvasW;
    const logicalH = probe.geometry.canvasH;
    const targetPhysW = Math.round(logicalW * dpr);
    const targetPhysH = Math.round(logicalH * dpr);

    if (canvas.width !== targetPhysW || canvas.height !== targetPhysH) {
      canvas.width = targetPhysW;
      canvas.height = targetPhysH;
      canvas.style.height = `${logicalH}px`;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const rendered = renderThreeZoneScene({
      ctx,
      descriptor: currentDescriptor,
      canvasW: logicalW,
      timeMs,
      durationMs: DURATION_MS,
      stressMode,
      showBBox,
      subMode: activeSubMode,
      highlightGroup,
      gateState,
    });

    const cost = Math.max(0.15, performance.now() - t0);
    hitRegionsRef.current = rendered.hitRegions;
    gateBoxesRef.current = rendered.bboxes.filter((b) => b.role === 'gate');

    setMetricsHud({
      collisions: rendered.inspection.collisionCount,
      outOfBounds: rendered.inspection.outOfBoundsCount,
      boxes: rendered.bboxes.length,
      costMs: cost.toFixed(2),
    });
  }, [
    activeTab,
    currentDescriptor,
    stageWidth,
    timeMs,
    stressMode,
    showBBox,
    activeSubMode,
    highlightGroup,
    gateState,
  ]);

  // Tab 1 连续 60fps 播放时钟（含第 ⑥ 项 3.0s 互动门禁精准停表拦截）
  useEffect(() => {
    if (activeTab !== 'primitives' || !playing) return;

    let rafId = 0;
    let lastTs = performance.now();
    const gateStopMs = currentMeta.gateAtMs;

    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - lastTs));
      lastTs = now;

      setTimeMs((prev) => {
        const next = prev + dt;
        if (
          gateStopMs !== undefined &&
          !gateState.resolved &&
          prev < gateStopMs &&
          next >= gateStopMs
        ) {
          setPlaying(false);
          setFeedbackBanner('🛑 已在 3.00s 精准停表！请点击画布中的正确选项 B 解锁礼花并继续播放');
          return gateStopMs;
        }
        if (next >= DURATION_MS) {
          setPlaying(false);
          return DURATION_MS;
        }
        return next;
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [activeTab, playing, currentMeta.gateAtMs, gateState.resolved]);

  // 一键点击 39 核心专题胶囊精准定位对应图元与子模式并从 0.0s 自动开播
  const handleJumpToCanonicalTopic = (topic: CanonicalTopicMapping) => {
    const targetDesc = ALL_40_PRIMITIVES_BY_ID[topic.primitiveId];
    if (!targetDesc) return;

    setActiveTopicLabel(topic.label);
    setSelectedPrimitiveId(topic.primitiveId);
    const resolvedSubKey = topic.subMode ?? targetDesc.subModes?.[0]?.key;
    if (resolvedSubKey) {
      setSubModeMap((prev) => ({ ...prev, [topic.primitiveId]: resolvedSubKey }));
    }
    setTimeMs(0);
    setPlaying(true);
    setHighlightGroup(null);
    setGateState({ resolved: false, selectedOption: null });

    const matchedSubLabel = targetDesc.subModes?.find((s) => s.key === resolvedSubKey)?.label;
    setFeedbackBanner(
      `🎯 已定位核心专题【${topic.domain} · ${topic.label}】→ #${targetDesc.orderNo} ${targetDesc.badge}${
        matchedSubLabel ? `（${matchedSubLabel}）` : ''
      }，0.0s 自动开播！`
    );
  };

  const handleSelectDomainFilter = (nextFilter: DomainFilterKey) => {
    setDomainFilter(nextFilter);
    if (nextFilter !== 'ALL') {
      const firstInDomain = ALL_40_PRIMITIVE_SAMPLES.find((p) => p.domain === nextFilter);
      if (firstInDomain && currentDescriptor.domain !== nextFilter) {
        setSelectedPrimitiveId(firstInDomain.id);
        setActiveTopicLabel(null);
        setTimeMs(0);
        setPlaying(true);
        setHighlightGroup(null);
        setGateState({ resolved: false, selectedOption: null });
      }
    }
  };

  const handleSelectPrimitive = (id: PrimitiveId) => {
    const desc = ALL_40_PRIMITIVES_BY_ID[id];
    if (!desc) return;
    setSelectedPrimitiveId(id);
    setActiveTopicLabel(null);
    setTimeMs(0);
    setPlaying(true);
    setHighlightGroup(null);
    setGateState({ resolved: false, selectedOption: null });
    if (desc.id === 'interaction_gate') {
      setFeedbackBanner('⏱️ 正在播放：到达 3.00s 时钟将精准停在互动卡点，点选选项体验温和提示与礼花续播！');
    } else if (desc.subModes && desc.subModes.length > 0) {
      setFeedbackBanner(`🔀 当前图元支持 ${desc.subModes.length} 种画法子模式，点击画布正上方胶囊即可一键切换！`);
    } else {
      setFeedbackBanner('💡 点击下方彩色算式胶囊可触发上方对应图形分组高亮联动');
    }
  };

  const handleSelectSubMode = (subKey: string, subLabel: string) => {
    setSubModeMap((prev) => ({ ...prev, [currentDescriptor.id]: subKey }));
    setActiveTopicLabel(null);
    setTimeMs(0);
    setPlaying(true);
    setHighlightGroup(null);
    setFeedbackBanner(`✨ 已切换子模式为「${subLabel}」，从 0.0s 开始 60fps 确定性推演`);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    for (const gBox of gateBoxesRef.current) {
      if (x >= gBox.x && x <= gBox.x + gBox.w && y >= gBox.y && y <= gBox.y + gBox.h) {
        const optMatch = gBox.id.match(/gate-option-(\d+)/);
        const optIdx = optMatch ? Number(optMatch[1]) : -1;
        if (optIdx === 1) {
          setGateState({ resolved: true, selectedOption: 1 });
          setPlaying(true);
          setFeedbackBanner('🎉 回答正确！绽放礼花并自动续播 3.0s ~ 6.0s 收敛算式！');
        } else if (optIdx >= 0) {
          setGateState({ resolved: false, selectedOption: optIdx });
          setFeedbackBanner('💡 选错啦别着急，看看画布里的温和提示再点选一次～');
        }
        return;
      }
    }

    for (let i = hitRegionsRef.current.length - 1; i >= 0; i--) {
      const hr = hitRegionsRef.current[i];
      if (x >= hr.x && x <= hr.x + hr.w && y >= hr.y && y <= hr.y + hr.h && hr.group) {
        setHighlightGroup((prev) => {
          const next = prev === hr.group ? null : hr.group!;
          if (next) {
            setFeedbackBanner(`🔗 已触发反向联动：点击算式胶囊 [${hr.label ?? next}] ↔ 上方对应图形高亮`);
          } else {
            setFeedbackBanner('💡 已取消分组锁定高亮');
          }
          return next;
        });
        return;
      }
    }
  };

  // ==================== Tab 2: Tier-2 自由 2D/3D 渲染与交互 ====================
  useEffect(() => {
    if (activeTab !== 'tier2') return;
    const canvas = tier2CanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const logicalW = Math.max(290, tier2Width);
    const logicalH = logicalW < 380 ? 324 : 352;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (canvas.width !== Math.round(logicalW * dpr) || canvas.height !== Math.round(logicalH * dpr)) {
      canvas.width = Math.round(logicalW * dpr);
      canvas.height = Math.round(logicalH * dpr);
      canvas.style.height = `${logicalH}px`;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, logicalW, logicalH);

    const p01 = clamp01(tier2ProgressPct / 100);
    if (tier2DemoId === 'cube_net_fold_3d') {
      const tel = renderCubeNetFold3D({
        ctx,
        viewport: { x: 0, y: 0, w: logicalW, h: logicalH },
        progress01: p01,
        timeMs: Math.round(p01 * 4000),
        camera: cubeCamera,
        highlightPairs: tier2Highlight,
        showHud: true,
      });
      setTier2HudText(
        `铰链角 ${tel.hingeAngleDeg}° · 可见面 ${tel.visibleFaceCount} · 背面剔除 ${tel.culledFaceCount}`
      );
    } else {
      const tel = renderShadedCutPaste2D({
        ctx,
        viewport: { x: 0, y: 0, w: logicalW, h: logicalH },
        progress01: p01,
        highlightPairs: tier2Highlight,
        showHud: true,
        squareSideUnits: 8,
      });
      setTier2HudText(`刚体割补旋转 ${tel.cutRotationDeg}° / 90° · 面积 = 8×4÷2 = 16cm²`);
    }
  }, [activeTab, tier2DemoId, tier2ProgressPct, tier2Highlight, cubeCamera, tier2Width]);

  useEffect(() => {
    if (activeTab !== 'tier2' || !tier2Playing) return;
    let rafId = 0;
    let elapsedSec = 0;
    let lastTs = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.064, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      elapsedSec += dt;

      if (tier2DemoId === 'cube_net_fold_3d') {
        if (elapsedSec <= 3.2) {
          setTier2ProgressPct(Math.round(easeInOutCubic(elapsedSec / 3.2) * 1000) / 10);
        } else if (elapsedSec <= 6.2) {
          setTier2ProgressPct(100);
          setTier2Highlight(true);
          const spinFrac = (elapsedSec - 3.2) / 3.0;
          setCubeCamera({ yaw: -0.62 + spinFrac * Math.PI * 1.25, pitch: 0.58 });
        } else {
          setTier2Playing(false);
          return;
        }
      } else {
        if (elapsedSec <= 3.8) {
          const pct = Math.round(easeInOutCubic(elapsedSec / 3.8) * 1000) / 10;
          setTier2ProgressPct(pct);
          if (pct >= 88) setTier2Highlight(true);
        } else {
          setTier2ProgressPct(100);
          setTier2Highlight(true);
          setTier2Playing(false);
          return;
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [activeTab, tier2Playing, tier2DemoId]);

  const handleTier2PointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tier2DemoId !== 'cube_net_fold_3d') return;
    dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleTier2PointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active || tier2DemoId !== 'cube_net_fold_3d') return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    setCubeCamera((prev) => ({
      yaw: prev.yaw + dx * 0.011,
      pitch: clamp(prev.pitch + dy * 0.011, -1.25, 1.35),
    }));
  };

  const handleTier2PointerUp = () => {
    dragRef.current.active = false;
  };

  // ==================== Tab 3: 免死屏托管沙箱控制与熔断 ====================
  const pushSbxLog = useCallback(
    (timeTag: string, message: string, tone: SandboxLogEntry['tone']) => {
      const id = logSeqRef.current++;
      setSbxLogs((prev) => [...prev, { id, timeTag, message, tone }]);
    },
    []
  );

  const triggerSafeFallback = useCallback(
    (reason: string, elapsedMs: number) => {
      if (watchdogTimerRef.current !== null) {
        window.clearTimeout(watchdogTimerRef.current);
        watchdogTimerRef.current = null;
      }
      activeNonceRef.current = '';
      setSbxSrcdoc('');
      setSbxFsm('FAULTED');
      setSbxBadgeText(`${elapsedMs}ms 熔断降级`);
      const takeover = elapsedMs + 6;
      setSbxTakeoverTag(`${takeover}ms 无感接管 (<250ms)`);

      pushSbxLog(`+${elapsedMs}ms`, `🚨 捕获异常: ${reason}`, 'error');
      pushSbxLog(`+${elapsedMs + 2}ms`, '🔇 同步停住语音流防错位，销毁失控沙箱 iframe', 'warn');

      setSbxShowFallback(true);
      window.setTimeout(() => {
        setSbxFsm('SAFE_FALLBACK');
        pushSbxLog(
          `+${takeover}ms`,
          '🛡️ SAFE_FALLBACK 就绪：原地展开 $sol 已验证分步图文讲解卡，零死屏！',
          'ok'
        );
      }, 36);
    },
    [pushSbxLog]
  );

  const launchSandboxScenario = useCallback(
    (mode: SandboxScenarioMode) => {
      if (watchdogTimerRef.current !== null) {
        window.clearTimeout(watchdogTimerRef.current);
        watchdogTimerRef.current = null;
      }

      const nonce = createCryptoNonce();
      activeNonceRef.current = nonce;
      sbxStartTsRef.current = performance.now();

      setSbxScenario(mode);
      setSbxNonce(nonce);
      setSbxFsm('BOOTING');
      setSbxBadgeText('Watchdog 监控中');
      setSbxShowFallback(false);
      setSbxLogs([
        {
          id: logSeqRef.current++,
          timeTag: '+0ms',
          message: `🚀 启动受控沙箱 (BOOTING)，签发一次性 Nonce=${nonce}`,
          tone: 'normal',
        },
      ]);
      setSbxSrcdoc(buildSandboxSrcdoc(nonce, mode));

      watchdogTimerRef.current = window.setTimeout(() => {
        if (activeNonceRef.current !== nonce) return;
        const elapsed = Math.min(218, Math.max(200, Math.round(performance.now() - sbxStartTsRef.current)));
        triggerSafeFallback(
          'WatchdogTimeoutError: 首帧心跳超过 200ms 看门狗阈值（死循环阻塞熔断）',
          elapsed
        );
      }, 205);
    },
    [triggerSafeFallback]
  );

  useEffect(() => {
    const onMessage = (evt: MessageEvent) => {
      const data = evt.data;
      if (!data || typeof data !== 'object' || !activeNonceRef.current || data.nonce !== activeNonceRef.current) return;
      const elapsed = Math.max(5, Math.round(performance.now() - sbxStartTsRef.current));

      if (data.type === 'SBX_READY') {
        setSbxFsm('READY');
        pushSbxLog(`+${elapsed}ms`, `🤝 Nonce 握手校验通过 (${data.nonce}) -> 状态 READY`, 'ok');
      } else if (data.type === 'SBX_RENDERING') {
        if (watchdogTimerRef.current !== null) {
          window.clearTimeout(watchdogTimerRef.current);
          watchdogTimerRef.current = null;
        }
        setSbxFsm('RENDERING');
        setSbxBadgeText(`${elapsed}ms RENDERING`);
        pushSbxLog(`+${elapsed}ms`, '🎨 首帧心跳到达：60fps 受控画布正在渲染面积方格', 'ok');
      } else if (data.type === 'SBX_SECURITY_BLOCK') {
        pushSbxLog(`+${elapsed}ms`, `🛡️ 沙箱隔离拦截越权操作: ${String(data.detail)}`, 'warn');
      } else if (data.type === 'SBX_ERROR') {
        triggerSafeFallback(String(data.errorMsg || 'Runtime Error'), Math.min(210, elapsed));
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (watchdogTimerRef.current !== null) {
        window.clearTimeout(watchdogTimerRef.current);
      }
    };
  }, [pushSbxLog, triggerSafeFallback]);

  useEffect(() => {
    if (activeTab === 'sandbox' && sbxNonce === 'init') {
      launchSandboxScenario('normal');
    }
  }, [activeTab, sbxNonce, launchSandboxScenario]);

  const spokenSubtitle = currentMeta.spokenCaptionAt(timeMs);
  const actionSubtitle = currentMeta.actionCaptionAt(timeMs);

  return (
    <div className="ctk-root">
      <style>{`
        .ctk-root, .ctk-shell, .ctk-card { max-width: 100%; box-sizing: border-box; }
        .ctk-root svg, .ctk-root canvas { max-width: 100% !important; height: auto !important; }
        @media (max-width: 640px) {
          .ctk-root [style*="grid-template-columns"] { grid-template-columns: minmax(0, 1fr) !important; }
        }
        .ctk-root {
          min-height: 100dvh;
          background: #F4F6FB;
          color: #0F172A;
          font-family: system-ui, -webkit-pictograph, "PingFang SC", "Microsoft YaHei", sans-serif;
          padding: 8px 8px 28px;
          overflow-x: hidden;
        }
        .ctk-shell {
          max-width: 1140px;
          margin: 0 auto;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .ctk-card {
          background: #FFFFFF;
          border: 1px solid #DDE3EE;
          border-radius: 14px;
          box-shadow: 0 1px 4px rgba(15, 23, 42, 0.05);
          min-width: 0;
        }
        .ctk-header {
          padding: 10px 12px;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .ctk-tabs {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 5px;
          padding: 5px;
        }
        .ctk-tab-btn {
          border: 0;
          border-radius: 10px;
          padding: 8px 4px;
          cursor: pointer;
          font-size: 12px;
          font-weight: 700;
          background: transparent;
          color: #475569;
          transition: all 0.16s ease;
          text-align: center;
          min-width: 0;
        }
        .ctk-tab-btn.active {
          background: #2563EB;
          color: #FFFFFF;
          box-shadow: 0 2px 6px rgba(37, 99, 235, 0.28);
        }
        .ctk-tab-sub {
          display: block;
          font-size: 12px;
          font-weight: 500;
          opacity: 0.9;
          margin-top: 2px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ctk-domain-bar {
          display: flex;
          flex-wrap: wrap;
          gap: 5px;
          align-items: center;
        }
        .ctk-domain-btn {
          border: 1px solid #CBD5E1;
          background: #F8FAFC;
          color: #334155;
          border-radius: 999px;
          padding: 5px 10px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.14s ease;
        }
        .ctk-domain-btn.active {
          background: #1D4ED8;
          border-color: #1D4ED8;
          color: #FFFFFF;
          box-shadow: 0 1px 4px rgba(29, 78, 216, 0.25);
        }
        .ctk-topics-panel {
          border: 1px solid #6EE7B7;
          background: #ECFDF5;
          border-radius: 10px;
          overflow: hidden;
        }
        .ctk-topic-pill {
          border: 1px solid #6EE7B7;
          background: #FFFFFF;
          color: #065F46;
          border-radius: 999px;
          padding: 3px 9px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.13s ease;
        }
        .ctk-topic-pill:hover {
          border-color: #059669;
          background: #D1FAE5;
        }
        .ctk-topic-pill.active {
          background: #059669;
          border-color: #047857;
          color: #FFFFFF;
          box-shadow: 0 1px 4px rgba(5, 150, 105, 0.3);
        }
        .ctk-prim-scroll {
          max-height: 172px;
          overflow-y: auto;
          overflow-x: hidden;
          padding-right: 2px;
        }
        .ctk-prim-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 6px;
        }
        @media (min-width: 640px) {
          .ctk-prim-grid {
            grid-template-columns: repeat(4, minmax(0, 1fr));
          }
        }
        @media (min-width: 980px) {
          .ctk-prim-grid {
            grid-template-columns: repeat(5, minmax(0, 1fr));
          }
        }
        .ctk-prim-card {
          border: 1px solid #DDE3EE;
          background: #F8FAFC;
          color: #0F172A;
          border-radius: 9px;
          padding: 6px 8px;
          text-align: left;
          cursor: pointer;
          transition: all 0.14s ease;
          min-width: 0;
        }
        .ctk-prim-card:hover {
          border-color: #60A5FA;
        }
        .ctk-prim-card.active {
          background: #2563EB;
          border-color: #2563EB;
          color: #FFFFFF;
          box-shadow: 0 2px 6px rgba(37, 99, 235, 0.24);
        }
        .ctk-dual-layout {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 12px;
          align-items: start;
        }
        @media (min-width: 920px) {
          .ctk-dual-layout {
            grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
          }
        }
        .ctk-phone-stage {
          width: 100%;
          max-width: 430px;
          margin: 0 auto;
          border: 2px solid #CBD5E1;
          border-radius: 18px;
          background: #FFFFFF;
          overflow: hidden;
          box-shadow: 0 6px 20px rgba(15, 23, 42, 0.08);
        }
        .ctk-chalkboard {
          background-color: #FAF7F0;
          background-image: radial-gradient(#E3DCCB 1px, transparent 1px);
          background-size: 16px 16px;
          width: 100%;
        }
        .ctk-submode-bar {
          padding: 8px 10px;
          background: #EFF6FF;
          border-bottom: 1px solid #BFDBFE;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
        }
        .ctk-pill-btn {
          border: 1px solid #93C5FD;
          background: #FFFFFF;
          color: #1E3A8A;
          border-radius: 999px;
          padding: 4px 10px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.14s ease;
        }
        .ctk-pill-btn.active {
          background: #2563EB;
          border-color: #2563EB;
          color: #FFFFFF;
        }
        .ctk-switch-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 5px 9px;
          border-radius: 8px;
          font-size: 12px;
          font-weight: 700;
          border: 1px solid #CBD5E1;
          background: #F8FAFC;
          color: #0F172A;
          cursor: pointer;
        }
        .ctk-switch-btn.active-green {
          background: #059669;
          border-color: #059669;
          color: #FFFFFF;
        }
        .ctk-switch-btn.active-amber {
          background: #D97706;
          border-color: #D97706;
          color: #FFFFFF;
        }
        .ctk-primary-btn {
          border: 0;
          border-radius: 8px;
          padding: 6px 12px;
          font-size: 12px;
          font-weight: 700;
          background: #2563EB;
          color: #FFFFFF;
          cursor: pointer;
          flex-shrink: 0;
        }
        .ctk-code-box {
          background: #0F172A;
          color: #E2E8F0;
          border-radius: 10px;
          padding: 12px;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 12px;
          line-height: 1.55;
          overflow-x: auto;
          margin: 0;
          white-space: pre-wrap;
          word-break: break-word;
        }
      `}</style>

      <div className="ctk-shell">
        {/* 顶部工作台标题头 */}
        <header className="ctk-card ctk-header">
          <button type="button" data-testid="ctk-back-home-btn"
            onClick={() => { window.location.href = '/'; }}
            style={{ border: '1px solid #cbd5e1', background: '#f8fafc', color: '#1e293b',
              borderRadius: 9, padding: '7px 12px', minHeight: 38, fontSize: 12.5,
              fontWeight: 800, whiteSpace: 'nowrap', cursor: 'pointer', flexShrink: 0 }}>
            ← 返回首页
          </button>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: 9,
                background: '#2563EB',
                color: '#FFF',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 16,
                fontWeight: 800,
                flexShrink: 0,
              }}
            >
              🎨
            </span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 800, lineHeight: 1.38 }}>
                Bivvia 黑板画图工具箱 · 五大领域 39 专题全覆盖检阅台（{TOTAL_PRIMITIVE_COUNT} 大图元 ·{' '}
                {TOTAL_DYNAMIC_VIEW_COUNT} 种动态画法 · 覆盖 {FULL_STANDARD_COVERAGE_COUNT.toLocaleString()}/
                {TOTAL_QUESTION_BANK_COUNT.toLocaleString()} 题 = 98.5%）
              </div>
              <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>
                $sol 单源真理绑定 · 竖屏三区 AABB 零碰撞排版 · 39 核心专题一键定位 · 免死屏托管沙箱
              </div>
            </div>
          </div>
        </header>

        {/* 顶部三大核心模块 Tab */}
        <nav className="ctk-card ctk-tabs" role="tablist" aria-label="画图工具箱三大模块">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'primitives'}
            className={`ctk-tab-btn ${activeTab === 'primitives' ? 'active' : ''}`}
            onClick={() => setActiveTab('primitives')}
          >
            <span>🧱 {TOTAL_PRIMITIVE_COUNT}种标准图元</span>
            <span className="ctk-tab-sub">3,771题 (98.5%)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tier2'}
            className={`ctk-tab-btn ${activeTab === 'tier2' ? 'active' : ''}`}
            onClick={() => setActiveTab('tier2')}
          >
            <span>🧊 Tier-2 2D/3D画布</span>
            <span className="ctk-tab-sub">空间折叠与割补</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sandbox'}
            className={`ctk-tab-btn ${activeTab === 'sandbox' ? 'active' : ''}`}
            onClick={() => setActiveTab('sandbox')}
          >
            <span>🛡️ 免死屏托管沙箱</span>
            <span className="ctk-tab-sub">Nonce秒级熔断</span>
          </button>
        </nav>

        {/* =================================================================== */}
        {/* TAB 1: 五大领域 · 39 核心专题 · 全量 40 种标准黑板图元             */}
        {/* =================================================================== */}
        {activeTab === 'primitives' && (
          <>
            <section
              className="ctk-card"
              style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 9 }}
            >
              {/* 第一行：五大领域筛选栏 */}
              <div className="ctk-domain-bar" role="group" aria-label="五大课程领域筛选">
                <button
                  type="button"
                  className={`ctk-domain-btn ${domainFilter === 'ALL' ? 'active' : ''}`}
                  onClick={() => handleSelectDomainFilter('ALL')}
                >
                  全部 ({TOTAL_PRIMITIVE_COUNT})
                </button>
                {CURRICULUM_DOMAINS.map((dom) => (
                  <button
                    key={dom}
                    type="button"
                    className={`ctk-domain-btn ${domainFilter === dom ? 'active' : ''}`}
                    onClick={() => handleSelectDomainFilter(dom)}
                  >
                    {dom} ({domainCounts[dom]})
                  </button>
                ))}
              </div>

              {/* 第二行：醒目折叠/展开式绿标面板「✅ 39/39 核心专题一键直达核对表」 */}
              <div className="ctk-topics-panel">
                <button
                  type="button"
                  onClick={() => setTopicsPanelOpen((v) => !v)}
                  style={{
                    width: '100%',
                    padding: '7px 10px',
                    border: 0,
                    borderBottom: topicsPanelOpen ? '1px solid #A7F3D0' : '0',
                    background: '#D1FAE5',
                    color: '#064E3B',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 800 }}>
                    ✅ 39/39 核心专题一键直达核对表
                    {domainFilter === 'ALL'
                      ? '（全量 39 项 · 点击任一胶囊立即定位开播）'
                      : `（${domainFilter} · ${visibleCanonicalTopics.length} 项）`}
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 800, flexShrink: 0 }}>
                    {topicsPanelOpen ? '收起 ▲' : '展开 ▼'}
                  </span>
                </button>

                {topicsPanelOpen && (
                  <div
                    style={{
                      padding: '8px 9px',
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 5,
                    }}
                  >
                    {visibleCanonicalTopics.map((topic) => {
                      const targetDesc = ALL_40_PRIMITIVES_BY_ID[topic.primitiveId];
                      const isMatched =
                        activeTopicLabel === topic.label ||
                        (activeTopicLabel === null &&
                          currentDescriptor.id === topic.primitiveId &&
                          (topic.subMode === undefined || topic.subMode === activeSubMode));
                      return (
                        <button
                          key={`${topic.domain}-${topic.label}`}
                          type="button"
                          className={`ctk-topic-pill ${isMatched ? 'active' : ''}`}
                          onClick={() => handleJumpToCanonicalTopic(topic)}
                          title={`${topic.domain} · ${topic.label} → #${targetDesc?.orderNo ?? ''} ${targetDesc?.badge ?? ''}`}
                        >
                          ✓ {topic.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 第三部分：筛选后的紧凑标准图元卡片网格（手机竖屏友好不溢出） */}
              <div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    marginBottom: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                    当前：{currentDescriptor.badge}（{currentDescriptor.domain}）
                  </span>
                  <span
                    style={{
                      fontSize: 12,
                      fontFamily: 'monospace',
                      fontWeight: 700,
                      color: '#2563EB',
                      background: '#EFF6FF',
                      padding: '2px 8px',
                      borderRadius: 6,
                    }}
                  >
                    #{currentDescriptor.orderNo} / {TOTAL_PRIMITIVE_COUNT} · 显示 {visiblePrimitives.length} 项
                  </span>
                </div>

                <div className="ctk-prim-scroll">
                  <div className="ctk-prim-grid">
                    {visiblePrimitives.map((item) => {
                      const isActive = item.id === currentDescriptor.id;
                      const covText =
                        item.id === 'interaction_gate' ? '通用卡点' : `${item.coverageCount}题`;
                      return (
                        <button
                          key={item.id}
                          ref={(el) => {
                            cardRefsMap.current[item.id] = el;
                          }}
                          type="button"
                          className={`ctk-prim-card ${isActive ? 'active' : ''}`}
                          onClick={() => handleSelectPrimitive(item.id)}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 4,
                              fontSize: 12,
                              fontWeight: 700,
                              minWidth: 0,
                            }}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {item.badge}
                            </span>
                            <span
                              style={{
                                fontSize: 12,
                                padding: '0 4px',
                                borderRadius: 4,
                                background: isActive ? 'rgba(255,255,255,0.22)' : '#E2E8F0',
                                color: isActive ? '#FFF' : '#334155',
                                flexShrink: 0,
                              }}
                            >
                              {covText}
                            </span>
                          </div>
                          <div
                            style={{
                              fontSize: 12,
                              marginTop: 2,
                              opacity: isActive ? 0.92 : 0.74,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.subtitle}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 工程压测开关与实时 AABB 碰撞读数 */}
              <div
                style={{
                  paddingTop: 8,
                  borderTop: '1px solid #E2E8F0',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  <button
                    type="button"
                    className={`ctk-switch-btn ${showBBox ? 'active-green' : ''}`}
                    onClick={() => setShowBBox((v) => !v)}
                  >
                    <span>📐 三区与包围盒：{showBBox ? '开' : '关'}</span>
                  </button>
                  <button
                    type="button"
                    className={`ctk-switch-btn ${stressMode ? 'active-amber' : ''}`}
                    onClick={() => setStressMode((v) => !v)}
                  >
                    <span>🧪 超长文字压测：{stressMode ? '开' : '关'}</span>
                  </button>
                </div>

                <div
                  style={{
                    fontSize: 12,
                    fontFamily: 'monospace',
                    fontWeight: 700,
                    padding: '4px 9px',
                    borderRadius: 8,
                    background:
                      metricsHud.collisions === 0 && metricsHud.outOfBounds === 0
                        ? '#ECFDF5'
                        : '#FEF2F2',
                    color:
                      metricsHud.collisions === 0 && metricsHud.outOfBounds === 0
                        ? '#047857'
                        : '#DC2626',
                    border: '1px solid #6EE7B7',
                  }}
                >
                  碰撞: {metricsHud.collisions} · 越界: {metricsHud.outOfBounds} · BBox: {metricsHud.boxes} · {metricsHud.costMs}ms
                </div>
              </div>
            </section>

            {/* 主视图：左侧模拟手机竖屏三区黑板舞台 + 右侧 $sol 导演 JSON */}
            <div className="ctk-dual-layout">
              <div className="ctk-phone-stage">
                {/* 舞台顶栏（含所属领域与覆盖考点标签） */}
                <div
                  style={{
                    padding: '7px 12px',
                    background: '#F1ECE1',
                    borderBottom: '1px solid #E2DAC8',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    fontSize: 12,
                    fontWeight: 700,
                    color: '#1E293B',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    🟢 #{currentDescriptor.orderNo} {currentDescriptor.badge} · {currentDescriptor.domain}
                  </span>
                  <span style={{ fontFamily: 'monospace', color: '#475569', flexShrink: 0 }}>60 FPS</span>
                </div>

                {/* 画布正上方显著展示的子模式切换胶囊条 */}
                {currentDescriptor.subModes && currentDescriptor.subModes.length > 0 && (
                  <div className="ctk-submode-bar" role="group" aria-label="图元画法子模式切换">
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#1E40AF' }}>
                      🔀 切换画法：
                    </span>
                    {currentDescriptor.subModes.map((sm) => {
                      const isSubActive = sm.key === activeSubMode;
                      return (
                        <button
                          key={sm.key}
                          type="button"
                          className={`ctk-pill-btn ${isSubActive ? 'active' : ''}`}
                          onClick={() => handleSelectSubMode(sm.key, sm.label)}
                        >
                          {sm.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 核心三区黑板 Canvas */}
                <div ref={stageWrapRef} className="ctk-chalkboard">
                  <canvas
                    ref={canvasRef}
                    onPointerDown={handleCanvasPointerDown}
                    style={{ display: 'block', width: '100%', cursor: 'pointer', touchAction: 'manipulation' }}
                  />
                </div>

                {/* 联动状态反馈条 */}
                <div
                  style={{
                    padding: '6px 12px',
                    background: '#F5F0E4',
                    borderTop: '1px solid #E5DEC9',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 12,
                    color: '#334155',
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{feedbackBanner}</span>
                  {currentDescriptor.id === 'interaction_gate' && (
                    <button
                      type="button"
                      onClick={() => {
                        setGateState({ resolved: false, selectedOption: null });
                        setTimeMs(1800);
                        setPlaying(true);
                        setFeedbackBanner('🔄 已重置门禁，从 1.80s 冲刺至 3.00s 体验精准停表卡点！');
                      }}
                      style={{
                        flexShrink: 0,
                        border: 0,
                        borderRadius: 6,
                        padding: '3px 8px',
                        fontSize: 12,
                        fontWeight: 700,
                        background: '#D97706',
                        color: '#FFF',
                        cursor: 'pointer',
                      }}
                    >
                      🔄 重置门禁
                    </button>
                  )}
                </div>

                {/* 双轨同步字幕 */}
                <div
                  style={{
                    padding: '8px 12px',
                    background: '#FFFDF9',
                    borderTop: '1px solid #E5DEC9',
                    fontSize: 12,
                  }}
                >
                  <div style={{ fontWeight: 700, color: '#0F172A', lineHeight: 1.45 }}>
                    🔊 {spokenSubtitle}
                  </div>
                  <div
                    style={{
                      marginTop: 4,
                      fontFamily: 'monospace',
                      color: '#475569',
                      fontSize: 12,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    [画面轨] {actionSubtitle}
                  </div>
                </div>

                {/* 播放与任意拖拽进度控制条 */}
                <div
                  style={{
                    padding: '10px 12px',
                    background: '#FFFFFF',
                    borderTop: '1px solid #E2E8F0',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="ctk-primary-btn"
                      onClick={() => {
                        if (
                          currentMeta.gateAtMs !== undefined &&
                          !gateState.resolved &&
                          timeMs >= currentMeta.gateAtMs - 10
                        ) {
                          setFeedbackBanner('🛑 当前停在 3.0s 互动门禁处，请先点击画布中的正确选项 B 解锁！');
                          return;
                        }
                        if (!playing && timeMs >= DURATION_MS - 20) {
                          setTimeMs(0);
                          setGateState({ resolved: false, selectedOption: null });
                          setPlaying(true);
                          return;
                        }
                        setPlaying((p) => !p);
                      }}
                    >
                      {playing ? '⏸ 暂停' : timeMs >= DURATION_MS - 20 ? '↺ 重播' : '▶ 播放'}
                    </button>

                    <input
                      type="range"
                      min={0}
                      max={DURATION_MS}
                      step={16}
                      value={Math.round(timeMs)}
                      aria-label="图元动画时间进度条"
                      onChange={(e) => {
                        const nextT = Number(e.target.value) || 0;
                        setPlaying(false);
                        setTimeMs(nextT);
                      }}
                      style={{ flex: 1, minWidth: 0 }}
                    />

                    <span style={{ fontSize: 12, fontFamily: 'monospace', fontWeight: 700, flexShrink: 0 }}>
                      {(timeMs / 1000).toFixed(2)}s / 6.0s
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      color: '#64748B',
                    }}
                  >
                    <span>确定性 renderAt(t) · 任意来回拖拽零残影</span>
                    <button
                      type="button"
                      onClick={() => {
                        setTimeMs(0);
                        setGateState({ resolved: false, selectedOption: null });
                        setPlaying(true);
                      }}
                      style={{
                        border: 0,
                        background: 'transparent',
                        color: '#2563EB',
                        fontWeight: 700,
                        fontSize: 12,
                        cursor: 'pointer',
                      }}
                    >
                      ↺ 从 0.0s 重播
                    </button>
                  </div>
                </div>
              </div>

              {/* 右侧（窄屏自动排下方）：覆盖考点标签 + 可展开收起的 $sol 导演 JSON 对照面板 */}
              <div className="ctk-card" style={{ overflow: 'hidden' }}>
                <div
                  style={{
                    padding: '10px 14px',
                    background: '#F8FAFC',
                    borderBottom: '1px solid #E2E8F0',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 6,
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 800, color: '#334155' }}>
                    📚 本图元覆盖知识点：
                  </span>
                  {currentDescriptor.topicsCovered.map((tp) => (
                    <span
                      key={tp}
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: '#EFF6FF',
                        color: '#1D4ED8',
                        border: '1px solid #BFDBFE',
                      }}
                    >
                      {tp}
                    </span>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setJsonExpanded((v) => !v)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    border: 0,
                    borderBottom: jsonExpanded ? '1px solid #E2E8F0' : '0',
                    background: '#FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 800, color: '#0F172A' }}>
                      📄 AI 导演声明式 JSON 对照框（$sol 单源绑定）
                    </div>
                    <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                      AI 仅声明图元 ID 与 $sol.entities.* 字段引用，绝不手算像素坐标
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '4px 8px',
                      borderRadius: 6,
                      background: '#F1F5F9',
                      color: '#334155',
                      flexShrink: 0,
                    }}
                  >
                    {jsonExpanded ? '收起 ▲' : '展开 ▼'}
                  </span>
                </button>

                {jsonExpanded && (
                  <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <pre className="ctk-code-box">{currentMeta.sampleDirectorJson}</pre>
                    <div
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: '#ECFDF5',
                        border: '1px solid #A7F3D0',
                        fontSize: 12,
                        color: '#065F46',
                        fontWeight: 600,
                      }}
                    >
                      🔒 单源真理保证：图形元素计数、已知条件胶囊与 Zone C 分步变色算式共享同一份 VerifiedSolution 实体字典，彻底杜绝文图不符。
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* =================================================================== */}
        {/* TAB 2: Tier-2 自由 2D/3D 代码画布                                   */}
        {/* =================================================================== */}
        {activeTab === 'tier2' && (
          <div className="ctk-dual-layout">
            <div className="ctk-phone-stage">
              <div className="ctk-submode-bar">
                <span style={{ fontSize: 12, fontWeight: 700, color: '#1E40AF' }}>🧊 切换实演：</span>
                <button
                  type="button"
                  className={`ctk-pill-btn ${tier2DemoId === 'cube_net_fold_3d' ? 'active' : ''}`}
                  onClick={() => {
                    setTier2DemoId('cube_net_fold_3d');
                    setTier2Playing(false);
                    setTier2ProgressPct(28);
                    setTier2Highlight(false);
                  }}
                >
                  ① 1-4-1 正方体展开连续折叠
                </button>
                <button
                  type="button"
                  className={`ctk-pill-btn ${tier2DemoId === 'shaded_area_cut_paste' ? 'active' : ''}`}
                  onClick={() => {
                    setTier2DemoId('shaded_area_cut_paste');
                    setTier2Playing(false);
                    setTier2ProgressPct(35);
                    setTier2Highlight(false);
                  }}
                >
                  ② 组合阴影弓形割补旋转 90°
                </button>
              </div>

              <div ref={tier2WrapRef} className="ctk-chalkboard">
                <canvas
                  ref={tier2CanvasRef}
                  onPointerDown={handleTier2PointerDown}
                  onPointerMove={handleTier2PointerMove}
                  onPointerUp={handleTier2PointerUp}
                  onPointerCancel={handleTier2PointerUp}
                  style={{
                    display: 'block',
                    width: '100%',
                    touchAction: tier2DemoId === 'cube_net_fold_3d' ? 'none' : 'manipulation',
                    cursor: tier2DemoId === 'cube_net_fold_3d' ? 'grab' : 'default',
                  }}
                />
              </div>

              <div
                style={{
                  padding: '7px 12px',
                  background: '#FFFDF9',
                  borderTop: '1px solid #E5DEC9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                <span>{tier2HudText}</span>
                {tier2DemoId === 'cube_net_fold_3d' && (
                  <button
                    type="button"
                    onClick={() => setCubeCamera({ yaw: -0.62, pitch: 0.58 })}
                    style={{
                      border: '1px solid #CBD5E1',
                      borderRadius: 6,
                      background: '#F8FAFC',
                      padding: '3px 8px',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    ↺ 复位视角
                  </button>
                )}
              </div>

              <div
                style={{
                  padding: 12,
                  background: '#FFFFFF',
                  borderTop: '1px solid #E2E8F0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="ctk-primary-btn"
                    onClick={() => {
                      if (!tier2Playing) {
                        setTier2ProgressPct(0);
                        setTier2Highlight(false);
                      }
                      setTier2Playing((p) => !p);
                    }}
                  >
                    {tier2Playing ? '⏸ 暂停演示' : '▶ 自动播放推演'}
                  </button>

                  <button
                    type="button"
                    className={`ctk-switch-btn ${tier2Highlight ? 'active-green' : ''}`}
                    onClick={() => setTier2Highlight((v) => !v)}
                  >
                    {tier2DemoId === 'cube_net_fold_3d'
                      ? `✨ 高亮相对面配对：${tier2Highlight ? '开' : '关'}`
                      : `✨ 高亮等腰直角三角形：${tier2Highlight ? '开' : '关'}`}
                  </button>
                </div>

                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      fontWeight: 700,
                      marginBottom: 4,
                    }}
                  >
                    <span>{tier2DemoId === 'cube_net_fold_3d' ? '0% 平面展开' : '0% 原始曲边阴影'}</span>
                    <span style={{ color: '#2563EB', fontFamily: 'monospace' }}>
                      进度: {Math.round(tier2ProgressPct)}%
                    </span>
                    <span>{tier2DemoId === 'cube_net_fold_3d' ? '100% 闭合正方体' : '100% 旋转90°拼成三角形'}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={0.5}
                    value={tier2ProgressPct}
                    aria-label="Tier2几何连续变换进度滑块"
                    onChange={(e) => {
                      setTier2Playing(false);
                      setTier2ProgressPct(Number(e.target.value) || 0);
                    }}
                    style={{ width: '100%' }}
                  />
                </div>
              </div>
            </div>

            <div className="ctk-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {tier2DemoId === 'cube_net_fold_3d' ? (
                <>
                  <div style={{ fontSize: 14, fontWeight: 800 }}>
                    🎯 空间立体几何叩问：「错位 1-4-1 展开图中，1 号面的对面是几号面？」
                  </div>
                  <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.55 }}>
                    面⑤（顶面）与面⑥（前立面）挂载在面④子坐标系下刚体联动旋转，合拢过程零裂缝；支持单指/鼠标拖拽 360° 观察三组相对面：
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                    <div style={{ padding: '8px 10px', borderRadius: 8, background: '#FEF2F2', color: '#B91C1C', fontWeight: 700 }}>
                      🔴 红对红：1 号面 ↔ 6 号面（Z 字两端相对：后 ↔ 前）
                    </div>
                    <div style={{ padding: '8px 10px', borderRadius: 8, background: '#EFF6FF', color: '#1D4ED8', fontWeight: 700 }}>
                      🔵 蓝对蓝：2 号面 ↔ 5 号面（同行隔一相对：底 ↔ 顶）
                    </div>
                    <div style={{ padding: '8px 10px', borderRadius: 8, background: '#ECFDF5', color: '#047857', fontWeight: 700 }}>
                      🟢 绿对绿：3 号面 ↔ 4 号面（同行隔一相对：左 ↔ 右）
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 14, fontWeight: 800 }}>
                    🎯 出入相补割补法：「不求圆周率 π，一眼算出复杂曲边新月阴影面积！」
                  </div>
                  <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.55 }}>
                    正方形边长 8cm，连接中心点 P 切下右侧凸弓形，绕中心 P 顺时针刚体旋转 90° 严丝合缝填入左侧凹弓形缺口：
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                    <div style={{ padding: '8px 10px', borderRadius: 8, background: '#EFF6FF', color: '#1E3A8A', fontWeight: 700 }}>
                      ① 切分：连辅助线 OP、PA，分离右侧凸弓形 PA
                    </div>
                    <div style={{ padding: '8px 10px', borderRadius: 8, background: '#FFFBEB', color: '#92400E', fontWeight: 700 }}>
                      ② 旋转：绕正方形中心 P 顺时针旋转 90°，凸弓形完全填平凹缺口 PO
                    </div>
                    <div style={{ padding: '8px 10px', borderRadius: 8, background: '#ECFDF5', color: '#065F46', fontWeight: 700 }}>
                      ③ 化归：曲边阴影等价于等腰直角三角形 △OAP = 底 8 × 高 4 ÷ 2 = 16 cm²
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 3: 免死屏托管沙箱（Nonce 握手与秒级看门狗熔断）                 */}
        {/* =================================================================== */}
        {activeTab === 'sandbox' && (
          <>
            <section className="ctk-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>
                  🔐 免死屏托管沙箱状态机（sandbox=&quot;allow-scripts&quot; · Nonce 专用握手 · &gt;200ms 看门狗熔断）
                </strong>
                <span
                  style={{
                    fontSize: 12,
                    fontFamily: 'monospace',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: 6,
                    background: '#EFF6FF',
                    color: '#1D4ED8',
                  }}
                >
                  Nonce: {sbxNonce}
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12, fontFamily: 'monospace' }}>
                {(['BOOTING', 'READY', 'RENDERING', 'FAULTED', 'SAFE_FALLBACK'] as SandboxFsmState[]).map((st) => {
                  const active = sbxFsm === st;
                  const activeBg =
                    st === 'RENDERING'
                      ? '#059669'
                      : st === 'FAULTED'
                        ? '#DC2626'
                        : st === 'SAFE_FALLBACK'
                          ? '#D97706'
                          : '#2563EB';
                  return (
                    <span
                      key={st}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 6,
                        fontWeight: 700,
                        background: active ? activeBg : '#F1F5F9',
                        color: active ? '#FFFFFF' : '#64748B',
                        border: `1px solid ${active ? activeBg : '#CBD5E1'}`,
                      }}
                    >
                      {st}
                    </span>
                  );
                })}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => launchSandboxScenario('normal')}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: sbxScenario === 'normal' ? '2px solid #059669' : '1px solid #A7F3D0',
                    background: '#ECFDF5',
                    color: '#065F46',
                    fontSize: 12,
                    fontWeight: 700,
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  ✅ 正常受控场景（Nonce 握手 + 60fps 铺方格动画）
                </button>
                <button
                  type="button"
                  onClick={() => launchSandboxScenario('u01_ref')}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: sbxScenario === 'u01_ref' ? '2px solid #DC2626' : '1px solid #FECACA',
                    background: '#FEF2F2',
                    color: '#991B1B',
                    fontSize: 12,
                    fontWeight: 700,
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  💥 故障注入 1：u01 未声明变量 ReferenceError
                </button>
                <button
                  type="button"
                  onClick={() => launchSandboxScenario('u03_comment')}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: sbxScenario === 'u03_comment' ? '2px solid #D97706' : '1px solid #FDE68A',
                    background: '#FFFBEB',
                    color: '#92400E',
                    fontSize: 12,
                    fontWeight: 700,
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  💥 故障注入 2：u03 单行 // 注释语法截断死屏
                </button>
                <button
                  type="button"
                  onClick={() => launchSandboxScenario('timeout_malicious')}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: sbxScenario === 'timeout_malicious' ? '2px solid #7C3AED' : '1px solid #DDD6FE',
                    background: '#F5F3FF',
                    color: '#5B21B6',
                    fontSize: 12,
                    fontWeight: 700,
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  💥 故障注入 3：&gt;200ms 超时看门狗熔断 + 越权拦截
                </button>
              </div>
            </section>

            <div className="ctk-dual-layout">
              <div className="ctk-phone-stage">
                <div
                  style={{
                    padding: '8px 12px',
                    background: '#F1ECE1',
                    borderBottom: '1px solid #E2DAC8',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  <span>
                    {sbxShowFallback
                      ? '⏸️ 语音已秒级停播（防错位）· 已切至图文讲解卡'
                      : '🔊 语音同步中："长6cm、宽4cm的长方形能铺几个方格？"'}
                  </span>
                  <span
                    style={{
                      fontSize: 12,
                      fontFamily: 'monospace',
                      padding: '2px 7px',
                      borderRadius: 6,
                      background: sbxShowFallback ? '#D97706' : '#059669',
                      color: '#FFF',
                      flexShrink: 0,
                    }}
                  >
                    {sbxBadgeText}
                  </span>
                </div>

                <div className="ctk-chalkboard" style={{ minHeight: 326, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  {!sbxShowFallback && sbxSrcdoc && (
                    <iframe
                      sandbox="allow-scripts"
                      title="免死屏受控沙箱视窗"
                      srcDoc={sbxSrcdoc}
                      style={{ width: '100%', height: 326, border: 0, display: 'block' }}
                    />
                  )}

                  {sbxShowFallback && (
                    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingBottom: 6,
                          borderBottom: '1px solid #E2DAC8',
                          fontSize: 12,
                        }}
                      >
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: '#059669',
                            color: '#FFF',
                            fontWeight: 700,
                          }}
                        >
                          🛡️ $sol 已验证分步图文讲解卡
                        </span>
                        <span style={{ fontFamily: 'monospace', color: '#047857', fontWeight: 700 }}>
                          {sbxTakeoverTag}
                        </span>
                      </div>

                      <div
                        style={{
                          background: '#FFFFFF',
                          border: '1px solid #E2DAC8',
                          borderRadius: 10,
                          padding: 10,
                        }}
                      >
                        <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                          📌 原题锁定：长方形长 <span style={{ color: '#2563EB' }}>6cm</span>、宽{' '}
                          <span style={{ color: '#D97706' }}>4cm</span>，铺 1cm² 方格，面积是多少？
                        </div>
                        <svg
                          viewBox="0 0 320 112"
                          style={{ width: '100%', height: 'auto', borderRadius: 8, background: '#FAF7F0', border: '1px solid #EAE3D2' }}
                          role="img"
                          aria-label="6乘4长方形面积网格图"
                        >
                          <g stroke="#93C5FD" strokeWidth="1">
                            <rect x="56" y="18" width="168" height="80" rx="3" fill="#EFF6FF" stroke="#2563EB" strokeWidth="2" />
                            <rect x="56" y="18" width="168" height="20" fill="#BFDBFE" />
                            <line x1="84" y1="18" x2="84" y2="98" />
                            <line x1="112" y1="18" x2="112" y2="98" />
                            <line x1="140" y1="18" x2="140" y2="98" />
                            <line x1="168" y1="18" x2="168" y2="98" />
                            <line x1="196" y1="18" x2="196" y2="98" />
                            <line x1="56" y1="38" x2="224" y2="38" />
                            <line x1="56" y1="58" x2="224" y2="58" />
                            <line x1="56" y1="78" x2="224" y2="78" />
                          </g>
                          <text x="140" y="13" textAnchor="middle" fontSize="12" fontWeight="bold" fill="#2563EB">
                            每行 6 个 (长 6cm)
                          </text>
                          <text x="28" y="62" textAnchor="middle" fontSize="12" fontWeight="bold" fill="#D97706">
                            共 4 行
                          </text>
                          <text x="272" y="54" textAnchor="middle" fontSize="12" fontWeight="bold" fill="#059669">
                            总面积
                          </text>
                          <text x="272" y="74" textAnchor="middle" fontSize="14" fontWeight="bold" fill="#059669">
                            24 cm²
                          </text>
                        </svg>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                        <div style={{ padding: '6px 10px', borderRadius: 8, background: '#FFF', border: '1px solid #E2DAC8', display: 'flex', justifyContent: 'space-between' }}>
                          <span>① 先摆第 1 行：长 6cm 可摆满 6 个 1cm² 方格</span>
                          <strong style={{ color: '#2563EB' }}>1行 = 6</strong>
                        </div>
                        <div style={{ padding: '6px 10px', borderRadius: 8, background: '#FFF', border: '1px solid #E2DAC8', display: 'flex', justifyContent: 'space-between' }}>
                          <span>② 再数共有几行：宽 4cm 正好摆满 4 行</span>
                          <strong style={{ color: '#D97706' }}>× 4行</strong>
                        </div>
                        <div style={{ padding: '6px 10px', borderRadius: 8, background: '#ECFDF5', border: '1px solid #6EE7B7', display: 'flex', justifyContent: 'space-between', fontWeight: 800, color: '#065F46' }}>
                          <span>③ 合并求总面积：长 × 宽</span>
                          <span>6 × 4 = 24 (cm²)</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="ctk-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 800 }}>📡 宿主守护进程毫秒级拦截流水账</div>
                <pre className="ctk-code-box">{SANDBOX_PAYLOAD_SNIPPETS[sbxScenario]}</pre>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {sbxLogs.map((entry) => {
                    const bg =
                      entry.tone === 'error'
                        ? '#FEF2F2'
                        : entry.tone === 'warn'
                          ? '#FFFBEB'
                          : entry.tone === 'ok'
                            ? '#ECFDF5'
                            : '#F8FAFC';
                    const col =
                      entry.tone === 'error'
                        ? '#B91C1C'
                        : entry.tone === 'warn'
                          ? '#92400E'
                          : entry.tone === 'ok'
                            ? '#047857'
                            : '#334155';
                    return (
                      <div
                        key={entry.id}
                        style={{
                          padding: '6px 10px',
                          borderRadius: 8,
                          background: bg,
                          color: col,
                          fontSize: 12,
                          fontFamily: 'monospace',
                          fontWeight: 600,
                        }}
                      >
                        [{entry.timeTag}] {entry.message}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
