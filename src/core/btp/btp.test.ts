import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { btpCacheKey, loadVersionedLesson, validateBtpBundle, validateTrustedBtpBundle } from './index';

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const fixtureDir = resolve(root, 'contracts/btp_v3_1/fixtures');
const fixtureNames = readdirSync(fixtureDir).filter(name => name.endsWith('.json')).sort();
const vector = {
  problemHash: 'abc123', modelVersion: 'model-1', promptVersion: 'prompt-2',
  protocolVersion: 'btp.v3.1', validatorVersion: 'validator-7',
};
const digest = '9f523009ce7fd215d60a325a38aff4e87195b407b6c2d1d438dfe7e0bf57dd62';

describe('BTP V3.1 shared fixtures', () => {
  for (const name of fixtureNames) {
    it(name, () => {
      const fixture = JSON.parse(readFileSync(resolve(fixtureDir, name), 'utf8'));
      const result = validateBtpBundle(fixture.input);
      expect(result.valid).toBe(fixture.expected.valid);
      if (!result.valid) expect(result.errorCode).toBe(fixture.expected.errorCode);
      if (fixture.trusted) {
        const trusted = validateTrustedBtpBundle(fixture.input, () => true, fixture.trusted.nowMs);
        expect(trusted.valid).toBe(fixture.trusted.valid);
        if (!trusted.valid) expect(trusted.errorCode).toBe(fixture.trusted.errorCode);
      }
      if (result.valid) {
        const loaded = loadVersionedLesson(fixture.input);
        expect(loaded.valid).toBe(true);
        if (loaded.valid) {
          expect(loaded.lesson.kind).toBe('btp_v3_1');
          expect(loaded.lesson.runtimeClock).toBe('v31');
        }
      }
    });
  }
});

it('loads the historical V1 sample without changing its data', () => {
  const raw = readFileSync(resolve(root, 'public/av_lessons/chicken_rabbit_av_v1.json'), 'utf8');
  const parsed = JSON.parse(raw);
  const before = JSON.stringify(parsed);
  const result = loadVersionedLesson(parsed);
  expect(result.valid).toBe(true);
  if (result.valid && result.lesson.kind === 'v1_legacy') {
    expect(result.lesson.runtimeClock).toBe('v1');
    expect(result.lesson.v1Spec).toBe(parsed);
    expect(JSON.stringify(result.lesson.v1Spec)).toBe(before);
  }
  expect(validateBtpBundle(parsed)).toMatchObject({ valid: false, errorCode: 'MISSING_REQUIRED_FIELD' });
});

it('rejects a V1/V3.1 clock mixture at the adapter boundary', () => {
  const v1 = JSON.parse(readFileSync(resolve(root, 'public/av_lessons/chicken_rabbit_av_v1.json'), 'utf8'));
  v1.schemaVersion = 'btp.v3.1';
  expect(loadVersionedLesson(v1)).toMatchObject({ valid: false, errorCode: 'MIXED_RUNTIME_CLOCK' });
});

it('matches the Python SHA-256 cache-key vector', async () => {
  expect(await btpCacheKey(vector)).toBe(digest);
  await expect(btpCacheKey({ ...vector, validatorVersion: '' })).rejects.toThrow();
});

it('rejects a structurally valid signature when the trusted verifier rejects it', () => {
  const fixture = JSON.parse(readFileSync(resolve(fixtureDir, 'valid_tier1.json'), 'utf8'));
  expect(validateBtpBundle(fixture.input, () => false)).toMatchObject({
    valid: false, errorCode: 'INVALID_SIGNATURE',
  });
  expect(validateBtpBundle(fixture.input, () => { throw new Error('verifier unavailable'); })).toMatchObject({
    valid: false, errorCode: 'INVALID_SIGNATURE',
  });
});

const readFixture = (name: string) => JSON.parse(readFileSync(resolve(fixtureDir, name), 'utf8'));

