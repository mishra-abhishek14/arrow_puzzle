import type { Mode } from '../core/types';
import type { SaveData } from './save';

export const HINT_COST = 25;
export const HEART_REFILL_COST = 40;
export const WELCOME_COINS = 100;
export const PREMIUM_PRICE_INR = 49;
export const PREMIUM_DAYS = 30;
export const PREMIUM_BONUS_HINTS = 5;
export const DAILY_REWARDS = [20, 30, 40, 50, 60, 80, 150];

export const livesFor = (mode: Mode) => (mode === 'hard' ? 2 : 3);

/** Target time for 3 stars, in seconds. Scales with how many arrows the board has. */
export function parSeconds(arrowCount: number, mode: Mode): number {
  const per = mode === 'hard' ? 2.6 : 1.9;
  return Math.max(8, Math.ceil(arrowCount * per));
}

/** Time limit for 2 stars; anything slower earns 1 star. */
export const twoStarSeconds = (par: number) => Math.ceil(par * 1.8);

export function starsFor(seconds: number, par: number): 1 | 2 | 3 {
  if (seconds <= par) return 3;
  if (seconds <= twoStarSeconds(par)) return 2;
  return 1;
}

/** Coins for finishing a level: a clear bonus the first time, plus coins for every new star. */
export function winReward(prevStars: number, newStars: number): number {
  const first = prevStars === 0 ? 10 : 0;
  return first + Math.max(0, newStars - prevStars) * 5;
}

export const isPremium = (s: SaveData, now = Date.now()) => s.premiumUntil > now;

/** Local calendar date as YYYY-MM-DD. */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function previousDay(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d - 1));
}

export interface DailyBonus {
  available: boolean;
  /** 1-7: which day of the weekly streak today's claim is. */
  day: number;
  coins: number;
}

/** Today's bonus. The streak grows on consecutive days, resets after a missed day, and loops after day 7. */
export function dailyBonus(s: SaveData, today: string, premium: boolean): DailyBonus {
  if (s.bonus.last === today) {
    const day = Math.max(1, s.bonus.streak);
    return { available: false, day, coins: DAILY_REWARDS[day - 1] * (premium ? 2 : 1) };
  }
  const continues = s.bonus.last !== null && s.bonus.last === previousDay(today);
  const day = continues ? (s.bonus.streak % 7) + 1 : 1;
  return { available: true, day, coins: DAILY_REWARDS[day - 1] * (premium ? 2 : 1) };
}

export function claimDailyBonus(s: SaveData, today: string, premium: boolean): number {
  const b = dailyBonus(s, today, premium);
  if (!b.available) return 0;
  s.bonus = { last: today, streak: b.day };
  s.coins += b.coins;
  return b.coins;
}

/** Uses a free hint if one is left, otherwise pays coins. Returns false if neither is possible. */
export function spendHint(s: SaveData): 'free' | 'coins' | false {
  if (s.hints > 0) {
    s.hints--;
    return 'free';
  }
  if (s.coins >= HINT_COST) {
    s.coins -= HINT_COST;
    return 'coins';
  }
  return false;
}

/** Applies a (demo) Premium purchase: extends from today or from the current expiry. */
export function activatePremium(s: SaveData, now = Date.now()): void {
  const from = Math.max(now, s.premiumUntil);
  s.premiumUntil = from + PREMIUM_DAYS * 24 * 3600 * 1000;
  s.hints += PREMIUM_BONUS_HINTS;
}

/** Records a win; returns coins earned and whether the stars improved. */
export function recordWin(s: SaveData, mode: Mode, level: number, stars: number): { coins: number; prev: number } {
  const prev = s.stars[mode][level] ?? 0;
  const coins = winReward(prev, stars);
  if (stars > prev) s.stars[mode][level] = stars;
  if (level === s.unlocked[mode]) {
    s.unlocked[mode] = level + 1;
    s.cleared++;
  }
  s.coins += coins;
  return { coins, prev };
}
