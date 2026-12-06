import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

const AvLessonPreviewHarness = lazy(() =>
  import('./components/AvLessonPreviewHarness').then((m) => ({ default: m.AvLessonPreviewHarness }))
);

const CreativeToolkitWorkbench = lazy(() =>
  import('./components/CreativeToolkitWorkbench').then((m) => ({ default: m.CreativeToolkitWorkbench }))
);

const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
const toolkitMode = searchParams?.get('toolkit') === '1';
const avLessonParam = searchParams?.get('av_preview') ?? searchParams?.get('av_lesson') ?? null;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {toolkitMode ? (
      <Suspense fallback={<div style={{ padding: 20, fontSize: 13 }}>加载黑板画图工具箱中…</div>}>
        <CreativeToolkitWorkbench />
      </Suspense>
    ) : avLessonParam ? (
      <Suspense fallback={<div style={{ padding: 20, fontSize: 13 }}>加载实验预览中…</div>}>
        <AvLessonPreviewHarness lessonPath={avLessonParam} />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>
);