describe('hardening: prototype keys, depth, surrogates, non-finite', () => {
  const base = () => readFixture('valid_tier1.json').input;
  for (const key of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'isPrototypeOf', 'prototype'])
    it(`rejects unknown key ${key} at every object level`, () => {
      for (const where of [[], ['sceneArtifact'], ['verifiedSolution', 'finalAnswer'], ['problemSpec', 'sourceImage', 'crop']]) {
        const input = base();
        let target = input;
        for (const part of where) target = target[part];
        Object.defineProperty(target, key, { value: { x: 1 }, enumerable: true, configurable: true, writable: true });
        expect(validateBtpBundle(input)).toMatchObject({ valid: false, errorCode: 'INVALID_FIELD_VALUE' });
      }
    });

  it('returns a deterministic error for extreme nesting instead of throwing', () => {
    for (const depth of [33, 400, 20000]) {
      const input = base();
      let node: Record<string, unknown> = { leaf: 1 };
      for (let i = 0; i < depth; i++) node = { child: node };
      input.sceneArtifact.sceneTree = node;
      expect(validateBtpBundle(input)).toMatchObject({ valid: false, errorCode: 'INVALID_FIELD_VALUE' });
      expect(validateTrustedBtpBundle(input, () => true, 1)).toMatchObject({ valid: false, errorCode: 'INVALID_FIELD_VALUE' });
    }
    const cyclic: Record<string, unknown> = base();
    cyclic.self = cyclic;
    expect(validateBtpBundle(cyclic)).toMatchObject({ valid: false, errorCode: 'INVALID_FIELD_VALUE' });
  });

  it('rejects non-finite numbers and lone surrogates with INVALID_FIELD_VALUE', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      const input = base();
      input.alignedAudio.sampleRate = bad;
      expect(validateBtpBundle(input)).toMatchObject({ valid: false, errorCode: 'INVALID_FIELD_VALUE' });
    }
    const input = base();
    input.problemSpec.statementText = 'a\ud800';
    expect(validateBtpBundle(input)).toMatchObject({ valid: false, errorCode: 'INVALID_FIELD_VALUE' });
  });

  it('rejects trailing newline on hash and signature patterns', () => {
    const hash = base();
    hash.verifiedSolution.solutionHash += '\n';
    expect(validateBtpBundle(hash)).toMatchObject({ valid: false, errorCode: 'INVALID_FIELD_VALUE' });
    const sig = base();
    sig.approvedArtifact.signature += '\n';
    expect(validateBtpBundle(sig)).toMatchObject({ valid: false, errorCode: 'INVALID_SIGNATURE' });
  });

  it('cache key rejects lone surrogates', async () => {
    await expect(btpCacheKey({ ...vector, modelVersion: 'm\ud800' })).rejects.toThrow();
  });

  it('adapter returns UNKNOWN_SCHEMA_VERSION for unknown legacy version', () => {
    for (const version of ['av_v2', 'AV_V1', 3, null])
      expect(loadVersionedLesson({ version })).toMatchObject({ valid: false, errorCode: 'UNKNOWN_SCHEMA_VERSION' });
  });
});

describe('validateTrustedBtpBundle (production gate)', () => {
  const input = () => readFixture('valid_tier1.json').input;
  it('requires a verifier that returns exactly true', () => {
    expect(validateTrustedBtpBundle(input(), undefined, 1)).toMatchObject({ valid: false, errorCode: 'INVALID_SIGNATURE' });
    expect(validateTrustedBtpBundle(input(), () => false, 1)).toMatchObject({ valid: false, errorCode: 'INVALID_SIGNATURE' });
    expect(validateTrustedBtpBundle(input(), (() => 1) as unknown as () => boolean, 1))
      .toMatchObject({ valid: false, errorCode: 'INVALID_SIGNATURE' });
    expect(validateTrustedBtpBundle(input(), () => { throw new Error('down'); }, 1))
      .toMatchObject({ valid: false, errorCode: 'INVALID_SIGNATURE' });
    expect(validateTrustedBtpBundle(input(), () => true, 1)).toMatchObject({ valid: true });
  });
  it('is stricter than the shape layer', () => {
    const rejected = input();
    rejected.verifiedSolution.status = 'rejected';
    expect(validateBtpBundle(rejected)).toMatchObject({ valid: true });
    expect(validateTrustedBtpBundle(rejected, () => true, 1)).toMatchObject({ errorCode: 'SOLUTION_NOT_VERIFIED' });
    expect(validateTrustedBtpBundle(input(), () => true, 4102444800000)).toMatchObject({ errorCode: 'ARTIFACT_EXPIRED' });
    expect(validateTrustedBtpBundle(input(), () => true, Number.NaN)).toMatchObject({ errorCode: 'ARTIFACT_EXPIRED' });
  });
});
