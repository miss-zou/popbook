import type { BarFractionParams, CountersBlocksParams } from './numberAlgebraSolvers';
import type { BalanceLogicParams, MotionExtendedParams } from './logicMotionExtSolvers';
import type { PlaneMorpherParams, VoxelContainerParams } from './geometrySolidExtSolvers';
import type { DataCoordsParams, UniversalMathParams } from './dataUniversalSolvers';
import type {
  ClockTimeMoneyParams,
  PiePigeonholeParams,
  ProtractorShadowParams,
} from './curriculumCompleteSolvers';

export type {
  CountersBlocksParams,
  BarFractionParams,
  BalanceLogicParams,
  MotionExtendedParams,
  PlaneMorpherParams,
  VoxelContainerParams,
  DataCoordsParams,
  UniversalMathParams,
  ClockTimeMoneyParams,
  ProtractorShadowParams,
  PiePigeonholeParams,
};

export type EngineType =
  | 'GRID_FOLD_2D3D'
  | 'LINEAR_MOTION'
  | 'CUBE_NET_FOLD'
  | 'SOLID_SLICE'
  | 'CUBE_ROLL_STAMP'
  | 'COUNTERS_BLOCKS_3D'
  | 'BAR_FRACTION_3D'
  | 'BALANCE_LOGIC_3D'
  | 'MOTION_EXTENDED_3D'
  | 'PLANE_MORPHER_3D'
  | 'VOXEL_CONTAINER_3D'
  | 'DATA_COORDS_3D'
  | 'UNIVERSAL_MATH_3D'
  | 'CLOCK_TIME_MONEY_3D'
  | 'PROTRACTOR_SHADOW_3D'
  | 'PIE_PIGEONHOLE_3D'
  | 'LIVE_GEN_3D';

export type CameraPreset = 'top_ortho' | 'iso_45' | 'side_low';

export interface LiveGen3DStep {
  title: string;
  formula?: string;
  narration: string;
  cameraPreset?: CameraPreset;
}

export interface LiveGen3DParams {
  title: string;
  stemText: string;
  summaryText: string;
  fullAnswerText: string;
  equationLines: string[];
  steps: LiveGen3DStep[];
  sceneCode: string; // JS function body receiving (THREE, root, kit)
  generatedModel?: string;
  commonMisconception?: string;
}

export interface GridCell {
  row: number;
  col: number;
}

export interface GridFoldParams {
  rows: number;
  cols: number;
  foldOrientation: 'vertical' | 'horizontal';
  /** Fold line index: between col (foldIndex - 1) and col (foldIndex) for vertical, 1 <= foldIndex <= cols - 1 */
  foldIndex: number;
  /** 'high_to_low' = fold right-to-left (or bottom-to-top); 'low_to_high' = fold left-to-right (or top-to-bottom) */
  foldDirection: 'high_to_low' | 'low_to_high';
  shadedCells: GridCell[];
  targetTrackCell?: GridCell;
  /** 'square_shade' (default) or 'punched_hole' (blue paper with circular cutout holes for BSDB 3B P22) */
  shapeStyle?: 'square_shade' | 'punched_hole';
}

export interface MappedCellPair {
  source: GridCell;
  landing: GridCell;
  sourceShaded: boolean;
  targetInBounds: boolean;
  targetShaded: boolean;
  status: 'overlap_ok' | 'mismatch_source_only' | 'out_of_bounds_shaded' | 'empty';
}

export interface GridFoldSolution {
  pairs: MappedCellPair[];
  unpairedStaticShaded: GridCell[];
  overlapCells: GridCell[];
  mismatchCells: GridCell[];
  hasShadedCells: boolean;
  isFullOverlap: boolean;
  summaryText: string;
}

export interface MotionLandmark {
  name: string;
  positionM: number;
  icon?: 'post' | 'shop' | 'flag' | 'school';
}

export interface LinearMotionParams {
  mode: 'meet' | 'pursuit';
  totalDistanceM: number;
  actorAName: string;
  actorBName: string;
  speedAMPerMin: number;
  speedBMPerMin: number;
  unitLabel: string;
  timeUnitLabel: string;
  landmarks?: MotionLandmark[];
}

export interface LinearMotionSolution {
  canMeetOrCatch: boolean;
  eventTimeMin: number;
  eventPositionM: number;
  relativeSpeedMPerMin: number;
  equationLines: string[];
  nearestLandmarkHint?: string;
  maxTimeMin: number;
}

