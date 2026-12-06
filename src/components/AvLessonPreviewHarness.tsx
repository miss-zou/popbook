import React, { lazy, Suspense, useEffect, useState } from 'react';
import type { AvCompiledLessonSpec } from '../core/avCompiler';
import type { BtpV31Bundle } from '../core/btp/btpTypes';
import type { MultimodalLessonSpec } from '../core/multimodalSpecAdapter';
import { UniversalMultimodalStage } from '../engines/UniversalMultimodalStage';

interface LoadedAvPayload {
  title?: string;
  stem?: string;
  answer?: string;
  mathCheck?: string;
  quiz?: {
    prompt?: string;
    options?: string[];
    correct_index?: number;
    feedback_correct?: string;
    feedback_retry?: string;
  };
  version: 'av_v1';
  sceneUrl?: string;
  htmlCode?: string;
  interactiveHint?: string;
  chapters?: AvCompiledLessonSpec['chapters'];
  ttsMeta?: AvCompiledLessonSpec['ttsMeta'];
  plan: AvCompiledLessonSpec['plan'];
}

const AvCompiledMultimodalStage = lazy(() =>
  import('../engines/multimodal/AvCompiledMultimodalStage').then((m) => ({ default: m.AvCompiledMultimodalStage }))
);

function previewUrl(path: string): string {
  const normalized = path.startsWith('/av_lessons/') ? path : `/av_lessons/${path.replace(/^\/+/, '')}`;
  if (!/^\/av_lessons\/[a-zA-Z0-9_/-]+(?:\.json)?$/.test(normalized) || normalized.includes('..')) {
    throw new Error('预览路径必须位于 /av_lessons/ 下');
  }
  return normalized.endsWith('.json') ? normalized : `${normalized}.json`;
}

function buildV31Spec(bundle: BtpV31Bundle): MultimodalLessonSpec {
  const steps = bundle.verifiedSolution.steps;
  const gates = (bundle.sceneArtifact.sceneTree?.interactionGates ?? []) as Array<{
    prompt?: string; options?: string[]; correctOptionIndex?: number; gentleHint?: string;
  }>;
  const gate = gates[0];
  return {
    render_mode: 'planar_25d',
    subtype: 'interactive_sandbox',
    title: bundle.problemSpec.goal || 'Bivvia V3.1 课堂预览',
    stem: bundle.problemSpec.statementText,
    answer: bundle.verifiedSolution.status === 'verified' ? bundle.verifiedSolution.finalAnswer.displayText : '',
    formula_summary: steps.map((step) => step.expression).join('；'),
    thinking_guide: {
      step1_understand: bundle.verifiedSolution.stage0Warmup.knownConditions.join('；'),
      step2_breakthrough: bundle.verifiedSolution.stage0Warmup.coreQuestion,
      step3_derivation: steps.map((step) => step.explanation),
      step4_takeaway: bundle.verifiedSolution.stage0Warmup.unitReminder,
    },
    quiz: gate ? {
      prompt: gate.prompt || '',
      options: gate.options || [],
      correct_index: gate.correctOptionIndex ?? 0,
      feedback_correct: '答对啦！继续看老师讲。',
      feedback_retry: gate.gentleHint || '再想一想。',
    } : undefined,
    payload: {},
    btpBundle: bundle,
  } as MultimodalLessonSpec;
}

/**
 * Isolated experimental preview harness (`?av_lesson=chicken_rabbit_av_v1` or `?av_lesson=unseen/p01`)
 * on branch `exp/av-compiler-v1`. Renders the exact production `UniversalMultimodalStage` shell
 * without touching `src/App.tsx` or production flows.
 */
