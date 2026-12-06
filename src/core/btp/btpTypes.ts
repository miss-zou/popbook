import type { PrimitiveId } from '../creativeSdk/types';

export const BTP_SCHEMA_VERSION = 'btp.v3.1' as const;
export type RuntimeClock = 'v31';
export type Hash = string;
export type TimeRange = { startMs: number; endMs: number };

export interface ProblemSpec {
  problemId: string;
  sourceImage: { ref: string; crop: { x: number; y: number; width: number; height: number }; evidenceBoxes: Array<{ x: number; y: number; width: number; height: number }> };
  statementText: string;
  formulas: string[];
  knownQuantities: Array<{ label: string; value: number | string; unit: string }>;
  goal: string;
  geometryRelations: string[];
  unit: string;
  gradeBand: string;
  ambiguities: string[];
}

export interface VerifiedSolution {
  status: 'verified' | 'uncertain' | 'rejected';
  finalAnswer: { value: number | string; exactFraction?: string; displayText: string; unit: string };
  steps: Array<{ explanation: string; expression: string; result: number | string }>;
  entities: Record<string, number | string>;
  invariants: string[];
  stage0Warmup: { knownConditions: string[]; coreQuestion: string; unitReminder: string };
  tolerance: number;
  solverMeta: { solverId: string; version: string };
  solutionHash: Hash;
}

export interface AVScript {
  learningObjectives: string[];
  stateContracts: Array<{ stateId: string; invariant: string }>;
  segments: Array<{
    segmentId: string;
    markedSpokenText: string;
    displaySubtitles: string;
    spans: Array<{ cueId: string; intent: string }>;
    interactions: Array<{ gateId: string; intent: string }>;
    expectedRelations: string[];
  }>;
}

export interface SceneArtifact {
  sceneId: string;
  tier: 'tier1_ir' | 'tier2_code';
  requiredRuntimes: Array<'ir-core' | 'creative-sdk' | 'katex-lite' | 'svg-helper' | 'three-lite'>;
  contentHash: Hash;
  dataBindings: Record<string, string>;
  sceneTree?: { primitiveId: PrimitiveId; [key: string]: unknown };
  moduleCode?: string;
  interactionGates: string[];
}

export interface AlignedAudio {
  audioHash: Hash;
  durationMs: number;
  sampleRate: number;
  cleanText: string;
  cues: Array<{ cueId: string; startMs: number; endMs: number; startCodepoint: number; endCodepoint: number }>;
  transforms: Array<{ sourceStartMs: number; outputStartMs: number; durationMs: number }>;
  provider: string;
  model: string;
  precision: 'word' | 'character';
}

export interface CompiledTimeline {
  segmentId: string;
  durationMs: number;
  tracks: Array<{ channel: string; keyframes: Array<{ timeMs: number; value: number | string; easing: string }> }>;
  entrySnapshot: Record<string, unknown>;
  exitSnapshot: Record<string, unknown>;
  transitionMode: 'continuous' | 'clean_stage';
  subtitles: Array<{ text: string; startMs: number; endMs: number }>;
  pausePointsMs: number[];
  compilerVersion: string;
  timelineHash: Hash;
}

export interface GateResult {
  gateId: string;
  track: 'online_fast' | 'async_deep';
  status: 'PASS' | 'REPAIR' | 'REJECT';
  severity: string;
  errorCode: string;
  segmentId: string;
  timeRangeMs: TimeRange;
  expected: string;
  actual: string;
  evidenceRefs: string[];
  validatorVersion: string;
}

export interface ApprovedArtifact {
  sceneHash: Hash;
  audioHash: Hash;
  timelineHash: Hash;
  solutionHash: Hash;
  gateEvidenceHash: Hash;
  signature: string;
  expiresAtMs: number;
  cacheEligible: boolean;
}

export interface BtpV31Bundle {
  schemaVersion: typeof BTP_SCHEMA_VERSION;
  runtimeClock: RuntimeClock;
  problemSpec: ProblemSpec;
  verifiedSolution: VerifiedSolution;
  avScript: AVScript;
  sceneArtifact: SceneArtifact;
  alignedAudio: AlignedAudio;
  compiledTimeline: CompiledTimeline;
  gateResults: GateResult[];
  approvedArtifact: ApprovedArtifact;
}