export interface LinearMotionSnapshot {
  tMin: number;
  posAM: number;
  posBM: number;
  distWalkedAM: number;
  distWalkedBM: number;
  gapM: number;
  hasReachedEvent: boolean;
}

export interface CubeNetFace {
  id: number;
  row: number;
  col: number;
  label: string;
  color?: string;
}

export interface CubeHingeNode {
  face: CubeNetFace;
  parentId: number | null;
  attachDir: 'root' | 'right' | 'left' | 'down' | 'up';
  children: CubeHingeNode[];
}

export interface CubeNetParams {
  presetName: string;
  faces: CubeNetFace[];
  rootFaceId: number;
  questionFaceIds: number[];
}

export interface CubeNetSolution {
  hingeTree: CubeHingeNode;
  isValidCube: boolean;
  overlappingFacePairs: Array<[number, number]>;
  oppositeMap: Record<number, number>;
  faceNormalsAtFolded: Record<number, [number, number, number]>;
  summaryText: string;
}

export type SolidKind = 'cylinder' | 'cube';
export type SlicePreset = 'horizontal' | 'vertical_axis' | 'oblique';

export interface SolidSliceParams {
  solid: SolidKind;
  slicePreset: SlicePreset;
  /** 0 deg = horizontal, 90 deg = vertical, 35 deg = oblique */
  tiltAngleDeg: number;
  /** Normalized slice offset from center [-0.6, 0.6] */
  offsetNormalized: number;
  showWaterCupHint?: boolean;
}

export interface SolidSliceSolution {
  sectionShapeName: string;
  sectionShapeEn:
    | 'circle'
    | 'rectangle'
    | 'ellipse'
    | 'truncated_ellipse'
    | 'arch_ellipse'
    | 'square'
    | 'empty';
  cutsTopCap: boolean;
  cutsBottomCap: boolean;
  /**
   * Exact closed 2D cross-section boundary in plane coordinates [u_slope, z_depth]
   * in physical world units (Cylinder R=0.8, H=1.8; Cube S=1.54).
   * Shared 100% identically by 3D cap mesh and 2D projection card!
   */
  outline2D: Array<[number, number]>;
  widthWorld: number;
  heightWorld: number;
  aspectRatioWidthToHeight: number;
  explanation: string;
}

export type RollDirection = 'right' | 'left' | 'down' | 'up';

export type CubeFaceSlot = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';

export interface CubeFaces {
  top: string;
  bottom: string;
  front: string;
  back: string;
  left: string;
  right: string;
}

export type CubeFaceMap = CubeFaces;

export type BottomPivotEdge = 'right_bottom' | 'left_bottom' | 'front_bottom' | 'back_bottom';

export type CubeRollSolidKind = 'cube' | 'cuboid';

export type StampShapeName = '正方形' | '长方形';

export interface CubeRollParams {
  rows: number;
  cols: number;
  startRow: number;
  startCol: number;
  initialFaces: CubeFaces;
  steps: RollDirection[];
  /** 'cube' (default) or 'cuboid' (rectangular box rolling stamp shapes, e.g. BSDB cuboid box problem) */
  solidKind?: CubeRollSolidKind;
  /** Initial [widthX, heightY, depthZ] when resting at step 0; default [1, 0.55, 1] for cuboid, [1, 1, 1] for cube */
  boxDims?: [number, number, number];
  /** Whether to include the follow-up pedagogical explanation for "换一个方向呢？" */
  altDirectionDemo?: boolean;
  /** Primary tracked face label (e.g. '蓝' in BSDB 4A P83, or '1' on a 1~6 die) */
  targetFaceLabel?: string;
  /** Optional numeric/string alias for target face compatibility */
  targetFace?: number | string;
  /** Target slot queried along the path or at destination ('bottom' = ground stamp, 'top' = upper face) */
  questionSlot?: 'bottom' | 'top';
  /** Optional custom ground cell labels keyed by "row,col" (e.g. "1,0": "起点", "1,1": "1") */
  cellLabels?: Record<string, string>;
  /** Optional custom face hex colors keyed by face label (e.g. { '蓝': '#2563eb' }) */
  faceColors?: Record<string, string>;
}

