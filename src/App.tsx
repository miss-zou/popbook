import React, { Suspense, lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  ChevronLeft,
  Eye,
  Flag,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Move3d,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  BalanceLogicParams,
  BarFractionParams,
  CameraPreset,
  ClockTimeMoneyParams,
  CountersBlocksParams,
  CubeNetParams,
  CubeRollParams,
  DataCoordsParams,
  EngineType,
  GridCell,
  GridFoldParams,
  LinearMotionParams,
  LiveGen3DParams,
  MotionExtendedParams,
  PiePigeonholeParams,
  PlaneMorpherParams,
  PopbookProblemItem,
  ProtractorShadowParams,
  SolidSliceParams,
  UniversalMathParams,
  VoxelContainerParams,
} from './core/schema';
import {
  solveCubeNet,
  solveGridFold,
  solveLinearMotion,
  solveSolidSlice,
} from './core/solvers';
import { solveCubeRoll } from './core/cubeRollSolver';
import { solveBarFraction, solveCountersBlocks } from './core/numberAlgebraSolvers';
import { solveBalanceLogic, solveMotionExtended } from './core/logicMotionExtSolvers';
import { solvePlaneMorpher, solveVoxelContainer } from './core/geometrySolidExtSolvers';
import { solveDataCoords, solveUniversalMath } from './core/dataUniversalSolvers';
import {
  solveClockTimeMoney,
  solvePiePigeonhole,
  solveProtractorShadow,
} from './core/curriculumCompleteSolvers';
import { buildLiveNarration } from './core/narrator';
import { buildSolutionScript } from './core/solutionScript';
import {
  CloudPageDetectResult,
  CloudScanSolveResult,
  DetectedPageProblemBox,
  NormalizedQuad4,
  PageRectificationMeta,
  confirmScanViaCloud,
  detectDocumentQuadViaCloud,
  detectPageProblemsViaCloud,
  getCurrentClientSeqId,
  normalizeDetectedQuad,
  solveScanViaCloud,
} from './core/apiClient';
import {
  readSavedTtsVoice,
  saveTtsVoice,
  TTS_VOICE_OPTIONS,
  ttsClient,
  TtsVoice,
} from './core/ttsClient';
import { useSolutionPlayer } from './core/useSolutionPlayer';
import {
  SolutionBottomPanel,
  SolutionStageOverlay,
  SolutionTopBanner,
} from './components/SolutionWalkthrough';
import {
  cropAndCompressImage,
  FULL_PAGE_CROP,
  GuardianComplianceBar,
  GuardianPrivacyModal,
  OutOfScopeRecoveryCard,
  ProblemFeedbackModal,
  RecognizedStemConfirmBanner,
  SingleProblemCropper,
  readGuardianConsent,
  saveGuardianConsent,
} from './components/FamilyTrialLoop';
import { TextProblemInput } from './components/TextProblemInput';
import { Live3DGeneratingProgress } from './components/Live3DGeneratingProgress';
import {
  buildPaddedCropRectFromBbox,
  getDetectedProblemKey,
  PageProblemBoxOverlay,
} from './components/PageProblemBoxOverlay';
import {
  AutoCapturedFrame,
  LiveCameraAutoScanner,
  resolvePostCameraCloseDestination,
} from './components/LiveCameraAutoScanner';
import {
  CornerAdjustConfirmPayload,
  PageCornerAdjuster,
} from './components/PageCornerAdjuster';
import { TeacherAdminConsole } from './components/TeacherAdminConsole';
import { resolveMultimodalSpecForProblem } from './core/multimodalSpecAdapter';

const StudioCompareLab = React.lazy(() => import('./components/StudioCompareLab'));
const MultiModalCaseShowcase = React.lazy(() => import('./components/MultiModalCaseShowcase'));
const UniversalMultimodalStage = React.lazy(() => import('./engines/UniversalMultimodalStage'));

function hasStudioCompareQueryParam(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('studioCompare') === '1';
  } catch {
    return false;
  }
}

function hasModeShowcaseQueryParam(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('modeShowcase') === '1';
  } catch {
    return false;
  }
}
import { installGlobalErrorHandlers, reportClientError } from './core/errorReporter';
import { POPBOOK_FEATURED_ITEMS, POPBOOK_LIBRARY } from './data/bsdb_library';
import { SELF_MODEL_LIVE3D_SHOWCASE_ITEMS } from './data/selfModelLive3dShowcase';
import {
  BSDB_12_BOOK_SPECS,
  BsdbBookId,
  resolveBookIdFromMeta,
} from './data/bsdb_12books_full_catalog';
import {
  BOOK_ID_SHORT_LABELS,
  convertExtractedItemToPopbookProblem,
  fetchFullBookCatalog,
  FullBookCatalogPayload,
  FullBookExtractedItem,
  resolveEngineType,
} from './data/fullBookCatalogLoader';

interface StageErrorBoundaryProps {
  engineType: string;
  stemText?: string;
  onRetry: () => void;
  children: React.ReactNode;
}

interface StageErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class StageErrorBoundary extends React.Component<
  StageErrorBoundaryProps,
  StageErrorBoundaryState
> {
  public state: StageErrorBoundaryState = { hasError: false, errorMessage: '' };

  public static getDerivedStateFromError(error: Error): StageErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'WebGL 或 3D 场景组件渲染异常',
    };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    reportClientError({
      level: 'ERROR',
      code: 'stage_3d_render_crash',
      route_or_engine: this.props.engineType,
      message: error?.message || '3D Stage render error',
      stem_preview: this.props.stemText,
      detail: [error?.stack, info?.componentStack].filter(Boolean).join('\n'),
    });
  }

  public render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          style={{
            height: 260,
            margin: '10px 12px',
            borderRadius: 14,
            background: '#fffbeb',
            border: '1.5px solid #fcd34d',
            padding: '18px 16px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 10,
          }}
        >
          <div style={{ fontSize: 14.5, fontWeight: 800, color: '#92400e' }}>
            ⚠️ 3D 画面加载遇到小问题
          </div>
          <div style={{ fontSize: 12, color: '#78350f', lineHeight: 1.45, maxWidth: 300 }}>
            下方的分步文字讲解和语音仍然可以正常使用，你也可以点击下方按钮重新加载 3D 画面。
          </div>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, errorMessage: '' });
              this.props.onRetry();
            }}
            style={{
              border: 'none',
              borderRadius: 999,
              background: '#2563eb',
              color: '#ffffff',
              padding: '8px 16px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              boxShadow: '0 2px 8px rgba(37, 99, 235, 0.25)',
            }}
          >
            🔄 重新加载 3D 画面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const GridFoldStage = lazy(() =>
  import('./engines/GridFoldStage').then((m) => ({ default: m.GridFoldStage }))
);
const LinearMotionStage = lazy(() =>
  import('./engines/LinearMotionStage').then((m) => ({ default: m.LinearMotionStage }))
);
const CubeNetStage = lazy(() =>
  import('./engines/CubeNetStage').then((m) => ({ default: m.CubeNetStage }))
);
const SolidSliceStage = lazy(() =>
  import('./engines/SolidSliceStage').then((m) => ({ default: m.SolidSliceStage }))
);
const CubeRollStage = lazy(() =>
  import('./engines/CubeRollStage').then((m) => ({ default: m.CubeRollStage }))
);
const CountersBlocksStage = lazy(() =>
  import('./engines/CountersBlocksStage').then((m) => ({ default: m.CountersBlocksStage }))
);
const BarFractionStage = lazy(() =>
  import('./engines/BarFractionStage').then((m) => ({ default: m.BarFractionStage }))
);
const BalanceLogicStage = lazy(() =>
  import('./engines/BalanceLogicStage').then((m) => ({ default: m.BalanceLogicStage }))
);
const MotionExtendedStage = lazy(() =>
  import('./engines/MotionExtendedStage').then((m) => ({ default: m.MotionExtendedStage }))
);
const PlaneMorpherStage = lazy(() =>
  import('./engines/PlaneMorpherStage').then((m) => ({ default: m.PlaneMorpherStage }))
);
const VoxelContainerStage = lazy(() =>
  import('./engines/VoxelContainerStage').then((m) => ({ default: m.VoxelContainerStage }))
);
const DataCoordsStage = lazy(() =>
  import('./engines/DataCoordsStage').then((m) => ({ default: m.DataCoordsStage }))
);
const UniversalMathStage = lazy(() =>
  import('./engines/UniversalMathStage').then((m) => ({ default: m.UniversalMathStage }))
);
const ClockMoneyStage = lazy(() =>
  import('./engines/ClockMoneyStage').then((m) => ({ default: m.ClockMoneyStage }))
);
const ProtractorShadowStage = lazy(() =>
  import('./engines/ProtractorShadowStage').then((m) => ({ default: m.ProtractorShadowStage }))
);
const PiePigeonholeStage = lazy(() =>
  import('./engines/PiePigeonholeStage').then((m) => ({ default: m.PiePigeonholeStage }))
);
const LiveGen3DStage = lazy(() =>
  import('./engines/LiveGen3DStage').then((m) => ({ default: m.LiveGen3DStage }))
);

const ENGINE_DISPLAY_BADGE: Record<EngineType, { label: string; bg: string; color: string }> = {
  GRID_FOLD_2D3D: { label: '📐 方格折纸引擎', bg: '#eff6ff', color: '#1d4ed8' },
  LINEAR_MOTION: { label: '🏃 直线行程引擎', bg: '#f0fdf4', color: '#15803d' },
  CUBE_NET_FOLD: { label: '🧊 展开折叠引擎', bg: '#fef3c7', color: '#b45309' },
  SOLID_SLICE: { label: '🔪 立体切截引擎', bg: '#f3e8ff', color: '#6d28d9' },
  CUBE_ROLL_STAMP: { label: '🎲 翻滚滚印引擎', bg: '#e0f2fe', color: '#0369a1' },
  COUNTERS_BLOCKS_3D: { label: '🧮 十格算理引擎', bg: '#ecfeff', color: '#0e7490' },
  BAR_FRACTION_3D: { label: '📊 条形分数引擎', bg: '#eef2ff', color: '#4338ca' },
  BALANCE_LOGIC_3D: { label: '⚖️ 天平逻辑引擎', bg: '#fef9c3', color: '#a16207' },
  MOTION_EXTENDED_3D: { label: '🚆 进阶行程引擎', bg: '#dcfce7', color: '#166534' },
  PLANE_MORPHER_3D: { label: '⭕ 割补变形引擎', bg: '#fce7f3', color: '#be185d' },
  VOXEL_CONTAINER_3D: { label: '🪨 容器体积引擎', bg: '#e0e7ff', color: '#3730a3' },
  DATA_COORDS_3D: { label: '📈 统计坐标引擎', bg: '#f0fdfa', color: '#0f766e' },
  UNIVERSAL_MATH_3D: { label: '🍵 统筹组合引擎', bg: '#ffedd5', color: '#c2410c' },
  CLOCK_TIME_MONEY_3D: { label: '🕒 钟表钱币引擎', bg: '#fef3c7', color: '#b45309' },
  PROTRACTOR_SHADOW_3D: { label: '🌗 量角阴影引擎', bg: '#e0e7ff', color: '#4338ca' },
  PIE_PIGEONHOLE_3D: { label: '🕊️ 扇形鸽巢引擎', bg: '#fae8ff', color: '#86198f' },
  LIVE_GEN_3D: { label: '✨ AI 实时专属 3D', bg: '#eef2ff', color: '#4f46e5' },
};

type ViewMode = 'home' | 'library' | 'scan_modal' | 'player';

const CUBE_NET_PRESETS: Array<{ name: string; params: CubeNetParams }> = [
  {
    name: '课本P14 (1-4-1型)',
    params: POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_5b_p14_cube_net')!.cubeNet!,
  },
  {
    name: '阶梯图 (2-3-1型)',
    params: {
      presetName: '阶梯展开图 (2-3-1型)',
      rootFaceId: 3,
      questionFaceIds: [1, 2, 3],
      faces: [
        { id: 1, row: 0, col: 0, label: '1', color: '#3b82f6' },
        { id: 2, row: 0, col: 1, label: '2', color: '#f59e0b' },
        { id: 3, row: 1, col: 1, label: '3', color: '#10b981' },
        { id: 4, row: 1, col: 2, label: '4', color: '#3b82f6' },
        { id: 5, row: 1, col: 3, label: '5', color: '#f59e0b' },
        { id: 6, row: 2, col: 3, label: '6', color: '#10b981' },
      ],
    },
  },
  {
    name: '反例：凹字重叠网',
    params: {
      presetName: '反例：凹字重叠网',
      rootFaceId: 3,
      questionFaceIds: [1, 4],
      faces: [
        { id: 1, row: 0, col: 0, label: '1', color: '#ef4444' },
        { id: 2, row: 1, col: 0, label: '2', color: '#3b82f6' },
        { id: 3, row: 1, col: 1, label: '3', color: '#10b981' },
        { id: 4, row: 0, col: 2, label: '4', color: '#ef4444' },
        { id: 5, row: 1, col: 2, label: '5', color: '#f59e0b' },
        { id: 6, row: 2, col: 1, label: '6', color: '#8b5cf6' },
      ],
    },
  },
];

/** Realistic simulated homework crop SVG for Scan Scenario B (with ample right-edge margin on 390px) */
const SimulatedHomeworkCropSvg: React.FC = () => (
  <svg
    viewBox="0 0 344 132"
    style={{
      width: '100%',
      maxHeight: 145,
      background: '#faf8f2',
      borderRadius: 10,
      border: '1px solid #e2e8f0',
      display: 'block',
    }}
  >
    <text x={14} y={22} fontSize={11} fontWeight={700} fill="#334155">
      3. 沿虚线把右半边折到左半边，涂色格能完全重合吗？
    </text>
    <g transform="translate(52, 34) rotate(-0.8)">
      {[0, 1].map((r) =>
        [0, 1, 2, 3].map((c) => {
          const shaded = (r === 0 && (c === 1 || c === 3)) || r === 1;
          return (
            <rect
              key={`${r}-${c}`}
              x={c * 38}
              y={r * 38}
              width={38}
              height={38}
              fill={shaded ? '#93c5fd' : '#ffffff'}
              stroke="#475569"
              strokeWidth={1.5}
            />
          );
        })
      )}
      {/* Slightly smudged pencil fold line near col 2|3 with amber highlight box */}
      <rect
        x={66}
        y={-6}
        width={20}
        height={88}
        rx={5}
        fill="rgba(245, 158, 11, 0.22)"
        stroke="#d97706"
        strokeWidth={2}
        strokeDasharray="4 2"
      />
      <line
        x1={76}
        y1={-4}
        x2={75}
        y2={80}
        stroke="#dc2626"
        strokeWidth={2.2}
        strokeDasharray="5 4"
      />
      <text x={162} y={44} fontSize={10.5} fontWeight={800} fill="#b45309">
        ← 确认折线位置
      </text>
    </g>
  </svg>
);

