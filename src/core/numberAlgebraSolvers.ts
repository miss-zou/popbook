import {
  CameraPreset,
  SolutionScript,
  SolutionSpotlight,
  SolutionStep,
  SpotlightCell,
} from './schema';

/* ============================================================================
 * Numeric & Rational Math Helpers
 * ============================================================================ */

export interface ExactFraction {
  num: number;
  den: number;
  text: string;
  percentText: string;
  value: number;
}

export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

export function lcm(a: number, b: number): number {
  const x = Math.max(1, Math.abs(Math.trunc(a)));
  const y = Math.max(1, Math.abs(Math.trunc(b)));
  return (x / gcd(x, y)) * y;
}

export function formatNumber(val: number, maxDecimals = 2): string {
  if (!Number.isFinite(val)) return '0';
  const rounded = Number(val.toFixed(maxDecimals));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function simplifyFraction(num: number, den: number): ExactFraction {
  const safeDen = den === 0 ? 1 : Math.trunc(den);
  const sign = safeDen < 0 ? -1 : 1;
  const n = Math.trunc(num) * sign;
  const d = Math.abs(safeDen);
  if (n === 0) {
    return { num: 0, den: 1, text: '0', percentText: '0%', value: 0 };
  }
  const g = gcd(n, d);
  const sn = n / g;
  const sd = d / g;
  const value = sn / sd;
  const text = sd === 1 ? `${sn}` : `${sn}/${sd}`;
  const percentText = `${formatNumber(value * 100, 1)}%`;
  return { num: sn, den: sd, text, percentText, value };
}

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

/* ============================================================================
 * ENGINE 6: COUNTERS_BLOCKS_3D (1～3 年级算理 3D 十进积木与均分台)
 * ============================================================================ */

export type CountersBlocksMode =
  | 'make_ten_add'
  | 'break_ten_sub'
  | 'place_value_column'
  | 'equal_division_plates';

export interface CountersBlocksParams {
  mode: CountersBlocksMode;
  operandA: number;
  operandB: number;
  /** Used in place_value_column ('+' carry addition, '-' borrow subtraction) */
  columnOperator?: '+' | '-';
  /** Concrete object name, e.g. '苹果' / '积木' */
  itemLabel?: string;
  /** Container name for division, e.g. '盘' / '盒' */
  containerLabel?: string;
  /** Unit quantifier, e.g. '个' / '块' */
  unitLabel?: string;
}

export interface PlaceValueDigits {
  thousands: number;
  hundreds: number;
  tens: number;
  ones: number;
}

export interface ColumnStepDetail {
  operator: '+' | '-';
  digitsA: PlaceValueDigits;
  digitsB: PlaceValueDigits;
  digitsResult: PlaceValueDigits;
  rawOnes: number;
  rawTens: number;
  rawHundreds: number;
  carryOnesToTens: number;
  carryTensToHundreds: number;
  carryHundredsToThousands: number;
  borrowFromTens: boolean;
  borrowFromHundreds: boolean;
  borrowFromThousands: boolean;
  tensAfterOnesBorrow: number;
  hundredsAfterTensBorrow: number;
}

export interface CountersBlocksSolution {
  mode: CountersBlocksMode;
  operandA: number;
  operandB: number;
  operatorSymbol: '+' | '-' | '÷';
  result: number;
  quotient: number;
  remainder: number;
  /** Blocks moved from right ten-frame into left ten-frame to complete 10 */
  needToTen: number;
  /** Blocks left in right frame after completing 10 */
  remAfterMakeTen: number;
  /** Blocks left in the 10-frame after subtracting B in break_ten_sub */
  leftAfterBreakTen: number;
  /** Ones digit of A in break_ten_sub (e.g. 5 in 15 - 8) */
  onesPartA: number;
  hasRegrouping: boolean;
  itemLabel: string;
  containerLabel: string;
  unitLabel: string;
  columnDetail?: ColumnStepDetail;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface CountersBlocksSample {
  progress: number;
  phaseLabel: string;
  /** Ten-frame kinematics */
  leftFrameSettled: number;
  rightFrameSettled: number;
  movingBlockCount: number;
  transferRatio: number;
  combineRatio: number;
  tenCompletedFlash: boolean;
  /** Place-value column kinematics */
  onesRegroupRatio: number;
  tensRegroupRatio: number;
  hundredsRegroupRatio: number;
  mergeRowsRatio: number;
  revealedColumnCount: number;
  /** Equal division plates kinematics */
  platesFilledFloat: number;
  completedPlates: number;
  remainderFlyRatio: number;
  remainderFlash: boolean;
}

export const DEFAULT_COUNTERS_PRESETS: Record<CountersBlocksMode, CountersBlocksParams> = {
  make_ten_add: {
    mode: 'make_ten_add',
    operandA: 9,
    operandB: 6,
    itemLabel: '积木',
    unitLabel: '块',
  },
  break_ten_sub: {
    mode: 'break_ten_sub',
    operandA: 15,
    operandB: 8,
    itemLabel: '积木',
    unitLabel: '块',
  },
  place_value_column: {
    mode: 'place_value_column',
    operandA: 168,
    operandB: 75,
    columnOperator: '+',
    itemLabel: '十进积木',
    unitLabel: '块',
  },
  equal_division_plates: {
    mode: 'equal_division_plates',
    operandA: 23,
    operandB: 5,
    itemLabel: '苹果',
    containerLabel: '盘',
    unitLabel: '个',
  },
};

export function splitPlaceValueDigits(n: number): PlaceValueDigits {
  const safe = Math.max(0, Math.trunc(Math.abs(n)));
  return {
    thousands: Math.floor(safe / 1000) % 10,
    hundreds: Math.floor(safe / 100) % 10,
    tens: Math.floor(safe / 10) % 10,
    ones: safe % 10,
  };
}

/**
 * Deterministic solver for COUNTERS_BLOCKS_3D across all 4 elementary arithmetic modes.
 */
export function solveCountersBlocks(params: CountersBlocksParams): CountersBlocksSolution {
  const unitLabel = params.unitLabel ?? (params.mode === 'equal_division_plates' ? '个' : '块');
  const itemLabel = params.itemLabel ?? (params.mode === 'equal_division_plates' ? '苹果' : '积木');
  const containerLabel = params.containerLabel ?? '盘';

  // 1) 20以内凑十法加法 (e.g. 9 + 6 = 15)
  if (params.mode === 'make_ten_add') {
    const a = clampInt(params.operandA, 1, 19);
    const b = clampInt(params.operandB, 1, 19);
    const sum = a + b;
    const canMakeTen = a < 10 && sum >= 10;
    const needToTen = canMakeTen ? 10 - a : 0;
    const remAfterMakeTen = canMakeTen ? b - needToTen : b;

    const equationLines = canMakeTen
      ? [
          `原算式：${a} + ${b} = ?`,
          `看大数 ${a}，差 ${needToTen} 凑成 10，把 ${b} 分成 ${needToTen} 和 ${remAfterMakeTen}`,
          `先凑整十：${a} + ${needToTen} = 10`,
          `再加剩余：10 + ${remAfterMakeTen} = ${sum}`,
        ]
      : [
          `原算式：${a} + ${b} = ?`,
          a >= 10
            ? `左边已有 1 个十和 ${a - 10} 个一，个位相加：${a - 10} + ${b} = ${sum - 10}`
            : `合起来不满 10，直接合并积木块`,
          `得出结果：${a} + ${b} = ${sum}`,
        ];

    const fullAnswerText = canMakeTen
      ? `用凑十法计算 ${a} + ${b}：从右边 ${b} ${unitLabel}${itemLabel}里搬 ${needToTen} ${unitLabel}到左十格框凑满 10（${a} + ${needToTen} = 10），右边还剩 ${remAfterMakeTen} ${unitLabel}，合起来 10 + ${remAfterMakeTen} = ${sum}。`
      : `计算 ${a} + ${b}：左右${itemLabel}合起来一共是 ${sum} ${unitLabel}，所以 ${a} + ${b} = ${sum}。`;

    return {
      mode: 'make_ten_add',
      operandA: a,
      operandB: b,
      operatorSymbol: '+',
      result: sum,
      quotient: sum,
      remainder: 0,
      needToTen,
      remAfterMakeTen,
      leftAfterBreakTen: 0,
      onesPartA: a % 10,
      hasRegrouping: canMakeTen,
      itemLabel,
      containerLabel,
      unitLabel,
      equationLines,
      summaryText: canMakeTen
        ? `凑十法：${b} 分成 ${needToTen} 和 ${remAfterMakeTen}，${a}+${needToTen}=10，10+${remAfterMakeTen}=${sum}`
        : `直接合并：${a} + ${b} = ${sum}`,
      fullAnswerText,
    };
  }

  // 2) 20以内破十法减法 (e.g. 15 - 8 = 7)
  if (params.mode === 'break_ten_sub') {
    const a = clampInt(params.operandA, 10, 19);
    const b = clampInt(params.operandB, 1, 9);
    const safeB = Math.min(a, b);
    const diff = a - safeB;
    const onesPartA = a - 10;
    const needsBreakTen = onesPartA < safeB;
    const leftAfterBreakTen = needsBreakTen ? 10 - safeB : 10;

    const equationLines = needsBreakTen
      ? [
          `原算式：${a} - ${safeB} = ?（个位 ${onesPartA} 不够减 ${safeB}）`,
          `把 ${a} 分成 10 和 ${onesPartA}`,
          `先破整十：10 - ${safeB} = ${leftAfterBreakTen}`,
          `合上零头：${leftAfterBreakTen} + ${onesPartA} = ${diff}`,
        ]
      : [
          `原算式：${a} - ${safeB} = ?（个位 ${onesPartA} 够减 ${safeB}）`,
          `个位直接减：${onesPartA} - ${safeB} = ${onesPartA - safeB}`,
          `合上整十：10 + ${onesPartA - safeB} = ${diff}`,
        ];

    const fullAnswerText = needsBreakTen
      ? `用破十法计算 ${a} - ${safeB}：把 ${a} 分成整十框 10 和零头 ${onesPartA}，先从整十框拿走 ${safeB} ${unitLabel}剩 ${leftAfterBreakTen} ${unitLabel}（10 - ${safeB} = ${leftAfterBreakTen}），再和右边 ${onesPartA} ${unitLabel}合起来，${leftAfterBreakTen} + ${onesPartA} = ${diff}。`
      : `计算 ${a} - ${safeB}：个位 ${onesPartA} 直接减 ${safeB} 剩 ${onesPartA - safeB}，加上整十框 10 得 ${diff}。`;

    return {
      mode: 'break_ten_sub',
      operandA: a,
      operandB: safeB,
      operatorSymbol: '-',
      result: diff,
      quotient: diff,
      remainder: 0,
      needToTen: 0,
      remAfterMakeTen: 0,
      leftAfterBreakTen,
      onesPartA,
      hasRegrouping: needsBreakTen,
      itemLabel,
      containerLabel,
      unitLabel,
      equationLines,
      summaryText: needsBreakTen
        ? `破十法：10 - ${safeB} = ${leftAfterBreakTen}，${leftAfterBreakTen} + ${onesPartA} = ${diff}`
        : `平减：${onesPartA} - ${safeB} = ${onesPartA - safeB}，10 + ${onesPartA - safeB} = ${diff}`,
      fullAnswerText,
    };
  }

  // 3) 百千以内竖式加减进位/退位 (place_value_column)
  if (params.mode === 'place_value_column') {
    const op = params.columnOperator === '-' ? '-' : '+';
    const rawA = clampInt(params.operandA, 0, 999);
    const rawB = clampInt(params.operandB, 0, 999);
    const a = op === '-' ? Math.max(rawA, rawB) : rawA;
    const b = op === '-' ? Math.min(rawA, rawB) : rawB;
    const res = op === '+' ? a + b : a - b;

    const dA = splitPlaceValueDigits(a);
    const dB = splitPlaceValueDigits(b);
    const dR = splitPlaceValueDigits(res);
    const isSingleDigitSimple = a < 10 && b < 10 && res < 10;

    if (op === '+') {
      const rawOnes = dA.ones + dB.ones;
      const carryOnesToTens = rawOnes >= 10 ? 1 : 0;
      const rawTens = dA.tens + dB.tens + carryOnesToTens;
      const carryTensToHundreds = rawTens >= 10 ? 1 : 0;
      const rawHundreds = dA.hundreds + dB.hundreds + carryTensToHundreds;
      const carryHundredsToThousands = rawHundreds >= 10 ? 1 : 0;
      const hasRegrouping =
        carryOnesToTens > 0 || carryTensToHundreds > 0 || carryHundredsToThousands > 0;

      const eqLines: string[] = isSingleDigitSimple
        ? [
            `原算式：${a} + ${b} = ?`,
            `先摆 ${a} ${unitLabel}${itemLabel}，再添上 ${b} ${unitLabel}`,
            `合并得出：${a} + ${b} = ${res}（${unitLabel}）`,
          ]
        : [
            `竖式对齐：${a} + ${b}（相同数位上下对齐，从个位算起）`,
            carryOnesToTens
              ? `个位：${dA.ones} + ${dB.ones} = ${rawOnes}，满 10 合 1 条进到十位，个位写 ${dR.ones}`
              : `个位：${dA.ones} + ${dB.ones} = ${dR.ones}`,
            carryTensToHundreds
              ? `十位：${dA.tens} + ${dB.tens}${carryOnesToTens ? ' + 1(进位)' : ''} = ${rawTens}，满 10 条合 1 百板进到百位，十位写 ${dR.tens}`
              : `十位：${dA.tens} + ${dB.tens}${carryOnesToTens ? ' + 1(进位)' : ''} = ${dR.tens}`,
          ];
      if (!isSingleDigitSimple) {
        if (a >= 100 || b >= 100 || res >= 100) {
          eqLines.push(
            carryHundredsToThousands
              ? `百位：${dA.hundreds} + ${dB.hundreds}${carryTensToHundreds ? ' + 1(进位)' : ''} = ${rawHundreds}，满 10 板进 1 千，结果 = ${res}`
              : `百位：${dA.hundreds} + ${dB.hundreds}${carryTensToHundreds ? ' + 1(进位)' : ''} = ${dR.hundreds}，结果 = ${res}`
          );
        } else {
          eqLines.push(`合并结果：${a} + ${b} = ${res}`);
        }
      }

      const fullAnswerText = isSingleDigitSimple
        ? `计算 ${a} + ${b}：先摆出 ${a} ${unitLabel}${itemLabel}，再添上 ${b} ${unitLabel}，合起来一共是 ${res} ${unitLabel}，所以 ${a} + ${b} = ${res}。`
        : `竖式计算 ${a} + ${b}：个位 ${dA.ones} + ${dB.ones} = ${rawOnes}${carryOnesToTens ? `（向十位进 1，个位写 ${dR.ones}）` : ''}，十位得 ${rawTens}${carryTensToHundreds ? `（向百位进 1，十位写 ${dR.tens}）` : ''}，最终得出 ${a} + ${b} = ${res}。`;

      return {
        mode: 'place_value_column',
        operandA: a,
        operandB: b,
        operatorSymbol: '+',
        result: res,
        quotient: res,
        remainder: 0,
        needToTen: 0,
        remAfterMakeTen: 0,
        leftAfterBreakTen: 0,
        onesPartA: dA.ones,
        hasRegrouping,
        itemLabel,
        containerLabel,
        unitLabel,
        columnDetail: {
          operator: '+',
          digitsA: dA,
          digitsB: dB,
          digitsResult: dR,
          rawOnes,
          rawTens,
          rawHundreds,
          carryOnesToTens,
          carryTensToHundreds,
          carryHundredsToThousands,
          borrowFromTens: false,
          borrowFromHundreds: false,
          borrowFromThousands: false,
          tensAfterOnesBorrow: dA.tens,
          hundredsAfterTensBorrow: dA.hundreds,
        },
        equationLines: eqLines,
        summaryText: isSingleDigitSimple
          ? `${a} + ${b} = ${res}`
          : `${a} + ${b} = ${res}${hasRegrouping ? '（满十进一）' : '（无进位）'}`,
        fullAnswerText,
      };
    } else {
      // Subtraction A - B (A >= B)
      const borrowFromTens = dA.ones < dB.ones;
      const tensAfterOnesBorrow = dA.tens - (borrowFromTens ? 1 : 0);
      const borrowFromHundreds = tensAfterOnesBorrow < dB.tens;
      const effectiveTens = tensAfterOnesBorrow + (borrowFromHundreds ? 10 : 0);
      const hundredsAfterTensBorrow = dA.hundreds - (borrowFromHundreds ? 1 : 0);
      const hasRegrouping = borrowFromTens || borrowFromHundreds;

      const eqLines: string[] = isSingleDigitSimple
        ? [
            `原算式：${a} - ${b} = ?`,
            `从 ${a} ${unitLabel}${itemLabel}里拿走 ${b} ${unitLabel}，还剩 ${res} ${unitLabel}`,
            `得出结果：${a} - ${b} = ${res}（${unitLabel}）`,
          ]
        : [
            `竖式对齐：${a} - ${b}（相同数位对齐，从个位减起）`,
            borrowFromTens
              ? `个位：${dA.ones} 不够减 ${dB.ones}，从十位退 1 条拆成 10 块，${dA.ones + 10} - ${dB.ones} = ${dR.ones}`
              : `个位：${dA.ones} - ${dB.ones} = ${dR.ones}`,
            borrowFromHundreds
              ? `十位：剩 ${tensAfterOnesBorrow < 0 ? 0 : tensAfterOnesBorrow} 不够减 ${dB.tens}，从百位退 1 板拆成 10 条，${effectiveTens} - ${dB.tens} = ${dR.tens}`
              : `十位：${tensAfterOnesBorrow} - ${dB.tens} = ${dR.tens}`,
          ];
      if (!isSingleDigitSimple) {
        if (a >= 100) {
          eqLines.push(
            `百位：${hundredsAfterTensBorrow} - ${dB.hundreds} = ${dR.hundreds}，结果 = ${res}`
          );
        } else {
          eqLines.push(`得出结果：${a} - ${b} = ${res}`);
        }
      }

      const fullAnswerText = isSingleDigitSimple
        ? `计算 ${a} - ${b}：原来有 ${a} ${unitLabel}${itemLabel}，拿走 ${b} ${unitLabel}后还剩 ${res} ${unitLabel}，所以 ${a} - ${b} = ${res}。`
        : `竖式计算 ${a} - ${b}：${borrowFromTens ? `个位退一当十算 ${dA.ones + 10} - ${dB.ones} = ${dR.ones}，` : `个位 ${dA.ones} - ${dB.ones} = ${dR.ones}，`}${borrowFromHundreds ? `十位从百位退一当十算 ${effectiveTens} - ${dB.tens} = ${dR.tens}，` : `十位得 ${dR.tens}，`}最终 ${a} - ${b} = ${res}。`;

      return {
        mode: 'place_value_column',
        operandA: a,
        operandB: b,
        operatorSymbol: '-',
        result: res,
        quotient: res,
        remainder: 0,
        needToTen: 0,
        remAfterMakeTen: 0,
        leftAfterBreakTen: 0,
        onesPartA: dA.ones,
        hasRegrouping,
        itemLabel,
        containerLabel,
        unitLabel,
        columnDetail: {
          operator: '-',
          digitsA: dA,
          digitsB: dB,
          digitsResult: dR,
          rawOnes: borrowFromTens ? dA.ones + 10 : dA.ones,
          rawTens: effectiveTens,
          rawHundreds: hundredsAfterTensBorrow,
          carryOnesToTens: 0,
          carryTensToHundreds: 0,
          carryHundredsToThousands: 0,
          borrowFromTens,
          borrowFromHundreds,
          borrowFromThousands: false,
          tensAfterOnesBorrow: effectiveTens,
          hundredsAfterTensBorrow,
        },
        equationLines: eqLines,
        summaryText: isSingleDigitSimple
          ? `${a} - ${b} = ${res}`
          : `${a} - ${b} = ${res}${hasRegrouping ? '（退一当十）' : '（无退位）'}`,
        fullAnswerText,
      };
    }
  }

  // 4) 乘除法与有余数除法 3D 分物装盘 (equal_division_plates, e.g. 23 ÷ 5 = 4 盘 …… 3 个 or 27 ÷ 3 = 9 只)
  const dividend = clampInt(params.operandA, 1, 60);
  const divisor = clampInt(params.operandB, 1, 12);
  const quotient = Math.floor(dividend / divisor);
  const remainder = dividend % divisor;
  const usedCount = quotient * divisor;
  const isRecipient = /^(只|人|名|位|个小朋友|名同学|头|匹|条|队|组)$/.test(containerLabel);

  const equationLines = isRecipient
    ? remainder > 0
      ? [
          `总数：${dividend} ${unitLabel}${itemLabel}，每${containerLabel}分 ${divisor} ${unitLabel}`,
          `平均分配：${quotient} × ${divisor} = ${usedCount}（${unitLabel}），分给 ${quotient} ${containerLabel}`,
          `剩余检验：${dividend} - ${usedCount} = ${remainder}（${unitLabel}），余数 ${remainder} < 除数 ${divisor}`,
          `标准算式：${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}）…… ${remainder}（${unitLabel}）`,
        ]
      : [
          `总数：${dividend} ${unitLabel}${itemLabel}，每${containerLabel}分 ${divisor} ${unitLabel}`,
          `平均分配：${quotient} × ${divisor} = ${dividend}（${unitLabel}），刚好分给 ${quotient} ${containerLabel}`,
          `标准算式：${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}），没有余数`,
        ]
    : remainder > 0
      ? [
          `总数：${dividend} ${unitLabel}${itemLabel}，每${containerLabel}装 ${divisor} ${unitLabel}`,
          `装满托盘：${quotient} × ${divisor} = ${usedCount}（${unitLabel}），装满 ${quotient} ${containerLabel}`,
          `剩余检验：${dividend} - ${usedCount} = ${remainder}（${unitLabel}），余数 ${remainder} < 除数 ${divisor}`,
          `标准算式：${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}）…… ${remainder}（${unitLabel}）`,
        ]
      : [
          `总数：${dividend} ${unitLabel}${itemLabel}，每${containerLabel}装 ${divisor} ${unitLabel}`,
          `平均装盘：${quotient} × ${divisor} = ${dividend}（${unitLabel}），正好装满 ${quotient} ${containerLabel}`,
          `标准算式：${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}），没有余数`,
        ];

  const fullAnswerText = isRecipient
    ? remainder > 0
      ? `${dividend} ${unitLabel}${itemLabel}每${containerLabel}分 ${divisor} ${unitLabel}，可以分给 ${quotient} ${containerLabel}（共分走 ${usedCount} ${unitLabel}），还余下 ${remainder} ${unitLabel}；因为余数 ${remainder} 小于除数 ${divisor}，不够再分给 1 ${containerLabel}，所以 ${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}）余 ${remainder}（${unitLabel}）。`
      : `${dividend} ${unitLabel}${itemLabel}每${containerLabel}分 ${divisor} ${unitLabel}，刚好分给 ${quotient} ${containerLabel}，没有剩余，所以 ${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}）。`
    : remainder > 0
      ? `${dividend} ${unitLabel}${itemLabel}每${containerLabel}装 ${divisor} ${unitLabel}，可以装满 ${quotient} ${containerLabel}（共装走 ${usedCount} ${unitLabel}），还余下 ${remainder} ${unitLabel}；因为余数 ${remainder} 小于除数 ${divisor}，不够再装 1 ${containerLabel}，所以 ${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}）余 ${remainder}（${unitLabel}）。`
      : `${dividend} ${unitLabel}${itemLabel}每${containerLabel}装 ${divisor} ${unitLabel}，正好装满 ${quotient} ${containerLabel}，没有剩余，所以 ${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}）。`;

  return {
    mode: 'equal_division_plates',
    operandA: dividend,
    operandB: divisor,
    operatorSymbol: '÷',
    result: quotient,
    quotient,
    remainder,
    needToTen: 0,
    remAfterMakeTen: 0,
    leftAfterBreakTen: 0,
    onesPartA: dividend % 10,
    hasRegrouping: remainder > 0,
    itemLabel,
    containerLabel,
    unitLabel,
    equationLines,
    summaryText:
      remainder > 0
        ? `${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}）…… ${remainder}（${unitLabel}）（余数 ${remainder} < ${divisor}）`
        : `${dividend} ÷ ${divisor} = ${quotient}（${containerLabel}）（正好分完）`,
    fullAnswerText,
  };
}

/**
 * Continuous [0, 1] kinematic sampler for COUNTERS_BLOCKS_3D.
 * Pauses & flashes cleanly at the make-10 / break-10 / remainder milestone!
 */
export function sampleCountersBlocks(
  params: CountersBlocksParams,
  solution: CountersBlocksSolution,
  rawProgress: number
): CountersBlocksSample {
  const p = clamp(rawProgress, 0, 1);

  if (solution.mode === 'make_ten_add') {
    const transferRatio = solution.hasRegrouping
      ? smoothWindow(p, 0.08, 0.52)
      : smoothWindow(p, 0.1, 0.85);
    const combineRatio = solution.hasRegrouping ? smoothWindow(p, 0.65, 0.96) : transferRatio;
    const tenCompletedFlash = solution.hasRegrouping && p >= 0.5 && p <= 0.72;

    const settledTransfer = transferRatio >= 0.99 ? solution.needToTen : 0;
    const leftFrameSettled = solution.operandA + settledTransfer;
    const rightFrameSettled = solution.operandB - settledTransfer;

    let phaseLabel = `摆出 ${solution.operandA} 和 ${solution.operandB}`;
    if (solution.hasRegrouping) {
      if (p >= 0.85) {
        phaseLabel = `10 + ${solution.remAfterMakeTen} = ${solution.result}`;
      } else if (p >= 0.5) {
        phaseLabel = `凑满整十！${solution.operandA} + ${solution.needToTen} = 10`;
      } else if (p > 0.08) {
        phaseLabel = `搬运 ${solution.needToTen} ${solution.unitLabel}凑十中…`;
      }
    } else if (p >= 0.8) {
      phaseLabel = `合并得出 ${solution.result}`;
    }

    return {
      progress: p,
      phaseLabel,
      leftFrameSettled,
      rightFrameSettled,
      movingBlockCount: solution.hasRegrouping ? solution.needToTen : solution.operandB,
      transferRatio,
      combineRatio,
      tenCompletedFlash,
      onesRegroupRatio: 0,
      tensRegroupRatio: 0,
      hundredsRegroupRatio: 0,
      mergeRowsRatio: 0,
      revealedColumnCount: 0,
      platesFilledFloat: 0,
      completedPlates: 0,
      remainderFlyRatio: 0,
      remainderFlash: false,
    };
  }

  if (solution.mode === 'break_ten_sub') {
    const transferRatio = smoothWindow(p, 0.08, 0.52);
    const combineRatio = smoothWindow(p, 0.64, 0.96);
    const tenCompletedFlash = solution.hasRegrouping && p >= 0.5 && p <= 0.72;

    let phaseLabel = `${solution.operandA} 拆成 10 和 ${solution.onesPartA}`;
    if (solution.hasRegrouping) {
      if (p >= 0.85) {
        phaseLabel = `${solution.leftAfterBreakTen} + ${solution.onesPartA} = ${solution.result}`;
      } else if (p >= 0.5) {
        phaseLabel = `破十完成：10 - ${solution.operandB} = ${solution.leftAfterBreakTen}`;
      } else if (p > 0.08) {
        phaseLabel = `从整十框拿走 ${solution.operandB} ${solution.unitLabel}…`;
      }
    } else if (p >= 0.6) {
      phaseLabel = `个位减完得 ${solution.result}`;
    }

    return {
      progress: p,
      phaseLabel,
      leftFrameSettled: transferRatio >= 0.99 ? solution.leftAfterBreakTen : 10,
      rightFrameSettled: solution.onesPartA,
      movingBlockCount: solution.operandB,
      transferRatio,
      combineRatio,
      tenCompletedFlash,
      onesRegroupRatio: 0,
      tensRegroupRatio: 0,
      hundredsRegroupRatio: 0,
      mergeRowsRatio: 0,
      revealedColumnCount: 0,
      platesFilledFloat: 0,
      completedPlates: 0,
      remainderFlyRatio: 0,
      remainderFlash: false,
    };
  }

  if (solution.mode === 'place_value_column') {
    const onesRegroupRatio = smoothWindow(p, 0.1, 0.42);
    const tensRegroupRatio = smoothWindow(p, 0.45, 0.76);
    const hundredsRegroupRatio = smoothWindow(p, 0.76, 0.94);
    const mergeRowsRatio = smoothWindow(p, 0.8, 0.98);
    const revealedColumnCount =
      p < 0.2 ? 0 : p < 0.52 ? 1 : p < 0.8 ? 2 : p < 0.95 ? 3 : 4;

    const isSimpleOnes =
      solution.operandA < 10 && solution.operandB < 10 && solution.result < 10;
    let phaseLabel = isSimpleOnes
      ? `摆出个位${solution.itemLabel}：${solution.operandA} ${solution.operatorSymbol} ${solution.operandB}`
      : `数位对齐：${solution.operandA} ${solution.operatorSymbol} ${solution.operandB}`;
    if (isSimpleOnes) {
      if (p >= 0.85) {
        phaseLabel = `得出结果：${solution.operandA} ${solution.operatorSymbol} ${solution.operandB} = ${solution.result}`;
      } else if (p >= 0.2) {
        phaseLabel = `${solution.operatorSymbol === '+' ? '合并' : '拿走'} ${solution.operandB} ${solution.unitLabel}：${solution.operandA} ${solution.operatorSymbol} ${solution.operandB} = ${solution.result}`;
      }
    } else if (p >= 0.9) {
      phaseLabel = `竖式结果：${solution.result}`;
    } else if (p >= 0.5) {
      phaseLabel = `计算十位${solution.columnDetail?.carryTensToHundreds ? '（满十进百）' : solution.columnDetail?.borrowFromHundreds ? '（百位退一当十）' : ''}`;
    } else if (p >= 0.15) {
      phaseLabel = `计算个位${solution.columnDetail?.carryOnesToTens ? '（满十进一）' : solution.columnDetail?.borrowFromTens ? '（十位退一当十）' : ''}`;
    }

    return {
      progress: p,
      phaseLabel,
      leftFrameSettled: 0,
      rightFrameSettled: 0,
      movingBlockCount: 0,
      transferRatio: 0,
      combineRatio: 0,
      tenCompletedFlash: false,
      onesRegroupRatio,
      tensRegroupRatio,
      hundredsRegroupRatio,
      mergeRowsRatio,
      revealedColumnCount,
      platesFilledFloat: 0,
      completedPlates: 0,
      remainderFlyRatio: 0,
      remainderFlash: false,
    };
  }

  // equal_division_plates
  const q = solution.quotient;
  const hasRem = solution.remainder > 0;
  const plateSpanEnd = hasRem ? 0.75 : 0.95;
  const plateProgress = q > 0 ? smoothWindow(p, 0.05, plateSpanEnd) : 1;
  const platesFilledFloat = plateProgress * q;
  const completedPlates = Math.min(q, Math.floor(platesFilledFloat + 1e-4));
  const remainderFlyRatio = hasRem ? smoothWindow(p, 0.76, 0.95) : 0;
  const remainderFlash = hasRem && p >= 0.82;

  const isRecipientSample = /^(只|人|名|位|个小朋友|名同学|头|匹|条|队|组)$/.test(
    solution.containerLabel
  );
  let phaseLabel = `待分：${solution.operandA} ${solution.unitLabel}${solution.itemLabel}`;
  if (hasRem && p >= 0.82) {
    phaseLabel = `${isRecipientSample ? '分给' : '装满'} ${q} ${solution.containerLabel}，余 ${solution.remainder} ${solution.unitLabel}（< ${solution.operandB}）`;
  } else if (!hasRem && p >= 0.9) {
    phaseLabel = `${isRecipientSample ? '刚好分给' : '正好装满'} ${q} ${solution.containerLabel}，无余数`;
  } else if (p > 0.06) {
    phaseLabel = `已${isRecipientSample ? '分' : '装'} ${completedPlates}/${q} ${solution.containerLabel}（每${solution.containerLabel} ${solution.operandB} ${solution.unitLabel}）`;
  }

  void params;
  return {
    progress: p,
    phaseLabel,
    leftFrameSettled: 0,
    rightFrameSettled: 0,
    movingBlockCount: 0,
    transferRatio: 0,
    combineRatio: 0,
    tenCompletedFlash: false,
    onesRegroupRatio: 0,
    tensRegroupRatio: 0,
    hundredsRegroupRatio: 0,
    mergeRowsRatio: 0,
    revealedColumnCount: 0,
    platesFilledFloat,
    completedPlates,
    remainderFlyRatio,
    remainderFlash,
  };
}

/**
 * Generates step-by-step SolutionStep[] walkthrough script for COUNTERS_BLOCKS_3D.
 * Pauses and flashes at make-10, place-value regrouping, or remainder inspection!
 */
export function buildCountersBlocksScript(
  params: CountersBlocksParams,
  givenSolution?: CountersBlocksSolution,
  itemId = 'counters_blocks'
): SolutionStep[] {
  const sol = givenSolution ?? solveCountersBlocks(params);

  if (sol.mode === 'make_ten_add') {
    if (sol.hasRegrouping) {
      return finalizeDrafts(itemId, [
        {
          title: '摆出两堆十格框',
          text: `先看算式 ${sol.operandA} + ${sol.operandB}：左十格框摆出 ${sol.operandA} ${sol.unitLabel}蓝${sol.itemLabel}，右十格框摆出 ${sol.operandB} ${sol.unitLabel}橙${sol.itemLabel}。左框还空 ${sol.needToTen} 格就能凑成整 10！`,
          formula: `${sol.operandA} + ${sol.operandB} = ?（左框差 ${sol.needToTen} 凑满 10）`,
          camera: 'iso_45',
          from: 0,
          to: 0.12,
          moveMs: 1100,
          spotlight: {
            tone: 'focus',
            cells: [
              { row: 0, col: -1, tone: 'focus' },
              { row: 1, col: -1, tone: 'focus' },
            ],
            equationLines: [0],
            revealEquationLines: 1,
          },
        },
        {
          title: `搬 ${sol.needToTen} ${sol.unitLabel}凑满整十`,
          text: `把右边的 ${sol.operandB} 分成 ${sol.needToTen} 和 ${sol.remAfterMakeTen}，将 ${sol.needToTen} ${sol.unitLabel}平滑搬进左十格框，啪！左框刚好凑满 1 个整十（${sol.operandA} + ${sol.needToTen} = 10）！`,
          formula: `${sol.operandA} + ${sol.needToTen} = 10（右框还剩 ${sol.remAfterMakeTen}）`,
          camera: 'iso_45',
          from: 0.12,
          to: 0.56,
          moveMs: 1250,
          keyMoment: true,
          spotlight: {
            tone: 'ok',
            event: true,
            cells: [{ row: 0, col: -1, tone: 'ok' }],
            movingCells: [{ row: 0, col: sol.operandA, tone: 'ok' }],
            equationLines: [1, 2],
            revealEquationLines: 3,
          },
        },
        {
          title: '整十加零头',
          text: `左边满满 1 个十（10），加上右边剩下的 ${sol.remAfterMakeTen} ${sol.unitLabel}，10 + ${sol.remAfterMakeTen} = ${sol.result}，一眼看出得数！`,
          formula: `10 + ${sol.remAfterMakeTen} = ${sol.result}`,
          camera: 'top_ortho',
          from: 0.56,
          to: 0.85,
          moveMs: 1150,
          spotlight: {
            tone: 'ok',
            cells: [
              { row: 0, col: -1, tone: 'ok' },
              { row: 1, col: -1, tone: 'focus' },
            ],
            equationLines: [3],
            revealEquationLines: 4,
          },
        },
        {
          title: '结论',
          final: true,
          text: `看大数拆小数凑成十！${sol.operandA} 加 ${sol.needToTen} 得 10，再加 ${sol.remAfterMakeTen} 等于 ${sol.result} ${sol.unitLabel}！`,
          formula: `${sol.operandA} + ${sol.operandB} = 10 + ${sol.remAfterMakeTen} = ${sol.result}`,
          camera: 'iso_45',
          from: 0.85,
          to: 1,
          moveMs: 1200,
          keyMoment: true,
          spotlight: {
            tone: 'ok',
            event: true,
            cells: [
              { row: 0, col: -1, tone: 'ok' },
              { row: 1, col: -1, tone: 'ok' },
            ],
            equationLines: [2, 3],
            revealEquationLines: 4,
          },
        },
      ]);
    }

    return finalizeDrafts(itemId, [
      {
        title: '摆出积木',
        text: `观察算式 ${sol.operandA} + ${sol.operandB}：左右两框分别摆出 ${sol.operandA} ${sol.unitLabel}和 ${sol.operandB} ${sol.unitLabel}${sol.itemLabel}。`,
        formula: `${sol.operandA} + ${sol.operandB} = ?`,
        camera: 'iso_45',
        from: 0,
        to: 0.35,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [
            { row: 0, col: -1, tone: 'focus' },
            { row: 1, col: -1, tone: 'focus' },
          ],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '合并数一数',
        final: true,
        text: `两堆合起来数一数，${sol.operandA} 加 ${sol.operandB} 一共等于 ${sol.result} ${sol.unitLabel}！`,
        formula: `${sol.operandA} + ${sol.operandB} = ${sol.result}`,
        camera: 'iso_45',
        from: 0.35,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          cells: [{ row: 0, col: -1, tone: 'ok' }],
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  if (sol.mode === 'break_ten_sub') {
    return finalizeDrafts(itemId, [
      {
        title: `把 ${sol.operandA} 分成 10 和 ${sol.onesPartA}`,
        text: `计算 ${sol.operandA} - ${sol.operandB}：左框摆满 1 个整十（10 ${sol.unitLabel}），右框摆零头 ${sol.onesPartA} ${sol.unitLabel}。${sol.hasRegrouping ? `个位 ${sol.onesPartA} 不够减 ${sol.operandB}，启用破十法！` : `个位 ${sol.onesPartA} 够减 ${sol.operandB}！`}`,
        formula: `${sol.operandA} = 10 + ${sol.onesPartA}`,
        camera: 'iso_45',
        from: 0,
        to: 0.12,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [
            { row: 0, col: -1, tone: 'focus' },
            { row: 1, col: -1, tone: 'focus' },
          ],
          equationLines: [0, 1],
          revealEquationLines: 2,
        },
      },
      {
        title: sol.hasRegrouping ? `破整十减走 ${sol.operandB}` : `个位直接减 ${sol.operandB}`,
        text: sol.hasRegrouping
          ? `直接从左边的整十框拆走 ${sol.operandB} ${sol.unitLabel}，10 - ${sol.operandB} = ${sol.leftAfterBreakTen}，左框还剩醒目的 ${sol.leftAfterBreakTen} ${sol.unitLabel}！`
          : `从右边个位 ${sol.onesPartA} ${sol.unitLabel}中拿走 ${sol.operandB} ${sol.unitLabel}，还剩 ${sol.onesPartA - sol.operandB} ${sol.unitLabel}！`,
        formula: sol.hasRegrouping
          ? `10 - ${sol.operandB} = ${sol.leftAfterBreakTen}`
          : `${sol.onesPartA} - ${sol.operandB} = ${sol.onesPartA - sol.operandB}`,
        camera: 'iso_45',
        from: 0.12,
        to: 0.56,
        moveMs: 1250,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          cells: [{ row: 0, col: -1, tone: 'ok' }],
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
      {
        title: '剩块合零头',
        text: sol.hasRegrouping
          ? `把整十框剩下的 ${sol.leftAfterBreakTen} ${sol.unitLabel}和右边的零头 ${sol.onesPartA} ${sol.unitLabel}合起来：${sol.leftAfterBreakTen} + ${sol.onesPartA} = ${sol.result}！`
          : `整十框的 10 加上个位剩下的 ${sol.onesPartA - sol.operandB}，合起来等于 ${sol.result}！`,
        formula: sol.hasRegrouping
          ? `${sol.leftAfterBreakTen} + ${sol.onesPartA} = ${sol.result}`
          : `10 + ${sol.onesPartA - sol.operandB} = ${sol.result}`,
        camera: 'top_ortho',
        from: 0.56,
        to: 0.85,
        moveMs: 1150,
        spotlight: {
          tone: 'ok',
          cells: [
            { row: 0, col: -1, tone: 'ok' },
            { row: 1, col: -1, tone: 'ok' },
          ],
          equationLines: [3],
          revealEquationLines: 4,
        },
      },
      {
        title: '结论',
        final: true,
        text: sol.hasRegrouping
          ? `破十法先算 10 减 ${sol.operandB} 得 ${sol.leftAfterBreakTen}，再加 ${sol.onesPartA} 等于 ${sol.result} ${sol.unitLabel}！`
          : `个位够减直接算，${sol.operandA} 减 ${sol.operandB} 等于 ${sol.result} ${sol.unitLabel}！`,
        formula: `${sol.operandA} - ${sol.operandB} = ${sol.result}`,
        camera: 'iso_45',
        from: 0.85,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          cells: [
            { row: 0, col: -1, tone: 'ok' },
            { row: 1, col: -1, tone: 'ok' },
          ],
          equationLines: [2, 3],
          revealEquationLines: 4,
        },
      },
    ]);
  }

  if (sol.mode === 'place_value_column') {
    const cd = sol.columnDetail!;
    const isAdd = cd.operator === '+';
    if (sol.operandA < 10 && sol.operandB < 10 && sol.result < 10) {
      return finalizeDrafts(itemId, [
        {
          title: isAdd
            ? `摆出 ${sol.operandA} 和 ${sol.operandB}`
            : `摆出 ${sol.operandA} ${sol.unitLabel}${sol.itemLabel}`,
          text: isAdd
            ? `先看算式 ${sol.operandA} + ${sol.operandB}：在个位摆出 ${sol.operandA} ${sol.unitLabel}和 ${sol.operandB} ${sol.unitLabel}${sol.itemLabel}。`
            : `先看算式 ${sol.operandA} - ${sol.operandB}：摆出原有的 ${sol.operandA} ${sol.unitLabel}${sol.itemLabel}。`,
          formula: `${sol.operandA} ${sol.operatorSymbol} ${sol.operandB} = ?`,
          camera: 'iso_45',
          from: 0,
          to: 0.28,
          moveMs: 1100,
          spotlight: {
            tone: 'focus',
            cells: [{ row: 0, col: 0, tone: 'focus' }],
            equationLines: [0],
            revealEquationLines: 1,
          },
        },
        {
          title: isAdd
            ? `添上 ${sol.operandB} ${sol.unitLabel}合并`
            : `拿走 ${sol.operandB} ${sol.unitLabel}`,
          text: isAdd
            ? `把 ${sol.operandA} ${sol.unitLabel}和 ${sol.operandB} ${sol.unitLabel}合在一起数一数：${sol.operandA} + ${sol.operandB} = ${sol.result}！`
            : `从 ${sol.operandA} ${sol.unitLabel}${sol.itemLabel}中拿走 ${sol.operandB} ${sol.unitLabel}，数一数还剩下 ${sol.result} ${sol.unitLabel}！`,
          formula: `${sol.operandA} ${sol.operatorSymbol} ${sol.operandB} = ${sol.result}`,
          camera: 'iso_45',
          from: 0.28,
          to: 0.72,
          moveMs: 1150,
          keyMoment: true,
          spotlight: {
            tone: 'ok',
            event: true,
            cells: [{ row: 0, col: 0, tone: 'ok' }],
            equationLines: [1],
            revealEquationLines: 2,
          },
        },
        {
          title: `得出得数 ${sol.result}`,
          final: true,
          text: `${sol.operandA} ${isAdd ? '加' : '减'} ${sol.operandB} 等于 ${sol.result} ${sol.unitLabel}！`,
          formula: `${sol.operandA} ${sol.operatorSymbol} ${sol.operandB} = ${sol.result}（${sol.unitLabel}）`,
          camera: 'iso_45',
          from: 0.72,
          to: 1,
          moveMs: 1150,
          keyMoment: true,
          spotlight: {
            tone: 'ok',
            event: true,
            cells: [{ row: 0, col: 0, tone: 'ok' }],
            equationLines: [2],
            revealEquationLines: 3,
          },
        },
      ]);
    }

    return finalizeDrafts(itemId, [
      {
        title: '摆出十进位值积木',
        text: `把 ${sol.operandA} 和 ${sol.operandB} 按百位板（10×10）、十位条（10×1）、个位块（1×1）上下对齐摆好，竖式计算从个位开始！`,
        formula: `${sol.operandA} ${sol.operatorSymbol} ${sol.operandB} = ?`,
        camera: 'iso_45',
        from: 0,
        to: 0.12,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [
            { row: 0, col: 0, tone: 'focus' },
            { row: 1, col: 1, tone: 'focus' },
            { row: 2, col: 2, tone: 'focus' },
          ],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: isAdd
          ? cd.carryOnesToTens
            ? '个位满十进一'
            : '先算个位'
          : cd.borrowFromTens
            ? '个位退一当十'
            : '先算个位',
        text: sol.equationLines[1],
        formula: isAdd
          ? `${cd.digitsA.ones} + ${cd.digitsB.ones} = ${cd.rawOnes}`
          : `${cd.rawOnes} - ${cd.digitsB.ones} = ${cd.digitsResult.ones}`,
        camera: 'iso_45',
        from: 0.12,
        to: 0.44,
        moveMs: 1200,
        keyMoment: cd.carryOnesToTens > 0 || cd.borrowFromTens,
        spotlight: {
          tone: cd.carryOnesToTens > 0 || cd.borrowFromTens ? 'ok' : 'focus',
          event: cd.carryOnesToTens > 0 || cd.borrowFromTens,
          cells: [{ row: 0, col: 0, tone: 'ok' }],
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: isAdd
          ? cd.carryTensToHundreds
            ? '十位满十进百'
            : '再算十位'
          : cd.borrowFromHundreds
            ? '十位退百当十'
            : '再算十位',
        text: sol.equationLines[2],
        formula: isAdd
          ? `十位合得 ${cd.rawTens} → 写 ${cd.digitsResult.tens}`
          : `十位 ${cd.rawTens} - ${cd.digitsB.tens} = ${cd.digitsResult.tens}`,
        camera: 'iso_45',
        from: 0.44,
        to: 0.78,
        moveMs: 1200,
        keyMoment: cd.carryTensToHundreds > 0 || cd.borrowFromHundreds,
        spotlight: {
          tone: cd.carryTensToHundreds > 0 || cd.borrowFromHundreds ? 'ok' : 'focus',
          event: cd.carryTensToHundreds > 0 || cd.borrowFromHundreds,
          cells: [{ row: 1, col: 1, tone: 'ok' }],
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
      {
        title:
          sol.operandA >= 100 || sol.operandB >= 100 || sol.result >= 100
            ? '汇总百位与结果'
            : '汇总得数',
        final: true,
        text: `相同数位对齐从个位算起，${sol.operandA} ${isAdd ? '加' : '减'} ${sol.operandB} 等于 ${sol.result} ${sol.unitLabel}！`,
        formula: `${sol.operandA} ${sol.operatorSymbol} ${sol.operandB} = ${sol.result}`,
        camera: 'iso_45',
        from: 0.78,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          cells: [
            { row: 2, col: 2, tone: 'ok' },
            { row: 1, col: 1, tone: 'ok' },
            { row: 0, col: 0, tone: 'ok' },
          ],
          equationLines: [3],
          revealEquationLines: 4,
        },
      },
    ]);
  }

  // equal_division_plates
  const plateCells: SpotlightCell[] = Array.from({ length: sol.quotient }, (_, idx) => ({
    row: 1,
    col: idx,
    tone: 'ok' as const,
  }));
  const isRecipientScript = /^(只|人|名|位|个小朋友|名同学|头|匹|条|队|组)$/.test(
    sol.containerLabel
  );
  const step1Title =
    sol.containerLabel === '盘'
      ? '清点总数与每盘容量'
      : isRecipientScript
        ? `清点总数与每${sol.containerLabel}份量`
        : `清点总数与每${sol.containerLabel}容量`;

  if (sol.remainder > 0) {
    return finalizeDrafts(itemId, [
      {
        title: step1Title,
        text: isRecipientScript
          ? `一共有 ${sol.operandA} ${sol.unitLabel}${sol.itemLabel}，规定每${sol.containerLabel}分 ${sol.operandB} ${sol.unitLabel}。我们看能分给几${sol.containerLabel}、还剩几${sol.unitLabel}！`
          : `桌上一共有 ${sol.operandA} ${sol.unitLabel}${sol.itemLabel}，规定每${sol.containerLabel}装满 ${sol.operandB} ${sol.unitLabel}。我们看能装满几${sol.containerLabel}、还剩几${sol.unitLabel}！`,
        formula: `${sol.operandA} ÷ ${sol.operandB} = ?`,
        camera: 'iso_45',
        from: 0,
        to: 0.12,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [{ row: 0, col: 0, tone: 'focus' }],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: isRecipientScript
          ? `每 ${sol.operandB} ${sol.unitLabel}分给一${sol.containerLabel}`
          : `每 ${sol.operandB} ${sol.unitLabel}装一${sol.containerLabel}`,
        text: isRecipientScript
          ? `每次分出 ${sol.operandB} ${sol.unitLabel}${sol.itemLabel}给 1 ${sol.containerLabel}，连分 ${sol.quotient} ${sol.containerLabel}共分走 ${sol.quotient} × ${sol.operandB} = ${sol.quotient * sol.operandB} ${sol.unitLabel}！`
          : `每次飞入 ${sol.operandB} ${sol.unitLabel}${sol.itemLabel}装满 1 ${sol.containerLabel}，连装 ${sol.quotient} ${sol.containerLabel}共分走 ${sol.quotient} × ${sol.operandB} = ${sol.quotient * sol.operandB} ${sol.unitLabel}！`,
        formula: `${sol.quotient} × ${sol.operandB} = ${sol.quotient * sol.operandB}（${isRecipientScript ? '分给' : '装满'} ${sol.quotient} ${sol.containerLabel}）`,
        camera: 'iso_45',
        from: 0.12,
        to: 0.68,
        moveMs: 1500,
        spotlight: {
          tone: 'ok',
          cells: plateCells,
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: `聚焦余数 ${sol.remainder} < ${sol.operandB}`,
        text: `还剩下 ${sol.remainder} ${sol.unitLabel}${sol.itemLabel}飞入余数席闪亮！注意看：余数 ${sol.remainder} 小于每${sol.containerLabel}所需的 ${sol.operandB} ${sol.unitLabel}，不够再${isRecipientScript ? '分给' : '装满'} 1 ${sol.containerLabel}！`,
        formula: `余数 ${sol.remainder} < 除数 ${sol.operandB}（不够再${isRecipientScript ? '分给' : '装'} 1 ${sol.containerLabel}）`,
        camera: 'top_ortho',
        from: 0.68,
        to: 0.86,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          event: true,
          cells: [{ row: 2, col: -1, tone: 'focus' }],
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
      {
        title: '结论',
        final: true,
        text: `最多${isRecipientScript ? '分给' : '装满'} ${sol.quotient} ${sol.containerLabel}还剩 ${sol.remainder} ${sol.unitLabel}，余数 ${sol.remainder} 小于除数 ${sol.operandB}！`,
        formula: `${sol.operandA} ÷ ${sol.operandB} = ${sol.quotient}（${sol.containerLabel}）…… ${sol.remainder}（${sol.unitLabel}）`,
        camera: 'iso_45',
        from: 0.86,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          cells: [...plateCells, { row: 2, col: -1, tone: 'focus' }],
          equationLines: [3],
          revealEquationLines: 4,
        },
      },
    ]);
  }

  return finalizeDrafts(itemId, [
    {
      title: step1Title,
      text: isRecipientScript
        ? `一共有 ${sol.operandA} ${sol.unitLabel}${sol.itemLabel}，每${sol.containerLabel}分 ${sol.operandB} ${sol.unitLabel}。`
        : `桌上一共有 ${sol.operandA} ${sol.unitLabel}${sol.itemLabel}，每${sol.containerLabel}装 ${sol.operandB} ${sol.unitLabel}。`,
      formula: `${sol.operandA} ÷ ${sol.operandB} = ?`,
      camera: 'iso_45',
      from: 0,
      to: 0.35,
      moveMs: 1100,
      spotlight: {
        tone: 'focus',
        cells: [{ row: 0, col: 0, tone: 'focus' }],
        equationLines: [0],
        revealEquationLines: 1,
      },
    },
    {
      title: isRecipientScript
        ? `刚好分给 ${sol.quotient} ${sol.containerLabel}`
        : `刚好装满 ${sol.quotient} ${sol.containerLabel}`,
      final: true,
      text: isRecipientScript
        ? `${sol.operandA} 除以 ${sol.operandB} 正好整除，刚好分给 ${sol.quotient} ${sol.containerLabel}没有剩余！`
        : `${sol.operandA} 除以 ${sol.operandB} 正好整除，刚好装满 ${sol.quotient} ${sol.containerLabel}没有剩余！`,
      formula: `${sol.operandA} ÷ ${sol.operandB} = ${sol.quotient}（${sol.containerLabel}）`,
      camera: 'iso_45',
      from: 0.35,
      to: 1,
      moveMs: 1350,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        cells: plateCells,
        equationLines: [1, 2],
        revealEquationLines: 3,
      },
    },
  ]);
}

export function buildCountersBlocksScriptObject(
  params: CountersBlocksParams,
  givenSolution?: CountersBlocksSolution,
  itemId = 'counters_blocks'
): SolutionScript {
  const sol = givenSolution ?? solveCountersBlocks(params);
  const steps = buildCountersBlocksScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.operandA}|${sol.operandB}|${sol.operatorSymbol}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}

/* ============================================================================
 * ENGINE 7: BAR_FRACTION_3D (3～6 年级和差倍、分数百分数、工程与比 3D 建模台)
 * ============================================================================ */

export type BarFractionMode = 'sum_diff_multiple' | 'fraction_vessel_pie';

export type SumDiffVariant =
  | 'sum_multiple'
  | 'diff_multiple'
  | 'unit_rate'
  | 'surplus_deficit';

export type FractionVariant =
  | 'unit_one_discovery'
  | 'work_coop'
  | 'fraction_add_sub'
  | 'ratio_split';

export interface BarFractionParams {
  mode: BarFractionMode;
  // ---- sum_diff_multiple fields ----
  sumDiffVariant?: SumDiffVariant;
  labelA?: string;
  labelB?: string;
  /** Default 1 for sum/diff-multiple; >1 for unit_rate (e.g. 3 items) or surplus_deficit rateA */
  partsA?: number;
  /** Multiple m for B (e.g. 3x -> 3; m=1 with extraOffset>0 models 和差问题!) */
  multiple?: number;
  /** +extra (e.g. +20 多20) or -deficit (e.g. -15 少15) */
  extraOffset?: number;
  /** Second offset used in surplus_deficit (e.g. -6 少6颗) */
  secondOffset?: number;
  /** Total sum (sum_multiple / unit_rate) or difference B - A (diff_multiple) */
  totalOrDiff?: number;
  unitLabel?: string;

  // ---- fraction_vessel_pie fields ----
  fractionVariant?: FractionVariant;
  numerator?: number;
  denominator?: number;
  numeratorB?: number;
  denominatorB?: number;
  fractionOp?: '+' | '-';
  /** Concrete known quantity (e.g. 18 升 remaining, or 250 ml total in ratio_split) */
  knownPartAmount?: number;
  knownPartKind?: 'remaining' | 'used' | 'whole';
  workDaysA?: number;
  workDaysB?: number;
  showAsPercent?: boolean;
  wholeLabel?: string;
  partALabel?: string;
  partBLabel?: string;
  visualStyle?: 'vessel' | 'pie' | 'both';
}

export interface BarFractionLayerSpec {
  /** 1-based layer id referenced by spotlight.faceIds */
  id: number;
  label: string;
  fraction: ExactFraction;
  startRatio: number;
  endRatio: number;
  amountValue?: number;
  color: string;
  isKnownAnchor?: boolean;
}

export interface BarFractionSolution {
  mode: BarFractionMode;
  isValid: boolean;
  // ---- Bar modeling outputs ----
  sumDiffVariant: SumDiffVariant;
  labelA: string;
  labelB: string;
  partsA: number;
  partsB: number;
  extraOffset: number;
  secondOffset: number;
  totalOrDiff: number;
  effectiveParts: number;
  adjustedTotal: number;
  unitValue: number;
  valueA: number;
  valueB: number;
  unitLabel: string;

  // ---- Fraction / Vessel / Pie outputs ----
  fractionVariant: FractionVariant;
  scaleSubdivisions: number;
  primaryFraction: ExactFraction;
  complementOrResultFraction: ExactFraction;
  wholeAmount: number;
  partAAmount: number;
  partBAmount: number;
  unitPerTickAmount: number;
  coopDays?: number;
  coopDaysFraction?: ExactFraction;
  layers: BarFractionLayerSpec[];

  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface BarFractionSample {
  progress: number;
  phaseLabel: string;
  /** [0, 1] slides +extra brick out (or brings dashed deficit brick in) to align equal parts */
  offsetDetachRatio: number;
  /** [0, 1] reconnects +extra brick at conclusion to verify B = m*unit + offset */
  offsetReattachRatio: number;
  /** [0, 1] stamps 1-unit value onto each 3D brick */
  equalDivisionRevealRatio: number;
  /** [0, 1] controls liquid level / daily coop pouring in 3D cylinder */
  liquidFillProgress: number;
  /** [0, 1] reveals common-denominator ticks & unit slice labels */
  subdivisionGridOpacity: number;
  /** [0, 1] separates pie wedges radially during inspection */
  pieExplodeRatio: number;
  /** [0, 1] illuminates full unit "1" whole capacity at final step */
  wholeRestoreRatio: number;
}

export const DEFAULT_BAR_FRACTION_PRESETS: Record<string, BarFractionParams> = {
  orchard_sum_multiple: {
    mode: 'sum_diff_multiple',
    sumDiffVariant: 'sum_multiple',
    labelA: '梨树',
    labelB: '桃树',
    partsA: 1,
    multiple: 3,
    extraOffset: 20,
    totalOrDiff: 160,
    unitLabel: '棵',
  },
  diff_multiple: {
    mode: 'sum_diff_multiple',
    sumDiffVariant: 'diff_multiple',
    labelA: '梨树',
    labelB: '桃树',
    partsA: 1,
    multiple: 3,
    extraOffset: 20,
    totalOrDiff: 90,
    unitLabel: '棵',
  },
  water_unit_one: {
    mode: 'fraction_vessel_pie',
    fractionVariant: 'unit_one_discovery',
    numerator: 2,
    denominator: 5,
    knownPartAmount: 18,
    knownPartKind: 'remaining',
    unitLabel: '升',
    wholeLabel: '整桶水(单位“1”)',
    partALabel: '已用',
    partBLabel: '剩余',
    visualStyle: 'both',
  },
  work_coop_6_12: {
    mode: 'fraction_vessel_pie',
    fractionVariant: 'work_coop',
    workDaysA: 6,
    workDaysB: 12,
    unitLabel: '天',
    wholeLabel: '整项工程(单位“1”)',
    partALabel: '甲工效',
    partBLabel: '乙工效',
    visualStyle: 'both',
  },
  fraction_add: {
    mode: 'fraction_vessel_pie',
    fractionVariant: 'fraction_add_sub',
    numerator: 1,
    denominator: 2,
    numeratorB: 1,
    denominatorB: 3,
    fractionOp: '+',
    unitLabel: '份',
    visualStyle: 'both',
  },
  ratio_juice: {
    mode: 'fraction_vessel_pie',
    fractionVariant: 'ratio_split',
    numerator: 2,
    denominator: 3,
    knownPartAmount: 250,
    unitLabel: '毫升',
    wholeLabel: '调制果汁总量',
    partALabel: '纯原汁',
    partBLabel: '纯净水',
    visualStyle: 'both',
  },
};

/**
 * Deterministic solver for BAR_FRACTION_3D covering Grades 3-6 word problems,
 * fractions, percentages, unit-"1" correspondence, cooperative work, and ratios.
 */
export function solveBarFraction(params: BarFractionParams): BarFractionSolution {
  const defaultFrac = simplifyFraction(1, 1);

  if (params.mode === 'sum_diff_multiple') {
    const variant: SumDiffVariant = params.sumDiffVariant ?? 'sum_multiple';
    const labelA = params.labelA ?? '梨树';
    const labelB = params.labelB ?? '桃树';
    const unitLabel = params.unitLabel ?? '棵';
    const extraOffset = Math.round(params.extraOffset ?? 20);
    const secondOffset = Math.round(params.secondOffset ?? -6);

    if (variant === 'unit_rate') {
      const pA = clampInt(params.partsA ?? 3, 1, 12);
      const pB = clampInt(params.multiple ?? 5, 1, 15);
      const knownA = Math.max(1, params.totalOrDiff ?? 135);
      const unitValue = knownA / pA;
      const valueB = unitValue * pB;
      const uStr = formatNumber(unitValue);
      const bStr = formatNumber(valueB);

      const equationLines = [
        `已知条件：${labelA} ${pA} 份对应 ${formatNumber(knownA)} ${unitLabel}`,
        `先归一求 1 份：${formatNumber(knownA)} ÷ ${pA} = ${uStr}（${unitLabel}）`,
        `再求 ${labelB}（${pB} 份）：${uStr} × ${pB} = ${bStr}（${unitLabel}）`,
      ];
      const fullAnswerText = `归一法求解：${pA} 份共 ${formatNumber(knownA)} ${unitLabel}，先算出 1 份是 ${formatNumber(knownA)} ÷ ${pA} = ${uStr} ${unitLabel}，那么 ${pB} 份就是 ${uStr} × ${pB} = ${bStr} ${unitLabel}。`;

      return {
        mode: 'sum_diff_multiple',
        isValid: true,
        sumDiffVariant: 'unit_rate',
        labelA,
        labelB,
        partsA: pA,
        partsB: pB,
        extraOffset: 0,
        secondOffset: 0,
        totalOrDiff: knownA,
        effectiveParts: pA,
        adjustedTotal: knownA,
        unitValue,
        valueA: knownA,
        valueB,
        unitLabel,
        fractionVariant: 'unit_one_discovery',
        scaleSubdivisions: pB,
        primaryFraction: defaultFrac,
        complementOrResultFraction: defaultFrac,
        wholeAmount: valueB,
        partAAmount: knownA,
        partBAmount: valueB,
        unitPerTickAmount: unitValue,
        layers: [],
        equationLines,
        summaryText: `1 份 = ${uStr} ${unitLabel}，${labelB}(${pB}份) = ${bStr} ${unitLabel}`,
        fullAnswerText,
      };
    }

    if (variant === 'surplus_deficit') {
      const rateA = clampInt(params.partsA ?? 5, 1, 20);
      const rateB = clampInt(params.multiple ?? 8, rateA + 1, 25);
      const diffRate = rateB - rateA;
      const totalGap = Math.abs(extraOffset - secondOffset);
      const countPeople = totalGap / diffRate;
      const totalItems = rateA * countPeople + extraOffset;
      const pStr = formatNumber(countPeople);
      const itemStr = formatNumber(totalItems);

      const tagA = extraOffset >= 0 ? `盈(多) ${extraOffset}` : `亏(少) ${Math.abs(extraOffset)}`;
      const tagB =
        secondOffset >= 0 ? `盈(多) ${secondOffset}` : `亏(少) ${Math.abs(secondOffset)}`;

      const equationLines = [
        `两次分配对比：每份分 ${rateA} ${tagA}；每份分 ${rateB} ${tagB}`,
        `总差额：${formatNumber(totalGap)} ${unitLabel}，每份差：${rateB} - ${rateA} = ${diffRate} ${unitLabel}`,
        `份数(人数)：${formatNumber(totalGap)} ÷ ${diffRate} = ${pStr}`,
        `物品总量：${rateA} × ${pStr} ${extraOffset >= 0 ? `+ ${extraOffset}` : `- ${Math.abs(extraOffset)}`} = ${itemStr}（${unitLabel}）`,
      ];
      const fullAnswerText = `盈亏问题：两次分配总差额为 ${formatNumber(totalGap)} ${unitLabel}，每份相差 ${rateB} - ${rateA} = ${diffRate} ${unitLabel}，所以共有 ${formatNumber(totalGap)} ÷ ${diffRate} = ${pStr} 份，总量为 ${itemStr} ${unitLabel}。`;

      return {
        mode: 'sum_diff_multiple',
        isValid: countPeople > 0,
        sumDiffVariant: 'surplus_deficit',
        labelA: `每份${rateA}`,
        labelB: `每份${rateB}`,
        partsA: rateA,
        partsB: rateB,
        extraOffset,
        secondOffset,
        totalOrDiff: totalGap,
        effectiveParts: diffRate,
        adjustedTotal: totalGap,
        unitValue: countPeople,
        valueA: countPeople,
        valueB: totalItems,
        unitLabel,
        fractionVariant: 'unit_one_discovery',
        scaleSubdivisions: diffRate,
        primaryFraction: defaultFrac,
        complementOrResultFraction: defaultFrac,
        wholeAmount: totalItems,
        partAAmount: countPeople,
        partBAmount: totalItems,
        unitPerTickAmount: countPeople,
        layers: [],
        equationLines,
        summaryText: `共 ${pStr} 份，总量 ${itemStr} ${unitLabel}`,
        fullAnswerText,
      };
    }

    // Standard sum_multiple (incl. 和差 when m=1) & diff_multiple
    const partsA = 1;
    const minM = variant === 'diff_multiple' ? 2 : 1;
    const partsB = clampInt(params.multiple ?? 3, minM, 10);
    const totalOrDiff = Math.max(1, params.totalOrDiff ?? (variant === 'sum_multiple' ? 160 : 90));
    const effectiveParts = variant === 'sum_multiple' ? partsA + partsB : partsB - partsA;
    const adjustedTotal = totalOrDiff - extraOffset;
    const unitValue = adjustedTotal / effectiveParts;
    const valueA = unitValue * partsA;
    const valueB = unitValue * partsB + extraOffset;

    const uStr = formatNumber(unitValue);
    const aStr = formatNumber(valueA);
    const bStr = formatNumber(valueB);
    const adjStr = formatNumber(adjustedTotal);

    const offsetPhrase =
      extraOffset > 0
        ? `多 ${extraOffset} ${unitLabel}`
        : extraOffset < 0
          ? `少 ${Math.abs(extraOffset)} ${unitLabel}`
          : '刚好整倍';

    const adjustActionLine =
      extraOffset > 0
        ? `移走多余的 ${extraOffset} ${unitLabel}：${formatNumber(totalOrDiff)} - ${extraOffset} = ${adjStr}（${unitLabel}）`
        : extraOffset < 0
          ? `补上缺少的 ${Math.abs(extraOffset)} ${unitLabel}：${formatNumber(totalOrDiff)} + ${Math.abs(extraOffset)} = ${adjStr}（${unitLabel}）`
          : `无需增减，整倍对应数量 = ${adjStr}（${unitLabel}）`;

    const partsExpr =
      variant === 'sum_multiple'
        ? `1 + ${partsB} = ${effectiveParts}（份）`
        : `${partsB} - 1 = ${effectiveParts}（份）`;

    const equationLines = [
      `看基准 1 份：设${labelA}为 1 份，${labelB}是 ${partsB} 份${extraOffset !== 0 ? `（${offsetPhrase}）` : ''}`,
      adjustActionLine,
      `求等份数与 1 份量：${partsExpr}，${adjStr} ÷ ${effectiveParts} = ${uStr}（${unitLabel}）`,
      `分别求解：${labelA} = ${aStr} ${unitLabel}，${labelB} = ${uStr} × ${partsB}${extraOffset > 0 ? ` + ${extraOffset}` : extraOffset < 0 ? ` - ${Math.abs(extraOffset)}` : ''} = ${bStr} ${unitLabel}`,
    ];

    const relTitle =
      variant === 'sum_multiple'
        ? partsB === 1
          ? `共 ${formatNumber(totalOrDiff)} ${unitLabel}，${labelB}比${labelA}${offsetPhrase}`
          : `共 ${formatNumber(totalOrDiff)} ${unitLabel}，${labelB}比${labelA}的 ${partsB} 倍${offsetPhrase}`
        : `${labelB}比${labelA}多 ${formatNumber(totalOrDiff)} ${unitLabel}，且是${labelA}的 ${partsB} 倍${extraOffset !== 0 ? offsetPhrase : ''}`;

    const fullAnswerText = `已知${labelA}和${labelB}${relTitle}：把${labelA}看作 1 份，先${extraOffset > 0 ? `移走多余的 ${extraOffset} ${unitLabel}得 ${adjStr} ${unitLabel}` : extraOffset < 0 ? `补齐缺少的 ${Math.abs(extraOffset)} ${unitLabel}得 ${adjStr} ${unitLabel}` : `对齐总数量 ${adjStr} ${unitLabel}`}，刚好对应 ${effectiveParts} 等份，算出 1 份（${labelA}）= ${adjStr} ÷ ${effectiveParts} = ${aStr} ${unitLabel}，${labelB} = ${bStr} ${unitLabel}。`;

    return {
      mode: 'sum_diff_multiple',
      isValid: adjustedTotal > 0,
      sumDiffVariant: variant,
      labelA,
      labelB,
      partsA,
      partsB,
      extraOffset,
      secondOffset: 0,
      totalOrDiff,
      effectiveParts,
      adjustedTotal,
      unitValue,
      valueA,
      valueB,
      unitLabel,
      fractionVariant: 'unit_one_discovery',
      scaleSubdivisions: effectiveParts,
      primaryFraction: defaultFrac,
      complementOrResultFraction: defaultFrac,
      wholeAmount: valueA + valueB,
      partAAmount: valueA,
      partBAmount: valueB,
      unitPerTickAmount: unitValue,
      layers: [],
      equationLines,
      summaryText: `1份(${labelA}) = ${aStr} ${unitLabel}，${labelB} = ${bStr} ${unitLabel}`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // Mode 2: fraction_vessel_pie
  // =========================================================================
  const fVariant: FractionVariant = params.fractionVariant ?? 'unit_one_discovery';
  const unitLabel = params.unitLabel ?? '升';

  // 2A) Cooperative Engineering Problem (工程合做: 甲独做 a 天，乙独做 b 天)
  if (fVariant === 'work_coop') {
    const daysA = clampInt(params.workDaysA ?? 6, 1, 30);
    const daysB = clampInt(params.workDaysB ?? 12, 1, 30);
    const commonDen = lcm(daysA, daysB);
    const ticks = commonDen <= 24 ? commonDen : 12;

    const rateA = simplifyFraction(1, daysA);
    const rateB = simplifyFraction(1, daysB);
    const combinedNum = commonDen / daysA + commonDen / daysB;
    const combinedRate = simplifyFraction(combinedNum, commonDen);
    const coopDaysFrac = simplifyFraction(combinedRate.den, combinedRate.num);
    const coopDays = coopDaysFrac.value;
    const daysStr =
      coopDaysFrac.den === 1
        ? `${coopDaysFrac.num}`
        : `${coopDaysFrac.text}（约 ${formatNumber(coopDays, 2)}）`;

    const layers: BarFractionLayerSpec[] = [
      {
        id: 1,
        label: `甲每天完成 ${rateA.text}`,
        fraction: rateA,
        startRatio: 0,
        endRatio: rateA.value,
        color: '#2563eb',
      },
      {
        id: 2,
        label: `乙每天完成 ${rateB.text}`,
        fraction: rateB,
        startRatio: rateA.value,
        endRatio: Math.min(1, rateA.value + rateB.value),
        color: '#10b981',
      },
    ];

    const equationLines = [
      `设工程总量为单位“1”：甲工效 = 1/${daysA}，乙工效 = 1/${daysB}`,
      `合做 1 天工效和：1/${daysA} + 1/${daysB} = ${commonDen / daysA}/${commonDen} + ${commonDen / daysB}/${commonDen} = ${combinedRate.text}`,
      `合做完成时间：1 ÷ ${combinedRate.text} = ${daysStr}（天）`,
    ];
    const fullAnswerText = `把整项工程看作单位“1”：甲每天完成 1/${daysA}，乙每天完成 1/${daysB}，两人合做每天完成 1/${daysA} + 1/${daysB} = ${combinedRate.text}，因此合做需要 1 ÷ ${combinedRate.text} = ${daysStr} 天完成。`;

    return {
      mode: 'fraction_vessel_pie',
      isValid: true,
      sumDiffVariant: 'sum_multiple',
      labelA: params.partALabel ?? '甲队',
      labelB: params.partBLabel ?? '乙队',
      partsA: commonDen / daysA,
      partsB: commonDen / daysB,
      extraOffset: 0,
      secondOffset: 0,
      totalOrDiff: 1,
      effectiveParts: ticks,
      adjustedTotal: 1,
      unitValue: 1 / ticks,
      valueA: rateA.value,
      valueB: rateB.value,
      unitLabel: '天',
      fractionVariant: 'work_coop',
      scaleSubdivisions: ticks,
      primaryFraction: rateA,
      complementOrResultFraction: combinedRate,
      wholeAmount: 1,
      partAAmount: rateA.value,
      partBAmount: rateB.value,
      unitPerTickAmount: 1 / ticks,
      coopDays,
      coopDaysFraction: coopDaysFrac,
      layers,
      equationLines,
      summaryText: `甲乙日工效和 = ${combinedRate.text}，合做 ${daysStr} 天完工`,
      fullAnswerText,
    };
  }

  // 2B) Fraction Addition / Subtraction with Common Denominator (异分母分数加减)
  if (fVariant === 'fraction_add_sub') {
    const denA = clampInt(params.denominator ?? 2, 2, 12);
    const numA = clampInt(params.numerator ?? 1, 1, denA - 1);
    const denB = clampInt(params.denominatorB ?? 3, 2, 12);
    const numB = clampInt(params.numeratorB ?? 1, 1, denB - 1);
    const op = params.fractionOp === '-' ? '-' : '+';

    const commonDen = lcm(denA, denB);
    const scaledA = numA * (commonDen / denA);
    const scaledB = numB * (commonDen / denB);
    const useSub = op === '-' && scaledA >= scaledB;
    const rawResNum = useSub ? scaledA - scaledB : scaledA + scaledB;

    const fracA = simplifyFraction(numA, denA);
    const fracB = simplifyFraction(numB, denB);
    const resFrac = simplifyFraction(rawResNum, commonDen);
    const capMax = Math.max(1, resFrac.value);

    const layers: BarFractionLayerSpec[] = useSub
      ? [
          {
            id: 1,
            label: `差值 ${resFrac.text}`,
            fraction: resFrac,
            startRatio: 0,
            endRatio: clamp(resFrac.value, 0, 1),
            color: '#10b981',
          },
          {
            id: 2,
            label: `减去 ${fracB.text}`,
            fraction: fracB,
            startRatio: clamp(resFrac.value, 0, 1),
            endRatio: clamp(fracA.value, 0, 1),
            color: '#f59e0b',
          },
        ]
      : [
          {
            id: 1,
            label: `${fracA.text} (= ${scaledA}/${commonDen})`,
            fraction: fracA,
            startRatio: 0,
            endRatio: fracA.value / capMax,
            color: '#2563eb',
          },
          {
            id: 2,
            label: `${fracB.text} (= ${scaledB}/${commonDen})`,
            fraction: fracB,
            startRatio: fracA.value / capMax,
            endRatio: (fracA.value + fracB.value) / capMax,
            color: '#f59e0b',
          },
        ];

    const sym = useSub ? '-' : '+';
    const equationLines = [
      `观察异分母：${fracA.text} ${sym} ${fracB.text}，分母 ${denA} 和 ${denB} 的最小公倍数是 ${commonDen}`,
      `通分切细等份：${fracA.text} = ${scaledA}/${commonDen}，${fracB.text} = ${scaledB}/${commonDen}`,
      `同分母计算：${scaledA}/${commonDen} ${sym} ${scaledB}/${commonDen} = ${rawResNum}/${commonDen}${resFrac.text !== `${rawResNum}/${commonDen}` ? ` = ${resFrac.text}` : ''}`,
    ];
    const fullAnswerText = `计算 ${fracA.text} ${sym} ${fracB.text}：先把单位“1”平均切成 ${commonDen} 等份通分，${fracA.text} 变成 ${scaledA}/${commonDen}，${fracB.text} 变成 ${scaledB}/${commonDen}，${useSub ? '相减' : '合并'}得到 ${resFrac.text}。`;

    return {
      mode: 'fraction_vessel_pie',
      isValid: true,
      sumDiffVariant: 'sum_multiple',
      labelA: fracA.text,
      labelB: fracB.text,
      partsA: scaledA,
      partsB: scaledB,
      extraOffset: 0,
      secondOffset: 0,
      totalOrDiff: rawResNum,
      effectiveParts: commonDen,
      adjustedTotal: rawResNum,
      unitValue: 1 / commonDen,
      valueA: fracA.value,
      valueB: fracB.value,
      unitLabel: '份',
      fractionVariant: 'fraction_add_sub',
      scaleSubdivisions: commonDen <= 24 ? commonDen : 12,
      primaryFraction: fracA,
      complementOrResultFraction: resFrac,
      wholeAmount: 1,
      partAAmount: fracA.value,
      partBAmount: fracB.value,
      unitPerTickAmount: 1 / commonDen,
      layers,
      equationLines,
      summaryText: `${fracA.text} ${sym} ${fracB.text} = ${resFrac.text}`,
      fullAnswerText,
    };
  }

  // 2C) Ratio & Proportional Allocation (按比例分配: e.g. 2 : 3 调制 250 毫升)
  if (fVariant === 'ratio_split') {
    const rA = clampInt(params.numerator ?? 2, 1, 12);
    const rB = clampInt(params.denominator ?? 3, 1, 12);
    const totalParts = rA + rB;
    const whole = Math.max(1, params.knownPartAmount ?? 250);
    const onePart = whole / totalParts;
    const amountA = onePart * rA;
    const amountB = onePart * rB;
    const nameA = params.partALabel ?? '甲部分';
    const nameB = params.partBLabel ?? '乙部分';

    const fracA = simplifyFraction(rA, totalParts);
    const fracB = simplifyFraction(rB, totalParts);

    const layers: BarFractionLayerSpec[] = [
      {
        id: 1,
        label: `${nameA} ${rA}份 (${formatNumber(amountA)}${unitLabel})`,
        fraction: fracA,
        startRatio: 0,
        endRatio: rA / totalParts,
        amountValue: amountA,
        color: '#f59e0b',
        isKnownAnchor: true,
      },
      {
        id: 2,
        label: `${nameB} ${rB}份 (${formatNumber(amountB)}${unitLabel})`,
        fraction: fracB,
        startRatio: rA / totalParts,
        endRatio: 1,
        amountValue: amountB,
        color: '#0ea5e9',
      },
    ];

    const equationLines = [
      `按 ${rA} : ${rB} 分配总量 ${formatNumber(whole)} ${unitLabel}，总份数 = ${rA} + ${rB} = ${totalParts}（份）`,
      `每 1 份对应量：${formatNumber(whole)} ÷ ${totalParts} = ${formatNumber(onePart)}（${unitLabel}）`,
      `${nameA}（占 ${rA}/${totalParts}）：${formatNumber(whole)} × ${rA}/${totalParts} = ${formatNumber(amountA)}（${unitLabel}）`,
      `${nameB}（占 ${rB}/${totalParts}）：${formatNumber(whole)} × ${rB}/${totalParts} = ${formatNumber(amountB)}（${unitLabel}）`,
    ];
    const fullAnswerText = `按 ${rA} : ${rB} 分配 ${formatNumber(whole)} ${unitLabel}：总份数为 ${rA} + ${rB} = ${totalParts} 份，每份 ${formatNumber(onePart)} ${unitLabel}，因此${nameA}占 ${rA}/${totalParts} 共 ${formatNumber(amountA)} ${unitLabel}，${nameB}占 ${rB}/${totalParts} 共 ${formatNumber(amountB)} ${unitLabel}。`;

    return {
      mode: 'fraction_vessel_pie',
      isValid: true,
      sumDiffVariant: 'sum_multiple',
      labelA: nameA,
      labelB: nameB,
      partsA: rA,
      partsB: rB,
      extraOffset: 0,
      secondOffset: 0,
      totalOrDiff: whole,
      effectiveParts: totalParts,
      adjustedTotal: whole,
      unitValue: onePart,
      valueA: amountA,
      valueB: amountB,
      unitLabel,
      fractionVariant: 'ratio_split',
      scaleSubdivisions: totalParts,
      primaryFraction: fracA,
      complementOrResultFraction: fracB,
      wholeAmount: whole,
      partAAmount: amountA,
      partBAmount: amountB,
      unitPerTickAmount: onePart,
      layers,
      equationLines,
      summaryText: `${nameA} = ${formatNumber(amountA)} ${unitLabel}，${nameB} = ${formatNumber(amountB)} ${unitLabel}`,
      fullAnswerText,
    };
  }

  // 2D) Flagship: Unit "1" Quantity-Rate Correspondence (一桶水用去 2/5 还剩 18 升，求原来多少升)
  const den = clampInt(params.denominator ?? 5, 2, 12);
  const num = clampInt(params.numerator ?? 2, 1, den - 1);
  const remNum = den - num;
  const usedFrac = simplifyFraction(num, den);
  const remFrac = simplifyFraction(remNum, den);

  const knownKind = params.knownPartKind ?? 'remaining';
  const knownVal = Math.max(1, params.knownPartAmount ?? 18);
  const partALabel = params.partALabel ?? '已用';
  const partBLabel = params.partBLabel ?? '剩余';
  const rawWholeLabel = params.wholeLabel ?? '一整桶水';
  const wholeLabel =
    rawWholeLabel
      .replace(/[（(]\s*单位[“"「『']?1[”"」』']?\s*[)）]/g, '')
      .trim() || '一整桶水';
  const usePct = Boolean(params.showAsPercent);

  const wholeAmount =
    knownKind === 'remaining'
      ? (knownVal * den) / remNum
      : knownKind === 'used'
        ? (knownVal * den) / num
        : knownVal;

  const unitPerTickAmount = wholeAmount / den;
  const usedAmount = unitPerTickAmount * num;
  const remAmount = unitPerTickAmount * remNum;

  const usedRateDisp = usePct ? usedFrac.percentText : `${num}/${den}`;
  const remRateDisp = usePct ? remFrac.percentText : `${remNum}/${den}`;

  const layers: BarFractionLayerSpec[] = [
    {
      id: 2,
      label: `${partBLabel} ${remRateDisp} = ${formatNumber(remAmount)}${unitLabel}`,
      fraction: remFrac,
      startRatio: 0,
      endRatio: remNum / den,
      amountValue: remAmount,
      color: '#3b82f6',
      isKnownAnchor: knownKind === 'remaining',
    },
    {
      id: 1,
      label: `${partALabel} ${usedRateDisp} (${formatNumber(usedAmount)}${unitLabel})`,
      fraction: usedFrac,
      startRatio: remNum / den,
      endRatio: 1,
      amountValue: usedAmount,
      color: '#f97316',
      isKnownAnchor: knownKind === 'used',
    },
  ];

  const equationLines =
    knownKind === 'remaining'
      ? [
          `找单位“1”：把${wholeLabel}平均分成 ${den} 等份，${partALabel}占 ${usedRateDisp}`,
          `求剩余分率：1 - ${usedRateDisp} = ${remRateDisp}（对应剩下的 ${remNum} 份）`,
          `量率对应求 1 份：${formatNumber(remAmount)} ${unitLabel} ↔ ${remRateDisp}，每 1/${den} 份 = ${formatNumber(remAmount)} ÷ ${remNum} = ${formatNumber(unitPerTickAmount)}（${unitLabel}）`,
          `求单位“1”总量：${formatNumber(remAmount)} ÷ (1 - ${usedRateDisp}) = ${formatNumber(remAmount)} ÷ ${remRateDisp} = ${formatNumber(wholeAmount)}（${unitLabel}）`,
        ]
      : knownKind === 'used'
        ? [
            `找单位“1”：把${wholeLabel}看作单位“1”，${partALabel} ${usedRateDisp} 正好对应 ${formatNumber(usedAmount)} ${unitLabel}`,
            `量率对应求总量：${formatNumber(usedAmount)} ÷ ${usedRateDisp} = ${formatNumber(wholeAmount)}（${unitLabel}）`,
            `求${partBLabel}数量：${formatNumber(wholeAmount)} - ${formatNumber(usedAmount)} = ${formatNumber(remAmount)}（${unitLabel}）`,
          ]
        : [
            `已知单位“1”总量 = ${formatNumber(wholeAmount)} ${unitLabel}，${partALabel}占 ${usedRateDisp}`,
            `求${partBLabel}分率：1 - ${usedRateDisp} = ${remRateDisp}`,
            `求${partBLabel}数量：${formatNumber(wholeAmount)} × ${remRateDisp} = ${formatNumber(remAmount)}（${unitLabel}）`,
          ];

  const fullAnswerText =
    knownKind === 'remaining'
      ? `把原来${wholeLabel}看作单位“1”（共 ${den} 等份）：${partALabel} ${usedRateDisp} 后，${partBLabel}占 1 - ${usedRateDisp} = ${remRateDisp}，正好对应 ${formatNumber(remAmount)} ${unitLabel}；每 1 份是 ${formatNumber(remAmount)} ÷ ${remNum} = ${formatNumber(unitPerTickAmount)} ${unitLabel}，所以原来共有 ${formatNumber(remAmount)} ÷ ${remRateDisp} = ${formatNumber(wholeAmount)} ${unitLabel}。`
      : knownKind === 'used'
        ? `把原来${wholeLabel}看作单位“1”：${partALabel}的 ${formatNumber(usedAmount)} ${unitLabel}对应分率 ${usedRateDisp}，所以原来共有 ${formatNumber(usedAmount)} ÷ ${usedRateDisp} = ${formatNumber(wholeAmount)} ${unitLabel}，${partBLabel} ${formatNumber(remAmount)} ${unitLabel}。`
        : `已知${wholeLabel}共 ${formatNumber(wholeAmount)} ${unitLabel}，${partALabel} ${usedRateDisp}（${formatNumber(usedAmount)} ${unitLabel}），${partBLabel}占 ${remRateDisp}，还剩 ${formatNumber(remAmount)} ${unitLabel}。`;

  return {
    mode: 'fraction_vessel_pie',
    isValid: true,
    sumDiffVariant: 'sum_multiple',
    labelA: partALabel,
    labelB: partBLabel,
    partsA: num,
    partsB: remNum,
    extraOffset: 0,
    secondOffset: 0,
    totalOrDiff: wholeAmount,
    effectiveParts: den,
    adjustedTotal: wholeAmount,
    unitValue: unitPerTickAmount,
    valueA: usedAmount,
    valueB: remAmount,
    unitLabel,
    fractionVariant: 'unit_one_discovery',
    scaleSubdivisions: den,
    primaryFraction: usedFrac,
    complementOrResultFraction: remFrac,
    wholeAmount,
    partAAmount: usedAmount,
    partBAmount: remAmount,
    unitPerTickAmount,
    layers,
    equationLines,
    summaryText: `量率对应：${partBLabel} ${remRateDisp} ↔ ${formatNumber(remAmount)}${unitLabel}，单位“1” = ${formatNumber(wholeAmount)}${unitLabel}`,
    fullAnswerText,
  };
}

/**
 * Continuous [0, 1] kinematic sampler for BAR_FRACTION_3D.
 */
export function sampleBarFraction(
  params: BarFractionParams,
  solution: BarFractionSolution,
  rawProgress: number
): BarFractionSample {
  const p = clamp(rawProgress, 0, 1);
  void params;

  if (solution.mode === 'sum_diff_multiple') {
    const hasOffset = solution.extraOffset !== 0;
    const offsetDetachRatio = hasOffset ? smoothWindow(p, 0.08, 0.44) : 0;
    const equalDivisionRevealRatio = smoothWindow(p, 0.52, 0.78);
    const offsetReattachRatio = hasOffset ? smoothWindow(p, 0.84, 0.98) : 0;

    let phaseLabel = `${solution.labelA} ${solution.partsA}份 ｜ ${solution.labelB} ${solution.partsB}份${solution.extraOffset > 0 ? `+${solution.extraOffset}` : solution.extraOffset < 0 ? `${solution.extraOffset}` : ''}`;
    if (p >= 0.86) {
      phaseLabel = `${solution.labelA}=${formatNumber(solution.valueA)}${solution.unitLabel}，${solution.labelB}=${formatNumber(solution.valueB)}${solution.unitLabel}`;
    } else if (p >= 0.54) {
      phaseLabel = `${formatNumber(solution.adjustedTotal)} ÷ ${solution.effectiveParts}份 → 1份 = ${formatNumber(solution.unitValue)}${solution.unitLabel}`;
    } else if (hasOffset && p >= 0.15) {
      phaseLabel =
        solution.extraOffset > 0
          ? `移走多余 +${solution.extraOffset} → 齐平 ${formatNumber(solution.adjustedTotal)}${solution.unitLabel}`
          : `补齐缺少 ${Math.abs(solution.extraOffset)} → 齐平 ${formatNumber(solution.adjustedTotal)}${solution.unitLabel}`;
    }

    return {
      progress: p,
      phaseLabel,
      offsetDetachRatio,
      offsetReattachRatio,
      equalDivisionRevealRatio,
      liquidFillProgress: 0,
      subdivisionGridOpacity: equalDivisionRevealRatio,
      pieExplodeRatio: 0,
      wholeRestoreRatio: offsetReattachRatio,
    };
  }

  // fraction_vessel_pie
  const liquidFillProgress = smoothWindow(p, 0.05, 0.46);
  const subdivisionGridOpacity = smoothWindow(p, 0.35, 0.76);
  const pieExplodeRatio =
    p < 0.78 ? smoothWindow(p, 0.12, 0.48) : 1 - smoothWindow(p, 0.8, 0.98);
  const wholeRestoreRatio = smoothWindow(p, 0.78, 0.98);

  let phaseLabel = `单位“1”（共 ${solution.scaleSubdivisions} 等份刻度）`;
  if (solution.fractionVariant === 'work_coop') {
    if (p >= 0.82) {
      phaseLabel = `合做 ${formatNumber(solution.coopDays ?? 1)} 天灌满整杯单位“1”！`;
    } else if (p >= 0.42) {
      phaseLabel = `合做 1 天完成 ${solution.complementOrResultFraction.text}`;
    } else if (p > 0.08) {
      phaseLabel = `注入甲(${solution.primaryFraction.text}) + 乙工效层`;
    }
  } else if (solution.fractionVariant === 'unit_one_discovery') {
    if (p >= 0.82) {
      phaseLabel = `还原整桶单位“1” = ${formatNumber(solution.wholeAmount)} ${solution.unitLabel}`;
    } else if (p >= 0.46) {
      phaseLabel = `剩余 ${solution.complementOrResultFraction.text} ↔ ${formatNumber(solution.partBAmount)} ${solution.unitLabel}（每份 ${formatNumber(solution.unitPerTickAmount)} ${solution.unitLabel}）`;
    } else if (p > 0.08) {
      phaseLabel = `用去 ${solution.primaryFraction.text}，余下 ${solution.complementOrResultFraction.text}`;
    }
  } else if (p >= 0.75) {
    phaseLabel = solution.summaryText;
  }

  return {
    progress: p,
    phaseLabel,
    offsetDetachRatio: 0,
    offsetReattachRatio: 0,
    equalDivisionRevealRatio: subdivisionGridOpacity,
    liquidFillProgress,
    subdivisionGridOpacity,
    pieExplodeRatio,
    wholeRestoreRatio,
  };
}

/**
 * Generates step-by-step SolutionStep[] script for BAR_FRACTION_3D.
 * Flashes the exact 3D unit brick or graduated cylinder water layer being narrated!
 */
export function buildBarFractionScript(
  params: BarFractionParams,
  givenSolution?: BarFractionSolution,
  itemId = 'bar_fraction'
): SolutionStep[] {
  const sol = givenSolution ?? solveBarFraction(params);

  if (sol.mode === 'sum_diff_multiple') {
    if (sol.sumDiffVariant === 'unit_rate' || sol.sumDiffVariant === 'surplus_deficit') {
      return finalizeDrafts(itemId, [
        {
          title: '摆出份数积木条件',
          text: sol.equationLines[0],
          formula: sol.equationLines[0],
          camera: 'iso_45',
          from: 0,
          to: 0.2,
          moveMs: 1100,
          spotlight: {
            tone: 'focus',
            cells: [{ row: 0, col: -1, tone: 'focus' }],
            equationLines: [0],
            revealEquationLines: 1,
          },
        },
        {
          title: '先求 1 份基准量',
          text: sol.equationLines[1],
          formula: `1 份 = ${formatNumber(sol.unitValue)}`,
          camera: 'iso_45',
          from: 0.2,
          to: 0.68,
          moveMs: 1250,
          keyMoment: true,
          spotlight: {
            tone: 'ok',
            event: true,
            cells: [{ row: 0, col: 0, tone: 'ok' }],
            equationLines: [1],
            revealEquationLines: 2,
          },
        },
        {
          title: '结论',
          final: true,
          text:
            sol.sumDiffVariant === 'surplus_deficit'
              ? `先算总差除以分配差得 ${formatNumber(sol.valueA)} 人，共分 ${formatNumber(sol.valueB)} ${sol.unitLabel}！`
              : `先求出 1 份是 ${formatNumber(sol.unitValue)} ${sol.unitLabel}，再乘份数得 ${formatNumber(sol.valueB)} ${sol.unitLabel}！`,
          formula: sol.summaryText,
          camera: 'iso_45',
          from: 0.68,
          to: 1,
          moveMs: 1250,
          keyMoment: true,
          spotlight: {
            tone: 'ok',
            cells: [
              { row: 0, col: -1, tone: 'ok' },
              { row: 1, col: -1, tone: 'ok' },
            ],
            equationLines: [2, 3],
            revealEquationLines: sol.equationLines.length,
          },
        },
      ]);
    }

    const hasOffset = sol.extraOffset !== 0;
    const isSum = sol.sumDiffVariant === 'sum_multiple';

    const drafts: StepDraft[] = [
      {
        title: '找准 1 份基准砖',
        text: `把较小的「${sol.labelA}」设为 1 份绿色积木砖；「${sol.labelB}」摆出 ${sol.partsB} 份蓝色积木砖${sol.extraOffset > 0 ? `，右边再多摆一块橙色 +${sol.extraOffset} ${sol.unitLabel}砖块` : sol.extraOffset < 0 ? `，右边还差一块 ${Math.abs(sol.extraOffset)} ${sol.unitLabel}虚线补齐砖` : ''}。${isSum ? `两行合起来共 ${formatNumber(sol.totalOrDiff)} ${sol.unitLabel}。` : `两行相差 ${formatNumber(sol.totalOrDiff)} ${sol.unitLabel}。`}`,
        formula: `${sol.labelA} = 1份 ｜ ${sol.labelB} = ${sol.partsB}份${sol.extraOffset > 0 ? ` + ${sol.extraOffset}` : sol.extraOffset < 0 ? ` - ${Math.abs(sol.extraOffset)}` : ''}`,
        camera: 'iso_45',
        from: 0,
        to: 0.08,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [
            { row: 0, col: 0, tone: 'ok' },
            { row: 1, col: -1, tone: 'focus' },
            ...(hasOffset ? [{ row: 2, col: 0, tone: 'bad' as const }] : []),
          ],
          gap: true,
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
    ];

    if (hasOffset) {
      drafts.push({
        title: sol.extraOffset > 0 ? `移走多余的 +${sol.extraOffset} 砖` : `补齐缺少的 ${Math.abs(sol.extraOffset)} 砖`,
        text:
          sol.extraOffset > 0
            ? `关键一步：先把右边多出来的橙色 +${sol.extraOffset} 砖块移走！${isSum ? '总和' : '差值'}从 ${formatNumber(sol.totalOrDiff)} 变成 ${formatNumber(sol.totalOrDiff)} - ${sol.extraOffset} = ${formatNumber(sol.adjustedTotal)} ${sol.unitLabel}，现在剩下的全部是整整齐齐的等份砖！`
            : `关键一步：把右边缺少的 ${Math.abs(sol.extraOffset)} ${sol.unitLabel}补齐！${isSum ? '总和' : '差值'}变成 ${formatNumber(sol.totalOrDiff)} + ${Math.abs(sol.extraOffset)} = ${formatNumber(sol.adjustedTotal)} ${sol.unitLabel}，正好凑成整整齐齐的等份砖！`,
        formula:
          sol.extraOffset > 0
            ? `${formatNumber(sol.totalOrDiff)} - ${sol.extraOffset} = ${formatNumber(sol.adjustedTotal)}（${sol.unitLabel}）`
            : `${formatNumber(sol.totalOrDiff)} + ${Math.abs(sol.extraOffset)} = ${formatNumber(sol.adjustedTotal)}（${sol.unitLabel}）`,
        camera: 'iso_45',
        from: 0.08,
        to: 0.45,
        moveMs: 1300,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          cells: [{ row: 2, col: 0, tone: 'focus' }],
          gap: true,
          equationLines: [1],
          revealEquationLines: 2,
        },
      });
    }

    drafts.push({
      title: `平分 ${sol.effectiveParts} 等份求出 1 份`,
      text: `看齐平后的积木：${isSum ? `${sol.labelA} 1 份加${sol.labelB} ${sol.partsB} 份一共是 1 + ${sol.partsB} = ${sol.effectiveParts} 等份` : `${sol.labelB}比${sol.labelA}多出 ${sol.partsB} - 1 = ${sol.effectiveParts} 等份`}，对应 ${formatNumber(sol.adjustedTotal)} ${sol.unitLabel}！所以 1 份 = ${formatNumber(sol.adjustedTotal)} ÷ ${sol.effectiveParts} = ${formatNumber(sol.unitValue)} ${sol.unitLabel}！`,
      formula: `${formatNumber(sol.adjustedTotal)} ÷ ${sol.effectiveParts} = ${formatNumber(sol.unitValue)}（${sol.unitLabel}/份）`,
      camera: 'top_ortho',
      from: hasOffset ? 0.45 : 0.08,
      to: 0.8,
      moveMs: 1200,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        cells: [
          { row: 0, col: -1, tone: 'ok' },
          { row: 1, col: -1, tone: 'ok' },
        ],
        equationLines: [2],
        revealEquationLines: 3,
      },
    });

    drafts.push({
      title: '结论',
      final: true,
      text: `1 份是 ${formatNumber(sol.unitValue)} ${sol.unitLabel}，算出${sol.labelA} ${formatNumber(sol.valueA)} ${sol.unitLabel}，${sol.labelB} ${formatNumber(sol.valueB)} ${sol.unitLabel}！`,
      formula: `${sol.labelA} = ${formatNumber(sol.valueA)}${sol.unitLabel} ｜ ${sol.labelB} = ${formatNumber(sol.valueB)}${sol.unitLabel}`,
      camera: 'iso_45',
      from: 0.8,
      to: 1,
      moveMs: 1250,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        cells: [
          { row: 0, col: -1, tone: 'ok' },
          { row: 1, col: -1, tone: 'ok' },
          ...(hasOffset ? [{ row: 2, col: 0, tone: 'ok' as const }] : []),
        ],
        equationLines: [3],
        revealEquationLines: 4,
      },
    });

    return finalizeDrafts(itemId, drafts);
  }

  // =========================================================================
  // Script for fraction_vessel_pie
  // =========================================================================
  if (sol.fractionVariant === 'work_coop') {
    return finalizeDrafts(itemId, [
      {
        title: '把工程总量看作单位“1”',
        text: `观察透明刻度量杯：把整项工程看作单位“1”（通分成 ${sol.scaleSubdivisions} 等份刻度）。甲每天独做完成 ${sol.primaryFraction.text}，乙每天独做完成 ${sol.layers[1]?.fraction.text ?? ''}。`,
        formula: `单位“1” ｜ 甲工效 = ${sol.primaryFraction.text}，乙工效 = ${sol.layers[1]?.fraction.text ?? ''}`,
        camera: 'iso_45',
        from: 0,
        to: 0.14,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          faceIds: [0],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '注入合做 1 天的工效和',
        text: `甲注入蓝色液层 ${sol.primaryFraction.text}，乙同时注入绿色液层 ${sol.layers[1]?.fraction.text ?? ''}，两人合做 1 天一共完成 ${sol.complementOrResultFraction.text}！`,
        formula: `合做日工效 = ${sol.complementOrResultFraction.text}`,
        camera: 'side_low',
        from: 0.14,
        to: 0.56,
        moveMs: 1300,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          faceIds: [1, 2],
          section: true,
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: '按天累加灌满整杯',
        final: true,
        text: `两人每天合做 ${sol.complementOrResultFraction.text}，用单位 1 除以工效和，合做共需 ${sol.coopDaysFraction?.text ?? formatNumber(sol.coopDays ?? 1)} 天！`,
        formula: `1 ÷ ${sol.complementOrResultFraction.text} = ${sol.coopDaysFraction?.text ?? formatNumber(sol.coopDays ?? 1)}（天）`,
        camera: 'iso_45',
        from: 0.56,
        to: 1,
        moveMs: 1400,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          faceIds: [0, 1, 2],
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  if (sol.fractionVariant === 'unit_one_discovery') {
    const knownKind = params.knownPartKind ?? 'remaining';
    const conciseUnitOneFinal =
      knownKind === 'remaining'
        ? `用${sol.labelB}的 ${formatNumber(sol.partBAmount)} ${sol.unitLabel}除以对应分率 ${sol.complementOrResultFraction.text}，立刻求出原来一共是 ${formatNumber(sol.wholeAmount)} ${sol.unitLabel}！`
        : knownKind === 'used'
          ? `用${sol.labelA}的 ${formatNumber(sol.partAAmount)} ${sol.unitLabel}除以分率 ${sol.primaryFraction.text}，求出原来共 ${formatNumber(sol.wholeAmount)} ${sol.unitLabel}！`
          : `用总量 ${formatNumber(sol.wholeAmount)} ${sol.unitLabel}乘剩余分率 ${sol.complementOrResultFraction.text}，立刻算出还剩 ${formatNumber(sol.partBAmount)} ${sol.unitLabel}！`;

    return finalizeDrafts(itemId, [
      {
        title: `建立 ${sol.scaleSubdivisions} 等份单位“1”量杯`,
        text: `把原来一整桶水看作单位“1”，在 3D 透明量杯和分数圆饼上平均刻出 ${sol.scaleSubdivisions} 等份。先找准谁对应已知的 ${formatNumber(sol.partBAmount)} ${sol.unitLabel}！`,
        formula: `单位“1” = ${sol.scaleSubdivisions}/${sol.scaleSubdivisions}`,
        camera: 'iso_45',
        from: 0,
        to: 0.08,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          faceIds: [0],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: `分出${sol.labelA}与${sol.labelB}液层`,
        text: `上层橙色标出${sol.labelA}的 ${sol.primaryFraction.text}，下层蓝色水位就是${sol.labelB}的 1 - ${sol.primaryFraction.text} = ${sol.complementOrResultFraction.text}！`,
        formula: `1 - ${sol.primaryFraction.text} = ${sol.complementOrResultFraction.text}`,
        camera: 'side_low',
        from: 0.08,
        to: 0.46,
        moveMs: 1250,
        spotlight: {
          tone: 'focus',
          faceIds: [1, 2],
          section: true,
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: '量率对应锁定每 1 份',
        text: `看闪烁的蓝色液层：${sol.labelB}占 ${sol.complementOrResultFraction.text}（即 ${sol.partsB} 份），刚好等于 ${formatNumber(sol.partBAmount)} ${sol.unitLabel}！所以每 1/${sol.scaleSubdivisions} 刻度就是 ${formatNumber(sol.partBAmount)} ÷ ${sol.partsB} = ${formatNumber(sol.unitPerTickAmount)} ${sol.unitLabel}！`,
        formula: `${formatNumber(sol.partBAmount)} ${sol.unitLabel} ↔ ${sol.complementOrResultFraction.text} → 每份 ${formatNumber(sol.unitPerTickAmount)} ${sol.unitLabel}`,
        camera: 'side_low',
        from: 0.46,
        to: 0.8,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          faceIds: [2],
          section: true,
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
      {
        title: '还原整杯单位“1”总量',
        final: true,
        text: conciseUnitOneFinal,
        formula: `${formatNumber(sol.partBAmount)} ÷ (1 - ${sol.primaryFraction.text}) = ${formatNumber(sol.wholeAmount)}（${sol.unitLabel}）`,
        camera: 'iso_45',
        from: 0.8,
        to: 1,
        moveMs: 1250,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          faceIds: [0, 1, 2],
          equationLines: [sol.equationLines.length - 1],
          revealEquationLines: sol.equationLines.length,
        },
      },
    ]);
  }

  // fraction_add_sub & ratio_split
  const conciseFracOrRatioFinal =
    sol.fractionVariant === 'ratio_split'
      ? `每 1 份是 ${formatNumber(sol.unitPerTickAmount)} ${sol.unitLabel}，算出${sol.labelA} ${formatNumber(sol.partAAmount)} ${sol.unitLabel}，${sol.labelB} ${formatNumber(sol.partBAmount)} ${sol.unitLabel}！`
      : `先通分成 ${sol.scaleSubdivisions} 等份同分母，再算分子得结果 ${sol.complementOrResultFraction.text}！`;

  return finalizeDrafts(itemId, [
    {
      title: '观察分率与刻度总份数',
      text: sol.equationLines[0],
      formula: sol.equationLines[0],
      camera: 'iso_45',
      from: 0,
      to: 0.16,
      moveMs: 1100,
      spotlight: {
        tone: 'focus',
        faceIds: [0, 1],
        equationLines: [0],
        revealEquationLines: 1,
      },
    },
    {
      title: '切分等份刻度并分层标注',
      text: sol.equationLines[1],
      formula: sol.equationLines[1],
      camera: 'side_low',
      from: 0.16,
      to: 0.62,
      moveMs: 1250,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        faceIds: [1, 2],
        section: true,
        equationLines: [1],
        revealEquationLines: 2,
      },
    },
    {
      title: '结论',
      final: true,
      text: conciseFracOrRatioFinal,
      formula: sol.summaryText,
      camera: 'iso_45',
      from: 0.62,
      to: 1,
      moveMs: 1250,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        faceIds: [0, 1, 2],
        equationLines: [sol.equationLines.length - 1],
        revealEquationLines: sol.equationLines.length,
      },
    },
  ]);
}

export function buildBarFractionScriptObject(
  params: BarFractionParams,
  givenSolution?: BarFractionSolution,
  itemId = 'bar_fraction'
): SolutionScript {
  const sol = givenSolution ?? solveBarFraction(params);
  const steps = buildBarFractionScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.sumDiffVariant}|${sol.fractionVariant}|${sol.partsA},${sol.partsB},${sol.extraOffset},${sol.totalOrDiff}|${sol.wholeAmount}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}