export interface CubeRollStepState {
  stepIndex: number;
  direction: RollDirection | null;
  pivotEdge: BottomPivotEdge | null;
  rotationAxis: [number, number, number] | null;
  rotationAngleRad: number;
  row: number;
  col: number;
  cellTitle: string;
  faces: CubeFaces;
  stampLabel: string;
  topLabel: string;
  isTargetStamp: boolean;
  quaternion: [number, number, number, number];
  /** Current world-aligned [curX, curY, curZ] dimensions at this resting state */
  curDims?: [number, number, number];
  /** Exact resting world-space center [cx, cy, cz] (cy = curY / 2) */
  worldCenter?: [number, number, number];
  /** Ground footprint shape ('正方形' when |curX - curZ| < 1e-4, else '长方形') */
  stampShape?: StampShapeName;
  /** Ground footprint dimensions [widthX, depthZ] */
  stampDims?: [number, number];
}

export interface GroundStampRecord {
  row: number;
  col: number;
  cellTitle: string;
  stampLabel: string;
  stepIndex: number;
  isTargetStamp: boolean;
  stampShape?: StampShapeName;
  stampDims?: [number, number];
  worldCenter?: [number, number, number];
}

export interface CubeRollSolution {
  totalSteps: number;
  states: CubeRollStepState[];
  stampsByCell: Record<string, GroundStampRecord>;
  targetStampSteps: number[];
  targetStampCellTitles: string[];
  oppositePairs: Array<[string, string]>;
  finalState: CubeRollStepState;
  outOfBoundsStepIndex: number | null;
  summaryText: string;
  solidKind?: CubeRollSolidKind;
  boxDims?: [number, number, number];
  stampShapes?: StampShapeName[];
  thirdStampShape?: StampShapeName;
  altDirectionExplanation?: string;
}

export interface ActQuickQuestion {
  prompt: string;
  options: string[];
  correctIndex: number;
  feedbackCorrect: string;
  feedbackRetry: string;
}

export interface ActDefinition {
  id: string;
  title: string;
  subtitle: string;
  cameraPreset: CameraPreset;
  defaultProgress: number;
  /** Optional semantic time target for LINEAR_MOTION ('start' | 'one_unit' | 'event' | 'sandbox') */
  motionTargetKind?: 'start' | 'one_unit' | 'event' | 'sandbox';
  pauseHint?: string;
  quickQuestion?: ActQuickQuestion;
}

export interface FollowUpQuiz {
  prompt: string;
  options: string[];
  correctIndex: number;
  retryHint: string;
  explanation: string;
}

export interface TextbookMeta {
  publisher: '北师大版';
  editionLabel: string;
  grade: string;
  semester: '上册' | '下册';
  unitTitle: string;
  lessonTitle: string;
  printPage: number;
  pageNumber?: number;
  sourceProblemLabel?: string;
  sliceImageUrl?: string;
}

export interface PopbookProblemItem {
  id: string;
  title: string;
  badge: string;
  stemText: string;
  engineType: EngineType;
  textbookMeta?: TextbookMeta;
  gridFold?: GridFoldParams;
  linearMotion?: LinearMotionParams;
  cubeNet?: CubeNetParams;
  solidSlice?: SolidSliceParams;
  cubeRoll?: CubeRollParams;
  countersBlocks?: CountersBlocksParams;
  barFraction?: BarFractionParams;
  balanceLogic?: BalanceLogicParams;
  motionExtended?: MotionExtendedParams;
  planeMorpher?: PlaneMorpherParams;
  voxelContainer?: VoxelContainerParams;
  dataCoords?: DataCoordsParams;
  universalMath?: UniversalMathParams;
  clockTimeMoney?: ClockTimeMoneyParams;
  protractorShadow?: ProtractorShadowParams;
  piePigeonhole?: PiePigeonholeParams;
  liveGen3D?: LiveGen3DParams;
  /** Unified 4-mode heuristic multimodal spec attached by backend / catalog (optional, normalized via multimodalSpecAdapter) */
  multimodalSpec?: Record<string, unknown>;
  commonMisconception?: string;
  acts: ActDefinition[];
  clueText: string;
  fullAnswerText: string;
  followUpQuiz: FollowUpQuiz;
  scanConfirmPrompt?: {
    question: string;
    confirmLabel: string;
    altLabel: string;
  };
}

/* ==================== Solution walkthrough (🎬 动画讲解) ==================== */

/** focus = amber (look here), ok = green (matched / correct), bad = red (mismatch / conflict) */
export type SpotlightTone = 'focus' | 'ok' | 'bad';

export interface SpotlightCell extends GridCell {
  tone?: SpotlightTone;
}

