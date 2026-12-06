import { describe, expect, it } from 'vitest';
import {
  assertCuePrecompiled,
  codepointLength,
  codepointToUtf16Index,
  CuePrecompileError,
  findUnnormalizedMathSymbols,
  integerToSpokenChinese,
  normalizeMarkedSpokenMath,
  normalizeMathToSpoken,
  precompileDualTrack,
  precompileMarkedSpokenText,
  sliceByCodepoint,
  toCompilerCues,
  utf16ToCodepointIndex,
} from './cuePrecompiler';

/**
 * 固定向量：与 `server/test_cue_precompiler.py` 逐字相同（前后端同源对拍）。
 * 修改任一向量必须同时修改两端。
 */
const SPEC_MARKED =
  '小明前面有<cue id="c_front">四个人</cue>，后面有<cue id="c_back">五个人</cue>，别忘了还要<cue id="c_self">加上小明自己</cue>，一共是十个人。';
const SPEC_CLEAN = '小明前面有四个人，后面有五个人，别忘了还要加上小明自己，一共是十个人。';
const EMOJI_MARKED = '我有🍎<cue id="a">三个🍎</cue>和<cue id="b"/>🧮好';
const EMOJI_CLEAN = '我有🍎三个🍎和🧮好';

const NORMALIZE_VECTORS: Array<[string, string]> = [
  ['8×2=16', '八乘二等于十六'],
  ['10÷2=5', '十除以二等于五'],
  ['26-16=10', '二十六减十六等于十'],
  ['3/4', '四分之三'],
  ['1/2个', '二分之一个'],
  ['25%', '百分之二十五'],
  ['5cm^2', '五平方厘米'],
  ['x^2', 'x的平方'],
  ['2^10', '二的十次方'],
  ['2条腿', '两条腿'],
  ['2+3', '二加三'],
  ['200个', '两百个'],
  ['3.5', '三点五'],
  ['2024年', '二零二四年'],
  ['$4 + 5 + 1 = 10$', '四加五加一等于十'],
  ['-3', '负三'],
  ['10-5-2', '十减五减二'],
  ['1002', '一千零二'],
  ['110', '一百一十'],
  ['10010', '一万零一十'],
  ['12345', '一万二千三百四十五'],
  ['20000个', '两万个'],
  ['３＋４＝７', '三加四等于七'],
  ['8个头，26条腿', '八个头，二十六条腿'],
  ['≈≠≤≥', '约等于不等于小于等于大于等于'],
];

describe('cuePrecompiler — 码点区间固定向量', () => {
  it('说明书附录 A.1 示例：剥离标签并给出码点半开区间', () => {
    const r = precompileMarkedSpokenText(SPEC_MARKED);
    expect(r.ok).toBe(true);
    expect(r.cleanText).toBe(SPEC_CLEAN);
    expect(r.cues.map((c) => [c.cueId, c.kind, c.startCodepoint, c.endCodepoint, c.text])).toEqual([
      ['c_front', 'range', 5, 8, '四个人'],
      ['c_back', 'range', 12, 15, '五个人'],
      ['c_self', 'range', 21, 27, '加上小明自己'],
    ]);
  });

  it('emoji / 代理对：区间按码点而非 UTF-16 code unit 计算', () => {
    const r = precompileMarkedSpokenText(EMOJI_MARKED);
    expect(r.ok).toBe(true);
    expect(r.cleanText).toBe(EMOJI_CLEAN);
    expect(r.codepointLength).toBe(9);
    expect(r.cleanText.length).toBe(12); // UTF-16 单元数 ≠ 码点数
    expect(r.cues.map((c) => [c.cueId, c.kind, c.startCodepoint, c.endCodepoint, c.text])).toEqual([
      ['a', 'range', 3, 6, '三个🍎'],
      ['b', 'point', 7, 7, ''],
    ]);
    // 与 UTF-16 的换算（供 compile() 使用）
    const cc = toCompilerCues('clip1', r.cleanText, r.cues);
    expect(cc).toEqual([{ id: 'a', clipId: 'clip1', startChar: 4, endChar: 8, text: '三个🍎' }]);
    expect(codepointToUtf16Index(r.cleanText, 7)).toBe(9);
    expect(utf16ToCodepointIndex(r.cleanText, 9)).toBe(7);
    expect(() => utf16ToCodepointIndex(r.cleanText, 3)).toThrow(/surrogate/);
    expect(sliceByCodepoint(r.cleanText, 7, 9)).toBe('🧮好');
    expect(codepointLength('🍎🧮')).toBe(2);
  });

  it('自闭合瞬时锚点位于文本首尾', () => {
    const r = precompileMarkedSpokenText('<cue id="head"/>你好<cue id="tail" />');
    expect(r.ok).toBe(true);
    expect(r.cues.map((c) => [c.cueId, c.startCodepoint, c.endCodepoint])).toEqual([
      ['head', 0, 0],
      ['tail', 2, 2],
    ]);
  });
});

