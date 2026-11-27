import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildPaddedCropRectFromBbox,
  computeBoxZIndexMap,
  getDetectedProblemKey,
  isDetectedProblemVisited,
  PageProblemBoxOverlay,
  resolvePageOverlayDisplayState,
} from './PageProblemBoxOverlay';
import {
  DetectedPageProblemBox,
  detectPageProblemsViaCloud,
  resetApiClientStateForTest,
} from '../core/apiClient';

const SAMPLE_PROBLEMS: DetectedPageProblemBox[] = [
  {
    index: 1,
    label: '第 1 题',
    bbox: [0.05, 0.12, 0.95, 0.38],
    stem_preview: '左图有 4 只兔子，3 只猴子，比一比谁多谁少？',
    matched_bank_item: {
      id: 'bsdb_1a_p026_02',
      title: '比多少填符号',
      item_number: '1',
      grade: '一年级',
      semester: '上册',
      print_page: 26,
      lesson_title: '动物乐园',
      match_score: 0.92,
    },
  },
  {
    index: 2,
    label: '第 2 题',
    bbox: [0.08, 0.42, 0.92, 0.66],
    stem_preview: '小明买 3 支铅笔花了 12 元，买 7 支同样的铅笔需要多少元？',
    matched_bank_item: null,
  },
  {
    index: 3,
    label: '第 3 题',
    bbox: [0.1, 0.7, 0.5, 0.88],
    stem_preview: '在○里填上 >、< 或 =',
    matched_bank_item: {
      id: 'bsdb_1a_p026_04',
      title: '填一填比较大小',
      item_number: '3',
      grade: '一年级',
      semester: '上册',
      print_page: 26,
      lesson_title: '动物乐园',
      match_score: 0.88,
    },
  },
];

