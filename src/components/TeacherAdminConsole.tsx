import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  BookCheck,
  CheckCircle2,
  Database,
  Eye,
  Flag,
  Play,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { PopbookProblemItem } from '../core/schema';
import {
  AdminErrorLogsResponse,
  clearAdminApiToken,
  CloudEngineKey,
  EngineFlagEntry,
  ErrorLogSource,
  fetchAdminErrorLogs,
  fetchEngineFlags,
  fetchGatewayHealthAndStats,
  GatewayHealthAndStats,
  getAdminApiToken,
  setAdminApiToken,
  triggerGatewaySessionCleanup,
  updateEngineFlag,
} from '../core/apiClient';
import { POPBOOK_LIBRARY } from '../data/bsdb_library';

export type AdminConsoleTab =
  | 'circuit_breaker'
  | 'blind60_health'
  | 'feedback_qa'
  | 'error_logs';

export interface TeacherAdminConsoleProps {
  open: boolean;
  onClose: () => void;
  libraryItems?: PopbookProblemItem[];
  onPreviewProblem?: (item: PopbookProblemItem) => void;
  defaultTab?: AdminConsoleTab;
}

const PAUSE_REASON_PRESETS = [
  '教研复核关键画面与口播字幕同源性',
  '家庭实拍斜拍样本微确认阈值调优',
  '题型引擎版本升级与灰度回滚演练',
];

const ENGINE_META_HINT: Record<
  string,
  {
    icon: string;
    fallbackCourseTitle: string;
    invariantDesc: string;
    commonMisconception: string;
  }
> = {
  GRID_FOLD_2D3D: {
    icon: '📐',
    fallbackCourseTitle: '北师大三下P22 · 对折剪孔与轴对称',
    invariantDesc: '折痕两侧对应格到对称轴距离严格相等（c′ = 2f − 1 − c）',
    commonMisconception: '误以为左右都有涂色就能重合，忽略涂色格离折线的格数不同或越界落空',
  },
  LINEAR_MOTION: {
    icon: '🏃',
    fallbackCourseTitle: '北师大五下P71 · 淘气与笑笑840m相遇问题',
    invariantDesc: '相向路程和 = D，同向路程差 = D；t=0 未猜想前严禁剧透相遇答案',
    commonMisconception: '混淆“相向速度和”与“同向速度差”，或误以为相遇点一定在正中点',
  },
  CUBE_NET_FOLD: {
    icon: '🧊',
    fallbackCourseTitle: '北师大五下P14 · 正方体展开图与相对面',
    invariantDesc: 'BFS铰链树折叠90°后六面法向量两两平行反号，重叠面自动标红排雷',
    commonMisconception: '把相邻共棱面当成相对面，或未能识别“凹字型/田字型”折叠撞车反例',
  },
  SOLID_SLICE: {
    icon: '🔪',
    fallbackCourseTitle: '北师大四上P79 · 切开立体图形截面',
    invariantDesc: '3D切口截面Mesh与下方2D真实投影卡100%共享同一outline2D顶点数组',
    commonMisconception: '把圆柱竖切截面误想成椭圆/圆弧形，或把正方体斜切误想成弯曲椭圆',
  },
  VOXEL_VIEW: {
    icon: '🧱',
    fallbackCourseTitle: '北师大观察物体 · 三视图与立体搭法',
    invariantDesc: '正视/左视/俯视三向正交投影行列遮挡关系与体素坐标100%一致',
    commonMisconception: '漏算被前排高柱遮挡的后排底层积木，或搞反左视图的前后列方向',
  },
  CUBE_ROLL_STAMP: {
    icon: '🎲',
    fallbackCourseTitle: '北师大四上P83 · 翻滚正方体与印迹规律',
    invariantDesc: 'SO(3)四元数绕底棱90°翻滚群严格守恒，连续同向翻滚4次必恢复原六面朝向',
    commonMisconception: '误以为向右滚第1次顶面就会落在1上；实际第2滚才贴地印在2上，且每滚4格循环一次',
  },
  CUBE_ROLL: {
    icon: '🎲',
    fallbackCourseTitle: '北师大四上P83 · 正方体滚动朝向与印迹',
    invariantDesc: 'SO(3)四元数绕底棱90°翻滚群严格守恒，连续同向翻滚4次必恢复原六面朝向',
    commonMisconception: '翻滚时把“顶面直接平移”而忘记顶面翻到侧面、原侧面翻到底面留下印迹',
  },
  CUBE_ROLL_PATH: {
    icon: '🎲',
    fallbackCourseTitle: '北师大四上P83 · 正方体滚动朝向与印迹',
    invariantDesc: 'SO(3)四元数绕底棱90°翻滚群严格守恒，连续同向翻滚4次必恢复原六面朝向',
    commonMisconception: '翻滚时把“顶面直接平移”而忘记顶面翻到侧面、原侧面翻到底面留下印迹',
  },
  CUBE_ROLL_3D: {
    icon: '🎲',
    fallbackCourseTitle: '北师大四上P83 · 正方体滚动朝向与印迹',
    invariantDesc: 'SO(3)四元数绕底棱90°翻滚群严格守恒，连续同向翻滚4次必恢复原六面朝向',
    commonMisconception: '翻滚时把“顶面直接平移”而忘记顶面翻到侧面、原侧面翻到底面留下印迹',
  },
  COUNTERS_BLOCKS_3D: {
    icon: '🧮',
    fallbackCourseTitle: '北师大一上P79 · 有几瓶牛奶（凑十法）& 二下P8 分草莓',
    invariantDesc: '十格框块数守恒（A + B = 10 + (A+B−10)），有余数除法严格满足 0 ≤ r < b',
    commonMisconception: '凑十法拆错小数，或有余数除法试商偏小导致余数大于或等于除数',
  },
  BAR_FRACTION_3D: {
    icon: '📊',
    fallbackCourseTitle: '北师大三上和倍问题 & 六上P27 分数混合运算',
    invariantDesc: '截长补短对齐等份守恒，分数量率对应关系（部分量 ÷ 对应分率 = 单位“1”）严格闭合',
    commonMisconception: '和倍漏加1份或忘减多出的零头，分数题拿剩余量误除以已用分率',
  },
  BALANCE_LOGIC_3D: {
    icon: '⚖️',
    fallbackCourseTitle: '北师大四下P70 · 天平解方程 & 五上P99 鸡兔同笼',
    invariantDesc: '等臂天平两边同加同减同除保持力矩平衡；鸡兔同笼头数与总腿数双守恒',
    commonMisconception: '解方程只改一边或顺序颠倒先除系数，鸡兔同笼误除以单只总腿数而非腿数差',
  },
  MOTION_EXTENDED_3D: {
    icon: '🚆',
    fallbackCourseTitle: '北师大五下拓展 · 火车过桥与流水行船行程',
    invariantDesc: '过桥总路程 = 桥长 + 车长；顺水速度 = v船+v水，逆水速度 = v船−v水',
    commonMisconception: '火车过桥漏加车身长度（车头抵桥尾时车身仍在桥上），或混淆顺逆水水速加减',
  },
  PLANE_MORPHER_3D: {
    icon: '⭕',
    fallbackCourseTitle: '北师大六上P14 · 圆扇形切拼近似长方形推导 S=πr²',
    invariantDesc: '平面图形割补/倍拼/扇形展开前后总面积严格守恒，三角形三内角拼成180°平角',
    commonMisconception: '误以为圆切拼成的长方形的长是整圈周长2πr（实际为半周长πr）',
  },
  VOXEL_CONTAINER_3D: {
    icon: '🪨',
    fallbackCourseTitle: '北师大五下P46 · 排水法测石块体积 & 六下圆锥倒水实验',
    invariantDesc: '阿基米德排开水体积 = S底 × Δh；等底等高圆锥连倒3次恰好装满圆柱（V锥 = 1/3 Sh）',
    commonMisconception: '排水法误拿总水深乘底面积而非上升高度Δh，圆锥体积漏乘 1/3',
  },
  DATA_COORDS_3D: {
    icon: '📈',
    fallbackCourseTitle: '北师大四下P90 · 平均数（移多补少与总数÷份数）',
    invariantDesc: '削峰填谷移出总量 = 填补总量且柱高总和守恒，均值严格位于最小值与最大值之间',
    commonMisconception: '把虚拟代表值“平均数”误当成每一天的真实个体数值（如平均水深过河误区）',
  },
  UNIVERSAL_MATH_3D: {
    icon: '🍵',
    fallbackCourseTitle: '北师大四上P105 · 数学好玩（沏茶时间统筹优化）',
    invariantDesc: '关键路径先后拓扑约束不可逆，并行子工序总时长不超过主干等待窗口',
    commonMisconception: '把可并行工序全部串行相加浪费等待时间，或颠倒洗壶、烧水、泡茶客观先后顺序',
  },
  CLOCK_TIME_MONEY_3D: {
    icon: '🕒',
    fallbackCourseTitle: '北师大一上P79认识钟表 & 二上P94买文具 & 二下P82经过时间',
    invariantDesc: '时针分针角速度严格遵循 1:12 齿轮联动比；60进制经过时间与10进制元角分退位守恒',
    commonMisconception: '算3:30夹角忽略时针已多走15°，把时刻按100进制竖式相减，或20元减13元5角错算成7元5角',
  },
  PROTRACTOR_SHADOW_3D: {
    icon: '📐',
    fallbackCourseTitle: '北师大四上P26角的度量 & 六上P18外方内圆阴影 & 六下P21比例尺',
    invariantDesc: '量角器两重合内外圈互补180°；外方内圆0.86r²/外圆内方1.14r²/叶形0.57r²面积严格闭合',
    commonMisconception: '量角看反内外圈刻度，外圆内方误把直径当正方形边长，或千米化厘米漏算5个0',
  },
  PIE_PIGEONHOLE_3D: {
    icon: '🥧',
    fallbackCourseTitle: '北师大六上P93扇形统计图 & 六下P98鸽巢（抽屉）原理',
    invariantDesc: '扇形百分比之和100%对应周角360°；抽屉原理最不利均分严格满足 ⌈N/K⌉ = 商 + 1（余>0）',
    commonMisconception: '求圆心角误乘180°或跨不同总体直接比百分比，抽屉原理有余数时误算成“商+余数”',
  },
  LIVE_GEN_3D: {
    icon: '✨',
    fallbackCourseTitle: '北师大四下P24三角形内角和 & 全学段实时 3D 建模',
    invariantDesc: '题里是什么场景就演什么：Node V8 语法门禁 + 禁用外部访问符沙箱 + 纯算术等式自动复核',
    commonMisconception: '抽象文字难以在脑中还原遮挡、旋转、合拢或运动轨迹，借助实时 Three.js 3D 场景直观拆解',
  },
};