export const AvLessonPreviewHarness: React.FC<{ lessonPath: string }> = ({ lessonPath }) => {
  const [spec, setSpec] = useState<MultimodalLessonSpec | null>(null);
  const [bundle, setBundle] = useState<BtpV31Bundle | null>(null);
  const [cacheKey, setCacheKey] = useState<string | undefined>();
  const [audioUrl, setAudioUrl] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const requested = typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('av_preview') || lessonPath
      : lessonPath;
    let url: string;
    try {
      url = previewUrl(requested);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
      return;
    }
    let active = true;
    setError(null);
    setSpec(null);
    setBundle(null);
    setCacheKey(undefined);
    setAudioUrl(undefined);
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status} loading ${url}`);
        return r.json() as Promise<LoadedAvPayload | BtpV31Bundle | Record<string, unknown>>;
      })
      .then((data) => {
        if (!active) return;
        const record = data as Record<string, unknown>;
        const candidate = record.schemaVersion === 'btp.v3.1'
          ? record
          : record.btpBundle ?? record.btp_bundle ?? record.bundle ?? record.lessonBundle ?? record.lesson_bundle ?? record.lesson;
        if (candidate && typeof candidate === 'object' && (candidate as BtpV31Bundle).schemaVersion === 'btp.v3.1') {
          const v31 = candidate as BtpV31Bundle;
          setCacheKey(typeof record.cacheKey === 'string' ? record.cacheKey : undefined);
          setAudioUrl(typeof record.audioUrl === 'string' ? record.audioUrl : undefined);
          setBundle(v31);
          setSpec(buildV31Spec(v31));
          return;
        }
        if (record.fallback_verified_steps) {
          throw new Error('此预览只包含已验证图文步骤，缺少可播放的 V3.1 课程包');
        }
        if (record.version !== 'av_v1' || !record.plan) throw new Error('未知课程版本或缺少课程内容');
        const legacy = data as LoadedAvPayload;
        const avPlan: AvCompiledLessonSpec = {
          version: 'av_v1',
          plan: legacy.plan,
          sceneUrl: legacy.sceneUrl,
          htmlCode: legacy.htmlCode,
          interactiveHint: legacy.interactiveHint,
          chapters: legacy.chapters,
          ttsMeta: legacy.ttsMeta,
        };
        const spokenSteps = legacy.plan.clips.map((clip) => clip.text);
        const built: MultimodalLessonSpec = {
          render_mode: 'planar_25d',
          subtype: 'interactive_sandbox',
          title: legacy.title || 'AV Compiler V1 课程预览',
          stem: legacy.stem || '',
          answer: legacy.answer || '',
          formula_summary: legacy.mathCheck || '',
          thinking_guide: {
            step1_understand: spokenSteps[0] || legacy.stem || '',
            step2_breakthrough: spokenSteps[1] || '',
            step3_derivation: spokenSteps.slice(2, -1),
            step4_takeaway: spokenSteps.at(-1) || '',
          },
          quiz: {
            prompt: legacy.quiz?.prompt || '这一步你看懂了吗？',
            options: legacy.quiz?.options || ['看懂了', '再听一遍'],
            correct_index: typeof legacy.quiz?.correct_index === 'number' ? legacy.quiz.correct_index : 0,
            feedback_correct: legacy.quiz?.feedback_correct || '答对啦！',
            feedback_retry: legacy.quiz?.feedback_retry || '再想一想。',
          },
          payload: {},
          avPlan,
        };
        setSpec(built);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      active = false;
    };
  }, [lessonPath]);

  return (
    <div style={{ maxWidth: 420, margin: '0 auto', minHeight: '100vh', background: '#f8fafc' }}>
      <header
        style={{
          padding: '10px 14px',
          background: '#ffffff',
          borderBottom: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 900, color: '#0f172a' }}>
          {spec?.title || 'Bivvia 课程预览'}
        </div>
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 800,
            color: '#047857',
            background: '#ecfdf5',
            border: '1px solid #a7f3d0',
            borderRadius: 999,
            padding: '2px 8px',
          }}
        >
          实验分支 · {bundle ? 'V3.1' : 'AV v1'}
        </span>
      </header>
      {error && (
        <div style={{ padding: 16, color: '#dc2626', fontWeight: 700, fontSize: 13 }}>加载失败：{error}</div>
      )}
      {spec && (bundle
        ? <Suspense fallback={<div style={{ padding: 16 }}>加载 V3.1 舞台中…</div>}>
            <AvCompiledMultimodalStage spec={spec} btpBundle={bundle} cacheKey={cacheKey} audioUrl={audioUrl} pipelineOverride="v31" voiceEnabled={true} />
          </Suspense>
        : <UniversalMultimodalStage spec={spec} voiceEnabled={true} />)}
    </div>
  );
};