describe('PageProblemBoxOverlay — 作业帮式整页拍照原图画框点选单测', () => {
  beforeEach(() => {
    resetApiClientStateForTest();
  });

  it('renders multi-problem overlay boxes with percentage positioning, bank/live/visited badges, error banner, and manual crop action', () => {
    const html = renderToStaticMarkup(
      React.createElement(PageProblemBoxOverlay, {
        imageUrl: 'data:image/jpeg;base64,TEST_PAGE_IMG',
        problems: SAMPLE_PROBLEMS,
        pageLabel: '北师大版 一年级上册 P26《动物乐园》',
        visitedKeys: [getDetectedProblemKey(SAMPLE_PROBLEMS[2])],
        solvingIndex: null,
        errorMessage: '第 2 题网络超时，请重新点击该框或选择其他题目。',
        canManualCrop: true,
        onSelectProblem: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
        onManualCrop: () => {},
      })
    );

    // Top status bar & textbook badge
    expect(html).toContain('🔍 共识别出 3 道题 · 点击照片中任意题框立即 3D 讲解');
    expect(html).toContain('📚 北师大版 一年级上册 P26《动物乐园》');
    expect(html).toContain('✓ 已看 1/3');

    // Original photo uses width:100%; height:auto; display:block for zero-offset overlay alignment
    expect(html).toContain('data:image/jpeg;base64,TEST_PAGE_IMG');
    expect(html).toContain('width:100%;height:auto;display:block');

    // Percentage coordinates of boxes
    expect(html).toContain('left:5%;top:12%;width:90%;height:26%');
    expect(html).toContain('left:8%;top:42%;width:84%;height:24%');
    expect(html).toContain('left:10%;top:70%;width:40%;height:18%');

    // Distinct visual badges for bank hit, live 3D, and visited
    expect(html).toContain('1 · 秒开3D');
    expect(html).toContain('2 · 点此讲');
    expect(html).toContain('3 ✓已看');
    expect(html).toContain('#059669');
    expect(html).toContain('#2563eb');

    // Synchronized quick problem list below photo
    expect(html).toContain('①');
    expect(html).toContain('比多少填符号');
    expect(html).toContain('秒开 3D');
    expect(html).toContain('②');
    expect(html).toContain('实时讲解');
    expect(html).toContain('③');
    expect(html).toContain('✓ 已看');

    // Non-destructive error banner & bottom quick actions
    expect(html).toContain('role="alert"');
    expect(html).toContain('第 2 题网络超时，请重新点击该框或选择其他题目。');
    expect(html).toContain('📷 再拍一页');
    expect(html).toContain('🖼️ 相册换一张');
    expect(html).toContain('✂️ 框不准？手动框选');
  });

  it('renders pulsing highlight & centered loading overlay when a problem box is actively solving', () => {
    const html = renderToStaticMarkup(
      React.createElement(PageProblemBoxOverlay, {
        imageUrl: 'data:image/jpeg;base64,TEST_PAGE_IMG',
        problems: SAMPLE_PROBLEMS,
        visitedKeys: [],
        solvingIndex: 2,
        errorMessage: null,
        canManualCrop: true,
        onSelectProblem: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
        onManualCrop: () => {},
      })
    );

    expect(html).toContain('pb-box-solving');
    expect(html).toContain('⏳ 打开中…');
    expect(html).toContain('正在为第 2 题生成专属 3D 讲解…');
  });

  it('renders progressive streaming state when isScanningMore is true with scan laser, pop-in animation, and tap lock', () => {
    const partialTwo = SAMPLE_PROBLEMS.slice(0, 2).map((p) => ({
      ...p,
      matched_bank_item: null,
    }));

    const html = renderToStaticMarkup(
      React.createElement(PageProblemBoxOverlay, {
        imageUrl: 'data:image/jpeg;base64,TEST_PAGE_IMG',
        problems: partialTwo,
        visitedKeys: [],
        solvingIndex: null,
        isScanningMore: true,
        errorMessage: null,
        canManualCrop: true,
        onSelectProblem: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
        onManualCrop: () => {},
      })
    );

    // Live progressive status bar & delicate scan laser over original photo
    expect(html).toContain('✨ 已定位 2 道题，正在同步匹配精做 3D 库…');
    expect(html).toContain('data-testid="page-box-scan-laser"');
    expect(html).toContain('pb-scan-laser');

    // Pop-in animation class + syncing badge + disabled tap lock on boxes & quick rows
    expect(html).toContain('pb-box-pop');
    expect(html).toContain('data-box-kind="syncing"');
    expect(html).toContain('1 · 同步中…');
    expect(html).toContain('2 · 同步中…');
    expect(html).not.toContain('1 · 秒开3D');
    expect(html).not.toContain('2 · 点此讲');

    // Every problem box button and quick-list button is locked (`disabled=""`) during streaming
    const disabledCount = (html.match(/disabled=""/g) || []).length;
    expect(disabledCount).toBe(4); // 2 overlay box buttons + 2 quick-row buttons

    // Bottom retake/album/manual-crop escape actions remain enabled
    expect(html).toContain('📷 再拍一页');
    expect(html).toContain('🖼️ 相册换一张');
    expect(html).toContain('✂️ 框不准？手动框选');
  });

  it('renders emerald rectification badge and hides/restores problem boxes when toggling between rectified view and original photo comparison', () => {
    const rectifiedUrl = 'data:image/jpeg;base64,RECTIFIED_FLAT_PAGE';
    const originalUrl = 'data:image/jpeg;base64,ORIGINAL_OBLIQUE_PAGE';
    const quadRectMeta = {
      applied: true,
      method: 'docaligner_onnx',
      crop_area_ratio: 0.64,
    };
    const deskewRectMeta = {
      applied: true,
      method: 'opencv_deskew',
      skew_angle_deg: -4.2,
    };

    // 1) Pure state transition test: rectified (boxes visible) -> original compare (boxes hidden) -> back to rectified (boxes restored)
    const stateRectified = resolvePageOverlayDisplayState({
      imageUrl: rectifiedUrl,
      originalImageUrl: originalUrl,
      rectification: quadRectMeta,
      showOriginalCompare: false,
    });
    expect(stateRectified.isRectificationApplied).toBe(true);
    expect(stateRectified.rectificationBadgeText).toBe('✨ 已自动裁剪并矫正视角');
    expect(stateRectified.canCompareOriginal).toBe(true);
    expect(stateRectified.displayedImageUrl).toBe(rectifiedUrl);
    expect(stateRectified.showProblemBoxes).toBe(true);
    expect(stateRectified.toggleButtonLabel).toBe('🖼️ 对比原图');

    const stateOriginal = resolvePageOverlayDisplayState({
      imageUrl: rectifiedUrl,
      originalImageUrl: originalUrl,
      rectification: quadRectMeta,
      showOriginalCompare: true,
    });
    expect(stateOriginal.isViewingOriginal).toBe(true);
    expect(stateOriginal.displayedImageUrl).toBe(originalUrl);
    expect(stateOriginal.showProblemBoxes).toBe(false);
    expect(stateOriginal.toggleButtonLabel).toBe('✨ 切回矫正图');

    const stateDeskew = resolvePageOverlayDisplayState({
      imageUrl: rectifiedUrl,
      originalImageUrl: originalUrl,
      rectification: deskewRectMeta,
      showOriginalCompare: false,
    });
    expect(stateDeskew.rectificationBadgeText).toBe('✨ 已智能拉直倾斜页面');

    // 2) Rendered markup in default rectified view: shows badge, compare button, rectified image, and clickable boxes
    const rectifiedHtml = renderToStaticMarkup(
      React.createElement(PageProblemBoxOverlay, {
        imageUrl: rectifiedUrl,
        originalImageUrl: originalUrl,
        rectification: quadRectMeta,
        problems: SAMPLE_PROBLEMS,
        visitedKeys: [],
        solvingIndex: null,
        onSelectProblem: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
      })
    );
    expect(rectifiedHtml).toContain('data-testid="page-rectified-badge"');
    expect(rectifiedHtml).toContain('✨ 已自动裁剪并矫正视角');
    expect(rectifiedHtml).toContain('data-testid="toggle-original-compare-btn"');
    expect(rectifiedHtml).toContain('🖼️ 对比原图');
    expect(rectifiedHtml).toContain(rectifiedUrl);
    expect(rectifiedHtml).toContain('data-problem-index="1"');
    expect(rectifiedHtml).toContain('data-problem-index="2"');
    expect(rectifiedHtml).not.toContain('data-testid="original-compare-banner"');

    // 3) Rendered markup when toggled to original-photo compare mode: shows original photo + banner, hides all boxes
    const originalCompareHtml = renderToStaticMarkup(
      React.createElement(PageProblemBoxOverlay, {
        imageUrl: rectifiedUrl,
        originalImageUrl: originalUrl,
        rectification: quadRectMeta,
        initialCompareOriginal: true,
        problems: SAMPLE_PROBLEMS,
        visitedKeys: [],
        solvingIndex: null,
        onSelectProblem: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
      })
    );
    expect(originalCompareHtml).toContain('✨ 已自动裁剪并矫正视角');
    expect(originalCompareHtml).toContain('✨ 切回矫正图');
    expect(originalCompareHtml).toContain(originalUrl);
    expect(originalCompareHtml).toContain('data-testid="original-compare-banner"');
    expect(originalCompareHtml).toContain('原图对比模式 · 切回矫正图即可点选题框');
    expect(originalCompareHtml).not.toContain('data-problem-index="1"');
    expect(originalCompareHtml).not.toContain('data-problem-index="2"');

    // 4) Deskew-only & Stage 2.5 smart content / inner-page rectification badge copy
    const deskewHtml = renderToStaticMarkup(
      React.createElement(PageProblemBoxOverlay, {
        imageUrl: rectifiedUrl,
        originalImageUrl: originalUrl,
        rectification: deskewRectMeta,
        problems: SAMPLE_PROBLEMS,
        visitedKeys: [],
        solvingIndex: null,
        onSelectProblem: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
      })
    );
    expect(deskewHtml).toContain('✨ 已智能拉直倾斜页面');

    expect(
      resolvePageOverlayDisplayState({
        imageUrl: rectifiedUrl,
        originalImageUrl: originalUrl,
        rectification: { applied: true, method: 'smart_content_crop' },
        showOriginalCompare: false,
      }).rectificationBadgeText
    ).toBe('✨ 已智能裁剪出题页');

    expect(
      resolvePageOverlayDisplayState({
        imageUrl: rectifiedUrl,
        originalImageUrl: originalUrl,
        rectification: { applied: true, method: 'docaligner_onnx+content_crop' },
        showOriginalCompare: false,
      }).rectificationBadgeText
    ).toBe('✨ 已自动裁剪并矫正题页');

    expect(
      resolvePageOverlayDisplayState({
        imageUrl: rectifiedUrl,
        originalImageUrl: originalUrl,
        rectification: { applied: true, method: 'opencv_inner_page' },
        showOriginalCompare: false,
      }).rectificationBadgeText
    ).toBe('✨ 已自动裁剪并矫正题页');

    // 5) Server scan enhancement (`enhanced: true`) upgrades badge copy and renders smooth image fade
    const enhancedHtml = renderToStaticMarkup(
      React.createElement(PageProblemBoxOverlay, {
        imageUrl: rectifiedUrl,
        originalImageUrl: originalUrl,
        rectification: { applied: true, method: 'client_live_quad', enhanced: true },
        problems: SAMPLE_PROBLEMS,
        visitedKeys: [],
        solvingIndex: null,
        onSelectProblem: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
      })
    );
    expect(enhancedHtml).toContain('✨ 已智能矫正并增强清晰度');
    expect(enhancedHtml).toContain('pb-image-fade');
  });

  it('orders zIndex so smaller boxes sit above larger boxes and actively solving box stays on top', () => {
    // Problem 1 area = 0.90 * 0.26 = 0.234 (largest)
    // Problem 2 area = 0.84 * 0.24 = 0.2016 (medium)
    // Problem 3 area = 0.40 * 0.18 = 0.072 (smallest)
    const normalOrder = computeBoxZIndexMap(SAMPLE_PROBLEMS, null);
    expect(normalOrder.get(3)!).toBeGreaterThan(normalOrder.get(2)!);
    expect(normalOrder.get(2)!).toBeGreaterThan(normalOrder.get(1)!);

    const solvingOrder = computeBoxZIndexMap(SAMPLE_PROBLEMS, 1);
    expect(solvingOrder.get(1)).toBe(100);
    expect(solvingOrder.get(1)!).toBeGreaterThan(solvingOrder.get(3)!);

    // Visited helper accepts both key formats and raw bank id / index
    expect(isDetectedProblemVisited(SAMPLE_PROBLEMS[0], ['bank:bsdb_1a_p026_02'])).toBe(true);
    expect(isDetectedProblemVisited(SAMPLE_PROBLEMS[0], ['bsdb_1a_p026_02'])).toBe(true);
    expect(isDetectedProblemVisited(SAMPLE_PROBLEMS[1], ['box:2'])).toBe(true);
    expect(isDetectedProblemVisited(SAMPLE_PROBLEMS[1], ['2'])).toBe(true);
    expect(isDetectedProblemVisited(SAMPLE_PROBLEMS[1], ['box:1'])).toBe(false);
  });

  it('buildPaddedCropRectFromBbox adds 2.5% safety margin and clamps strictly to [0, 1]', () => {
    const inner = buildPaddedCropRectFromBbox([0.1, 0.2, 0.8, 0.6], 0.025);
    expect(inner.x).toBeCloseTo(0.075, 4);
    expect(inner.y).toBeCloseTo(0.175, 4);
    expect(inner.w).toBeCloseTo(0.75, 4);
    expect(inner.h).toBeCloseTo(0.45, 4);

    // Edge box flush against borders never escapes [0, 1]
    const edge = buildPaddedCropRectFromBbox([0.0, 0.01, 0.99, 1.0], 0.025);
    expect(edge.x).toBe(0);
    expect(edge.y).toBe(0);
    expect(edge.x + edge.w).toBeLessThanOrEqual(1);
    expect(edge.y + edge.h).toBeLessThanOrEqual(1);
  });

  it('detectPageProblemsViaCloud parses /api/v1/scan/detect-page JSON fallback, guards stale races, and handles 404/network errors', async () => {
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const okFetch: typeof fetch = async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers || {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          status: 'OK',
          route_path: 'PAGE_DETECT_VLM',
          discarded: false,
          session_id: 'sess_page_01',
          client_id: capturedBody.client_id,
          client_seq_id: capturedBody.client_seq_id,
          page_label: '北师大版 一年级上册 P26《动物乐园》',
          ui_message: '已定位本页 2 道题',
          problems: [
            {
              index: 1,
              label: '第 1 题',
              bbox: [-0.05, 0.1, 1.08, 0.45],
              stem_preview: '左图有 4 只兔子',
              matched_bank_item: {
                id: 'bsdb_1a_p026_02',
                title: '比多少填符号',
                grade: 1,
                print_page: 26,
              },
            },
            {
              index: 2,
              label: '第 2 题',
              bbox: [0.06, 0.5, 0.94, 0.88],
              stem_preview: '新题测试',
              matched_bank_item: null,
            },
          ],
          telemetry: {
            vlm_called: true,
            vlm_provider: 'qwen_vl',
            latency_ms: 1420,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const freshSpy = vi.fn();
    const res = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,ABC123',
      fetchImpl: okFetch,
      onFreshResult: freshSpy,
    });

    // Default stream-enabled request targets ?stream=1 with Accept SSE+JSON while gracefully parsing JSON responses
    expect(capturedUrl).toBe('/api/v1/scan/detect-page?stream=1');
    expect(capturedHeaders.Accept).toBe('text/event-stream, application/json');
    expect(capturedBody.stream).toBe(true);
    expect(capturedBody.image_base64).toBe('data:image/jpeg;base64,ABC123');
    expect(typeof capturedBody.client_id).toBe('string');
    expect(capturedBody.client_seq_id).toBe(1);

    expect(res.status).toBe('OK');
    expect(res.discarded).toBe(false);
    expect(res.page_label).toBe('北师大版 一年级上册 P26《动物乐园》');
    expect(res.problems).toHaveLength(2);
    // Out-of-bounds bbox values are safely clamped to [0, 1]
    expect(res.problems[0].bbox).toEqual([0, 0.1, 1, 0.45]);
    expect(res.problems[0].matched_bank_item?.id).toBe('bsdb_1a_p026_02');
    expect(res.problems[0].matched_bank_item?.grade).toBe('1');
    expect(res.problems[1].matched_bank_item).toBeNull();
    expect(freshSpy).toHaveBeenCalledTimes(1);

    // Explicit enableStream: false uses legacy non-stream URL without stream: true
    await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,LEGACY',
      enableStream: false,
      fetchImpl: okFetch,
    });
    expect(capturedUrl).toBe('/api/v1/scan/detect-page');
    expect(capturedBody.stream).toBeUndefined();

    // Out-of-order race guard: slow first request superseded by fast second request -> STALE_DISCARDED
    let releaseSlow!: () => void;
    const slowFetch: typeof fetch = () =>
      new Promise<Response>((resolve) => {
        releaseSlow = () =>
          resolve(
            new Response(
              JSON.stringify({
                status: 'OK',
                route_path: 'PAGE_DETECT_VLM',
                discarded: false,
                problems: [],
                telemetry: { latency_ms: 500 },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
          );
      });

    const staleSpy = vi.fn();
    const slowPromise = detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,OLD',
      fetchImpl: slowFetch,
      onFreshResult: staleSpy,
    });
    const fastRes = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,NEW',
      fetchImpl: okFetch,
    });
    expect(fastRes.status).toBe('OK');
    releaseSlow();
    const slowRes = await slowPromise;
    expect(slowRes.status).toBe('STALE_DISCARDED');
    expect(slowRes.discarded).toBe(true);
    expect(slowRes.problems).toEqual([]);
    expect(staleSpy).not.toHaveBeenCalled();

    // 404 legacy backend compatibility
    const notFoundFetch: typeof fetch = async () => new Response('Not Found', { status: 404 });
    const notFoundRes = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,IMG',
      fetchImpl: notFoundFetch,
    });
    expect(notFoundRes.status).toBe('ERROR');
    expect(notFoundRes.route_path).toBe('DETECT_PAGE_NOT_FOUND');
    expect(notFoundRes.problems).toEqual([]);

    // Network failure returns ERROR + VLM_NETWORK_ERROR + problems: []
    const failFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const netErrRes = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,IMG',
      fetchImpl: failFetch,
    });
    expect(netErrRes.status).toBe('ERROR');
    expect(netErrRes.route_path).toBe('VLM_NETWORK_ERROR');
    expect(netErrRes.problems).toEqual([]);
  });

  it('detectPageProblemsViaCloud incrementally parses text/event-stream box + done events and cancels stale streams', async () => {
    const encoder = new TextEncoder();

    // 1) Progressive SSE delivery: 2 incremental `event: box` frames (including split-chunk framing) + 1 final `event: done`
    const sseFetch: typeof fetch = async (url, init) => {
      expect(String(url)).toBe('/api/v1/scan/detect-page?stream=1');
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      expect(body.stream).toBe(true);

      const box1 = JSON.stringify({
        index: 1,
        label: '第1题',
        bbox: [-0.02, 0.1, 0.96, 0.42],
        stem_preview: '左图有 4 只兔子',
        matched_bank_item: null,
      });
      const box2 = JSON.stringify({
        index: 2,
        label: '第2题',
        bbox: [0.06, 0.48, 0.94, 0.86],
        stem_preview: '买 7 支铅笔要多少元？',
        matched_bank_item: null,
      });
      const doneData = JSON.stringify({
        status: 'OK',
        route_path: 'PAGE_DETECT_SSE_STREAM',
        discarded: false,
        session_id: 'sess_sse_01',
        client_id: body.client_id,
        client_seq_id: body.client_seq_id,
        page_label: '北师大版 一年级上册 P26《动物乐园》',
        ui_message: '已定位本页 2 道题并匹配精做库',
        problems: [
          {
            index: 1,
            label: '第1题',
            bbox: [0, 0.1, 0.96, 0.42],
            stem_preview: '左图有 4 只兔子',
            matched_bank_item: {
              id: 'bsdb_1a_p026_02',
              title: '比多少填符号',
              grade: 1,
              print_page: 26,
            },
          },
          {
            index: 2,
            label: '第2题',
            bbox: [0.06, 0.48, 0.94, 0.86],
            stem_preview: '买 7 支铅笔要多少元？',
            matched_bank_item: null,
          },
        ],
        telemetry: { vlm_called: true, vlm_provider: 'qwen_vl', latency_ms: 1180 },
      });

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          // Heartbeat comment + split first box across 2 chunks to verify incremental framing
          controller.enqueue(encoder.encode(`: keepalive\n\nevent: box\ndata: ${box1.slice(0, 24)}`));
          controller.enqueue(encoder.encode(`${box1.slice(24)}\n\n`));
          controller.enqueue(encoder.encode(`event: box\ndata: ${box2}\n\n`));
          controller.enqueue(encoder.encode(`event: done\ndata: ${doneData}\n\n`));
          controller.close();
        },
      });

      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    };

    const partialSnapshots: DetectedPageProblemBox[][] = [];
    const freshSpy = vi.fn();

    const finalRes = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,SSE_IMG',
      fetchImpl: sseFetch,
      onPartialBoxes: (boxes) => {
        partialSnapshots.push(boxes);
      },
      onFreshResult: freshSpy,
    });

    // onPartialBoxes fired twice progressively (1 box -> 2 boxes), with clamped bbox
    expect(partialSnapshots).toHaveLength(2);
    expect(partialSnapshots[0]).toHaveLength(1);
    expect(partialSnapshots[0][0].index).toBe(1);
    expect(partialSnapshots[0][0].bbox).toEqual([0, 0.1, 0.96, 0.42]);
    expect(partialSnapshots[0][0].matched_bank_item).toBeNull();

    expect(partialSnapshots[1]).toHaveLength(2);
    expect(partialSnapshots[1][1].index).toBe(2);
    expect(partialSnapshots[1][1].bbox).toEqual([0.06, 0.48, 0.94, 0.86]);

    // Final merged result from `event: done` carries page_label + matched_bank_item
    expect(finalRes.status).toBe('OK');
    expect(finalRes.route_path).toBe('PAGE_DETECT_SSE_STREAM');
    expect(finalRes.page_label).toBe('北师大版 一年级上册 P26《动物乐园》');
    expect(finalRes.problems).toHaveLength(2);
    expect(finalRes.problems[0].matched_bank_item?.id).toBe('bsdb_1a_p026_02');
    expect(finalRes.problems[1].matched_bank_item).toBeNull();
    expect(freshSpy).toHaveBeenCalledTimes(1);

    // 2) Stale client_seq_id race during active SSE stream: cancels reader and discards remaining frames
    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    let streamCancelled = false;

    const staleSseFetch: typeof fetch = async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
          // Immediately deliver box 1 while this stream is still the latest request
          controller.enqueue(
            encoder.encode(
              `event: box\ndata: ${JSON.stringify({
                index: 1,
                label: '旧流第1题',
                bbox: [0.05, 0.1, 0.9, 0.4],
                stem_preview: 'old box 1',
              })}\n\n`
            )
          );
        },
        cancel() {
          streamCancelled = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    let resolveFirstBoxSeen!: () => void;
    const firstBoxSeen = new Promise<void>((r) => {
      resolveFirstBoxSeen = r;
    });
    const stalePartialSpy = vi.fn(() => {
      resolveFirstBoxSeen();
    });
    const staleFreshSpy = vi.fn();

    const staleStreamPromise = detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,OLD_STREAM',
      fetchImpl: staleSseFetch,
      onPartialBoxes: stalePartialSpy,
      onFreshResult: staleFreshSpy,
    });

    // Wait until box 1 from the first stream has been delivered
    await firstBoxSeen;
    expect(stalePartialSpy).toHaveBeenCalledTimes(1);

    // Now supersede with a newer request (increments latestClientSeqId)
    const newerRes = await detectPageProblemsViaCloud({
      imageBase64: 'data:image/jpeg;base64,NEWER_REQ',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            status: 'OK',
            route_path: 'PAGE_DETECT_FAST',
            discarded: false,
            problems: [],
            telemetry: { latency_ms: 120 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    expect(newerRes.status).toBe('OK');

    // Push a second box into the now-stale stream -> must cancel reader & discard immediately
    streamController.enqueue(
      encoder.encode(
        `event: box\ndata: ${JSON.stringify({
          index: 2,
          label: '旧流第2题',
          bbox: [0.05, 0.5, 0.9, 0.8],
          stem_preview: 'should be discarded',
        })}\n\n`
      )
    );

    const staleResult = await staleStreamPromise;
    expect(streamCancelled).toBe(true);
    expect(staleResult.status).toBe('STALE_DISCARDED');
    expect(staleResult.discarded).toBe(true);
    expect(staleResult.problems).toEqual([]);
    expect(stalePartialSpy).toHaveBeenCalledTimes(1); // Never invoked again after superseded
    expect(staleFreshSpy).not.toHaveBeenCalled();
  });
});