/** What a solution step wants to flash in the 3D scene. Each engine only reads its own fields. */
export interface SolutionSpotlight {
  /** Default tone for targets without an explicit tone */
  tone?: SpotlightTone;
  // ---- GridFold ----
  crease?: boolean;
  /** Static/world cells (may lie outside the paper, e.g. out-of-bounds landings) */
  cells?: SpotlightCell[];
  /** Cells on the folding flap (rendered inside the hinge group so they flip with the paper) */
  movingCells?: SpotlightCell[];
  /** Distance ruler: cell centre → crease line + "k格" label */
  distanceCells?: SpotlightCell[];
  // ---- LinearMotion ----
  actors?: Array<'A' | 'B'>;
  walked?: boolean;
  gap?: boolean;
  event?: boolean;
  landmarkName?: string;
  /** Equation card line indices to flash */
  equationLines?: number[];
  /** Only show the first N equation lines ("讲到哪行才显示哪行") */
  revealEquationLines?: number;
  // ---- CubeNet ----
  faceIds?: number[];
  // ---- SolidSlice ----
  knife?: boolean;
  section?: boolean;
}

/** Spotlight as handed to an engine stage: phase drives dim-vs-flash, pulseKey restarts the flash burst */
export interface StageSpotlight extends SolutionSpotlight {
  phase: 'moving' | 'holding';
  pulseKey: number | string;
}

export interface SolutionStep {
  id: string;
  /** e.g. 「④ 折起 90°」 */
  label: string;
  /** Subtitle = walkthrough list = speech: one and the same string */
  text: string;
  formula?: string;
  /** Camera preset to switch to when entering the step */
  camera?: CameraPreset;
  /** Snap progress to this value when entering the step (before tweening) */
  from?: number;
  /** Progress target reached by easeInOut tween */
  to: number;
  moveMs: number;
  /** Hold after arriving; default max(2600, chars × 165ms) */
  holdMs: number;
  spotlight?: SolutionSpotlight;
  /** SOLID_SLICE: change knife angle on entering */
  slicePatch?: Partial<SolidSliceParams>;
  /** CUBE_NET_FOLD: selected face on entering (null clears) */
  selectFace?: number | null;
  /** Key conclusion → show 「⏸ 停一停，看清楚」 */
  keyMoment?: boolean;
}

export interface SolutionScript {
  /** Player resets only when this key changes */
  key: string;
  steps: SolutionStep[];
  /** Final complete answer (= last step text) */
  answerText: string;
}

/** Props contract for Engineer's 4 interactive 3D/2D engine stages in src/engines/ */
export interface GridFoldStageProps {
  params: GridFoldParams;
  solution: GridFoldSolution;
  foldProgress: number;
  onFoldProgressChange: (next: number) => void;
  cameraPreset: CameraPreset;
  show2DOverlay: boolean;
  interactiveEdit: boolean;
  /** Gate verdict spoilers until student has guessed or folded past threshold */
  revealVerdict: boolean;
  /** When false (default on mobile), single-finger vertical drag scrolls the page instead of orbiting */
  allowOrbitTouch: boolean;
  onToggleCell?: (cell: GridCell) => void;
  onChangeFoldIndex?: (nextIndex: number) => void;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
}

export interface LinearMotionStageProps {
  params: LinearMotionParams;
  solution: LinearMotionSolution;
  progress: number;
  onProgressChange: (next: number) => void;
  cameraPreset: CameraPreset;
  show2DOverlay: boolean;
  /** Gate final meeting landmark & answer x=... spoiler at t=0 before student guesses */
  revealVerdict: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
}

export interface CubeNetStageProps {
  params: CubeNetParams;
  solution: CubeNetSolution;
  foldProgress: number;
  onFoldProgressChange: (next: number) => void;
  selectedFaceId: number | null;
  onSelectFace: (faceId: number) => void;
  cameraPreset: CameraPreset;
  revealVerdict: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
}

export interface SolidSliceStageProps {
  params: SolidSliceParams;
  solution: SolidSliceSolution;
  splitProgress: number;
  onSplitProgressChange: (next: number) => void;
  onChangeSliceParams?: (patch: Partial<SolidSliceParams>) => void;
  cameraPreset: CameraPreset;
  show2DOverlay: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
}

export interface CubeRollStageProps {
  params: CubeRollParams;
  solution: CubeRollSolution;
  progress: number;
  onProgressChange: (next: number) => void;
  onChangeParams?: (next: CubeRollParams) => void;
  cameraPreset: CameraPreset;
  show2DOverlay: boolean;
  revealVerdict?: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
}
