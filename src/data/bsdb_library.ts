import { PopbookProblemItem } from '../core/schema';
import { POPBOOK_BASE_22_ITEMS } from './bsdb_base_items';
import { BSDB_12BOOKS_FULL_CATALOG } from './bsdb_12books_full_catalog';

export { POPBOOK_BASE_22_ITEMS };

/**
 * 全域小学数学 1～6 年级 12 册完整标准课总库（共 95 门标准课，含 93 门北师大教材锚点课 + 2 门首版拍题基准样板）
 */
export const POPBOOK_LIBRARY: PopbookProblemItem[] = BSDB_12BOOKS_FULL_CATALOG;

/**
 * 首页精选代表性样板课（精选 12 门横跨 1～6 年级与核心 3D 引擎的王牌课程，避免首页首屏过长）
 */
const FEATURED_COURSE_IDS: readonly string[] = [
  'spec_grid_fold_4col',
  'bsdb_1a_p79_clock_hour_half',
  'bsdb_2a_p94_rmb_change_pay',
  'bsdb_3b_p22_fold_cut',
  'bsdb_4a_p26_protractor_measure_angle',
  'bsdb_4a_p79_solid_slice',
  'bsdb_6a_p14_circle_area_16_sectors',
  'bsdb_5a_p99_chicken_rabbit_8_26',
  'bsdb_5b_p14_cube_net',
  'bsdb_5b_p71_meet_840',
  'bsdb_6a_p18_square_circle_leaf_shadow',
  'bsdb_6b_p98_pigeonhole_principle',
];

const catalogById = new Map(POPBOOK_LIBRARY.map((item) => [item.id, item]));

export const POPBOOK_FEATURED_ITEMS: PopbookProblemItem[] = FEATURED_COURSE_IDS.map((id) =>
  catalogById.get(id)
).filter((item): item is PopbookProblemItem => Boolean(item));
