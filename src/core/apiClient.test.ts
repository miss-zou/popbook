import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildRecommendedCourseFallback,
  buildSubModeMisconception,
  CloudScanSolveResult,
  confirmScanViaCloud,
  detectPageProblemsViaCloud,
  fetchEngineFlags,
  fetchGatewayHealthAndStats,
  getCurrentClientSeqId,
  getOrCreateDeviceId,
  getScanSessionClientId,
  inferRelatedTopicHint,
  normalizeChineseNumeralsInMathText,
  PageRectificationMeta,
  parseChineseMathTextLocally,
  resetApiClientStateForTest,
  solveScanViaCloud,
  synthesizeProblemItemFromResponse,
  updateEngineFlag,
} from './apiClient';
import { PopbookProblemItem } from './schema';
import { solveUniversalMath } from './dataUniversalSolvers';
import { buildSolutionScript } from './solutionScript';
import { POPBOOK_LIBRARY } from '../data/bsdb_library';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('apiClient: client_seq_id Stale Request Guard & Cloud/Offline Routing', () => {
  beforeEach(() => {
    resetApiClientStateForTest();
  });

  it('prevents a slow earlier request (#1) from ever overwriting a faster newer request (#2)', async () => {
    const sentSeqIds: number[] = [];
    let activeDisplayedProblem: PopbookProblemItem | null = null;
    const freshCallbackLog: number[] = [];

    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      const seq = Number(body.client_seq_id);
      sentSeqIds.push(seq);

      if (seq === 1) {
        // Request #1 is slow (75ms) and returns 300m problem
        await delay(75);
        return new Response(
          JSON.stringify({
            status: 'OK',
            route_path: 'VLM_SOLVED',
            session_id: 'sess_slow_1',
            client_seq_id: 1,
            problem_family: 'LINEAR_MOTION',
            params: {
              mode: 'meet',
              totalDistanceM: 300,
              actorAName: '甲',
              actorBName: '乙',
              speedAMPerMin: 60,
              speedBMPerMin: 40,
              unitLabel: '米',
              timeUnitLabel: '分',
            },
            solution: { canMeetOrCatch: true, eventTimeMin: 3, eventPositionM: 180 },
            telemetry: { latency_ms: 75 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Request #2 is fast (10ms) and returns 600m problem
      await delay(10);
      return new Response(
        JSON.stringify({
          status: 'OK',
          route_path: 'VLM_SOLVED',
          session_id: 'sess_fast_2',
          client_seq_id: 2,
          problem_family: 'LINEAR_MOTION',
          params: {
            mode: 'meet',
            totalDistanceM: 600,
            actorAName: '甲',
            actorBName: '乙',
            speedAMPerMin: 75,
            speedBMPerMin: 45,
            unitLabel: '米',
            timeUnitLabel: '分',
          },
          solution: { canMeetOrCatch: true, eventTimeMin: 5, eventPositionM: 375 },
          telemetry: { latency_ms: 10 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const handleFresh = (res: CloudScanSolveResult) => {
      freshCallbackLog.push(res.client_seq_id);
      if (res.problemItem) {
        activeDisplayedProblem = res.problemItem;
      }
    };

    // Fire #1 (slow) and immediately fire #2 (fast) before #1 completes
    const p1 = solveScanViaCloud({
      rawText: '300米甲60乙40相向',
      fetchImpl: mockFetch,
      onFreshResult: handleFresh,
    });
    const p2 = solveScanViaCloud({
      rawText: '600米甲75乙45相向',
      fetchImpl: mockFetch,
      onFreshResult: handleFresh,
    });

    const [res1, res2] = await Promise.all([p1, p2]);

    expect(sentSeqIds).toEqual([1, 2]);
    expect(getCurrentClientSeqId()).toBe(2);

    // Fast request #2 succeeded and populated the displayed problem
    expect(res2.status).toBe('OK');
    expect(res2.discarded).toBe(false);
    expect(res2.problemItem?.linearMotion?.totalDistanceM).toBe(600);

    // Late slow request #1 was silently discarded and NEVER overwrote #2!
    expect(res1.status).toBe('STALE_DISCARDED');
    expect(res1.discarded).toBe(true);
    expect(res1.problemItem).toBeNull();
    expect(freshCallbackLog).toEqual([2]);
    expect((activeDisplayedProblem as PopbookProblemItem | null)?.linearMotion?.totalDistanceM).toBe(600);
  });

  it('maintains persistent anonymous device_id and parses shorthand Chinese stems accurately', () => {
    const devIdA = getOrCreateDeviceId();
    const devIdB = getOrCreateDeviceId();
    expect(devIdA).toBe(devIdB);
    expect(devIdA.startsWith('dev_')).toBe(true);

    const pMeet = parseChineseMathTextLocally('600米甲75乙45相向');
    expect(pMeet.family).toBe('LINEAR_MOTION');
    expect(pMeet.uncertainField).toBeNull();
    expect(pMeet.params.totalDistanceM).toBe(600);
    expect(pMeet.params.speedAMPerMin).toBe(75);
    expect(pMeet.params.speedBMPerMin).toBe(45);
    expect(pMeet.params.mode).toBe('meet');

    const pPursuit = parseChineseMathTextLocally('450米兄80妹50同向追赶');
    expect(pPursuit.family).toBe('LINEAR_MOTION');
    expect(pPursuit.params.mode).toBe('pursuit');
    expect(pPursuit.params.actorAName).toBe('兄');
    expect(pPursuit.params.actorBName).toBe('妹');
    expect(pPursuit.params.speedAMPerMin).toBe(80);
    expect(pPursuit.params.speedBMPerMin).toBe(50);

    const pSlice = parseChineseMathTextLocally('圆柱斜切35度');
    expect(pSlice.family).toBe('SOLID_SLICE');
    expect(pSlice.params.solid).toBe('cylinder');
    expect(pSlice.params.tiltAngleDeg).toBe(35);

    const pFuse = parseChineseMathTextLocally('复杂对角斜折两次');
    expect(pFuse.family).toBe('OUT_OF_SCOPE');

    // Zero-hallucination guard: missing speed or missing distance MUST fuse instead of fabricating defaults
    const pMissingSpeed = parseChineseMathTextLocally('两人相距600米同时相向而行');
    expect(pMissingSpeed.family).toBe('OUT_OF_SCOPE');
    expect(pMissingSpeed.outOfScopeReason).toBe('insufficient_motion_conditions_missing_speed');

    const pMissingDist = parseChineseMathTextLocally('甲75米/分乙45米/分相向而行');
    expect(pMissingDist.family).toBe('OUT_OF_SCOPE');
    expect(pMissingDist.outOfScopeReason).toBe('insufficient_motion_conditions_missing_distance');
  });

  it('supports offline graceful fallback + 1-second micro-confirmation (NEED_CONFIRM -> confirmScanViaCloud)', async () => {
    const offlineFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED 127.0.0.1:8090');
    };

    // Ambiguous stem without 相向 or 同向 -> triggers NEED_CONFIRM
    const step1 = await solveScanViaCloud({
      rawText: '600米甲75乙45同时出发',
      fetchImpl: offlineFetch,
    });

    expect(step1.gateway_mode).toBe('offline_fallback');
    expect(step1.status).toBe('NEED_CONFIRM');
    expect(step1.uncertain_field?.field).toBe('mode');
    expect(step1.session_id).toBeTruthy();

    // User taps "同向出发（追及）" -> deterministic solve without VLM
    const step2 = await confirmScanViaCloud({
      sessionId: step1.session_id!,
      confirmedValue: 'pursuit',
      fetchImpl: offlineFetch,
    });

    expect(step2.status).toBe('OK');
    expect(step2.route_path).toBe('CONFIRMED_SOLVED');
    expect(step2.problemItem?.engineType).toBe('LINEAR_MOTION');
    expect(step2.problemItem?.linearMotion?.mode).toBe('pursuit');
    expect(step2.problemItem?.fullAnswerText).toContain('20');
  });

  it('handles per-engine circuit breaker pause/restore and type-safe health/stats fallback', async () => {
    const offlineFetch: typeof fetch = async () => {
      throw new Error('offline');
    };

    const initialFlags = await fetchEngineFlags(offlineFetch);
    expect(initialFlags.engines.SOLID_SLICE.is_enabled).toBe(true);

    const updatedFlags = await updateEngineFlag(
      'SOLID_SLICE',
      false,
      '教研核对截面高光回滚',
      offlineFetch
    );
    expect(updatedFlags.engines.SOLID_SLICE.is_enabled).toBe(false);
    expect(updatedFlags.engines.SOLID_SLICE.reason).toBe('教研核对截面高光回滚');

    // Scanning a SOLID_SLICE problem while paused automatically fuses & recommends textbook course
    const pausedScan = await solveScanViaCloud({
      rawText: '圆柱斜切35度',
      fetchImpl: offlineFetch,
    });
    expect(pausedScan.status).toBe('ENGINE_PAUSED');
    expect(pausedScan.pause_reason).toBe('教研核对截面高光回滚');
    expect(pausedScan.recommended_course?.canonical_item_id).toBe('bsdb_4a_p79_solid_slice');

    const health = await fetchGatewayHealthAndStats(offlineFetch);
    expect(health.gatewayOnline).toBe(false);
    expect(health.blind60Summary.usableWithOneConfirmRatePct).toBe(95.0);
    expect(health.blind60Summary.solvedAccuracyRatePct).toBe(100.0);
    expect(health.blind60Summary.outOfScopeFalseSolveRatePct).toBe(0.0);
  });

  it('resolves all 95 canonical courses across Grades 1~6 & all 16 engines, and parses/synthesizes Wave 1~4 families', async () => {
    expect(POPBOOK_LIBRARY.length).toBe(95);
    const engineSet = new Set(POPBOOK_LIBRARY.map((it) => it.engineType));
    expect(engineSet.size).toBe(16);
    const gradeSet = new Set(
      POPBOOK_LIBRARY.filter((it) => it.textbookMeta).map((it) => it.textbookMeta!.grade)
    );
    expect(Array.from(gradeSet).sort()).toEqual(
      ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'].sort()
    );

    for (const item of POPBOOK_LIBRARY) {
      expect(item.commonMisconception && item.commonMisconception.length).toBeGreaterThan(10);
    }

    // Verify local parser & offline isomorphic solve across representative Wave 1~4 stems
    const offlineFetch: typeof fetch = async () => {
      throw new Error('offline');
    };

    const cases: Array<{ text: string; expectedFamily: string; answerSubstr: string }> = [
      { text: '凑十法：9+6等于几', expectedFamily: 'COUNTERS_BLOCKS_3D', answerSubstr: '15' },
      { text: '23个草莓每盘装5个', expectedFamily: 'COUNTERS_BLOCKS_3D', answerSubstr: '4' },
      { text: '桃梨共160棵桃比梨3倍多20', expectedFamily: 'BAR_FRACTION_3D', answerSubstr: '35' },
      { text: '一桶水用去2/5还剩18升', expectedFamily: 'BAR_FRACTION_3D', answerSubstr: '30' },
      { text: '方程：3x+5=20', expectedFamily: 'BALANCE_LOGIC_3D', answerSubstr: '5' },
      { text: '鸡兔同笼：8头26足', expectedFamily: 'BALANCE_LOGIC_3D', answerSubstr: '5' },
      { text: '桥长420米火车长180米每秒20米', expectedFamily: 'MOTION_EXTENDED_3D', answerSubstr: '30' },
      { text: '半径4厘米求圆面积', expectedFamily: 'PLANE_MORPHER_3D', answerSubstr: '50.24' },
      { text: '底面积50平方厘米水升2厘米', expectedFamily: 'VOXEL_CONTAINER_3D', answerSubstr: '100' },
      { text: '底面积12高9求圆锥体积', expectedFamily: 'VOXEL_CONTAINER_3D', answerSubstr: '36' },
      { text: '烧水8分洗茶杯2分找茶叶1分', expectedFamily: 'UNIVERSAL_MATH_3D', answerSubstr: '10' },
      { text: '3点30分时针和分针夹角是多少度', expectedFamily: 'CLOCK_TIME_MONEY_3D', answerSubstr: '75' },
      { text: '上午8:40到9:25经过了多少分钟', expectedFamily: 'CLOCK_TIME_MONEY_3D', answerSubstr: '45' },
      { text: '付20元买13元5角的绘本找回多少钱', expectedFamily: 'CLOCK_TIME_MONEY_3D', answerSubstr: '6 元 5 角' },
      { text: '外方内圆边长8厘米正方形内最大圆求四角阴影面积', expectedFamily: 'PROTRACTOR_SHADOW_3D', answerSubstr: '13.76' },
      { text: '比例尺1:500000图上4厘米求实际多少千米', expectedFamily: 'PROTRACTOR_SHADOW_3D', answerSubstr: '20' },
      { text: '把7本书放进3个抽屉总有一个抽屉至少放几本', expectedFamily: 'PIE_PIGEONHOLE_3D', answerSubstr: '3' },
      { text: '把60分解质因数', expectedFamily: 'PIE_PIGEONHOLE_3D', answerSubstr: '60' },
    ];

    for (const c of cases) {
      const res = await solveScanViaCloud({ rawText: c.text, fetchImpl: offlineFetch });
      expect(res.status).toBe('OK');
      expect(res.problem_family).toBe(c.expectedFamily);
      expect(res.problemItem?.engineType).toBe(c.expectedFamily);
      expect(res.problemItem?.fullAnswerText).toContain(c.answerSubstr);
    }

    const flagsRes = await fetchEngineFlags(offlineFetch);
    expect(Object.keys(flagsRes.engines).length).toBe(17);
    expect(flagsRes.engines.LIVE_GEN_3D.is_enabled).toBe(true);

    const mockExactRollHit: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          status: 'OK',
          route_path: 'EXACT_HIT',
          hit_method: 'PHASH_HAMMING_0',
          session_id: 'sess_roll_hit',
          client_seq_id: 1,
          matched_item_id: 'bsdb_4a_p83_roll_cube',
          problem_family: 'CUBE_ROLL_STAMP',
          telemetry: { latency_ms: 3.2 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const hitRes = await solveScanViaCloud({
      imageBase64: 'data:image/jpeg;base64,stub',
      fetchImpl: mockExactRollHit,
    });
    expect(hitRes.status).toBe('OK');
    expect(hitRes.problemItem?.id).toBe('bsdb_4a_p83_roll_cube');
    expect(hitRes.problemItem?.engineType).toBe('CUBE_ROLL_STAMP');
    expect(hitRes.problemItem?.cubeRoll?.steps.length).toBe(15);
  });

  it('precisely handles Chinese numerals (35头94足), train-bridge disambiguation (120m+300m)/20, discount+full-minus (300*0.8-30=210), and sub-mode misconceptions', async () => {
    const offlineFetch: typeof fetch = async () => {
      throw new Error('offline');
    };

    // 1) Classical Chinese chicken-rabbit: 三十五头、九十四足 -> 35 heads, 94 legs -> 12 rabbits, 23 chickens
    expect(normalizeChineseNumeralsInMathText('今有雉兔同笼，上有三十五头，下有九十四足')).toContain('35头');
    expect(normalizeChineseNumeralsInMathText('今有雉兔同笼，上有三十五头，下有九十四足')).toContain('94足');

    const crRes = await solveScanViaCloud({
      rawText: '今有雉兔同笼，上有三十五头，下有九十四足，问雉兔各几何？',
      fetchImpl: offlineFetch,
    });
    expect(crRes.status).toBe('OK');
    expect(crRes.problem_family).toBe('BALANCE_LOGIC_3D');
    expect(crRes.params?.totalHeads).toBe(35);
    expect(crRes.params?.totalLegs).toBe(94);
    expect(crRes.problemItem?.fullAnswerText).toContain('12');
    expect(crRes.problemItem?.fullAnswerText).toContain('23');
    expect(crRes.problemItem?.commonMisconception).toContain('兔子');
    expect(crRes.problemItem?.commonMisconception).not.toContain('天平');

    // Zero silent fallback: incomplete chicken-rabbit must fuse instead of inventing 8头26足
    const crIncomplete = parseChineseMathTextLocally('今有雉兔同笼，上有三十五头，问雉兔各几何？');
    expect(crIncomplete.family).toBe('OUT_OF_SCOPE');
    expect(crIncomplete.outOfScopeReason).toBe('insufficient_chicken_rabbit_conditions');

    // 2) Train passing bridge disambiguation: 车长120, 每秒20, 300米大桥 -> (300+120)/20 = 21s
    const tbRes = await solveScanViaCloud({
      rawText: '一列火车长120米每秒20米通过300米大桥要几秒',
      fetchImpl: offlineFetch,
    });
    expect(tbRes.status).toBe('OK');
    expect(tbRes.problem_family).toBe('MOTION_EXTENDED_3D');
    expect(tbRes.params?.trainLengthM).toBe(120);
    expect(tbRes.params?.bridgeLengthM).toBe(300);
    expect(tbRes.params?.trainSpeedMps).toBe(20);
    expect(tbRes.problemItem?.fullAnswerText).toContain('21');
    expect(tbRes.problemItem?.commonMisconception).toContain('车尾');

    // 3) Shopping discount + full-reduction: 原价300元打八折后再满200减30 -> 300*0.8 - 30 = 210元
    const shopRes = await solveScanViaCloud({
      rawText: '一件衣服原价300元打八折后再满200减30实际付多少元',
      fetchImpl: offlineFetch,
    });
    expect(shopRes.status).toBe('OK');
    expect(shopRes.problem_family).toBe('UNIVERSAL_MATH_3D');
    expect(shopRes.params?.archetype).toBe('tiered_discount');
    expect(shopRes.params?.originalPrice).toBe(300);
    expect(shopRes.params?.discountRate).toBe(0.8);
    expect(shopRes.problemItem?.fullAnswerText).toContain('210');
    expect(shopRes.problemItem?.commonMisconception).toContain('八折');

    // 4) Sub-mode misconceptions never cross-contaminate across engines
    const treeItem = synthesizeProblemItemFromResponse({
      problem_family: 'BALANCE_LOGIC_3D',
      params: { mode: 'tree_planting', totalLengthM: 20, intervalLengthM: 5 },
    });
    const eqItem = synthesizeProblemItemFromResponse({
      problem_family: 'BALANCE_LOGIC_3D',
      params: { mode: 'equation_scale', coeffLeftX: 3, constLeft: 5, constRight: 20 },
    });
    expect(treeItem?.commonMisconception).toContain('间隔数');
    expect(eqItem?.commonMisconception).toContain('天平');

    expect(buildSubModeMisconception('MOTION_EXTENDED_3D', 'boat_river')).toContain('顺水');
    expect(buildSubModeMisconception('MOTION_EXTENDED_3D', 'circular_track')).toContain('1 圈');
    expect(buildSubModeMisconception('PLANE_MORPHER_3D', 'circle_sectors_rect')).toContain('πr');
    expect(buildSubModeMisconception('PLANE_MORPHER_3D', 'angle_sum_180')).toContain('180°');
    expect(buildSubModeMisconception('VOXEL_CONTAINER_3D', 'water_displacement')).toContain('水面上升');
    expect(buildSubModeMisconception('VOXEL_CONTAINER_3D', 'cone_cylinder_pour')).toContain('1/3');
    expect(buildSubModeMisconception('VOXEL_CONTAINER_3D', 'voxel_three_views')).toContain('三视图');
  });

  it('end-to-end preserves cloud 8090 UNIVERSAL_MATH_3D custom_declarative primitives (300*0.8-30=210) through synthesizeProblemItemFromResponse -> solveUniversalMath -> buildSolutionScript without ever falling back to age_invariant', async () => {
    // Exact JSON payload captured from POST http://127.0.0.1:8090/api/v1/scan/solve
    const realCloud8090Payload = {
      status: 'OK',
      route_path: 'TEXT_SOLVED',
      session_id: '8a9c9d91-6b2c-4d29-ba94-98e146428c74',
      client_seq_id: 1,
      matched_canonical_id: null,
      matched_item_id: null,
      title: '购物折扣与满减买赠 3D 决策',
      stem_text: '一件衣服原价300元打八折后再满200减30实际付多少元',
      problem_family: 'UNIVERSAL_MATH_3D',
      confidence: 0.95,
      params: {
        archetype: 'custom_declarative',
        subType: 'shopping_discount',
        originalPrice: 300,
        discountRate: 0.8,
        fullEvery: 200,
        minusAmount: 30,
      },
      solution: {
        archetype: 'custom_declarative',
        isValid: true,
        finalAnswer: 210,
        savedAmount: 90,
        title: '购物折扣满减 3D 决策台',
        bars: [
          {
            id: 'bar_orig',
            label: '原价总额',
            value: 300,
            unit: '元',
            color: '#64748b',
            row: 0,
          },
          {
            id: 'bar_pay',
            label: '优惠后实付',
            value: 210,
            unit: '元',
            color: '#10b981',
            row: 1,
            segments: [
              { label: '实付210元', value: 210, color: '#10b981' },
              { label: '省90元', value: 90.0, color: '#f59e0b' },
            ],
          },
        ],
        nodes: [],
        links: [],
        stepSnapshots: [
          {
            id: 'shop_1',
            title: '核对商品原价',
            text: '原价总额为 300 元。',
            formula: '原价 = 300（元）',
            visibleIds: ['bar_orig'],
            highlightIds: ['bar_orig'],
            tone: 'focus',
          },
          {
            id: 'shop_2',
            title: '优惠实付 210 元',
            text: '原价 300 元，优惠后实付 210 元，共省下 90 元。',
            formula: '实付 = 210（元），省 90（元）',
            visibleIds: ['bar_orig', 'bar_pay'],
            highlightIds: ['bar_pay'],
            tone: 'ok',
            keyMoment: true,
            final: true,
          },
        ],
        idToNumericMap: { bar_orig: 1, bar_pay: 2 },
        numericToIdMap: { '1': 'bar_orig', '2': 'bar_pay' },
        equationLines: ['原价 = 300（元）', '实付 = 210（元），省 90（元）'],
        summaryText: '实付 210 元（省 90 元）',
        fullAnswerText: '原价 300 元，优惠后实付 210 元，共省下 90 元。',
      },
      invariants: {
        passed: true,
        violations: [],
        checked_invariants: ['universal_3d_scene_payload_non_empty'],
      },
      telemetry: {
        vlm_called: false,
        vlm_provider: 'text_parser_v1',
        input_tokens: 0,
        output_tokens: 0,
        latency_ms: 0.59,
      },
    };

    // 1) Direct full-chain test: real cloud JSON -> synthesizeProblemItemFromResponse -> solveUniversalMath -> buildSolutionScript
    const item = synthesizeProblemItemFromResponse(realCloud8090Payload);
    expect(item).not.toBeNull();
    expect(item!.engineType).toBe('UNIVERSAL_MATH_3D');
    expect(item!.title).toContain('折扣');
    expect(item!.universalMath?.bars?.length).toBe(2);
    expect(item!.universalMath?.stepSnapshots?.length).toBe(2);
    expect(item!.universalMath?.finalAnswer).toBe(210);

    // Simulate App.tsx remounting and re-solving purely from `{ ...item.universalMath }`
    const appParams = { ...item!.universalMath! };
    const reSolved = solveUniversalMath(appParams);
    expect(reSolved.archetype).toBe('custom_declarative');
    expect(reSolved.title).toContain('折扣');
    expect(reSolved.bars.map((b) => b.value)).toEqual([300, 210]);
    expect(reSolved.idToNumericMap).toEqual({ bar_orig: 1, bar_pay: 2 });
    expect(reSolved.numericToIdMap).toEqual({ 1: 'bar_orig', 2: 'bar_pay' });
    expect(reSolved.summaryText).toContain('210');
    expect(reSolved.fullAnswerText).toContain('210');

    const script = buildSolutionScript(item!, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
      universalMathParams: appParams,
      universalMathSolution: reSolved,
    });
    expect(script.steps.length).toBe(2);
    expect(script.steps[0].spotlight?.faceIds).toEqual([1]);
    expect(script.steps[1].spotlight?.faceIds).toEqual([2]);
    expect(script.answerText).toContain('210');

    const serializedChain = JSON.stringify({ item, reSolved, script });
    expect(serializedChain).not.toContain('爸爸');
    expect(serializedChain).not.toContain('年龄');

    // 2) Verify HTTP gateway path in solveScanViaCloud forwards cloud title & solution into problemItem
    const mockCloud8090Fetch: typeof fetch = async () =>
      new Response(JSON.stringify(realCloud8090Payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    const cloudRes = await solveScanViaCloud({
      rawText: '一件衣服原价300元打八折后再满200减30实际付多少元',
      fetchImpl: mockCloud8090Fetch,
    });
    expect(cloudRes.status).toBe('OK');
    expect(cloudRes.gateway_mode).toBe('cloud');
    expect(cloudRes.problemItem?.title).toContain('折扣');
    expect(cloudRes.problemItem?.fullAnswerText).toContain('210');
    expect(JSON.stringify(cloudRes.problemItem)).not.toContain('爸爸');
    expect(JSON.stringify(cloudRes.problemItem)).not.toContain('年龄');

    // 3) Guard when custom_declarative + shopping_discount arrives without pre-built bars: routes to shopping_discount, never age_invariant
    const bareCustomShopSol = solveUniversalMath({
      archetype: 'custom_declarative',
      subType: 'shopping_discount',
      originalPrice: 300,
      discountRate: 0.8,
      fullEvery: 200,
      minusAmount: 30,
    });
    expect(bareCustomShopSol.title).toContain('折');
    expect(bareCustomShopSol.fullAnswerText).toContain('210');
    expect(JSON.stringify(bareCustomShopSol)).not.toContain('爸爸');
    expect(JSON.stringify(bareCustomShopSol)).not.toContain('年龄');
  });

  it('enforces P0 zero-silent-fallback on offline/timed-out image uploads, P1-A roll course routing, and P1-B cuboid box rolling', async () => {
    const offlineFetch: typeof fetch = async () => {
      throw new Error('AbortError: VLM gateway unreachable');
    };

    // P0: Image upload without rawText or simulatedPayload MUST fuse cleanly — NEVER fall back to '2行4列方格对折'!
    const imgFailRes = await solveScanViaCloud({
      imageBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
      fetchImpl: offlineFetch,
    });
    expect(imgFailRes.status).toBe('FUSED_OUT_OF_SCOPE');
    expect(imgFailRes.route_path).toBe('VLM_UNAVAILABLE_NO_SILENT_FALLBACK');
    expect(imgFailRes.solution).toBeNull();
    expect(imgFailRes.problemItem).toBeNull();
    expect(imgFailRes.ui_message).toContain('绝不猜测默认题目');
    expect(JSON.stringify(imgFailRes)).not.toContain('2行4列');

    // P1-A: Out-of-scope stems containing 滚/印出/骰子/纸盒 MUST recommend CUBE_ROLL_STAMP (bsdb_4a_p83_roll_cube)
    const oosRollRes = await solveScanViaCloud({
      rawText: '把一个奇形怪状的纸盒印面涂上墨水做艺术拓印欣赏',
      fetchImpl: offlineFetch,
    });
    expect(oosRollRes.status).toBe('FUSED_OUT_OF_SCOPE');
    expect(oosRollRes.recommended_course?.engine_type).toBe('CUBE_ROLL_STAMP');
    expect(oosRollRes.recommended_course?.canonical_item_id).toBe('bsdb_4a_p83_roll_cube');

    // P1-B: Hand-typed cuboid box rolling problem deterministically solves to CUBE_ROLL_STAMP (3rd stamp = 正方形)
    const cuboidRes = await solveScanViaCloud({
      rawText: '长方体纸盒在纸上沿一个方向滚动，第1次印出正方形，第2次印出长方形，接下来印出的面是什么样的？换一个方向呢？',
      fetchImpl: offlineFetch,
    });
    expect(cuboidRes.status).toBe('OK');
    expect(cuboidRes.problem_family).toBe('CUBE_ROLL_STAMP');
    expect(cuboidRes.problemItem?.engineType).toBe('CUBE_ROLL_STAMP');
    expect(cuboidRes.problemItem?.cubeRoll?.solidKind).toBe('cuboid');
    expect((cuboidRes.solution as Record<string, unknown>)?.thirdStampShape).toBe('正方形');
    expect(cuboidRes.problemItem?.fullAnswerText).toContain('正方形');
    expect(cuboidRes.problemItem?.fullAnswerText).toContain('换一个方向滚');
  });

  it('preserves explicit title & stem_text, forwards UNIVERSAL_MATH_3D expression/solution without tea fallback, and routes domain-accurate recommended courses', async () => {
    // 1) Explicit title & stem_text NEVER overwritten by template titles ("凑十法计算..." / "梨树与桃树数量关系建模")
    const buttonItem = synthesizeProblemItemFromResponse({
      status: 'OK',
      session_id: 'btn_5_1',
      title: '有 5 个纽扣掉了 1 个',
      stem_text: '衣服上原来有 5 个纽扣，掉了 1 个，还剩几个纽扣？',
      problem_family: 'COUNTERS_BLOCKS_3D',
      params: { mode: 'break_ten_sub', operandA: 5, operandB: 1 },
    });
    expect(buttonItem?.title).toBe('有 5 个纽扣掉了 1 个');
    expect(buttonItem?.stemText).toBe('衣服上原来有 5 个纽扣，掉了 1 个，还剩几个纽扣？');

    const barItem = synthesizeProblemItemFromResponse({
      status: 'OK',
      session_id: 'books_3x',
      title: '故事书与科技书本数问题',
      stem_text: '图书馆有故事书和科技书共 120 本，故事书是科技书的 3 倍。',
      problem_family: 'BAR_FRACTION_3D',
      params: { mode: 'sum_diff_multiple', totalOrDiff: 120, multiple: 3 },
    });
    expect(barItem?.title).toBe('故事书与科技书本数问题');
    expect(barItem?.title).not.toContain('梨树');

    // 2) UNIVERSAL_MATH_3D with expression or empty params.bars + solution.bars NEVER falls into tea_scheduling
    const exprItem = synthesizeProblemItemFromResponse({
      status: 'OK',
      session_id: 'queue_12_14',
      title: '队列表演一共有多少人',
      stem_text: '学校队列表演有 14 行，每行 12 人，一共有多少人？',
      problem_family: 'UNIVERSAL_MATH_3D',
      params: { expression: '12 * 14', unitLabel: '人' },
    });
    expect(exprItem?.title).toBe('队列表演一共有多少人');
    expect(exprItem?.universalMath?.expression).toBe('12 * 14');
    expect(exprItem?.fullAnswerText).toContain('168');
    expect(JSON.stringify(exprItem)).not.toContain('沏茶');
    expect(JSON.stringify(exprItem)).not.toContain('烧水');

    const emptyParamBarsWithSolBars = synthesizeProblemItemFromResponse({
      status: 'OK',
      session_id: 'sol_bars_keep',
      title: '两班植树棵数对比',
      stem_text: '一班栽了 24 棵，二班栽了 30 棵，一共栽了多少棵？',
      problem_family: 'UNIVERSAL_MATH_3D',
      params: { bars: [] },
      solution: {
        bars: [
          { id: 'c1', label: '一班', value: 24, unit: '棵', color: '#3b82f6', row: 0 },
          { id: 'c2', label: '合计', value: 54, unit: '棵', color: '#10b981', row: 1 },
        ],
        summaryText: '24 + 30 = 54 棵',
        fullAnswerText: '两班共栽 24 + 30 = 54（棵）。',
      },
    });
    expect(emptyParamBarsWithSolBars?.universalMath?.bars?.length).toBe(2);
    expect(JSON.stringify(emptyParamBarsWithSolBars)).not.toContain('沏茶');

    // 3) Domain-accurate inferRelatedTopicHint & buildRecommendedCourseFallback (no blind fold-cut fallback!)
    expect(buildRecommendedCourseFallback(undefined, '有5个纽扣掉了1个还剩几个').canonical_item_id).toBe('bsdb_1a_p79_make_ten_9_6');
    expect(buildRecommendedCourseFallback(undefined, '一个钝角三角形的两个内角分别是多少').canonical_item_id).toBe('bsdb_4b_p24_triangle_angle_sum_180');
    expect(buildRecommendedCourseFallback(undefined, '1只青蛙4条腿，a只青蛙多少条腿').canonical_item_id).toBe('bsdb_4b_p70_balance_3x_5_20');
    expect(buildRecommendedCourseFallback(undefined, '判断两种量成正比例还是反比例').canonical_item_id).toBe('bsdb_6b_p21_map_scale_ratio');
    expect(buildRecommendedCourseFallback(undefined, '以大本营为观测点，小青山在北偏东方向').canonical_item_id).toBe('bsdb_5b_p65_compass_bearing_30');
    expect(buildRecommendedCourseFallback(undefined, '按规律摆小棒，第n个图形需要多少根').canonical_item_id).toBe('bsdb_5a_p56_triangle_sticks_pattern');
    expect(buildRecommendedCourseFallback(undefined, '轴对称图形剪纸对折实验').canonical_item_id).toBe('bsdb_3b_p22_fold_cut');
    expect(buildRecommendedCourseFallback(undefined, '正方体向右翻滚印出的面').canonical_item_id).toBe('bsdb_4a_p83_roll_cube');
    expect(buildRecommendedCourseFallback(undefined, '钟面上认识整时与半时时间').canonical_item_id).toBe('bsdb_2b_p82_elapsed_time_clock');
    expect(buildRecommendedCourseFallback(undefined, '求圆内阴影部分的面积').canonical_item_id).toBe('bsdb_6a_p18_square_circle_leaf_shadow');
    expect(buildRecommendedCourseFallback(undefined, '抽屉原理至少有几个人同一生肖').canonical_item_id).toBe('bsdb_6b_p98_pigeonhole_principle');
    expect(inferRelatedTopicHint('1只青蛙4条腿，用字母表示数')).toBe('BALANCE_LOGIC_3D');

    // 4) NEED_CONFIRM preserves stem_text on CloudScanSolveResult
    const offlineFetch: typeof fetch = async () => {
      throw new Error('offline');
    };
    const confirmRes = await solveScanViaCloud({
      rawText: '600米甲75乙45同时出发',
      fetchImpl: offlineFetch,
    });
    expect(confirmRes.status).toBe('NEED_CONFIRM');
    expect(confirmRes.stem_text).toBe('600米甲75乙45同时出发');

    // 5) LIVE_GEN_3D preferLive3d sends prefer_live_3d=true & NEVER gets overwritten by matched_canonical_id
    let sentPreferLive3d = false;
    const mockLiveFetch: typeof fetch = async (_url, init) => {
      const reqBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      sentPreferLive3d = Boolean(reqBody.prefer_live_3d);
      return new Response(
        JSON.stringify({
          status: 'OK',
          route_path: 'LIVE_GEN_3D',
          session_id: 'sess_live_3d_99',
          client_seq_id: reqBody.client_seq_id,
          matched_canonical_id: 'bsdb_4b_p24_triangle_angle_sum_180',
          title: '红布遮住露 60° 角的三角形',
          stem_text: '一个三角形被红布遮住只露出 60° 角，猜猜是什么三角形？',
          problem_family: 'LIVE_GEN_3D',
          params: {
            title: '红布遮住露 60° 角的三角形',
            stemText: '一个三角形被红布遮住只露出 60° 角，猜猜是什么三角形？',
            summaryText: '锐角、直角、钝角三角形都有可能',
            fullAnswerText: '只露出一个 60° 角，无法唯一确定最大角，三种三角形都有可能！',
            equationLines: ['180° - 60° = 120°'],
            steps: [
              { title: '观察红布', narration: '红布遮住三角形，只露出 60 度角。', cameraPreset: 'iso_45' },
              { title: '掀开验证', narration: '掀开红布可见三种三角形都有可能！', cameraPreset: 'iso_45' },
            ],
            sceneCode: 'kit.cloth(1.4, 1.2); return { update() {} };',
          },
          telemetry: { vlm_called: true, vlm_provider: 'backup_vlm_live_3d', latency_ms: 8200 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const liveRes = await solveScanViaCloud({
      rawText: '一个三角形被红布遮住只露出 60° 角，猜猜是什么三角形？',
      preferLive3d: true,
      forceRegenerate: true,
      fetchImpl: mockLiveFetch,
    });
    expect(sentPreferLive3d).toBe(true);
    expect(liveRes.status).toBe('OK');
    expect(liveRes.problem_family).toBe('LIVE_GEN_3D');
    expect(liveRes.problemItem?.engineType).toBe('LIVE_GEN_3D');
    expect(liveRes.problemItem?.id).not.toBe('bsdb_4b_p24_triangle_angle_sum_180');
    expect(liveRes.problemItem?.liveGen3D?.sceneCode).toContain('kit.cloth');

    // 6) Zero-Fake-Template Guard: when preferLive3d=true and network fails, NEVER fall back to UNIVERSAL_MATH_3D!
    const liveOfflineRes = await solveScanViaCloud({
      rawText: '306个桃子平均分给3只猴子，每只猴子分到多少个？',
      preferLive3d: true,
      fetchImpl: offlineFetch,
    });
    expect(liveOfflineRes.status).toBe('FUSED_OUT_OF_SCOPE');
    expect(liveOfflineRes.route_path).toBe('VLM_NETWORK_ERROR');
    expect(liveOfflineRes.problemItem).toBeNull();
    expect(liveOfflineRes.ui_message).toContain('绝不用假模板充数');
  });

  it('isolates scan session client_id across page reloads while preserving monotonic seq within a session', async () => {
    // Session 1 before reload
    const sessionClientId1 = getScanSessionClientId();
    const sentInSession1: Array<{ clientId: string; seq: number }> = [];
    const captureFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      sentInSession1.push({
        clientId: String(body.client_id),
        seq: Number(body.client_seq_id),
      });
      return new Response(
        JSON.stringify({
          status: 'OK',
          route_path: 'PAGE_DETECT_FAST',
          discarded: false,
          problems: [],
          telemetry: { latency_ms: 40 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,PAGE1',
      fetchImpl: captureFetch,
    });
    await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,PAGE2',
      fetchImpl: captureFetch,
    });

    expect(sentInSession1).toEqual([
      { clientId: sessionClientId1, seq: 1 },
      { clientId: sessionClientId1, seq: 2 },
    ]);
    expect(sessionClientId1).toContain('_s');

    // Simulate page reload (resets in-memory seq to 0 and generates a brand-new boot suffix)
    resetApiClientStateForTest();
    const sessionClientId2 = getScanSessionClientId();
    expect(sessionClientId2).toContain('_s');
    expect(sessionClientId2).not.toBe(sessionClientId1);

    let reloadSeq = 0;
    let reloadClientId = '';
    await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,AFTER_RELOAD',
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        reloadClientId = String(body.client_id);
        reloadSeq = Number(body.client_seq_id);
        return new Response(
          JSON.stringify({
            status: 'OK',
            route_path: 'PAGE_DETECT_FAST',
            discarded: false,
            problems: [],
            telemetry: { latency_ms: 35 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    expect(reloadClientId).toBe(sessionClientId2);
    expect(reloadClientId).not.toBe(sessionClientId1);
    expect(reloadSeq).toBe(1);
  });

  it('self-heals once when server returns STALE_DISCARDED (latest_client_seq_id: 7) for the current latest request in detectPage and solveScan', async () => {
    // 1) detectPageProblemsViaCloud self-heal: seq 1 -> server reports STALE (latest=7) -> auto fast-forward & retry with seq 8 -> OK!
    const detectSeqs: number[] = [];
    const detectFreshCalls: number[] = [];

    const detectRes = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,SELF_HEAL_PAGE',
      onFreshResult: (r) => detectFreshCalls.push(r.client_seq_id),
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        const seq = Number(body.client_seq_id);
        detectSeqs.push(seq);
        if (seq <= 7) {
          return new Response(
            JSON.stringify({
              status: 'STALE_DISCARDED',
              discarded: true,
              latest_client_seq_id: 7,
              problems: [],
              telemetry: { latency_ms: 5 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            status: 'OK',
            route_path: 'PAGE_DETECT_VLM',
            discarded: false,
            client_seq_id: seq,
            problems: [
              {
                index: 1,
                label: '第1题',
                bbox: [0.05, 0.1, 0.95, 0.45],
                stem_preview: '自愈成功题目',
                matched_bank_item: null,
              },
            ],
            telemetry: { latency_ms: 420 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    expect(detectSeqs).toEqual([1, 8]);
    expect(getCurrentClientSeqId()).toBe(8);
    expect(detectRes.status).toBe('OK');
    expect(detectRes.discarded).toBe(false);
    expect(detectRes.problems).toHaveLength(1);
    expect(detectFreshCalls).toEqual([8]);

    // 2) solveScanViaCloud self-heal: seq 9 -> server reports STALE (latest=14) -> auto fast-forward & retry with seq 15 -> OK!
    const solveSeqs: number[] = [];
    const solveFreshCalls: number[] = [];
    const solveRes = await solveScanViaCloud({
      rawText: '600米甲75乙45相向',
      onFreshResult: (r) => solveFreshCalls.push(r.client_seq_id),
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        const seq = Number(body.client_seq_id);
        solveSeqs.push(seq);
        if (seq <= 14) {
          return new Response(
            JSON.stringify({
              status: 'STALE_DISCARDED',
              discarded: true,
              latest_client_seq_id: 14,
              telemetry: { latency_ms: 4 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            status: 'OK',
            route_path: 'TEXT_SOLVED',
            session_id: 'sess_healed_15',
            client_seq_id: seq,
            problem_family: 'LINEAR_MOTION',
            params: {
              mode: 'meet',
              totalDistanceM: 600,
              actorAName: '甲',
              actorBName: '乙',
              speedAMPerMin: 75,
              speedBMPerMin: 45,
              unitLabel: '米',
              timeUnitLabel: '分',
            },
            solution: { canMeetOrCatch: true, eventTimeMin: 5, eventPositionM: 375 },
            telemetry: { latency_ms: 18 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    expect(solveSeqs).toEqual([9, 15]);
    expect(solveRes.status).toBe('OK');
    expect(solveRes.discarded).toBe(false);
    expect(solveRes.problemItem?.linearMotion?.totalDistanceM).toBe(600);
    expect(solveFreshCalls).toEqual([15]);
  });

  it('parses SSE event: rectified -> event: box -> event: done, invoking onRectified and forwarding rectified image & metadata to final result', async () => {
    const encoder = new TextEncoder();
    const rectifiedDataUrl = 'data:image/jpeg;base64,RECTIFIED_FLAT_PAGE_IMG';
    const rectMeta: PageRectificationMeta = {
      applied: true,
      method: 'docaligner_onnx',
      quad: [
        [0.08, 0.05],
        [0.92, 0.07],
        [0.95, 0.94],
        [0.04, 0.91],
      ],
      skew_angle_deg: -6.4,
      crop_area_ratio: 0.62,
      output_width: 960,
      output_height: 1280,
      latency_ms: 48,
    };

    const sseFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      const rectifiedFrame = JSON.stringify({
        rectified_image_base64: rectifiedDataUrl,
        rectification: rectMeta,
      });
      const box1Frame = JSON.stringify({
        index: 1,
        label: '第1题',
        bbox: [0.06, 0.12, 0.94, 0.46],
        stem_preview: '看图列式计算',
        matched_bank_item: null,
      });
      // Intentionally omit `rectified_image_base64` on `done` to verify fallback to `event: rectified` cached image!
      const doneFrame = JSON.stringify({
        status: 'OK',
        route_path: 'PAGE_DETECT_SSE_RECTIFIED',
        discarded: false,
        session_id: 'sess_rect_01',
        client_id: body.client_id,
        client_seq_id: body.client_seq_id,
        page_label: '北师大版 二年级上册 P18',
        rectification: rectMeta,
        problems: [
          {
            index: 1,
            label: '第1题',
            bbox: [0.06, 0.12, 0.94, 0.46],
            stem_preview: '看图列式计算',
            matched_bank_item: null,
          },
          {
            index: 2,
            label: '第2题',
            bbox: [0.06, 0.52, 0.94, 0.88],
            stem_preview: '一共有多少只小鸟？',
            matched_bank_item: null,
          },
        ],
        telemetry: { vlm_called: true, latency_ms: 920 },
      });

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: rectified\ndata: ${rectifiedFrame}\n\n`));
          controller.enqueue(encoder.encode(`event: box\ndata: ${box1Frame}\n\n`));
          controller.enqueue(encoder.encode(`event: done\ndata: ${doneFrame}\n\n`));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    };

    const eventOrder: string[] = [];
    let receivedRectImg = '';
    let receivedRectMeta: PageRectificationMeta | null = null;
    let partialCount = 0;

    const finalRes = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,OBLIQUE_RAW_PHOTO',
      fetchImpl: sseFetch,
      onRectified: (img, meta) => {
        eventOrder.push('rectified');
        receivedRectImg = img;
        receivedRectMeta = meta;
      },
      onPartialBoxes: (boxes) => {
        eventOrder.push(`box:${boxes.length}`);
        partialCount = boxes.length;
      },
      onFreshResult: () => {
        eventOrder.push('done');
      },
    });

    expect(eventOrder).toEqual(['rectified', 'box:1', 'done']);
    expect(receivedRectImg).toBe(rectifiedDataUrl);
    expect(receivedRectMeta).toEqual(rectMeta);
    expect(partialCount).toBe(1);
    expect(finalRes.status).toBe('OK');
    expect(finalRes.rectified_image_base64).toBe(rectifiedDataUrl);
    expect(finalRes.rectification).toEqual(rectMeta);
    expect(finalRes.problems).toHaveLength(2);
  });

  it('overrides Stage 0 event: rectified image when Stage 2.5 event: done provides a tighter rectified_image_base64', async () => {
    const encoder = new TextEncoder();
    const stage0Img = 'data:image/jpeg;base64,STAGE0_WIDE_SCREEN_RECTIFIED';
    const stage0Meta: PageRectificationMeta = {
      applied: true,
      method: 'docaligner_onnx',
      crop_area_ratio: 0.72,
    };
    const stage25Img = 'data:image/jpeg;base64,STAGE25_TIGHT_CONTENT_CROP';
    const stage25Meta: PageRectificationMeta = {
      applied: true,
      method: 'docaligner_onnx+content_crop',
      crop_area_ratio: 0.38,
      output_width: 820,
      output_height: 1100,
    };

    const sseFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              `event: rectified\ndata: ${JSON.stringify({
                rectified_image_base64: stage0Img,
                rectification: stage0Meta,
              })}\n\n`
            )
          );
          controller.enqueue(
            encoder.encode(
              `event: box\ndata: ${JSON.stringify({
                index: 1,
                label: '第1题',
                bbox: [0.05, 0.1, 0.95, 0.48],
                stem_preview: '看图填数',
                matched_bank_item: null,
              })}\n\n`
            )
          );
          controller.enqueue(
            encoder.encode(
              `event: done\ndata: ${JSON.stringify({
                status: 'OK',
                route_path: 'PAGE_DETECT_SSE_STAGE25',
                discarded: false,
                session_id: 'sess_stage25',
                client_id: body.client_id,
                client_seq_id: body.client_seq_id,
                rectified_image_base64: stage25Img,
                rectification: stage25Meta,
                problems: [
                  {
                    index: 1,
                    label: '第1题',
                    bbox: [0.04, 0.08, 0.96, 0.45],
                    stem_preview: '看图填数',
                    matched_bank_item: null,
                  },
                  {
                    index: 2,
                    label: '第2题',
                    bbox: [0.04, 0.52, 0.96, 0.92],
                    stem_preview: '圈一圈算一算',
                    matched_bank_item: null,
                  },
                ],
                telemetry: { vlm_called: true, latency_ms: 880 },
              })}\n\n`
            )
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    };

    let streamedRectImg = '';
    let freshFinalImg = '';
    const res = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,RAW_WIDE_MONITOR_PHOTO',
      fetchImpl: sseFetch,
      onRectified: (img) => {
        streamedRectImg = img;
      },
      onFreshResult: (fresh) => {
        freshFinalImg = fresh.rectified_image_base64 || '';
      },
    });

    // Stage 0 arrived first via `event: rectified`
    expect(streamedRectImg).toBe(stage0Img);
    // Stage 2.5 `event: done` cleanly overrode both image and metadata!
    expect(res.status).toBe('OK');
    expect(res.rectified_image_base64).toBe(stage25Img);
    expect(res.rectification).toEqual(stage25Meta);
    expect(freshFinalImg).toBe(stage25Img);
    expect(res.problems).toHaveLength(2);
  });

  it('forwards client_rectified and enhance_scan flags and parses rectification.enhanced from detect-page response', async () => {
    let sentBody: Record<string, unknown> = {};
    const res = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,CLIENT_RECTIFIED_PAGE',
      clientRectified: true,
      enhanceScan: true,
      fetchImpl: async (_url, init) => {
        sentBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            status: 'OK',
            route_path: 'PAGE_DETECT_ENHANCED',
            discarded: false,
            rectified_image_base64: 'data:image/jpeg;base64,ENHANCED_CRISP_PAGE',
            rectification: {
              applied: true,
              method: 'client_live_quad',
              enhanced: true,
            },
            problems: [
              {
                index: 1,
                label: '第1题',
                bbox: [0.05, 0.1, 0.95, 0.48],
                stem_preview: '看图列式',
                matched_bank_item: null,
              },
            ],
            telemetry: { vlm_called: false, latency_ms: 210 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    expect(sentBody.client_rectified).toBe(true);
    expect(sentBody.enhance_scan).toBe(true);
    expect(res.status).toBe('OK');
    expect(res.rectified_image_base64).toBe('data:image/jpeg;base64,ENHANCED_CRISP_PAGE');
    expect(res.rectification?.enhanced).toBe(true);
  });

  it('v3.1.12: forwards cleaned stem_hint with imageBase64 and keeps raw_text path untouched', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      sentBodies.push(body);
      return new Response(
        JSON.stringify({
          status: 'OK',
          route_path: 'V31_VISION_STEM',
          session_id: 'sess_v31_hint',
          client_seq_id: body.client_seq_id,
          title: '小数意义',
          stem_text: '1.11元是什么意思？',
          problem_family: 'UNIVERSAL_MATH_3D',
          params: { title: '小数意义', stem: '1.11元是什么意思？' },
          solution: {},
          telemetry: { vlm_called: true, latency_ms: 120 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    await solveScanViaCloud({
      imageBase64: 'data:image/jpeg;base64,CROPPED_BOX',
      stemHint: '3·秒开3D：1.11元是什么意思？ 1.11米呢？',
      fetchImpl: mockFetch,
    });
    await solveScanViaCloud({
      rawText: '小明有 12 个苹果，平均分给 3 人，每人几个？',
      stemHint: '3·秒开3D：不应附加到纯文字请求',
      fetchImpl: mockFetch,
    });

    expect(sentBodies[0].image_base64).toBe('data:image/jpeg;base64,CROPPED_BOX');
    expect(sentBodies[0].stem_hint).toBe('1.11元是什么意思？ 1.11米呢？');
    expect(sentBodies[0].raw_text).toBeUndefined();

    expect(sentBodies[1].raw_text).toBe('小明有 12 个苹果，平均分给 3 人，每人几个？');
    expect(sentBodies[1].stem_hint).toBeUndefined();
  });
});
