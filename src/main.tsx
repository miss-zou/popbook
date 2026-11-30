import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

const AvLessonPreviewHarness = lazy(() =>
  import('./components/AvLessonPreviewHarness').then((m) => ({ default: m.AvLessonPreviewHarness }))
);

const avLessonParam =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('av_lesson') : null;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {avLessonParam ? (
      <Suspense fallback={<div style={{ padding: 20, fontSize: 13 }}>加载实验预览中…</div>}>
        <AvLessonPreviewHarness lessonPath={avLessonParam} />
      </Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>
);
