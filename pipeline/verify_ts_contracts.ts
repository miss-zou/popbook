import fs from 'node:fs';
import path from 'node:path';
import { convertExtractedItemToPopbookProblem } from '../src/data/fullBookCatalogLoader';
import { solveUniversalMath, solveDataCoords } from '../src/core/dataUniversalSolvers';
import { solveCountersBlocks, solveBarFraction } from '../src/core/numberAlgebraSolvers';
import { solveBalanceLogic } from '../src/core/logicMotionExtSolvers';
import { solvePlaneMorpher, solveVoxelContainer } from '../src/core/geometrySolidExtSolvers';
import { solveProtractorShadow, solvePiePigeonhole } from '../src/core/curriculumCompleteSolvers';
import { solveSolidSlice, solveCubeNet, solveGridFold } from '../src/core/solvers';
import { solveCubeRoll } from '../src/core/cubeRollSolver';

const catalogDir = path.resolve(import.meta.dirname, '../public/book_catalogs');
const books = ['1A', '1B', '2A', '2B', '3A', '3B', '4A', '4B', '5A', '5B', '6A', '6B'];

let totalItems = 0;
let animItems = 0;
let textItems = 0;
const violations: string[] = [];

for (const b of books) {
  const raw = JSON.parse(fs.readFileSync(path.join(catalogDir, `${b}.json`), 'utf-8'));
  if (raw.totalProblemsCount !== raw.items.length) {
    violations.push(`${b}: totalProblemsCount mismatch`);
  }
  if (raw.animatedProblemsCount + raw.textOnlyProblemsCount !== raw.totalProblemsCount) {
    violations.push(`${b}: anim + text != total`);
  }

  for (const item of raw.items) {
    totalItems++;
    const prob = convertExtractedItemToPopbookProblem(item);
    if (item.has3DAnimation) {
      animItems++;
      const stem: string = item.stemText || '';

      // 4-decimal repeating rounding leak check on both catalog item and synthesized PopbookProblemItem
      const checkTxt = `${item.summaryText} ${item.fullAnswerText} ${prob.clueText} ${prob.fullAnswerText}`;
      if (/\d+\.\d{4}\b/.test(checkTxt) && !stem.includes('四位小数')) {
        violations.push(`[4DEC_LEAK] ${item.id}: ${prob.clueText}`);
      }

      if (prob.engineType === 'UNIVERSAL_MATH_3D') {
        const p = prob.universalMath!;
        const sol = solveUniversalMath(p);
        if (sol.archetype === 'tea_scheduling' && !stem.includes('沏茶') && !(stem.includes('烧水') && stem.includes('茶'))) {
          violations.push(`[TEA_LEAK] ${item.id}: fell into tea_scheduling!`);
        }
        if (sol.title.includes('买4送1促销与八折对比决策') && !stem.includes('买4送1')) {
          violations.push(`[PROMO_PRESET_LEAK] ${item.id}: fell into default custom_declarative preset!`);
        }
        if (sol.archetype === 'custom_declarative' && (!sol.stepSnapshots || sol.stepSnapshots.length === 0)) {
          violations.push(`[EMPTY_SNAPS] ${item.id}: 0 stepSnapshots!`);
        }
      } else if (prob.engineType === 'COUNTERS_BLOCKS_3D') {
        const p = prob.countersBlocks!;
        const sol = solveCountersBlocks(p);
        if (/\d+\/\d+|%/.test(stem)) {
          violations.push(`[FRAC_IN_COUNTERS] ${item.id}`);
        }
        if (sol.mode === 'break_ten_sub' && (p.operandA < 11 || p.operandA > 19 || (p.operandA % 10) >= p.operandB)) {
          violations.push(`[BREAK_TEN_CLAMP] ${item.id}: ${JSON.stringify(p)}`);
        }
        if (sol.mode === 'make_ten_add' && (p.operandA < 1 || p.operandA > 9 || p.operandB < 1 || p.operandB > 9 || p.operandA + p.operandB <= 10)) {
          violations.push(`[MAKE_TEN_CLAMP] ${item.id}: ${JSON.stringify(p)}`);
        }
        if (sol.mode === 'place_value_column' && (p.operandA > 999 || p.operandB > 999)) {
          violations.push(`[COLUMN_999_CLAMP] ${item.id}: ${JSON.stringify(p)}`);
        }
      } else if (prob.engineType === 'DATA_COORDS_3D') {
        const p = prob.dataCoords!;
        const sol = solveDataCoords(p);
        if (sol.mode === 'mean_leveling' && p.meanSubMode !== 'probability_bucket') {
          if (!stem.includes('平均') || stem.includes('平均分成') || stem.includes('平均分给')) {
            violations.push(`[MEAN_LEAK] ${item.id}: mean_leveling on non-mean stem: ${stem.slice(0, 40)}`);
          }
        }
      } else if (prob.engineType === 'BAR_FRACTION_3D') {
        const p = prob.barFraction!;
        const sol = solveBarFraction(p);
        if (sol.mode === 'sum_diff_multiple' && (/\d+\/\d+|%/.test(stem))) {
          violations.push(`[FRAC_IN_SUM_DIFF] ${item.id}: ${stem.slice(0, 40)}`);
        }
        if (/\d+\.\d{4}\b/.test(sol.summaryText)) {
          violations.push(`[TS_SOLVER_4DEC_LEAK] ${item.id}: ${sol.summaryText}`);
        }
      } else if (prob.engineType === 'BALANCE_LOGIC_3D') {
        solveBalanceLogic(prob.balanceLogic!);
      } else if (prob.engineType === 'PLANE_MORPHER_3D') {
        const sol = solvePlaneMorpher(prob.planeMorpher!);
        if (sol.mode === 'circle_sectors_rect' && !stem.includes('圆')) {
          violations.push(`[CIRCLE_FALLBACK_LEAK] ${item.id}: fell into circle_sectors_rect!`);
        }
      } else if (prob.engineType === 'VOXEL_CONTAINER_3D') {
        solveVoxelContainer(prob.voxelContainer!);
      } else if (prob.engineType === 'PROTRACTOR_SHADOW_3D') {
        solveProtractorShadow(prob.protractorShadow!);
      } else if (prob.engineType === 'PIE_PIGEONHOLE_3D') {
        solvePiePigeonhole(prob.piePigeonhole!);
      } else if (prob.engineType === 'SOLID_SLICE') {
        solveSolidSlice(prob.solidSlice!);
      } else if (prob.engineType === 'CUBE_NET_FOLD') {
        solveCubeNet(prob.cubeNet!);
      } else if (prob.engineType === 'GRID_FOLD_2D3D') {
        if (!stem.includes('方格') || (!stem.includes('对折') && !stem.includes('对称'))) {
          violations.push(`[GRID_FOLD_LEAK] ${item.id}: grid fold on non-grid stem!`);
        }
        solveGridFold(prob.gridFold!);
      } else if (prob.engineType === 'CUBE_ROLL_STAMP') {
        solveCubeRoll(prob.cubeRoll!);
      }
    } else {
      textItems++;
      if (!item.summaryText || !item.fullAnswerText || item.renderMode !== 'text_only') {
        violations.push(`[BAD_TEXT_ONLY] ${item.id}`);
      }
    }
  }
}

console.log(`[TS E2E CONTRACT AUDIT] total=${totalItems}, anim=${animItems}, textOnly=${textItems}, violations=${violations.length}`);
if (violations.length > 0) {
  console.error(violations.slice(0, 30).join('\n'));
  process.exit(1);
}