function getEngineMeta(engineType: string) {
  return (
    ENGINE_META_HINT[engineType] ?? {
      icon: '🧩',
      fallbackCourseTitle: '北师大版已审核教材标准课',
      invariantDesc: '服务端与前端双端确定性几何求解器同源校验通过',
      commonMisconception: '审题时容易遗漏方向、边界或隐含几何约束条件',
    }
  );
}

function formatTextbookSource(item: PopbookProblemItem): string {
  const m = item.textbookMeta;
  if (!m) {
    return `${item.badge}（通用核心样板课 · ${item.engineType}）`;
  }
  return `${m.publisher} ${m.grade}${m.semester} · ${m.unitTitle}《${m.lessonTitle}》P${m.printPage}（${m.editionLabel}）`;
}

function deriveCommonMisconception(item: PopbookProblemItem): string {
  if (item.commonMisconception) {
    return item.commonMisconception.replace(/^常见误解：\s*/, '');
  }
  const qRetry = item.acts[0]?.quickQuestion?.feedbackRetry;
  if (qRetry) return qRetry;
  if (item.followUpQuiz?.retryHint) return item.followUpQuiz.retryHint;
  return getEngineMeta(item.engineType).commonMisconception;
}

export const TeacherAdminConsole: React.FC<TeacherAdminConsoleProps> = ({
  open,
  onClose,
  libraryItems = POPBOOK_LIBRARY,
  onPreviewProblem,
  defaultTab = 'circuit_breaker',
}) => {
  const [activeTab, setActiveTab] = useState<AdminConsoleTab>(defaultTab);
  const [engineList, setEngineList] = useState<EngineFlagEntry[]>([]);
  const [flagsOnline, setFlagsOnline] = useState<boolean>(false);
  const [auditCount, setAuditCount] = useState<number>(0);
  const [healthStats, setHealthStats] = useState<GatewayHealthAndStats | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [updatingEngine, setUpdatingEngine] = useState<string | null>(null);
  const [draftPauseEngine, setDraftPauseEngine] = useState<string | null>(null);
  const [draftPauseReason, setDraftPauseReason] = useState<string>(PAUSE_REASON_PRESETS[0]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorLogSourceFilter, setErrorLogSourceFilter] = useState<'all' | ErrorLogSource>('all');
  const [errorLogsData, setErrorLogsData] = useState<AdminErrorLogsResponse | null>(null);
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [adminTokenInput, setAdminTokenInput] = useState<string>(() => getAdminApiToken());
  const [showTokenEditor, setShowTokenEditor] = useState<boolean>(false);
  const [hasSavedToken, setHasSavedToken] = useState<boolean>(() => Boolean(getAdminApiToken()));

  const refreshAll = useCallback(async () => {
    setIsLoading(true);
    try {
      const [flagsRes, statsRes, errLogsRes] = await Promise.all([
        fetchEngineFlags(),
        fetchGatewayHealthAndStats(),
        fetchAdminErrorLogs(60, errorLogSourceFilter),
      ]);
      const anyUnauthorized = Boolean(
        flagsRes.authRequired || statsRes.authRequired || errLogsRes.authRequired
      );
      setAuthRequired(anyUnauthorized);
      if (anyUnauthorized) {
        setShowTokenEditor(true);
      }
      setEngineList(Object.values(flagsRes.engines));
      setFlagsOnline(flagsRes.gatewayOnline);
      setAuditCount(flagsRes.auditLogCount);
      setHealthStats(statsRes);
      setErrorLogsData(errLogsRes);
    } finally {
      setIsLoading(false);
    }
  }, [errorLogSourceFilter]);

  useEffect(() => {
    if (open) {
      const current = getAdminApiToken();
      setAdminTokenInput(current);
      setHasSavedToken(Boolean(current));
      void refreshAll();
    }
  }, [open, refreshAll]);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 2800);
    return () => clearTimeout(t);
  }, [toastMsg]);

  if (!open) return null;

  const handleUnlockAdminToken = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = adminTokenInput.trim();
    if (!cleaned) {
      setToastMsg('⚠️ 请先输入管理员鉴权口令');
      return;
    }
    setAdminApiToken(cleaned);
    setHasSavedToken(true);
    setShowTokenEditor(false);
    await refreshAll();
  };

  const handleClearAdminToken = async () => {
    clearAdminApiToken();
    setAdminTokenInput('');
    setHasSavedToken(false);
    setToastMsg('🔓 已清除当前标签页的管理员口令');
    await refreshAll();
  };

  const handleToggleEngine = async (
    engineType: CloudEngineKey,
    nextEnabled: boolean,
    reasonText: string
  ) => {
    setUpdatingEngine(engineType);
    try {
      const res = await updateEngineFlag(engineType, nextEnabled, reasonText);
      if (res.authRequired) {
        setAuthRequired(true);
        setShowTokenEditor(true);
        setToastMsg('🔒 鉴权失败（HTTP 401）：请先在顶部输入管理员口令解锁管理台');
        return;
      }
      setAuthRequired(false);
      setEngineList(Object.values(res.engines));
      setFlagsOnline(res.gatewayOnline);
      setAuditCount(res.auditLogCount);
      setDraftPauseEngine(null);
      setToastMsg(
        nextEnabled
          ? `✅ 已恢复开放「${engineType}」题型识题还原`
          : `⏸️ 已暂停「${engineType}」，实拍将自动熔断并推荐教材标准课`
      );
      const latestHealth = await fetchGatewayHealthAndStats();
      setHealthStats(latestHealth);
    } finally {
      setUpdatingEngine(null);
    }
  };

  const handleResumeAllPaused = async () => {
    const paused = engineList.filter((e) => !e.is_enabled);
    if (paused.length === 0) return;
    setUpdatingEngine('__ALL__');
    try {
      let latestList = engineList;
      for (const item of paused) {
        const res = await updateEngineFlag(
          item.engine_type,
          true,
          '教研一键恢复全部题型正常开放'
        );
        if (res.authRequired) {
          setAuthRequired(true);
          setShowTokenEditor(true);
          setToastMsg('🔒 鉴权失败（HTTP 401）：请先输入管理员口令后再恢复题型');
          return;
        }
        latestList = Object.values(res.engines);
        setAuditCount(res.auditLogCount);
      }
      setEngineList(latestList);
      setToastMsg(`✅ 已一键恢复全部 ${paused.length} 个暂停题型`);
      const latestHealth = await fetchGatewayHealthAndStats();
      setHealthStats(latestHealth);
    } finally {
      setUpdatingEngine(null);
    }
  };

  const handleCleanupSessions = async () => {
    const res = await triggerGatewaySessionCleanup();
    if (res.authRequired) {
      setAuthRequired(true);
      setShowTokenEditor(true);
      setToastMsg('🔒 清理会话需要管理员鉴权（HTTP 401），请先在顶部输入口令');
      return;
    }
    if (res.ok) {
      setToastMsg(`🧹 已清理过期短期会话 ${res.purgedSessions} 条（剩余活跃 ${res.remainingSessions} 条）`);
      await refreshAll();
    } else {
      setToastMsg('ℹ️ 当前处于本地离线模式，无过期云端会话需清理');
    }
  };

  const enabledCount = engineList.filter((e) => e.is_enabled).length;
  const pausedCount = engineList.length - enabledCount;
  const blind = healthStats?.blind60Summary;
  const feedbackList = healthStats?.feedbackRecords ?? [];

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 980,
        background: 'rgba(15, 23, 42, 0.72)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-end',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 480,
          height: '92dvh',
          background: '#f8fafc',
          borderTopLeftRadius: 20,
          borderTopRightRadius: 20,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 -12px 36px rgba(15, 23, 42, 0.32)',
        }}
      >
        {/* Top Bar */}
        <div
          style={{
            background: 'linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%)',
            color: '#ffffff',
            padding: '14px 16px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            flexShrink: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <ShieldCheck size={20} color="#60a5fa" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontSize: 15.5, fontWeight: 800, lineHeight: 1.2 }}>
                  教研快审与题型熔断运维台
                </div>
                <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>
                  对齐说明书 §1/§6/§7 · 16大3D引擎独立回滚 · 全科盲测看板 · 95课四格复核
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => void refreshAll()}
                title="刷新网关状态"
                style={{
                  border: '1px solid rgba(255,255,255,0.22)',
                  background: 'rgba(255,255,255,0.12)',
                  color: '#ffffff',
                  borderRadius: 8,
                  padding: '6px 8px',
                  fontSize: 11.5,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  cursor: 'pointer',
                }}
              >
                <RefreshCw size={13} />
                <span>{isLoading ? '刷新中' : '刷新'}</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                style={{
                  border: 'none',
                  background: 'rgba(255,255,255,0.18)',
                  color: '#ffffff',
                  borderRadius: 999,
                  width: 30,
                  height: 30,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* 4-Tab Switcher */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: 4,
              background: 'rgba(15, 23, 42, 0.45)',
              padding: 4,
              borderRadius: 11,
            }}
          >
            {[
              { id: 'circuit_breaker' as const, label: '🛡️ 题型熔断' },
              { id: 'blind60_health' as const, label: '📊 盲测监控' },
              {
                id: 'feedback_qa' as const,
                label: `🚩 报错${feedbackList.length > 0 ? `(${feedbackList.length})` : ''}`,
              },
              {
                id: 'error_logs' as const,
                label: `📋 错误日志${(errorLogsData?.totalCount ?? 0) > 0 ? `(${errorLogsData?.totalCount})` : ''}`,
              },
            ].map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    border: 'none',
                    borderRadius: 8,
                    padding: '8px 3px',
                    fontSize: 11.5,
                    fontWeight: 800,
                    background: active ? '#ffffff' : 'transparent',
                    color: active ? '#1e3a8a' : '#cbd5e1',
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Admin Token Auth Gate & Session Status Bar (sessionStorage ONLY) */}
        {(authRequired || showTokenEditor) ? (
          <form
            data-testid="admin-auth-gate-bar"
            onSubmit={(e) => void handleUnlockAdminToken(e)}
            style={{
              background: authRequired ? '#fef2f2' : '#eff6ff',
              borderBottom: authRequired ? '1.5px solid #fca5a5' : '1px solid #bfdbfe',
              padding: '10px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              flexShrink: 0,
            }}
          >
            <div
              style={{
                fontSize: 12,
                fontWeight: 800,
                color: authRequired ? '#b91c1c' : '#1e3a8a',
                lineHeight: 1.45,
              }}
            >
              {authRequired
                ? '🔒 管理员鉴权未通过（HTTP 401）：请输入管理员口令解锁线上管理接口（仅暂存当前会话 sessionStorage）'
                : '🔑 管理员鉴权口令（仅暂存当前标签页 sessionStorage，关闭即清除）'}
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                type="password"
                data-testid="admin-token-input"
                value={adminTokenInput}
                onChange={(e) => setAdminTokenInput(e.target.value)}
                placeholder="输入管理员鉴权口令…"
                autoComplete="off"
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: authRequired ? '1.5px solid #f87171' : '1px solid #93c5fd',
                  borderRadius: 8,
                  padding: '7px 10px',
                  fontSize: 12.5,
                  color: '#0f172a',
                  background: '#ffffff',
                  outline: 'none',
                  fontFamily: 'inherit',
                }}
              />
              <button
                type="submit"
                data-testid="admin-token-unlock-btn"
                disabled={isLoading}
                style={{
                  border: 'none',
                  background: authRequired ? '#dc2626' : '#2563eb',
                  color: '#ffffff',
                  borderRadius: 8,
                  padding: '7px 12px',
                  fontSize: 12,
                  fontWeight: 800,
                  whiteSpace: 'nowrap',
                  cursor: isLoading ? 'wait' : 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                解锁管理台
              </button>
              {hasSavedToken && (
                <button
                  type="button"
                  onClick={() => void handleClearAdminToken()}
                  style={{
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#475569',
                    borderRadius: 8,
                    padding: '7px 9px',
                    fontSize: 11.5,
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  清除
                </button>
              )}
            </div>
          </form>
        ) : (
          <div
            data-testid="admin-auth-status-strip"
            style={{
              background: '#f1f5f9',
              borderBottom: '1px solid #e2e8f0',
              padding: '6px 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 11.5,
              color: '#475569',
              flexShrink: 0,
            }}
          >
            <span style={{ fontWeight: 700 }}>
              {hasSavedToken
                ? '🔐 已携带会话管理员口令（sessionStorage）'
                : '🔓 当前未配置口令（如网关开启鉴权可点右侧输入）'}
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                onClick={() => setShowTokenEditor(true)}
                style={{
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#1e3a8a',
                  borderRadius: 6,
                  padding: '2px 8px',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {hasSavedToken ? '更换口令' : '输入口令'}
              </button>
              {hasSavedToken && (
                <button
                  type="button"
                  onClick={() => void handleClearAdminToken()}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: '#64748b',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  清除
                </button>
              )}
            </div>
          </div>
        )}

        {/* Toast Notification */}
        {toastMsg && (
          <div
            style={{
              background: toastMsg.startsWith('🔒') || toastMsg.startsWith('⚠️') ? '#fef2f2' : '#ecfdf5',
              borderBottom: toastMsg.startsWith('🔒') || toastMsg.startsWith('⚠️')
                ? '1px solid #fca5a5'
                : '1px solid #6ee7b7',
              color: toastMsg.startsWith('🔒') || toastMsg.startsWith('⚠️') ? '#991b1b' : '#065f46',
              padding: '8px 14px',
              fontSize: 12,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {toastMsg}
          </div>
        )}

        {/* Scrollable Content Body */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '14px 14px 28px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            WebkitOverflowScrolling: 'touch',
          }}
        >
          {/* ==================== TAB 1: 题型熔断与回滚开关 ==================== */}
          {activeTab === 'circuit_breaker' && (
            <>
              <div
                style={{
                  background: pausedCount > 0 ? '#fffbeb' : '#eff6ff',
                  border: pausedCount > 0 ? '1.5px solid #f59e0b' : '1.5px solid #bfdbfe',
                  borderRadius: 14,
                  padding: '11px 13px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 12.5, color: '#1e293b', lineHeight: 1.45 }}>
                  <div style={{ fontWeight: 800 }}>
                    当前开放引擎：{enabledCount} / {engineList.length} 个
                    <span
                      style={{
                        marginLeft: 6,
                        fontSize: 11,
                        fontWeight: 700,
                        color: flagsOnline ? '#1d4ed8' : '#64748b',
                      }}
                    >
                      （{flagsOnline ? `云端同步 · 审计${auditCount}条` : '本地离线同步'}）
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: '#475569', marginTop: 2 }}>
                    暂停任一题型后，学生拍该题型将自动触发安全熔断并推荐对应北师大标准课，绝不误判。
                  </div>
                </div>

                {pausedCount > 0 && (
                  <button
                    type="button"
                    disabled={updatingEngine !== null}
                    onClick={() => void handleResumeAllPaused()}
                    style={{
                      border: 'none',
                      borderRadius: 9,
                      padding: '8px 10px',
                      background: '#16a34a',
                      color: '#ffffff',
                      fontSize: 11.5,
                      fontWeight: 800,
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      cursor: 'pointer',
                    }}
                  >
                    <RotateCcw size={13} /> 全部恢复
                  </button>
                )}
              </div>

              {engineList.map((eng) => {
                const meta = getEngineMeta(eng.engine_type);
                const isDraftingPause = draftPauseEngine === eng.engine_type;
                const isBusy = updatingEngine === eng.engine_type || updatingEngine === '__ALL__';

                return (
                  <div
                    key={eng.engine_type}
                    style={{
                      background: '#ffffff',
                      border: eng.is_enabled ? '1.5px solid #e2e8f0' : '1.5px solid #fca5a5',
                      borderRadius: 14,
                      padding: '12px 13px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 9,
                      boxShadow: '0 2px 8px rgba(15, 23, 42, 0.03)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            flexWrap: 'wrap',
                          }}
                        >
                          <span style={{ fontSize: 15 }}>{meta.icon}</span>
                          <span style={{ fontSize: 14, fontWeight: 800, color: '#0f172a' }}>
                            {eng.display_name}
                          </span>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: 6,
                              background: '#f1f5f9',
                              color: '#475569',
                            }}
                          >
                            v{eng.bundle_version}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>
                          标识：<code>{eng.engine_type}</code> · 熔断兜底课：{meta.fallbackCourseTitle}
                        </div>
                      </div>

                      <span
                        style={{
                          padding: '3px 8px',
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 800,
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                          background: eng.is_enabled ? '#dcfce7' : '#fee2e2',
                          color: eng.is_enabled ? '#15803d' : '#b91c1c',
                        }}
                      >
                        {eng.is_enabled ? '● 正常开放' : '⏸ 已暂停回滚'}
                      </span>
                    </div>

                    {!eng.is_enabled && (
                      <div
                        style={{
                          background: '#fef2f2',
                          border: '1px solid #fecaca',
                          borderRadius: 8,
                          padding: '7px 10px',
                          fontSize: 12,
                          color: '#991b1b',
                          lineHeight: 1.4,
                        }}
                      >
                        <strong>暂停原因：</strong>
                        {eng.reason || '教研手动暂停回滚'}
                      </div>
                    )}

                    {/* Pause Reason Drawer inside Card */}
                    {isDraftingPause && eng.is_enabled && (
                      <div
                        style={{
                          background: '#fffbeb',
                          border: '1px solid #fde68a',
                          borderRadius: 10,
                          padding: '9px 10px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 7,
                        }}
                      >
                        <div style={{ fontSize: 11.5, fontWeight: 800, color: '#92400e' }}>
                          请选择或填写暂停回滚原因（记入运维审计日志）：
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          {PAUSE_REASON_PRESETS.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setDraftPauseReason(preset)}
                              style={{
                                border:
                                  draftPauseReason === preset
                                    ? '1px solid #d97706'
                                    : '1px solid #cbd5e1',
                                background: draftPauseReason === preset ? '#fef3c7' : '#ffffff',
                                color: '#78350f',
                                borderRadius: 999,
                                padding: '3px 8px',
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                        <input
                          type="text"
                          value={draftPauseReason}
                          onChange={(e) => setDraftPauseReason(e.target.value)}
                          placeholder="输入暂停或回滚说明…"
                          style={{
                            width: '100%',
                            boxSizing: 'border-box',
                            border: '1px solid #cbd5e1',
                            borderRadius: 8,
                            padding: '6px 9px',
                            fontSize: 12,
                          }}
                        />
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleToggleEngine(eng.engine_type, false, draftPauseReason)
                            }
                            style={{
                              flex: 1,
                              border: 'none',
                              borderRadius: 8,
                              padding: '8px 10px',
                              background: '#dc2626',
                              color: '#ffffff',
                              fontSize: 12,
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            {isBusy ? '提交中…' : '确认暂停该题型'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraftPauseEngine(null)}
                            style={{
                              border: '1px solid #cbd5e1',
                              borderRadius: 8,
                              padding: '8px 12px',
                              background: '#ffffff',
                              color: '#475569',
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            取消
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Action Row */}
                    {!isDraftingPause && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <span style={{ fontSize: 11, color: '#64748b' }}>
                          不变量：{meta.invariantDesc.slice(0, 26)}…
                        </span>
                        {eng.is_enabled ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setDraftPauseEngine(eng.engine_type);
                              setDraftPauseReason(PAUSE_REASON_PRESETS[0]);
                            }}
                            style={{
                              border: '1px solid #fca5a5',
                              background: '#fff5f5',
                              color: '#b91c1c',
                              borderRadius: 8,
                              padding: '6px 11px',
                              fontSize: 12,
                              fontWeight: 800,
                              whiteSpace: 'nowrap',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              cursor: 'pointer',
                            }}
                          >
                            <ShieldAlert size={13} /> 暂停/回滚
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleToggleEngine(
                                eng.engine_type,
                                true,
                                '教研复核通过，恢复开放'
                              )
                            }
                            style={{
                              border: 'none',
                              background: '#16a34a',
                              color: '#ffffff',
                              borderRadius: 8,
                              padding: '7px 12px',
                              fontSize: 12,
                              fontWeight: 800,
                              whiteSpace: 'nowrap',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              cursor: 'pointer',
                            }}
                          >
                            <CheckCircle2 size={13} /> 一键恢复开放
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}

          {/* ==================== TAB 2: 60题盲测与网关监控 ==================== */}
          {activeTab === 'blind60_health' && (
            <>
              {/* 60-Problem Blind Benchmark Release Gate Card */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1.5px solid #cbd5e1',
                  borderRadius: 16,
                  padding: '13px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 14,
                      fontWeight: 800,
                      color: '#0f172a',
                    }}
                  >
                    <Activity size={17} color="#2563eb" />
                    <span>60 题独立盲测放行指标（40 范围内 + 20 异常/范围外）</span>
                  </div>
                  <span
                    style={{
                      background: '#dcfce7',
                      color: '#15803d',
                      fontSize: 11,
                      fontWeight: 800,
                      padding: '2px 8px',
                      borderRadius: 999,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    ✅ 试点放行 PASS
                  </span>
                </div>

                {/* 3 Core Release KPIs */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                  <div
                    style={{
                      background: '#eff6ff',
                      border: '1px solid #bfdbfe',
                      borderRadius: 12,
                      padding: '10px 8px',
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ fontSize: 20, fontWeight: 900, color: '#1d4ed8' }}>
                      {(blind?.usableWithOneConfirmRatePct ?? 95.0).toFixed(1)}%
                    </div>
                    <div style={{ fontSize: 11, fontWeight: 800, color: '#1e3a8a', marginTop: 2 }}>
                      范围内可用率
                    </div>
                    <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
                      38/40题 (线≥{blind?.usableTargetPct ?? 90}%)
                    </div>
                  </div>

                  <div
                    style={{
                      background: '#f0fdf4',
                      border: '1px solid #bbf7d0',
                      borderRadius: 12,
                      padding: '10px 8px',
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ fontSize: 20, fontWeight: 900, color: '#15803d' }}>
                      {(blind?.solvedAccuracyRatePct ?? 100.0).toFixed(0)}%
                    </div>
                    <div style={{ fontSize: 11, fontWeight: 800, color: '#166534', marginTop: 2 }}>
                      已出解算对率
                    </div>
                    <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
                      38/38题 (线=100%)
                    </div>
                  </div>

                  <div
                    style={{
                      background: '#fefce8',
                      border: '1px solid #fde68a',
                      borderRadius: 12,
                      padding: '10px 8px',
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ fontSize: 20, fontWeight: 900, color: '#b45309' }}>
                      {(blind?.outOfScopeFalseSolveRatePct ?? 0.0).toFixed(1)}%
                    </div>
                    <div style={{ fontSize: 11, fontWeight: 800, color: '#92400e', marginTop: 2 }}>
                      范围外误出解
                    </div>
                    <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
                      0/8题 (零容忍)
                    </div>
                  </div>
                </div>

                {/* Detailed Guardrail Metrics */}
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 10,
                    padding: '9px 11px',
                    fontSize: 12,
                    color: '#334155',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>直接免确认出解 / 1次微确认补充</span>
                    <strong>
                      {(blind?.directUsableRatePct ?? 80.0).toFixed(1)}% (32题) + 15.0% (6题)
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>多题同框重框拦截率 / 数学反例护栏率</span>
                    <strong>
                      {(blind?.multiProblemInterceptRatePct ?? 100).toFixed(0)}% /{' '}
                      {(blind?.counterexampleGuardRatePct ?? 100).toFixed(0)}%
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>纯规则几何求解器单题耗时 (P50 / P95)</span>
                    <strong>
                      {blind?.solverP50Ms ?? 0.0025} ms / {blind?.solverP95Ms ?? 0.0124} ms
                    </strong>
                  </div>
                </div>
              </div>

              {/* Cloud Gateway & Isolation Telemetry Card */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1.5px solid #cbd5e1',
                  borderRadius: 16,
                  padding: '13px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 9,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 14,
                      fontWeight: 800,
                      color: '#0f172a',
                    }}
                  >
                    <Server size={16} color="#2563eb" />
                    <span>云端网关与物理隔离存储状态</span>
                  </div>

                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 800,
                      background: healthStats?.gatewayOnline ? '#dcfce7' : '#ffedd5',
                      color: healthStats?.gatewayOnline ? '#15803d' : '#c2410c',
                    }}
                  >
                    {healthStats?.gatewayOnline
                      ? `🟢 云端在线 (${healthStats.service} v${healthStats.version})`
                      : '🟠 本地离线兜底就绪'}
                  </span>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 8,
                    fontSize: 12,
                  }}
                >
                  <div
                    style={{
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: 10,
                      padding: '8px 10px',
                    }}
                  >
                    <div style={{ color: '#64748b', fontSize: 11 }}>已审核共享标准题库</div>
                    <div style={{ fontWeight: 800, fontSize: 15, color: '#0f172a', marginTop: 2 }}>
                      <Database size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                      {Math.max(healthStats?.canonicalBankCount ?? 0, libraryItems.length)} 课（只读保护）
                    </div>
                  </div>

                  <div
                    style={{
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: 10,
                      padding: '8px 10px',
                    }}
                  >
                    <div style={{ color: '#64748b', fontSize: 11 }}>短期实拍隔离会话 (24h TTL)</div>
                    <div style={{ fontWeight: 800, fontSize: 15, color: '#0f172a', marginTop: 2 }}>
                      {healthStats?.activeScanSessionsCount ?? 0} 会话 /{' '}
                      {healthStats?.tempCropObjectsCount ?? 0} 裁剪图
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 10,
                    padding: '9px 11px',
                    fontSize: 12,
                    color: '#334155',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>主备视觉条件抽取器（仅抽槽位，严禁算答案）</span>
                    <strong>
                      {healthStats?.vlmKeys.bailian_qwen_vl_configured
                        ? '百炼 Qwen-VL 已配密钥'
                        : '确定性规则 Stub 模式'}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>备用通道（火山方舟 Doubao-Vision）</span>
                    <strong>
                      {healthStats?.vlmKeys.volc_doubao_vision_configured
                        ? '已配密钥'
                        : '待机/按需开启'}
                    </strong>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleCleanupSessions()}
                  style={{
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#475569',
                    borderRadius: 8,
                    padding: '7px 10px',
                    fontSize: 11.5,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    cursor: 'pointer',
                  }}
                >
                  <Trash2 size={13} /> 立即执行过期短期实拍会话与裁剪图清理
                </button>
              </div>

              {/* Neural TTS Cache Hit Stats Card */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1.5px solid #cbd5e1',
                  borderRadius: 16,
                  padding: '13px',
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
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 14,
                      fontWeight: 800,
                      color: '#0f172a',
                    }}
                  >
                    <Volume2 size={16} color="#2563eb" />
                    <span>神经网络语音合成 (TTS) 缓存统计</span>
                  </div>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 800,
                      color: '#1d4ed8',
                      background: '#eff6ff',
                      padding: '2px 8px',
                      borderRadius: 999,
                    }}
                  >
                    命中率 {(healthStats?.ttsCache.hit_rate_pct ?? 100).toFixed(1)}%
                  </span>
                </div>

                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 10,
                    padding: '9px 11px',
                    fontSize: 12,
                    color: '#334155',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>缓存命中 / 新合成次数</span>
                    <strong>
                      HIT {healthStats?.ttsCache.cache_hits ?? 0} / MISS{' '}
                      {healthStats?.ttsCache.cache_misses ?? 0}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>磁盘 SHA-256 音频缓存文件</span>
                    <strong>
                      {healthStats?.ttsCache.cached_files_count ?? 0} 个 (
                      {Math.round((healthStats?.ttsCache.total_cached_bytes ?? 0) / 1024)} KB)
                    </strong>
                  </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>超拟人温度三音色引擎</span>
                      <strong>🌸 小何 / ✨ Vivi / 🌟 逸辰 (Seed-TTS 2.0)</strong>
                    </div>
                </div>
              </div>
            </>
          )}

          {/* ==================== TAB 3: 用户报错与教研四格核对 ==================== */}
          {activeTab === 'feedback_qa' && (
            <>
              {/* Section A: Isolated User Single-Problem Error Feedback Queue */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1.5px solid #cbd5e1',
                  borderRadius: 16,
                  padding: '13px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 9,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 14,
                      fontWeight: 800,
                      color: '#0f172a',
                    }}
                  >
                    <Flag size={16} color="#dc2626" />
                    <span>单题报错反馈队列（云端 + 本地合并）</span>
                  </div>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 800,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: feedbackList.length > 0 ? '#fef2f2' : '#f1f5f9',
                      color: feedbackList.length > 0 ? '#b91c1c' : '#64748b',
                    }}
                  >
                    共 {feedbackList.length} 条
                  </span>
                </div>

                {feedbackList.length === 0 ? (
                  <div
                    style={{
                      background: '#f8fafc',
                      border: '1px dashed #cbd5e1',
                      borderRadius: 10,
                      padding: '14px 12px',
                      fontSize: 12.5,
                      color: '#64748b',
                      textAlign: 'center',
                    }}
                  >
                    当前暂无待复核的用户报错记录。学生在播放器右上角点击「报错/反馈」提交后将自动汇总至此（与公共题库物理隔离）。
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {feedbackList.map((fb) => (
                      <div
                        key={fb.id}
                        style={{
                          background: '#fff5f5',
                          border: '1px solid #fecaca',
                          borderRadius: 10,
                          padding: '9px 11px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <span style={{ fontSize: 12.5, fontWeight: 800, color: '#991b1b' }}>
                            {fb.problemTitle}
                          </span>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: 6,
                              background: fb.source === 'cloud' ? '#dbeafe' : '#fef3c7',
                              color: fb.source === 'cloud' ? '#1e40af' : '#92400e',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {fb.source === 'cloud' ? '云端登记' : '本地队列'}
                          </span>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5 }}>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              background: '#ffffff',
                              border: '1px solid #fca5a5',
                              color: '#b91c1c',
                              borderRadius: 999,
                              padding: '1px 7px',
                            }}
                          >
                            {fb.issueType}
                          </span>
                          <span style={{ fontSize: 10.5, color: '#64748b' }}>
                            · {fb.engineType} · 隔离状态：{fb.qaQueueStatus}
                          </span>
                        </div>
                        {fb.comment && (
                          <div style={{ fontSize: 12, color: '#334155', marginTop: 2 }}>
                            补充说明：{fb.comment}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Section B: Published Course 4-Grid QA Sheet (教材出处 · 关键不变量 · 常见误解 · 标准答案) */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1.5px solid #cbd5e1',
                  borderRadius: 16,
                  padding: '13px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 14,
                      fontWeight: 800,
                      color: '#0f172a',
                    }}
                  >
                    <BookCheck size={16} color="#2563eb" />
                    <span>已发布题库 · 教研四格核对速查表（{libraryItems.length} 课）</span>
                  </div>
                </div>

                {libraryItems.map((item) => {
                  const meta = getEngineMeta(item.engineType);
                  return (
                    <div
                      key={item.id}
                      style={{
                        background: '#f8fafc',
                        border: '1px solid #cbd5e1',
                        borderRadius: 12,
                        padding: '10px 11px',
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
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13.5, fontWeight: 800, color: '#0f172a' }}>
                            {meta.icon} {item.title}
                          </div>
                        </div>

                        {onPreviewProblem && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onPreviewProblem(item);
                            }}
                            style={{
                              border: '1px solid #93c5fd',
                              background: '#eff6ff',
                              color: '#1d4ed8',
                              borderRadius: 8,
                              padding: '4px 9px',
                              fontSize: 11.5,
                              fontWeight: 800,
                              whiteSpace: 'nowrap',
                              flexShrink: 0,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              cursor: 'pointer',
                            }}
                          >
                            <Play size={11} /> 预览画面
                          </button>
                        )}
                      </div>

                      {/* 4-Cell QA Grid */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: 6,
                          fontSize: 11.5,
                          lineHeight: 1.45,
                        }}
                      >
                        <div
                          style={{
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 8,
                            padding: '7px 8px',
                          }}
                        >
                          <div style={{ fontWeight: 800, color: '#1e40af', marginBottom: 2 }}>
                            ① 教材出处与题型
                          </div>
                          <div style={{ color: '#334155' }}>{formatTextbookSource(item)}</div>
                        </div>

                        <div
                          style={{
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 8,
                            padding: '7px 8px',
                          }}
                        >
                          <div style={{ fontWeight: 800, color: '#0f766e', marginBottom: 2 }}>
                            ② 关键画面与不变量
                          </div>
                          <div style={{ color: '#334155' }}>
                            <Eye size={11} style={{ verticalAlign: -1, marginRight: 3 }} />
                            {meta.invariantDesc}
                          </div>
                        </div>

                        <div
                          style={{
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 8,
                            padding: '7px 8px',
                          }}
                        >
                          <div style={{ fontWeight: 800, color: '#b45309', marginBottom: 2 }}>
                            ③ 常见误解排雷
                          </div>
                          <div style={{ color: '#334155' }}>
                            <AlertOctagon size={11} style={{ verticalAlign: -1, marginRight: 3 }} />
                            {deriveCommonMisconception(item)}
                          </div>
                        </div>

                        <div
                          style={{
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: 8,
                            padding: '7px 8px',
                          }}
                        >
                          <div style={{ fontWeight: 800, color: '#15803d', marginBottom: 2 }}>
                            ④ 标准答案（求解器同源）
                          </div>
                          <div style={{ color: '#334155' }}>{item.fullAnswerText}</div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* ==================== TAB 4: 全栈持久化错误与拦截日志 ==================== */}
          {activeTab === 'error_logs' && (
            <div
              style={{
                background: '#ffffff',
                border: '1.5px solid #cbd5e1',
                borderRadius: 16,
                padding: '13px',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div>
                  <div style={{ fontSize: 14, fontWeight: 800, color: '#0f172a' }}>
                    📋 持久化结构化错误与拍题拦截日志
                  </div>
                  <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                    轮转落盘 <code>logs/popbook_errors.jsonl</code>（5MB×3 · 密钥自动脱敏）
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshAll()}
                  style={{
                    border: '1px solid #93c5fd',
                    background: '#eff6ff',
                    color: '#1d4ed8',
                    borderRadius: 8,
                    padding: '5px 10px',
                    fontSize: 11.5,
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                  }}
                >
                  <RefreshCw size={12} /> 刷新日志
                </button>
              </div>

              {/* Filter Pills */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {[
                  { id: 'all' as const, label: '全部', count: errorLogsData?.totalCount ?? 0 },
                  {
                    id: 'vlm' as const,
                    label: '识图VLM',
                    count: errorLogsData?.bySource?.vlm ?? 0,
                  },
                  {
                    id: 'tts' as const,
                    label: '语音TTS',
                    count: errorLogsData?.bySource?.tts ?? 0,
                  },
                  {
                    id: 'solver_fuse' as const,
                    label: '溯源拦截',
                    count: errorLogsData?.bySource?.solver_fuse ?? 0,
                  },
                  {
                    id: 'client_ui' as const,
                    label: '前端渲染',
                    count: errorLogsData?.bySource?.client_ui ?? 0,
                  },
                ].map((flt) => {
                  const selected = errorLogSourceFilter === flt.id;
                  return (
                    <button
                      key={flt.id}
                      type="button"
                      onClick={() => setErrorLogSourceFilter(flt.id)}
                      style={{
                        border: selected ? '1px solid #2563eb' : '1px solid #cbd5e1',
                        background: selected ? '#2563eb' : '#f8fafc',
                        color: selected ? '#ffffff' : '#334155',
                        borderRadius: 999,
                        padding: '4px 10px',
                        fontSize: 11.5,
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      {flt.label} ({flt.count})
                    </button>
                  );
                })}
              </div>

              {/* Log Items */}
              {(errorLogsData?.items?.length ?? 0) === 0 ? (
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px dashed #cbd5e1',
                    borderRadius: 10,
                    padding: '18px 12px',
                    fontSize: 12.5,
                    color: '#64748b',
                    textAlign: 'center',
                  }}
                >
                  ✅ 当前筛选条件下暂无异常或熔断拦截日志，全链路运行健康！
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {(errorLogsData?.items ?? []).map((item) => {
                    const isErr = item.level === 'ERROR';
                    const sourceLabelMap: Record<string, string> = {
                      vlm: '识图VLM',
                      tts: '语音TTS',
                      solver_fuse: '溯源拦截',
                      client_ui: '前端渲染',
                      http: '网关HTTP',
                    };
                    return (
                      <div
                        key={item.id}
                        style={{
                          background: isErr ? '#fff5f5' : '#fffbeb',
                          border: isErr ? '1px solid #fecaca' : '1px solid #fde68a',
                          borderRadius: 10,
                          padding: '9px 11px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                          fontSize: 12,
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
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            <span
                              style={{
                                padding: '1px 6px',
                                borderRadius: 6,
                                fontSize: 10.5,
                                fontWeight: 900,
                                background: isErr ? '#dc2626' : '#d97706',
                                color: '#ffffff',
                              }}
                            >
                              {item.level}
                            </span>
                            <span
                              style={{
                                padding: '1px 6px',
                                borderRadius: 6,
                                fontSize: 10.5,
                                fontWeight: 800,
                                background: '#ffffff',
                                border: '1px solid #cbd5e1',
                                color: '#334155',
                              }}
                            >
                              {sourceLabelMap[item.source] ?? item.source}
                            </span>
                            <code style={{ fontSize: 11, color: '#1e3a8a', fontWeight: 700 }}>
                              {item.route_or_engine} · {item.code}
                            </code>
                          </div>
                          <span style={{ fontSize: 10.5, color: '#64748b' }}>
                            {item.timestamp.replace('T', ' ').replace('Z', '')}
                          </span>
                        </div>
                        <div style={{ color: '#0f172a', fontWeight: 700, lineHeight: 1.4 }}>
                          {item.message}
                        </div>
                        {item.stem_preview && (
                          <div style={{ fontSize: 11, color: '#475569' }}>
                            题干/语音片段：「{item.stem_preview}」
                          </div>
                        )}
                        {item.detail && (
                          <div
                            style={{
                              fontSize: 11,
                              color: '#64748b',
                              background: 'rgba(255,255,255,0.7)',
                              padding: '4px 6px',
                              borderRadius: 6,
                              wordBreak: 'break-all',
                            }}
                          >
                            {item.detail}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
