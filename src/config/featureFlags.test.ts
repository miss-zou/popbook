import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PIPELINE,
  getPipeline,
  isUrlOverrideAllowed,
  parsePipeline,
  resolvePipeline,
} from './featureFlags';

describe('featureFlags: BIVVIA pipeline', () => {
  it('默认取值为 v1', () => {
    expect(DEFAULT_PIPELINE).toBe('v1');
    expect(resolvePipeline()).toBe('v1');
    expect(resolvePipeline({ env: {} })).toBe('v1');
  });

  it('解析合法取值，非法值返回 null', () => {
    expect(parsePipeline('v1')).toBe('v1');
    expect(parsePipeline(' V31 ')).toBe('v31');
    expect(parsePipeline('v2')).toBeNull();
    expect(parsePipeline('')).toBeNull();
    expect(parsePipeline(undefined)).toBeNull();
    expect(parsePipeline(31)).toBeNull();
  });

  it('读取 VITE_BIVVIA_PIPELINE，非法值回落 v1', () => {
    expect(resolvePipeline({ env: { VITE_BIVVIA_PIPELINE: 'v31' } })).toBe('v31');
    expect(resolvePipeline({ env: { VITE_BIVVIA_PIPELINE: 'v1' } })).toBe('v1');
    expect(resolvePipeline({ env: { VITE_BIVVIA_PIPELINE: 'v3' } })).toBe('v1');
  });

  it('URL 参数在生产构建中被忽略', () => {
    expect(resolvePipeline({ env: { DEV: false }, search: '?pipeline=v31' })).toBe('v1');
    expect(
      resolvePipeline({ env: { DEV: false, VITE_BIVVIA_PIPELINE: 'v31' }, search: '?pipeline=v1' })
    ).toBe('v31');
  });

  it('URL 参数仅在开发模式或显式本地预览开关下生效', () => {
    expect(isUrlOverrideAllowed({ DEV: true })).toBe(true);
    expect(isUrlOverrideAllowed({ VITE_BIVVIA_PIPELINE_URL_OVERRIDE: '1' })).toBe(true);
    expect(isUrlOverrideAllowed({ DEV: false })).toBe(false);
    expect(resolvePipeline({ env: { DEV: true }, search: '?pipeline=v31' })).toBe('v31');
    expect(
      resolvePipeline({ env: { DEV: true, VITE_BIVVIA_PIPELINE: 'v31' }, search: '?pipeline=v1' })
    ).toBe('v1');
    expect(
      resolvePipeline({ env: { VITE_BIVVIA_PIPELINE_URL_OVERRIDE: 'true' }, search: '?pipeline=v31' })
    ).toBe('v31');
    // 非法 URL 值不覆盖环境变量
    expect(
      resolvePipeline({ env: { DEV: true, VITE_BIVVIA_PIPELINE: 'v31' }, search: '?pipeline=bad' })
    ).toBe('v31');
  });

  it('getPipeline 在未配置时返回 v1', () => {
    vi.stubEnv('VITE_BIVVIA_PIPELINE', '');
    vi.stubEnv('VITE_BIVVIA_PIPELINE_URL_OVERRIDE', '');
    try {
      expect(getPipeline()).toBe('v1');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
