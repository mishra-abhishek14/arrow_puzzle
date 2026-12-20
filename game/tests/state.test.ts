import { describe, expect, it } from 'vitest';
import { defaultSave, parseSave } from '../src/state/save';
import {
  HINT_COST, activatePremium, claimDailyBonus, dailyBonus, isPremium, parSeconds, recordWin, spendHint,
  starsFor, twoStarSeconds,
} from '../src/state/economy';

describe('save data', () => {
  it('returns defaults for missing or corrupt data', () => {
    expect(parseSave(null).unlocked.normal).toBe(1);
    expect(parseSave('{not json').hints).toBe(3);
    expect(parseSave('[1,2]').player).toBeNull();
  });

  it('migrates a v1 save: keeps progress, gives 1 star per cleared level and 100 coins', () => {
    const s = parseSave(JSON.stringify({ v: 1, unlocked: 6, hints: 2, cleared: 5, sound: false, haptics: true }));
    expect(s.v).toBe(2);
    expect(s.unlocked).toEqual({ normal: 6, hard: 1 });
    expect(s.stars.normal).toEqual({ 1: 1, 2: 1, 3: 1, 4: 1, 5: 1 });
    expect(s.coins).toBe(100);
    expect(s.hints).toBe(2);
    expect(s.sound).toBe(false);
    expect(s.player).toBeNull(); // asks login/guest once after the update
  });

  it('round-trips a v2 save and drops invalid fields', () => {
    const d = defaultSave();
    d.player = { kind: 'guest', name: 'Guest 42' };
    d.coins = 77;
    d.unlocked.normal = 4;
    d.stars.normal = { 1: 3, 2: 2, 3: 1 };
    d.premiumUntil = 123;
    d.bonus = { last: '2026-12-07', streak: 3 };
    expect(parseSave(JSON.stringify(d))).toEqual(d);
    const bad = parseSave(JSON.stringify({ ...d, coins: -4, stars: { normal: { 1: 9, 2: 2, 50: 3 } }, bonus: { last: 'x', streak: 99 } }));
    expect(bad.coins).toBe(0);
    expect(bad.stars.normal).toEqual({ 2: 2 }); // 9 invalid, level 50 not unlocked
    expect(bad.bonus).toEqual({ last: null, streak: 7 });
  });
});

describe('stars', () => {
  it('awards 3/2/1 stars by time against the level target', () => {
    const par = parSeconds(20, 'normal');
    expect(starsFor(par, par)).toBe(3);
    expect(starsFor(par + 1, par)).toBe(2);
    expect(starsFor(twoStarSeconds(par), par)).toBe(2);
    expect(starsFor(twoStarSeconds(par) + 1, par)).toBe(1);
    expect(parSeconds(20, 'hard')).toBeGreaterThan(par);
  });

  it('records wins: unlocks next level, keeps best stars, pays coins only for new stars', () => {
    const s = defaultSave();
    expect(recordWin(s, 'normal', 1, 2).coins).toBe(20); // 10 first clear + 2*5
    expect(s.unlocked.normal).toBe(2);
    expect(recordWin(s, 'normal', 1, 1).coins).toBe(0);
    expect(s.stars.normal[1]).toBe(2);
    expect(recordWin(s, 'normal', 1, 3).coins).toBe(5);
    expect(s.stars.normal[1]).toBe(3);
    expect(s.unlocked.normal).toBe(2);
    expect(s.unlocked.hard).toBe(1);
  });
});

describe('daily bonus', () => {
  it('builds a streak on consecutive days, resets after a gap, loops after day 7', () => {
    const s = defaultSave();
    expect(claimDailyBonus(s, '2026-12-01', false)).toBe(20);
    expect(dailyBonus(s, '2026-12-01', false).available).toBe(false);
    expect(claimDailyBonus(s, '2026-12-01', false)).toBe(0);
    expect(claimDailyBonus(s, '2026-12-02', false)).toBe(30);
    expect(claimDailyBonus(s, '2026-12-04', false)).toBe(20); // missed a day
    for (const d of ['05', '06', '07', '08', '09', '10']) claimDailyBonus(s, `2026-12-${d}`, false);
    expect(s.bonus.streak).toBe(7);
    expect(dailyBonus(s, '2026-12-11', false).day).toBe(1);
  });

  it('continues across month ends and doubles for premium', () => {
    const s = defaultSave();
    claimDailyBonus(s, '2026-11-30', false);
    expect(dailyBonus(s, '2026-12-01', true)).toEqual({ available: true, day: 2, coins: 60 });
  });
});

describe('hints and premium', () => {
  it('uses free hints first, then coins, then refuses', () => {
    const s = defaultSave();
    s.hints = 1;
    s.coins = HINT_COST;
    expect(spendHint(s)).toBe('free');
    expect(spendHint(s)).toBe('coins');
    expect(s.coins).toBe(0);
    expect(spendHint(s)).toBe(false);
  });

  it('premium lasts 30 days and stacks', () => {
    const s = defaultSave();
    const now = Date.UTC(2026, 11, 7);
    expect(isPremium(s, now)).toBe(false);
    activatePremium(s, now);
    expect(isPremium(s, now + 29 * 864e5)).toBe(true);
    expect(isPremium(s, now + 31 * 864e5)).toBe(false);
    activatePremium(s, now);
    expect(isPremium(s, now + 59 * 864e5)).toBe(true);
    expect(s.hints).toBe(3 + 10);
  });
});
