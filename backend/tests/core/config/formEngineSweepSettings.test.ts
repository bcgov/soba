import { resolveFormEngineSweepSettings } from '../../../src/core/config/env';

describe('resolveFormEngineSweepSettings', () => {
  it('uses the defaults when nothing is set', () => {
    expect(resolveFormEngineSweepSettings({})).toEqual({
      intervalMs: 300_000,
      graceMs: 3_600_000,
      batch: 50,
    });
  });

  it('reads each setting from its variable, with 0 as an interval', () => {
    const settings = resolveFormEngineSweepSettings({
      FORM_ENGINE_SWEEP_INTERVAL_MS: '0',
      FORM_ENGINE_SWEEP_GRACE_MS: '900000',
      FORM_ENGINE_SWEEP_BATCH: '5',
    });
    expect(settings).toEqual({ intervalMs: 0, graceMs: 900_000, batch: 5 });
  });

  it.each([
    ['FORM_ENGINE_SWEEP_GRACE_MS', '899999'],
    ['FORM_ENGINE_SWEEP_INTERVAL_MS', '-1'],
    ['FORM_ENGINE_SWEEP_BATCH', '0'],
  ])('refuses %s=%s', (key, value) => {
    expect(() => resolveFormEngineSweepSettings({ [key]: value })).toThrow(`${key} must be`);
  });
});