describe('cuePrecompiler — 门禁错误码', () => {
  const codesOf = (marked: string) => precompileMarkedSpokenText(marked).issues.map((i) => i.code);

  it('CUE_TAG_INVALID：未闭合 / 嵌套 / 多余闭合 / 空区间 / 非法属性 / 非法 id / 游离尖括号', () => {
    expect(codesOf('<cue id="a">没闭合')).toEqual(['CUE_TAG_INVALID']);
    expect(codesOf('<cue id="a">甲<cue id="b">乙</cue></cue>')).toContain('CUE_TAG_INVALID');
    expect(codesOf('<cue id="a">甲<cue id="b"/>乙</cue>')).toContain('CUE_TAG_INVALID');
    expect(codesOf('甲</cue>')).toEqual(['CUE_TAG_INVALID']);
    expect(codesOf('<cue id="a"></cue>')).toEqual(['CUE_TAG_INVALID']);
    expect(codesOf('<cue id="a" foo="1"/>甲')).toEqual(['CUE_TAG_INVALID']);
    expect(codesOf('<cue>甲</cue>')).toContain('CUE_TAG_INVALID');
    expect(codesOf('<cue id="1a"/>甲')).toEqual(['CUE_TAG_INVALID']);
    expect(codesOf('<cue id=a/>甲')).toEqual(['CUE_TAG_INVALID']);
    expect(codesOf('<b>甲</b>')).toContain('CUE_TAG_INVALID');
    expect(codesOf('甲>乙')).toEqual(['CUE_TAG_INVALID']);
    expect(codesOf('<CUE id="a"/>')).toContain('CUE_TAG_INVALID');
    expect(codesOf('</cue/>')).toContain('CUE_TAG_INVALID');
    const r = precompileMarkedSpokenText('<cue id="a">没闭合');
    expect(r.ok).toBe(false);
    expect(r.issues[0]!.index).toBe(0);
  });

  it('DUPLICATE_CUE_ID：重复 cueId（含自闭合与区间混用）', () => {
    expect(codesOf('<cue id="a"/>甲<cue id="a"/>')).toEqual(['DUPLICATE_CUE_ID']);
    expect(codesOf('<cue id="a">甲</cue><cue id="a">乙</cue>')).toEqual(['DUPLICATE_CUE_ID']);
    const r = precompileMarkedSpokenText('<cue id="a"/>甲<cue id="a"/>');
    expect(r.issues[0]!.cueId).toBe('a');
    expect(r.cues.map((c) => c.cueId)).toEqual(['a']);
  });

  it('UNNORMALIZED_MATH_SYMBOL：裸数学符号 / 分数 / 阿拉伯数字（u02 类根因）', () => {
    for (const bad of ['8 + 2', '3 * 4', '6 / 3', '一共=十', '8×2', '10÷2', '$x$', 'x^2', '≤', '≥', '≈', '≠', '25%', '3/4', '共16条腿', '８个']) {
      expect(codesOf(`旁白${bad}结束`), bad).toContain('UNNORMALIZED_MATH_SYMBOL');
    }
    expect(codesOf('把多出的<cue id="a">六颗</cue>拿走')).toEqual([]);
    // 门禁作用于 cleanText：标签里的 id 数字不算
    expect(codesOf('<cue id="c_2"/>两条腿')).toEqual([]);
    // 连续数字合并为一条，index 为 cleanText 码点下标
    const r = precompileMarkedSpokenText('🍎共16条');
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ code: 'UNNORMALIZED_MATH_SYMBOL', index: 2, snippet: '16' });
    // 普通标点与连字符不误杀
    expect(findUnnormalizedMathSymbols('你好，世界！——再见-')).toEqual([]);
    expect(findUnnormalizedMathSymbols('二-三')).toHaveLength(1);
  });

  it('assertCuePrecompiled 抛出带 code 的结构化错误', () => {
    expect(() => assertCuePrecompiled('<cue id="a">x')).toThrow(CuePrecompileError);
    try {
      assertCuePrecompiled('共16条');
    } catch (e) {
      expect((e as CuePrecompileError).code).toBe('UNNORMALIZED_MATH_SYMBOL');
    }
    expect(assertCuePrecompiled(SPEC_MARKED).cues).toHaveLength(3);
  });

  it('displaySubtitles：公式定界符与标签校验', () => {
    expect(precompileDualTrack({ markedSpokenText: SPEC_MARKED, displaySubtitles: '前面 $4$ 人，$4+5+1=10$' }).ok).toBe(true);
    const bad = precompileDualTrack({ markedSpokenText: SPEC_MARKED, displaySubtitles: '前面 $4 人' });
    expect(bad.issues.map((i) => i.code)).toEqual(['DISPLAY_SUBTITLES_INVALID']);
    expect(precompileDualTrack({ markedSpokenText: SPEC_MARKED, displaySubtitles: '  ' }).ok).toBe(false);
    expect(precompileDualTrack({ markedSpokenText: SPEC_MARKED, displaySubtitles: '含<cue id="x"/>' }).ok).toBe(false);
  });
});

