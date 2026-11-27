import React, { useEffect, useState } from 'react';

export const LIVE_3D_PROGRESS_STAGES = [
  {
    icon: '🔍',
    title: '正在识别原题图文与几何条件...',
    sub: '精准提取图形关系、已知数值与设问目标',
  },
  {
    icon: '🧊',
    title: '正在实时编写专属 Three.js 3D 立体场景...',
    sub: '题里有什么物体与动作，就真实建模什么 3D 场景',
  },
  {
    icon: '🎬',
    title: '正在校验空间动画与合成小何老师语音...',
    sub: '逐帧核对算术等式与视角运镜，即将开演',
  },
] as const;

export interface Live3DGeneratingProgressProps {
  compact?: boolean;
  seqLabel?: string;
  titleOverride?: string;
  subOverride?: string;
}

export const Live3DGeneratingProgress: React.FC<Live3DGeneratingProgressProps> = ({
  compact = false,
  seqLabel,
  titleOverride,
  subOverride,
}) => {
  const [stageIdx, setStageIdx] = useState<number>(0);

  useEffect(() => {
    setStageIdx(0);
    const t1 = setTimeout(() => setStageIdx(1), 2100);
    const t2 = setTimeout(() => setStageIdx(2), 6800);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [titleOverride]);

  const current = LIVE_3D_PROGRESS_STAGES[stageIdx];
  const displayTitle = titleOverride || current.title;
  const displaySub = subOverride || current.sub;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        background: 'linear-gradient(135deg, #eef2ff 0%, #eff6ff 100%)',
        border: '1.5px solid #a5b4fc',
        borderRadius: compact ? 12 : 16,
        padding: compact ? '10px 12px' : '18px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: compact ? 7 : 10,
        boxShadow: '0 6px 18px rgba(79, 70, 229, 0.1)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: compact ? 18 : 22 }} aria-hidden="true">
          {titleOverride ? '🔍' : current.icon}
        </span>
        <div style={{ textAlign: 'left', flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: compact ? 12.5 : 15,
              fontWeight: 800,
              color: '#312e81',
              lineHeight: 1.38,
            }}
          >
            {displayTitle}
          </div>
          <div
            style={{
              fontSize: compact ? 11 : 12,
              color: '#4f46e5',
              fontWeight: 600,
              marginTop: 2,
            }}
          >
            {displaySub}
            {seqLabel ? ` · ${seqLabel}` : ''}
          </div>
        </div>
      </div>

      {/* 3-Step Visual Progress Pills */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
        {LIVE_3D_PROGRESS_STAGES.map((st, idx) => {
          const doneOrActive = idx <= stageIdx;
          const isCurrent = idx === stageIdx;
          return (
            <div
              key={st.title}
              style={{
                borderRadius: 999,
                height: compact ? 5 : 6,
                background: isCurrent
                  ? 'linear-gradient(90deg, #4f46e5, #2563eb)'
                  : doneOrActive
                    ? '#818cf8'
                    : '#dbeafe',
                transition: 'all 0.35s ease',
              }}
            />
          );
        })}
      </div>
    </div>
  );
};