export default function App() {
  const [view, setView] = useState<ViewMode>('home');
  const [returnView, setReturnView] = useState<'home' | 'library' | 'scan_modal'>('home');
  const [tutorMode, setTutorMode] = useState<'explain' | 'explore'>('explain');
  const [explainStageKind, setExplainStageKind] = useState<'multimodal' | 'classic_3d'>('multimodal');
  const [explainAutoPlaySeq, setExplainAutoPlaySeq] = useState(0);
  const [explainInitialDelayMs, setExplainInitialDelayMs] = useState(0);
  const [activeItem, setActiveItem] = useState<PopbookProblemItem>(POPBOOK_LIBRARY[0]);
  const [actIndex, setActIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('top_ortho');
  const [allowOrbitTouch, setAllowOrbitTouch] = useState(false);
  const [show2DOverlay, setShow2DOverlay] = useState(false);
  const [showStemDrawer, setShowStemDrawer] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [ttsVoice, setTtsVoice] = useState<TtsVoice>(() => readSavedTtsVoice());
  const ttsStatus = useSyncExternalStore(
    ttsClient.subscribe,
    ttsClient.getStatus,
    ttsClient.getStatus
  );
  const [lightboxImage, setLightboxImage] = useState<{ url: string; caption: string } | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState<number>(1.8);

  // Editable live problem states (Single Source of Truth across all 16 engines)
  const [gridParams, setGridParams] = useState<GridFoldParams | null>(null);
  const [motionParams, setMotionParams] = useState<LinearMotionParams | null>(null);
  const [cubeParams, setCubeParams] = useState<CubeNetParams | null>(null);
  const [sliceParams, setSliceParams] = useState<SolidSliceParams | null>(null);
  const [cubeRollParams, setCubeRollParams] = useState<CubeRollParams | null>(null);
  const [countersParams, setCountersParams] = useState<CountersBlocksParams | null>(null);
  const [barFractionParams, setBarFractionParams] = useState<BarFractionParams | null>(null);
  const [balanceLogicParams, setBalanceLogicParams] = useState<BalanceLogicParams | null>(null);
  const [motionExtendedParams, setMotionExtendedParams] = useState<MotionExtendedParams | null>(null);
  const [planeMorpherParams, setPlaneMorpherParams] = useState<PlaneMorpherParams | null>(null);
  const [voxelContainerParams, setVoxelContainerParams] = useState<VoxelContainerParams | null>(null);
  const [dataCoordsParams, setDataCoordsParams] = useState<DataCoordsParams | null>(null);
  const [universalMathParams, setUniversalMathParams] = useState<UniversalMathParams | null>(null);
  const [clockTimeMoneyParams, setClockTimeMoneyParams] = useState<ClockTimeMoneyParams | null>(null);
  const [protractorShadowParams, setProtractorShadowParams] = useState<ProtractorShadowParams | null>(null);
  const [piePigeonholeParams, setPiePigeonholeParams] = useState<PiePigeonholeParams | null>(null);
  const [liveGen3DParams, setLiveGen3DParams] = useState<LiveGen3DParams | null>(null);
  const [isGeneratingLive3DInPlayer, setIsGeneratingLive3DInPlayer] = useState<boolean>(false);
  const [live3DPlayerError, setLive3DPlayerError] = useState<string | null>(null);
  const [selectedCubeFace, setSelectedCubeFace] = useState<number | null>(null);

  // Quick guess & homework loop state
  const [guessChoice, setGuessChoice] = useState<number | null>(null);
  const [showClue, setShowClue] = useState(false);
  const [showMisconception, setShowMisconception] = useState(false);
  const [showFullAnswer, setShowFullAnswer] = useState(false);
  const [showQuizModal, setShowQuizModal] = useState(false);
  const [quizChoice, setQuizChoice] = useState<number | null>(null);
  const [forceShowQuizExplanation, setForceShowQuizExplanation] = useState(false);
  const quizSectionRef = useRef<HTMLDivElement | null>(null);

  // Textbook Library Grade × Semester dual-layer filter, Full-Book Page Mode & Teacher Admin Console state
  const [libraryMode, setLibraryMode] = useState<'core_units' | 'full_book'>('core_units');
  const [selectedFullBookId, setSelectedFullBookId] = useState<BsdbBookId>('1A');
  const [fullBookCatalog, setFullBookCatalog] = useState<FullBookCatalogPayload | null>(null);
  const [fullBookLoading, setFullBookLoading] = useState<boolean>(false);
  const [fullBookReloadSeq, setFullBookReloadSeq] = useState<number>(0);
  const [fullBookUnitFilter, setFullBookUnitFilter] = useState<string>('全部');
  const [fullBookPageFilter, setFullBookPageFilter] = useState<number | 'all'>('all');
  const [fullBookAnimFilter, setFullBookAnimFilter] = useState<'all' | 'animated' | 'text_only'>(
    'all'
  );
  const [expandedTextAnswerIds, setExpandedTextAnswerIds] = useState<Record<string, boolean>>({});
  const [fullBookSearchQuery, setFullBookSearchQuery] = useState<string>('');
  const loadedFullBookKeyRef = useRef<string>('');

  // Inline stem verify & re-solve state on top of 3D Player for dynamic scanned/typed problems
  const [isEditingStemInline, setIsEditingStemInline] = useState<boolean>(false);
  const [stemBannerExpanded, setStemBannerExpanded] = useState<boolean>(false);
  const [stageReloadSeq, setStageReloadSeq] = useState<number>(0);
  const [generatingBookCardKey, setGeneratingBookCardKey] = useState<string | null>(null);

  useEffect(() => {
    installGlobalErrorHandlers();
  }, []);
  const [editedStemDraft, setEditedStemDraft] = useState<string>('');
  const [isReSolvingStem, setIsReSolvingStem] = useState<boolean>(false);
  const [reSolveStemNotice, setReSolveStemNotice] = useState<string | null>(null);

  const [libraryGradeFilter, setLibraryGradeFilter] = useState<
    '全部' | '一年级' | '二年级' | '三年级' | '四年级' | '五年级' | '六年级'
  >('全部');
  const [librarySemesterFilter, setLibrarySemesterFilter] = useState<'全部' | '上册' | '下册'>('全部');
  const [scanInputMode, setScanInputMode] = useState<'photo' | 'text'>('photo');
  const [showAdminConsole, setShowAdminConsole] = useState(false);
  const [studioCompareMode, setStudioCompareMode] = useState<boolean>(() =>
    hasStudioCompareQueryParam()
  );
  const [modeShowcaseMode, setModeShowcaseMode] = useState<boolean>(() =>
    hasModeShowcaseQueryParam()
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setStudioCompareMode(hasStudioCompareQueryParam());
      setModeShowcaseMode(hasModeShowcaseQueryParam());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // On-demand fetch for /book_catalogs/<bookId>.json when browsing Full-Book Extracted Mode
  useEffect(() => {
    if (view !== 'library' || libraryMode !== 'full_book') {
      return;
    }
    const reqKey = `${selectedFullBookId}:${fullBookReloadSeq}`;
    if (loadedFullBookKeyRef.current === reqKey) {
      return;
    }
    let cancelled = false;
    setFullBookLoading(true);
    void fetchFullBookCatalog(selectedFullBookId).then((payload) => {
      if (cancelled) return;
      setFullBookCatalog(payload);
      setFullBookLoading(false);
      loadedFullBookKeyRef.current = reqKey;
    });
    return () => {
      cancelled = true;
    };
  }, [view, libraryMode, selectedFullBookId, fullBookReloadSeq]);

  // Scan flow & Family Trial loop state
  const scanSeqRef = useRef(0);
  const uploadAttemptRef = useRef(0);
  const detectAbortCtrlRef = useRef<AbortController | null>(null);
  const cameraFileInputRef = useRef<HTMLInputElement | null>(null);
  const albumFileInputRef = useRef<HTMLInputElement | null>(null);
  const [scanStage, setScanStage] = useState<
    'pick' | 'corner_adjust' | 'crop' | 'matching' | 'page_boxes' | 'confirm' | 'out_of_scope'
  >('pick');
  const [cornerAdjustState, setCornerAdjustState] = useState<{
    originalImageUrl: string;
    detectImageUrl: string;
    detectedQuad: NormalizedQuad4 | null;
    quadConfidence: number;
    fromLiveCamera: boolean;
    retryCountSnapshot: number;
    disableAutoContinue: boolean;
    returnToPageBoxesOnCancel: boolean;
  } | null>(null);
  const [matchingMode, setMatchingMode] = useState<'detect_page' | 'solve_single'>('solve_single');
  const [pageBoxesState, setPageBoxesState] = useState<{
    imageUrl: string;
    originalImageUrl?: string | null;
    rectification?: PageRectificationMeta | null;
    detectResult: CloudPageDetectResult;
    visitedKeys: string[];
    solvingIndex: number | null;
    errorMessage: string | null;
    isScanningMore: boolean;
  } | null>(null);
  const [scanTargetItem, setScanTargetItem] = useState<PopbookProblemItem>(POPBOOK_LIBRARY[0]);
  const [cloudScanResult, setCloudScanResult] = useState<CloudScanSolveResult | null>(null);
  const [lastPageScanResult, setLastPageScanResult] = useState<CloudScanSolveResult | null>(null);
  const [bankItemOpenError, setBankItemOpenError] = useState<string | null>(null);
  const [visitedBankItemIds, setVisitedBankItemIds] = useState<string[]>([]);
  const [isConfirmingCloud, setIsConfirmingCloud] = useState(false);
  const [scanLatencyMs, setScanLatencyMs] = useState<number>(240);
  const [rawUploadBlobUrl, setRawUploadBlobUrl] = useState<string | null>(null);
  const [rectifiedPageUrl, setRectifiedPageUrl] = useState<string | null>(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null);
  const [guardianAcknowledged, setGuardianAcknowledged] = useState<boolean>(() =>
    readGuardianConsent()
  );
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [liveCameraOpen, setLiveCameraOpen] = useState(false);
  const [liveCameraRetryNotice, setLiveCameraRetryNotice] = useState<string | null>(null);
  const [liveCameraAutoRetryCount, setLiveCameraAutoRetryCount] = useState(0);

  const cancelActivePageDetectStream = () => {
    if (detectAbortCtrlRef.current) {
      try {
        detectAbortCtrlRef.current.abort();
      } catch {
        // Ignore abort errors
      }
      detectAbortCtrlRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cancelActivePageDetectStream();
    };
  }, []);

  const triggerSystemCamera = () => {
    cameraFileInputRef.current?.click();
  };

  const openLiveCameraScanner = (options?: {
    retryNotice?: string | null;
    resetRetryCount?: boolean;
  }) => {
    cancelActivePageDetectStream();
    uploadAttemptRef.current += 1;
    setCornerAdjustState((prev) => (prev ? { ...prev, disableAutoContinue: true } : prev));
    setPageBoxesState((prev) => {
      if (!prev) return prev;
      if (prev.isScanningMore) return null;
      return { ...prev, solvingIndex: null, errorMessage: null };
    });
    if (options?.resetRetryCount !== false) {
      setLiveCameraAutoRetryCount(0);
    }
    setLiveCameraRetryNotice(options?.retryNotice ?? null);
    setLiveCameraOpen(true);
  };

  const triggerDirectCamera = () => {
    openLiveCameraScanner({ resetRetryCount: true, retryNotice: null });
  };

  const triggerDirectAlbum = () => {
    albumFileInputRef.current?.click();
  };

  const handleCloseLiveCamera = () => {
    setLiveCameraOpen(false);
    setLiveCameraRetryNotice(null);
    const dest = resolvePostCameraCloseDestination({
      view,
      scanStage,
      hasPageBoxes: Boolean(
        pageBoxesState &&
          !pageBoxesState.isScanningMore &&
          pageBoxesState.detectResult.problems.length > 0
      ),
    });
    if (dest.nextScanStage !== scanStage) {
      if (dest.nextScanStage === 'page_boxes') {
        setPageBoxesState((prev) =>
          prev ? { ...prev, solvingIndex: null, errorMessage: null } : prev
        );
      }
      setScanStage(dest.nextScanStage);
    }
    if (dest.nextView !== view) {
      setView(dest.nextView);
    }
  };

  // Preserve Textbook Library scroll position when entering player and returning (P2-4)
  const libraryScrollYRef = useRef<number>(0);
  const prevViewRef = useRef<ViewMode>('home');

  useEffect(() => {
    const prev = prevViewRef.current;
    prevViewRef.current = view;
    if (view === 'library' && prev === 'player') {
      const targetY = libraryScrollYRef.current;
      window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
      const raf = window.requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
      });
      return () => window.cancelAnimationFrame(raf);
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [view, activeItem.id]);

  // Revoke temporary raw object URL on unmount or replacement
  useEffect(() => {
    return () => {
      if (rawUploadBlobUrl && rawUploadBlobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(rawUploadBlobUrl);
      }
    };
  }, [rawUploadBlobUrl]);

  const resetAnswerSpoilers = () => {
    setGuessChoice(null);
    setShowClue(false);
    setShowMisconception(false);
    setShowFullAnswer(false);
  };

  const initialFoldIdxRef = useRef<number | undefined>(undefined);

  const openProblem = (
    item: PopbookProblemItem,
    customFoldIdx?: number,
    fromView?: 'home' | 'library' | 'scan_modal',
    overrideTutorMode?: 'explain' | 'explore'
  ) => {
    const effectiveFrom =
      fromView ??
      (view === 'home' || view === 'library' || view === 'scan_modal' ? view : returnView);
    if (view === 'library') {
      libraryScrollYRef.current = window.scrollY;
    }
    setReturnView(effectiveFrom);
    setActiveItem(item);
    initialFoldIdxRef.current = customFoldIdx;
    setActIndex(0);
    const firstAct = item.acts[0];
    setProgress(firstAct.defaultProgress);
    setCameraPreset(firstAct.cameraPreset);
    setAllowOrbitTouch(false);
    setShow2DOverlay(false);
    setShowStemDrawer(false);
    setGuessChoice(null);
    setShowClue(false);
    setShowMisconception(false);
    setShowFullAnswer(false);
    setShowQuizModal(false);
    setQuizChoice(null);
    setForceShowQuizExplanation(false);
    setSelectedCubeFace(null);
    setIsEditingStemInline(false);
    setReSolveStemNotice(null);
    setLive3DPlayerError(null);

    const targetTutorMode = overrideTutorMode ?? 'explain';
    if (item.engineType === 'LIVE_GEN_3D') {
      setVoiceEnabled(true);
    }
    if (targetTutorMode === 'explain') {
      setTutorMode('explain');
      setExplainStageKind('multimodal');
      setExplainInitialDelayMs(effectiveFrom === 'scan_modal' ? 650 : 0);
      setExplainAutoPlaySeq((s) => s + 1);
    } else {
      setTutorMode('explore');
      setExplainInitialDelayMs(0);
    }

    if (item.gridFold) {
      setGridParams({
        ...item.gridFold,
        shadedCells: [...item.gridFold.shadedCells],
        foldIndex: customFoldIdx ?? item.gridFold.foldIndex,
      });
    } else {
      setGridParams(null);
    }
    setMotionParams(item.linearMotion ? { ...item.linearMotion } : null);
    setCubeParams(item.cubeNet ? { ...item.cubeNet, faces: [...item.cubeNet.faces] } : null);
    if (item.solidSlice) {
      setSliceParams({
        ...item.solidSlice,
        slicePreset: 'horizontal',
        tiltAngleDeg: 0,
        offsetNormalized: 0,
      });
    } else {
      setSliceParams(null);
    }
    if (item.cubeRoll) {
      setCubeRollParams({
        ...item.cubeRoll,
        initialFaces: { ...item.cubeRoll.initialFaces },
        steps: [...item.cubeRoll.steps],
      });
    } else {
      setCubeRollParams(null);
    }
    setCountersParams(item.countersBlocks ? { ...item.countersBlocks } : null);
    setBarFractionParams(item.barFraction ? { ...item.barFraction } : null);
    setBalanceLogicParams(item.balanceLogic ? { ...item.balanceLogic } : null);
    setMotionExtendedParams(item.motionExtended ? { ...item.motionExtended } : null);
    setPlaneMorpherParams(item.planeMorpher ? { ...item.planeMorpher } : null);
    setVoxelContainerParams(item.voxelContainer ? { ...item.voxelContainer } : null);
    setDataCoordsParams(item.dataCoords ? { ...item.dataCoords } : null);
    setUniversalMathParams(item.universalMath ? { ...item.universalMath } : null);
    setClockTimeMoneyParams(item.clockTimeMoney ? { ...item.clockTimeMoney } : null);
    setProtractorShadowParams(item.protractorShadow ? { ...item.protractorShadow } : null);
    setPiePigeonholeParams(
      item.piePigeonhole
        ? {
            ...item.piePigeonhole,
            slices: item.piePigeonhole.slices
              ? item.piePigeonhole.slices.map((s) => ({ ...s }))
              : undefined,
          }
        : null
    );
    setLiveGen3DParams(
      item.liveGen3D
        ? {
            ...item.liveGen3D,
            equationLines: [...item.liveGen3D.equationLines],
            steps: item.liveGen3D.steps.map((st) => ({ ...st })),
          }
        : null
    );
    setView('player');
  };

  const gridSolution = useMemo(
    () => (gridParams ? solveGridFold(gridParams) : null),
    [gridParams]
  );
  const motionSolution = useMemo(
    () => (motionParams ? solveLinearMotion(motionParams) : null),
    [motionParams]
  );
  const cubeSolution = useMemo(
    () => (cubeParams ? solveCubeNet(cubeParams) : null),
    [cubeParams]
  );
  const sliceSolution = useMemo(
    () => (sliceParams ? solveSolidSlice(sliceParams) : null),
    [sliceParams]
  );
  const cubeRollSolution = useMemo(
    () => (cubeRollParams ? solveCubeRoll(cubeRollParams) : null),
    [cubeRollParams]
  );
  const countersSolution = useMemo(
    () => (countersParams ? solveCountersBlocks(countersParams) : null),
    [countersParams]
  );
  const barFractionSolution = useMemo(
    () => (barFractionParams ? solveBarFraction(barFractionParams) : null),
    [barFractionParams]
  );
  const balanceLogicSolution = useMemo(
    () => (balanceLogicParams ? solveBalanceLogic(balanceLogicParams) : null),
    [balanceLogicParams]
  );
  const motionExtendedSolution = useMemo(
    () => (motionExtendedParams ? solveMotionExtended(motionExtendedParams) : null),
    [motionExtendedParams]
  );
  const planeMorpherSolution = useMemo(
    () => (planeMorpherParams ? solvePlaneMorpher(planeMorpherParams) : null),
    [planeMorpherParams]
  );
  const voxelContainerSolution = useMemo(
    () => (voxelContainerParams ? solveVoxelContainer(voxelContainerParams) : null),
    [voxelContainerParams]
  );
  const dataCoordsSolution = useMemo(
    () => (dataCoordsParams ? solveDataCoords(dataCoordsParams) : null),
    [dataCoordsParams]
  );
  const universalMathSolution = useMemo(
    () => (universalMathParams ? solveUniversalMath(universalMathParams) : null),
    [universalMathParams]
  );
  const clockTimeMoneySolution = useMemo(
    () => (clockTimeMoneyParams ? solveClockTimeMoney(clockTimeMoneyParams) : null),
    [clockTimeMoneyParams]
  );
  const protractorShadowSolution = useMemo(
    () => (protractorShadowParams ? solveProtractorShadow(protractorShadowParams) : null),
    [protractorShadowParams]
  );
  const piePigeonholeSolution = useMemo(
    () => (piePigeonholeParams ? solvePiePigeonhole(piePigeonholeParams) : null),
    [piePigeonholeParams]
  );

  const liveNarration = useMemo(
    () =>
      buildLiveNarration(activeItem, {
        gridParams,
        gridSolution,
        motionParams,
        motionSolution,
        cubeParams,
        cubeSolution,
        sliceParams,
        sliceSolution,
        rollParams: cubeRollParams,
        rollSolution: cubeRollSolution,
        countersParams,
        countersSolution,
        barFractionParams,
        barFractionSolution,
        balanceLogicParams,
        balanceLogicSolution,
        motionExtendedParams,
        motionExtendedSolution,
        planeMorpherParams,
        planeMorpherSolution,
        voxelContainerParams,
        voxelContainerSolution,
        dataCoordsParams,
        dataCoordsSolution,
        universalMathParams,
        universalMathSolution,
        clockTimeMoneyParams,
        clockTimeMoneySolution,
        protractorShadowParams,
        protractorShadowSolution,
        piePigeonholeParams,
        piePigeonholeSolution,
        liveGen3DParams,
      }),
    [
      activeItem,
      gridParams,
      gridSolution,
      motionParams,
      motionSolution,
      cubeParams,
      cubeSolution,
      sliceParams,
      sliceSolution,
      cubeRollParams,
      cubeRollSolution,
      countersParams,
      countersSolution,
      barFractionParams,
      barFractionSolution,
      balanceLogicParams,
      balanceLogicSolution,
      motionExtendedParams,
      motionExtendedSolution,
      planeMorpherParams,
      planeMorpherSolution,
      voxelContainerParams,
      voxelContainerSolution,
      dataCoordsParams,
      dataCoordsSolution,
      universalMathParams,
      universalMathSolution,
      clockTimeMoneyParams,
      clockTimeMoneySolution,
      protractorShadowParams,
      protractorShadowSolution,
      piePigeonholeParams,
      piePigeonholeSolution,
      liveGen3DParams,
    ]
  );

  const selectAct = (idx: number) => {
    const act = liveNarration.acts[idx];
    if (!act) return;
    setActIndex(idx);
    setProgress(act.defaultProgress);
    setCameraPreset(act.cameraPreset);

    if (activeItem.engineType === 'CUBE_NET_FOLD' && idx >= 2 && selectedCubeFace === null) {
      setSelectedCubeFace(1);
    }

    if (
      (activeItem.id === 'bsdb_4a_p79_solid_slice' ||
        activeItem.id === 'bsdb_4a_p79_cube_slice') &&
      sliceParams
    ) {
      if (idx === 0) {
        setSliceParams({ ...sliceParams, slicePreset: 'horizontal', tiltAngleDeg: 0 });
      } else if (idx === 1) {
        setSliceParams({ ...sliceParams, slicePreset: 'vertical_axis', tiltAngleDeg: 90 });
      } else if (idx === 2) {
        setSliceParams({ ...sliceParams, slicePreset: 'oblique', tiltAngleDeg: 35 });
      }
    }
  };

  // Sync fold progress changes (e.g. clicking "90° 立起" or "180° 折合" button inside stage) with Act index! (P1-7)
  const handleFoldProgressChange = (next: number) => {
    setProgress(next);
    if (activeItem.id === 'bsdb_3b_p22_fold_cut') {
      // Unfold problem: 1 -> Act 0, 0.5 -> Act 1, 0 -> Act 2
      if (next <= 0.08 && actIndex < 2) setActIndex(2);
      else if (next > 0.3 && next < 0.7 && actIndex === 0) setActIndex(1);
    } else if (activeItem.engineType === 'GRID_FOLD_2D3D') {
      if (next >= 0.92 && actIndex < 2) setActIndex(2);
      else if (next >= 0.4 && next <= 0.65 && actIndex === 0) setActIndex(1);
    } else if (activeItem.engineType === 'CUBE_NET_FOLD') {
      if (next >= 0.92 && actIndex < 2) {
        setActIndex(2);
        if (selectedCubeFace === null) setSelectedCubeFace(1);
      }
    }
  };

  const syncActFromScrubProgress = (next: number) => {
    setProgress(next);
    if (tutorMode === 'explain') return;
    const nActs = liveNarration.acts.length;
    if (nActs <= 1) return;
    const clamped = Math.max(0, Math.min(1, next));
    if (activeItem.engineType === 'LIVE_GEN_3D') {
      const nextIdx = Math.min(nActs - 1, Math.floor(clamped * nActs));
      if (nextIdx !== actIndex) {
        setActIndex(nextIdx);
      }
      return;
    }
    if (activeItem.engineType !== 'SOLID_SLICE') {
      const firstDef = liveNarration.acts[0]?.defaultProgress ?? 0;
      const lastDef = liveNarration.acts[nActs - 1]?.defaultProgress ?? 1;
      if (lastDef > firstDef + 0.15) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < nActs; i++) {
          const dist = Math.abs((liveNarration.acts[i]?.defaultProgress ?? 0) - clamped);
          if (dist <= bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        if (bestIdx !== actIndex) {
          setActIndex(bestIdx);
        }
      }
    }
  };

  const syncExploreActOnModeSwitch = () => {
    const nActs = liveNarration.acts.length;
    if (nActs <= 1) return;
    if (activeItem.engineType === 'LIVE_GEN_3D') {
      const clamped = Math.max(0, Math.min(1, progress));
      setActIndex(Math.min(nActs - 1, Math.floor(clamped * nActs)));
    } else {
      setActIndex(Math.min(nActs - 1, Math.max(0, solutionPlayer.stepIndex)));
    }
  };

  useEffect(() => {
    if (showQuizModal && quizSectionRef.current) {
      const timer = setTimeout(() => {
        quizSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [showQuizModal]);

  // Only memoize SolidSlice script by solid & offset so step slicePatch angle changes never reset the script!
  const sliceKeySolid = sliceParams?.solid ?? null;
  const sliceKeyOffset = sliceParams?.offsetNormalized ?? 0;

  const solutionScript = useMemo(
    () =>
      buildSolutionScript(activeItem, {
        gridParams,
        gridSolution,
        motionParams,
        motionSolution,
        cubeParams,
        cubeSolution,
        sliceParams:
          sliceKeySolid !== null
            ? {
                solid: sliceKeySolid,
                slicePreset: 'horizontal',
                tiltAngleDeg: 0,
                offsetNormalized: sliceKeyOffset,
                showWaterCupHint: activeItem.solidSlice?.showWaterCupHint,
              }
            : null,
        rollParams: cubeRollParams,
        rollSolution: cubeRollSolution,
        countersParams,
        countersSolution,
        barFractionParams,
        barFractionSolution,
        balanceLogicParams,
        balanceLogicSolution,
        motionExtendedParams,
        motionExtendedSolution,
        planeMorpherParams,
        planeMorpherSolution,
        voxelContainerParams,
        voxelContainerSolution,
        dataCoordsParams,
        dataCoordsSolution,
        universalMathParams,
        universalMathSolution,
        clockTimeMoneyParams,
        clockTimeMoneySolution,
        protractorShadowParams,
        protractorShadowSolution,
        piePigeonholeParams,
        piePigeonholeSolution,
        liveGen3DParams,
      }),
    [
      activeItem,
      gridParams,
      gridSolution,
      motionParams,
      motionSolution,
      cubeParams,
      cubeSolution,
      sliceKeySolid,
      sliceKeyOffset,
      cubeRollParams,
      cubeRollSolution,
      countersParams,
      countersSolution,
      barFractionParams,
      barFractionSolution,
      balanceLogicParams,
      balanceLogicSolution,
      motionExtendedParams,
      motionExtendedSolution,
      planeMorpherParams,
      planeMorpherSolution,
      voxelContainerParams,
      voxelContainerSolution,
      dataCoordsParams,
      dataCoordsSolution,
      universalMathParams,
      universalMathSolution,
      clockTimeMoneyParams,
      clockTimeMoneySolution,
      protractorShadowParams,
      protractorShadowSolution,
      piePigeonholeParams,
      piePigeonholeSolution,
      liveGen3DParams,
    ]
  );

  const applySlicePatch = (patch: Partial<SolidSliceParams>) => {
    setSliceParams((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const activeMultimodalSpec = useMemo(
    () => resolveMultimodalSpecForProblem(activeItem, null, solutionScript),
    [activeItem, solutionScript]
  );

  const solutionPlayer = useSolutionPlayer({
    script: solutionScript,
    active: view === 'player' && tutorMode === 'explain' && explainStageKind === 'classic_3d',
    autoPlayRequestSeq: explainAutoPlaySeq,
    initialDelayMs: explainInitialDelayMs,
    voiceEnabled,
    voice: ttsVoice,
    currentProgress: progress,
    onSetProgress: setProgress,
    onSetCameraPreset: setCameraPreset,
    onApplySlicePatch: applySlicePatch,
    onSetSelectedCubeFace: setSelectedCubeFace,
  });

  const currentAct = liveNarration.acts[actIndex] ?? liveNarration.acts[0];
  const nextActSubtitle = liveNarration.acts[actIndex + 1]?.subtitle;

  const handleSelectTtsVoice = (nextVoice: TtsVoice) => {
    setTtsVoice(nextVoice);
    saveTtsVoice(nextVoice);
  };

  useEffect(() => {
    // When in 🎬 动画讲解 mode, speech is strictly owned by useSolutionPlayer!
    if (tutorMode === 'explain') return;
    if (!voiceEnabled || view !== 'player') {
      ttsClient.stop();
      return;
    }
    const subtitle = currentAct?.subtitle;
    if (subtitle) {
      ttsClient.speak(subtitle, { voice: ttsVoice, rate: 1 });
      if (nextActSubtitle) {
        void ttsClient.prefetch(nextActSubtitle, ttsVoice);
      }
    }
    return () => {
      ttsClient.stop();
    };
  }, [tutorMode, voiceEnabled, view, currentAct?.subtitle, nextActSubtitle, ttsVoice]);

  // Strict Spoiler Gate (P0-6): handles both normal fold (0->1) and P22 unfold (1->0)!
  const isAtTargetClosure =
    activeItem.id === 'bsdb_3b_p22_fold_cut'
      ? progress <= 0.12
      : activeItem.engineType !== 'SOLID_SLICE' && progress >= 0.88;

  const revealVerdict =
    guessChoice !== null || actIndex >= 2 || showFullAnswer || isAtTargetClosure;

  const handleToggleGridCell = (cell: GridCell) => {
    if (!gridParams) return;
    const exists = gridParams.shadedCells.some(
      (c) => c.row === cell.row && c.col === cell.col
    );
    const nextShaded = exists
      ? gridParams.shadedCells.filter((c) => !(c.row === cell.row && c.col === cell.col))
      : [...gridParams.shadedCells, cell];
    setGridParams({ ...gridParams, shadedCells: nextShaded });
    resetAnswerSpoilers();
  };

  const applyCloudScanResponse = (
    res: CloudScanSolveResult,
    fallbackTarget?: PopbookProblemItem,
    options?: { preservePageMatch?: boolean }
  ) => {
    setCloudScanResult(res);
    setScanLatencyMs(Math.max(1, Math.round(res.telemetry.latency_ms)));

    if (res.page_match?.items && res.page_match.items.length > 0) {
      setLastPageScanResult(res);
      setVisitedBankItemIds([]);
      setBankItemOpenError(null);
    } else if (!options?.preservePageMatch) {
      setLastPageScanResult(null);
      setVisitedBankItemIds([]);
      setBankItemOpenError(null);
    }

    if (res.status === 'OK') {
      if (res.problem_family === 'LIVE_GEN_3D' && res.problemItem) {
        openProblem(res.problemItem, undefined, 'scan_modal', 'explain');
        return;
      }
      const matchedId = res.matched_item_id ?? res.matched_canonical_id;
      const matchedInLibrary = matchedId
        ? POPBOOK_LIBRARY.find((it) => it.id === matchedId)
        : undefined;
      if (matchedInLibrary) {
        openProblem(matchedInLibrary, undefined, 'scan_modal');
        return;
      }
      if (res.problemItem) {
        openProblem(res.problemItem, undefined, 'scan_modal', 'explain');
        return;
      }
      if (fallbackTarget) {
        openProblem(fallbackTarget, undefined, 'scan_modal');
        return;
      }
    }

    if (res.status === 'NEED_CONFIRM') {
      if (fallbackTarget) setScanTargetItem(fallbackTarget);
      setScanStage('confirm');
      return;
    }

    setScanStage('out_of_scope');
  };

  const runCloudImageScan = async (imageDataUrl: string) => {
    setCloudScanResult(null);
    setBankItemOpenError(null);
    setMatchingMode('solve_single');
    setScanStage('matching');
    const attemptSnapshot = uploadAttemptRef.current;
    const reqSeq = getCurrentClientSeqId() + 1;
    scanSeqRef.current = reqSeq;

    try {
      const solveRes = await solveScanViaCloud({
        imageBase64: imageDataUrl,
        preferLive3d: true,
        timeoutMs: 65000,
        onFreshResult: (freshRes) => {
          if (uploadAttemptRef.current !== attemptSnapshot) return;
          applyCloudScanResponse(freshRes);
        },
      });
      if (
        uploadAttemptRef.current === attemptSnapshot &&
        (solveRes.discarded || solveRes.status === 'STALE_DISCARDED')
      ) {
        setCloudScanResult({
          status: 'FUSED_OUT_OF_SCOPE',
          route_path: 'STALE_SYNC_RECOVERY',
          discarded: false,
          gateway_mode: 'cloud',
          client_id: solveRes.client_id,
          client_seq_id: solveRes.client_seq_id,
          problem_family: 'OUT_OF_SCOPE',
          out_of_scope_reason: 'stale_seq_desync',
          ui_message: '扫题序号已自动同步，请点击再扫一次或手动框选单题。',
          solution: null,
          telemetry: solveRes.telemetry,
          problemItem: null,
        });
        setScanStage('out_of_scope');
      }
    } catch {
      if (uploadAttemptRef.current !== attemptSnapshot || scanSeqRef.current !== reqSeq) return;
      setCloudScanResult({
        status: 'FUSED_OUT_OF_SCOPE',
        route_path: 'VLM_NETWORK_ERROR',
        discarded: false,
        gateway_mode: 'cloud',
        client_id: 'local',
        client_seq_id: reqSeq,
        problem_family: 'OUT_OF_SCOPE',
        out_of_scope_reason: 'vlm_network_error',
        ui_message: '识图请求连接异常，请点下方重拍一张，或点击「手动框选单题」重试。',
        solution: null,
        telemetry: { vlm_called: false, latency_ms: 0 },
        problemItem: null,
      });
      setScanStage('out_of_scope');
    }
  };

  const handleSelectDetectedBox = async (problem: DetectedPageProblemBox) => {
    const currentBoxes = pageBoxesState;
    if (!currentBoxes || currentBoxes.solvingIndex !== null || currentBoxes.isScanningMore) return;

    const currentAttempt = uploadAttemptRef.current;
    const problemKey = getDetectedProblemKey(problem);

    setPageBoxesState((prev) =>
      prev
        ? {
            ...prev,
            solvingIndex: problem.index,
            errorMessage: null,
          }
        : prev
    );
    scanSeqRef.current = getCurrentClientSeqId() + 1;

    try {
      const bankItemId = problem.matched_bank_item?.id;
      if (bankItemId) {
        const res = await solveScanViaCloud({
          bankItemId,
          preferLive3d: true,
          timeoutMs: 15000,
        });
        if (uploadAttemptRef.current !== currentAttempt) {
          return;
        }
        if (res.discarded || res.status === 'STALE_DISCARDED') {
          setPageBoxesState((prev) =>
            prev
              ? {
                  ...prev,
                  solvingIndex: null,
                  errorMessage: '扫题序号已自动同步，请重新点击该题框。',
                }
              : prev
          );
          setScanStage('page_boxes');
          return;
        }
        if (
          res.status === 'OK' &&
          (res.problemItem || res.matched_item_id || res.matched_canonical_id)
        ) {
          setPageBoxesState((prev) =>
            prev
              ? {
                  ...prev,
                  solvingIndex: null,
                  errorMessage: null,
                  visitedKeys: prev.visitedKeys.includes(problemKey)
                    ? prev.visitedKeys
                    : [...prev.visitedKeys, problemKey],
                }
              : prev
          );
          setVisitedBankItemIds((prev) =>
            prev.includes(bankItemId) ? prev : [...prev, bankItemId]
          );
          applyCloudScanResponse(res, undefined, { preservePageMatch: true });
          return;
        }
        // Keep pageBoxesState intact on failure so user can immediately retry or tap another box
        setPageBoxesState((prev) =>
          prev
            ? {
                ...prev,
                solvingIndex: null,
                errorMessage:
                  res.ui_message ||
                  (res.status === 'ENGINE_PAUSED'
                    ? `该题型 3D 引擎已临时暂停维护${res.pause_reason ? `（${res.pause_reason}）` : ''}，可继续点选本页其他题框。`
                    : `第 ${problem.index} 题打开失败或超时，请重试点击该框或选择其他题目。`),
              }
            : prev
        );
        setScanStage('page_boxes');
        return;
      }

      // Unbanked / extracurricular problem: crop this exact box (+2.5% safety margin) & live-generate 3D.
      // CRITICAL coordinate alignment: when server auto-cropped/rectified the page, crop from the rectified
      // imageUrl (1:1 aligned with problem.bbox) rather than the uncropped rawUploadBlobUrl!
      const paddedCrop = buildPaddedCropRectFromBbox(problem.bbox, 0.025);
      const isPageRectified = Boolean(
        currentBoxes.rectification?.applied ||
          (currentBoxes.originalImageUrl && currentBoxes.imageUrl !== currentBoxes.originalImageUrl)
      );
      const sourceUrl = isPageRectified
        ? currentBoxes.imageUrl
        : rawUploadBlobUrl || currentBoxes.imageUrl;
      const cropped = await cropAndCompressImage(sourceUrl, paddedCrop, 1280, 0.88);
      if (uploadAttemptRef.current !== currentAttempt) return;

      const res = await solveScanViaCloud({
        imageBase64: cropped.dataUrl,
        preferLive3d: true,
        timeoutMs: 65000,
      });
      if (uploadAttemptRef.current !== currentAttempt) {
        return;
      }
      if (res.discarded || res.status === 'STALE_DISCARDED') {
        setPageBoxesState((prev) =>
          prev
            ? {
                ...prev,
                solvingIndex: null,
                errorMessage: '扫题序号已自动同步，请重新点击该题框。',
              }
            : prev
        );
        setScanStage('page_boxes');
        return;
      }
      if (
        res.status === 'OK' &&
        (res.problemItem || res.matched_item_id || res.matched_canonical_id)
      ) {
        setUploadedPreviewUrl(cropped.dataUrl);
        setPageBoxesState((prev) =>
          prev
            ? {
                ...prev,
                solvingIndex: null,
                errorMessage: null,
                visitedKeys: prev.visitedKeys.includes(problemKey)
                  ? prev.visitedKeys
                  : [...prev.visitedKeys, problemKey],
              }
            : prev
        );
        applyCloudScanResponse(res, undefined, { preservePageMatch: true });
        return;
      }
      if (res.status === 'NEED_CONFIRM') {
        setUploadedPreviewUrl(cropped.dataUrl);
        setPageBoxesState((prev) =>
          prev ? { ...prev, solvingIndex: null, errorMessage: null } : prev
        );
        applyCloudScanResponse(res, undefined, { preservePageMatch: true });
        return;
      }

      // Non-OK / out-of-scope / timeout: NEVER clear pageBoxesState, stay on page_boxes with alert
      setPageBoxesState((prev) =>
        prev
          ? {
              ...prev,
              solvingIndex: null,
              errorMessage:
                res.ui_message ||
                `第 ${problem.index} 题未能直接生成 3D 讲解，可重点重试、点选本页其他框，或点下方「框不准？手动框选」。`,
            }
          : prev
      );
      setScanStage('page_boxes');
    } catch (err) {
      if (uploadAttemptRef.current !== currentAttempt) return;
      setPageBoxesState((prev) =>
        prev
          ? {
              ...prev,
              solvingIndex: null,
              errorMessage:
                err instanceof Error && err.message
                  ? `第 ${problem.index} 题打开失败：${err.message}`
                  : `第 ${problem.index} 题网络请求异常或超时，请重试或改点本页其他题框。`,
            }
          : prev
      );
      setScanStage('page_boxes');
    }
  };

  const handleRegenerateLive3DFromPlayer = async () => {
    if (isGeneratingLive3DInPlayer) return;
    const stemQuery = activeItem.stemText.trim();
    if (!stemQuery) return;
    solutionPlayer.pause();
    ttsClient.stop();
    setIsGeneratingLive3DInPlayer(true);
    setLive3DPlayerError(null);
    try {
      await solveScanViaCloud({
        rawText: `${activeItem.title ? `${activeItem.title}：` : ''}${stemQuery}`,
        preferLive3d: true,
        forceRegenerate: activeItem.engineType === 'LIVE_GEN_3D',
        timeoutMs: 65000,
        onFreshResult: (res) => {
          setIsGeneratingLive3DInPlayer(false);
          setCloudScanResult(res);
          setScanLatencyMs(Math.max(1, Math.round(res.telemetry.latency_ms)));
          if (res.status === 'OK' && res.problemItem) {
            const nextItem: PopbookProblemItem = {
              ...res.problemItem,
              textbookMeta: res.problemItem.textbookMeta ?? activeItem.textbookMeta,
            };
            openProblem(nextItem, undefined, returnView, 'explain');
          } else {
            setLive3DPlayerError(
              res.ui_message || '实时 3D 生成服务暂未就绪，请检查网络或稍后重试。'
            );
          }
        },
      });
    } catch {
      setIsGeneratingLive3DInPlayer(false);
      setLive3DPlayerError('实时 3D 生成请求超时，请稍后重试。');
    }
  };

  const triggerSimulatedScan = (
    target: PopbookProblemItem,
    mode: 'exact_textbook' | 'need_confirm' | 'out_of_scope'
  ) => {
    cancelActivePageDetectStream();
    uploadAttemptRef.current += 1;
    setRawUploadBlobUrl(null);
    setRectifiedPageUrl(null);
    setUploadedPreviewUrl(null);
    setCloudScanResult(null);
    setLastPageScanResult(null);
    setPageBoxesState(null);
    setBankItemOpenError(null);
    setVisitedBankItemIds([]);
    setScanTargetItem(target);
    setMatchingMode('solve_single');
    setScanStage('matching');
    scanSeqRef.current = getCurrentClientSeqId() + 1;

    if (mode === 'exact_textbook') {
      void solveScanViaCloud({
        rawText: target.stemText,
        onFreshResult: (res) => applyCloudScanResponse(res, target),
      });
      return;
    }

    if (mode === 'need_confirm') {
      void solveScanViaCloud({
        simulatedPayload: {
          problem_family: 'GRID_FOLD_2D3D',
          confidence: 0.72,
          params: target.gridFold as unknown as Record<string, unknown>,
          uncertain_field: {
            field: 'foldIndex',
            bbox: [0.42, 0.14, 0.58, 0.86],
            question: target.scanConfirmPrompt?.question ?? '折线在第 2 列和第 3 列之间吗？',
            suggested_value: 2,
            alt_value: 1,
            confirm_label: target.scanConfirmPrompt?.confirmLabel ?? '对，在第 2｜3 列之间',
            alt_label: target.scanConfirmPrompt?.altLabel ?? '改到第 1｜2 列之间',
          },
        },
        onFreshResult: (res) => applyCloudScanResponse(res, target),
      });
      return;
    }

    void solveScanViaCloud({
      rawText: '把正方形纸沿对角线连续斜折两次再剪去一角',
      onFreshResult: (res) => applyCloudScanResponse(res, target),
    });
  };

  const handleConfirmCloudChoice = async (chosenVal: unknown, fallbackFoldIdx?: number) => {
    if (cloudScanResult?.session_id) {
      setIsConfirmingCloud(true);
      try {
        await confirmScanViaCloud({
          sessionId: cloudScanResult.session_id,
          confirmedField: cloudScanResult.uncertain_field?.field,
          confirmedValue: chosenVal,
          onFreshResult: (cRes) => {
            if (
              cRes.status === 'OK' &&
              fallbackFoldIdx !== undefined &&
              scanTargetItem.id === 'spec_grid_fold_4col' &&
              !uploadedPreviewUrl
            ) {
              openProblem(scanTargetItem, fallbackFoldIdx, 'scan_modal');
            } else {
              applyCloudScanResponse(cRes, scanTargetItem);
            }
          },
        });
      } finally {
        setIsConfirmingCloud(false);
      }
      return;
    }
    openProblem(scanTargetItem, fallbackFoldIdx, 'scan_modal');
  };

  const runWholePageDetectPipeline = async (opts: {
    rawSourceUrl: string;
    compressedDataUrl: string;
    detectDataUrl?: string;
    /** Uncropped original full-frame photo URL preserved for "对比原图" when clientRectified=true */
    originalDisplayUrl?: string;
    clientRectified?: boolean;
    detectedQuad?: [number, number][] | null;
    attemptId: number;
    fromLiveCamera: boolean;
    retryCountSnapshot: number;
  }) => {
    const {
      rawSourceUrl,
      compressedDataUrl,
      detectDataUrl,
      originalDisplayUrl,
      clientRectified = false,
      detectedQuad = null,
      attemptId,
      fromLiveCamera,
      retryCountSnapshot,
    } = opts;

    cancelActivePageDetectStream();
    const streamAbortCtrl =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    detectAbortCtrlRef.current = streamAbortCtrl;

    scanSeqRef.current = getCurrentClientSeqId() + 1;
    const effectiveDetectBase64 = detectDataUrl || compressedDataUrl;
    const uncroppedOriginalUrl = originalDisplayUrl || compressedDataUrl;
    let activeRectifiedUrl: string | null = clientRectified ? compressedDataUrl : null;
    let activeRectificationMeta: PageRectificationMeta | null = clientRectified
      ? {
          applied: true,
          method: 'client_corner_adjust',
          quad: detectedQuad,
        }
      : null;

    let detectRes: CloudPageDetectResult;
    try {
      detectRes = await detectPageProblemsViaCloud({
        imageBase64: effectiveDetectBase64,
        timeoutMs: 30000,
        enableStream: true,
        clientRectified,
        enhanceScan: true,
        signal: streamAbortCtrl?.signal,
        onRectified: (rectifiedImageBase64, meta) => {
          if (uploadAttemptRef.current !== attemptId) return;
          const mergedMeta: PageRectificationMeta = clientRectified
            ? {
                ...meta,
                applied: true,
                method: meta.method && meta.method !== 'none' ? meta.method : 'client_corner_adjust',
              }
            : meta;
          activeRectifiedUrl = rectifiedImageBase64;
          activeRectificationMeta = mergedMeta;
          setRectifiedPageUrl(rectifiedImageBase64);
          setUploadedPreviewUrl(rectifiedImageBase64);
          setPageBoxesState((prev) =>
            prev
              ? {
                  ...prev,
                  imageUrl: rectifiedImageBase64,
                  originalImageUrl: prev.originalImageUrl ?? uncroppedOriginalUrl,
                  rectification: mergedMeta,
                }
              : prev
          );
        },
        onPartialBoxes: (partialBoxes) => {
          if (uploadAttemptRef.current !== attemptId) return;
          if (partialBoxes.length === 0) return;
          const partialImageUrl = activeRectifiedUrl || compressedDataUrl;
          setLiveCameraAutoRetryCount(0);
          setLiveCameraRetryNotice(null);
          setPageBoxesState((prev) => ({
            imageUrl: partialImageUrl,
            originalImageUrl: uncroppedOriginalUrl,
            rectification: activeRectificationMeta ?? prev?.rectification ?? null,
            detectResult: {
              status: 'OK',
              route_path: 'PAGE_DETECT_SSE_STREAMING',
              discarded: false,
              client_id: prev?.detectResult.client_id ?? 'local',
              client_seq_id: scanSeqRef.current,
              page_label: prev?.detectResult.page_label ?? null,
              ui_message: undefined,
              problems: partialBoxes,
              rectified_image_base64: activeRectifiedUrl,
              rectification: activeRectificationMeta,
              telemetry: prev?.detectResult.telemetry ?? {
                vlm_called: true,
                latency_ms: 0,
              },
            },
            visitedKeys: prev?.visitedKeys ?? [],
            solvingIndex: null,
            errorMessage: null,
            isScanningMore: true,
          }));
          setScanStage('page_boxes');
        },
      });
    } finally {
      if (detectAbortCtrlRef.current === streamAbortCtrl) {
        detectAbortCtrlRef.current = null;
      }
    }

    if (uploadAttemptRef.current !== attemptId) return;
    if (detectRes.discarded || detectRes.status === 'STALE_DISCARDED') {
      // Current attempt is STILL the active request in this tab — NEVER leave scanStage stuck in 'matching'!
      setPageBoxesState(null);
      setCloudScanResult({
        status: 'FUSED_OUT_OF_SCOPE',
        route_path: 'STALE_SYNC_RECOVERY',
        discarded: false,
        gateway_mode: 'cloud',
        client_id: detectRes.client_id,
        client_seq_id: detectRes.client_seq_id,
        problem_family: 'OUT_OF_SCOPE',
        out_of_scope_reason: 'stale_seq_desync',
        ui_message: '扫题序号已自动同步，请点击再扫一次或手动框选单题。',
        solution: null,
        telemetry: detectRes.telemetry,
        problemItem: null,
      });
      setScanStage('out_of_scope');
      return;
    }

    const effectiveRectifiedImg = detectRes.rectified_image_base64 || activeRectifiedUrl || null;
    const effectiveImageUrl = effectiveRectifiedImg || compressedDataUrl;
    const rawServerRect = detectRes.rectification || activeRectificationMeta || null;
    const effectiveRectMeta: PageRectificationMeta | null =
      rawServerRect && (rawServerRect.applied || rawServerRect.enhanced)
        ? { ...rawServerRect, applied: true }
        : clientRectified
          ? {
              applied: true,
              method:
                rawServerRect?.method && rawServerRect.method !== 'none'
                  ? rawServerRect.method
                  : 'client_corner_adjust',
              quad: detectedQuad ?? rawServerRect?.quad ?? null,
              enhanced: rawServerRect?.enhanced,
            }
          : rawServerRect;

    if (effectiveRectifiedImg) {
      setRectifiedPageUrl(effectiveRectifiedImg);
      setUploadedPreviewUrl(effectiveRectifiedImg);
    }

    // Case 1: >= 2 problems detected -> Zuoyebang-style whole-page box overlay (1:1 aligned with rectified/enhanced page!)
    if (detectRes.status === 'OK' && detectRes.problems.length >= 2) {
      setLiveCameraAutoRetryCount(0);
      setLiveCameraRetryNotice(null);
      setScanLatencyMs(Math.max(1, Math.round(detectRes.telemetry.latency_ms)));
      setPageBoxesState((prev) => ({
        imageUrl: effectiveImageUrl,
        originalImageUrl: uncroppedOriginalUrl,
        rectification: effectiveRectMeta,
        detectResult: detectRes,
        visitedKeys: prev?.visitedKeys ?? [],
        solvingIndex: null,
        errorMessage: null,
        isScanningMore: false,
      }));
      setScanStage('page_boxes');
      return;
    }

    // Case 2: Exactly 1 problem detected -> zero extra clicks, immediately solve it!
    if (detectRes.status === 'OK' && detectRes.problems.length === 1) {
      setLiveCameraAutoRetryCount(0);
      setLiveCameraRetryNotice(null);
      setPageBoxesState(null);
      const onlyProblem = detectRes.problems[0];
      setMatchingMode('solve_single');
      setScanStage('matching');

      if (onlyProblem.matched_bank_item?.id) {
        const bankRes = await solveScanViaCloud({
          bankItemId: onlyProblem.matched_bank_item.id,
          preferLive3d: true,
          timeoutMs: 15000,
        });
        if (uploadAttemptRef.current !== attemptId) return;
        if (bankRes.discarded || bankRes.status === 'STALE_DISCARDED') {
          setPageBoxesState(null);
          setCloudScanResult({
            status: 'FUSED_OUT_OF_SCOPE',
            route_path: 'STALE_SYNC_RECOVERY',
            discarded: false,
            gateway_mode: 'cloud',
            client_id: bankRes.client_id,
            client_seq_id: bankRes.client_seq_id,
            problem_family: 'OUT_OF_SCOPE',
            out_of_scope_reason: 'stale_seq_desync',
            ui_message: '扫题序号已自动同步，请点击再扫一次或手动框选单题。',
            solution: null,
            telemetry: bankRes.telemetry,
            problemItem: null,
          });
          setScanStage('out_of_scope');
          return;
        }
        if (
          bankRes.status === 'OK' &&
          (bankRes.problemItem || bankRes.matched_item_id || bankRes.matched_canonical_id)
        ) {
          applyCloudScanResponse(bankRes);
          return;
        }
      }

      // Crop the single detected box with 2.5% safety margin using the rectified page (if applied) so bbox aligns 1:1
      let targetDataUrl = effectiveImageUrl;
      try {
        const paddedCrop = buildPaddedCropRectFromBbox(onlyProblem.bbox, 0.025);
        const singleCropSourceUrl = effectiveRectifiedImg || rawSourceUrl;
        const croppedSingle = await cropAndCompressImage(singleCropSourceUrl, paddedCrop, 1280, 0.88);
        if (uploadAttemptRef.current !== attemptId) return;
        targetDataUrl = croppedSingle.dataUrl;
        setUploadedPreviewUrl(targetDataUrl);
      } catch {
        // Fall back to full compressed/rectified page if single-box crop fails
      }
      await runCloudImageScan(targetDataUrl);
      return;
    }

    // Case 3: Explicitly non-math page -> if from live auto-camera and retries remain (< 3), seamlessly resume live auto-scan!
    if (detectRes.status === 'NON_MATH') {
      setPageBoxesState(null);
      if (fromLiveCamera && retryCountSnapshot < 3) {
        setLiveCameraAutoRetryCount(retryCountSnapshot + 1);
        setLiveCameraRetryNotice('未识别到作业题，请把镜头对准题目，自动重扫中…');
        setLiveCameraOpen(true);
        return;
      }
      setCloudScanResult({
        status: 'FUSED_OUT_OF_SCOPE',
        route_path: detectRes.route_path || 'PAGE_DETECT_NON_MATH',
        discarded: false,
        gateway_mode: 'cloud',
        session_id: detectRes.session_id,
        client_id: detectRes.client_id,
        client_seq_id: detectRes.client_seq_id,
        problem_family: 'OUT_OF_SCOPE',
        out_of_scope_reason: 'non_math_page',
        ui_message:
          detectRes.ui_message ||
          '未在当前照片中识别到数学题目，请重拍清晰题面，或点下方「手动框选单题」试试。',
        solution: null,
        telemetry: detectRes.telemetry,
        problemItem: null,
      });
      setScanStage('out_of_scope');
      return;
    }

    // Case 4: Legacy backend 404 (/detect-page unavailable), 0 boxes, or fast error ->
    // smoothly fall back to direct full-page solveScanViaCloud; if already timed out (>=25s), show recovery card
    setPageBoxesState(null);
    if (
      detectRes.route_path === 'DETECT_PAGE_NOT_FOUND' ||
      detectRes.status === 'OK' ||
      detectRes.telemetry.latency_ms < 25000
    ) {
      setMatchingMode('solve_single');
      await runCloudImageScan(effectiveImageUrl);
      return;
    }

    setCloudScanResult({
      status: 'FUSED_OUT_OF_SCOPE',
      route_path: detectRes.route_path || 'VLM_NETWORK_ERROR',
      discarded: false,
      gateway_mode: 'cloud',
      client_id: detectRes.client_id,
      client_seq_id: detectRes.client_seq_id,
      problem_family: 'OUT_OF_SCOPE',
      out_of_scope_reason: 'page_detect_timeout',
      ui_message:
        detectRes.ui_message ||
        '整页扫题请求超时，请点击「手动框选单题」单裁一题，或重新拍摄一张。',
      solution: null,
      telemetry: detectRes.telemetry,
      problemItem: null,
    });
    setScanStage('out_of_scope');
  };

  const handleCornerAdjustConfirmed = (payload: CornerAdjustConfirmPayload) => {
    if (liveCameraOpen) return;
    cancelActivePageDetectStream();
    const attemptId = ++uploadAttemptRef.current;
    const fromLive = Boolean(cornerAdjustState?.fromLiveCamera);
    const retrySnapshot = cornerAdjustState?.retryCountSnapshot ?? 0;

    setCornerAdjustState((prev) =>
      prev
        ? {
            ...prev,
            detectedQuad: payload.finalQuad,
            disableAutoContinue: true,
          }
        : null
    );
    // Preserve full uncropped original photo in rawUploadBlobUrl for "对比原图" & future "调整四角"
    setRawUploadBlobUrl(payload.originalDataUrl);
    setRectifiedPageUrl(payload.warpedDataUrl);
    setUploadedPreviewUrl(payload.warpedDataUrl);
    setCloudScanResult(null);
    setLastPageScanResult(null);
    setPageBoxesState(null);
    setBankItemOpenError(null);
    setVisitedBankItemIds([]);
    setMatchingMode('detect_page');
    scanSeqRef.current = getCurrentClientSeqId() + 1;
    setScanStage('matching');
    setView('scan_modal');

    void runWholePageDetectPipeline({
      rawSourceUrl: payload.warpedDataUrl,
      compressedDataUrl: payload.warpedDataUrl,
      detectDataUrl: payload.warpedDataUrl,
      originalDisplayUrl: payload.originalDataUrl,
      clientRectified: true,
      detectedQuad: payload.finalQuad,
      attemptId,
      fromLiveCamera: fromLive,
      retryCountSnapshot: retrySnapshot,
    }).catch(() => {
      if (uploadAttemptRef.current !== attemptId) return;
      setPageBoxesState(null);
      setCloudScanResult({
        status: 'FUSED_OUT_OF_SCOPE',
        route_path: 'VLM_NETWORK_ERROR',
        discarded: false,
        gateway_mode: 'cloud',
        client_id: 'local',
        client_seq_id: scanSeqRef.current,
        problem_family: 'OUT_OF_SCOPE',
        out_of_scope_reason: 'vlm_network_error',
        ui_message: '整页自动扫题连接异常，请再拍一页或点下方「手动框选单题」重试。',
        solution: null,
        telemetry: { vlm_called: false, latency_ms: 0 },
        problemItem: null,
      });
      setScanStage('out_of_scope');
    });
  };

  const handleReenterCornerAdjustFromBoxes = () => {
    cancelActivePageDetectStream();
    uploadAttemptRef.current += 1;
    const originalUrl =
      pageBoxesState?.originalImageUrl ||
      cornerAdjustState?.originalImageUrl ||
      rawUploadBlobUrl ||
      pageBoxesState?.imageUrl;
    if (!originalUrl) return;

    const existingQuad =
      cornerAdjustState?.detectedQuad ??
      normalizeDetectedQuad(pageBoxesState?.detectResult.detected_quad) ??
      normalizeDetectedQuad(pageBoxesState?.rectification?.quad);

    setCornerAdjustState({
      originalImageUrl: originalUrl,
      detectImageUrl: originalUrl,
      detectedQuad: existingQuad,
      quadConfidence: 0,
      fromLiveCamera: false,
      retryCountSnapshot: 0,
      disableAutoContinue: true,
      returnToPageBoxesOnCancel: Boolean(
        pageBoxesState && !pageBoxesState.isScanningMore && pageBoxesState.detectResult.problems.length > 0
      ),
    });
    setScanStage('corner_adjust');
    setView('scan_modal');
  };

  const handleLiveCameraAutoCaptured = (frame: AutoCapturedFrame) => {
    cancelActivePageDetectStream();
    const attemptId = ++uploadAttemptRef.current;
    const retrySnapshot = liveCameraAutoRetryCount;
    const uncroppedOriginalUrl = frame.originalDataUrl || frame.dataUrl;
    const detectUrl = frame.detectDataUrl ?? uncroppedOriginalUrl;

    setLiveCameraOpen(false);
    setLiveCameraRetryNotice(null);
    setRawUploadBlobUrl(uncroppedOriginalUrl);
    setRectifiedPageUrl(null);
    setUploadedPreviewUrl(uncroppedOriginalUrl);
    setCloudScanResult(null);
    setLastPageScanResult(null);
    setPageBoxesState(null);
    setBankItemOpenError(null);
    setVisitedBankItemIds([]);
    setMatchingMode('detect_page');
    scanSeqRef.current = getCurrentClientSeqId() + 1;
    setScanStage('matching');
    setView('scan_modal');
    if (!guardianAcknowledged) {
      setShowPrivacyModal(true);
    }

    // Plan C: Query backend { detected_quad, quad_confidence } contract (local mock fallback)
    // and enter post-capture 4-corner confirm/adjust screen showing the 100% uncropped original photo
    void (async () => {
      const quadRes = await detectDocumentQuadViaCloud({
        imageBase64: detectUrl,
        timeoutMs: 4000,
      });
      if (uploadAttemptRef.current !== attemptId) return;
      setCornerAdjustState({
        originalImageUrl: uncroppedOriginalUrl,
        detectImageUrl: detectUrl,
        detectedQuad: quadRes.detected_quad,
        quadConfidence: quadRes.quad_confidence,
        fromLiveCamera: true,
        retryCountSnapshot: retrySnapshot,
        disableAutoContinue: false,
        returnToPageBoxesOnCancel: false,
      });
      setScanStage('corner_adjust');
    })();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    cancelActivePageDetectStream();
    const attemptId = ++uploadAttemptRef.current;
    const rawUrl = URL.createObjectURL(file);
    setLiveCameraOpen(false);
    setLiveCameraRetryNotice(null);
    setLiveCameraAutoRetryCount(0);
    // Preserve raw original photo URL so user can adjust 4 corners, compare original, or crop later
    setRawUploadBlobUrl(rawUrl);
    setRectifiedPageUrl(null);
    setUploadedPreviewUrl(rawUrl);
    setCloudScanResult(null);
    setLastPageScanResult(null);
    setPageBoxesState(null);
    setBankItemOpenError(null);
    setVisitedBankItemIds([]);
    setMatchingMode('detect_page');
    scanSeqRef.current = getCurrentClientSeqId() + 1;
    setScanStage('matching');
    setView('scan_modal');
    if (!guardianAcknowledged) {
      setShowPrivacyModal(true);
    }

    // Step 1: Compress full uncropped original photo (1280px@0.86 display + 1280px@0.78 detect),
    // then fetch { detected_quad, quad_confidence } and enter the 4-corner confirm/adjust page
    void (async () => {
      try {
        const [compressed, detectCompressed] = await Promise.all([
          cropAndCompressImage(rawUrl, FULL_PAGE_CROP, 1280, 0.86),
          cropAndCompressImage(rawUrl, FULL_PAGE_CROP, 1280, 0.78),
        ]);
        if (uploadAttemptRef.current !== attemptId) return;
        setRawUploadBlobUrl(compressed.dataUrl);
        setUploadedPreviewUrl(compressed.dataUrl);

        const quadRes = await detectDocumentQuadViaCloud({
          imageBase64: detectCompressed.dataUrl,
          timeoutMs: 4000,
        });
        if (uploadAttemptRef.current !== attemptId) return;

        setCornerAdjustState({
          originalImageUrl: compressed.dataUrl,
          detectImageUrl: detectCompressed.dataUrl,
          detectedQuad: quadRes.detected_quad,
          quadConfidence: quadRes.quad_confidence,
          fromLiveCamera: false,
          retryCountSnapshot: 0,
          disableAutoContinue: false,
          returnToPageBoxesOnCancel: false,
        });
        setScanStage('corner_adjust');
      } catch {
        if (uploadAttemptRef.current !== attemptId) return;
        setPageBoxesState(null);
        setCloudScanResult({
          status: 'FUSED_OUT_OF_SCOPE',
          route_path: 'CLIENT_IMAGE_ERROR',
          discarded: false,
          gateway_mode: 'cloud',
          client_id: 'local',
          client_seq_id: scanSeqRef.current,
          problem_family: 'OUT_OF_SCOPE',
          out_of_scope_reason: 'client_image_decode_failed',
          ui_message: '照片读取或压缩失败，请重新拍摄或从相册换一张清晰照片再试。',
          solution: null,
          telemetry: { vlm_called: false, latency_ms: 0 },
          problemItem: null,
        });
        setScanStage('out_of_scope');
      }
    })();
  };

  const handleAcknowledgePrivacy = (ack: boolean) => {
    setGuardianAcknowledged(ack);
    saveGuardianConsent(ack);
  };

  const displayPlayerTitle = useMemo(() => {
    if (!liveNarration.isModifiedFromOriginal) {
      return activeItem.title;
    }
    if (activeItem.engineType === 'LINEAR_MOTION' && motionParams) {
      if (activeItem.linearMotion?.mode === 'meet' && motionParams.mode === 'pursuit') {
        return activeItem.title.includes('相遇问题')
          ? activeItem.title.replace('相遇问题', '追及变式')
          : `${activeItem.title} · 追及变式`;
      }
      return `${activeItem.title} · 变式(${motionParams.speedAMPerMin}/${motionParams.speedBMPerMin})`;
    }
    if (activeItem.engineType === 'CUBE_NET_FOLD' && cubeParams) {
      return cubeParams.presetName;
    }
    if (activeItem.engineType === 'SOLID_SLICE' && sliceParams?.solid === 'cube') {
      return activeItem.title.includes('正方体')
        ? `${activeItem.title} · 变式`
        : activeItem.title.replace('圆柱', '正方体') + ' · 变式';
    }
    if (activeItem.engineType === 'CUBE_ROLL_STAMP' && cubeRollParams) {
      return `${activeItem.title} · 自由滚印(${cubeRollParams.steps.length}步)`;
    }
    return `${activeItem.title} · 变式`;
  }, [
    activeItem,
    liveNarration.isModifiedFromOriginal,
    motionParams,
    cubeParams,
    sliceParams,
    cubeRollParams,
  ]);

  const handleBackFromPlayer = () => {
    ttsClient.stop();
    if (returnView === 'library') {
      setView('library');
    } else if (returnView === 'scan_modal') {
      if (pageBoxesState && pageBoxesState.detectResult.problems.length > 0) {
        // Return directly to the original photographed page with clickable problem boxes!
        setPageBoxesState((prev) =>
          prev ? { ...prev, solvingIndex: null, errorMessage: null } : prev
        );
        setScanStage('page_boxes');
        setView('scan_modal');
      } else if (lastPageScanResult?.page_match?.items?.length) {
        // Return directly to the same scanned page's multi-problem picker card!
        setCloudScanResult(lastPageScanResult);
        setBankItemOpenError(null);
        setScanStage('out_of_scope');
        setView('scan_modal');
      } else {
        setScanStage('pick');
        setView('scan_modal');
      }
    } else {
      setView('home');
    }
  };

  const openLightbox = (url: string, caption: string) => {
    setLightboxZoom(1.8);
    setLightboxImage({ url, caption });
  };

  const updateLabQueryRoute = (target: 'home' | 'studioCompare' | 'modeShowcase') => {
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('studioCompare');
        url.searchParams.delete('modeShowcase');
        if (target === 'studioCompare') url.searchParams.set('studioCompare', '1');
        if (target === 'modeShowcase') url.searchParams.set('modeShowcase', '1');
        const nextUrl = `${url.pathname}${url.search}${url.hash}`;
        window.history.replaceState({}, '', nextUrl || '/');
      } catch {
        // Ignore history errors in restricted WebViews
      }
    }
    setStudioCompareMode(target === 'studioCompare');
    setModeShowcaseMode(target === 'modeShowcase');
  };

  if (modeShowcaseMode) {
    return (
      <Suspense
        fallback={
          <div
            style={{
              minHeight: '100dvh',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#eef2ff',
              color: '#3730a3',
              fontSize: 14,
              fontWeight: 800,
            }}
          >
            🧭 正在加载小学数学多模态 8 大标杆案例中心…
          </div>
        }
      >
        <MultiModalCaseShowcase
          onBackToHome={() => updateLabQueryRoute('home')}
          onOpenStudioCompare={() => updateLabQueryRoute('studioCompare')}
        />
      </Suspense>
    );
  }

  if (studioCompareMode) {
    return (
      <Suspense
        fallback={
          <div
            style={{
              minHeight: '100dvh',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#f8f1e7',
              color: '#78350f',
              fontSize: 14,
              fontWeight: 800,
            }}
          >
            🎬 正在加载 3D 皮克斯柔光棚对比实验室…
          </div>
        }
      >
        <StudioCompareLab
          onBackToHome={() => updateLabQueryRoute('home')}
          onOpenModeShowcase={() => updateLabQueryRoute('modeShowcase')}
        />
      </Suspense>
    );
  }

  const isQuizRight = quizChoice === activeItem.followUpQuiz.correctIndex;

  return (
    <div className="mobile-shell">
      {/* Always-mounted native camera & album file inputs for iOS Safari / Chrome / WeChat synchronous trigger */}
      <input
        id="popbook-direct-camera-input"
        ref={cameraFileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        aria-hidden="true"
        tabIndex={-1}
        style={{
          position: 'fixed',
          top: -9999,
          left: -9999,
          width: 1,
          height: 1,
          opacity: 0,
          pointerEvents: 'none',
        }}
        onChange={handleFileUpload}
      />
      <input
        id="popbook-direct-album-input"
        ref={albumFileInputRef}
        type="file"
        accept="image/*"
        aria-hidden="true"
        tabIndex={-1}
        style={{
          position: 'fixed',
          top: -9999,
          left: -9999,
          width: 1,
          height: 1,
          opacity: 0,
          pointerEvents: 'none',
        }}
        onChange={handleFileUpload}
      />
      <TeacherAdminConsole
        open={showAdminConsole}
        onClose={() => setShowAdminConsole(false)}
        libraryItems={POPBOOK_LIBRARY}
        onPreviewProblem={(item) => openProblem(item, undefined, 'home')}
      />

      <GuardianPrivacyModal
        open={showPrivacyModal}
        acknowledged={guardianAcknowledged}
        onAcknowledge={handleAcknowledgePrivacy}
        onClose={() => setShowPrivacyModal(false)}
      />

      <ProblemFeedbackModal
        open={showFeedbackModal}
        problemId={activeItem.id}
        problemTitle={displayPlayerTitle}
        engineType={activeItem.engineType}
        tutorMode={tutorMode}
        stepIndex={tutorMode === 'explain' ? solutionPlayer.stepIndex : actIndex}
        onClose={() => setShowFeedbackModal(false)}
      />

      {/* Fullscreen Hands-Free WebRTC Auto-Scanning Viewfinder (Zero Shutter + Zero Confirm) */}
      <LiveCameraAutoScanner
        open={liveCameraOpen}
        retryNotice={liveCameraRetryNotice}
        autoRetryCount={liveCameraAutoRetryCount}
        maxAutoRetries={3}
        onAutoCaptured={handleLiveCameraAutoCaptured}
        onPickAlbum={() => {
          triggerDirectAlbum();
          handleCloseLiveCamera();
        }}
        onFallbackSystemCamera={() => {
          triggerSystemCamera();
          handleCloseLiveCamera();
        }}
        onClose={handleCloseLiveCamera}
      />

      {/* ==================== REAL ZOOMABLE IMAGE LIGHTBOX (P1-5) ==================== */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 999,
            background: 'rgba(15, 23, 42, 0.92)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 12,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 460,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              color: '#fff',
              marginBottom: 8,
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                flex: 1,
              }}
            >
              {lightboxImage.caption}
            </span>

            <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
              {[1, 1.8, 2.6].map((z) => (
                <button
                  key={z}
                  onClick={() => setLightboxZoom(z)}
                  style={{
                    background: lightboxZoom === z ? '#2563eb' : 'rgba(255,255,255,0.16)',
                    color: '#fff',
                    border: 'none',
                    borderRadius: 6,
                    padding: '5px 8px',
                    fontSize: 11,
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                  }}
                >
                  {z}x
                </button>
              ))}
              <button
                onClick={() => setLightboxImage(null)}
                style={{
                  background: 'rgba(255,255,255,0.22)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 999,
                  padding: '5px 11px',
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  flexShrink: 0,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                <X size={14} /> 关闭
              </button>
            </div>
          </div>

          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '96vw',
              maxWidth: 460,
              maxHeight: '80dvh',
              overflow: 'auto',
              background: '#fff',
              borderRadius: 12,
              padding: 8,
              WebkitOverflowScrolling: 'touch',
            }}
          >
            <img
              src={lightboxImage.url}
              alt={lightboxImage.caption}
              style={{
                display: 'block',
                width: `${Math.round(lightboxZoom * 100)}%`,
                maxWidth: 'none',
                height: 'auto',
                borderRadius: 6,
              }}
            />
          </div>
          <div style={{ color: '#cbd5e1', fontSize: 11, marginTop: 8 }}>
            可点上方 1x / 1.8x / 2.6x 放大并拖动查看公式细节 · 点背景关闭
          </div>
        </div>
      )}

      {/* ==================== HOME VIEW ==================== */}
      {view === 'home' && (
        <div style={{ padding: '20px 18px 28px', display: 'flex', flexDirection: 'column', gap: 18 }}>
          <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    background: 'linear-gradient(135deg, #2563eb, #4f46e5)',
                    color: '#fff',
                    fontWeight: 800,
                    fontSize: 13,
                    padding: '4px 9px',
                    borderRadius: 8,
                  }}
                >
                  Popbook 3D
                </span>
                <span style={{ fontSize: 12, color: '#64748b', fontWeight: 600 }}>
                  V1.0 试点内测样板
                </span>
              </div>
              <h1 style={{ margin: '8px 0 4px', fontSize: 22, fontWeight: 800, color: '#0f172a' }}>
                题里是什么，场景就演什么
              </h1>
              <p style={{ margin: 0, fontSize: 13, color: '#475569', lineHeight: 1.5 }}>
                动画停在决定解法的那一步，亲手折一折、拨一拨，看清依据再回作业接着做。
              </p>
            </div>
          </header>

          {/* Primary Scan CTA Card — Direct One-Tap Native Camera / Album */}
          <div
            style={{
              background: 'linear-gradient(145deg, #1e40af 0%, #2563eb 60%, #3b82f6 100%)',
              borderRadius: 20,
              padding: 20,
              color: '#fff',
              boxShadow: '0 14px 28px rgba(37, 99, 235, 0.24)',
            }}
          >
            <button
              type="button"
              onClick={triggerDirectCamera}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                background: '#ffffff',
                color: '#1d4ed8',
                border: 'none',
                borderRadius: 14,
                padding: '14px 18px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                cursor: 'pointer',
                userSelect: 'none',
                fontFamily: 'inherit',
                boxShadow: '0 6px 16px rgba(15, 23, 42, 0.14)',
              }}
            >
              <span
                style={{
                  fontSize: 17.5,
                  fontWeight: 800,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 9,
                }}
              >
                <Camera size={22} />
                拍一页作业题
              </span>
              <span style={{ fontSize: 11.5, fontWeight: 600, color: '#3b82f6' }}>
                对准作业自动扫题 · 无需手动拍照确认
              </span>
            </button>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
              <label
                htmlFor="popbook-direct-album-input"
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    triggerDirectAlbum();
                  }
                }}
                style={{
                  background: 'rgba(255,255,255,0.16)',
                  borderRadius: 11,
                  padding: '10px 12px',
                  fontSize: 13,
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
              >
                <ImageIcon size={16} />
                从相册选图
              </label>

              <button
                type="button"
                onClick={() => openProblem(POPBOOK_LIBRARY[0], undefined, 'home')}
                style={{
                  background: 'rgba(255,255,255,0.16)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 11,
                  padding: '10px 12px',
                  fontSize: 13,
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                <Sparkles size={16} />
                看折纸示例
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setUploadedPreviewUrl(null);
                setPageBoxesState(null);
                setLastPageScanResult(null);
                setScanStage('pick');
                setView('scan_modal');
              }}
              style={{
                width: '100%',
                marginTop: 10,
                background: 'rgba(255,255,255,0.11)',
                color: '#e0f2fe',
                border: '1px solid rgba(255,255,255,0.22)',
                borderRadius: 10,
                padding: '7.5px 10px',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              ✍️ 手输题目文字 / 试拍演示样本 →
            </button>
          </div>

          {/* 🧪 Flagship Model Direct-Output 3D Benchmark (3 Real Tested Problems · Instant 0ms Playback) */}
          <div
            style={{
              background: 'linear-gradient(145deg, #eef2ff 0%, #f5f3ff 100%)',
              border: '1.5px solid #a5b4fc',
              borderRadius: 16,
              padding: '13px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 9,
              boxShadow: '0 4px 14px rgba(79, 70, 229, 0.10)',
            }}
          >
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: 13.5, fontWeight: 800, color: '#312e81' }}>
                  🧪 模型能力对照实测：我方旗舰模型直出 3D（3道刚测真题秒开）
                </span>
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: '#4f46e5',
                    color: '#ffffff',
                    whiteSpace: 'nowrap',
                  }}
                >
                  同款 LiveGen3D 引擎沙箱
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: '#4338ca', marginTop: 3, lineHeight: 1.45 }}>
                完全走同一套 Three.js `kit` 实时执行引擎，由旗舰模型直读原图编写 `sceneCode`，一点即播对比渲染上限：
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {SELF_MODEL_LIVE3D_SHOWCASE_ITEMS.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openProblem(item, undefined, 'home', 'explain')}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    background: '#ffffff',
                    border: '1.5px solid #c7d2fe',
                    borderRadius: 12,
                    padding: '10px 12px',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    boxShadow: '0 2px 6px rgba(79, 70, 229, 0.06)',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 800,
                          padding: '1.5px 6.5px',
                          borderRadius: 6,
                          background: idx === 0 ? '#fef3c7' : '#eef2ff',
                          color: idx === 0 ? '#b45309' : '#4338ca',
                        }}
                      >
                        {item.badge}
                      </span>
                      <span style={{ fontSize: 10.5, fontWeight: 700, color: '#059669' }}>
                        ⚡ 秒开真 3D 演练
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 13.5,
                        fontWeight: 800,
                        color: '#0f172a',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.title}
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      color: '#4f46e5',
                      background: '#eef2ff',
                      padding: '5px 9px',
                      borderRadius: 8,
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }}
                  >
                    播放 →
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Textbook Library Entry Banner (P2-1: nowrap on 进入 →) */}
          <button
            type="button"
            onClick={() => setView('library')}
            style={{
              background: '#f8fafc',
              border: '1.5px solid #e2e8f0',
              borderRadius: 16,
              padding: '14px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <div
                style={{
                  width: 42,
                  height: 42,
                  flexShrink: 0,
                  borderRadius: 12,
                  background: '#dbeafe',
                  color: '#1d4ed8',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <BookOpen size={22} />
              </div>
              <div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a' }}>
                  北师大 1～6 年级 12 册全目录动画库（共 {POPBOOK_LIBRARY.filter((i) => i.textbookMeta).length} 门教材标准课）
                </div>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                  一上～六下 12 册全单元覆盖 · 16 大 3D 引擎：钟表钱币、凑十算理、和倍分数、天平方程、量角阴影、扇形鸽巢等
                </div>
              </div>
            </div>
            <span
              style={{
                fontSize: 13,
                fontWeight: 700,
                color: '#2563eb',
                flexShrink: 0,
                whiteSpace: 'nowrap',
              }}
            >
              进入 →
            </span>
          </button>

          {/* Featured Interactive Benchmark Cards (12 Representative Flagship Courses) */}
          <div>
            <div
              style={{
                fontSize: 13,
                fontWeight: 800,
                color: '#475569',
                marginBottom: 10,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span>精选 12 门各领域代表样板课（点开即演）</span>
              <span style={{ color: '#2563eb' }}>全库 {POPBOOK_LIBRARY.length} 课</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {POPBOOK_FEATURED_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openProblem(item, undefined, 'home')}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    border: '1px solid #e2e8f0',
                    borderRadius: 14,
                    padding: '13px 14px',
                    background: '#fff',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 5, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: item.textbookMeta ? '#dcfce7' : '#eff6ff',
                        color: item.textbookMeta ? '#15803d' : '#1d4ed8',
                      }}
                    >
                      {item.badge}
                    </span>
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 800,
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: ENGINE_DISPLAY_BADGE[item.engineType].bg,
                        color: ENGINE_DISPLAY_BADGE[item.engineType].color,
                      }}
                    >
                      {ENGINE_DISPLAY_BADGE[item.engineType].label}
                    </span>
                    {item.textbookMeta && (
                      <span style={{ fontSize: 11, color: '#64748b' }}>
                        {item.textbookMeta.grade}
                        {item.textbookMeta.semester} · P{item.textbookMeta.printPage}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>{item.title}</div>
                  <div
                    style={{
                      fontSize: 12,
                      color: '#64748b',
                      marginTop: 4,
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {item.stemText}
                  </div>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setView('library')}
              style={{
                width: '100%',
                marginTop: 12,
                background: '#eff6ff',
                border: '1.5px solid #93c5fd',
                borderRadius: 14,
                padding: '12px 14px',
                fontSize: 13.5,
                fontWeight: 800,
                color: '#1d4ed8',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              📚 进入北师大 1～6 年级 12 册全目录动画库（共 {POPBOOK_LIBRARY.filter((i) => i.textbookMeta).length} 门标准课） →
            </button>
          </div>

          {/* Teacher QA & Per-Engine Circuit Breaker Ops Console Entry */}
          <button
            type="button"
            onClick={() => setShowAdminConsole(true)}
            style={{
              width: '100%',
              background: '#f8fafc',
              border: '1.5px solid #cbd5e1',
              borderRadius: 16,
              padding: '13px 15px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              cursor: 'pointer',
              textAlign: 'left',
              fontFamily: 'inherit',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 10,
                  background: '#0f172a',
                  color: '#60a5fa',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <ShieldCheck size={20} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#0f172a' }}>
                  🛡️ 教研快审与题型熔断运维台
                </div>
                <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                  16大3D引擎独立回滚开关 · 全科盲测看板 · 95课四格核对速查
                </div>
              </div>
            </div>
            <span
              style={{
                fontSize: 12,
                fontWeight: 800,
                color: '#1e3a8a',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              运维 →
            </span>
          </button>
        </div>
      )}

      {/* ==================== TEXTBOOK LIBRARY VIEW (12 Books · Core Units + Page-by-Page Full Original Problems) ==================== */}
      {view === 'library' && (() => {
        const allTextbookItems = POPBOOK_LIBRARY.filter((i) => Boolean(i.textbookMeta));
        const gradeFiltered = allTextbookItems.filter(
          (i) => libraryGradeFilter === '全部' || i.textbookMeta?.grade === libraryGradeFilter
        );
        const filteredItems = gradeFiltered.filter(
          (i) =>
            librarySemesterFilter === '全部' ||
            i.textbookMeta?.semester === librarySemesterFilter
        );

        const bookSpecById = new Map(BSDB_12_BOOK_SPECS.map((s) => [s.bookId, s]));
        const itemsByBook = new Map<BsdbBookId, PopbookProblemItem[]>();
        for (const spec of BSDB_12_BOOK_SPECS) {
          itemsByBook.set(spec.bookId, []);
        }
        for (const item of filteredItems) {
          const bId = resolveBookIdFromMeta(item.textbookMeta);
          if (bId && itemsByBook.has(bId)) {
            itemsByBook.get(bId)!.push(item);
          }
        }
        const activeBookEntries = BSDB_12_BOOK_SPECS.map((spec) => ({
          spec,
          items: [...(itemsByBook.get(spec.bookId) ?? [])].sort(
            (a, b) => (a.textbookMeta?.printPage ?? 0) - (b.textbookMeta?.printPage ?? 0)
          ),
        })).filter((entry) => entry.items.length > 0);

        // Full-Book Extracted Problems derived filter & page grouping
        const selectedBookSpec =
          bookSpecById.get(selectedFullBookId) ?? BSDB_12_BOOK_SPECS[0];
        const rawFullBookItems =
          fullBookCatalog && fullBookCatalog.bookId === selectedFullBookId
            ? fullBookCatalog.items
            : [];

        const totalBookCount = rawFullBookItems.length;
        const animatedBookCount = rawFullBookItems.filter(
          (e) => e.has3DAnimation !== false
        ).length;
        const textOnlyBookCount = totalBookCount - animatedBookCount;

        const fullBookUnitNames: string[] = [];
        const fullBookUnitCounts = new Map<string, number>();
        const allFullBookPagesSet = new Set<number>();
        for (const entry of rawFullBookItems) {
          allFullBookPagesSet.add(entry.printPage);
          const uName = entry.unitTitle?.trim() || '综合与实践';
          if (!fullBookUnitCounts.has(uName)) {
            fullBookUnitNames.push(uName);
            fullBookUnitCounts.set(uName, 0);
          }
          fullBookUnitCounts.set(uName, (fullBookUnitCounts.get(uName) ?? 0) + 1);
        }
        const allFullBookPages = Array.from(allFullBookPagesSet).sort((a, b) => a - b);

        const unitMatchedFullItems = rawFullBookItems.filter((entry) => {
          if (fullBookAnimFilter === 'animated' && entry.has3DAnimation === false) {
            return false;
          }
          if (fullBookAnimFilter === 'text_only' && entry.has3DAnimation !== false) {
            return false;
          }
          if (fullBookUnitFilter === '全部') return true;
          const uName = entry.unitTitle?.trim() || '综合与实践';
          return uName === fullBookUnitFilter;
        });

        const availablePagesMap = new Map<number, number>();
        for (const entry of unitMatchedFullItems) {
          availablePagesMap.set(
            entry.printPage,
            (availablePagesMap.get(entry.printPage) ?? 0) + 1
          );
        }
        const availablePages = Array.from(availablePagesMap.keys()).sort((a, b) => a - b);

        const trimmedKeyword = fullBookSearchQuery.trim().toLowerCase();
        const visibleFullBookItems = unitMatchedFullItems.filter((entry) => {
          if (fullBookPageFilter !== 'all' && entry.printPage !== fullBookPageFilter) {
            return false;
          }
          if (!trimmedKeyword) return true;
          const haystack = [
            entry.title,
            entry.stemText,
            entry.questionNo ?? '',
            entry.unitTitle ?? '',
            `p${entry.printPage}`,
            `第${entry.printPage}页`,
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(trimmedKeyword);
        });

        const groupedByPrintPage: Array<{
          printPage: number;
          unitLabel: string;
          entries: FullBookExtractedItem[];
        }> = [];
        const pageBucketMap = new Map<number, FullBookExtractedItem[]>();
        for (const entry of visibleFullBookItems) {
          if (!pageBucketMap.has(entry.printPage)) {
            pageBucketMap.set(entry.printPage, []);
          }
          pageBucketMap.get(entry.printPage)!.push(entry);
        }
        for (const pNum of Array.from(pageBucketMap.keys()).sort((a, b) => a - b)) {
          const entriesOnPage = pageBucketMap.get(pNum) ?? [];
          const firstUnit =
            entriesOnPage.find((e) => e.unitTitle && e.unitTitle.trim())?.unitTitle?.trim() ||
            '课本同步原题';
          groupedByPrintPage.push({
            printPage: pNum,
            unitLabel: firstUnit,
            entries: entriesOnPage,
          });
        }

        const handleSelectFullBookVolume = (nextId: BsdbBookId) => {
          if (nextId === selectedFullBookId) {
            loadedFullBookKeyRef.current = '';
            setFullBookReloadSeq((s) => s + 1);
            return;
          }
          setSelectedFullBookId(nextId);
          setFullBookCatalog(null);
          setFullBookLoading(true);
          setFullBookUnitFilter('全部');
          setFullBookPageFilter('all');
          setFullBookAnimFilter('all');
          setExpandedTextAnswerIds({});
          setFullBookSearchQuery('');
        };

        return (
          <div
            style={{
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              width: '100%',
              maxWidth: '100%',
              boxSizing: 'border-box',
              overflowX: 'hidden',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <button
                type="button"
                onClick={() => setView('home')}
                style={{
                  border: '1px solid #e2e8f0',
                  background: '#fff',
                  borderRadius: 10,
                  padding: '7px 10px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 13,
                  fontWeight: 700,
                  flexShrink: 0,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                <ChevronLeft size={16} /> 首页
              </button>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a' }}>
                  北师大版 1～6 年级 12 册 · 教材动画库
                </div>
                <div style={{ fontSize: 11, color: '#64748b' }}>
                  {libraryMode === 'core_units'
                    ? `共 ${allTextbookItems.length} 门教材标准课 · 16 大 3D 引擎全覆盖 · 按册次与单元分组浏览`
                    : '课本逐页全量原题库 · 按印刷页码点题直达 16 引擎 3D 舞台与语音讲解'}
                </div>
              </div>
            </div>

            {/* Dual-Mode Segmented Capsule Switch */}
            <div
              role="tablist"
              aria-label="教材动画库浏览模式切换"
              style={{
                background: '#e2e8f0',
                padding: 4,
                borderRadius: 14,
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
                gap: 4,
                width: '100%',
                boxSizing: 'border-box',
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={libraryMode === 'core_units'}
                onClick={() => setLibraryMode('core_units')}
                style={{
                  border: 'none',
                  borderRadius: 11,
                  padding: '9px 6px',
                  fontSize: 11.5,
                  fontWeight: 800,
                  lineHeight: 1.28,
                  textAlign: 'center',
                  minWidth: 0,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  background:
                    libraryMode === 'core_units'
                      ? 'linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%)'
                      : 'transparent',
                  color: libraryMode === 'core_units' ? '#ffffff' : '#334155',
                  boxShadow:
                    libraryMode === 'core_units'
                      ? '0 3px 10px rgba(37, 99, 235, 0.25)'
                      : 'none',
                }}
              >
                ✨ 单元核心母题（{allTextbookItems.length}课）
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={libraryMode === 'full_book'}
                onClick={() => setLibraryMode('full_book')}
                style={{
                  border: 'none',
                  borderRadius: 11,
                  padding: '9px 6px',
                  fontSize: 11.5,
                  fontWeight: 800,
                  lineHeight: 1.28,
                  textAlign: 'center',
                  minWidth: 0,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  background:
                    libraryMode === 'full_book'
                      ? 'linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%)'
                      : 'transparent',
                  color: libraryMode === 'full_book' ? '#ffffff' : '#334155',
                  boxShadow:
                    libraryMode === 'full_book'
                      ? '0 3px 10px rgba(37, 99, 235, 0.25)'
                      : 'none',
                }}
              >
                📖 课本逐页原题库（按页点题）
              </button>
            </div>

            {/* ==================== MODE B: PAGE-BY-PAGE FULL BOOK ORIGINAL PROBLEMS ==================== */}
            {libraryMode === 'full_book' && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                  minWidth: 0,
                  width: '100%',
                }}
              >
                {/* 12-Volume Selector Card (1A ~ 6B) */}
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 14,
                    padding: '10px 11px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    boxSizing: 'border-box',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 800, color: '#0f172a' }}>
                      📚 选择分册（1A 一上 ～ 6B 六下）
                    </span>
                    <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>
                      当前：{selectedFullBookId} · {selectedBookSpec.grade}
                      {selectedBookSpec.semester}
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                      gap: 6,
                      width: '100%',
                    }}
                  >
                    {BSDB_12_BOOK_SPECS.map((spec) => {
                      const active = spec.bookId === selectedFullBookId;
                      const shortName = BOOK_ID_SHORT_LABELS[spec.bookId];
                      return (
                        <button
                          key={spec.bookId}
                          type="button"
                          onClick={() => handleSelectFullBookVolume(spec.bookId)}
                          style={{
                            border: active ? 'none' : '1px solid #cbd5e1',
                            background: active ? '#2563eb' : '#ffffff',
                            color: active ? '#ffffff' : '#334155',
                            borderRadius: 9,
                            padding: '7px 4px',
                            fontSize: 11.5,
                            fontWeight: 800,
                            textAlign: 'center',
                            minWidth: 0,
                            whiteSpace: 'nowrap',
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                            boxShadow: active
                              ? '0 2px 8px rgba(37, 99, 235, 0.25)'
                              : 'none',
                          }}
                        >
                          {spec.bookId} {shortName}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Loading State */}
                {fullBookLoading && (
                  <div
                    style={{
                      background: '#eff6ff',
                      border: '1px solid #bfdbfe',
                      borderRadius: 14,
                      padding: '22px 16px',
                      textAlign: 'center',
                      color: '#1e40af',
                      fontSize: 13,
                      fontWeight: 700,
                    }}
                  >
                    ⏳ 正在按需加载《北师大版 · {selectedBookSpec.grade}
                    {selectedBookSpec.semester}（{selectedFullBookId}）》逐页原题库...
                  </div>
                )}

                {/* Not Yet Generated / Empty Friendly Fallback */}
                {!fullBookLoading &&
                  (!fullBookCatalog ||
                    fullBookCatalog.bookId !== selectedFullBookId ||
                    rawFullBookItems.length === 0) && (
                    <div
                      style={{
                        background: '#fffbeb',
                        border: '1.5px solid #fcd34d',
                        borderRadius: 16,
                        padding: '16px 14px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div style={{ fontSize: 14, fontWeight: 800, color: '#92400e' }}>
                        📘 《北师大版 · {selectedBookSpec.grade}
                        {selectedBookSpec.semester}（{selectedFullBookId}）》待入库提示
                      </div>
                      <div
                        style={{
                          fontSize: 12.5,
                          color: '#78350f',
                          lineHeight: 1.55,
                          fontWeight: 600,
                        }}
                      >
                        该分册全量原题尚未跑批入库，可先浏览上方 93 门单元核心母题或使用拍题/手输实时解答
                      </div>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
                          gap: 8,
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setLibraryGradeFilter(
                              selectedBookSpec.grade as typeof libraryGradeFilter
                            );
                            setLibrarySemesterFilter(selectedBookSpec.semester);
                            setLibraryMode('core_units');
                          }}
                          style={{
                            background: '#2563eb',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: 10,
                            padding: '9px 8px',
                            fontSize: 12,
                            fontWeight: 800,
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                          }}
                        >
                          ✨ 看本册核心母题
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setUploadedPreviewUrl(null);
                            setPageBoxesState(null);
                            setLastPageScanResult(null);
                            setScanStage('pick');
                            setView('scan_modal');
                          }}
                          style={{
                            background: '#ffffff',
                            color: '#1d4ed8',
                            border: '1.5px solid #93c5fd',
                            borderRadius: 10,
                            padding: '9px 8px',
                            fontSize: 12,
                            fontWeight: 800,
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                          }}
                        >
                          📷 拍题/手输解答
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          loadedFullBookKeyRef.current = '';
                          setFullBookReloadSeq((s) => s + 1);
                        }}
                        style={{
                          background: 'rgba(255,255,255,0.7)',
                          color: '#92400e',
                          border: '1px solid #fde68a',
                          borderRadius: 9,
                          padding: '7px 10px',
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                        }}
                      >
                        🔄 重新检测 {selectedFullBookId}.json 是否已生成入库
                      </button>
                    </div>
                  )}

                {/* Loaded Full-Book Catalog View */}
                {!fullBookLoading &&
                  fullBookCatalog &&
                  fullBookCatalog.bookId === selectedFullBookId &&
                  rawFullBookItems.length > 0 && (
                    <>
                      {/* Top Blue Statistics Banner */}
                      <div
                        style={{
                          background: 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 100%)',
                          color: '#ffffff',
                          borderRadius: 14,
                          padding: '12px 13px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          boxShadow: '0 6px 18px rgba(37, 99, 235, 0.2)',
                        }}
                      >
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 800,
                            lineHeight: 1.45,
                            wordBreak: 'break-word',
                          }}
                        >
                          📗 北师大版 · {selectedBookSpec.grade}
                          {selectedBookSpec.semester} · 共收录 {totalBookCount} 道原题（🎬{' '}
                          {animatedBookCount} 道支持 3D 动画 · 📝 {textOnlyBookCount} 道暂无 3D
                          动画）
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <span style={{ fontSize: 11, color: '#dbeafe', fontWeight: 600 }}>
                            覆盖 {allFullBookPages.length} 个印刷页 · 诚实区分 3D 动画与文字解析
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              loadedFullBookKeyRef.current = '';
                              setFullBookReloadSeq((s) => s + 1);
                            }}
                            style={{
                              background: 'rgba(255,255,255,0.2)',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: 999,
                              padding: '3px 9px',
                              fontSize: 10.5,
                              fontWeight: 800,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                              fontFamily: 'inherit',
                            }}
                          >
                            🔄 刷新题库
                          </button>
                        </div>
                      </div>

                      {/* Unit Filter + Page Quick-Jump + Stem Keyword Search Card */}
                      <div
                        style={{
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: 14,
                          padding: '10px 11px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                          boxSizing: 'border-box',
                        }}
                      >
                        {/* Row 0: Quick Animation vs Text-Only Filter Capsules */}
                        <div
                          role="group"
                          aria-label="按 3D 动画支持状态筛选原题"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            flexWrap: 'wrap',
                            width: '100%',
                          }}
                        >
                          {(
                            [
                              {
                                id: 'all' as const,
                                label: `全部原题 (${totalBookCount})`,
                              },
                              {
                                id: 'animated' as const,
                                label: `🎬 有 3D 动画 (${animatedBookCount})`,
                              },
                              {
                                id: 'text_only' as const,
                                label: `📝 文字解析 (${textOnlyBookCount})`,
                              },
                            ]
                          ).map((pill) => {
                            const activePill = fullBookAnimFilter === pill.id;
                            return (
                              <button
                                key={pill.id}
                                type="button"
                                onClick={() => {
                                  setFullBookAnimFilter(pill.id);
                                  setFullBookPageFilter('all');
                                }}
                                style={{
                                  border: activePill ? 'none' : '1px solid #cbd5e1',
                                  background: activePill
                                    ? pill.id === 'text_only'
                                      ? '#b45309'
                                      : '#2563eb'
                                    : '#ffffff',
                                  color: activePill ? '#ffffff' : '#334155',
                                  borderRadius: 999,
                                  padding: '5px 10px',
                                  fontSize: 11.5,
                                  fontWeight: 800,
                                  whiteSpace: 'nowrap',
                                  cursor: 'pointer',
                                  fontFamily: 'inherit',
                                }}
                              >
                                {pill.label}
                              </button>
                            );
                          })}
                        </div>

                        {/* Row 1: Unit Select + Page Quick-Jump Select */}
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
                            gap: 8,
                            width: '100%',
                          }}
                        >
                          <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <label
                              style={{ fontSize: 10.5, fontWeight: 800, color: '#475569' }}
                            >
                              📂 单元筛选
                            </label>
                            <select
                              aria-label="按单元筛选原题"
                              value={fullBookUnitFilter}
                              onChange={(e) => {
                                setFullBookUnitFilter(e.target.value);
                                setFullBookPageFilter('all');
                              }}
                              style={{
                                width: '100%',
                                minWidth: 0,
                                border: '1px solid #cbd5e1',
                                borderRadius: 9,
                                padding: '7px 8px',
                                fontSize: 12,
                                fontWeight: 700,
                                color: '#0f172a',
                                background: '#ffffff',
                                fontFamily: 'inherit',
                              }}
                            >
                              <option value="全部">
                                全部单元（{rawFullBookItems.length}题）
                              </option>
                              {fullBookUnitNames.map((uName) => (
                                <option key={uName} value={uName}>
                                  {uName}（{fullBookUnitCounts.get(uName) ?? 0}题）
                                </option>
                              ))}
                            </select>
                          </div>

                          <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <label
                              style={{ fontSize: 10.5, fontWeight: 800, color: '#475569' }}
                            >
                              📑 页码快跳
                            </label>
                            <select
                              aria-label="按印刷页码快跳"
                              value={fullBookPageFilter === 'all' ? 'all' : String(fullBookPageFilter)}
                              onChange={(e) => {
                                const val = e.target.value;
                                setFullBookPageFilter(val === 'all' ? 'all' : Number(val));
                              }}
                              style={{
                                width: '100%',
                                minWidth: 0,
                                border: '1px solid #cbd5e1',
                                borderRadius: 9,
                                padding: '7px 8px',
                                fontSize: 12,
                                fontWeight: 700,
                                color: '#0f172a',
                                background: '#ffffff',
                                fontFamily: 'inherit',
                              }}
                            >
                              <option value="all">
                                全部页码（{availablePages.length}页）
                              </option>
                              {availablePages.map((pNum) => (
                                <option key={pNum} value={String(pNum)}>
                                  第 {pNum} 页 · P{pNum}（{availablePagesMap.get(pNum) ?? 0}题）
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Row 2: Horizontal Page Capsule Quick-Jump Bar */}
                        {availablePages.length > 0 && (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 5,
                              overflowX: 'auto',
                              paddingBottom: 2,
                              maxWidth: '100%',
                              WebkitOverflowScrolling: 'touch',
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => setFullBookPageFilter('all')}
                              style={{
                                border:
                                  fullBookPageFilter === 'all' ? 'none' : '1px solid #cbd5e1',
                                background:
                                  fullBookPageFilter === 'all' ? '#0f172a' : '#ffffff',
                                color: fullBookPageFilter === 'all' ? '#ffffff' : '#475569',
                                borderRadius: 999,
                                padding: '4px 10px',
                                fontSize: 11,
                                fontWeight: 800,
                                whiteSpace: 'nowrap',
                                flexShrink: 0,
                                cursor: 'pointer',
                                fontFamily: 'inherit',
                              }}
                            >
                              全部页
                            </button>
                            {availablePages.map((pNum) => {
                              const activePage = fullBookPageFilter === pNum;
                              return (
                                <button
                                  key={pNum}
                                  type="button"
                                  onClick={() => setFullBookPageFilter(pNum)}
                                  style={{
                                    border: activePage ? 'none' : '1px solid #cbd5e1',
                                    background: activePage ? '#2563eb' : '#ffffff',
                                    color: activePage ? '#ffffff' : '#334155',
                                    borderRadius: 999,
                                    padding: '4px 9px',
                                    fontSize: 11,
                                    fontWeight: 800,
                                    whiteSpace: 'nowrap',
                                    flexShrink: 0,
                                    cursor: 'pointer',
                                    fontFamily: 'inherit',
                                  }}
                                >
                                  第{pNum}页
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Row 3: Stem Keyword Search Input */}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            width: '100%',
                            minWidth: 0,
                          }}
                        >
                          <input
                            type="search"
                            value={fullBookSearchQuery}
                            onChange={(e) => setFullBookSearchQuery(e.target.value)}
                            placeholder="🔍 搜索题干关键词、题号（如 练一练1）或页码..."
                            style={{
                              flex: 1,
                              minWidth: 0,
                              border: '1px solid #cbd5e1',
                              borderRadius: 9,
                              padding: '8px 10px',
                              fontSize: 12,
                              color: '#0f172a',
                              background: '#ffffff',
                              fontFamily: 'inherit',
                              boxSizing: 'border-box',
                            }}
                          />
                          {(fullBookSearchQuery.trim() !== '' ||
                            fullBookUnitFilter !== '全部' ||
                            fullBookPageFilter !== 'all' ||
                            fullBookAnimFilter !== 'all') && (
                            <button
                              type="button"
                              onClick={() => {
                                setFullBookUnitFilter('全部');
                                setFullBookPageFilter('all');
                                setFullBookAnimFilter('all');
                                setFullBookSearchQuery('');
                              }}
                              style={{
                                border: '1px solid #cbd5e1',
                                background: '#ffffff',
                                color: '#475569',
                                borderRadius: 9,
                                padding: '8px 9px',
                                fontSize: 11.5,
                                fontWeight: 700,
                                whiteSpace: 'nowrap',
                                flexShrink: 0,
                                cursor: 'pointer',
                                fontFamily: 'inherit',
                              }}
                            >
                              重置
                            </button>
                          )}
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            fontSize: 11,
                            color: '#64748b',
                            fontWeight: 700,
                          }}
                        >
                          <span>
                            当前展示：{groupedByPrintPage.length} 页 · {visibleFullBookItems.length}{' '}
                            道原题
                          </span>
                          {fullBookPageFilter !== 'all' && (
                            <span style={{ color: '#2563eb' }}>
                              已定位到 P{fullBookPageFilter}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Empty Filter Result Fallback */}
                      {groupedByPrintPage.length === 0 && (
                        <div
                          style={{
                            background: '#f8fafc',
                            border: '1px dashed #cbd5e1',
                            borderRadius: 14,
                            padding: '20px 14px',
                            textAlign: 'center',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <div style={{ fontSize: 13, fontWeight: 700, color: '#475569' }}>
                            未找到匹配当前筛选条件的课本原题
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setFullBookUnitFilter('全部');
                              setFullBookPageFilter('all');
                              setFullBookAnimFilter('all');
                              setFullBookSearchQuery('');
                            }}
                            style={{
                              background: '#2563eb',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: 9,
                              padding: '7px 14px',
                              fontSize: 12,
                              fontWeight: 800,
                              cursor: 'pointer',
                              fontFamily: 'inherit',
                            }}
                          >
                            显示本册全部 {rawFullBookItems.length} 道原题
                          </button>
                        </div>
                      )}

                      {/* Grouped Cards by Print Page P<printPage> */}
                      {groupedByPrintPage.map(({ printPage, unitLabel, entries }) => (
                        <div
                          key={`page_group_${selectedFullBookId}_${printPage}`}
                          style={{
                            border: '1.5px solid #cbd5e1',
                            borderRadius: 16,
                            overflow: 'hidden',
                            background: '#ffffff',
                            display: 'flex',
                            flexDirection: 'column',
                          }}
                        >
                          {/* Print Page Group Header */}
                          <div
                            style={{
                              background: 'linear-gradient(90deg, #eff6ff 0%, #f8fafc 100%)',
                              borderBottom: '1px solid #dbeafe',
                              padding: '9px 12px',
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
                                gap: 7,
                                minWidth: 0,
                                flexWrap: 'wrap',
                              }}
                            >
                              <span
                                style={{
                                  background: '#1d4ed8',
                                  color: '#ffffff',
                                  fontSize: 12,
                                  fontWeight: 800,
                                  padding: '3px 9px',
                                  borderRadius: 8,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                印刷页码 P{printPage}
                              </span>
                              <span
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  color: '#1e40af',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {unitLabel}
                              </span>
                            </div>
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 800,
                                color: '#475569',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              本页 {entries.length} 题
                            </span>
                          </div>

                          {/* Problems on This Print Page */}
                          <div
                            style={{
                              padding: '11px 12px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 11,
                            }}
                          >
                            {entries.map((entry, idxOnPage) => {
                              const has3D = entry.has3DAnimation !== false;
                              const resolvedEngine = resolveEngineType(
                                entry.engineType,
                                entry.problem_family
                              );
                              const engBadge =
                                ENGINE_DISPLAY_BADGE[resolvedEngine] ??
                                ENGINE_DISPLAY_BADGE.UNIVERSAL_MATH_3D;
                              const qLabel = entry.questionNo?.trim() || `第${idxOnPage + 1}题`;
                              const cardKey = entry.id || `${printPage}_${idxOnPage}`;
                              const isTextAnsOpen = Boolean(expandedTextAnswerIds[cardKey]);

                              const textSummary =
                                entry.summaryText?.trim() ||
                                (typeof entry.solution?.summaryText === 'string'
                                  ? entry.solution.summaryText.trim()
                                  : '');
                              const textEqLines =
                                entry.equationLines && entry.equationLines.length > 0
                                  ? entry.equationLines
                                  : Array.isArray(entry.solution?.equationLines)
                                    ? entry.solution.equationLines
                                        .map((x) => String(x).trim())
                                        .filter(Boolean)
                                    : [];
                              const textFullAns =
                                entry.fullAnswerText?.trim() ||
                                (typeof entry.solution?.fullAnswerText === 'string'
                                  ? entry.solution.fullAnswerText.trim()
                                  : '');

                              return (
                                <div
                                  key={cardKey}
                                  style={{
                                    border: has3D
                                      ? '1px solid #e2e8f0'
                                      : '1px solid #cbd5e1',
                                    borderRadius: 12,
                                    padding: '11px 12px',
                                    background: has3D ? '#ffffff' : '#fcfcfd',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 8,
                                  }}
                                >
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      gap: 6,
                                      flexWrap: 'wrap',
                                    }}
                                  >
                                    <div
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 6,
                                        flexWrap: 'wrap',
                                      }}
                                    >
                                      <span
                                        style={{
                                          fontSize: 11,
                                          fontWeight: 800,
                                          padding: '2px 8px',
                                          borderRadius: 6,
                                          background: '#fef3c7',
                                          color: '#b45309',
                                          border: '1px solid #fde68a',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        {qLabel}
                                      </span>
                                      <span
                                        style={{
                                          fontSize: 11,
                                          fontWeight: 700,
                                          color: '#0369a1',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        P{entry.printPage}
                                      </span>
                                    </div>

                                    {has3D ? (
                                      <span
                                        style={{
                                          fontSize: 10.5,
                                          fontWeight: 800,
                                          padding: '2px 8px',
                                          borderRadius: 999,
                                          background: engBadge.bg,
                                          color: engBadge.color,
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        {engBadge.label}
                                      </span>
                                    ) : (
                                      <span
                                        style={{
                                          fontSize: 10.5,
                                          fontWeight: 800,
                                          padding: '2px 8px',
                                          borderRadius: 999,
                                          background: '#fef3c7',
                                          color: '#92400e',
                                          border: '1px solid #fcd34d',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        📝 暂无 3D 动画
                                      </span>
                                    )}
                                  </div>

                                  <div
                                    style={{
                                      fontSize: 14.5,
                                      fontWeight: 800,
                                      color: '#0f172a',
                                      lineHeight: 1.38,
                                      wordBreak: 'break-word',
                                    }}
                                  >
                                    {entry.title}
                                  </div>

                                  <div
                                    style={{
                                      fontSize: 12.5,
                                      color: '#334155',
                                      lineHeight: 1.55,
                                      background: '#f8fafc',
                                      border: '1px solid #e2e8f0',
                                      borderRadius: 9,
                                      padding: '8px 10px',
                                      whiteSpace: 'pre-wrap',
                                      wordBreak: 'break-word',
                                    }}
                                  >
                                    {entry.stemText}
                                  </div>

                                  {has3D ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                      <button
                                        type="button"
                                        disabled={generatingBookCardKey === cardKey}
                                        onClick={() => {
                                          const queryStem = `${entry.title ? `${entry.title}：` : ''}${entry.stemText}`.trim();
                                          if (!queryStem) return;
                                          setGeneratingBookCardKey(cardKey);
                                          void solveScanViaCloud({
                                            rawText: queryStem,
                                            preferLive3d: true,
                                            timeoutMs: 65000,
                                            onFreshResult: (res) => {
                                              setGeneratingBookCardKey(null);
                                              if (res.status === 'OK' && res.problemItem) {
                                                openProblem(res.problemItem, undefined, 'library', 'explain');
                                              } else {
                                                const problemItem =
                                                  convertExtractedItemToPopbookProblem(entry);
                                                openProblem(problemItem, undefined, 'library', 'explain');
                                              }
                                            },
                                          });
                                        }}
                                        style={{
                                          width: '100%',
                                          background:
                                            'linear-gradient(135deg, #4f46e5 0%, #2563eb 100%)',
                                          color: '#ffffff',
                                          border: 'none',
                                          borderRadius: 10,
                                          padding: '10px 12px',
                                          fontSize: 13,
                                          fontWeight: 800,
                                          cursor:
                                            generatingBookCardKey === cardKey ? 'wait' : 'pointer',
                                          fontFamily: 'inherit',
                                          boxShadow: '0 3px 10px rgba(79, 70, 229, 0.24)',
                                        }}
                                      >
                                        {generatingBookCardKey === cardKey
                                          ? '🧊 正在实时编写专属 Three.js 3D 场景…'
                                          : '⚡ 实时生成 3D 动画讲题'}
                                      </button>
                                      {generatingBookCardKey === cardKey && (
                                        <Live3DGeneratingProgress compact />
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const problemItem =
                                            convertExtractedItemToPopbookProblem(entry);
                                          openProblem(problemItem, undefined, 'library', 'explain');
                                        }}
                                        style={{
                                          width: '100%',
                                          background: '#f8fafc',
                                          color: '#334155',
                                          border: '1px solid #cbd5e1',
                                          borderRadius: 9,
                                          padding: '7.5px 10px',
                                          fontSize: 12,
                                          fontWeight: 700,
                                          cursor: 'pointer',
                                          fontFamily: 'inherit',
                                        }}
                                      >
                                        🎬 打开标准教具预置动画
                                      </button>
                                    </div>
                                  ) : (
                                    <div
                                      style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 7,
                                      }}
                                    >
                                      <button
                                        type="button"
                                        disabled={generatingBookCardKey === cardKey}
                                        onClick={() => {
                                          const queryStem = `${entry.title ? `${entry.title}：` : ''}${entry.stemText}`.trim();
                                          if (!queryStem) return;
                                          setGeneratingBookCardKey(cardKey);
                                          void solveScanViaCloud({
                                            rawText: queryStem,
                                            preferLive3d: true,
                                            timeoutMs: 65000,
                                            onFreshResult: (res) => {
                                              setGeneratingBookCardKey(null);
                                              if (res.status === 'OK' && res.problemItem) {
                                                openProblem(res.problemItem, undefined, 'library', 'explain');
                                              } else {
                                                setExpandedTextAnswerIds((prev) => ({
                                                  ...prev,
                                                  [cardKey]: true,
                                                }));
                                              }
                                            },
                                          });
                                        }}
                                        style={{
                                          width: '100%',
                                          background:
                                            'linear-gradient(135deg, #0f766e 0%, #0d9488 100%)',
                                          color: '#ffffff',
                                          border: 'none',
                                          borderRadius: 10,
                                          padding: '9.5px 12px',
                                          fontSize: 12.5,
                                          fontWeight: 800,
                                          cursor:
                                            generatingBookCardKey === cardKey
                                              ? 'wait'
                                              : 'pointer',
                                          fontFamily: 'inherit',
                                          boxShadow: '0 3px 10px rgba(13, 148, 136, 0.2)',
                                        }}
                                      >
                                        {generatingBookCardKey === cardKey
                                          ? '🧊 正在实时编写专属 Three.js 3D 场景…'
                                          : '⚡ 实时生成 3D 动画讲题'}
                                      </button>
                                      {generatingBookCardKey === cardKey && (
                                        <Live3DGeneratingProgress compact />
                                      )}
                                      <button
                                        type="button"
                                        aria-expanded={isTextAnsOpen}
                                        onClick={() =>
                                          setExpandedTextAnswerIds((prev) => ({
                                            ...prev,
                                            [cardKey]: !prev[cardKey],
                                          }))
                                        }
                                        style={{
                                          width: '100%',
                                          background: isTextAnsOpen ? '#fef3c7' : '#f1f5f9',
                                          color: isTextAnsOpen ? '#92400e' : '#334155',
                                          border: isTextAnsOpen
                                            ? '1px solid #f59e0b'
                                            : '1px solid #cbd5e1',
                                          borderRadius: 10,
                                          padding: '9px 12px',
                                          fontSize: 12.5,
                                          fontWeight: 800,
                                          cursor: 'pointer',
                                          fontFamily: 'inherit',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                          gap: 6,
                                        }}
                                      >
                                        <span>
                                          {/(紧扣题干|有序观察|规范作图|导学提示|审题指导|动手操作)/.test(textSummary)
                                            ? '💡 查看本题审题指导'
                                            : '📖 查看本题文字解答'}
                                        </span>
                                        <span style={{ fontSize: 11, fontWeight: 700 }}>
                                          {isTextAnsOpen ? '▲ 收起' : '▼ 展开'}
                                        </span>
                                      </button>

                                      {isTextAnsOpen && (
                                        <div
                                          style={{
                                            background: '#fffbeb',
                                            border: '1px solid #fde68a',
                                            borderRadius: 10,
                                            padding: '10px 11px',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: 6,
                                            fontSize: 12,
                                            color: '#1e293b',
                                            lineHeight: 1.55,
                                            wordBreak: 'break-word',
                                          }}
                                        >
                                          {textSummary && (
                                            <div style={{ fontWeight: 800, color: '#92400e' }}>
                                              📌 答案摘要：{textSummary}
                                            </div>
                                          )}
                                          {textEqLines.length > 0 && (
                                            <div
                                              style={{
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: 4,
                                              }}
                                            >
                                              {textEqLines.map((eq, eqIdx) => (
                                                <div
                                                  key={eqIdx}
                                                  style={{
                                                    background: '#ffffff',
                                                    border: '1px solid #fde68a',
                                                    borderRadius: 7,
                                                    padding: '4px 8px',
                                                    fontSize: 11.5,
                                                    fontWeight: 700,
                                                    color: '#0f172a',
                                                  }}
                                                >
                                                  {eq}
                                                </div>
                                              ))}
                                            </div>
                                          )}
                                          {textFullAns && (
                                            <div style={{ color: '#334155' }}>
                                              <strong>详解：</strong>
                                              {textFullAns}
                                            </div>
                                          )}
                                          {!textSummary &&
                                            textEqLines.length === 0 &&
                                            !textFullAns && (
                                              <div style={{ color: '#64748b' }}>
                                                本题为开放操作/观察交流题，请对照课本原题图文核对条件作答。
                                              </div>
                                            )}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </>
                  )}
              </div>
            )}

            {/* ==================== MODE A: 93 CORE UNIT MOTHER PROBLEMS ==================== */}
            {libraryMode === 'core_units' && (
              <>
                {/* Dual-Layer Filter Card: Layer 1 Grade (1~6) × Layer 2 Semester (全部 / 上册 / 下册) */}
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 14,
                    padding: '10px 11px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  {/* Layer 1: Grade 1~6 */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      overflowX: 'auto',
                      paddingBottom: 2,
                      WebkitOverflowScrolling: 'touch',
                    }}
                  >
                    {(
                      [
                        '全部',
                        '一年级',
                        '二年级',
                        '三年级',
                        '四年级',
                        '五年级',
                        '六年级',
                      ] as const
                    ).map((gradeOpt) => {
                      const count = allTextbookItems.filter(
                        (i) =>
                          (gradeOpt === '全部' || i.textbookMeta?.grade === gradeOpt) &&
                          (librarySemesterFilter === '全部' ||
                            i.textbookMeta?.semester === librarySemesterFilter)
                      ).length;
                      const isSelected = libraryGradeFilter === gradeOpt;
                      return (
                        <button
                          key={gradeOpt}
                          type="button"
                          onClick={() => setLibraryGradeFilter(gradeOpt)}
                          style={{
                            border: isSelected ? 'none' : '1px solid #cbd5e1',
                            background: isSelected ? '#2563eb' : '#ffffff',
                            color: isSelected ? '#ffffff' : '#334155',
                            borderRadius: 999,
                            padding: '6px 11px',
                            fontSize: 12,
                            fontWeight: 800,
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                            cursor: 'pointer',
                          }}
                        >
                          {gradeOpt} ({count})
                        </button>
                      );
                    })}
                  </div>

                  {/* Layer 2: Semester (全部 / 上册 / 下册) */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', gap: 6 }}>
                      {(['全部', '上册', '下册'] as const).map((semOpt) => {
                        const semCount = gradeFiltered.filter(
                          (i) => semOpt === '全部' || i.textbookMeta?.semester === semOpt
                        ).length;
                        const active = librarySemesterFilter === semOpt;
                        return (
                          <button
                            key={semOpt}
                            type="button"
                            onClick={() => setLibrarySemesterFilter(semOpt)}
                            style={{
                              border: active ? 'none' : '1px solid #cbd5e1',
                              background: active ? '#0f172a' : '#ffffff',
                              color: active ? '#ffffff' : '#475569',
                              borderRadius: 8,
                              padding: '5px 11px',
                              fontSize: 11.5,
                              fontWeight: 800,
                              whiteSpace: 'nowrap',
                              cursor: 'pointer',
                            }}
                          >
                            {semOpt === '全部' ? '全部册次' : semOpt} ({semCount})
                          </button>
                        );
                      })}
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>
                      当前命中 {activeBookEntries.length} 册 · {filteredItems.length} 门课
                    </span>
                  </div>
                </div>

                {/* Book -> Unit Grouped Course Cards */}
                {activeBookEntries.map(({ spec, items }) => {
                  const unitOrder: string[] = [];
                  const unitGroups = new Map<string, PopbookProblemItem[]>();
                  for (const it of items) {
                    const uTitle = it.textbookMeta?.unitTitle ?? '综合单元';
                    if (!unitGroups.has(uTitle)) {
                      unitOrder.push(uTitle);
                      unitGroups.set(uTitle, []);
                    }
                    unitGroups.get(uTitle)!.push(it);
                  }
                  const bookInfo = bookSpecById.get(spec.bookId);

                  return (
                    <div
                      key={spec.bookId}
                      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                    >
                      {/* Book Volume Header */}
                      <div
                        style={{
                          background: 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 100%)',
                          color: '#ffffff',
                          borderRadius: 12,
                          padding: '10px 13px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 800 }}>
                            📘 北师大版 · {spec.grade}
                            {spec.semester}（{spec.bookId}）
                          </div>
                          <div style={{ fontSize: 10.5, color: '#dbeafe', marginTop: 2 }}>
                            {bookInfo?.editionLabel}
                          </div>
                        </div>
                        <span
                          style={{
                            background: 'rgba(255,255,255,0.2)',
                            padding: '3px 9px',
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 800,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {items.length} 门课
                        </span>
                      </div>

                      {unitOrder.map((unitName) => {
                        const unitItems = unitGroups.get(unitName) ?? [];
                        return (
                          <div
                            key={`${spec.bookId}_${unitName}`}
                            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                          >
                            <div
                              style={{
                                fontSize: 12,
                                fontWeight: 800,
                                color: '#1e40af',
                                background: '#eff6ff',
                                borderLeft: '3.5px solid #2563eb',
                                borderRadius: '0 8px 8px 0',
                                padding: '5px 10px',
                              }}
                            >
                              {unitName}（{unitItems.length} 课）
                            </div>

                            {unitItems.map((item) => {
                              const engTag = ENGINE_DISPLAY_BADGE[item.engineType];
                              return (
                                <div
                                  key={item.id}
                                  style={{
                                    border: '1px solid #cbd5e1',
                                    borderRadius: 16,
                                    overflow: 'hidden',
                                    background: '#fff',
                                  }}
                                >
                                  {item.textbookMeta?.sliceImageUrl && (
                                    <div
                                      onClick={() =>
                                        openLightbox(
                                          item.textbookMeta!.sliceImageUrl!,
                                          `${item.textbookMeta!.grade}${item.textbookMeta!.semester} P${item.textbookMeta!.printPage} · ${item.title}`
                                        )
                                      }
                                      style={{
                                        background: '#f8fafc',
                                        borderBottom: '1px solid #e2e8f0',
                                        padding: 10,
                                        textAlign: 'center',
                                        cursor: 'zoom-in',
                                        position: 'relative',
                                      }}
                                    >
                                      <img
                                        src={item.textbookMeta.sliceImageUrl}
                                        alt={item.title}
                                        style={{
                                          maxWidth: '100%',
                                          maxHeight: 220,
                                          objectFit: 'contain',
                                          borderRadius: 8,
                                        }}
                                      />
                                      <span
                                        style={{
                                          position: 'absolute',
                                          right: 12,
                                          bottom: 12,
                                          background: 'rgba(15,23,42,0.75)',
                                          color: '#fff',
                                          fontSize: 10,
                                          fontWeight: 700,
                                          padding: '3px 8px',
                                          borderRadius: 999,
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: 3,
                                        }}
                                      >
                                        <ZoomIn size={11} /> 点图放大
                                      </span>
                                    </div>
                                  )}
                                  <div style={{ padding: '12px 14px' }}>
                                    <div
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: 6,
                                        flexWrap: 'wrap',
                                        marginBottom: 4,
                                      }}
                                    >
                                      <span
                                        style={{ fontSize: 11, color: '#0369a1', fontWeight: 700 }}
                                      >
                                        {item.textbookMeta?.publisher} · {item.textbookMeta?.grade}
                                        {item.textbookMeta?.semester} · P
                                        {item.textbookMeta?.printPage}
                                      </span>
                                      <span
                                        style={{
                                          fontSize: 10.5,
                                          fontWeight: 800,
                                          padding: '2px 7px',
                                          borderRadius: 999,
                                          background: engTag.bg,
                                          color: engTag.color,
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        {engTag.label}
                                      </span>
                                    </div>
                                    <div style={{ fontSize: 15, fontWeight: 800, margin: '4px 0' }}>
                                      {item.title}
                                    </div>
                                    <div
                                      style={{ fontSize: 12, color: '#475569', marginBottom: 8 }}
                                    >
                                      《{item.textbookMeta?.lessonTitle}》
                                    </div>
                                    {item.commonMisconception && (
                                      <div
                                        style={{
                                          background: '#fffbeb',
                                          border: '1px solid #fde68a',
                                          borderRadius: 10,
                                          padding: '8px 10px',
                                          fontSize: 11.5,
                                          color: '#92400e',
                                          lineHeight: 1.45,
                                          marginBottom: 10,
                                        }}
                                      >
                                        <strong>⚠️ 常见误解：</strong>
                                        {item.commonMisconception.replace(/^常见误解：\s*/, '')}
                                      </div>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => openProblem(item, undefined, 'library')}
                                      style={{
                                        width: '100%',
                                        background: '#2563eb',
                                        color: '#fff',
                                        border: 'none',
                                        borderRadius: 10,
                                        padding: '10px',
                                        fontSize: 13,
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                      }}
                                    >
                                      打开已审核 3D 标准课讲解
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        );
      })()}

      {/* ==================== SCAN & MICRO-CONFIRM MODAL ==================== */}
      {view === 'scan_modal' && (
        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <button
              type="button"
              onClick={() => {
                if (
                  (scanStage === 'crop' || scanStage === 'out_of_scope' || scanStage === 'corner_adjust') &&
                  pageBoxesState &&
                  !pageBoxesState.isScanningMore &&
                  (scanStage !== 'corner_adjust' || cornerAdjustState?.returnToPageBoxesOnCancel)
                ) {
                  setScanStage('page_boxes');
                } else if (scanStage === 'crop' && (cloudScanResult || lastPageScanResult)) {
                  setScanStage('out_of_scope');
                } else {
                  cancelActivePageDetectStream();
                  uploadAttemptRef.current += 1;
                  scanSeqRef.current = getCurrentClientSeqId() + 1;
                  setPageBoxesState((prev) => {
                    if (!prev) return prev;
                    if (prev.isScanningMore) return null;
                    return { ...prev, solvingIndex: null, errorMessage: null };
                  });
                  setView('home');
                }
              }}
              style={{
                border: '1px solid #e2e8f0',
                background: '#fff',
                borderRadius: 10,
                padding: '6px 10px',
                fontSize: 13,
                fontWeight: 700,
                whiteSpace: 'nowrap',
                cursor: 'pointer',
              }}
            >
              ←{' '}
              {(scanStage === 'crop' || scanStage === 'out_of_scope' || scanStage === 'corner_adjust') &&
              pageBoxesState &&
              !pageBoxesState.isScanningMore &&
              (scanStage !== 'corner_adjust' || cornerAdjustState?.returnToPageBoxesOnCancel)
                ? '返回题框'
                : scanStage === 'crop' && (cloudScanResult || lastPageScanResult)
                  ? '返回结果'
                  : '首页'}
            </button>
            <span style={{ fontSize: 14, fontWeight: 800, color: '#0f172a', textAlign: 'center' }}>
              {scanStage === 'corner_adjust'
                ? '确认纸页四角 · 自动拉直'
                : scanStage === 'matching'
                  ? '正在扫描整页题目'
                  : scanStage === 'page_boxes'
                    ? pageBoxesState?.isScanningMore
                      ? '实时出框扫描中…'
                      : '本页题框 · 点题看 3D'
                    : scanStage === 'crop'
                      ? '手动框选单道题'
                      : scanStage === 'confirm'
                        ? '局部微确认'
                        : scanStage === 'out_of_scope'
                          ? cloudScanResult?.page_match?.items?.length
                            ? '整页选做 · 点题看 3D'
                            : '整页扫题结果'
                          : '拍题与手输读题'}
            </span>
            {scanStage !== 'pick' ? (
              <button
                type="button"
                onClick={triggerDirectCamera}
                style={{
                  border: '1px solid #bfdbfe',
                  background: '#eff6ff',
                  color: '#1d4ed8',
                  borderRadius: 10,
                  padding: '6px 9px',
                  fontSize: 12,
                  fontWeight: 800,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                📷 重拍
              </button>
            ) : (
              <span style={{ fontSize: 11, color: '#64748b', whiteSpace: 'nowrap' }}>整页直扫</span>
            )}
          </div>

          {scanStage === 'pick' && (
            <>
              <div
                style={{
                  border: '2px dashed #93c5fd',
                  background: '#eff6ff',
                  borderRadius: 16,
                  padding: 18,
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: 14, fontWeight: 700, color: '#1e3a8a', marginBottom: 8 }}>
                  拍整页或单道作业题自动识别，也可点选下方试拍样本验证全链路：
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={triggerDirectCamera}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      background: '#2563eb',
                      color: '#fff',
                      border: 'none',
                      padding: '9px 15px',
                      borderRadius: 10,
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                    }}
                  >
                    <Camera size={16} /> 对准作业自动扫整页
                  </button>
                  <label
                    htmlFor="popbook-direct-album-input"
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        triggerDirectAlbum();
                      }
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      background: '#ffffff',
                      color: '#1d4ed8',
                      border: '1.5px solid #93c5fd',
                      padding: '9px 14px',
                      borderRadius: 10,
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    <ImageIcon size={16} /> 从相册选图
                  </label>
                </div>
              </div>

              <div style={{ fontSize: 12, fontWeight: 800, color: '#475569' }}>
                试拍验收样本（模拟端云三级路由：秒撞库 / 局部微确认 / 范围外熔断）
              </div>

              <button
                type="button"
                onClick={() => triggerSimulatedScan(POPBOOK_LIBRARY[2], 'exact_textbook')}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: 12,
                  padding: 12,
                  background: '#fff',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 800, color: '#15803d' }}>
                  ⚡ 场景 A：扫课本原题（北师大五下 P14 正方体展开图）
                </div>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 3 }}>
                  预期：图像指纹 0.26s 精确命中已审核教材库，0 大模型 Token 秒开 3D 折叠。
                </div>
              </button>

              <button
                type="button"
                onClick={() => triggerSimulatedScan(POPBOOK_LIBRARY[0], 'need_confirm')}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: 12,
                  padding: 12,
                  background: '#fff',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 800, color: '#b45309' }}>
                  🔍 场景 B：手写折线阴影略模糊（四列方格折纸作业题）
                </div>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 3 }}>
                  预期：原图框出折线存疑位置，只让孩子 1 秒点按确认那一处，随即由规则求解器生成动画。
                </div>
              </button>

              <button
                type="button"
                onClick={() => triggerSimulatedScan(POPBOOK_LIBRARY[2], 'out_of_scope')}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: 12,
                  padding: 12,
                  background: '#fff',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 800, color: '#dc2626' }}>
                  🛡️ 场景 C：拍到范围外复杂连续斜折题（安全熔断兜底）
                </div>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 3 }}>
                  预期：绝不强行胡编答案，诚实提示暂无法还原，并推荐已审核《轴对称与展开折叠》标准课。
                </div>
              </button>

              {/* Pure-Text Problem Hand-Input & Paste Reader (Spec §2) */}
              <TextProblemInput
                compact
                onOpenProblem={(dynItem, meta) => {
                  setLastPageScanResult(null);
                  setPageBoxesState(null);
                  setVisitedBankItemIds([]);
                  setScanLatencyMs(Math.max(1, Math.round(meta.latencyMs)));
                  openProblem(dynItem, undefined, 'scan_modal');
                }}
                onOpenRecommendedCourse={(canonicalId) => {
                  const found =
                    POPBOOK_LIBRARY.find((it) => it.id === canonicalId) ?? POPBOOK_LIBRARY[1];
                  openProblem(found, undefined, 'scan_modal');
                }}
              />
            </>
          )}

          {scanStage === 'corner_adjust' && cornerAdjustState && (
            <PageCornerAdjuster
              imageUrl={cornerAdjustState.originalImageUrl}
              detectedQuad={cornerAdjustState.detectedQuad}
              quadConfidence={cornerAdjustState.quadConfidence}
              disableAutoContinue={cornerAdjustState.disableAutoContinue || liveCameraOpen}
              onConfirm={handleCornerAdjustConfirmed}
              onRetake={triggerDirectCamera}
              onCancel={
                cornerAdjustState.returnToPageBoxesOnCancel &&
                pageBoxesState &&
                !pageBoxesState.isScanningMore
                  ? () => setScanStage('page_boxes')
                  : undefined
              }
            />
          )}

          {scanStage === 'crop' && (rectifiedPageUrl || rawUploadBlobUrl) && (
            <SingleProblemCropper
              imageUrl={(rectifiedPageUrl || rawUploadBlobUrl)!}
              guardianAcknowledged={guardianAcknowledged}
              onOpenPrivacyDetail={() => setShowPrivacyModal(true)}
              onCancel={() => {
                if (pageBoxesState && !pageBoxesState.isScanningMore) {
                  setScanStage('page_boxes');
                } else if (cloudScanResult || lastPageScanResult) {
                  setScanStage('out_of_scope');
                } else {
                  setView('home');
                }
              }}
              onConfirmCrop={(cropped) => {
                setUploadedPreviewUrl(cropped.dataUrl);
                void runCloudImageScan(cropped.dataUrl);
              }}
            />
          )}

          {scanStage === 'matching' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 2px' }}>
              {uploadedPreviewUrl && (
                <div
                  style={{
                    background: '#0f172a',
                    borderRadius: 14,
                    padding: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 8,
                    border: '1.5px solid #3b82f6',
                    boxShadow: '0 8px 20px rgba(37, 99, 235, 0.16)',
                  }}
                >
                  <img
                    src={uploadedPreviewUrl}
                    alt="已拍摄作业页预览"
                    style={{
                      display: 'block',
                      maxWidth: '100%',
                      maxHeight: 220,
                      objectFit: 'contain',
                      borderRadius: 8,
                    }}
                  />
                  <div
                    style={{
                      fontSize: 11.5,
                      fontWeight: 700,
                      color: '#93c5fd',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {matchingMode === 'detect_page'
                      ? '🔍 正在扫描整张页面，自动框出每道题目…'
                      : '📷 已锁定单道题目 · 正在生成专属 3D 讲解'}
                  </div>
                </div>
              )}
              <Live3DGeneratingProgress
                seqLabel={`请求防覆盖序号 #${scanSeqRef.current}`}
                titleOverride={
                  matchingMode === 'detect_page'
                    ? '正在扫描整张页面，自动框出每道题目…'
                    : undefined
                }
                subOverride={
                  matchingMode === 'detect_page'
                    ? '逐题定位题框并匹配 3D 精做库，马上就能点哪题讲哪题'
                    : undefined
                }
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  onClick={triggerDirectCamera}
                  style={{
                    border: '1px solid #bfdbfe',
                    background: '#eff6ff',
                    color: '#1d4ed8',
                    borderRadius: 10,
                    padding: '9px 10px',
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  📷 拍模糊了？重拍
                </button>
                <button
                  type="button"
                  onClick={triggerDirectAlbum}
                  style={{
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#334155',
                    borderRadius: 10,
                    padding: '9px 10px',
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  🖼️ 从相册换一张
                </button>
              </div>
            </div>
          )}

          {scanStage === 'page_boxes' && pageBoxesState && (
            <PageProblemBoxOverlay
              imageUrl={pageBoxesState.imageUrl}
              originalImageUrl={pageBoxesState.originalImageUrl}
              rectification={pageBoxesState.rectification}
              problems={pageBoxesState.detectResult.problems}
              pageLabel={pageBoxesState.detectResult.page_label}
              uiMessage={pageBoxesState.detectResult.ui_message}
              visitedKeys={pageBoxesState.visitedKeys}
              solvingIndex={pageBoxesState.solvingIndex}
              isScanningMore={pageBoxesState.isScanningMore}
              errorMessage={pageBoxesState.errorMessage}
              canManualCrop={Boolean(rectifiedPageUrl || rawUploadBlobUrl)}
              onSelectProblem={(problem) => {
                void handleSelectDetectedBox(problem);
              }}
              onRetakeCamera={triggerDirectCamera}
              onPickAlbum={triggerDirectAlbum}
              onAdjustCorners={
                pageBoxesState.originalImageUrl || rawUploadBlobUrl
                  ? handleReenterCornerAdjustFromBoxes
                  : undefined
              }
              onManualCrop={() => {
                if (rectifiedPageUrl || rawUploadBlobUrl) {
                  cancelActivePageDetectStream();
                  uploadAttemptRef.current += 1;
                  setPageBoxesState((prev) => {
                    if (!prev) return prev;
                    if (prev.isScanningMore) return null;
                    return { ...prev, errorMessage: null };
                  });
                  setScanStage('crop');
                }
              }}
            />
          )}

          {scanStage === 'confirm' && (
            <div
              style={{
                border: '2px solid #f59e0b',
                borderRadius: 16,
                padding: 16,
                background: '#fffbeb',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <RecognizedStemConfirmBanner
                stemText={
                  cloudScanResult?.stem_text ||
                  (typeof cloudScanResult?.draft_params?.stem_text === 'string'
                    ? cloudScanResult.draft_params.stem_text
                    : undefined) ||
                  (typeof cloudScanResult?.params?.stem_text === 'string'
                    ? cloudScanResult.params.stem_text
                    : undefined)
                }
              />
              <div style={{ fontSize: 13, fontWeight: 800, color: '#b45309' }}>
                只差一步：请确认原图中框出的这一处（耗时 {scanLatencyMs}ms）
              </div>
              {uploadedPreviewUrl ? (
                <div style={{ position: 'relative', textAlign: 'center', background: '#fff', borderRadius: 10 }}>
                  <img
                    src={uploadedPreviewUrl}
                    alt="裁剪原图"
                    style={{ maxHeight: 180, maxWidth: '100%', objectFit: 'contain', borderRadius: 10 }}
                  />
                  {cloudScanResult?.uncertain_field?.bbox && (
                    <div
                      style={{
                        position: 'absolute',
                        left: `${cloudScanResult.uncertain_field.bbox[0] * 100}%`,
                        top: `${cloudScanResult.uncertain_field.bbox[1] * 100}%`,
                        width: `${(cloudScanResult.uncertain_field.bbox[2] - cloudScanResult.uncertain_field.bbox[0]) * 100}%`,
                        height: `${(cloudScanResult.uncertain_field.bbox[3] - cloudScanResult.uncertain_field.bbox[1]) * 100}%`,
                        border: '2px dashed #d97706',
                        background: 'rgba(245, 158, 11, 0.16)',
                        borderRadius: 6,
                        pointerEvents: 'none',
                      }}
                    />
                  )}
                </div>
              ) : (
                <SimulatedHomeworkCropSvg />
              )}
              <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a' }}>
                {cloudScanResult?.uncertain_field?.question ??
                  scanTargetItem.scanConfirmPrompt?.question ??
                  '折线在第 2 列和第 3 列之间吗？'}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <button
                  type="button"
                  disabled={isConfirmingCloud}
                  onClick={() =>
                    void handleConfirmCloudChoice(
                      cloudScanResult?.uncertain_field?.suggested_value ?? 2,
                      2
                    )
                  }
                  style={{
                    background: '#2563eb',
                    color: '#fff',
                    border: 'none',
                    borderRadius: 10,
                    padding: '11px 10px',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: isConfirmingCloud ? 'wait' : 'pointer',
                  }}
                >
                  {cloudScanResult?.uncertain_field?.confirm_label ??
                    scanTargetItem.scanConfirmPrompt?.confirmLabel ??
                    '对，在第 2｜3 列间'}
                </button>
                <button
                  type="button"
                  disabled={isConfirmingCloud}
                  onClick={() =>
                    void handleConfirmCloudChoice(
                      cloudScanResult?.uncertain_field?.alt_value ?? 1,
                      1
                    )
                  }
                  style={{
                    background: '#fff',
                    color: '#1e293b',
                    border: '1px solid #cbd5e1',
                    borderRadius: 10,
                    padding: '11px 10px',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: isConfirmingCloud ? 'wait' : 'pointer',
                  }}
                >
                  {cloudScanResult?.uncertain_field?.alt_label ??
                    scanTargetItem.scanConfirmPrompt?.altLabel ??
                    '改到第 1｜2 列间'}
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(rectifiedPageUrl || rawUploadBlobUrl) && (
                  <button
                    type="button"
                    onClick={() => setScanStage('crop')}
                    style={{
                      flex: 1,
                      background: '#ffffff',
                      color: '#1e40af',
                      border: '1px dashed #93c5fd',
                      borderRadius: 9,
                      padding: '8px 10px',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    ✂️ 手动框选单题
                  </button>
                )}
                <button
                  type="button"
                  onClick={triggerDirectCamera}
                  style={{
                    flex: 1,
                    background: '#ffffff',
                    color: '#334155',
                    border: '1px solid #cbd5e1',
                    borderRadius: 9,
                    padding: '8px 10px',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    whiteSpace: 'nowrap',
                  }}
                >
                  📷 重拍一张
                </button>
              </div>
            </div>
          )}

          {scanStage === 'out_of_scope' && (
            <OutOfScopeRecoveryCard
              status={cloudScanResult?.status}
              uiMessage={cloudScanResult?.ui_message}
              pauseReason={cloudScanResult?.pause_reason}
              stemText={cloudScanResult?.stem_text}
              pageMatch={cloudScanResult?.page_match ?? null}
              recommendedCourseTitle={
                cloudScanResult?.recommended_course?.title ?? '北师大三下 P22《轴对称（二）》'
              }
              bankOpenError={bankItemOpenError}
              visitedBankItemIds={visitedBankItemIds}
              canManualCrop={Boolean(rectifiedPageUrl || rawUploadBlobUrl)}
              onManualCrop={() => {
                if (rectifiedPageUrl || rawUploadBlobUrl) {
                  setBankItemOpenError(null);
                  setScanStage('crop');
                }
              }}
              onRetakeCamera={triggerDirectCamera}
              onPickAlbum={triggerDirectAlbum}
              onSelectBankItem={async (bankItemId) => {
                setBankItemOpenError(null);
                const preservedPage =
                  lastPageScanResult ??
                  (cloudScanResult?.page_match?.items?.length ? cloudScanResult : null);
                if (preservedPage) {
                  setLastPageScanResult(preservedPage);
                }
                scanSeqRef.current = getCurrentClientSeqId() + 1;
                try {
                  const res = await solveScanViaCloud({
                    bankItemId,
                    preferLive3d: true,
                    timeoutMs: 15000,
                  });
                  if (res.discarded || res.status === 'STALE_DISCARDED') {
                    return;
                  }
                  if (
                    res.status === 'OK' &&
                    (res.problemItem || res.matched_item_id || res.matched_canonical_id)
                  ) {
                    setVisitedBankItemIds((prev) =>
                      prev.includes(bankItemId) ? prev : [...prev, bankItemId]
                    );
                    applyCloudScanResponse(res, undefined, { preservePageMatch: true });
                    return;
                  }
                  if (preservedPage) {
                    setCloudScanResult(preservedPage);
                  }
                  setScanStage('out_of_scope');
                  setBankItemOpenError(
                    res.ui_message ||
                      (res.status === 'ENGINE_PAUSED'
                        ? `该题型 3D 引擎已临时暂停维护${res.pause_reason ? `（${res.pause_reason}）` : ''}，请稍后重试。`
                        : '打开本题失败或网络超时，请重新点击或选择本页其他题目。')
                  );
                } catch (err) {
                  if (preservedPage) {
                    setCloudScanResult(preservedPage);
                  }
                  setScanStage('out_of_scope');
                  setBankItemOpenError(
                    err instanceof Error && err.message
                      ? `打开本题失败：${err.message}`
                      : '网络请求异常，请检查连接后重新点击题目。'
                  );
                }
              }}
              onOpenRecommendedCourse={() => {
                const recId = cloudScanResult?.recommended_course?.canonical_item_id;
                const targetCourse =
                  (recId ? POPBOOK_LIBRARY.find((it) => it.id === recId) : undefined) ??
                  POPBOOK_LIBRARY[1];
                openProblem(targetCourse, undefined, 'scan_modal');
              }}
              onSubmitText={async (editedStem) => {
                setBankItemOpenError(null);
                setMatchingMode('solve_single');
                setScanStage('matching');
                const reqSeq = getCurrentClientSeqId() + 1;
                scanSeqRef.current = reqSeq;
                try {
                  await solveScanViaCloud({
                    rawText: editedStem,
                    preferLive3d: true,
                    timeoutMs: 65000,
                    onFreshResult: (freshRes) => {
                      applyCloudScanResponse(freshRes);
                    },
                  });
                } catch {
                  if (scanSeqRef.current !== reqSeq) return;
                  setScanStage('out_of_scope');
                  setBankItemOpenError('文字题实时生成网络异常，请检查网络后重试。');
                }
              }}
            />
          )}

          {scanStage !== 'matching' && scanStage !== 'crop' && scanStage !== 'corner_adjust' && (
            <GuardianComplianceBar
              acknowledged={guardianAcknowledged}
              onOpenModal={() => setShowPrivacyModal(true)}
            />
          )}
        </div>
      )}

      {/* ==================== UNIFIED 4-ACT INTERACTIVE PLAYER ==================== */}
      {view === 'player' && (
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100dvh' }}>
          {/* Top Bar */}
          <div
            style={{
              padding: '8px 10px',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 5,
              background: '#fff',
            }}
          >
            <button
              type="button"
              onClick={handleBackFromPlayer}
              style={{
                border: '1px solid #e2e8f0',
                background: '#f8fafc',
                borderRadius: 8,
                padding: '5px 7px',
                fontSize: 12,
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                flexShrink: 0,
                whiteSpace: 'nowrap',
                cursor: 'pointer',
              }}
            >
              <ChevronLeft size={15} />{' '}
              {returnView === 'library'
                ? '教材库'
                : returnView === 'scan_modal' && pageBoxesState?.detectResult.problems.length
                  ? '本页题框'
                  : returnView === 'scan_modal' && lastPageScanResult?.page_match?.items?.length
                    ? '本页选题'
                    : '返回'}
            </button>

            <div
              title={displayPlayerTitle}
              style={{
                fontSize: 13,
                fontWeight: 800,
                color: '#0f172a',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                flex: 1,
                minWidth: 0,
                textAlign: 'center',
              }}
            >
              {displayPlayerTitle}
            </div>

            <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
              <button
                type="button"
                disabled={isGeneratingLive3DInPlayer}
                onClick={() => void handleRegenerateLive3DFromPlayer()}
                title={
                  activeItem.engineType === 'LIVE_GEN_3D'
                    ? '根据当前题干重新编写全新的 Three.js 3D 互动场景'
                    : '跳出固定教具模板，根据原题情境实时编写专属 Three.js 3D 场景'
                }
                style={{
                  border: 'none',
                  background: 'linear-gradient(135deg, #4f46e5 0%, #2563eb 100%)',
                  color: '#ffffff',
                  borderRadius: 8,
                  padding: '5px 7.5px',
                  fontSize: 11,
                  fontWeight: 800,
                  whiteSpace: 'nowrap',
                  cursor: isGeneratingLive3DInPlayer ? 'wait' : 'pointer',
                  boxShadow: '0 2px 8px rgba(79, 70, 229, 0.25)',
                }}
              >
                {isGeneratingLive3DInPlayer
                  ? '⏳ 生成中…'
                  : activeItem.engineType === 'LIVE_GEN_3D'
                    ? '🔄 换一种 3D 演法'
                    : '✨ 实时生成专属 3D'}
              </button>
              <button
                type="button"
                onClick={() => setShowStemDrawer((v) => !v)}
                style={{
                  border: '1px solid #cbd5e1',
                  background: showStemDrawer ? '#dbeafe' : '#fff',
                  color: showStemDrawer ? '#1d4ed8' : '#334155',
                  borderRadius: 8,
                  padding: '5px 7px',
                  fontSize: 11,
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                {showStemDrawer ? '收起' : '原题'}
              </button>
              <button
                type="button"
                onClick={() => setShowFeedbackModal(true)}
                title="题目报错与反馈"
                style={{
                  border: '1px solid #cbd5e1',
                  background: '#fff',
                  color: '#475569',
                  borderRadius: 8,
                  padding: '5px 7px',
                  fontSize: 11,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 2,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                <Flag size={12} /> 反馈
              </button>
              <button
                type="button"
                aria-pressed={voiceEnabled}
                className={voiceEnabled && ttsStatus === 'loading' ? 'pb-voice-loading' : undefined}
                onClick={() => setVoiceEnabled((v) => !v)}
                title={voiceEnabled ? '关闭真人老师读题' : '开启真人老师读题'}
                style={{
                  border: !voiceEnabled
                    ? '1px solid #cbd5e1'
                    : ttsStatus === 'loading'
                      ? '1px solid #fcd34d'
                      : ttsStatus === 'playing'
                        ? '1px solid #4ade80'
                        : '1px solid #86efac',
                  background: !voiceEnabled
                    ? '#fff'
                    : ttsStatus === 'loading'
                      ? '#fef3c7'
                      : ttsStatus === 'playing'
                        ? '#dcfce7'
                        : '#f0fdf4',
                  color: !voiceEnabled
                    ? '#475569'
                    : ttsStatus === 'loading'
                      ? '#b45309'
                      : '#15803d',
                  borderRadius: 8,
                  padding: '5px 7px',
                  fontSize: 11,
                  fontWeight: 800,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 2,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                {!voiceEnabled
                  ? '🔇 读题'
                  : ttsStatus === 'loading'
                    ? '⏳ 准备语音'
                    : ttsStatus === 'playing'
                      ? '🔊 讲题中'
                      : '🔊 读题'}
              </button>
            </div>
          </div>

          {(isGeneratingLive3DInPlayer || live3DPlayerError) && (
            <div
              style={{
                padding: '7px 10px',
                background: '#eef2ff',
                borderBottom: '1px solid #c7d2fe',
              }}
            >
              {isGeneratingLive3DInPlayer ? (
                <Live3DGeneratingProgress compact />
              ) : (
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    color: '#b91c1c',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span>⚠️ {live3DPlayerError}</span>
                  <button
                    type="button"
                    onClick={() => setLive3DPlayerError(null)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: '#475569',
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    关闭
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Recognized Original Stem Verification Bar for Dynamic Scanned / Hand-Typed Problems */}
          {(activeItem.id.startsWith('cloud_') || activeItem.id.startsWith('offline_')) && (
            <div
              style={{
                background: '#eff6ff',
                borderBottom: '1px solid #bfdbfe',
                padding: '6px 10px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                boxSizing: 'border-box',
                width: '100%',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  minWidth: 0,
                }}
              >
                <div
                  onClick={() =>
                    activeItem.stemText.length > 46 && setStemBannerExpanded((v) => !v)
                  }
                  title={
                    activeItem.stemText.length > 46
                      ? stemBannerExpanded
                        ? '点击收起题目'
                        : '点击展开完整题目'
                      : undefined
                  }
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    color: '#1e3a8a',
                    lineHeight: 1.4,
                    flex: 1,
                    minWidth: 0,
                    wordBreak: 'break-word',
                    ...(activeItem.stemText.length > 46 && !stemBannerExpanded
                      ? {
                          display: '-webkit-box',
                          WebkitBoxOrient: 'vertical' as const,
                          WebkitLineClamp: 2,
                          overflow: 'hidden',
                          cursor: 'pointer',
                        }
                      : activeItem.stemText.length > 46
                        ? { cursor: 'pointer' }
                        : {}),
                  }}
                >
                  📷 我读到的题目：「{activeItem.stemText}」
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!isEditingStemInline) {
                      setEditedStemDraft(activeItem.stemText);
                      setReSolveStemNotice(null);
                      setIsEditingStemInline(true);
                    } else {
                      setIsEditingStemInline(false);
                      setReSolveStemNotice(null);
                    }
                  }}
                  style={{
                    border: '1px solid #93c5fd',
                    background: isEditingStemInline ? '#dbeafe' : '#ffffff',
                    color: '#1d4ed8',
                    borderRadius: 7,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  ✏️ 改字重算
                </button>
              </div>

              {isEditingStemInline && (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    background: '#ffffff',
                    border: '1px solid #93c5fd',
                    borderRadius: 9,
                    padding: 8,
                    boxSizing: 'border-box',
                  }}
                >
                  <textarea
                    rows={2}
                    value={editedStemDraft}
                    onChange={(e) => {
                      setEditedStemDraft(e.target.value);
                      if (reSolveStemNotice) setReSolveStemNotice(null);
                    }}
                    placeholder="请修改或补全识别有误的题干文字，重新确定性计算..."
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      border: '1px solid #cbd5e1',
                      borderRadius: 7,
                      padding: '6px 8px',
                      fontSize: 12,
                      lineHeight: 1.45,
                      color: '#0f172a',
                      fontFamily: 'inherit',
                      resize: 'vertical',
                    }}
                  />
                  {reSolveStemNotice && (
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: '#b91c1c',
                        lineHeight: 1.4,
                        wordBreak: 'break-word',
                      }}
                    >
                      {reSolveStemNotice}
                    </div>
                  )}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'flex-end',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingStemInline(false);
                        setReSolveStemNotice(null);
                      }}
                      style={{
                        border: '1px solid #cbd5e1',
                        background: '#f8fafc',
                        color: '#475569',
                        borderRadius: 7,
                        padding: '5px 10px',
                        fontSize: 11.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={isReSolvingStem}
                      onClick={() => {
                        const nextRaw = editedStemDraft.trim();
                        if (!nextRaw) {
                          setReSolveStemNotice('题干不能为空，请输入完整题目条件');
                          return;
                        }
                        setIsReSolvingStem(true);
                        setReSolveStemNotice(null);
                        void solveScanViaCloud({
                          rawText: nextRaw,
                          preferLive3d: true,
                          timeoutMs: 65000,
                          onFreshResult: (res) => {
                            setIsReSolvingStem(false);
                            setCloudScanResult(res);
                            setScanLatencyMs(Math.max(1, Math.round(res.telemetry.latency_ms)));
                            if (res.status === 'OK') {
                              if (res.problem_family === 'LIVE_GEN_3D' && res.problemItem) {
                                openProblem(res.problemItem, undefined, returnView, 'explain');
                                return;
                              }
                              const matchedId = res.matched_item_id ?? res.matched_canonical_id;
                              const matchedInLibrary = matchedId
                                ? POPBOOK_LIBRARY.find((it) => it.id === matchedId)
                                : undefined;
                              const nextProblem = matchedInLibrary ?? res.problemItem;
                              if (nextProblem) {
                                openProblem(nextProblem, undefined, returnView, 'explain');
                                return;
                              }
                            }
                            if (res.status === 'NEED_CONFIRM') {
                              setIsEditingStemInline(false);
                              setScanStage('confirm');
                              setView('scan_modal');
                              return;
                            }
                            setReSolveStemNotice(
                              res.ui_message ||
                                '修改后的题目暂超出当前 3D 确定性还原范围，请核对数字条件是否完整。'
                            );
                          },
                        }).catch(() => {
                          setIsReSolvingStem(false);
                          setReSolveStemNotice('重算请求失败，请稍后重试。');
                        });
                      }}
                      style={{
                        border: 'none',
                        background: '#2563eb',
                        color: '#ffffff',
                        borderRadius: 7,
                        padding: '5px 11px',
                        fontSize: 11.5,
                        fontWeight: 800,
                        cursor: isReSolvingStem ? 'wait' : 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      {isReSolvingStem ? '正在重算…' : '🚀 重新生成 3D 讲解'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Collapsible Original Problem & Zoomable Textbook/Homework Slice Drawer */}
          {showStemDrawer && (
            <div
              style={{
                background: '#f8fafc',
                borderBottom: '1px solid #cbd5e1',
                padding: '10px 14px',
                fontSize: 12,
                color: '#334155',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontWeight: 700, lineHeight: 1.5 }}>
                【原题核对】{activeItem.stemText}
              </div>
              {activeItem.commonMisconception && (
                <div
                  style={{
                    background: '#fffbeb',
                    border: '1px solid #fde68a',
                    borderRadius: 8,
                    padding: '7px 10px',
                    fontSize: 11.5,
                    color: '#92400e',
                    lineHeight: 1.48,
                  }}
                >
                  <strong>⚠️ 常见误解：</strong>
                  {activeItem.commonMisconception.replace(/^常见误解：\s*/, '')}
                </div>
              )}
              {returnView === 'scan_modal' && uploadedPreviewUrl && (
                <div
                  onClick={() => openLightbox(uploadedPreviewUrl, '实拍裁剪作业原图')}
                  style={{
                    background: '#ffffff',
                    border: '1px solid #cbd5e1',
                    borderRadius: 10,
                    padding: 8,
                    textAlign: 'center',
                    cursor: 'zoom-in',
                  }}
                >
                  <img
                    src={uploadedPreviewUrl}
                    alt="实拍裁剪原图"
                    style={{
                      width: '100%',
                      maxHeight: 200,
                      objectFit: 'contain',
                      borderRadius: 6,
                      display: 'block',
                      margin: '0 auto',
                    }}
                  />
                  <div
                    style={{
                      marginTop: 5,
                      fontSize: 11,
                      fontWeight: 700,
                      color: '#2563eb',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <ZoomIn size={13} /> 点击查看本次框选的实拍作业原图
                  </div>
                </div>
              )}
              {activeItem.textbookMeta?.sliceImageUrl && (
                <div
                  onClick={() =>
                    openLightbox(
                      activeItem.textbookMeta!.sliceImageUrl!,
                      `${activeItem.textbookMeta!.grade}${activeItem.textbookMeta!.semester} P${activeItem.textbookMeta!.printPage} 原题大图`
                    )
                  }
                  style={{
                    position: 'relative',
                    background: '#ffffff',
                    border: '1px solid #cbd5e1',
                    borderRadius: 10,
                    padding: 8,
                    textAlign: 'center',
                    cursor: 'zoom-in',
                  }}
                >
                  <img
                    src={activeItem.textbookMeta.sliceImageUrl}
                    alt="教材原图"
                    style={{
                      width: '100%',
                      maxHeight: 240,
                      objectFit: 'contain',
                      borderRadius: 6,
                      display: 'block',
                      margin: '0 auto',
                    }}
                  />
                  <div
                    style={{
                      marginTop: 6,
                      fontSize: 11,
                      fontWeight: 700,
                      color: '#2563eb',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <ZoomIn size={13} /> 点击图片 2.6x 高清放大查看细节
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Segmented Mode Switch: 🎓 思路精讲 | 🧊 经典教具台 | 🧩 自己探究 */}
          <div
            data-testid="player-mode-switch-bar"
            style={{
              padding: '6px 10px',
              background: '#f8fafc',
              borderBottom: '1px solid #e2e8f0',
              display: 'grid',
              gridTemplateColumns: '1fr 1fr 1fr',
              gap: 6,
            }}
          >
            <button
              type="button"
              data-testid="player-mode-multimodal-btn"
              onClick={() => {
                solutionPlayer.pause();
                ttsClient.stop();
                setTutorMode('explain');
                setExplainStageKind('multimodal');
              }}
              style={{
                border:
                  tutorMode === 'explain' && explainStageKind === 'multimodal'
                    ? 'none'
                    : '1px solid #cbd5e1',
                borderRadius: 9,
                padding: '6px 6px',
                fontSize: 12,
                fontWeight: 800,
                whiteSpace: 'nowrap',
                background:
                  tutorMode === 'explain' && explainStageKind === 'multimodal'
                    ? 'linear-gradient(135deg, #ec4899, #db2777)'
                    : '#ffffff',
                color:
                  tutorMode === 'explain' && explainStageKind === 'multimodal'
                    ? '#ffffff'
                    : '#334155',
                cursor: 'pointer',
                boxShadow:
                  tutorMode === 'explain' && explainStageKind === 'multimodal'
                    ? '0 3px 10px rgba(219, 39, 119, 0.24)'
                    : 'none',
              }}
            >
              🎓 思路精讲
            </button>
            <button
              type="button"
              data-testid="player-mode-classic3d-btn"
              onClick={() => {
                ttsClient.stop();
                setTutorMode('explain');
                setExplainStageKind('classic_3d');
                setExplainInitialDelayMs(0);
                setExplainAutoPlaySeq((s) => s + 1);
              }}
              style={{
                border:
                  tutorMode === 'explain' && explainStageKind === 'classic_3d'
                    ? 'none'
                    : '1px solid #cbd5e1',
                borderRadius: 9,
                padding: '6px 6px',
                fontSize: 12,
                fontWeight: 800,
                whiteSpace: 'nowrap',
                background:
                  tutorMode === 'explain' && explainStageKind === 'classic_3d'
                    ? 'linear-gradient(135deg, #1d4ed8, #2563eb)'
                    : '#ffffff',
                color:
                  tutorMode === 'explain' && explainStageKind === 'classic_3d'
                    ? '#ffffff'
                    : '#334155',
                cursor: 'pointer',
                boxShadow:
                  tutorMode === 'explain' && explainStageKind === 'classic_3d'
                    ? '0 3px 10px rgba(37,99,235,0.24)'
                    : 'none',
              }}
            >
              🧊 经典教具台
            </button>
            <button
              type="button"
              data-testid="player-mode-explore-btn"
              onClick={() => {
                if (tutorMode !== 'explore') {
                  ttsClient.stop();
                  solutionPlayer.pause();
                  syncExploreActOnModeSwitch();
                  setTutorMode('explore');
                }
              }}
              style={{
                border: tutorMode === 'explore' ? 'none' : '1px solid #cbd5e1',
                borderRadius: 9,
                padding: '6px 6px',
                fontSize: 12,
                fontWeight: 800,
                whiteSpace: 'nowrap',
                background: tutorMode === 'explore' ? '#0f172a' : '#ffffff',
                color: tutorMode === 'explore' ? '#ffffff' : '#334155',
                cursor: 'pointer',
              }}
            >
              🧩 自己探究
            </button>
          </div>

          {tutorMode === 'explain' && explainStageKind === 'multimodal' ? (
            <>
              <Suspense
                fallback={
                  <div
                    style={{
                      height: 280,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#64748b',
                      fontSize: 13,
                      fontWeight: 700,
                    }}
                  >
                    🎓 正在准备四步思路精讲舞台…
                  </div>
                }
              >
                <UniversalMultimodalStage
                  spec={activeMultimodalSpec}
                  voiceEnabled={voiceEnabled}
                  onToggleVoice={() =>
                    setVoiceEnabled((v) => {
                      if (v) ttsClient.stop();
                      return !v;
                    })
                  }
                  ttsVoice={ttsVoice}
                  hasLiveGen3D={activeItem.engineType === 'LIVE_GEN_3D'}
                  onSwitchToClassic3D={() => {
                    ttsClient.stop();
                    setTutorMode('explain');
                    setExplainStageKind('classic_3d');
                    setExplainInitialDelayMs(0);
                    setExplainAutoPlaySeq((s) => s + 1);
                  }}
                  onSwitchToExplore={() => {
                    ttsClient.stop();
                    solutionPlayer.pause();
                    syncExploreActOnModeSwitch();
                    setTutorMode('explore');
                  }}
                  onOpenFollowUpQuiz={() => {
                    setShowQuizModal(true);
                  }}
                />
              </Suspense>
              {activeItem.commonMisconception && (
                <div style={{ padding: '0 10px 12px' }}>
                  <div
                    style={{
                      background: '#fffbeb',
                      border: '1px solid #fde68a',
                      borderRadius: 10,
                      padding: '8px 11px',
                      fontSize: 12,
                      color: '#92400e',
                      lineHeight: 1.5,
                    }}
                  >
                    <strong>⚠️ 常见误解排雷：</strong>
                    {activeItem.commonMisconception.replace(/^常见误解：\s*/, '')}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
          {tutorMode === 'explain' ? (
            <SolutionTopBanner
              steps={solutionScript.steps}
              stepIndex={solutionPlayer.stepIndex}
              currentStep={solutionPlayer.currentStep}
              onJumpToStep={(idx) => solutionPlayer.jumpToStep(idx)}
            />
          ) : (
            <>
              {/* 4-Act Stepper Tabs */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${liveNarration.acts.length}, 1fr)`,
                  gap: 4,
                  padding: '6px 8px',
                  background: '#f1f5f9',
                }}
              >
                {liveNarration.acts.map((act, idx) => {
                  const active = idx === actIndex;
                  return (
                    <button
                      key={act.id}
                      type="button"
                      onClick={() => selectAct(idx)}
                      style={{
                        border: 'none',
                        borderRadius: 8,
                        padding: '6px 3px',
                        fontSize: 11,
                        fontWeight: 700,
                        background: active ? '#2563eb' : '#ffffff',
                        color: active ? '#ffffff' : '#475569',
                        cursor: 'pointer',
                        boxShadow: active ? '0 2px 8px rgba(37,99,235,0.25)' : 'none',
                      }}
                    >
                      {act.title.replace(/^第\s*\d+\s*幕\s*·\s*/, `${idx + 1}. `)}
                    </button>
                  );
                })}
              </div>

              {/* ABOVE-THE-FOLD Blue Act Subtitle (P1-3: Always visible at scrollY=0 on 390x667!) */}
              <div
                style={{
                  background: '#eff6ff',
                  borderBottom: '1px solid #dbeafe',
                  borderLeft: '4px solid #2563eb',
                  padding: '7px 10px',
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#1e3a8a',
                  lineHeight: 1.42,
                }}
              >
                {currentAct.subtitle}
              </div>
            </>
          )}

          {/* Single-Row Compact Camera, Scroll-Lock & 2D Toolbar (P2-1: fits 1 row on 390px!) */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 4,
              padding: '5px 8px',
              background: '#ffffff',
              borderBottom: '1px solid #f1f5f9',
              fontSize: 11,
            }}
          >
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'nowrap' }}>
              <button
                type="button"
                onClick={() =>
                  setCameraPreset((prev) => (prev === 'top_ortho' ? 'iso_45' : 'top_ortho'))
                }
                style={{
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  borderRadius: 6,
                  padding: '4px 6px',
                  fontSize: 11,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                <Eye size={12} />
                {cameraPreset === 'top_ortho' ? '切立体45°' : '切正俯视'}
              </button>

              <button
                type="button"
                onClick={() => setAllowOrbitTouch((v) => !v)}
                style={{
                  border: '1px solid #cbd5e1',
                  background: allowOrbitTouch ? '#dbeafe' : '#f8fafc',
                  color: allowOrbitTouch ? '#1d4ed8' : '#475569',
                  borderRadius: 6,
                  padding: '4px 6px',
                  fontSize: 11,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                <Move3d size={12} />
                {allowOrbitTouch ? '转3D:开' : '手势转3D'}
              </button>

              {activeItem.engineType !== 'CUBE_NET_FOLD' && (
                <button
                  type="button"
                  onClick={() => setShow2DOverlay((v) => !v)}
                  style={{
                    border: '1px solid #cbd5e1',
                    background: show2DOverlay ? '#eff6ff' : '#f8fafc',
                    color: show2DOverlay ? '#1d4ed8' : '#334155',
                    borderRadius: 6,
                    padding: '4px 6px',
                    fontSize: 11,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                  }}
                >
                  <Layers size={12} />
                  {show2DOverlay ? '收起2D' : '2D复核'}
                </button>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
              {voiceEnabled && (
                <div
                  role="group"
                  aria-label="切换老师音色"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    background: '#f1f5f9',
                    border: '1px solid #cbd5e1',
                    borderRadius: 999,
                    padding: '1px 2px',
                    gap: 1,
                  }}
                >
                  {TTS_VOICE_OPTIONS.map((opt) => {
                    const selected = ttsVoice === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        title={`切换为${opt.desc}（${opt.label}）`}
                        onClick={() => handleSelectTtsVoice(opt.id)}
                        style={{
                          border: 'none',
                          borderRadius: 999,
                          padding: '2.5px 5px',
                          fontSize: 10.5,
                          fontWeight: 800,
                          lineHeight: 1.15,
                          background: selected ? '#2563eb' : 'transparent',
                          color: selected ? '#ffffff' : '#475569',
                          whiteSpace: 'nowrap',
                          cursor: 'pointer',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {tutorMode === 'explore' && (
                <button
                  type="button"
                  onClick={() =>
                    openProblem(activeItem, initialFoldIdxRef.current, returnView, 'explore')
                  }
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: '#64748b',
                    fontSize: 11,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 2,
                    flexShrink: 0,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                  }}
                >
                  <RotateCcw size={12} /> 重置
                </button>
              )}
            </div>
          </div>

          {/* 3D / 2D Interactive Manipulative Stage */}
          <div style={{ position: 'relative', width: '100%', minHeight: 260, background: '#f8fafc' }}>
            {tutorMode === 'explain' && (
              <SolutionStageOverlay
                isPlaying={solutionPlayer.isPlaying}
                phase={solutionPlayer.phase}
                keyMoment={solutionPlayer.currentStep?.keyMoment}
                holdDurationMs={solutionPlayer.activeHoldDurationMs}
                canvasHeightPx={
                  activeItem.engineType === 'LINEAR_MOTION'
                    ? show2DOverlay ||
                      Boolean(
                        solutionPlayer.stageSpotlight?.walked ||
                          solutionPlayer.stageSpotlight?.gap ||
                          solutionPlayer.stageSpotlight?.event
                      )
                      ? 182
                      : 208
                    : activeItem.engineType === 'SOLID_SLICE'
                      ? show2DOverlay || Boolean(solutionPlayer.stageSpotlight?.section)
                        ? 208
                        : 224
                      : activeItem.engineType === 'BAR_FRACTION_3D'
                        ? 242
                        : activeItem.engineType === 'CUBE_ROLL_STAMP'
                          ? 232
                          : activeItem.engineType === 'LIVE_GEN_3D'
                            ? 296
                            : 236
                }
                countdownKey={`${solutionScript.key}-${solutionPlayer.stepIndex}-${solutionPlayer.pulseSeq}-${solutionPlayer.activeHoldDurationMs}`}
              />
            )}
            <StageErrorBoundary
              key={`${activeItem.id}-${stageReloadSeq}`}
              engineType={activeItem.engineType}
              stemText={activeItem.stemText}
              onRetry={() => setStageReloadSeq((s) => s + 1)}
            >
            <Suspense
              fallback={
                <div
                  style={{
                    height: 260,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#64748b',
                    fontSize: 13,
                    fontWeight: 700,
                  }}
                >
                  正在初始化 3D 教具场景…
                </div>
              }
            >
              {activeItem.engineType === 'GRID_FOLD_2D3D' && gridParams && gridSolution && (
                <GridFoldStage
                  params={gridParams}
                  solution={gridSolution}
                  foldProgress={progress}
                  onFoldProgressChange={(next) => {
                    if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                    handleFoldProgressChange(next);
                  }}
                  cameraPreset={cameraPreset}
                  show2DOverlay={show2DOverlay}
                  interactiveEdit={tutorMode === 'explore'}
                  revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                  allowOrbitTouch={allowOrbitTouch}
                  spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                  explainMode={tutorMode === 'explain'}
                  onToggleCell={handleToggleGridCell}
                  onChangeFoldIndex={(nextIdx) => {
                    setGridParams({ ...gridParams, foldIndex: nextIdx });
                    resetAnswerSpoilers();
                  }}
                />
              )}

              {activeItem.engineType === 'LINEAR_MOTION' && motionParams && motionSolution && (
                <LinearMotionStage
                  params={motionParams}
                  solution={motionSolution}
                  progress={progress}
                  onProgressChange={(next) => {
                    if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                    setProgress(next);
                  }}
                  cameraPreset={cameraPreset}
                  show2DOverlay={show2DOverlay}
                  revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                  allowOrbitTouch={allowOrbitTouch}
                  spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                  explainMode={tutorMode === 'explain'}
                />
              )}

              {activeItem.engineType === 'CUBE_NET_FOLD' && cubeParams && cubeSolution && (
                <CubeNetStage
                  params={cubeParams}
                  solution={cubeSolution}
                  foldProgress={progress}
                  onFoldProgressChange={(next) => {
                    if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                    handleFoldProgressChange(next);
                  }}
                  selectedFaceId={selectedCubeFace}
                  onSelectFace={(fid) => {
                    if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                    setSelectedCubeFace(fid);
                  }}
                  cameraPreset={cameraPreset}
                  revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                  allowOrbitTouch={allowOrbitTouch}
                  spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                  explainMode={tutorMode === 'explain'}
                />
              )}

              {activeItem.engineType === 'SOLID_SLICE' && sliceParams && sliceSolution && (
                <SolidSliceStage
                  params={sliceParams}
                  solution={sliceSolution}
                  splitProgress={progress}
                  onSplitProgressChange={(next) => {
                    if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                    setProgress(next);
                  }}
                  onChangeSliceParams={(patch) => {
                    if (tutorMode === 'explain') {
                      solutionPlayer.pauseOnManualScrub();
                    } else if (actIndex < 3) {
                      setActIndex(3);
                    }
                    setSliceParams({ ...sliceParams, ...patch });
                  }}
                  cameraPreset={cameraPreset}
                  show2DOverlay={show2DOverlay}
                  allowOrbitTouch={allowOrbitTouch}
                  spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                  explainMode={tutorMode === 'explain'}
                />
              )}

              {activeItem.engineType === 'CUBE_ROLL_STAMP' &&
                cubeRollParams &&
                cubeRollSolution && (
                  <CubeRollStage
                    params={cubeRollParams}
                    solution={cubeRollSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onChangeParams={(nextRollParams) => {
                      if (tutorMode === 'explain') {
                        solutionPlayer.pauseOnManualScrub();
                      } else if (actIndex < 3) {
                        setActIndex(3);
                      }
                      setCubeRollParams(nextRollParams);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                  />
                )}

              {activeItem.engineType === 'COUNTERS_BLOCKS_3D' &&
                countersParams &&
                countersSolution && (
                  <CountersBlocksStage
                    params={countersParams}
                    solution={countersSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onChangeParams={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setCountersParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                  />
                )}

              {activeItem.engineType === 'BAR_FRACTION_3D' &&
                barFractionParams &&
                barFractionSolution && (
                  <BarFractionStage
                    params={barFractionParams}
                    solution={barFractionSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onChangeParams={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setBarFractionParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                  />
                )}

              {activeItem.engineType === 'BALANCE_LOGIC_3D' &&
                balanceLogicParams &&
                balanceLogicSolution && (
                  <BalanceLogicStage
                    params={balanceLogicParams}
                    solution={balanceLogicSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onParamsChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setBalanceLogicParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                    activeStep={tutorMode === 'explain' ? solutionPlayer.currentStep : null}
                  />
                )}

              {activeItem.engineType === 'MOTION_EXTENDED_3D' &&
                motionExtendedParams &&
                motionExtendedSolution && (
                  <MotionExtendedStage
                    params={motionExtendedParams}
                    solution={motionExtendedSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onParamsChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setMotionExtendedParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                    activeStep={tutorMode === 'explain' ? solutionPlayer.currentStep : null}
                  />
                )}

              {activeItem.engineType === 'PLANE_MORPHER_3D' &&
                planeMorpherParams &&
                planeMorpherSolution && (
                  <PlaneMorpherStage
                    params={planeMorpherParams}
                    solution={planeMorpherSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onParamsChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setPlaneMorpherParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                    activeStep={tutorMode === 'explain' ? solutionPlayer.currentStep : null}
                  />
                )}

              {activeItem.engineType === 'VOXEL_CONTAINER_3D' &&
                voxelContainerParams &&
                voxelContainerSolution && (
                  <VoxelContainerStage
                    params={voxelContainerParams}
                    solution={voxelContainerSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onParamsChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setVoxelContainerParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                    activeStep={tutorMode === 'explain' ? solutionPlayer.currentStep : null}
                  />
                )}

              {activeItem.engineType === 'DATA_COORDS_3D' &&
                dataCoordsParams &&
                dataCoordsSolution && (
                  <DataCoordsStage
                    params={dataCoordsParams}
                    solution={dataCoordsSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onChangeParams={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setDataCoordsParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                  />
                )}

              {activeItem.engineType === 'UNIVERSAL_MATH_3D' &&
                universalMathParams &&
                universalMathSolution && (
                  <UniversalMathStage
                    params={universalMathParams}
                    solution={universalMathSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onChangeParams={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setUniversalMathParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                  />
                )}

              {activeItem.engineType === 'CLOCK_TIME_MONEY_3D' &&
                clockTimeMoneyParams &&
                clockTimeMoneySolution && (
                  <ClockMoneyStage
                    params={clockTimeMoneyParams}
                    solution={clockTimeMoneySolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onChangeParams={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setClockTimeMoneyParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                    activeStep={tutorMode === 'explain' ? solutionPlayer.currentStep : null}
                  />
                )}

              {activeItem.engineType === 'PROTRACTOR_SHADOW_3D' &&
                protractorShadowParams &&
                protractorShadowSolution && (
                  <ProtractorShadowStage
                    params={protractorShadowParams}
                    solution={protractorShadowSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onChangeParams={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProtractorShadowParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                    activeStep={tutorMode === 'explain' ? solutionPlayer.currentStep : null}
                  />
                )}

              {activeItem.engineType === 'PIE_PIGEONHOLE_3D' &&
                piePigeonholeParams &&
                piePigeonholeSolution && (
                  <PiePigeonholeStage
                    params={piePigeonholeParams}
                    solution={piePigeonholeSolution}
                    progress={progress}
                    onProgressChange={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    }}
                    onChangeParams={(next) => {
                      if (tutorMode === 'explain') solutionPlayer.pauseOnManualScrub();
                      setPiePigeonholeParams(next);
                      resetAnswerSpoilers();
                    }}
                    cameraPreset={cameraPreset}
                    show2DOverlay={show2DOverlay}
                    revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                    allowOrbitTouch={allowOrbitTouch}
                    spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                    explainMode={tutorMode === 'explain'}
                    activeStep={tutorMode === 'explain' ? solutionPlayer.currentStep : null}
                  />
                )}

              {activeItem.engineType === 'LIVE_GEN_3D' && liveGen3DParams && (
                <LiveGen3DStage
                  params={liveGen3DParams}
                  progress={progress}
                  onProgressChange={(next) => {
                    if (tutorMode === 'explain') {
                      solutionPlayer.pauseOnManualScrub();
                      setProgress(next);
                    } else {
                      syncActFromScrubProgress(next);
                    }
                  }}
                  cameraPreset={cameraPreset}
                  onToggleCameraPreset={() =>
                    setCameraPreset((prev) => (prev === 'top_ortho' ? 'iso_45' : 'top_ortho'))
                  }
                  show2DOverlay={show2DOverlay}
                  revealVerdict={tutorMode === 'explain' ? true : revealVerdict}
                  allowOrbitTouch={allowOrbitTouch}
                  spotlight={tutorMode === 'explain' ? solutionPlayer.stageSpotlight : null}
                  explainMode={tutorMode === 'explain'}
                  isPlaying={solutionPlayer.isPlaying}
                  onPlay={solutionPlayer.play}
                  onPause={solutionPlayer.pause}
                  onPrevStep={solutionPlayer.prevStep}
                  onNextStep={solutionPlayer.nextStep}
                  onRegenerate={() => void handleRegenerateLive3DFromPlayer()}
                />
              )}
            </Suspense>
            </StageErrorBoundary>
          </div>

          {tutorMode === 'explain' ? (
            <>
              <SolutionBottomPanel
                script={solutionScript}
                stepIndex={solutionPlayer.stepIndex}
                isPlaying={solutionPlayer.isPlaying}
                isFinished={solutionPlayer.isFinished}
                speed={solutionPlayer.speed}
                onSetSpeed={solutionPlayer.setSpeed}
                onPlay={solutionPlayer.play}
                onPause={solutionPlayer.pause}
                onReplay={solutionPlayer.replay}
                onPrev={solutionPlayer.prevStep}
                onNext={solutionPlayer.nextStep}
                onJumpToStep={(idx) => solutionPlayer.jumpToStep(idx)}
                onSwitchToExplore={() => {
                  solutionPlayer.pause();
                  syncExploreActOnModeSwitch();
                  setTutorMode('explore');
                }}
                onOpenFollowUpQuiz={() => {
                  setShowQuizModal(true);
                }}
              />
              {activeItem.commonMisconception && (
                <div style={{ padding: '8px 12px 14px' }}>
                  <div
                    style={{
                      background: '#fffbeb',
                      border: '1px solid #fde68a',
                      borderRadius: 10,
                      padding: '8px 11px',
                      fontSize: 12,
                      color: '#92400e',
                      lineHeight: 1.5,
                    }}
                  >
                    <strong>⚠️ 常见误解排雷：</strong>
                    {activeItem.commonMisconception.replace(/^常见误解：\s*/, '')}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Live Parameter What-If Controls */}
              <div
                style={{
                  padding: '7px 10px',
                  background: '#f8fafc',
                  borderTop: '1px solid #e2e8f0',
                  borderBottom: '1px solid #e2e8f0',
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 6,
                  alignItems: 'center',
                  fontSize: 11,
                }}
              >
            {activeItem.engineType === 'GRID_FOLD_2D3D' && gridParams && gridSolution && (
              <>
                <span style={{ fontWeight: 700, color: '#334155' }}>换折线：</span>
                {Array.from({ length: gridParams.cols - 1 }, (_, i) => i + 1).map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setGridParams({ ...gridParams, foldIndex: idx });
                      resetAnswerSpoilers();
                    }}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: 6,
                      padding: '3px 7px',
                      fontSize: 11,
                      fontWeight: 700,
                      background: gridParams.foldIndex === idx ? '#2563eb' : '#fff',
                      color: gridParams.foldIndex === idx ? '#fff' : '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    {idx}｜{idx + 1}列
                  </button>
                ))}
                {!gridSolution.hasShadedCells ? (
                  <span style={{ marginLeft: 'auto', color: '#64748b', fontWeight: 700 }}>
                    ⚪ 待涂色
                  </span>
                ) : revealVerdict ? (
                  <span
                    style={{
                      marginLeft: 'auto',
                      fontWeight: 800,
                      color: gridSolution.isFullOverlap ? '#15803d' : '#dc2626',
                    }}
                  >
                    {gridSolution.isFullOverlap
                      ? '✓ 完全重合'
                      : `✗ ${gridSolution.mismatchCells.length}处未对上`}
                  </span>
                ) : (
                  <span style={{ marginLeft: 'auto', color: '#64748b', fontWeight: 600 }}>
                    💡 猜后或折合揭晓
                  </span>
                )}
              </>
            )}

            {activeItem.engineType === 'LINEAR_MOTION' && motionParams && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const nextMode: LinearMotionParams['mode'] =
                      motionParams.mode === 'meet' ? 'pursuit' : 'meet';
                    const nextParams: LinearMotionParams = { ...motionParams, mode: nextMode };
                    const nextSol = solveLinearMotion(nextParams);
                    setMotionParams(nextParams);
                    resetAnswerSpoilers();
                    if (actIndex === 1 && nextSol.maxTimeMin > 0) {
                      setProgress(Math.min(1, 1 / nextSol.maxTimeMin));
                    } else if (actIndex === 2 && nextSol.canMeetOrCatch && nextSol.maxTimeMin > 0) {
                      setProgress(nextSol.eventTimeMin / nextSol.maxTimeMin);
                    } else {
                      setProgress(0);
                    }
                  }}
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 700,
                    background: motionParams.mode === 'pursuit' ? '#7c3aed' : '#2563eb',
                    color: '#fff',
                    cursor: 'pointer',
                  }}
                >
                  {motionParams.mode === 'meet' ? '相向（点改同向追及）' : '同向追及（点改相向）'}
                </button>

                {(
                  (activeItem.id === 'bsdb_5b_p71_meet_840'
                    ? [
                        { label: '70/50', a: 70, b: 50, dist: 840 },
                        { label: '80/60变式', a: 80, b: 60, dist: 840 },
                        { label: '50/70慢追快', a: 50, b: 70, dist: 840 },
                      ]
                    : activeItem.id === 'bsdb_4a_p92_jiuzhang_meet'
                      ? [
                          { label: '课本90寸(5/10)', a: 5, b: 10, dist: 90 },
                          { label: '古籍102寸(7/10)', a: 7, b: 10, dist: 102 },
                        ]
                      : [
                          { label: '60/40', a: 60, b: 40 },
                          { label: '40/60慢追快', a: 40, b: 60 },
                        ]) as Array<{ label: string; a: number; b: number; dist?: number }>
                ).map((sp) => {
                  const activeSp =
                    motionParams.speedAMPerMin === sp.a &&
                    motionParams.speedBMPerMin === sp.b &&
                    (sp.dist === undefined || motionParams.totalDistanceM === sp.dist);
                  return (
                    <button
                      key={sp.label}
                      type="button"
                      onClick={() => {
                        const nextParams: LinearMotionParams = {
                          ...motionParams,
                          totalDistanceM: sp.dist ?? motionParams.totalDistanceM,
                          speedAMPerMin: sp.a,
                          speedBMPerMin: sp.b,
                        };
                        const nextSol = solveLinearMotion(nextParams);
                        setMotionParams(nextParams);
                        resetAnswerSpoilers();
                        if (actIndex === 1 && nextSol.maxTimeMin > 0) {
                          setProgress(Math.min(1, 1 / nextSol.maxTimeMin));
                        } else if (
                          actIndex === 2 &&
                          nextSol.canMeetOrCatch &&
                          nextSol.maxTimeMin > 0
                        ) {
                          setProgress(nextSol.eventTimeMin / nextSol.maxTimeMin);
                        }
                      }}
                      style={{
                        border: '1px solid #cbd5e1',
                        borderRadius: 6,
                        padding: '4px 7px',
                        fontSize: 11,
                        fontWeight: 700,
                        background: activeSp ? '#1e293b' : '#fff',
                        color: activeSp ? '#fff' : '#1e293b',
                        cursor: 'pointer',
                      }}
                    >
                      速度 {sp.label}
                    </button>
                  );
                })}
              </>
            )}

            {activeItem.engineType === 'CUBE_NET_FOLD' && cubeParams && cubeSolution && (
              <>
                {CUBE_NET_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => {
                      setCubeParams(p.params);
                      resetAnswerSpoilers();
                      setSelectedCubeFace(actIndex >= 2 ? 1 : null);
                      if (actIndex === 0) setProgress(0);
                    }}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: 6,
                      padding: '4px 7px',
                      fontSize: 11,
                      fontWeight: 700,
                      background: cubeParams.presetName === p.params.presetName ? '#2563eb' : '#fff',
                      color: cubeParams.presetName === p.params.presetName ? '#fff' : '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    {p.name}
                  </button>
                ))}
                {(progress >= 0.85 || actIndex >= 2 || showFullAnswer) && (
                  <span
                    style={{
                      width: '100%',
                      fontWeight: 700,
                      color: cubeSolution.isValidCube ? '#15803d' : '#dc2626',
                    }}
                  >
                    核对结果：{cubeSolution.summaryText}
                  </span>
                )}
              </>
            )}

            {activeItem.engineType === 'SOLID_SLICE' && sliceParams && (
              <>
                {[
                  { label: '① 横切(0°)', deg: 0, preset: 'horizontal' as const, actIdx: 0 },
                  { label: '② 竖切(90°)', deg: 90, preset: 'vertical_axis' as const, actIdx: 1 },
                  { label: '③ 斜切(35°)', deg: 35, preset: 'oblique' as const, actIdx: 2 },
                ].map((b) => (
                  <button
                    key={b.label}
                    type="button"
                    onClick={() => {
                      setSliceParams({
                        ...sliceParams,
                        slicePreset: b.preset,
                        tiltAngleDeg: b.deg,
                      });
                      setActIndex(Math.abs(sliceParams.offsetNormalized) > 0.01 ? 3 : b.actIdx);
                      setProgress(0.85);
                    }}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: 6,
                      padding: '4px 7px',
                      fontSize: 11,
                      fontWeight: 700,
                      background: Math.abs(sliceParams.tiltAngleDeg - b.deg) < 2 ? '#2563eb' : '#fff',
                      color: Math.abs(sliceParams.tiltAngleDeg - b.deg) < 2 ? '#fff' : '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    {b.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setSliceParams({
                      ...sliceParams,
                      solid: sliceParams.solid === 'cylinder' ? 'cube' : 'cylinder',
                    });
                    resetAnswerSpoilers();
                  }}
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: 6,
                    padding: '4px 7px',
                    fontSize: 11,
                    fontWeight: 700,
                    background: '#fff',
                    cursor: 'pointer',
                  }}
                >
                  {sliceParams.solid === 'cylinder' ? '圆柱（切正方体）' : '正方体（切圆柱）'}
                </button>
              </>
            )}

            {activeItem.engineType === 'CUBE_ROLL_STAMP' &&
              cubeRollParams &&
              cubeRollSolution && (
                <>
                  <span style={{ fontWeight: 700, color: '#334155' }}>
                    周期4守恒 · 共 {cubeRollSolution.totalSteps} 步
                  </span>
                  {activeItem.cubeRoll && (
                    <button
                      type="button"
                      onClick={() => {
                        setCubeRollParams({
                          ...activeItem.cubeRoll!,
                          initialFaces: { ...activeItem.cubeRoll!.initialFaces },
                          steps: [...activeItem.cubeRoll!.steps],
                        });
                        setProgress(0);
                        setActIndex(0);
                        resetAnswerSpoilers();
                      }}
                      style={{
                        border: '1px solid #cbd5e1',
                        borderRadius: 6,
                        padding: '3px 8px',
                        fontSize: 11,
                        fontWeight: 700,
                        background: '#ffffff',
                        color: '#1e3a8a',
                        cursor: 'pointer',
                      }}
                    >
                      回到原题起点
                    </button>
                  )}
                  {(revealVerdict || progress >= 0.88) &&
                    cubeRollSolution.targetStampCellTitles.length > 0 && (
                      <span
                        style={{
                          marginLeft: 'auto',
                          fontWeight: 800,
                          color: '#0369a1',
                        }}
                      >
                        ✓ {cubeRollParams.targetFaceLabel}印：
                        {cubeRollSolution.targetStampCellTitles.join('、')}
                      </span>
                    )}
                </>
              )}
          </div>

          {/* Interactive Guess & Progressive Homework Return Section */}
          <div style={{ padding: '10px 12px 26px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {currentAct.quickQuestion && (
              <div
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  padding: '10px 12px',
                  background: '#ffffff',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 800, color: '#0f172a', marginBottom: 7 }}>
                  🤔 {currentAct.quickQuestion.prompt}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {currentAct.quickQuestion.options.map((opt, idx) => {
                    const picked = guessChoice === idx;
                    const isRight = idx === currentAct.quickQuestion!.correctIndex;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setGuessChoice(idx)}
                        style={{
                          flex: 1,
                          minWidth: 110,
                          border: picked
                            ? `2px solid ${isRight ? '#16a34a' : '#ea580c'}`
                            : '1px solid #cbd5e1',
                          background: picked ? (isRight ? '#dcfce7' : '#ffedd5') : '#f8fafc',
                          color: picked ? (isRight ? '#14532d' : '#9a3412') : '#0f172a',
                          borderRadius: 8,
                          padding: '7px 10px',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
                {guessChoice !== null && (
                  <div
                    style={{
                      marginTop: 7,
                      fontSize: 12,
                      fontWeight: 600,
                      color:
                        guessChoice === currentAct.quickQuestion.correctIndex
                          ? '#15803d'
                          : '#c2410c',
                    }}
                  >
                    {guessChoice === currentAct.quickQuestion.correctIndex
                      ? currentAct.quickQuestion.feedbackCorrect
                      : currentAct.quickQuestion.feedbackRetry}
                  </div>
                )}
              </div>
            )}

            {/* Progressive Clue + Misconception -> Full Solution -> Follow-up Quiz */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: activeItem.commonMisconception
                  ? '1fr 1fr'
                  : '1fr 1fr 1fr',
                gap: 6,
              }}
            >
              <button
                type="button"
                onClick={() => setShowClue((v) => !v)}
                style={{
                  border: '1px solid #fde68a',
                  background: '#fffbeb',
                  color: '#92400e',
                  borderRadius: 10,
                  padding: '9px 6px',
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                <Lightbulb size={14} />
                {showClue ? '收起提示' : '一点提示'}
              </button>

              {activeItem.commonMisconception && (
                <button
                  type="button"
                  onClick={() => setShowMisconception((v) => !v)}
                  style={{
                    border: '1px solid #fed7aa',
                    background: showMisconception ? '#ffedd5' : '#fff7ed',
                    color: '#9a3412',
                    borderRadius: 10,
                    padding: '9px 6px',
                    fontSize: 12,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 4,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                  }}
                >
                  <AlertTriangle size={14} />
                  {showMisconception ? '收起误解排雷' : '常见误解排雷'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowFullAnswer((v) => !v)}
                style={{
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#1e293b',
                  borderRadius: 10,
                  padding: '9px 6px',
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                <HelpCircle size={14} />
                {showFullAnswer ? '隐藏解法' : '完整解法'}
              </button>

              <button
                type="button"
                onClick={() => setShowQuizModal((v) => !v)}
                style={{
                  border: 'none',
                  background: showQuizModal ? '#15803d' : '#16a34a',
                  color: '#ffffff',
                  borderRadius: 10,
                  padding: '9px 6px',
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                <CheckCircle2 size={14} />
                {showQuizModal ? '收起小题' : '同原理小题'}
              </button>
            </div>

            {showClue && (
              <div
                style={{
                  background: '#fffbeb',
                  border: '1px solid #fde68a',
                  borderRadius: 10,
                  padding: '9px 12px',
                  fontSize: 12,
                  color: '#78350f',
                  lineHeight: 1.5,
                }}
              >
                <strong>💡 解题线索：</strong>
                {liveNarration.clueText}
              </div>
            )}

            {showMisconception && activeItem.commonMisconception && (
              <div
                style={{
                  background: '#fff7ed',
                  border: '1px solid #fdba74',
                  borderRadius: 10,
                  padding: '9px 12px',
                  fontSize: 12,
                  color: '#9a3412',
                  lineHeight: 1.5,
                }}
              >
                <strong>⚠️ 常见误解排雷：</strong>
                {activeItem.commonMisconception.replace(/^常见误解：\s*/, '')}
              </div>
            )}

            {showFullAnswer && (
              <div
                style={{
                  background: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  borderRadius: 10,
                  padding: '9px 12px',
                  fontSize: 12,
                  color: '#1e293b',
                  lineHeight: 1.55,
                }}
              >
                <strong>✅ 完整解答与依据：</strong>
                {liveNarration.fullAnswerText}
              </div>
            )}
          </div>
            </>
          )}
            </>
          )}

          {/* Shared Follow-up Quiz Card (accessible from both Explain Mode & Explore Mode!) */}
          {showQuizModal && (
            <div style={{ padding: '0 12px 26px' }}>
              <div
                ref={quizSectionRef}
                style={{
                  background: '#f8fafc',
                  border: '1.5px solid #94a3b8',
                  borderRadius: 12,
                  padding: 12,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 800, color: '#0f172a', marginBottom: 8 }}>
                  {activeItem.followUpQuiz.prompt}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {activeItem.followUpQuiz.options.map((opt, idx) => {
                    const picked = quizChoice === idx;
                    const pickedCorrect = picked && idx === activeItem.followUpQuiz.correctIndex;
                    const pickedWrong = picked && idx !== activeItem.followUpQuiz.correctIndex;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setQuizChoice(idx);
                          setForceShowQuizExplanation(false);
                        }}
                        style={{
                          flex: 1,
                          minWidth: 92,
                          border: pickedCorrect
                            ? '2px solid #16a34a'
                            : pickedWrong
                              ? '2px solid #ea580c'
                              : '1px solid #cbd5e1',
                          background: pickedCorrect
                            ? '#dcfce7'
                            : pickedWrong
                              ? '#ffedd5'
                              : '#ffffff',
                          color: pickedCorrect
                            ? '#14532d'
                            : pickedWrong
                              ? '#9a3412'
                              : '#0f172a',
                          borderRadius: 8,
                          padding: '7px 8px',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {pickedCorrect ? `✓ ${opt}` : pickedWrong ? `✗ ${opt}` : opt}
                      </button>
                    );
                  })}
                </div>

                {quizChoice !== null && (
                  <div
                    style={{
                      marginTop: 8,
                      fontSize: 12,
                      color: isQuizRight ? '#15803d' : '#c2410c',
                      lineHeight: 1.5,
                    }}
                  >
                    {isQuizRight ? (
                      <>
                        <strong>🎉 答对啦！可以回到纸面作业独立做原题了：</strong>{' '}
                        {activeItem.followUpQuiz.explanation}
                      </>
                    ) : (
                      <>
                        <div>
                          <strong>🤔 还没选对哦：</strong>
                          {activeItem.followUpQuiz.retryHint}（再点其他选项重选试试！）
                        </div>
                        {!forceShowQuizExplanation ? (
                          <button
                            type="button"
                            onClick={() => setForceShowQuizExplanation(true)}
                            style={{
                              marginTop: 5,
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              color: '#2563eb',
                              fontSize: 11,
                              fontWeight: 700,
                              textDecoration: 'underline',
                              cursor: 'pointer',
                            }}
                          >
                            查看本题解析
                          </button>
                        ) : (
                          <div style={{ marginTop: 5, color: '#334155' }}>
                            <strong>解析：</strong>
                            {activeItem.followUpQuiz.explanation}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
