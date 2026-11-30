import React, { useEffect, useState } from 'react';
import type { AvCompiledLessonSpec } from '../core/avCompiler';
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

/**
 * Isolated experimental preview harness (`?av_lesson=chicken_rabbit_av_v1` or `?av_lesson=unseen/p01`)
 * on branch `exp/av-compiler-v1`. Renders the exact production `UniversalMultimodalStage` shell
 * without touching `src/App.tsx` or production flows.
 */
export const AvLessonPreviewHarness: React.FC<{ lessonPath: string }> = ({ lessonPath }) => {
  const [spec, setSpec] = useState<MultimodalLessonSpec | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const clean = lessonPath.replace(/[^a-zA-Z0-9_/-]/g, '').replace(/^\/+/, '');
    const url = `/av_lessons/${clean}.json`;
    let active = true;
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status} loading ${url}`);
        return r.json() as Promise<LoadedAvPayload>;
      })
      .then((data) => {
        if (!active) return;
        const avPlan: AvCompiledLessonSpec = {
          version: 'av_v1',
          plan: data.plan,
          sceneUrl: data.sceneUrl,
          htmlCode: data.htmlCode,
          interactiveHint: data.interactiveHint,
          chapters: data.chapters,
          ttsMeta: data.ttsMeta,
        };
        const built: MultimodalLessonSpec = {
          render_mode: 'planar_25d',
          subtype: 'interactive_sandbox',
          title: data.title || '鸡兔同笼 · 8 头 26 腿（AV Compiler V1）',
          stem: data.stem || '鸡兔同笼，共有 8 个头、26 条腿，鸡和兔各有多少只？',
          answer: data.answer || '3 只鸡，5 只兔',
          formula_summary: data.mathCheck || '8×2=16；26-16=10；10÷2=5（兔）；8-5=3（鸡）',
          thinking_guide: {
            step1_understand: '共有 8 个头、26 条腿，鸡 2 条腿、兔 4 条腿',
            step2_breakthrough: '吹一声哨子让全体抬起 2 条腿，小鸡坐地、剩下腿全归兔子',
            step3_derivation: ['8×2=16', '26-16=10', '10÷2=5（兔）', '8-5=3（鸡）'],
            step4_takeaway: '总脚减两倍头，再除以 2 就是兔！',
          },
          quiz: {
            prompt: data.quiz?.prompt || '抬脚后地上剩下的 10 条腿，全都是谁的呀？',
            options: data.quiz?.options || ['全是兔子的（每只兔还剩 2 条腿）', '一半是小鸡的，一半是兔子的', '全是小鸡的'],
            correct_index: typeof data.quiz?.correct_index === 'number' ? data.quiz.correct_index : 0,
            feedback_correct: data.quiz?.feedback_correct || '🎉 太棒啦！你彻底秒懂假设法啦！',
            feedback_retry: data.quiz?.feedback_retry || '再拖动时间轴回头看看小鸡坐草地的那一幕哦！',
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
          {spec?.title || 'Bivvia AV Compiler V1 实验预览'}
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
          实验分支 · AV v1
        </span>
      </header>
      {error && (
        <div style={{ padding: 16, color: '#dc2626', fontWeight: 700, fontSize: 13 }}>加载失败：{error}</div>
      )}
      {spec && <UniversalMultimodalStage spec={spec} voiceEnabled={true} />}
    </div>
  );
};
