import { describe, expect, it, vi } from 'vitest';
import {
  BOOK_ID_SHORT_LABELS,
  convertExtractedItemToPopbookProblem,
  fetchFullBookCatalog,
  FullBookExtractedItem,
  isCatalogItemVerifiedReady,
  resolveBookShortLabel,
} from './fullBookCatalogLoader';
import { EngineType } from '../core/schema';
import { buildSolutionScript } from '../core/solutionScript';
import { buildLiveNarration } from '../core/narrator';
import {
  solveCubeNet,
  solveGridFold,
  solveLinearMotion,
  solveSolidSlice,
} from '../core/solvers';
import { solveCubeRoll } from '../core/cubeRollSolver';
import { solveBarFraction, solveCountersBlocks } from '../core/numberAlgebraSolvers';
import { solveBalanceLogic, solveMotionExtended } from '../core/logicMotionExtSolvers';
import { solvePlaneMorpher, solveVoxelContainer } from '../core/geometrySolidExtSolvers';
import { solveDataCoords, solveUniversalMath } from '../core/dataUniversalSolvers';
import {
  solveClockTimeMoney,
  solvePiePigeonhole,
  solveProtractorShadow,
} from '../core/curriculumCompleteSolvers';

describe('fullBookCatalogLoader — 全册逐页原题按需加载与 16 引擎合成器', () => {
  it('1A～6B 12 册简称自动映射准确完整', () => {
    expect(resolveBookShortLabel('1A')).toBe('一上');
    expect(resolveBookShortLabel('1B')).toBe('一下');
    expect(resolveBookShortLabel('2A')).toBe('二上');
    expect(resolveBookShortLabel('2B')).toBe('二下');
    expect(resolveBookShortLabel('3A')).toBe('三上');
    expect(resolveBookShortLabel('3B')).toBe('三下');
    expect(resolveBookShortLabel('4A')).toBe('四上');
    expect(resolveBookShortLabel('4B')).toBe('四下');
    expect(resolveBookShortLabel('5A')).toBe('五上');
    expect(resolveBookShortLabel('5B')).toBe('五下');
    expect(resolveBookShortLabel('6A')).toBe('六上');
    expect(resolveBookShortLabel('6B')).toBe('六下');
    expect(Object.keys(BOOK_ID_SHORT_LABELS)).toHaveLength(12);
  });

  it('fetchFullBookCatalog: 404、Vite SPA HTML fallback 与损坏 JSON 均优雅返回 null', async () => {
    const mock404 = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      headers: new Headers({ 'content-type': 'text/plain' }),
      text: async () => 'Not Found',
    });
    expect(await fetchFullBookCatalog('2A', mock404 as unknown as typeof fetch)).toBeNull();

    const mockSpaHtml = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      text: async () => '<!DOCTYPE html><html><body><div id="root"></div></body></html>',
    });
    expect(await fetchFullBookCatalog('3B', mockSpaHtml as unknown as typeof fetch)).toBeNull();

    const mockHtmlWithoutHeader = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/octet-stream' }),
      text: async () => '   <!doctype html><html></html>',
    });
    expect(
      await fetchFullBookCatalog('4A', mockHtmlWithoutHeader as unknown as typeof fetch)
    ).toBeNull();

    const mockMalformedJson = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => '{broken_json',
    });
    expect(
      await fetchFullBookCatalog('5A', mockMalformedJson as unknown as typeof fetch)
    ).toBeNull();
  });

  it('fetchFullBookCatalog: 默认过滤 verified === false 项并按印刷页码升序排列，同时兼容别名字段', async () => {
    let requestedUrl = '';
    let requestedInit: RequestInit | undefined;

    const mockValidFetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      requestedUrl = url;
      requestedInit = init;
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({
            bookId: '1A',
            totalContentPages: 93,
            items: [
              {
                id: '1a_p79_q1',
                bookId: '1A',
                pdfPage: 83,
                printPage: 79,
                unitTitle: '第七单元 加与减（二）',
                questionNo: '练一练1',
                title: '凑十法算 9 + 6',
                stemText: '有 9 盒牛奶，又搬来 6 盒，一共有多少盒牛奶？',
                problem_family: 'COUNTERS_BLOCKS_3D',
                params: { mode: 'make_ten_add', operandA: 9, operandB: 6 },
                verified: true,
              },
              {
                id: '1a_p12_unverified',
                bookId: '1A',
                pdfPage: 16,
                printPage: 12,
                title: '未通过校验的草稿题',
                stemText: '测试过滤草稿',
                engineType: 'COUNTERS_BLOCKS_3D',
                params: {},
                verified: false,
              },
              {
                id: '1a_p12_q1',
                bookId: '1A',
                pdfPage: 16,
                print_page: 12,
                unit_title: '第一单元 生活中的数',
                question_no: '例1',
                title: '数一数快乐的家园',
                stem_text: '图中有 4 只小鹿，又跑来 3 只，合起来是几只？',
                engineType: 'COUNTERS_BLOCKS_3D',
                params: { mode: 'make_ten_add', operandA: 4, operandB: 3 },
              },
            ],
          }),
      };
    });

    const result = await fetchFullBookCatalog('1A', mockValidFetch as unknown as typeof fetch);
    expect(result).not.toBeNull();
    expect(requestedUrl).toContain('/book_catalogs/1A.json?t=');
    expect(requestedInit?.cache).toBe('no-cache');

    expect(result!.bookId).toBe('1A');
    expect(result!.grade).toBe('一年级');
    expect(result!.semester).toBe('上册');
    expect(result!.items).toHaveLength(2);
    // Sorted ascending by printPage: P12 comes before P79
    expect(result!.items[0].id).toBe('1a_p12_q1');
    expect(result!.items[0].printPage).toBe(12);
    expect(result!.items[0].unitTitle).toBe('第一单元 生活中的数');
    expect(result!.items[0].questionNo).toBe('例1');
    expect(result!.items[1].id).toBe('1a_p79_q1');
    expect(result!.items[1].printPage).toBe(79);
    expect(result!.items[1].engineType).toBe('COUNTERS_BLOCKS_3D');
  });

  it('convertExtractedItemToPopbookProblem: 生成标准 badge 与 textbookMeta，且 16 大 3D 引擎全部可走通分步运镜脚本与旁白', () => {
    const engineSamples: Array<{ engineType: EngineType; bookId: string; params: Record<string, unknown> }> = [
      {
        engineType: 'GRID_FOLD_2D3D',
        bookId: '3B',
        params: { rows: 2, cols: 4, foldOrientation: 'vertical', foldIndex: 2, shadedCells: [{ row: 0, col: 1 }, { row: 0, col: 2 }] },
      },
      {
        engineType: 'LINEAR_MOTION',
        bookId: '5B',
        params: { mode: 'meet', totalDistanceM: 840, speedAMPerMin: 70, speedBMPerMin: 50 },
      },
      {
        engineType: 'CUBE_NET_FOLD',
        bookId: '5B',
        params: { presetName: '1-4-1展开图' },
      },
      {
        engineType: 'SOLID_SLICE',
        bookId: '6B',
        params: { solid: 'cylinder', slicePreset: 'horizontal', tiltAngleDeg: 0 },
      },
      {
        engineType: 'CUBE_ROLL_STAMP',
        bookId: '4A',
        params: { stepCount: 4, targetFaceLabel: '蓝' },
      },
      {
        engineType: 'COUNTERS_BLOCKS_3D',
        bookId: '1A',
        params: { mode: 'make_ten_add', operandA: 9, operandB: 6 },
      },
      {
        engineType: 'BAR_FRACTION_3D',
        bookId: '6A',
        params: { mode: 'sum_diff_multiple', labelA: '果树', labelB: '松树', multiple: 3, totalSum: 48 },
      },
      {
        engineType: 'BALANCE_LOGIC_3D',
        bookId: '4B',
        params: { mode: 'equation_scale', a: 3, b: 5, c: 20 },
      },
      {
        engineType: 'MOTION_EXTENDED_3D',
        bookId: '5A',
        params: { mode: 'train_bridge', bridgeLengthM: 420, trainLengthM: 180, speedMPerSec: 20 },
      },
      {
        engineType: 'PLANE_MORPHER_3D',
        bookId: '6A',
        params: { mode: 'circle_sectors_rect', radiusCm: 4 },
      },
      {
        engineType: 'VOXEL_CONTAINER_3D',
        bookId: '5B',
        params: { mode: 'water_displacement', lengthCm: 10, widthCm: 10, initialWaterCm: 6, finalWaterCm: 8 },
      },
      {
        engineType: 'DATA_COORDS_3D',
        bookId: '4B',
        params: { mode: 'mean_leveling', bars: [6, 10, 8, 12] },
      },
      {
        engineType: 'UNIVERSAL_MATH_3D',
        bookId: '1A',
        params: { archetype: 'custom_declarative', finalAnswer: 15, expression: '9 + 6 = 15' },
      },
      {
        engineType: 'CLOCK_TIME_MONEY_3D',
        bookId: '1A',
        params: { mode: 'clock_elapsed', startHour: 8, startMinute: 0, endHour: 9, endMinute: 30 },
      },
      {
        engineType: 'PROTRACTOR_SHADOW_3D',
        bookId: '4A',
        params: { mode: 'protractor_measure', angleDeg: 60 },
      },
      {
        engineType: 'PIE_PIGEONHOLE_3D',
        bookId: '6B',
        params: { mode: 'pigeonhole_drawer', itemsCount: 7, drawersCount: 3 },
      },
    ];

    expect(engineSamples).toHaveLength(16);

    for (const sample of engineSamples) {
      const entry: FullBookExtractedItem = {
        id: `test_${sample.bookId}_${sample.engineType}`,
        bookId: sample.bookId,
        pdfPage: 16,
        printPage: 12,
        unitTitle: '第一单元 生活中的数',
        questionNo: '练一练1',
        title: `原题测试 · ${sample.engineType}`,
        stemText: `请通过 3D 动画演示 ${sample.engineType} 课本第 12 页原题的数量与空间关系。`,
        engineType: sample.engineType,
        params: sample.params,
        verified: true,
      };

      const item = convertExtractedItemToPopbookProblem(entry);
      const shortBook = resolveBookShortLabel(sample.bookId);

      expect(item.id).toBe(entry.id);
      expect(item.engineType).toBe(sample.engineType);
      expect(item.badge).toBe(`北师大${shortBook} · P12 · 练一练1`);
      expect(item.stemText).toBe(entry.stemText);
      expect(item.textbookMeta).toBeDefined();
      expect(item.textbookMeta!.publisher).toBe('北师大版');
      expect(item.textbookMeta!.printPage).toBe(12);
      expect(item.textbookMeta!.pageNumber).toBe(12);
      expect(item.textbookMeta!.unitTitle).toBe('第一单元 生活中的数');
      expect(item.textbookMeta!.sourceProblemLabel).toBe('练一练1');
      expect(item.acts.length).toBeGreaterThanOrEqual(3);

      // Verify full player context (solvers + buildLiveNarration + buildSolutionScript) works cleanly
      const ctx = {
        gridParams: item.gridFold ?? null,
        gridSolution: item.gridFold ? solveGridFold(item.gridFold) : null,
        motionParams: item.linearMotion ?? null,
        motionSolution: item.linearMotion ? solveLinearMotion(item.linearMotion) : null,
        cubeParams: item.cubeNet ?? null,
        cubeSolution: item.cubeNet ? solveCubeNet(item.cubeNet) : null,
        sliceParams: item.solidSlice ?? null,
        sliceSolution: item.solidSlice ? solveSolidSlice(item.solidSlice) : null,
        rollParams: item.cubeRoll ?? null,
        rollSolution: item.cubeRoll ? solveCubeRoll(item.cubeRoll) : null,
        countersParams: item.countersBlocks ?? null,
        countersSolution: item.countersBlocks ? solveCountersBlocks(item.countersBlocks) : null,
        barFractionParams: item.barFraction ?? null,
        barFractionSolution: item.barFraction ? solveBarFraction(item.barFraction) : null,
        balanceLogicParams: item.balanceLogic ?? null,
        balanceLogicSolution: item.balanceLogic ? solveBalanceLogic(item.balanceLogic) : null,
        motionExtendedParams: item.motionExtended ?? null,
        motionExtendedSolution: item.motionExtended
          ? solveMotionExtended(item.motionExtended)
          : null,
        planeMorpherParams: item.planeMorpher ?? null,
        planeMorpherSolution: item.planeMorpher ? solvePlaneMorpher(item.planeMorpher) : null,
        voxelContainerParams: item.voxelContainer ?? null,
        voxelContainerSolution: item.voxelContainer
          ? solveVoxelContainer(item.voxelContainer)
          : null,
        dataCoordsParams: item.dataCoords ?? null,
        dataCoordsSolution: item.dataCoords ? solveDataCoords(item.dataCoords) : null,
        universalMathParams: item.universalMath ?? null,
        universalMathSolution: item.universalMath ? solveUniversalMath(item.universalMath) : null,
        clockTimeMoneyParams: item.clockTimeMoney ?? null,
        clockTimeMoneySolution: item.clockTimeMoney
          ? solveClockTimeMoney(item.clockTimeMoney)
          : null,
        protractorShadowParams: item.protractorShadow ?? null,
        protractorShadowSolution: item.protractorShadow
          ? solveProtractorShadow(item.protractorShadow)
          : null,
        piePigeonholeParams: item.piePigeonhole ?? null,
        piePigeonholeSolution: item.piePigeonhole
          ? solvePiePigeonhole(item.piePigeonhole)
          : null,
      };

      const narration = buildLiveNarration(item, ctx);
      expect(narration.acts.length).toBeGreaterThanOrEqual(3);

      const script = buildSolutionScript(item, ctx);
      expect(script.steps.length).toBeGreaterThanOrEqual(2);
      expect(script.answerText.trim().length).toBeGreaterThan(0);
    }
  });

  it('诚实保留 has3DAnimation === false / renderMode === "text_only" 题目，且未知引擎绝不回退 2×4 方格', async () => {
    const mockHonestCatalogFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () =>
        JSON.stringify({
          bookId: '4A',
          items: [
            {
              id: '4a_p49_anim',
              bookId: '4A',
              pdfPage: 51,
              printPage: 49,
              unitTitle: '第四单元 运算律',
              questionNo: '例1',
              title: '队列表演算 12 × 14',
              stemText: '学校举行队列表演，一共有 14 行，每行有 12 人，一共有多少人？',
              engineType: 'UNIVERSAL_MATH_3D',
              has3DAnimation: true,
              params: { expression: '12 * 14', unitLabel: '人' },
              verified: true,
            },
            {
              id: '4a_p50_text_only_1',
              bookId: '4A',
              pdfPage: 52,
              printPage: 50,
              unitTitle: '第四单元 运算律',
              questionNo: '练一练3',
              title: '说一说生活中的乘法分配律实例',
              stemText: '请你结合生活实例解释 (4 + 6) × 3 为什么等于 4 × 3 + 6 × 3。',
              renderMode: 'text_only',
              has3DAnimation: false,
              verified: false,
              summaryText: '(4 + 6) × 3 = 30',
              equationLines: ['左边：10 × 3 = 30', '右边：12 + 18 = 30'],
              fullAnswerText: '买 3 套衣服，上衣 40 元裤子 60 元，成套算与分开算总价相同。',
              params: {},
            },
          ],
        }),
    });

    const catalog = await fetchFullBookCatalog(
      '4A',
      mockHonestCatalogFetch as unknown as typeof fetch
    );
    expect(catalog).not.toBeNull();
    expect(catalog!.items).toHaveLength(2);
    expect(catalog!.animatedProblemsCount).toBe(1);
    expect(catalog!.textOnlyProblemsCount).toBe(1);

    const animEntry = catalog!.items[0];
    const textOnlyEntry = catalog!.items[1];
    expect(animEntry.has3DAnimation).toBe(true);
    expect(textOnlyEntry.has3DAnimation).toBe(false);
    expect(textOnlyEntry.renderMode).toBe('text_only');
    expect(textOnlyEntry.equationLines).toEqual(['左边：10 × 3 = 30', '右边：12 + 18 = 30']);

    const animProblem = convertExtractedItemToPopbookProblem(animEntry);
    expect(animProblem.title).toBe('队列表演算 12 × 14');
    expect(animProblem.engineType).toBe('UNIVERSAL_MATH_3D');
    expect(animProblem.fullAnswerText).toContain('168');
    expect(JSON.stringify(animProblem)).not.toContain('沏茶');

    // Unknown engine fallback must use UNIVERSAL_MATH_3D custom_declarative, NEVER GRID_FOLD_2D3D (2×4 方格)
    const unknownEngineProblem = convertExtractedItemToPopbookProblem({
      id: 'unknown_eng_test',
      bookId: '3A',
      pdfPage: 20,
      printPage: 18,
      title: '里程表读数差推演',
      stemText: '星期一出发前里程表读数 160 千米，收车时读数 350 千米，当天行驶多少千米？',
      engineType: 'NON_EXISTENT_ENGINE' as EngineType,
      params: { expression: '350 - 160', unitLabel: '千米' },
      summaryText: '350 - 160 = 190 千米',
      equationLines: ['350 - 160 = 190（千米）'],
      fullAnswerText: '用收车读数减去出发前读数：350 - 160 = 190（千米）。',
    });
    expect(unknownEngineProblem.engineType).toBe('UNIVERSAL_MATH_3D');
    expect(unknownEngineProblem.title).toBe('里程表读数差推演');
    expect(unknownEngineProblem.fullAnswerText).toContain('190');
    expect(JSON.stringify(unknownEngineProblem)).not.toContain('方格');
    expect(JSON.stringify(unknownEngineProblem)).not.toContain('沏茶');
  });

  it('isCatalogItemVerifiedReady blocks unrefined placeholder boilerplate and missing multimodalSpec while allowing curated problems', () => {
    const curated: FullBookExtractedItem = {
      id: '2a_p12_good',
      bookId: '2A',
      pdfPage: 16,
      printPage: 12,
      title: '套圈凑 52 分',
      stemText: '淘气套中了两个小动物，一共得了 52 分，可能是哪两个？',
      engineType: 'UNIVERSAL_MATH_3D',
      params: {},
      verified: true,
      summaryText: '26 + 26 = 52，18 + 34 = 52',
      fullAnswerText: '可能是小鸭（18分）和小鹅（34分），一共 52 分。',
      multimodalSpec: {
        render_mode: 'planar_25d',
        subtype: 'dynamic_scene',
        answer: '小鸭(18分)和小鹅(34分)',
        thinking_guide: {
          step1_understand: '我们要找出两个加起来正好是 52 分的小动物。',
          step2_breakthrough: '先看个位相加凑整十。',
          step3_derivation: ['18 + 34 = 52（分）'],
          step4_takeaway: '个位凑十再算十位，又快又准！',
        },
      },
    };
    expect(isCatalogItemVerifiedReady(curated)).toBe(true);

    // Reject missing multimodalSpec
    expect(isCatalogItemVerifiedReady({ ...curated, multimodalSpec: undefined })).toBe(false);
    // Reject explicitly unverified item
    expect(isCatalogItemVerifiedReady({ ...curated, verified: false })).toBe(false);
    // Reject all 4 placeholder boilerplate templates
    const boilerplateSamples = [
      '请结合题干条件逐步列式作答。',
      '请按题目要求规范作图并核对边长。',
      '紧扣题干各小题依次填写结果。',
      '请按题目几何/数量要求完成推理。',
    ];
    for (const bad of boilerplateSamples) {
      expect(isCatalogItemVerifiedReady({ ...curated, fullAnswerText: bad })).toBe(false);
      expect(isCatalogItemVerifiedReady({ ...curated, summaryText: bad })).toBe(false);
      expect(
        isCatalogItemVerifiedReady({
          ...curated,
          multimodalSpec: { ...(curated.multimodalSpec ?? {}), answer: bad },
        })
      ).toBe(false);
      expect(
        isCatalogItemVerifiedReady({
          ...curated,
          multimodalSpec: {
            render_mode: 'whiteboard_tutor',
            thinking_guide: {
              step1_understand: bad,
              step2_breakthrough: '正常思路',
              step3_derivation: ['1 + 1 = 2'],
              step4_takeaway: '正常口诀',
            },
          },
        })
      ).toBe(false);
    }
  });
});
