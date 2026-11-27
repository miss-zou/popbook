import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  applyCropDragDelta,
  computeCompressedDimensions,
  DEFAULT_SINGLE_PROBLEM_CROP,
  FULL_PAGE_CROP,
  OutOfScopeRecoveryCard,
  ProblemFeedbackPayload,
  RecognizedStemConfirmBanner,
  submitProblemFeedback,
} from './FamilyTrialLoop';

describe('FamilyTrialLoop — 端侧单题框选压缩与报错反馈闭环单测', () => {
  it('applyCropDragDelta clamps move & corner/edge resize strictly within [0, 1] and minimum size', () => {
    const movedOutRightBottom = applyCropDragDelta(
      DEFAULT_SINGLE_PROBLEM_CROP,
      'move',
      0.5,
      0.5
    );
    expect(movedOutRightBottom.x + movedOutRightBottom.w).toBeCloseTo(1, 4);
    expect(movedOutRightBottom.y + movedOutRightBottom.h).toBeCloseTo(1, 4);

    const movedOutTopLeft = applyCropDragDelta(
      DEFAULT_SINGLE_PROBLEM_CROP,
      'move',
      -0.8,
      -0.8
    );
    expect(movedOutTopLeft.x).toBe(0);
    expect(movedOutTopLeft.y).toBe(0);

    // Extreme inward drag on SE handle never collapses below minimum width/height
    const collapsedSE = applyCropDragDelta(
      DEFAULT_SINGLE_PROBLEM_CROP,
      'se',
      -0.95,
      -0.95
    );
    expect(collapsedSE.w).toBeGreaterThanOrEqual(0.18);
    expect(collapsedSE.h).toBeGreaterThanOrEqual(0.14);
    expect(collapsedSE.x).toBeCloseTo(DEFAULT_SINGLE_PROBLEM_CROP.x, 4);
    expect(collapsedSE.y).toBeCloseTo(DEFAULT_SINGLE_PROBLEM_CROP.y, 4);

    // NW handle clamps at (0, 0)
    const stretchedNW = applyCropDragDelta(
      DEFAULT_SINGLE_PROBLEM_CROP,
      'nw',
      -0.4,
      -0.4
    );
    expect(stretchedNW.x).toBe(0);
    expect(stretchedNW.y).toBe(0);
  });

  it('computeCompressedDimensions scales 4032x3024 camera crops to <= 1280px long edge without upscaling small crops', () => {
    const hiResLandscape = computeCompressedDimensions(4032, 3024, 1280);
    expect(hiResLandscape.width).toBe(1280);
    expect(hiResLandscape.height).toBe(960);

    const hiResPortrait = computeCompressedDimensions(2400, 3600, 1280);
    expect(hiResPortrait.height).toBe(1280);
    expect(hiResPortrait.width).toBe(853);

    const smallCrop = computeCompressedDimensions(640, 420, 1280);
    expect(smallCrop.width).toBe(640);
    expect(smallCrop.height).toBe(420);
    expect(smallCrop.scale).toBe(1);
  });

  it('submitProblemFeedback uses remote API when ok and falls back gracefully on network/404 failure', async () => {
    const samplePayload: ProblemFeedbackPayload = {
      problemId: 'spec_grid_fold_4col',
      problemTitle: '四列方格沿折线右折左重合判定',
      engineType: 'GRID_FOLD_2D3D',
      tutorMode: 'explain',
      stepIndex: 3,
      categories: ['题意认错', '讲解没看懂'],
      note: '折线位置识别偏左',
      createdAt: '2026-11-25T12:00:00.000Z',
    };

    const okFetch = vi.fn().mockResolvedValue({ ok: true }) as unknown as typeof fetch;
    const remoteRes = await submitProblemFeedback(samplePayload, okFetch);
    expect(remoteRes.channel).toBe('remote');
    expect(okFetch).toHaveBeenCalledTimes(1);

    const failFetch = vi
      .fn()
      .mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
    const fallbackRes = await submitProblemFeedback(samplePayload, failFetch);
    expect(fallbackRes.channel).toBe('local_fallback');
  });

  it('RecognizedStemConfirmBanner renders stem preview when provided and returns null when blank', () => {
    expect(RecognizedStemConfirmBanner({ stemText: '' })).toBeNull();
    expect(RecognizedStemConfirmBanner({ stemText: '   ' })).toBeNull();

    const rendered = RecognizedStemConfirmBanner({
      stemText: '有 5 个纽扣，掉了 1 个，还剩几个？',
    }) as React.ReactElement<{ children: unknown[] }>;
    expect(rendered).not.toBeNull();
    expect(JSON.stringify(rendered)).toContain('🔍 我读到的题目是：「');
    expect(JSON.stringify(rendered)).toContain('有 5 个纽扣，掉了 1 个，还剩几个？');
  });

  it('FULL_PAGE_CROP covers full [0,0,1,1] frame and OutOfScopeRecoveryCard renders pageMatch, error alert, visited badge, retake & manual crop actions', () => {
    expect(FULL_PAGE_CROP).toEqual({ x: 0, y: 0, w: 1, h: 1 });

    const pageHtml = renderToStaticMarkup(
      React.createElement(OutOfScopeRecoveryCard, {
        status: 'FUSED_OUT_OF_SCOPE',
        uiMessage: '已识别到北师大版 一年级上册 P26《动物乐园》整页共 2 道精做 3D 题！',
        pageMatch: {
          match_mode: 'TEXTBOOK_PAGE',
          book_id: '1A',
          grade: 1,
          semester: '上册',
          print_page: 26,
          unit_title: '第一单元',
          lesson_title: '动物乐园',
          page_label: '北师大版 一年级上册 P26《动物乐园》',
          matched_count: 2,
          items: [
            {
              id: 'bsdb_1a_p026_02',
              title: '比多少填符号',
              item_number: '1',
              stem_preview: '左图有4只兔子，3只猴子…',
              book_id: '1A',
              grade: 1,
              semester: '上册',
              print_page: 26,
              lesson_title: '动物乐园',
              matched: true,
              match_score: 0.78,
            },
            {
              id: 'bsdb_1a_p026_04',
              title: '填一填比较大小',
              item_number: '3',
              stem_preview: '在○里填上>、<或=…',
              book_id: '1A',
              grade: 1,
              semester: '上册',
              print_page: 26,
              lesson_title: '动物乐园',
              matched: true,
              match_score: 0.85,
            },
          ],
        },
        bankOpenError: '打开本题超时，请重试',
        visitedBankItemIds: ['bsdb_1a_p026_02'],
        canManualCrop: true,
        onManualCrop: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
        onSelectBankItem: () => {},
        onOpenRecommendedCourse: () => {},
        onSubmitText: () => {},
      })
    );
    expect(pageHtml).toContain('继续选做本页其他题目');
    expect(pageHtml).toContain('打开本题超时，请重试');
    expect(pageHtml).toContain('✓ 已看');
    expect(pageHtml).toContain('再拍一页');
    expect(pageHtml).toContain('相册换一张');
    expect(pageHtml).toContain('手动框选单题');

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(OutOfScopeRecoveryCard, {
        status: 'FUSED_OUT_OF_SCOPE',
        canManualCrop: true,
        onManualCrop: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
        onOpenRecommendedCourse: () => {},
        onSubmitText: () => {},
      })
    );
    expect(fallbackHtml).toContain('手动框选单题');
    expect(fallbackHtml).toContain('重拍一张');
    expect(fallbackHtml).toContain('相册换一张');
  });
});