describe('cuePrecompiler — 确定性口语化辅助', () => {
  it.each(NORMALIZE_VECTORS)('normalizeMathToSpoken(%j) = %j', (input, expected) => {
    expect(normalizeMathToSpoken(input)).toBe(expected);
  });

  it('口语化结果必须通过门禁，且 integerToSpokenChinese 边界正确', () => {
    for (const [input] of NORMALIZE_VECTORS) {
      expect(findUnnormalizedMathSymbols(normalizeMathToSpoken(input)), input).toEqual([]);
    }
    expect(integerToSpokenChinese(0)).toBe('零');
    expect(integerToSpokenChinese(2, true)).toBe('两');
    expect(integerToSpokenChinese(2)).toBe('二');
    expect(integerToSpokenChinese(22, true)).toBe('二十二');
    expect(() => integerToSpokenChinese(1e8)).toThrow(RangeError);
  });

  it('normalizeMarkedSpokenMath 保留 <cue> 标签，口语化后可通过预编译门禁', () => {
    const raw = '每只抬起<cue id="c_two">2条腿</cue>，共<cue id="c_sum">8×2=16</cue>条腿';
    const norm = normalizeMarkedSpokenMath(raw);
    expect(norm).toBe('每只抬起<cue id="c_two">两条腿</cue>，共<cue id="c_sum">八乘二等于十六</cue>条腿');
    const r = precompileMarkedSpokenText(norm);
    expect(r.ok).toBe(true);
    expect(r.cues.map((c) => c.text)).toEqual(['两条腿', '八乘二等于十六']);
  });

  it('同句重复词与 u02 倒写错位回归：内联 <cue> 按码点精确定位每次出现，物理消除倒写短语', () => {
    // u02 历史根因：旁白“把多出的六颗拿走”，模型另写短语“拿走六颗”导致语序倒写被拒；内联标签直接包裹原词
    const u02Fixed = precompileMarkedSpokenText('把多出的<cue id="c_extra">六颗</cue>拿走，两边就一样多啦。');
    expect(u02Fixed.ok).toBe(true);
    expect(u02Fixed.cues).toEqual([
      { cueId: 'c_extra', kind: 'range', startCodepoint: 4, endCodepoint: 6, text: '六颗' },
    ]);
    // 若残留 u02 原始阿拉伯数字“6颗”，门禁必拦 UNNORMALIZED_MATH_SYMBOL
    const u02Raw = precompileMarkedSpokenText('把多出的<cue id="c_extra">6颗</cue>拿走');
    expect(u02Raw.ok).toBe(false);
    expect(u02Raw.issues.map((i) => i.code)).toEqual(['UNNORMALIZED_MATH_SYMBOL']);

    // 同句重复词：无需 occurrence 猜测，各自绑定独立码点区间
    const repeated = precompileMarkedSpokenText(
      '左边有<cue id="c_left">两个苹果</cue>，右边也有<cue id="c_right">两个苹果</cue>，合起来是四个苹果。'
    );
    expect(repeated.ok).toBe(true);
    expect(repeated.cues.map((c) => [c.cueId, c.startCodepoint, c.endCodepoint, c.text])).toEqual([
      ['c_left', 3, 7, '两个苹果'],
      ['c_right', 12, 16, '两个苹果'],
    ]);
  });
});
