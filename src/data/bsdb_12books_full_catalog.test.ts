import { describe, expect, it } from 'vitest';
import {
  BSDB_12_BOOK_SPECS,
  BSDB_12BOOKS_FULL_CATALOG,
  BSDB_12BOOKS_NEW_ITEMS,
  BsdbBookId,
  FullElementaryEngineType,
  groupCatalogByBook,
  resolveBookIdFromMeta,
} from './bsdb_12books_full_catalog';
import {
  POPBOOK_BASE_22_ITEMS,
  POPBOOK_FEATURED_ITEMS,
  POPBOOK_LIBRARY,
} from './bsdb_library';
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

const ALL_12_BOOK_IDS: readonly BsdbBookId[] = [
  '1A',
  '1B',
  '2A',
  '2B',
  '3A',
  '3B',
  '4A',
  '4B',
  '5A',
  '5B',
  '6A',
  '6B',
];

const VALID_ENGINE_TYPES = new Set<FullElementaryEngineType>([
  'GRID_FOLD_2D3D',
  'LINEAR_MOTION',
  'CUBE_NET_FOLD',
  'SOLID_SLICE',
  'CUBE_ROLL_STAMP',
  'COUNTERS_BLOCKS_3D',
  'BAR_FRACTION_3D',
  'BALANCE_LOGIC_3D',
  'MOTION_EXTENDED_3D',
  'PLANE_MORPHER_3D',
  'VOXEL_CONTAINER_3D',
  'DATA_COORDS_3D',
  'UNIVERSAL_MATH_3D',
  'CLOCK_TIME_MONEY_3D',
  'PROTRACTOR_SHADOW_3D',
  'PIE_PIGEONHOLE_3D',
]);

