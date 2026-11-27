import type {
  CameraPreset,
  SolutionScript,
  SolutionSpotlight,
  SolutionStep,
} from './schema';
import { formatNumber } from './numberAlgebraSolvers';

/* ============================================================================
 * Shared Helpers & Step Script Builder
 * ============================================================================ */

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function smoothWindow(p: number, start: number, end: number): number {
  if (end <= start) return p >= end ? 1 : 0;
  const t = clamp((p - start) / (end - start), 0, 1);
  return t * t * (3 - 2 * t);
}

function roundTo(val: number, decimals = 4): number {
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫'];
const circled = (i: number) => CIRCLED[i] ?? `${i + 1}.`;
const calcHoldMs = (text: string, keyMoment?: boolean) =>
  Math.max(2600, text.length * 165) + (keyMoment ? 600 : 0);

interface StepDraft {
  title: string;
  final?: boolean;
  text: string;
  formula?: string;
  camera?: CameraPreset;
  from?: number;
  to: number;
  moveMs: number;
  keyMoment?: boolean;
  spotlight?: SolutionSpotlight;
}

function finalizeDrafts(prefix: string, drafts: StepDraft[]): SolutionStep[] {
  let idxNum = 0;
  return drafts.map((d, i) => {
    const label = d.final ? `✅ ${d.title}` : `${circled(idxNum++)} ${d.title}`;
    return {
      id: `${prefix}_step_${i + 1}`,
      label,
      text: d.text,
      formula: d.formula,
      camera: d.camera,
      from: d.from,
      to: d.to,
      moveMs: d.moveMs,
      holdMs: calcHoldMs(d.text, d.keyMoment),
      keyMoment: d.keyMoment,
      spotlight: d.spotlight,
    };
  });
}

function pad2(n: number): string {
  return String(Math.floor(Math.abs(n))).padStart(2, '0');
}

function formatClockDigital(hour: number, minute: number): string {
  return `${hour}:${pad2(minute)}`;
}

function formatClockSpoken(hour: number, minute: number): string {
  if (minute === 0) return `${hour} 时整`;
  return `${hour} 时 ${minute} 分`;
}

/* ============================================================================
 * ENGINE 14: CLOCK_TIME_MONEY_3D
 * （一～三年级常见量：立体齿轮挂钟经过时间与夹角 & 人民币收银找零 & 进率阶梯台）
 * ============================================================================ */

export type ClockTimeMoneyMode = 'clock_elapsed' | 'money_change';

export type ClockVariant = 'recognize_time' | 'elapsed_span' | 'hands_angle';

export type MoneySubMode = 'cash_change' | 'unit_ladder';

export type UnitLadderCategory = 'mass' | 'length';

export interface DenominationItem {
  valueJiao: number;
  label: string;
  kind: 'bill' | 'coin';
  count: number;
  color: string;
  edgeColor: string;
}

export interface ClockTimeMoneyParams {
  mode: ClockTimeMoneyMode;

  // 1) clock_elapsed
  clockVariant?: ClockVariant;
  queryKind?: 'find_elapsed' | 'find_end' | 'find_start';
  startHour?: number;
  startMinute?: number;
  endHour?: number;
  endMinute?: number;
  elapsedMinutes?: number;

  // 2) money_change
  moneySubMode?: MoneySubMode;
  moneyVariant?: 'pay_change' | 'unit_convert' | 'add_sum';
  itemTitle?: string;
  priceYuan?: number;
  priceJiao?: number;
  priceFen?: number;
  paidYuan?: number;
  paidJiao?: number;
  paidFen?: number;
  amountFen?: number;
  itemFens?: number[];

  // 2b) unit_ladder (吨/千克/克 或 米/分米/厘米/毫米)
  ladderCategory?: UnitLadderCategory;
  fromStepIndex?: number;
  toStepIndex?: number;
  inputValue?: number;
}

export interface ClockElapsedDetail {
  variant: ClockVariant;
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  startDigital: string;
  endDigital: string;
  elapsedMinutes: number;
  elapsedHoursPart: number;
  elapsedRemMinutes: number;
  crossesWholeHour: boolean;
  firstBridgeHour: number;
  minutesToBridge: number;
  minutesAfterBridge: number;
  // Clock hand angles in degrees clockwise from 12 o'clock (strict 1:12 gear ratio!)
  startMinuteDeg: number;
  startHourDeg: number;
  endMinuteDeg: number;
  endHourDeg: number;
  // Hands angle at startHour:startMinute (or target time)
  hourExtraWalkDeg: number;
  rawBaseAngleDeg: number;
  acuteOrObtuseAngleDeg: number;
}

export interface MoneyChangeDetail {
  itemTitle: string;
  priceYuan: number;
  priceJiao: number;
  totalPriceJiao: number;
  paidYuan: number;
  paidJiao: number;
  totalPaidJiao: number;
  changeTotalJiao: number;
  changeYuan: number;
  changeJiao: number;
  needsBorrowOneYuan: boolean;
  borrowedYuanLeft: number;
  borrowedJiaoPool: number;
  paidItems: DenominationItem[];
  changeItems: DenominationItem[];
}

export interface UnitLadderDetail {
  category: UnitLadderCategory;
  stepLabels: string[];
  stepBaseFactor: number; // 1000 for mass, 10 for length
  fromIndex: number;
  toIndex: number;
  fromUnit: string;
  toUnit: string;
  hops: number; // positive = big unit to small unit (multiply), negative = small to big (divide)
  multiplierOrDivisor: number;
  zerosDelta: number;
  inputValue: number;
  outputValue: number;
}

export interface ClockTimeMoneySolution {
  mode: ClockTimeMoneyMode;
  isValid: boolean;
  clockDetail?: ClockElapsedDetail;
  moneyDetail?: MoneyChangeDetail;
  ladderDetail?: UnitLadderDetail;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface ClockTimeMoneySample {
  progress: number;
  phaseLabel: string;

  // Clock kinematics (1:12 gear coupled)
  currentElapsedMinutes: number;
  currentMinuteDeg: number;
  currentHourDeg: number;
  sweptSectorDeg: number;
  angleCaliperRatio: number;

  // Money & Unit Ladder kinematics
  paySlideRatio: number;
  borrowSplitRatio: number;
  changeReturnRatio: number;
  ladderHopRatio: number;

  formulaLocked: boolean;
}

const RMB_DENOMINATIONS: Array<{
  valueJiao: number;
  label: string;
  kind: 'bill' | 'coin';
  color: string;
  edgeColor: string;
}> = [
  { valueJiao: 1000, label: '100元', kind: 'bill', color: '#ef4444', edgeColor: '#991b1b' },
  { valueJiao: 500, label: '50元', kind: 'bill', color: '#10b981', edgeColor: '#065f46' },
  { valueJiao: 200, label: '20元', kind: 'bill', color: '#d97706', edgeColor: '#92400e' },
  { valueJiao: 100, label: '10元', kind: 'bill', color: '#3b82f6', edgeColor: '#1d4ed8' },
  { valueJiao: 50, label: '5元', kind: 'bill', color: '#8b5cf6', edgeColor: '#5b21b6' },
  { valueJiao: 10, label: '1元', kind: 'bill', color: '#65a30d', edgeColor: '#3f6212' },
  { valueJiao: 5, label: '5角', kind: 'coin', color: '#fbbf24', edgeColor: '#b45309' },
  { valueJiao: 1, label: '1角', kind: 'coin', color: '#cbd5e1', edgeColor: '#475569' },
];

function decomposeRmbJiao(totalJiao: number): DenominationItem[] {
  let rem = Math.max(0, Math.round(totalJiao));
  const out: DenominationItem[] = [];
  for (const d of RMB_DENOMINATIONS) {
    if (rem >= d.valueJiao) {
      const cnt = Math.floor(rem / d.valueJiao);
      rem -= cnt * d.valueJiao;
      out.push({ ...d, count: cnt });
    }
  }
  return out;
}

export const DEFAULT_CLOCK_TIME_MONEY_PRESETS: Record<string, ClockTimeMoneyParams> = {
  elapsed_840_to_925: {
    mode: 'clock_elapsed',
    clockVariant: 'elapsed_span',
    startHour: 8,
    startMinute: 40,
    endHour: 9,
    endMinute: 25,
  },
  angle_330_75deg: {
    mode: 'clock_elapsed',
    clockVariant: 'hands_angle',
    startHour: 3,
    startMinute: 30,
    endHour: 3,
    endMinute: 30,
  },
  recognize_745: {
    mode: 'clock_elapsed',
    clockVariant: 'recognize_time',
    startHour: 7,
    startMinute: 0,
    endHour: 7,
    endMinute: 45,
  },
  book_change_20_minus_16_8: {
    mode: 'money_change',
    moneySubMode: 'cash_change',
    itemTitle: '趣味数学绘本',
    priceYuan: 16,
    priceJiao: 8,
    paidYuan: 20,
    paidJiao: 0,
  },
  ladder_mass_ton_kg: {
    mode: 'money_change',
    moneySubMode: 'unit_ladder',
    ladderCategory: 'mass',
    fromStepIndex: 0,
    toStepIndex: 1,
    inputValue: 3,
  },
  ladder_length_m_cm: {
    mode: 'money_change',
    moneySubMode: 'unit_ladder',
    ladderCategory: 'length',
    fromStepIndex: 0,
    toStepIndex: 2,
    inputValue: 4,
  },
};

export function solveClockTimeMoney(params: ClockTimeMoneyParams): ClockTimeMoneySolution {
  if (params.mode === 'clock_elapsed') {
    const variant: ClockVariant = params.clockVariant ?? 'elapsed_span';
    const qKind = params.queryKind ?? 'find_elapsed';
    let startHour = clampInt(params.startHour ?? 8, 0, 23);
    let startMinute = clampInt(params.startMinute ?? 40, 0, 59);

    let endHour = clampInt(params.endHour ?? (variant === 'hands_angle' ? startHour : 9), 0, 23);
    let endMinute = clampInt(
      params.endMinute ?? (variant === 'hands_angle' ? startMinute : 25),
      0,
      59
    );

    if (variant === 'hands_angle') {
      endHour = startHour;
      endMinute = startMinute;
    } else if (qKind === 'find_end' && params.elapsedMinutes !== undefined) {
      const dur = Math.max(0, Math.round(params.elapsedMinutes));
      const eTot = startHour * 60 + startMinute + dur;
      endHour = Math.floor(eTot / 60) % 24;
      endMinute = eTot % 60;
    } else if (qKind === 'find_start' && params.elapsedMinutes !== undefined) {
      const dur = Math.max(0, Math.round(params.elapsedMinutes));
      const sTot = (((endHour * 60 + endMinute - dur) % 1440) + 1440) % 1440;
      startHour = Math.floor(sTot / 60) % 24;
      startMinute = sTot % 60;
    }

    const startTotalMin = startHour * 60 + startMinute;
    let endTotalMin = endHour * 60 + endMinute;
    if (variant !== 'hands_angle' && endTotalMin < startTotalMin) {
      endTotalMin += 12 * 60;
    }

    const elapsedMinutes = Math.max(0, endTotalMin - startTotalMin);
    const elapsedHoursPart = Math.floor(elapsedMinutes / 60);
    const elapsedRemMinutes = elapsedMinutes % 60;

    const firstBridgeHour = (startHour + 1) % 24;
    const minutesToBridge = startMinute === 0 ? 0 : 60 - startMinute;
    const crossesWholeHour =
      variant === 'elapsed_span' && startMinute > 0 && elapsedMinutes > minutesToBridge;
    const minutesAfterBridge = crossesWholeHour ? elapsedMinutes - minutesToBridge : 0;

    const sH12 = startHour % 12;
    const eH12 = Math.floor(endTotalMin / 60) % 12;
    const eMin = endTotalMin % 60;

    // Strict 1:12 gear ratio: minute = 6 deg/min, hour = 30 deg/hr + 0.5 deg/min
    const startMinuteDeg = startMinute * 6;
    const startHourDeg = sH12 * 30 + startMinute * 0.5;
    const endMinuteDeg = eMin * 6;
    const endHourDeg = eH12 * 30 + eMin * 0.5;

    const targetHour12 = variant === 'recognize_time' ? eH12 : sH12;
    const targetMin = variant === 'recognize_time' ? eMin : startMinute;
    const hourExtraWalkDeg = roundTo(targetMin * 0.5, 2);
    const rawBaseAngleDeg = Math.abs(targetHour12 * 30 - targetMin * 6);
    const diffDeg = Math.abs(targetHour12 * 30 + hourExtraWalkDeg - targetMin * 6);
    const acuteOrObtuseAngleDeg = roundTo(diffDeg > 180 ? 360 - diffDeg : diffDeg, 2);

    const startDigital = formatClockDigital(startHour, startMinute);
    const endDigital = formatClockDigital(endHour, endMinute);

    let eqLines: string[] = [];
    let summaryText = '';
    let fullAnswerText = '';

    if (variant === 'hands_angle') {
      const mGrid = roundTo(targetMin / 5, 2);
      eqLines = [
        `分针位置：${targetMin} 分指向刻度 ${formatNumber(mGrid)}，距 12 点顺时针 ${formatNumber(targetMin * 6)}°`,
        `时针联动（1:12 齿轮）：从数字 ${targetHour12}（${targetHour12 * 30}°）又多走 ${targetMin} × 0.5° = ${formatNumber(hourExtraWalkDeg)}°`,
        `真实夹角：|${formatNumber(targetHour12 * 30 + hourExtraWalkDeg)}° - ${formatNumber(targetMin * 6)}°| = ${formatNumber(acuteOrObtuseAngleDeg)}°`,
      ];
      summaryText = `${startDigital} 夹角 = ${formatNumber(acuteOrObtuseAngleDeg)}°`;
      fullAnswerText = `在 ${formatClockSpoken(startHour, startMinute)}，分针转到 ${formatNumber(targetMin * 6)} 度，时针不仅过了数字 ${targetHour12}，还跟着分针多走了 ${formatNumber(hourExtraWalkDeg)} 度到达 ${formatNumber(targetHour12 * 30 + hourExtraWalkDeg)} 度，所以两针夹角是 ${formatNumber(acuteOrObtuseAngleDeg)} 度。`;
    } else if (variant === 'recognize_time') {
      const displayHour12 = endHour === 0 ? 12 : endHour > 12 ? endHour - 12 : endHour;
      eqLines = [
        `看粗短时针：走过数字 ${displayHour12}，还没到 ${(displayHour12 % 12) + 1}，确定是 ${endHour} 时`,
        `看细长分针：1 大格 = 5 分，走了 ${formatNumber(endMinute / 5)} 大格即 ${endMinute} 分`,
        `钟面时刻写作 ${endDigital}（读作 ${formatClockSpoken(endHour, endMinute)}）`,
      ];
      summaryText = `时刻 = ${endDigital}（${formatClockSpoken(endHour, endMinute)}）`;
      fullAnswerText = `粗短时针走过数字 ${displayHour12} 表示 ${endHour} 时，细长分针走过 ${endMinute} 小格表示 ${endMinute} 分，合起来就是 ${formatClockSpoken(endHour, endMinute)}。`;
    } else {
      const spanDesc =
        elapsedHoursPart > 0
          ? elapsedRemMinutes > 0
            ? `${elapsedHoursPart} 小时 ${elapsedRemMinutes} 分钟（共 ${elapsedMinutes} 分钟）`
            : `${elapsedHoursPart} 小时（共 ${elapsedMinutes} 分钟）`
          : `${elapsedMinutes} 分钟`;
      if (crossesWholeHour && elapsedMinutes < 120) {
        eqLines = [
          `第 1 段凑整点：${startDigital} → ${formatClockDigital(firstBridgeHour, 0)}，走了 60 - ${startMinute} = ${minutesToBridge} 分钟`,
          `第 2 段整点后：${formatClockDigital(firstBridgeHour, 0)} → ${endDigital}，又走了 ${minutesAfterBridge} 分钟`,
          `合计经过时间：${minutesToBridge} + ${minutesAfterBridge} = ${elapsedMinutes} 分钟`,
        ];
      } else {
        eqLines = [
          `起始时刻：${startDigital}，结束时刻：${endDigital}`,
          `结束减起始换算：共跨越 ${elapsedMinutes} 小格`,
          `经过时间 = ${spanDesc}`,
        ];
      }
      summaryText =
        qKind === 'find_end'
          ? `到达时刻 ${endDigital}（${formatClockSpoken(endHour, endMinute)}）`
          : qKind === 'find_start'
            ? `起始时刻 ${startDigital}（${formatClockSpoken(startHour, startMinute)}）`
            : `经过 ${elapsedMinutes} 分钟`;
      fullAnswerText =
        qKind === 'find_end'
          ? `从 ${formatClockSpoken(startHour, startMinute)} 开始经过 ${elapsedMinutes} 分钟，满 60 分向时进 1，到达时刻是 ${formatClockSpoken(endHour, endMinute)}。`
          : qKind === 'find_start'
            ? `从结束时刻 ${formatClockSpoken(endHour, endMinute)} 往前倒推 ${elapsedMinutes} 分钟，起始时刻是 ${formatClockSpoken(startHour, startMinute)}。`
            : crossesWholeHour && elapsedMinutes < 120
              ? `从 ${formatClockSpoken(startHour, startMinute)} 先走到 ${firstBridgeHour} 时整经过了 ${minutesToBridge} 分钟，再走到 ${formatClockSpoken(endHour, endMinute)} 又经过了 ${minutesAfterBridge} 分钟，一共经过了 ${minutesToBridge} + ${minutesAfterBridge} = ${elapsedMinutes} 分钟。`
              : `从 ${formatClockSpoken(startHour, startMinute)} 到 ${formatClockSpoken(endHour, endMinute)}，分针一共扫过了 ${elapsedMinutes} 小格，经过时间是 ${elapsedMinutes} 分钟。`;
    }

    return {
      mode: 'clock_elapsed',
      isValid: true,
      clockDetail: {
        variant,
        startHour,
        startMinute,
        endHour,
        endMinute,
        startDigital,
        endDigital,
        elapsedMinutes,
        elapsedHoursPart,
        elapsedRemMinutes,
        crossesWholeHour,
        firstBridgeHour,
        minutesToBridge,
        minutesAfterBridge,
        startMinuteDeg,
        startHourDeg,
        endMinuteDeg,
        endHourDeg,
        hourExtraWalkDeg,
        rawBaseAngleDeg,
        acuteOrObtuseAngleDeg,
      },
      equationLines: eqLines,
      summaryText,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 2) money_change: cash_change OR unit_ladder
  // =========================================================================
  const subMode: MoneySubMode = params.moneySubMode ?? 'cash_change';

  if (subMode === 'unit_ladder') {
    const category: UnitLadderCategory = params.ladderCategory ?? 'mass';
    const stepLabels =
      category === 'mass' ? ['吨', '千克', '克'] : ['米', '分米', '厘米', '毫米'];
    const stepBaseFactor = category === 'mass' ? 1000 : 10;
    const maxIdx = stepLabels.length - 1;
    const fromIndex = clampInt(params.fromStepIndex ?? 0, 0, maxIdx);
    let toIndex = clampInt(params.toStepIndex ?? 1, 0, maxIdx);
    if (toIndex === fromIndex) {
      toIndex = Math.min(maxIdx, fromIndex + 1);
    }

    const hops = toIndex - fromIndex; // >0 downwards (big -> small), <0 upwards (small -> big)
    const absHops = Math.abs(hops);
    const multiplierOrDivisor = Math.pow(stepBaseFactor, absHops);
    const zerosPerStep = category === 'mass' ? 3 : 1;
    const zerosDelta = absHops * zerosPerStep;
    const inputValue = clamp(Number(params.inputValue ?? 3), 0.1, 99000);
    const outputValue =
      hops >= 0
        ? roundTo(inputValue * multiplierOrDivisor, 6)
        : roundTo(inputValue / multiplierOrDivisor, 6);

    const fromUnit = stepLabels[fromIndex];
    const toUnit = stepLabels[toIndex];
    const eqLines =
      hops >= 0
        ? [
            `相邻单位进率：1 ${stepLabels[0]} = ${stepBaseFactor} ${stepLabels[1]}（每下一级 × ${stepBaseFactor}）`,
            `从「${fromUnit}」往下跳 ${absHops} 级到「${toUnit}」：进率是 ${multiplierOrDivisor}（末尾添 ${zerosDelta} 个 0）`,
            `换算结果：${formatNumber(inputValue)} ${fromUnit} = ${formatNumber(inputValue)} × ${multiplierOrDivisor} = ${formatNumber(outputValue)} ${toUnit}`,
          ]
        : [
            `相邻单位进率：${stepBaseFactor} ${stepLabels[1]} = 1 ${stepLabels[0]}（每上一级 ÷ ${stepBaseFactor}）`,
            `从「${fromUnit}」往上跳 ${absHops} 级到「${toUnit}」：除以 ${multiplierOrDivisor}（去掉或左移 ${zerosDelta} 位）`,
            `换算结果：${formatNumber(inputValue)} ${fromUnit} = ${formatNumber(inputValue)} ÷ ${multiplierOrDivisor} = ${formatNumber(outputValue)} ${toUnit}`,
          ];

    const summaryText = `${formatNumber(inputValue)}${fromUnit} = ${formatNumber(outputValue)}${toUnit}`;
    const fullAnswerText =
      hops >= 0
        ? `高级单位化低级单位要乘进率：从 ${fromUnit} 往下走 ${absHops} 级到 ${toUnit}，乘 ${multiplierOrDivisor}，得到 ${formatNumber(inputValue)} ${fromUnit} 等于 ${formatNumber(outputValue)} ${toUnit}。`
        : `低级单位聚高级单位要除以进率：从 ${fromUnit} 往上走 ${absHops} 级到 ${toUnit}，除以 ${multiplierOrDivisor}，得到 ${formatNumber(inputValue)} ${fromUnit} 等于 ${formatNumber(outputValue)} ${toUnit}。`;

    return {
      mode: 'money_change',
      isValid: true,
      ladderDetail: {
        category,
        stepLabels,
        stepBaseFactor,
        fromIndex,
        toIndex,
        fromUnit,
        toUnit,
        hops,
        multiplierOrDivisor,
        zerosDelta,
        inputValue,
        outputValue,
      },
      equationLines: eqLines,
      summaryText,
      fullAnswerText,
    };
  }

  // cash_change (and rmb unit_convert / add_sum)
  if (params.moneyVariant === 'unit_convert' && params.amountFen !== undefined) {
    const amtFen = Math.max(1, Math.round(params.amountFen));
    const y = Math.floor(amtFen / 100);
    const j = Math.floor((amtFen % 100) / 10);
    const f = amtFen % 10;
    const totJiao = roundTo(amtFen / 10, 2);
    const paidItems = decomposeRmbJiao(Math.max(1, Math.round(amtFen / 10)));
    const cnParts = [
      y > 0 ? `${y}元` : '',
      j > 0 ? `${j}角` : y > 0 && f > 0 ? '零' : '',
      f > 0 ? `${f}分` : '',
    ].join('');
    const eqLines = [
      `人民币十进率：1 元 = 10 角 = 100 分，1 角 = 10 分`,
      `逐位拆解：${y} 元 = ${y * 100} 分，${j} 角 = ${j * 10} 分${f > 0 ? `，另加 ${f} 分` : ''}`,
      `折算总分：${cnParts} = ${formatNumber(totJiao)} 角 = ${amtFen} 分`,
    ];
    return {
      mode: 'money_change',
      isValid: true,
      moneyDetail: {
        itemTitle: '人民币换算',
        priceYuan: y,
        priceJiao: j,
        totalPriceJiao: Math.max(1, Math.round(amtFen / 10)),
        paidYuan: y,
        paidJiao: j,
        totalPaidJiao: Math.max(1, Math.round(amtFen / 10)),
        changeTotalJiao: 0,
        changeYuan: 0,
        changeJiao: 0,
        needsBorrowOneYuan: false,
        borrowedYuanLeft: y,
        borrowedJiaoPool: j,
        paidItems,
        changeItems: [],
      },
      equationLines: eqLines,
      summaryText: `${cnParts} = ${amtFen}分`,
      fullAnswerText: `按照 1 元等于 10 角等于 100 分换算，${y > 0 ? `${y} 元是 ${y * 100} 分，` : ''}${j > 0 ? `${j} 角是 ${j * 10} 分，` : ''}${f > 0 ? `加上 ${f} 分，` : ''}合起来一共是 ${amtFen} 分（即 ${formatNumber(totJiao)} 角）。`,
    };
  }

  if (params.moneyVariant === 'add_sum' && Array.isArray(params.itemFens) && params.itemFens.length > 0) {
    const sumFen = params.itemFens.reduce((a, b) => a + Math.max(0, Math.round(b)), 0);
    const y = Math.floor(sumFen / 100);
    const j = Math.floor((sumFen % 100) / 10);
    const f = sumFen % 10;
    const paidItems = decomposeRmbJiao(Math.max(1, Math.round(sumFen / 10)));
    const cnSum =
      [y > 0 ? `${y}元` : '', j > 0 ? `${j}角` : '', f > 0 ? `${f}分` : ''].join('') || '0元';
    const eqLines = [
      `各项折成整数分相加：${params.itemFens.map((v) => `${v}分`).join(' + ')} = ${sumFen} 分`,
      `满 10 分进 1 角，满 10 角进 1 元`,
      `合计应付：${cnSum}（${formatNumber(roundTo(sumFen / 100, 2))} 元）`,
    ];
    return {
      mode: 'money_change',
      isValid: true,
      moneyDetail: {
        itemTitle: params.itemTitle ?? '购物合计',
        priceYuan: y,
        priceJiao: j,
        totalPriceJiao: Math.max(1, Math.round(sumFen / 10)),
        paidYuan: y,
        paidJiao: j,
        totalPaidJiao: Math.max(1, Math.round(sumFen / 10)),
        changeTotalJiao: 0,
        changeYuan: 0,
        changeJiao: 0,
        needsBorrowOneYuan: false,
        borrowedYuanLeft: y,
        borrowedJiaoPool: j,
        paidItems,
        changeItems: [],
      },
      equationLines: eqLines,
      summaryText: `合计 ${cnSum}`,
      fullAnswerText: `把各项商品金额统一换算相加得 ${sumFen} 分，满十进一折合人民币一共是 ${cnSum}。`,
    };
  }

  const itemTitle = params.itemTitle ?? '趣味数学绘本';
  const priceYuan = clampInt(params.priceYuan ?? 16, 0, 999);
  const priceJiao = clampInt(params.priceJiao ?? 8, 0, 9);
  const totalPriceJiao = Math.max(1, priceYuan * 10 + priceJiao);

  let paidYuan = clampInt(params.paidYuan ?? 20, 1, 1000);
  const paidJiao = clampInt(params.paidJiao ?? 0, 0, 9);
  if (paidYuan * 10 + paidJiao < totalPriceJiao) {
    paidYuan = Math.ceil(totalPriceJiao / 10);
  }
  const totalPaidJiao = paidYuan * 10 + paidJiao;
  const changeTotalJiao = totalPaidJiao - totalPriceJiao;
  const changeYuan = Math.floor(changeTotalJiao / 10);
  const changeJiao = changeTotalJiao % 10;

  const needsBorrowOneYuan = paidJiao < priceJiao;
  const borrowedYuanLeft = needsBorrowOneYuan ? paidYuan - 1 : paidYuan;
  const borrowedJiaoPool = needsBorrowOneYuan ? paidJiao + 10 : paidJiao;

  const paidItems = decomposeRmbJiao(totalPaidJiao);
  const changeItems = decomposeRmbJiao(changeTotalJiao);

  const priceStr = priceJiao > 0 ? `${priceYuan}元${priceJiao}角` : `${priceYuan}元`;
  const paidStr = paidJiao > 0 ? `${paidYuan}元${paidJiao}角` : `${paidYuan}元`;
  const changeStr =
    changeTotalJiao === 0
      ? '0元（刚好付清）'
      : changeJiao > 0
        ? changeYuan > 0
          ? `${changeYuan}元${changeJiao}角`
          : `${changeJiao}角`
        : `${changeYuan}元`;

  const eqLines = needsBorrowOneYuan
    ? [
        `拆整元退位：1 元 = 10 角，把付出的 ${paidStr} 拆成 ${borrowedYuanLeft} 元 ${borrowedJiaoPool} 角`,
        `元减元、角减角：${borrowedYuanLeft} 元 - ${priceYuan} 元 = ${changeYuan} 元，${borrowedJiaoPool} 角 - ${priceJiao} 角 = ${changeJiao} 角`,
        `应找回零钱：${changeStr}（共 ${changeTotalJiao} 角）`,
      ]
    : [
        `付出人民币：${paidStr}，商品标价：${priceStr}`,
        `元减元、角减角：${paidYuan} 元 - ${priceYuan} 元 = ${changeYuan} 元，${paidJiao} 角 - ${priceJiao} 角 = ${changeJiao} 角`,
        `应找回零钱：${changeStr}`,
      ];

  const summaryText = `找回 ${changeStr}`;
  const changeSpokenPhrase =
    changeYuan > 0
      ? `${changeYuan} 元${changeJiao > 0 ? ` ${changeJiao} 角` : ''}`
      : `${changeJiao} 角`;
  const fullAnswerText = needsBorrowOneYuan
    ? `买 ${priceYuan} 元 ${priceJiao} 角的商品付了 ${paidYuan} 元，因为 0 角不够减 ${priceJiao} 角，先把 ${paidYuan} 元拆成 ${borrowedYuanLeft} 元和 10 角，再用 ${borrowedYuanLeft} 减 ${priceYuan} 得 ${changeYuan} 元，10 减 ${priceJiao} 得 ${changeJiao} 角，一共找回 ${changeSpokenPhrase}。`
    : `付出 ${paidYuan} 元买 ${priceYuan} 元的商品，直接相减应找回 ${changeSpokenPhrase}。`;

  return {
    mode: 'money_change',
    isValid: true,
    moneyDetail: {
      itemTitle,
      priceYuan,
      priceJiao,
      totalPriceJiao,
      paidYuan,
      paidJiao,
      totalPaidJiao,
      changeTotalJiao,
      changeYuan,
      changeJiao,
      needsBorrowOneYuan,
      borrowedYuanLeft,
      borrowedJiaoPool,
      paidItems,
      changeItems,
    },
    equationLines: eqLines,
    summaryText,
    fullAnswerText,
  };
}

export function sampleClockTimeMoney(
  params: ClockTimeMoneyParams,
  solution: ClockTimeMoneySolution,
  rawProgress: number
): ClockTimeMoneySample {
  const progress = clamp(rawProgress, 0, 1);

  if (solution.mode === 'clock_elapsed' && solution.clockDetail) {
    const cd = solution.clockDetail;
    if (cd.variant === 'hands_angle') {
      const baseHour12 = cd.startHour % 12;
      const baseHourDeg = baseHour12 * 30;
      const minuteSweepRatio = smoothWindow(progress, 0.02, 0.35);
      const hourLinkageRatio = smoothWindow(progress, 0.38, 0.7);
      const angleCaliperRatio = smoothWindow(progress, 0.74, 0.96);

      const currentElapsedMinutes = cd.startMinute * minuteSweepRatio;
      const currentMinuteDeg = (cd.startMinute * 6 * minuteSweepRatio) % 360;
      const currentHourDeg = (baseHourDeg + cd.hourExtraWalkDeg * hourLinkageRatio) % 360;
      const sweptSectorDeg = cd.acuteOrObtuseAngleDeg * angleCaliperRatio;

      const phaseLabel =
        progress <= 0.37
          ? `① 分针顺时针转到 ${formatNumber(cd.startMinute * 6)}°`
          : progress <= 0.73
            ? `② 时针联动多走 ${formatNumber(cd.hourExtraWalkDeg)}° → ${formatNumber(baseHourDeg + cd.hourExtraWalkDeg)}°`
            : `${cd.startDigital} 夹角 = ${formatNumber(cd.acuteOrObtuseAngleDeg)}°`;

      return {
        progress,
        phaseLabel,
        currentElapsedMinutes,
        currentMinuteDeg,
        currentHourDeg,
        sweptSectorDeg,
        angleCaliperRatio,
        paySlideRatio: 0,
        borrowSplitRatio: 0,
        changeReturnRatio: 0,
        ladderHopRatio: 0,
        formulaLocked: progress >= 0.9,
      };
    }

    const sweepT = smoothWindow(progress, 0.12, 0.82);
    const currentElapsedMinutes = cd.elapsedMinutes * sweepT;
    const baseHour12 = cd.startHour % 12;
    const currentTotalMinFromHour = cd.startMinute + currentElapsedMinutes;
    const currentMinuteDeg = (currentTotalMinFromHour * 6) % 360;
    const currentHourDeg = (baseHour12 * 30 + currentTotalMinFromHour * 0.5) % 360;
    const angleCaliperRatio = smoothWindow(progress, 0.42, 0.76);
    const sweptSectorDeg = currentElapsedMinutes * 6;

    const phaseLabel =
      progress < 0.2
        ? `起始时刻 ${cd.startDigital}`
        : progress < 0.88
          ? `齿轮联动扫过 ${Math.round(currentElapsedMinutes)} 分钟`
          : solution.summaryText;

    return {
      progress,
      phaseLabel,
      currentElapsedMinutes,
      currentMinuteDeg,
      currentHourDeg,
      sweptSectorDeg,
      angleCaliperRatio,
      paySlideRatio: 0,
      borrowSplitRatio: 0,
      changeReturnRatio: 0,
      ladderHopRatio: 0,
      formulaLocked: progress >= 0.9,
    };
  }

  // money_change
  const paySlideRatio = smoothWindow(progress, 0.05, 0.35);
  const borrowSplitRatio = smoothWindow(progress, 0.35, 0.68);
  const changeReturnRatio = smoothWindow(progress, 0.68, 0.94);
  const ladderHopRatio = smoothWindow(progress, 0.15, 0.82);

  let phaseLabel = solution.summaryText;
  if (solution.ladderDetail) {
    const ld = solution.ladderDetail;
    phaseLabel =
      progress < 0.25
        ? `起点单位：${formatNumber(ld.inputValue)}${ld.fromUnit}`
        : progress < 0.82
          ? `阶梯跨越 ${Math.abs(ld.hops)} 级（进率 ${ld.multiplierOrDivisor}）`
          : ld. category === 'mass'
            ? `质量换算：${solution.summaryText}`
            : `长度换算：${solution.summaryText}`;
  } else if (solution.moneyDetail) {
    const md = solution.moneyDetail;
    phaseLabel =
      progress < 0.35
        ? `递出人民币 ${md.paidYuan}元`
        : progress < 0.68
          ? md.needsBorrowOneYuan
            ? `1元拆10角：${md.borrowedYuanLeft}元 + ${md.borrowedJiaoPool}角`
            : '收银核对标价'
          : `找零完成：${solution.summaryText}`;
  }

  void params;
  return {
    progress,
    phaseLabel,
    currentElapsedMinutes: 0,
    currentMinuteDeg: 0,
    currentHourDeg: 0,
    sweptSectorDeg: 0,
    angleCaliperRatio: 0,
    paySlideRatio,
    borrowSplitRatio,
    changeReturnRatio,
    ladderHopRatio,
    formulaLocked: progress >= 0.86,
  };
}

export function buildClockTimeMoneyScript(
  params: ClockTimeMoneyParams,
  givenSolution?: ClockTimeMoneySolution,
  itemId = 'clock_money'
): SolutionStep[] {
  const sol = givenSolution ?? solveClockTimeMoney(params);

  if (sol.mode === 'clock_elapsed' && sol.clockDetail) {
    const cd = sol.clockDetail;
    if (cd.variant === 'hands_angle') {
      return finalizeDrafts(itemId, [
        {
          title: `先看分针转到的度数`,
          text: `先看细长的橙色分针：钟面一圈 360 度分成 60 小格，每走 1 分是 6 度。${cd.startMinute} 分时分针顺时针转到了 ${formatNumber(cd.startMinute * 6)} 度。`,
          formula: `分针角度 = ${cd.startMinute} × 6° = ${formatNumber(cd.startMinute * 6)}°`,
          camera: 'top_ortho',
          from: 0,
          to: 0.36,
          moveMs: 1500,
          spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
        },
        {
          title: `谨防陷阱：时针也跟着走了 ${formatNumber(cd.hourExtraWalkDeg)}°`,
          text: `千万别以为时针停在数字 ${cd.startHour % 12} 不动！时针与分针按 1 比 12 齿轮联动，每分钟走 0.5 度，所以时针多走了 ${formatNumber(cd.hourExtraWalkDeg)} 度到达 ${formatNumber((cd.startHour % 12) * 30 + cd.hourExtraWalkDeg)} 度！`,
          formula: `时针角度 = ${cd.startHour % 12} × 30° + ${formatNumber(cd.hourExtraWalkDeg)}° = ${formatNumber((cd.startHour % 12) * 30 + cd.hourExtraWalkDeg)}°`,
          camera: 'iso_45',
          from: 0.36,
          to: 0.72,
          moveMs: 1400,
          keyMoment: true,
          spotlight: { tone: 'focus', equationLines: [1], revealEquationLines: 2 },
        },
        {
          title: `算出两针真实夹角 ${formatNumber(cd.acuteOrObtuseAngleDeg)}°`,
          final: true,
          text: `分针指在 ${formatNumber(cd.startMinute * 6)} 度，时针联动到 ${formatNumber((cd.startHour % 12) * 30 + cd.hourExtraWalkDeg)} 度，两针真实夹角是 ${formatNumber(cd.acuteOrObtuseAngleDeg)} 度！`,
          formula: sol.summaryText,
          camera: 'top_ortho',
          from: 0.72,
          to: 1,
          moveMs: 1400,
          keyMoment: true,
          spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
        },
      ]);
    }

    const qKind = params.queryKind ?? 'find_elapsed';
    const conciseClockFinal =
      cd.variant === 'recognize_time'
        ? `看准时针与分针位置，当前钟面时刻正是 ${formatClockSpoken(cd.endHour, cd.endMinute)}！`
        : qKind === 'find_end'
          ? `从 ${formatClockSpoken(cd.startHour, cd.startMinute)} 经过 ${cd.elapsedMinutes} 分钟，到达时刻是 ${formatClockSpoken(cd.endHour, cd.endMinute)}！`
          : qKind === 'find_start'
            ? `从 ${formatClockSpoken(cd.endHour, cd.endMinute)} 倒推 ${cd.elapsedMinutes} 分钟，起始时刻是 ${formatClockSpoken(cd.startHour, cd.startMinute)}！`
            : cd.crossesWholeHour && cd.elapsedMinutes < 120
              ? `先凑整点走 ${cd.minutesToBridge} 分钟，再走 ${cd.minutesAfterBridge} 分钟，一共经过了 ${cd.elapsedMinutes} 分钟！`
              : `分针一共扫过 ${cd.elapsedMinutes} 小格，经过时间是 ${cd.elapsedMinutes} 分钟！`;

    return finalizeDrafts(itemId, [
      {
        title: `认准起始时刻 ${cd.startDigital}`,
        text: `先认准钟面上的起始时刻：蓝色粗短时针和橙色细长分针停在 ${formatClockSpoken(cd.startHour, cd.startMinute)}。`,
        formula: `起点 = ${cd.startDigital}`,
        camera: 'iso_45',
        from: 0,
        to: 0.18,
        moveMs: 1100,
        spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
      },
      {
        title: `拨动分针扫出绿色时间扇形`,
        text: cd.crossesWholeHour
          ? `把分针顺时针拨向终点：先从 ${formatClockSpoken(cd.startHour, cd.startMinute)} 凑整走到 ${cd.firstBridgeHour} 时整用了 ${cd.minutesToBridge} 分钟，再继续走 ${cd.minutesAfterBridge} 分钟到达终点！`
          : `把分针顺时针拨到 ${formatClockSpoken(cd.endHour, cd.endMinute)}，钟面上扫出的绿色扇形一共跨越了 ${cd.elapsedMinutes} 小格！`,
        formula: cd.crossesWholeHour
          ? `${cd.minutesToBridge} 分 + ${cd.minutesAfterBridge} 分 = ${cd.elapsedMinutes} 分`
          : `扫过 ${cd.elapsedMinutes} 小格 = ${cd.elapsedMinutes} 分钟`,
        camera: 'top_ortho',
        from: 0.18,
        to: 0.82,
        moveMs: 1650,
        keyMoment: true,
        spotlight: { tone: 'focus', walked: true, equationLines: [1], revealEquationLines: 2 },
      },
      {
        title: `合并得出经过时间`,
        final: true,
        text: conciseClockFinal,
        formula: sol.summaryText,
        camera: 'iso_45',
        from: 0.82,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
      },
    ]);
  }

  if (sol.ladderDetail) {
    const ld = sol.ladderDetail;
    return finalizeDrafts(itemId, [
      {
        title: `站上「${ld.fromUnit}」台阶看相邻进率`,
        text: `先看 3D 单位阶梯台：${ld.stepLabels[0]}、${ld.stepLabels[1]} 等相邻两级之间的进率是 ${ld.stepBaseFactor}。`,
        formula: `相邻进率 = ${ld.stepBaseFactor}`,
        camera: 'iso_45',
        from: 0,
        to: 0.22,
        moveMs: 1100,
        spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
      },
      {
        title: `连跳 ${Math.abs(ld.hops)} 级计算总进率`,
        text:
          ld.hops >= 0
            ? `从高级单位 ${ld.fromUnit} 往下跳 ${Math.abs(ld.hops)} 级到低级单位 ${ld.toUnit}，要乘 ${ld.multiplierOrDivisor}，也就是把数字放大 ${ld.multiplierOrDivisor} 倍！`
            : `从低级单位 ${ld.fromUnit} 往上跳 ${Math.abs(ld.hops)} 级到高级单位 ${ld.toUnit}，要除以 ${ld.multiplierOrDivisor}！`,
        formula: `总进率 = ${ld.multiplierOrDivisor}`,
        camera: 'side_low',
        from: 0.22,
        to: 0.78,
        moveMs: 1400,
        keyMoment: true,
        spotlight: { tone: 'focus', walked: true, equationLines: [1], revealEquationLines: 2 },
      },
      {
        title: `锁定单位换算答案`,
        final: true,
        text: `跨越 ${Math.abs(ld.hops)} 级总进率是 ${ld.multiplierOrDivisor}，换算得 ${formatNumber(ld.inputValue)} ${ld.fromUnit}等于 ${formatNumber(ld.outputValue)} ${ld.toUnit}！`,
        formula: sol.summaryText,
        camera: 'iso_45',
        from: 0.78,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
      },
    ]);
  }

  const md = sol.moneyDetail!;
  return finalizeDrafts(itemId, [
    {
      title: `递出 ${md.paidYuan} 元核对商品标价`,
      text: `商品标价是 ${md.priceYuan} 元 ${md.priceJiao} 角，我们在收银台上递出 ${md.paidYuan} 元纸币。`,
      formula: `应付 ${md.priceYuan}元${md.priceJiao}角 ｜ 实付 ${md.paidYuan}元`,
      camera: 'iso_45',
      from: 0,
      to: 0.34,
      moveMs: 1150,
      spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
    },
    {
      title: md.needsBorrowOneYuan ? `拆 1 元化 10 角退位减` : `元减元、角减角对齐计算`,
      text: md.needsBorrowOneYuan
        ? `0 角不够减 ${md.priceJiao} 角怎么办？从 ${md.paidYuan} 元里抽出 1 元换成 10 枚 1 角硬币，变成 ${md.borrowedYuanLeft} 元加 10 角就好减啦！`
        : `直接用元减元、角减角算出差额。`,
      formula: `${md.borrowedYuanLeft}元 - ${md.priceYuan}元 = ${md.changeYuan}元，${md.borrowedJiaoPool}角 - ${md.priceJiao}角 = ${md.changeJiao}角`,
      camera: 'top_ortho',
      from: 0.34,
      to: 0.76,
      moveMs: 1350,
      keyMoment: true,
      spotlight: { tone: 'focus', equationLines: [1], revealEquationLines: 2 },
    },
    {
      title: `清点找回的纸币与硬币`,
      final: true,
      text: `付 ${md.paidYuan} 元买 ${md.priceYuan} 元 ${md.priceJiao} 角商品，一共应找回 ${md.changeYuan} 元 ${md.changeJiao} 角！`,
      formula: sol.summaryText,
      camera: 'iso_45',
      from: 0.76,
      to: 1,
      moveMs: 1200,
      keyMoment: true,
      spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
    },
  ]);
}

export function buildClockTimeMoneyScriptObject(
  params: ClockTimeMoneyParams,
  givenSolution?: ClockTimeMoneySolution,
  itemId = 'clock_money'
): SolutionScript {
  const sol = givenSolution ?? solveClockTimeMoney(params);
  const steps = buildClockTimeMoneyScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.summaryText}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}

/* ============================================================================
 * ENGINE 15: PROTRACTOR_SHADOW_3D
 * （四～六年级测量进阶：3D 量角器内外圈防错 & 六上复合阴影面积 & 六下比例尺）
 * ============================================================================ */

export type ProtractorShadowMode =
  | 'protractor_measure'
  | 'composite_shadow'
  | 'scale_map'
  | 'sightline_blind_zone';

export type ProtractorVariant = 'read_draw_angle' | 'perp_shortest';

export type CompositeShadowVariant =
  | 'square_minus_circle'
  | 'circle_minus_square'
  | 'leaf_overlap';

export interface ProtractorShadowParams {
  mode: ProtractorShadowMode;

  // 1) protractor_measure
  protractorVariant?: ProtractorVariant;
  angleDeg?: number;
  baseRaySide?: 'right' | 'left';
  initialTiltDeg?: number;
  perpHeightCm?: number;
  queryRelation?:
    | 'complement'
    | 'supplement'
    | 'adjacent_supplement'
    | 'both_comp_supp'
    | 'vertical_opposite'
    | 'classify_and_relations';

  // 2) composite_shadow (六上圆与正方形三大经典阴影模型)
  shadowVariant?: CompositeShadowVariant;
  radiusCm?: number;
  squareSideCm?: number;
  piApprox?: number;

  // 3) scale_map (六下比例尺)
  scaleQueryKind?: 'find_actual' | 'find_map' | 'find_scale';
  mapDistanceCm?: number;
  scaleAntecedent?: number;
  scaleDenominator?: number;
  actualDistanceCm?: number;
  targetUnit?: 'km' | 'm' | 'cm';

  // 4) sightline_blind_zone (四上/六上观察的范围：视点遮挡与地面盲区)
  observerEyeHeightM?: number;
  wallHeightM?: number;
  observerToWallDistM?: number;
  unitLabel?: string;
}

export interface SightlineBlindZoneDetail {
  observerEyeHeightM: number;
  wallHeightM: number;
  observerToWallDistM: number;
  heightDropToWallM: number;
  blindZoneWidthM: number;
  rayGroundLandingDistM: number;
  higherEyeDemoM: number;
  shrunkBlindZoneWidthM: number;
  unitLabel: string;
}

export interface ProtractorMeasureDetail {
  variant: ProtractorVariant;
  angleDeg: number;
  angleClassLabel: string;
  baseRaySide: 'right' | 'left';
  scaleRingToRead: 'inner' | 'outer';
  scaleRingLabel: string;
  wrongComplementDeg: number;
  initialTiltDeg: number;
  // perp_shortest fields
  perpHeightCm: number;
  slantedLengthsCm: number[];
}

export interface CompositeShadowDetail {
  variant: CompositeShadowVariant;
  radiusCm: number;
  diameterCm: number;
  piApprox: number;
  squareSideCm: number;
  squareAreaCm2: number;
  circleOrSectorSumAreaCm2: number;
  shadowAreaCm2: number;
  coeffR2: number; // 0.86 for outer-square-inner-circle, 1.14 for outer-circle-inner-square, 0.57 for leaf
  modelTitle: string;
}

export interface ScaleMapDetail {
  mapDistanceCm: number;
  scaleDenominator: number;
  targetUnit: 'km' | 'm';
  unitLabel: string;
  cmPerTargetUnit: number; // 100000 for km (5 zeros!), 100 for m (2 zeros)
  zerosToShift: number;
  oneCmRepresentsTarget: number;
  actualDistanceCm: number;
  actualDistanceTarget: number;
}

export interface ProtractorShadowSolution {
  mode: ProtractorShadowMode;
  isValid: boolean;
  protractorDetail?: ProtractorMeasureDetail;
  shadowDetail?: CompositeShadowDetail;
  scaleDetail?: ScaleMapDetail;
  sightlineDetail?: SightlineBlindZoneDetail;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface ProtractorShadowSample {
  progress: number;
  phaseLabel: string;

  // Protractor alignment kinematics
  vertexSnapRatio: number;
  zeroLineRotateRatio: number;
  scaleSweepRatio: number;

  // Composite shadow plate lift & subtract kinematics
  plateSeparateRatio: number;
  cutoutSubtractRatio: number;
  shadowGlowRatio: number;

  // Scale map zoom & ruler bridge kinematics
  scaleMagnifyRatio: number;
  unitShiftRatio: number;

  formulaLocked: boolean;
}

export const DEFAULT_PROTRACTOR_SHADOW_PRESETS: Record<string, ProtractorShadowParams> = {
  protractor_inner_60: {
    mode: 'protractor_measure',
    protractorVariant: 'read_draw_angle',
    angleDeg: 60,
    baseRaySide: 'right',
    initialTiltDeg: 18,
  },
  protractor_outer_125: {
    mode: 'protractor_measure',
    protractorVariant: 'read_draw_angle',
    angleDeg: 125,
    baseRaySide: 'left',
    initialTiltDeg: -16,
  },
  perp_distance_shortest: {
    mode: 'protractor_measure',
    protractorVariant: 'perp_shortest',
    angleDeg: 90,
    perpHeightCm: 4,
  },
  shadow_square_minus_circle: {
    mode: 'composite_shadow',
    shadowVariant: 'square_minus_circle',
    radiusCm: 4,
    piApprox: 3.14,
  },
  shadow_circle_minus_square: {
    mode: 'composite_shadow',
    shadowVariant: 'circle_minus_square',
    radiusCm: 5,
    piApprox: 3.14,
  },
  shadow_leaf_overlap: {
    mode: 'composite_shadow',
    shadowVariant: 'leaf_overlap',
    radiusCm: 4,
    piApprox: 3.14,
  },
  scale_city_2m: {
    mode: 'scale_map',
    mapDistanceCm: 4.5,
    scaleDenominator: 2000000,
    targetUnit: 'km',
  },
};

export function solveProtractorShadow(
  params: ProtractorShadowParams
): ProtractorShadowSolution {
  if (params.mode === 'protractor_measure') {
    const variant: ProtractorVariant = params.protractorVariant ?? 'read_draw_angle';
    const angleDeg = clampInt(params.angleDeg ?? 60, 10, 170);
    const baseRaySide: 'right' | 'left' = params.baseRaySide ?? 'right';
    const scaleRingToRead = baseRaySide === 'right' ? 'inner' : 'outer';
    const scaleRingLabel = scaleRingToRead === 'inner' ? '内圈刻度' : '外圈刻度';
    const wrongComplementDeg = 180 - angleDeg;
    const initialTiltDeg = clamp(Number(params.initialTiltDeg ?? 18), -35, 35);
    const perpHeightCm = clamp(Number(params.perpHeightCm ?? 4), 2, 8);
    const slantedLengthsCm = [-4, -2, 0, 2.5, 4.5].map((dx) =>
      roundTo(Math.hypot(dx, perpHeightCm), 2)
    );

    const angleClassLabel =
      angleDeg < 90
        ? '锐角'
        : angleDeg === 90
          ? '直角'
          : angleDeg < 180
            ? '钝角'
            : angleDeg === 180
              ? '平角'
              : '周角';

    if (variant === 'perp_shortest') {
      const eqLines = [
        `从直线外一点 P 向直线引多条线段：斜线段长度分别为 ${slantedLengthsCm[0]} cm、${slantedLengthsCm[1]} cm、${slantedLengthsCm[3]} cm`,
        `当夹角刚好成 90° 直角（PO ⊥ 直线）时，垂线段长度 = ${formatNumber(perpHeightCm)} cm`,
        `几何公理：点到直线的距离，垂线段最短（${formatNumber(perpHeightCm)} cm < 所有斜线段）`,
      ];
      return {
        mode: 'protractor_measure',
        isValid: true,
        protractorDetail: {
          variant,
          angleDeg: 90,
          angleClassLabel: '直角',
          baseRaySide,
          scaleRingToRead,
          scaleRingLabel,
          wrongComplementDeg: 90,
          initialTiltDeg,
          perpHeightCm,
          slantedLengthsCm,
        },
        equationLines: eqLines,
        summaryText: `垂线段最短 = ${formatNumber(perpHeightCm)} cm`,
        fullAnswerText: `从直线外一点向这条直线所画的所有线段中，成 90 度直角的垂线段最短，长度是 ${formatNumber(perpHeightCm)} 厘米，这叫做点到直线的距离。`,
      };
    }

    const qRel = params.queryRelation;
    const compDeg = angleDeg <= 90 ? 90 - angleDeg : null;
    const suppDeg = angleDeg <= 180 ? 180 - angleDeg : null;

    if (qRel) {
      const relEqLines = [
        `角的分类判定：${angleDeg}° 属于${angleClassLabel}`,
        compDeg !== null
          ? `互余与互补关系：余角 = 90° - ${angleDeg}° = ${compDeg}°，补角 = 180° - ${angleDeg}° = ${suppDeg}°`
          : `邻补角关系：补角 = 180° - ${angleDeg}° = ${suppDeg ?? 0}°`,
        `对顶角性质：两条直线相交对顶角相等，对顶角 = ${angleDeg}°`,
      ];
      const relParts = [`${angleDeg}°是${angleClassLabel}`];
      if (compDeg !== null && (qRel === 'complement' || qRel === 'both_comp_supp' || qRel === 'classify_and_relations')) {
        relParts.push(`余角 ${compDeg}°`);
      }
      if (suppDeg !== null && (qRel === 'supplement' || qRel === 'adjacent_supplement' || qRel === 'both_comp_supp' || qRel === 'classify_and_relations')) {
        relParts.push(`补角 ${suppDeg}°`);
      }
      if (qRel === 'vertical_opposite' || qRel === 'classify_and_relations') {
        relParts.push(`对顶角 ${angleDeg}°`);
      }
      const relSummary = relParts.join('，');
      return {
        mode: 'protractor_measure',
        isValid: true,
        protractorDetail: {
          variant,
          angleDeg,
          angleClassLabel,
          baseRaySide,
          scaleRingToRead,
          scaleRingLabel,
          wrongComplementDeg,
          initialTiltDeg,
          perpHeightCm,
          slantedLengthsCm,
        },
        equationLines: relEqLines,
        summaryText: relSummary,
        fullAnswerText: `已知角是 ${angleDeg} 度，属于${angleClassLabel}；${compDeg !== null ? `它的余角是 90 减 ${angleDeg} 等于 ${compDeg} 度，` : ''}${suppDeg !== null ? `它的补角是 180 减 ${angleDeg} 等于 ${suppDeg} 度，` : ''}对顶角与原角相等也是 ${angleDeg} 度。`,
      };
    }

    const eqLines = [
      `两重合对准：① 量角器中心点对准角的顶点 O；② ${baseRaySide === 'right' ? '右' : '左'}侧 0° 刻度线对齐一条边`,
      `选准内外圈：0° 在${baseRaySide === 'right' ? '右' : '左'}边，顺着 0°、10°、20° 往上看【${scaleRingLabel}】（切勿误读成 ${wrongComplementDeg}°！）`,
      `准确读数：∠AOB = ${angleDeg}°（属于${angleClassLabel}）`,
    ];

    return {
      mode: 'protractor_measure',
      isValid: true,
      protractorDetail: {
        variant,
        angleDeg,
        angleClassLabel,
        baseRaySide,
        scaleRingToRead,
        scaleRingLabel,
        wrongComplementDeg,
        initialTiltDeg,
        perpHeightCm,
        slantedLengthsCm,
      },
      equationLines: eqLines,
      summaryText: `${scaleRingLabel} ∠ = ${angleDeg}°（${angleClassLabel}）`,
      fullAnswerText: `先把量角器的中心对准角的顶点，再把${baseRaySide === 'right' ? '右' : '左'}侧 0 度刻度线与角的一条边重合；因为 0 度在${baseRaySide === 'right' ? '右' : '左'}边，所以顺着${scaleRingLabel}读出另一条边指着 ${angleDeg} 度，这是一个${angleClassLabel}。`,
    };
  }

  if (params.mode === 'composite_shadow') {
    const variant: CompositeShadowVariant =
      params.shadowVariant ?? 'square_minus_circle';
    const rawR =
      variant === 'leaf_overlap'
        ? params.squareSideCm ?? params.radiusCm ?? 4
        : variant === 'square_minus_circle' && params.squareSideCm !== undefined && params.radiusCm === undefined
          ? params.squareSideCm / 2
          : params.radiusCm ?? 4;
    const r = clamp(Number(rawR), 1, 50);
    const pi = Number(params.piApprox ?? 3.14);
    const d = 2 * r;

    if (variant === 'square_minus_circle') {
      const squareSideCm = d;
      const squareAreaCm2 = roundTo(d * d, 4);
      const circleAreaCm2 = roundTo(pi * r * r, 4);
      const shadowAreaCm2 = roundTo(squareAreaCm2 - circleAreaCm2, 4);
      const coeffR2 = roundTo(4 - pi, 4); // 0.86

      const eqLines = [
        `外正方形边长 = 圆的直径 2r = ${formatNumber(d)} cm，S方 = ${formatNumber(d)} × ${formatNumber(d)} = ${formatNumber(squareAreaCm2)} cm²`,
        `内圆（或四角扇形拼整圆）面积 S圆 = ${pi} × ${formatNumber(r)}² = ${formatNumber(circleAreaCm2)} cm²`,
        `阴影面积 S阴 = S方 - S圆 = ${formatNumber(squareAreaCm2)} - ${formatNumber(circleAreaCm2)} = ${formatNumber(shadowAreaCm2)} cm²（即 0.86r²）`,
      ];

      return {
        mode: 'composite_shadow',
        isValid: true,
        shadowDetail: {
          variant,
          radiusCm: r,
          diameterCm: d,
          piApprox: pi,
          squareSideCm,
          squareAreaCm2,
          circleOrSectorSumAreaCm2: circleAreaCm2,
          shadowAreaCm2,
          coeffR2,
          modelTitle: '外方内圆（S阴 = 0.86r²）',
        },
        equationLines: eqLines,
        summaryText: `S阴 = ${formatNumber(shadowAreaCm2)} cm²`,
        fullAnswerText: `外方内圆模型中，正方形边长等于直径 ${formatNumber(d)} 厘米，正方形面积是 ${formatNumber(squareAreaCm2)} 平方厘米，减去半径 ${formatNumber(r)} 厘米的圆面积 ${formatNumber(circleAreaCm2)} 平方厘米，得到阴影面积是 ${formatNumber(shadowAreaCm2)} 平方厘米。`,
      };
    }

    if (variant === 'circle_minus_square') {
      // Inner square diagonal = 2r -> split into 2 triangles with base = 2r, height = r!
      const squareSideCm = roundTo(Math.SQRT2 * r, 4);
      const circleAreaCm2 = roundTo(pi * r * r, 4);
      const squareAreaCm2 = roundTo(2 * r * r, 4);
      const shadowAreaCm2 = roundTo(circleAreaCm2 - squareAreaCm2, 4);
      const coeffR2 = roundTo(pi - 2, 4); // 1.14

      const eqLines = [
        `外圆面积 S圆 = ${pi} × ${formatNumber(r)}² = ${formatNumber(circleAreaCm2)} cm²`,
        `巧拆内接正方形：沿对角线分成 2 个底为直径 ${formatNumber(d)} cm、高为半径 ${formatNumber(r)} cm 的三角形，S方 = (${formatNumber(d)} × ${formatNumber(r)} ÷ 2) × 2 = ${formatNumber(squareAreaCm2)} cm²`,
        `阴影面积 S阴 = S圆 - S方 = ${formatNumber(circleAreaCm2)} - ${formatNumber(squareAreaCm2)} = ${formatNumber(shadowAreaCm2)} cm²（即 1.14r²）`,
      ];

      return {
        mode: 'composite_shadow',
        isValid: true,
        shadowDetail: {
          variant,
          radiusCm: r,
          diameterCm: d,
          piApprox: pi,
          squareSideCm,
          squareAreaCm2,
          circleOrSectorSumAreaCm2: circleAreaCm2,
          shadowAreaCm2,
          coeffR2,
          modelTitle: '外圆内方（对角线拆双三角形 S阴 = 1.14r²）',
        },
        equationLines: eqLines,
        summaryText: `S阴 = ${formatNumber(shadowAreaCm2)} cm²`,
        fullAnswerText: `外圆内方不知道正方形边长时，沿着对角线把正方形拆成两个底为直径 ${formatNumber(d)} 厘米、高为半径 ${formatNumber(r)} 厘米的三角形，算出正方形面积是 ${formatNumber(squareAreaCm2)} 平方厘米，再用圆面积 ${formatNumber(circleAreaCm2)} 减去它，得到阴影面积是 ${formatNumber(shadowAreaCm2)} 平方厘米。`,
      };
    }

    // leaf_overlap: Square side = r; Two quarter-circles sum = 1/2 * pi * r^2; Leaf = 1/2 * pi * r^2 - r^2 = 0.57 r^2!
    const squareSideCm = r;
    const squareAreaCm2 = roundTo(r * r, 4);
    const twoQuarterSumCm2 = roundTo(0.5 * pi * r * r, 4);
    const shadowAreaCm2 = roundTo(twoQuarterSumCm2 - squareAreaCm2, 4);
    const coeffR2 = roundTo(0.5 * pi - 1, 4); // 0.57

    const eqLines = [
      `两片四分之一圆扇形面积之和 = 2 × (1/4 × ${pi} × ${formatNumber(r)}²) = ${formatNumber(twoQuarterSumCm2)} cm²`,
      `容斥重叠观察：两个扇形盖住整个正方形（S方 = ${formatNumber(r)}² = ${formatNumber(squareAreaCm2)} cm²），中间叶形刚好重叠了 2 层`,
      `叶形阴影 S叶 = 两扇形和 - 正方形 = ${formatNumber(twoQuarterSumCm2)} - ${formatNumber(squareAreaCm2)} = ${formatNumber(shadowAreaCm2)} cm²（即 0.57r²）`,
    ];

    return {
      mode: 'composite_shadow',
      isValid: true,
      shadowDetail: {
        variant: 'leaf_overlap',
        radiusCm: r,
        diameterCm: d,
        piApprox: pi,
        squareSideCm,
        squareAreaCm2,
        circleOrSectorSumAreaCm2: twoQuarterSumCm2,
        shadowAreaCm2,
        coeffR2,
        modelTitle: '叶形容斥重叠（两扇形和减正方形 S叶 = 0.57r²）',
      },
      equationLines: eqLines,
      summaryText: `叶形 S阴 = ${formatNumber(shadowAreaCm2)} cm²`,
      fullAnswerText: `把两个半径为 ${formatNumber(r)} 厘米的四分之一圆扇形叠放在边长 ${formatNumber(r)} 厘米的正方形上，面积和是 ${formatNumber(twoQuarterSumCm2)} 平方厘米；减去一层正方形面积 ${formatNumber(squareAreaCm2)} 平方厘米，剩下的双层重叠部分就是叶形阴影面积 ${formatNumber(shadowAreaCm2)} 平方厘米。`,
    };
  }

  if (params.mode === 'sightline_blind_zone') {
    const eyeH = clamp(Number(params.observerEyeHeightM ?? 4), 1.5, 30);
    const wallH = clamp(Number(params.wallHeightM ?? 2), 0.5, Math.max(0.6, eyeH - 0.3));
    const distWall = clamp(Number(params.observerToWallDistM ?? 3), 0.5, 40);
    const uLbl = params.unitLabel ?? '米';
    const dropH = roundTo(eyeH - wallH, 4);
    const blindW = roundTo((distWall * wallH) / dropH, 4);
    const landingDist = roundTo(distWall + blindW, 4);
    const higherEyeDemo = roundTo(eyeH + 2, 2);
    const shrunkBlindW = roundTo((distWall * wallH) / (higherEyeDemo - wallH), 2);

    const eqLines = [
      `光沿直线传播：连接眼睛（高 ${formatNumber(eyeH)} ${uLbl}）与墙顶（高 ${formatNumber(wallH)} ${uLbl}）延长交地面`,
      `相似比求盲区：视线下降 ${formatNumber(dropH)} ${uLbl} 前进 ${formatNumber(distWall)} ${uLbl}，从墙顶再下降 ${formatNumber(wallH)} ${uLbl} 前进 ${formatNumber(blindW)} ${uLbl}`,
      `动态规律：墙外盲区宽 = ${formatNumber(blindW)} ${uLbl}（落点距树 ${formatNumber(landingDist)} ${uLbl}）；爬得越高视线越陡，盲区越小！`,
    ];

    return {
      mode: 'sightline_blind_zone',
      isValid: blindW > 0,
      sightlineDetail: {
        observerEyeHeightM: eyeH,
        wallHeightM: wallH,
        observerToWallDistM: distWall,
        heightDropToWallM: dropH,
        blindZoneWidthM: blindW,
        rayGroundLandingDistM: landingDist,
        higherEyeDemoM: higherEyeDemo,
        shrunkBlindZoneWidthM: shrunkBlindW,
        unitLabel: uLbl,
      },
      equationLines: eqLines,
      summaryText: `墙外盲区宽 = ${formatNumber(blindW)} ${uLbl}`,
      fullAnswerText: `从树顶高 ${formatNumber(eyeH)} ${uLbl} 的眼睛紧贴墙顶高 ${formatNumber(wallH)} ${uLbl} 处画直线交于地面，落点距树 ${formatNumber(landingDist)} ${uLbl}，减去树到墙的 ${formatNumber(distWall)} ${uLbl}，得出墙外视线盲区宽 ${formatNumber(blindW)} ${uLbl}；站得越高视线越陡，盲区越小。`,
    };
  }

  // 3) scale_map
  const scaleQueryKind = params.scaleQueryKind ?? 'find_actual';
  const scaleAnt = Math.max(1, Math.round(Number(params.scaleAntecedent ?? 1)));
  let scaleDenominator = clampInt(params.scaleDenominator ?? 2000000, 1, 50000000);
  let mapDistanceCm = clamp(Number(params.mapDistanceCm ?? 4.5), 0.1, 200);
  if (scaleQueryKind === 'find_map' && params.actualDistanceCm !== undefined) {
    mapDistanceCm = roundTo((Number(params.actualDistanceCm) * scaleAnt) / scaleDenominator, 4);
  } else if (scaleQueryKind === 'find_scale' && params.actualDistanceCm !== undefined && params.mapDistanceCm !== undefined) {
    scaleDenominator = Math.max(1, Math.round(Number(params.actualDistanceCm) / Number(params.mapDistanceCm)));
  }
  const targetUnit: 'km' | 'm' =
    params.targetUnit === 'm'
      ? 'm'
      : params.targetUnit === 'km'
        ? 'km'
        : scaleDenominator >= 100000
          ? 'km'
          : 'm';
  const unitLabel = targetUnit === 'km' ? '千米' : '米';
  const cmPerTargetUnit = targetUnit === 'km' ? 100000 : 100;
  const zerosToShift = targetUnit === 'km' ? 5 : 2;
  const oneCmRepresentsTarget = roundTo(scaleDenominator / (scaleAnt * cmPerTargetUnit), 4);
  const actualDistanceCm = roundTo((mapDistanceCm * scaleDenominator) / scaleAnt, 2);
  const actualDistanceTarget = roundTo(actualDistanceCm / cmPerTargetUnit, 4);

  const eqLines = [
    `比例尺 ${scaleAnt} : ${scaleDenominator} 含义：图上 1 cm 代表实际 ${formatNumber(roundTo(scaleDenominator / scaleAnt, 2))} cm = ${formatNumber(oneCmRepresentsTarget)} ${unitLabel}`,
    scaleQueryKind === 'find_map'
      ? `求图上距离：${formatNumber(actualDistanceCm)} ÷ ${scaleDenominator} = ${formatNumber(mapDistanceCm)} cm`
      : `求实际距离（厘米）：${formatNumber(mapDistanceCm)} × ${scaleDenominator} = ${formatNumber(actualDistanceCm)} cm`,
    `防错单位换算（1 ${unitLabel} = ${cmPerTargetUnit} cm，左移 ${zerosToShift} 位）：${formatNumber(actualDistanceCm)} cm = ${formatNumber(actualDistanceTarget)} ${unitLabel}`,
  ];

  const scaleSummary =
    scaleQueryKind === 'find_map'
      ? `图上距离 = ${formatNumber(mapDistanceCm)} 厘米`
      : scaleQueryKind === 'find_scale'
        ? `比例尺 = 1 : ${scaleDenominator}`
        : `实际距离 = ${formatNumber(actualDistanceTarget)} ${unitLabel}`;
  const scaleFullAnswer =
    scaleQueryKind === 'find_map'
      ? `先把实际距离 ${formatNumber(actualDistanceTarget)} ${unitLabel}化成 ${formatNumber(actualDistanceCm)} 厘米，再按比例尺 1 比 ${scaleDenominator} 缩小，求得图上距离是 ${formatNumber(mapDistanceCm)} 厘米。`
      : scaleQueryKind === 'find_scale'
        ? `把实际距离统一化成 ${formatNumber(actualDistanceCm)} 厘米，图上距离 ${formatNumber(mapDistanceCm)} 厘米与实际距离 ${formatNumber(actualDistanceCm)} 厘米化简得比例尺 1 比 ${scaleDenominator}。`
        : `根据比例尺 1 比 ${scaleDenominator}，图上 1 厘米代表实际 ${formatNumber(oneCmRepresentsTarget)} ${unitLabel}，用图上距离 ${formatNumber(mapDistanceCm)} 厘米乘 ${formatNumber(oneCmRepresentsTarget)}，或者乘 ${scaleDenominator} 再把厘米化成${unitLabel}去掉 ${zerosToShift} 个零，得出实际距离是 ${formatNumber(actualDistanceTarget)} ${unitLabel}。`;

  return {
    mode: 'scale_map',
    isValid: true,
    scaleDetail: {
      mapDistanceCm,
      scaleDenominator,
      targetUnit,
      unitLabel,
      cmPerTargetUnit,
      zerosToShift,
      oneCmRepresentsTarget,
      actualDistanceCm,
      actualDistanceTarget,
    },
    equationLines: eqLines,
    summaryText: scaleSummary,
    fullAnswerText: scaleFullAnswer,
  };
}

export function sampleProtractorShadow(
  params: ProtractorShadowParams,
  solution: ProtractorShadowSolution,
  rawProgress: number
): ProtractorShadowSample {
  const progress = clamp(rawProgress, 0, 1);

  const vertexSnapRatio = smoothWindow(progress, 0.05, 0.36);
  const zeroLineRotateRatio = smoothWindow(progress, 0.32, 0.65);
  const scaleSweepRatio = smoothWindow(progress, 0.62, 0.92);

  const plateSeparateRatio = smoothWindow(progress, 0.08, 0.48);
  const cutoutSubtractRatio = smoothWindow(progress, 0.45, 0.82);
  const shadowGlowRatio = smoothWindow(progress, 0.75, 0.96);

  const scaleMagnifyRatio = smoothWindow(progress, 0.1, 0.56);
  const unitShiftRatio = smoothWindow(progress, 0.54, 0.9);

  let phaseLabel = solution.summaryText;
  if (solution.mode === 'protractor_measure' && solution.protractorDetail) {
    const pd = solution.protractorDetail;
    if (pd.variant === 'perp_shortest') {
      phaseLabel =
        progress < 0.45
          ? '摆动对比多条斜线段'
          : progress < 0.85
            ? `锁定 90° 垂线段 = ${formatNumber(pd.perpHeightCm)}cm`
            : solution.summaryText;
    } else {
      phaseLabel =
        progress < 0.36
          ? '① 中心点平移对准顶点 O'
          : progress < 0.65
            ? `② 旋转对齐${pd.baseRaySide === 'right' ? '右' : '左'} 0° 刻度线`
            : `③ 读${pd.scaleRingLabel}：${pd.angleDeg}°`;
    }
  } else if (solution.mode === 'composite_shadow' && solution.shadowDetail) {
    const sd = solution.shadowDetail;
    phaseLabel =
      progress < 0.45
        ? `拆解基本图形（r=${formatNumber(sd.radiusCm)}cm）`
        : progress < 0.82
          ? sd.variant === 'leaf_overlap'
            ? '两扇形叠合减去一层正方形'
            : sd.variant === 'circle_minus_square'
              ? '对角线拆成 2 个等腰直角三角形'
              : '正方形挖去内切整圆'
          : solution.summaryText;
  } else if (solution.mode === 'scale_map' && solution.scaleDetail) {
    const sc = solution.scaleDetail;
    phaseLabel =
      progress < 0.54
        ? `沙盘图上距离 ${formatNumber(sc.mapDistanceCm)}cm`
        : progress < 0.88
          ? `厘米化${sc.unitLabel}（移 ${sc.zerosToShift} 位防错）`
          : solution.summaryText;
  } else if (solution.mode === 'sightline_blind_zone' && solution.sightlineDetail) {
    const sl = solution.sightlineDetail;
    phaseLabel =
      progress < 0.45
        ? `视点高 ${formatNumber(sl.observerEyeHeightM)}${sl.unitLabel} · 墙高 ${formatNumber(sl.wallHeightM)}${sl.unitLabel}`
        : progress < 0.85
          ? `过墙顶射线交地面于 ${formatNumber(sl.rayGroundLandingDistM)}${sl.unitLabel}`
          : solution.summaryText;
  }

  void params;
  return {
    progress,
    phaseLabel,
    vertexSnapRatio,
    zeroLineRotateRatio,
    scaleSweepRatio,
    plateSeparateRatio,
    cutoutSubtractRatio,
    shadowGlowRatio,
    scaleMagnifyRatio,
    unitShiftRatio,
    formulaLocked: progress >= 0.86,
  };
}

export function buildProtractorShadowScript(
  params: ProtractorShadowParams,
  givenSolution?: ProtractorShadowSolution,
  itemId = 'protractor_shadow'
): SolutionStep[] {
  const sol = givenSolution ?? solveProtractorShadow(params);

  if (sol.mode === 'protractor_measure' && sol.protractorDetail) {
    const pd = sol.protractorDetail;
    if (pd.variant === 'perp_shortest') {
      return finalizeDrafts(itemId, [
        {
          title: '观察点到直线的多条斜线段',
          text: `从直线外一点向直线连出好几条线段，左右两侧倾斜的线段都比较长。`,
          formula: `斜线段 > 垂线段`,
          camera: 'iso_45',
          from: 0,
          to: 0.38,
          moveMs: 1100,
          spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
        },
        {
          title: '用直角尺对准 90° 垂线段',
          text: `当线段与直线刚好成 90 度直角时，这条垂线段的长度是 ${formatNumber(pd.perpHeightCm)} 厘米，比旁边任何一条斜线段都短！`,
          formula: `PO ⊥ 直线，垂线段 = ${formatNumber(pd.perpHeightCm)} cm`,
          camera: 'top_ortho',
          from: 0.38,
          to: 0.8,
          moveMs: 1200,
          keyMoment: true,
          spotlight: { tone: 'focus', equationLines: [1], revealEquationLines: 2 },
        },
        {
          title: '得出垂线段最短结论',
          final: true,
          text: `连接直线外一点与直线的线段中，垂直线段最短，长 ${formatNumber(pd.perpHeightCm)} 厘米！`,
          formula: sol.summaryText,
          camera: 'iso_45',
          from: 0.8,
          to: 1,
          moveMs: 1200,
          keyMoment: true,
          spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
        },
      ]);
    }

    return finalizeDrafts(itemId, [
      {
        title: '两重合：中心对顶点、0°线对边',
        text: `量角第一步先做到两重合：把半透明量角器的中心点移到角的顶点，再旋转量角器，让${pd.baseRaySide === 'right' ? '右' : '左'}边的 0 度刻度线与角的一条边完全重合！`,
        formula: `中心点 → 顶点 O，0° 线 → 底边`,
        camera: 'iso_45',
        from: 0,
        to: 0.54,
        moveMs: 1350,
        keyMoment: true,
        spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
      },
      {
        title: `找准 0° 起点读${pd.scaleRingLabel}`,
        text: `千万看清 0 度在哪里！因为底边指着${pd.baseRaySide === 'right' ? '右' : '左'}边的 0 度，必须顺着${pd.scaleRingLabel}从 0 往上数，绝对不能错看成另一圈的 ${pd.wrongComplementDeg} 度！`,
        formula: `看${pd.scaleRingLabel}（防错：≠ ${pd.wrongComplementDeg}°）`,
        camera: 'top_ortho',
        from: 0.54,
        to: 0.82,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'focus', equationLines: [1], revealEquationLines: 2 },
      },
      {
        title: `读出准确度数 ${pd.angleDeg}°`,
        final: true,
        text: `对准 0 度起点顺着${pd.scaleRingLabel}读数，这个${pd.angleClassLabel}的度数是 ${pd.angleDeg} 度！`,
        formula: sol.summaryText,
        camera: 'top_ortho',
        from: 0.82,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
      },
    ]);
  }

  if (sol.mode === 'composite_shadow' && sol.shadowDetail) {
    const sd = sol.shadowDetail;
    return finalizeDrafts(itemId, [
      {
        title: '提起 3D 厚片拆解规则基本图形',
        text:
          sd.variant === 'leaf_overlap'
            ? `叶形阴影直接求很抽象，我们把图形拆成两片半径为 ${formatNumber(sd.radiusCm)} 厘米的四分之一圆扇形，和一块边长为 ${formatNumber(sd.radiusCm)} 厘米的正方形底板。`
            : sd.variant === 'circle_minus_square'
              ? `外圆内方的半径是 ${formatNumber(sd.radiusCm)} 厘米，先算出整个外圆的面积是 ${formatNumber(sd.circleOrSectorSumAreaCm2)} 平方厘米。`
              : `外方内圆的圆半径是 ${formatNumber(sd.radiusCm)} 厘米，正方形边长刚好等于直径 ${formatNumber(sd.diameterCm)} 厘米，正方形面积是 ${formatNumber(sd.squareAreaCm2)} 平方厘米。`,
        formula: `r = ${formatNumber(sd.radiusCm)} cm`,
        camera: 'iso_45',
        from: 0,
        to: 0.44,
        moveMs: 1200,
        spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
      },
      {
        title:
          sd.variant === 'circle_minus_square'
            ? '沿对角线把正方形拆成两个三角形'
            : sd.variant === 'leaf_overlap'
              ? '两片扇形叠放找双层重叠叶形'
              : '从正方形中移走内切圆厚片',
        text:
          sd.variant === 'circle_minus_square'
            ? `不知道正方形边长没关系！画一条直径当对角线，正方形立刻变成两个底为 ${formatNumber(sd.diameterCm)} 厘米、高为 ${formatNumber(sd.radiusCm)} 厘米的三角形，面积是 ${formatNumber(sd.squareAreaCm2)} 平方厘米！`
            : sd.variant === 'leaf_overlap'
              ? `把两片扇形盖在正方形上，总面积 ${formatNumber(sd.circleOrSectorSumAreaCm2)} 平方厘米比正方形多了中间多盖一层的叶形！`
              : `中间空白部分恰好是一个半径 ${formatNumber(sd.radiusCm)} 厘米的整圆，面积是 ${formatNumber(sd.circleOrSectorSumAreaCm2)} 平方厘米，把它提走就只剩四角阴影！`,
        formula:
          sd.variant === 'leaf_overlap'
            ? `两扇形和 = ${formatNumber(sd.circleOrSectorSumAreaCm2)} cm²，S方 = ${formatNumber(sd.squareAreaCm2)} cm²`
            : `被减面积 = ${formatNumber(sd.variant === 'circle_minus_square' ? sd.squareAreaCm2 : sd.circleOrSectorSumAreaCm2)} cm²`,
        camera: 'iso_45',
        from: 0.44,
        to: 0.82,
        moveMs: 1450,
        keyMoment: true,
        spotlight: { tone: 'focus', equationLines: [1], revealEquationLines: 2 },
      },
      {
        title: `相减锁定阴影面积 ${formatNumber(sd.shadowAreaCm2)} cm²`,
        final: true,
        text: `用规则图形面积相减转化，涂色阴影面积一共是 ${formatNumber(sd.shadowAreaCm2)} 平方厘米！`,
        formula: sol.summaryText,
        camera: 'top_ortho',
        from: 0.82,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
      },
    ]);
  }

  if (sol.mode === 'sightline_blind_zone' && sol.sightlineDetail) {
    const sl = sol.sightlineDetail;
    return finalizeDrafts(itemId, [
      {
        title: `光沿直线传播连接视点与墙顶`,
        text: `观测者眼睛高 ${formatNumber(sl.observerEyeHeightM)} ${sl.unitLabel}，前方 ${formatNumber(sl.observerToWallDistM)} ${sl.unitLabel} 处有一堵高 ${formatNumber(sl.wallHeightM)} ${sl.unitLabel} 的围墙。沿着眼睛紧贴墙顶画一条笔直视线！`,
        formula: `眼高 = ${formatNumber(sl.observerEyeHeightM)} ${sl.unitLabel}，墙高 = ${formatNumber(sl.wallHeightM)} ${sl.unitLabel}`,
        camera: 'side_low',
        from: 0,
        to: 0.44,
        moveMs: 1150,
        spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
      },
      {
        title: `延长视线交地面算出盲区宽度`,
        text: `视线延长落地于距树 ${formatNumber(sl.rayGroundLandingDistM)} ${sl.unitLabel} 处，围墙背面这片照不到的暗区就是视线盲区，宽度是 ${formatNumber(sl.rayGroundLandingDistM)} 减 ${formatNumber(sl.observerToWallDistM)} 等于 ${formatNumber(sl.blindZoneWidthM)} ${sl.unitLabel}！`,
        formula: `盲区宽 = ${formatNumber(sl.rayGroundLandingDistM)} - ${formatNumber(sl.observerToWallDistM)} = ${formatNumber(sl.blindZoneWidthM)} ${sl.unitLabel}`,
        camera: 'iso_45',
        from: 0.44,
        to: 0.82,
        moveMs: 1300,
        keyMoment: true,
        spotlight: { tone: 'focus', walked: true, equationLines: [1], revealEquationLines: 2 },
      },
      {
        title: `站得越高视野越广、盲区越小`,
        final: true,
        text: `视线延长落地减围墙距离，算出墙后盲区宽度是 ${formatNumber(sl.blindZoneWidthM)} ${sl.unitLabel}！`,
        formula: sol.summaryText,
        camera: 'iso_45',
        from: 0.82,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
      },
    ]);
  }

  const sc = sol.scaleDetail!;
  return finalizeDrafts(itemId, [
    {
      title: `读懂比例尺 1 : ${sc.scaleDenominator}`,
      text: `看微缩沙盘与真实公路对照：比例尺 1 比 ${sc.scaleDenominator} 表示图上每 1 厘米对应实际 ${sc.scaleDenominator} 厘米，也就是 ${formatNumber(sc.oneCmRepresentsTarget)} ${sc.unitLabel}。`,
      formula: `1 cm ↔ ${formatNumber(sc.oneCmRepresentsTarget)} ${sc.unitLabel}`,
      camera: 'iso_45',
      from: 0,
      to: 0.42,
      moveMs: 1150,
      spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
    },
    {
      title: `按比例放大并注意 ${sc.zerosToShift} 个 0 换算`,
      text: `图上量得 ${formatNumber(sc.mapDistanceCm)} 厘米，放大 ${sc.scaleDenominator} 倍是 ${formatNumber(sc.actualDistanceCm)} 厘米；牢记 1 ${sc.unitLabel}等于 ${sc.cmPerTargetUnit} 厘米，小数点向左移 ${sc.zerosToShift} 位防错！`,
      formula: `${formatNumber(sc.mapDistanceCm)} × ${sc.scaleDenominator} = ${formatNumber(sc.actualDistanceCm)} cm`,
      camera: 'side_low',
      from: 0.42,
      to: 0.82,
      moveMs: 1300,
      keyMoment: true,
      spotlight: { tone: 'focus', walked: true, equationLines: [1], revealEquationLines: 2 },
    },
    {
      title: `得出实际距离 ${formatNumber(sc.actualDistanceTarget)} ${sc.unitLabel}`,
      final: true,
      text: `图上 ${formatNumber(sc.mapDistanceCm)} 厘米按比例放大并换算单位，实际距离是 ${formatNumber(sc.actualDistanceTarget)} ${sc.unitLabel}！`,
      formula: sol.summaryText,
      camera: 'iso_45',
      from: 0.82,
      to: 1,
      moveMs: 1200,
      keyMoment: true,
      spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
    },
  ]);
}

export function buildProtractorShadowScriptObject(
  params: ProtractorShadowParams,
  givenSolution?: ProtractorShadowSolution,
  itemId = 'protractor_shadow'
): SolutionScript {
  const sol = givenSolution ?? solveProtractorShadow(params);
  const steps = buildProtractorShadowScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.summaryText}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}

/* ============================================================================
 * ENGINE 16: PIE_PIGEONHOLE_3D
 * （五～六年级统计进阶扇形统计图、六下抽屉原理/鸽巢问题 & 周期余数与质因数分解）
 * ============================================================================ */

export type PiePigeonholeMode =
  | 'sector_pie_chart'
  | 'pigeonhole_drawer'
  | 'prime_cycle_mod';

export type PrimeCycleSubMode = 'cycle_remainder' | 'prime_factor_blocks';

export interface PieSliceInput {
  label: string;
  pct: number; // e.g., 30 means 30%
  color: string;
  groupBCount?: number; // optional secondary series for dual-bar comparison
}

export interface PieSliceSolved {
  index: number;
  label: string;
  pct: number;
  centralAngleDeg: number;
  startAngleRad: number;
  endAngleRad: number;
  count: number;
  groupBCount: number;
  color: string;
}

export interface PiePigeonholeParams {
  mode: PiePigeonholeMode;

  // 1) sector_pie_chart (六上扇形统计图 + 复式条形对比)
  slices?: PieSliceInput[];
  knownSliceIndex?: number;
  knownSliceCount?: number;
  showDualBarCompare?: boolean;
  unitLabel?: string;

  // 2) pigeonhole_drawer (六下数学广角：抽屉原理 / 鸽巢问题 & 最不利摸同色球)
  pigeonholeVariant?: 'distribute_into_drawers' | 'worst_case_draw';
  totalItems?: number;
  drawerCount?: number;
  colorCount?: number;
  targetSameCount?: number;
  itemName?: string;
  drawerName?: string;

  // 3) prime_cycle_mod (周期余数定位 & 合数质因数积木拆解)
  primeCycleSubMode?: PrimeCycleSubMode;
  cycleItems?: Array<{ label: string; color: string }>;
  targetIndexN?: number; // 1-based Nth item
  compositeNumber?: number; // e.g., 24 = 2 x 2 x 2 x 3
}

export interface SectorPieChartDetail {
  totalCount: number;
  knownSliceIndex: number;
  knownSlice: PieSliceSolved;
  slices: PieSliceSolved[];
  showDualBarCompare: boolean;
  unitLabel: string;
}

export interface PigeonholeDrawerDetail {
  totalItems: number;
  drawerCount: number;
  quotientFloor: number;
  remainder: number;
  atLeastMaxInOne: number;
  drawerFinalCounts: number[];
  itemName: string;
  drawerName: string;
}

export interface CycleRemainderDetail {
  periodLength: number;
  targetIndexN: number;
  fullGroups: number;
  remainder: number;
  landedZeroBasedIndex: number;
  landedLabel: string;
  landedColor: string;
  cycleItems: Array<{ label: string; color: string; totalAppearances: number }>;
}

export interface PrimeFactorStep {
  dividend: number;
  primeDivisor: number;
  quotient: number;
}

export interface PrimeFactorDetail {
  compositeNumber: number;
  isPrimeInput: boolean;
  primeFactors: number[];
  steps: PrimeFactorStep[];
  factorExpression: string;
  divisibleBy2: boolean;
  divisibleBy3: boolean;
  divisibleBy5: boolean;
}

export interface PiePigeonholeSolution {
  mode: PiePigeonholeMode;
  isValid: boolean;
  pieDetail?: SectorPieChartDetail;
  pigeonholeDetail?: PigeonholeDrawerDetail;
  cycleDetail?: CycleRemainderDetail;
  primeDetail?: PrimeFactorDetail;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface PiePigeonholeSample {
  progress: number;
  phaseLabel: string;

  // Pie chart kinematics
  sectorUnfoldRatio: number;
  knownExplodeRatio: number;
  dualBarRiseRatio: number;

  // Pigeonhole drawer kinematics
  baseEvenPlaceRatio: number;
  remainderHoverFlyRatio: number;

  // Cycle & prime factor kinematics
  cycleGroupRevealRatio: number;
  factorSplitLevelRatio: number;

  formulaLocked: boolean;
}

const DEFAULT_SPORT_SLICES: PieSliceInput[] = [
  { label: '乒乓球', pct: 30, color: '#2563eb', groupBCount: 10 },
  { label: '足球', pct: 25, color: '#10b981', groupBCount: 12 },
  { label: '跳绳', pct: 20, color: '#f59e0b', groupBCount: 11 },
  { label: '其他', pct: 25, color: '#8b5cf6', groupBCount: 7 },
];

const DEFAULT_CYCLE_LAMPS: Array<{ label: string; color: string }> = [
  { label: '红灯', color: '#ef4444' },
  { label: '黄灯', color: '#f59e0b' },
  { label: '蓝灯', color: '#3b82f6' },
  { label: '绿灯', color: '#10b981' },
];

export const DEFAULT_PIE_PIGEONHOLE_PRESETS: Record<string, PiePigeonholeParams> = {
  sports_sector_pie: {
    mode: 'sector_pie_chart',
    slices: DEFAULT_SPORT_SLICES,
    knownSliceIndex: 0,
    knownSliceCount: 12,
    showDualBarCompare: false,
    unitLabel: '人',
  },
  sports_pie_with_dual_bars: {
    mode: 'sector_pie_chart',
    slices: DEFAULT_SPORT_SLICES,
    knownSliceIndex: 0,
    knownSliceCount: 12,
    showDualBarCompare: true,
    unitLabel: '人',
  },
  books_7_in_3_drawers: {
    mode: 'pigeonhole_drawer',
    totalItems: 7,
    drawerCount: 3,
    itemName: '本书',
    drawerName: '抽屉',
  },
  pigeons_11_in_4_cages: {
    mode: 'pigeonhole_drawer',
    totalItems: 11,
    drawerCount: 4,
    itemName: '只鸽子',
    drawerName: '鸽笼',
  },
  lamps_cycle_26th: {
    mode: 'prime_cycle_mod',
    primeCycleSubMode: 'cycle_remainder',
    cycleItems: DEFAULT_CYCLE_LAMPS,
    targetIndexN: 26,
  },
  prime_factors_24: {
    mode: 'prime_cycle_mod',
    primeCycleSubMode: 'prime_factor_blocks',
    compositeNumber: 24,
  },
};

export function solvePiePigeonhole(params: PiePigeonholeParams): PiePigeonholeSolution {
  if (params.mode === 'sector_pie_chart') {
    const rawSlices =
      params.slices && params.slices.length >= 2 ? params.slices : DEFAULT_SPORT_SLICES;
    const sumPct = rawSlices.reduce((acc, s) => acc + Math.max(1, s.pct), 0);
    const normalizedPcts = rawSlices.map((s) =>
      roundTo((Math.max(1, s.pct) / sumPct) * 100, 2)
    );
    // Ensure exact 100% sum on last slice
    const headSum = normalizedPcts.slice(0, -1).reduce((a, b) => a + b, 0);
    normalizedPcts[normalizedPcts.length - 1] = roundTo(Math.max(0.5, 100 - headSum), 2);

    const knownIdx = clampInt(params.knownSliceIndex ?? 0, 0, rawSlices.length - 1);
    const knownPct = normalizedPcts[knownIdx];
    const knownCount = clamp(Number(params.knownSliceCount ?? 12), 1, 5000);
    const totalCount = roundTo(knownCount / (knownPct / 100), 2);
    const unitLabel = params.unitLabel ?? '人';

    let cursorRad = 0;
    const solvedSlices: PieSliceSolved[] = rawSlices.map((s, idx) => {
      const pct = normalizedPcts[idx];
      const centralAngleDeg = roundTo((360 * pct) / 100, 2);
      const spanRad = (centralAngleDeg * Math.PI) / 180;
      const startAngleRad = cursorRad;
      const endAngleRad = cursorRad + spanRad;
      cursorRad = endAngleRad;
      const count = roundTo((totalCount * pct) / 100, 2);
      return {
        index: idx,
        label: s.label,
        pct,
        centralAngleDeg,
        startAngleRad,
        endAngleRad,
        count,
        groupBCount: s.groupBCount ?? Math.max(1, Math.round(count * 0.85)),
        color: s.color,
      };
    });

    const knownSlice = solvedSlices[knownIdx];
    const secondSlice = solvedSlices[(knownIdx + 1) % solvedSlices.length];

    const eqLines = [
      `量率对应反求总数：总${unitLabel}数 = ${knownSlice.label} ${formatNumber(knownCount)}${unitLabel} ÷ ${formatNumber(knownSlice.pct)}% = ${formatNumber(totalCount)} ${unitLabel}`,
      `扇形圆心角公式：${knownSlice.label}圆心角 = 360° × ${formatNumber(knownSlice.pct)}% = ${formatNumber(knownSlice.centralAngleDeg)}°`,
      `求各分项数量：如${secondSlice.label} = ${formatNumber(totalCount)} × ${formatNumber(secondSlice.pct)}% = ${formatNumber(secondSlice.count)} ${unitLabel}`,
    ];

    return {
      mode: 'sector_pie_chart',
      isValid: true,
      pieDetail: {
        totalCount,
        knownSliceIndex: knownIdx,
        knownSlice,
        slices: solvedSlices,
        showDualBarCompare: Boolean(params.showDualBarCompare),
        unitLabel,
      },
      equationLines: eqLines,
      summaryText: `总计 ${formatNumber(totalCount)}${unitLabel}（${knownSlice.label} ${formatNumber(knownSlice.centralAngleDeg)}°）`,
      fullAnswerText: `整个圆代表单位 1，已知${knownSlice.label}占 ${formatNumber(knownSlice.pct)}% 对应 ${formatNumber(knownCount)} ${unitLabel}，用 ${formatNumber(knownCount)} 除以 ${formatNumber(knownSlice.pct)}% 先算出总共有 ${formatNumber(totalCount)} ${unitLabel}；${knownSlice.label}扇形的圆心角是 360 度乘 ${formatNumber(knownSlice.pct)}% 等于 ${formatNumber(knownSlice.centralAngleDeg)} 度，${secondSlice.label}有 ${formatNumber(secondSlice.count)} ${unitLabel}。`,
    };
  }

  if (params.mode === 'pigeonhole_drawer') {
    if (params.pigeonholeVariant === 'worst_case_draw') {
      const colorCount = clampInt(params.colorCount ?? params.drawerCount ?? 3, 2, 24);
      const targetSame = clampInt(params.targetSameCount ?? 2, 2, 30);
      const worstBefore = colorCount * (targetSame - 1);
      const guaranteedDraw = worstBefore + 1;
      const itemName = params.itemName ?? '个球';
      const drawerName = params.drawerName ?? '种颜色';
      const drawerFinalCounts = Array.from({ length: colorCount }, (_, idx) =>
        idx === 0 ? targetSame : targetSame - 1
      );
      const eqLines = [
        `最不利原则（最倒霉摸法）：共有 ${colorCount} ${drawerName}，每种先各摸出 ${targetSame} - 1 = ${targetSame - 1} ${itemName}`,
        `此时共摸出 ${colorCount} × ${targetSame - 1} = ${worstBefore} ${itemName}，还差一步凑齐同色`,
        `再多摸 1 ${itemName} 必中：${worstBefore} + 1 = ${guaranteedDraw}（至少摸 ${guaranteedDraw} ${itemName}保证有 ${targetSame} ${itemName}同色）`,
      ];
      return {
        mode: 'pigeonhole_drawer',
        isValid: true,
        pigeonholeDetail: {
          totalItems: guaranteedDraw,
          drawerCount: colorCount,
          quotientFloor: targetSame - 1,
          remainder: 1,
          atLeastMaxInOne: targetSame,
          drawerFinalCounts,
          itemName,
          drawerName,
        },
        equationLines: eqLines,
        summaryText: `至少摸 ${guaranteedDraw} ${itemName}保证 ${targetSame} ${itemName}同色`,
        fullAnswerText: `按最不利原则思考：先把 ${colorCount} ${drawerName}每种各摸出 ${targetSame - 1} ${itemName}，一共摸了 ${worstBefore} ${itemName}还没有凑齐 ${targetSame} ${itemName}同色；此时再多摸 1 ${itemName}，无论是什么颜色，至少摸出 ${guaranteedDraw} ${itemName}就一定保证有 ${targetSame} ${itemName}同色。`,
      };
    }

    const totalItems = clampInt(params.totalItems ?? 7, 2, 500);
    const drawerCount = clampInt(params.drawerCount ?? 3, 2, 24);
    const itemName = params.itemName ?? '本书';
    const drawerName = params.drawerName ?? '抽屉';

    const quotientFloor = Math.floor(totalItems / drawerCount);
    const remainder = totalItems % drawerCount;
    const atLeastMaxInOne = remainder > 0 ? quotientFloor + 1 : quotientFloor;

    const drawerFinalCounts = Array.from({ length: drawerCount }, (_, idx) =>
      idx < remainder ? quotientFloor + 1 : quotientFloor
    );

    const eqLines =
      remainder > 0
        ? [
            `最不利原则（先平均分铺底）：${totalItems} ÷ ${drawerCount} = ${quotientFloor}（${itemName}）…… ${remainder}（${itemName}）`,
            `剩下的余数 ${remainder} ${itemName}再往不同${drawerName}里各放 1 ${itemName}，绝不集中堆放`,
            `抽屉原理结论：总有一个${drawerName}至少放 ${quotientFloor} + 1 = ${atLeastMaxInOne} ${itemName}！（切忌写成商 + 余数！）`,
          ]
        : [
            `平均分刚好整除：${totalItems} ÷ ${drawerCount} = ${quotientFloor}（${itemName}），没有余数`,
            `每个${drawerName}都正好放满 ${quotientFloor} ${itemName}`,
            `抽屉原理结论：总有一个${drawerName}至少放 ${atLeastMaxInOne} ${itemName}`,
          ];

    return {
      mode: 'pigeonhole_drawer',
      isValid: true,
      pigeonholeDetail: {
        totalItems,
        drawerCount,
        quotientFloor,
        remainder,
        atLeastMaxInOne,
        drawerFinalCounts,
        itemName,
        drawerName,
      },
      equationLines: eqLines,
      summaryText: `至少有 ${atLeastMaxInOne} ${itemName}在同一${drawerName}`,
      fullAnswerText:
        remainder > 0
          ? `考虑最不利的情况，先把 ${totalItems} ${itemName}平均放进 ${drawerCount} 个${drawerName}，每个${drawerName}先放 ${quotientFloor} ${itemName}，还剩下 ${remainder} ${itemName}；把剩下的再分别放进 ${remainder} 个${drawerName}各 1 ${itemName}，不管怎么放，总有一个${drawerName}至少放 ${quotientFloor} 加 1 等于 ${atLeastMaxInOne} ${itemName}。`
          : `把 ${totalItems} ${itemName}平均放进 ${drawerCount} 个${drawerName}，${totalItems} 除以 ${drawerCount} 刚好等于 ${quotientFloor} 没有余数，所以总有一个${drawerName}至少放 ${atLeastMaxInOne} ${itemName}。`,
    };
  }

  // 3) prime_cycle_mod
  const subMode: PrimeCycleSubMode = params.primeCycleSubMode ?? 'cycle_remainder';

  if (subMode === 'cycle_remainder') {
    const rawCycle =
      params.cycleItems && params.cycleItems.length >= 2
        ? params.cycleItems
        : DEFAULT_CYCLE_LAMPS;
    const periodLength = rawCycle.length;
    const targetIndexN = clampInt(params.targetIndexN ?? 26, 1, 5000);
    const fullGroups = Math.floor(targetIndexN / periodLength);
    const remainder = targetIndexN % periodLength;
    const landedZeroBasedIndex = remainder === 0 ? periodLength - 1 : remainder - 1;
    const landedItem = rawCycle[landedZeroBasedIndex];

    const solvedCycle = rawCycle.map((c, idx) => ({
      label: c.label,
      color: c.color,
      totalAppearances: fullGroups + (idx < remainder ? 1 : 0),
    }));

    const eqLines =
      remainder === 0
        ? [
            `找准循环周期：每 ${periodLength} 个为一组（${rawCycle.map((x) => x.label).join(' → ')}）`,
            `除法算组数与余数：${targetIndexN} ÷ ${periodLength} = ${fullGroups}（组），没有余数（余数为 0）`,
            `定位结论：刚好排满第 ${fullGroups} 组最后一个，所以第 ${targetIndexN} 个是【${landedItem.label}】！`,
          ]
        : [
            `找准循环周期：每 ${periodLength} 个为一组（${rawCycle.map((x) => x.label).join(' → ')}）`,
            `除法算组数与余数：${targetIndexN} ÷ ${periodLength} = ${fullGroups}（组）…… ${remainder}（个）`,
            `余数定位结论：余 ${remainder} 就看下一组的第 ${remainder} 个，第 ${targetIndexN} 个是【${landedItem.label}】！`,
          ];

    return {
      mode: 'prime_cycle_mod',
      isValid: true,
      cycleDetail: {
        periodLength,
        targetIndexN,
        fullGroups,
        remainder,
        landedZeroBasedIndex,
        landedLabel: landedItem.label,
        landedColor: landedItem.color,
        cycleItems: solvedCycle,
      },
      equationLines: eqLines,
      summaryText: `第 ${targetIndexN} 个是${landedItem.label}`,
      fullAnswerText:
        remainder === 0
          ? `这列彩灯每 ${periodLength} 个循环一次，用 ${targetIndexN} 除以 ${periodLength} 等于 ${fullGroups} 组刚好整除没有余数，说明第 ${targetIndexN} 个是每一组的最后一个，也就是${landedItem.label}。`
          : `这列彩灯每 ${periodLength} 个循环一次，用 ${targetIndexN} 除以 ${periodLength} 得 ${fullGroups} 组余 ${remainder} 个，余数是 ${remainder} 就对应下一组的第 ${remainder} 个，所以第 ${targetIndexN} 个是${landedItem.label}。`,
    };
  }

  // prime_factor_blocks
  const compositeNumber = clampInt(params.compositeNumber ?? 24, 2, 9999);
  const steps: PrimeFactorStep[] = [];
  const primeFactors: number[] = [];
  let cur = compositeNumber;
  let d = 2;
  while (d * d <= cur) {
    while (cur % d === 0) {
      const nextQ = cur / d;
      steps.push({ dividend: cur, primeDivisor: d, quotient: nextQ });
      primeFactors.push(d);
      cur = nextQ;
    }
    d++;
  }
  if (cur > 1) {
    primeFactors.push(cur);
  }

  const isPrimeInput = primeFactors.length === 1;
  const factorExpression = `${compositeNumber} = ${primeFactors.join(' × ')}`;
  const divisibleBy2 = compositeNumber % 2 === 0;
  const divisibleBy3 = compositeNumber % 3 === 0;
  const divisibleBy5 = compositeNumber % 5 === 0;

  const featureTags = [
    divisibleBy2 ? '2的倍数(偶数)' : null,
    divisibleBy3 ? '3的倍数(各位和÷3)' : null,
    divisibleBy5 ? '5的倍数(末位0或5)' : null,
  ]
    .filter(Boolean)
    .join('、');

  const eqLines = isPrimeInput
    ? [
        `${compositeNumber} 只有 1 和 ${compositeNumber} 两个因数，不能再拆成更小的自然数乘积`,
        `所以 ${compositeNumber} 本身就是一个【质数（素数）】！`,
        `倍数特征核验：${featureTags || '非 2、3、5 的倍数'}`,
      ]
    : [
        `倍数特征扫描：${compositeNumber} 属于 ${featureTags || '合数'}，从最小质数开始短除拆解`,
        `逐级短除拆分：${steps.map((s) => `${s.dividend} ÷ ${s.primeDivisor} = ${s.quotient}`).join(' → ')}`,
        `分解质因数标准式：${factorExpression}`,
      ];

  return {
    mode: 'prime_cycle_mod',
    isValid: true,
    primeDetail: {
      compositeNumber,
      isPrimeInput,
      primeFactors,
      steps,
      factorExpression,
      divisibleBy2,
      divisibleBy3,
      divisibleBy5,
    },
    equationLines: eqLines,
    summaryText: isPrimeInput ? `${compositeNumber} 是质数` : factorExpression,
    fullAnswerText: isPrimeInput
      ? `数字 ${compositeNumber} 除了 1 和它本身以外不再有别的因数，无法继续拆分，所以 ${compositeNumber} 是质数。`
      : `把合数 ${compositeNumber} 从最小质数开始逐级短除拆分，直到每个积木块都是质数为止，最终得到质因数乘积式 ${compositeNumber} 等于 ${primeFactors.join(' 乘 ')}。`,
  };
}

export function samplePiePigeonhole(
  params: PiePigeonholeParams,
  solution: PiePigeonholeSolution,
  rawProgress: number
): PiePigeonholeSample {
  const progress = clamp(rawProgress, 0, 1);

  const sectorUnfoldRatio = smoothWindow(progress, 0.05, 0.5);
  const knownExplodeRatio = smoothWindow(progress, 0.45, 0.8);
  const dualBarRiseRatio = smoothWindow(progress, 0.5, 0.92);

  const baseEvenPlaceRatio = smoothWindow(progress, 0.04, 0.44);
  const remainderHoverFlyRatio = smoothWindow(progress, 0.47, 0.83);

  const cycleGroupRevealRatio = smoothWindow(progress, 0.08, 0.78);
  const factorSplitLevelRatio = smoothWindow(progress, 0.1, 0.86);

  let phaseLabel = solution.summaryText;
  if (solution.mode === 'sector_pie_chart' && solution.pieDetail) {
    const pd = solution.pieDetail;
    phaseLabel =
      progress < 0.45
        ? '展开 360° 扇形百分比圆盘'
        : progress < 0.88
          ? `${pd.knownSlice.label}量率反求总数 = ${formatNumber(pd.totalCount)}${pd.unitLabel}`
          : solution.summaryText;
  } else if (solution.mode === 'pigeonhole_drawer' && solution.pigeonholeDetail) {
    const pg = solution.pigeonholeDetail;
    phaseLabel =
      progress <= 0.46
        ? `① 先平均铺底：每${pg.drawerName}放 ${pg.quotientFloor} ${pg.itemName}`
        : progress < 0.86
          ? pg.remainder > 0
            ? `② 余下 ${pg.remainder} ${pg.itemName}落入${pg.drawerName}（商+1）`
            : '刚好平均分完无余数'
          : solution.summaryText;
  } else if (solution.cycleDetail) {
    const cd = solution.cycleDetail;
    phaseLabel =
      progress < 0.55
        ? `按每组 ${cd.periodLength} 个排列 ${cd.fullGroups} 整组`
        : progress < 0.88
          ? cd.remainder === 0
            ? '余数为 0 → 看每组最后一个'
            : `余数为 ${cd.remainder} → 看下一组第 ${cd.remainder} 个`
          : solution.summaryText;
  } else if (solution.primeDetail) {
    const pr = solution.primeDetail;
    phaseLabel =
      progress < 0.5
        ? `原合数积木块：${pr.compositeNumber}`
        : progress < 0.88
          ? `逐级拆分为 ${pr.primeFactors.length} 个质因数`
          : solution.summaryText;
  }

  void params;
  return {
    progress,
    phaseLabel,
    sectorUnfoldRatio,
    knownExplodeRatio,
    dualBarRiseRatio,
    baseEvenPlaceRatio,
    remainderHoverFlyRatio,
    cycleGroupRevealRatio,
    factorSplitLevelRatio,
    formulaLocked: progress >= 0.9,
  };
}

export function buildPiePigeonholeScript(
  params: PiePigeonholeParams,
  givenSolution?: PiePigeonholeSolution,
  itemId = 'pie_pigeonhole'
): SolutionStep[] {
  const sol = givenSolution ?? solvePiePigeonhole(params);

  if (sol.mode === 'sector_pie_chart' && sol.pieDetail) {
    const pd = sol.pieDetail;
    return finalizeDrafts(itemId, [
      {
        title: `认准单位 1 圆盘与已知扇区`,
        text: `在扇形统计图里，整个圆代表总人数单位 1。看高亮突出的${pd.knownSlice.label}扇区，它占总体的 ${formatNumber(pd.knownSlice.pct)}%，已知有 ${formatNumber(pd.knownSlice.count)} ${pd.unitLabel}。`,
        formula: `总数 = ${formatNumber(pd.knownSlice.count)} ÷ ${formatNumber(pd.knownSlice.pct)}% = ${formatNumber(pd.totalCount)} ${pd.unitLabel}`,
        camera: 'iso_45',
        from: 0,
        to: 0.5,
        moveMs: 1250,
        keyMoment: true,
        spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
      },
      {
        title: `按 360° 乘百分比算圆心角`,
        text: `圆周角一共 360 度，用 360 度乘占比 ${formatNumber(pd.knownSlice.pct)}%，算出${pd.knownSlice.label}扇区的圆心角是 ${formatNumber(pd.knownSlice.centralAngleDeg)} 度！`,
        formula: `圆心角 = 360° × ${formatNumber(pd.knownSlice.pct)}% = ${formatNumber(pd.knownSlice.centralAngleDeg)}°`,
        camera: 'top_ortho',
        from: 0.5,
        to: 0.82,
        moveMs: 1150,
        keyMoment: true,
        spotlight: { tone: 'focus', equationLines: [1], revealEquationLines: 2 },
      },
      {
        title: `算出各项具体人数`,
        final: true,
        text: `已知量除以占比求出总数为 ${formatNumber(pd.totalCount)} ${pd.unitLabel}，${pd.knownSlice.label}圆心角是 ${formatNumber(pd.knownSlice.centralAngleDeg)} 度！`,
        formula: sol.summaryText,
        camera: 'iso_45',
        from: 0.82,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
      },
    ]);
  }

  if (sol.mode === 'pigeonhole_drawer' && sol.pigeonholeDetail) {
    const pg = sol.pigeonholeDetail;
    const concisePigeonFinal =
      pg.remainder > 0
        ? `按最不利原则先平均铺底再加 1，不管怎么放，总有一个${pg.drawerName}至少放 ${pg.atLeastMaxInOne} ${pg.itemName}！`
        : `刚好平均分完无余数，总有一个${pg.drawerName}至少放 ${pg.atLeastMaxInOne} ${pg.itemName}！`;

    return finalizeDrafts(itemId, [
      {
        title: `先用平均分给每个${pg.drawerName}铺底`,
        text: `要想让最多的${pg.drawerName}里放得尽量少，必须最平均地分！${pg.totalItems} 除以 ${pg.drawerCount} 商 ${pg.quotientFloor} 余 ${pg.remainder}，先给每个${pg.drawerName}平铺 ${pg.quotientFloor} ${pg.itemName}。`,
        formula: `${pg.totalItems} ÷ ${pg.drawerCount} = ${pg.quotientFloor} …… ${pg.remainder}`,
        camera: 'iso_45',
        from: 0,
        to: 0.45,
        moveMs: 1500,
        keyMoment: true,
        spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
      },
      {
        title: pg.remainder > 0 ? `余下 ${pg.remainder} ${pg.itemName}落入不同${pg.drawerName}` : `无余数刚好分完`,
        text:
          pg.remainder > 0
            ? `还剩 ${pg.remainder} ${pg.itemName}从上方缓缓落入${pg.drawerName}，就算分散放进不同的${pg.drawerName}每个只加 1 ${pg.itemName}，也必定有一个达到 ${pg.quotientFloor} 加 1 等于 ${pg.atLeastMaxInOne} ${pg.itemName}！`
            : `刚好分完没有剩余，每个${pg.drawerName}都是 ${pg.quotientFloor} ${pg.itemName}。`,
        formula:
          pg.remainder > 0
            ? `至少数 = 商 + 1 = ${pg.quotientFloor} + 1 = ${pg.atLeastMaxInOne}`
            : `至少数 = ${pg.atLeastMaxInOne}`,
        camera: 'iso_45',
        from: 0.45,
        to: 0.84,
        moveMs: 1400,
        keyMoment: true,
        spotlight: { tone: 'focus', walked: true, equationLines: [1], revealEquationLines: 2 },
      },
      {
        title: `锁定鸽巢原理至少数`,
        final: true,
        text: concisePigeonFinal,
        formula: sol.summaryText,
        camera: 'iso_45',
        from: 0.84,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
      },
    ]);
  }

  if (sol.cycleDetail) {
    const cd = sol.cycleDetail;
    return finalizeDrafts(itemId, [
      {
        title: `圈出 ${cd.periodLength} 个一组的循环周期`,
        text: `先找出重复出现的规律：每 ${cd.periodLength} 个排成完整的一组，不断循环排列。`,
        formula: `周期 T = ${cd.periodLength}`,
        camera: 'iso_45',
        from: 0,
        to: 0.38,
        moveMs: 1150,
        spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
      },
      {
        title: `用总数除以周期看余数`,
        text:
          cd.remainder === 0
            ? `用 ${cd.targetIndexN} 除以 ${cd.periodLength} 正好等于 ${cd.fullGroups} 组没有余数，千万记住余数为 0 代表落在每一组的最后一个！`
            : `用 ${cd.targetIndexN} 除以 ${cd.periodLength} 得 ${cd.fullGroups} 整组还余 ${cd.remainder} 个，余几就数下一组的第几个！`,
        formula: `${cd.targetIndexN} ÷ ${cd.periodLength} = ${cd.fullGroups} 组 …… ${cd.remainder}`,
        camera: 'top_ortho',
        from: 0.38,
        to: 0.82,
        moveMs: 1300,
        keyMoment: true,
        spotlight: { tone: 'focus', equationLines: [1], revealEquationLines: 2 },
      },
      {
        title: `定位第 ${cd.targetIndexN} 个颜色`,
        final: true,
        text: `每 ${cd.periodLength} 个一循环，算出第 ${cd.targetIndexN} 个正好落在${cd.landedLabel}！`,
        formula: sol.summaryText,
        camera: 'iso_45',
        from: 0.82,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
      },
    ]);
  }

  const pr = sol.primeDetail!;
  return finalizeDrafts(itemId, [
    {
      title: `观察数字 ${pr.compositeNumber} 的倍数特征`,
      text: `先看整数积木块 ${pr.compositeNumber}，先试着从最小的质数 2、3、5 开始检验能不能整除。`,
      formula: `待分解数 = ${pr.compositeNumber}`,
      camera: 'iso_45',
      from: 0,
      to: 0.34,
      moveMs: 1150,
      spotlight: { tone: 'focus', equationLines: [0], revealEquationLines: 1 },
    },
    {
      title: `逐级切分直到全是质数块`,
      text: pr.isPrimeInput
        ? `${pr.compositeNumber} 不能被更小的质数整除，它本身就是不可再分的质数块！`
        : `像搭积木分支一样把合数一层层切开，直到分出来的 ${pr.primeFactors.length} 个小积木块全都是质数为止！`,
      formula: pr.factorExpression,
      camera: 'iso_45',
      from: 0.34,
      to: 0.82,
      moveMs: 1350,
      keyMoment: true,
      spotlight: { tone: 'focus', equationLines: [1], revealEquationLines: 2 },
    },
    {
      title: `写出分解质因数乘积式`,
      final: true,
      text: pr.isPrimeInput
        ? `${pr.compositeNumber} 只能被 1 和本身整除，它本身就是质数！`
        : `逐级短除拆分到底，${pr.compositeNumber} 分解质因数为 ${pr.primeFactors.join(' 乘 ')}！`,
      formula: sol.summaryText,
      camera: 'iso_45',
      from: 0.82,
      to: 1,
      moveMs: 1200,
      keyMoment: true,
      spotlight: { tone: 'ok', event: true, equationLines: [2], revealEquationLines: 3 },
    },
  ]);
}

export function buildPiePigeonholeScriptObject(
  params: PiePigeonholeParams,
  givenSolution?: PiePigeonholeSolution,
  itemId = 'pie_pigeonhole'
): SolutionScript {
  const sol = givenSolution ?? solvePiePigeonhole(params);
  const steps = buildPiePigeonholeScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.summaryText}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}

/* ============================================================================
 * Lossless Cross-Layer Parameter Normalizers (Server math_kernel.py & Catalog -> Native TS)
 * ============================================================================ */

const CYCLE_PALETTE = ['#ef4444', '#f59e0b', '#3b82f6', '#10b981', '#8b5cf6', '#ec4899'];

export function normalizeClockTimeMoneyParams(
  raw: Record<string, unknown>
): ClockTimeMoneyParams {
  const rawMode = String(raw.mode ?? 'clock_elapsed');

  // 1) Unit Ladder
  if (raw.moneySubMode === 'unit_ladder' || rawMode === 'unit_ladder') {
    return {
      mode: 'money_change',
      moneySubMode: 'unit_ladder',
      ladderCategory: raw.ladderCategory === 'length' ? 'length' : 'mass',
      fromStepIndex: Number(raw.fromStepIndex ?? 0),
      toStepIndex: Number(raw.toStepIndex ?? 1),
      inputValue: Number(raw.inputValue ?? 3),
    };
  }

  // 2) RMB Money (server 'rmb_money', catalog 'rmb_shop_pay' / 'rmb_change', or native 'money_change')
  if (
    rawMode === 'money_change' ||
    rawMode === 'rmb_money' ||
    rawMode === 'rmb_shop_pay' ||
    rawMode === 'rmb_change'
  ) {
    const moneyVariant =
      raw.moneyVariant === 'unit_convert' || raw.moneyVariant === 'add_sum'
        ? raw.moneyVariant
        : 'pay_change';

    if (moneyVariant === 'unit_convert') {
      const amountFen = Number(raw.amountFen ?? 1680);
      return {
        mode: 'money_change',
        moneySubMode: 'cash_change',
        moneyVariant: 'unit_convert',
        amountFen,
        priceYuan: Math.floor(amountFen / 100),
        priceJiao: Math.floor((amountFen % 100) / 10),
        paidYuan: Math.max(1, Math.floor(amountFen / 100)),
        paidJiao: Math.floor((amountFen % 100) / 10),
      };
    }

    if (moneyVariant === 'add_sum' && Array.isArray(raw.itemFens)) {
      const fens = raw.itemFens.map((v) => Number(v));
      const sumFen = fens.reduce((a, b) => a + b, 0);
      return {
        mode: 'money_change',
        moneySubMode: 'cash_change',
        moneyVariant: 'add_sum',
        itemFens: fens,
        itemTitle: String(raw.itemTitle ?? raw.itemName ?? '购物合计'),
        priceYuan: Math.floor(sumFen / 100),
        priceJiao: Math.floor((sumFen % 100) / 10),
        paidYuan: Math.max(1, Math.floor(sumFen / 100)),
        paidJiao: Math.floor((sumFen % 100) / 10),
      };
    }

    const hasFenFields =
      raw.priceFen !== undefined ||
      raw.totalCostFen !== undefined ||
      raw.paidFen !== undefined ||
      raw.paidAmountFen !== undefined;

    const priceFen = Number(
      raw.priceFen ??
        raw.totalCostFen ??
        (Number(raw.priceYuan ?? 16) * 100 + Number(raw.priceJiao ?? 8) * 10)
    );
    const paidFen = Number(
      raw.paidFen ??
        raw.paidAmountFen ??
        (Number(raw.paidYuan ?? 20) * 100 + Number(raw.paidJiao ?? 0) * 10)
    );
    const shopItems = Array.isArray(raw.shopItems)
      ? (raw.shopItems as Array<Record<string, unknown>>)
      : [];
    const derivedTitle =
      String(
        raw.itemTitle ??
          raw.itemName ??
          (shopItems.length > 0
            ? shopItems.map((it) => String(it.name ?? '')).filter(Boolean).join('与')
            : '趣味数学绘本')
      ) || '趣味数学绘本';

    return {
      mode: 'money_change',
      moneySubMode: 'cash_change',
      moneyVariant: 'pay_change',
      itemTitle: derivedTitle,
      priceYuan: hasFenFields ? Math.floor(priceFen / 100) : Number(raw.priceYuan ?? 16),
      priceJiao: hasFenFields
        ? Math.round((priceFen % 100) / 10)
        : Number(raw.priceJiao ?? 8),
      priceFen,
      paidYuan: hasFenFields ? Math.floor(paidFen / 100) : Number(raw.paidYuan ?? 20),
      paidJiao: hasFenFields
        ? Math.round((paidFen % 100) / 10)
        : Number(raw.paidJiao ?? 0),
      paidFen,
    };
  }

  // 3) Clock Angle ('clock_angle' or clockVariant === 'hands_angle')
  if (rawMode === 'clock_angle' || raw.clockVariant === 'hands_angle') {
    const h = Number(raw.hour ?? raw.startHour ?? 3);
    const m = Number(raw.minute ?? raw.startMinute ?? 30);
    return {
      mode: 'clock_elapsed',
      clockVariant: 'hands_angle',
      startHour: h,
      startMinute: m,
      endHour: h,
      endMinute: m,
    };
  }

  // 4) Clock Recognize or Elapsed Span ('clock_face_read', 'elapsed_time', 'clock_24h_calendar', 'clock_elapsed')
  const clockVariant: ClockVariant =
    raw.clockVariant === 'recognize_time'
      ? 'recognize_time'
      : rawMode === 'clock_face_read' && raw.endHour === undefined
        ? 'recognize_time'
        : 'elapsed_span';
  const queryKind =
    raw.queryKind === 'find_end' || raw.queryKind === 'find_start'
      ? raw.queryKind
      : 'find_elapsed';
  const sH = Number(raw.startHour ?? 8);
  const sM = Number(raw.startMinute ?? (rawMode === 'clock_face_read' ? 0 : 40));
  const durMin = raw.elapsedMinutes !== undefined ? Number(raw.elapsedMinutes) : undefined;

  let eH = Number(raw.endHour ?? (durMin !== undefined ? Math.floor((sH * 60 + sM + durMin) / 60) % 24 : 9));
  let eM = Number(raw.endMinute ?? (durMin !== undefined ? (sH * 60 + sM + durMin) % 60 : 25));
  let finalSH = sH;
  let finalSM = sM;
  if (queryKind === 'find_start' && durMin !== undefined && raw.endHour !== undefined) {
    eH = Number(raw.endHour);
    eM = Number(raw.endMinute ?? 0);
    const sTot = (((eH * 60 + eM - durMin) % 1440) + 1440) % 1440;
    finalSH = Math.floor(sTot / 60) % 24;
    finalSM = sTot % 60;
  }

  return {
    mode: 'clock_elapsed',
    clockVariant,
    queryKind,
    startHour: finalSH,
    startMinute: finalSM,
    endHour: eH,
    endMinute: eM,
    elapsedMinutes: durMin,
  };
}

export function normalizeProtractorShadowParams(
  raw: Record<string, unknown>
): ProtractorShadowParams {
  const rawMode = String(raw.mode ?? 'protractor_measure');

  if (rawMode === 'sightline_blind_zone') {
    return {
      mode: 'sightline_blind_zone',
      observerEyeHeightM: Number(raw.observerEyeHeightM ?? 4),
      wallHeightM: Number(raw.wallHeightM ?? 2),
      observerToWallDistM: Number(raw.observerToWallDistM ?? 3),
      unitLabel: String(raw.unitLabel ?? '米'),
    };
  }

  if (rawMode === 'scale_map') {
    const scaleAntecedent = Number(raw.scaleAntecedent ?? 1);
    const scaleConsequent = Number(raw.scaleDenominator ?? raw.scaleConsequent ?? 500000);
    const scaleDenominator = Math.max(1, Math.round(scaleConsequent / Math.max(1, scaleAntecedent)));
    const scaleQueryKind =
      raw.scaleQueryKind === 'find_map' || raw.queryKind === 'find_map'
        ? 'find_map'
        : raw.scaleQueryKind === 'find_scale' || raw.queryKind === 'find_scale'
          ? 'find_scale'
          : 'find_actual';
    const rawTargetU = String(raw.targetUnit ?? '');
    const targetUnit: 'km' | 'm' | 'cm' =
      rawTargetU === 'm' || rawTargetU === '米'
        ? 'm'
        : rawTargetU === 'cm' || rawTargetU === '厘米'
          ? 'cm'
          : 'km';
    return {
      mode: 'scale_map',
      scaleQueryKind,
      scaleAntecedent: 1,
      scaleDenominator,
      mapDistanceCm:
        raw.mapDistanceCm !== undefined ? Number(raw.mapDistanceCm) : undefined,
      actualDistanceCm:
        raw.actualDistanceCm !== undefined ? Number(raw.actualDistanceCm) : undefined,
      targetUnit,
    };
  }

  if (rawMode === 'composite_shadow' || rawMode === 'composite_shadow_area') {
    const rv = String(raw.shadowVariant ?? 'square_minus_circle');
    const shadowVariant: CompositeShadowVariant =
      rv === 'circle_minus_square' ||
      rv === 'circle_inscribed_square' ||
      rv === 'outer_circle_inner_square'
        ? 'circle_minus_square'
        : rv === 'leaf_overlap' || rv === 'leaf_lens_overlap' || rv === 'petal_leaf'
          ? 'leaf_overlap'
          : 'square_minus_circle';
    const sqSide =
      raw.squareSideCm !== undefined ? Number(raw.squareSideCm) : undefined;
    const rad =
      raw.radiusCm !== undefined
        ? Number(raw.radiusCm)
        : raw.diameterCm !== undefined
          ? Number(raw.diameterCm) / 2
          : sqSide !== undefined
            ? shadowVariant === 'leaf_overlap'
              ? sqSide
              : sqSide / 2
            : 4;
    return {
      mode: 'composite_shadow',
      shadowVariant,
      radiusCm: rad,
      squareSideCm: sqSide,
      piApprox: Number(raw.piApprox ?? 3.14),
    };
  }

  // 'protractor_measure' or server 'angle_protractor'
  const protractorVariant: ProtractorVariant =
    raw.protractorVariant === 'perp_shortest' ? 'perp_shortest' : 'read_draw_angle';
  const baseRaySide: 'right' | 'left' =
    raw.baseRaySide === 'left' || raw.rayStartSide === 'left' ? 'left' : 'right';
  const queryRelation = raw.queryRelation
    ? (String(raw.queryRelation) as ProtractorShadowParams['queryRelation'])
    : undefined;

  return {
    mode: 'protractor_measure',
    protractorVariant,
    angleDeg: Number(raw.angleDeg ?? 60),
    baseRaySide,
    initialTiltDeg: Number(raw.initialTiltDeg ?? (rawMode === 'angle_protractor' ? 0 : 18)),
    perpHeightCm: raw.perpHeightCm !== undefined ? Number(raw.perpHeightCm) : undefined,
    queryRelation,
  };
}

export function normalizePiePigeonholeParams(
  raw: Record<string, unknown>
): PiePigeonholeParams {
  const rawMode = String(raw.mode ?? 'sector_pie_chart');

  if (rawMode === 'prime_cycle_mod' || rawMode === 'cycle_prime') {
    const isPrimeFactor =
      raw.primeCycleSubMode === 'prime_factor_blocks' ||
      raw.cyclePrimeVariant === 'prime_factorization' ||
      raw.numberSubMode === 'prime_factorization';
    if (isPrimeFactor) {
      return {
        mode: 'prime_cycle_mod',
        primeCycleSubMode: 'prime_factor_blocks',
        compositeNumber: Number(raw.compositeNumber ?? raw.targetNumber ?? 24),
      };
    }

    const rawCycle = Array.isArray(raw.cycleItems) ? raw.cycleItems : [];
    const cycleItems =
      rawCycle.length >= 2
        ? rawCycle.map((entry, idx) => {
            if (typeof entry === 'string') {
              return { label: entry, color: CYCLE_PALETTE[idx % CYCLE_PALETTE.length] };
            }
            const obj = (entry || {}) as Record<string, unknown>;
            return {
              label: String(obj.label ?? `第${idx + 1}色`),
              color: String(obj.color ?? CYCLE_PALETTE[idx % CYCLE_PALETTE.length]),
            };
          })
        : DEFAULT_CYCLE_LAMPS;

    return {
      mode: 'prime_cycle_mod',
      primeCycleSubMode: 'cycle_remainder',
      cycleItems,
      targetIndexN: Number(raw.targetIndexN ?? raw.targetIndex ?? 26),
    };
  }

  if (rawMode === 'pigeonhole_drawer' || rawMode === 'pigeonhole') {
    if (raw.pigeonholeVariant === 'worst_case_draw') {
      const colorCount = Number(raw.colorCount ?? 3);
      const targetSameCount = Number(raw.targetSameCount ?? 2);
      return {
        mode: 'pigeonhole_drawer',
        pigeonholeVariant: 'worst_case_draw',
        colorCount,
        targetSameCount,
        drawerCount: colorCount,
        totalItems: colorCount * (targetSameCount - 1) + 1,
        itemName: String(raw.itemName ?? '个球'),
        drawerName: String(raw.drawerName ?? '种颜色'),
      };
    }

    const rawDrawerName = String(
      raw.drawerName ?? raw.containerLabel ?? raw.drawerLabel ?? '抽屉'
    ).replace(/^个/, '');

    return {
      mode: 'pigeonhole_drawer',
      pigeonholeVariant: 'distribute_into_drawers',
      totalItems: Number(raw.totalItems ?? raw.itemsN ?? 7),
      drawerCount: Number(raw.drawerCount ?? raw.containersK ?? 3),
      itemName: String(raw.itemName ?? raw.itemLabel ?? '本书'),
      drawerName: rawDrawerName || '抽屉',
    };
  }

  // 'sector_pie_chart' or server 'pie_chart'
  const unitLabel = String(raw.unitLabel ?? '本');
  if (Array.isArray(raw.slices) && raw.slices.length >= 2) {
    const slices: PieSliceInput[] = raw.slices.map((s, idx) => {
      const obj = (s || {}) as Record<string, unknown>;
      return {
        label: String(obj.label ?? `第${idx + 1}项`),
        pct: Number(obj.pct ?? obj.percentage ?? 25),
        color: String(obj.color ?? CYCLE_PALETTE[idx % CYCLE_PALETTE.length]),
        groupBCount: obj.groupBCount !== undefined ? Number(obj.groupBCount) : undefined,
      };
    });
    const knownIdx = Math.max(
      0,
      Math.min(slices.length - 1, Number(raw.knownSliceIndex ?? 0))
    );
    const totalAmt = raw.totalAmount !== undefined ? Number(raw.totalAmount) : undefined;
    const firstSliceObj = (raw.slices[knownIdx] || {}) as Record<string, unknown>;
    const knownCount =
      raw.knownSliceCount !== undefined
        ? Number(raw.knownSliceCount)
        : firstSliceObj.amount !== undefined
          ? Number(firstSliceObj.amount)
          : totalAmt !== undefined
            ? roundTo((totalAmt * slices[knownIdx].pct) / 100, 2)
            : 12;

    return {
      mode: 'sector_pie_chart',
      slices,
      knownSliceIndex: knownIdx,
      knownSliceCount: knownCount,
      showDualBarCompare: Boolean(raw.showDualBarCompare),
      unitLabel,
    };
  }

  // Server single-category 'pie_chart' payload
  const catName = String(raw.categoryName ?? '文艺书');
  const pct =
    raw.percent !== undefined
      ? Number(raw.percent)
      : raw.centralAngleDeg !== undefined
        ? roundTo((Number(raw.centralAngleDeg) * 100) / 360, 2)
        : 25;
  const remPct = Math.max(1, roundTo(100 - pct, 2));
  const partAmt =
    raw.partAmount !== undefined
      ? Number(raw.partAmount)
      : raw.totalAmount !== undefined
        ? roundTo((Number(raw.totalAmount) * pct) / 100, 2)
        : 80;

  return {
    mode: 'sector_pie_chart',
    slices: [
      { label: catName, pct, color: '#2563eb' },
      { label: '其他类别', pct: remPct, color: '#10b981' },
    ],
    knownSliceIndex: 0,
    knownSliceCount: partAmt,
    showDualBarCompare: false,
    unitLabel,
  };
}
