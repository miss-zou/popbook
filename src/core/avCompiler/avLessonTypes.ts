import type { Plan } from './compiler';

export interface AvChapterMarker {
  stepIndex: 0 | 1 | 2 | 3;
  label: string;
  clipId: string;
}

/**
 * Unified Audiovisual Compiled Lesson Spec (`av_v1`).
 * Replaces coarse Beat/percentage choreography with true word-timestamp compiled multi-track timeline.
 */
export interface AvCompiledLessonSpec {
  version: 'av_v1';
  /** Compiled-ready plan backed by real CosyVoice word/sentence timestamps */
  plan: Plan;
  /** Either static approved URL or AI-generated self-contained HTML scene listening for BIVVIA_AV_INIT */
  sceneUrl?: string;
  htmlCode?: string;
  interactiveHint?: string;
  /** Optional chapter markers mapped to ①审题 / ②思路 / ③推演 / ④巩固 */
  chapters?: AvChapterMarker[];
  /** Metadata provenance for audit transparency */
  ttsMeta?: {
    provider: string;
    model: string;
    voice: string;
    precision: 'word' | 'sentence';
  };
}

/** Discriminated loading boundary; each branch keeps its own clock. */
export type VersionedLessonSpec =
  | { kind: 'v1_legacy'; runtimeClock: 'v1'; v1Spec: AvCompiledLessonSpec }
  | { kind: 'btp_v3_1'; runtimeClock: 'v31'; bundle: import('../btp/btpTypes').BtpV31Bundle };