describe('北师大版 1～6 年级 12 册全单元标准课库 (bsdb_12books_full_catalog)', () => {
  it('基础 22 课 + 新增 73 课 = 全库 95 门标准课（含 93 门教材课），ID 100% 唯一无冲突', () => {
    expect(POPBOOK_BASE_22_ITEMS.length).toBe(22);
    expect(BSDB_12BOOKS_NEW_ITEMS.length).toBe(73);
    expect(BSDB_12BOOKS_FULL_CATALOG.length).toBe(
      POPBOOK_BASE_22_ITEMS.length + BSDB_12BOOKS_NEW_ITEMS.length
    );
    expect(POPBOOK_LIBRARY.length).toBe(95);
    expect(POPBOOK_FEATURED_ITEMS.length).toBe(12);

    const textbookItems = POPBOOK_LIBRARY.filter((it) => Boolean(it.textbookMeta));
    expect(textbookItems.length).toBe(93);

    const seenIds = new Set<string>();
    for (const item of POPBOOK_LIBRARY) {
      expect(item.id.trim().length).toBeGreaterThan(0);
      expect(seenIds.has(item.id), `发现重复课程 ID: ${item.id}`).toBe(false);
      seenIds.add(item.id);
    }
  });

  it('一上、一下、二上、二下、三上、三下、四上、四下、五上、五下、六上、六下 全部 12 册每册课程数均 >= 5', () => {
    expect(BSDB_12_BOOK_SPECS).toHaveLength(12);

    const newByBook = groupCatalogByBook(BSDB_12BOOKS_NEW_ITEMS);
    const fullByBook = groupCatalogByBook(BSDB_12BOOKS_FULL_CATALOG);

    for (const bookId of ALL_12_BOOK_IDS) {
      expect(
        newByBook[bookId].length,
        `新增库中册次 ${bookId} 课程数不足 5 门`
      ).toBeGreaterThanOrEqual(5);
      expect(
        fullByBook[bookId].length,
        `合并全库中册次 ${bookId} 课程数不足 5 门`
      ).toBeGreaterThanOrEqual(5);
    }
  });

  it('所有新增课程的 textbookMeta、3幕 acts、常见误解、提示、答案与变式练习全部完整非空且符合版次页码范围', () => {
    const specMap = new Map(BSDB_12_BOOK_SPECS.map((s) => [s.bookId, s]));

    for (const item of BSDB_12BOOKS_NEW_ITEMS) {
      expect(item.title.trim().length).toBeGreaterThan(4);
      expect(item.badge.trim().length).toBeGreaterThan(3);
      expect(item.stemText.trim().length).toBeGreaterThan(15);
      expect(VALID_ENGINE_TYPES.has(item.engineType)).toBe(true);

      // 1. TextbookMeta integrity & PDF printPage bounds check
      const meta = item.textbookMeta;
      expect(meta).toBeDefined();
      expect(meta.publisher).toBe('北师大版');
      expect(meta.editionLabel.trim().length).toBeGreaterThan(3);
      expect(meta.unitTitle.trim().length).toBeGreaterThan(2);
      expect(meta.lessonTitle.trim().length).toBeGreaterThan(2);
      expect(Number.isInteger(meta.printPage)).toBe(true);
      expect(meta.printPage).toBeGreaterThanOrEqual(1);

      const bookId = resolveBookIdFromMeta(meta);
      expect(bookId, `${item.id} 无法映射有效册次`).not.toBeNull();
      const spec = specMap.get(bookId!);
      expect(spec).toBeDefined();
      const maxPrintPage = spec!.pdfPages - spec!.pdfPageOffsetFromPrint;
      expect(
        meta.printPage,
        `${item.id} 印刷页码 P${meta.printPage} 超出 ${bookId} 最大页码 ${maxPrintPage}`
      ).toBeLessThanOrEqual(maxPrintPage);

      // 2. Pedagogical fields non-empty
      expect(item.commonMisconception.trim().length).toBeGreaterThan(10);
      expect(item.clueText.trim().length).toBeGreaterThan(8);
      expect(item.fullAnswerText.trim().length).toBeGreaterThan(10);

      // 3. Acts (3 acts, monotonically non-decreasing progress, valid quickQuestion)
      expect(item.acts.length).toBeGreaterThanOrEqual(3);
      const actIds = new Set<string>();
      for (const act of item.acts) {
        expect(act.id.trim().length).toBeGreaterThan(0);
        expect(actIds.has(act.id)).toBe(false);
        actIds.add(act.id);
        expect(act.title.trim().length).toBeGreaterThan(3);
        expect(act.subtitle.trim().length).toBeGreaterThan(6);
        expect(['top_ortho', 'iso_45', 'side_low']).toContain(act.cameraPreset);
        expect(act.defaultProgress).toBeGreaterThanOrEqual(0);
        expect(act.defaultProgress).toBeLessThanOrEqual(1);
        if (act.quickQuestion) {
          expect(act.quickQuestion.prompt.trim().length).toBeGreaterThan(5);
          expect(act.quickQuestion.options.length).toBeGreaterThanOrEqual(2);
          expect(act.quickQuestion.correctIndex).toBeGreaterThanOrEqual(0);
          expect(act.quickQuestion.correctIndex).toBeLessThan(
            act.quickQuestion.options.length
          );
          expect(act.quickQuestion.feedbackCorrect.trim().length).toBeGreaterThan(4);
          expect(act.quickQuestion.feedbackRetry.trim().length).toBeGreaterThan(4);
        }
      }

      // 4. FollowUpQuiz integrity
      const quiz = item.followUpQuiz;
      expect(quiz.prompt.trim().length).toBeGreaterThan(6);
      expect(quiz.options.length).toBeGreaterThanOrEqual(2);
      expect(quiz.correctIndex).toBeGreaterThanOrEqual(0);
      expect(quiz.correctIndex).toBeLessThan(quiz.options.length);
      expect(quiz.retryHint.trim().length).toBeGreaterThan(4);
      expect(quiz.explanation.trim().length).toBeGreaterThan(6);
    }
  });

  it('全部 95 门课程横跨完整 16 套引擎，参数载荷 100% 原生匹配对应确定性 Solver（零默认值回退）', () => {
    const engineSet = new Set<string>();
    const newEngineCounts: Record<string, number> = {
      CLOCK_TIME_MONEY_3D: 0,
      PROTRACTOR_SHADOW_3D: 0,
      PIE_PIGEONHOLE_3D: 0,
    };

    for (const item of POPBOOK_LIBRARY) {
      engineSet.add(item.engineType);
      switch (item.engineType) {
        case 'GRID_FOLD_2D3D': {
          expect(item.gridFold, `${item.id} 缺少 gridFold`).toBeDefined();
          const sol = solveGridFold(item.gridFold!);
          expect(sol.hasShadedCells).toBe(true);
          expect(sol.summaryText.length).toBeGreaterThan(0);
          break;
        }
        case 'LINEAR_MOTION': {
          expect(item.linearMotion, `${item.id} 缺少 linearMotion`).toBeDefined();
          const sol = solveLinearMotion(item.linearMotion!);
          expect(sol.canMeetOrCatch).toBe(true);
          expect(sol.eventTimeMin).toBeGreaterThan(0);
          break;
        }
        case 'CUBE_NET_FOLD': {
          expect(item.cubeNet, `${item.id} 缺少 cubeNet`).toBeDefined();
          const sol = solveCubeNet(item.cubeNet!);
          expect(sol.isValidCube, `${item.id} 正方体展开图不合法`).toBe(true);
          break;
        }
        case 'SOLID_SLICE': {
          expect(item.solidSlice, `${item.id} 缺少 solidSlice`).toBeDefined();
          const sol = solveSolidSlice(item.solidSlice!);
          expect(sol.outline2D.length).toBeGreaterThan(2);
          break;
        }
        case 'CUBE_ROLL_STAMP': {
          expect(item.cubeRoll, `${item.id} 缺少 cubeRoll`).toBeDefined();
          const sol = solveCubeRoll(item.cubeRoll!);
          expect(sol.outOfBoundsStepIndex, `${item.id} 翻滚越界`).toBeNull();
          expect(sol.totalSteps).toBeGreaterThan(0);
          break;
        }
        case 'COUNTERS_BLOCKS_3D': {
          expect(item.countersBlocks, `${item.id} 缺少 countersBlocks`).toBeDefined();
          const sol = solveCountersBlocks(item.countersBlocks!);
          expect(sol.equationLines.length).toBeGreaterThan(0);
          expect(sol.fullAnswerText.length).toBeGreaterThan(0);
          break;
        }
        case 'BAR_FRACTION_3D': {
          expect(item.barFraction, `${item.id} 缺少 barFraction`).toBeDefined();
          const sol = solveBarFraction(item.barFraction!);
          expect(sol.isValid, `${item.id} barFraction 无效`).toBe(true);
          break;
        }
        case 'BALANCE_LOGIC_3D': {
          expect(item.balanceLogic, `${item.id} 缺少 balanceLogic`).toBeDefined();
          const sol = solveBalanceLogic(item.balanceLogic!);
          expect(sol.isValid, `${item.id} balanceLogic 无效`).toBe(true);
          break;
        }
        case 'MOTION_EXTENDED_3D': {
          expect(item.motionExtended, `${item.id} 缺少 motionExtended`).toBeDefined();
          const sol = solveMotionExtended(item.motionExtended!);
          expect(sol.isValid, `${item.id} motionExtended 无效`).toBe(true);
          break;
        }
        case 'PLANE_MORPHER_3D': {
          expect(item.planeMorpher, `${item.id} 缺少 planeMorpher`).toBeDefined();
          const sol = solvePlaneMorpher(item.planeMorpher!);
          expect(sol.isValid, `${item.id} planeMorpher 无效`).toBe(true);
          break;
        }
        case 'VOXEL_CONTAINER_3D': {
          expect(item.voxelContainer, `${item.id} 缺少 voxelContainer`).toBeDefined();
          const sol = solveVoxelContainer(item.voxelContainer!);
          expect(sol.isValid, `${item.id} voxelContainer 无效`).toBe(true);
          break;
        }
        case 'DATA_COORDS_3D': {
          expect(item.dataCoords, `${item.id} 缺少 dataCoords`).toBeDefined();
          const sol = solveDataCoords(item.dataCoords!);
          expect(sol.isValid, `${item.id} dataCoords 无效`).toBe(true);
          break;
        }
        case 'UNIVERSAL_MATH_3D': {
          expect(item.universalMath, `${item.id} 缺少 universalMath`).toBeDefined();
          const sol = solveUniversalMath(item.universalMath!);
          expect(sol.isValid, `${item.id} universalMath 无效`).toBe(true);
          expect(sol.stepSnapshots.length).toBeGreaterThanOrEqual(2);
          break;
        }
        case 'CLOCK_TIME_MONEY_3D': {
          newEngineCounts.CLOCK_TIME_MONEY_3D++;
          expect(item.clockTimeMoney, `${item.id} 缺少 clockTimeMoney`).toBeDefined();
          const sol = solveClockTimeMoney(item.clockTimeMoney!);
          expect(sol.isValid, `${item.id} clockTimeMoney 求解无效`).toBe(true);
          expect(sol.equationLines.length).toBeGreaterThan(0);
          expect(sol.fullAnswerText.length).toBeGreaterThan(0);
          break;
        }
        case 'PROTRACTOR_SHADOW_3D': {
          newEngineCounts.PROTRACTOR_SHADOW_3D++;
          expect(item.protractorShadow, `${item.id} 缺少 protractorShadow`).toBeDefined();
          const sol = solveProtractorShadow(item.protractorShadow!);
          expect(sol.isValid, `${item.id} protractorShadow 求解无效`).toBe(true);
          expect(sol.equationLines.length).toBeGreaterThan(0);
          expect(sol.fullAnswerText.length).toBeGreaterThan(0);
          break;
        }
        case 'PIE_PIGEONHOLE_3D': {
          newEngineCounts.PIE_PIGEONHOLE_3D++;
          expect(item.piePigeonhole, `${item.id} 缺少 piePigeonhole`).toBeDefined();
          const sol = solvePiePigeonhole(item.piePigeonhole!);
          expect(sol.isValid, `${item.id} piePigeonhole 求解无效`).toBe(true);
          expect(sol.equationLines.length).toBeGreaterThan(0);
          expect(sol.fullAnswerText.length).toBeGreaterThan(0);
          break;
        }
      }
    }

    expect(engineSet.size).toBe(16);
    expect(newEngineCounts.CLOCK_TIME_MONEY_3D).toBeGreaterThanOrEqual(5);
    expect(newEngineCounts.PROTRACTOR_SHADOW_3D).toBeGreaterThanOrEqual(5);
    expect(newEngineCounts.PIE_PIGEONHOLE_3D).toBeGreaterThanOrEqual(2);
  });
});
