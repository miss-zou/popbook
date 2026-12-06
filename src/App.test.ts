import { describe, expect, it } from 'vitest';
import { sanitizeLegacy3dStem } from './App';

describe('V3.1 library stem cleanup', () => {
  it('removes historical 3D instructions while preserving the math question', () => {
    expect(sanitizeLegacy3dStem('小明有 5 棵树。（用 3D 动画演示每一步。）还要种几棵？'))
      .toBe('小明有 5 棵树。 还要种几棵？');
    expect(sanitizeLegacy3dStem('用3D展示。')).toBe('用3D展示。');
  });
});
