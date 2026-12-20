import type { Mode } from '../core/types';

const KEY = 'outbound.save';
export const SAVE_VERSION = 2;

export interface Player {
  kind: 'guest';
  name: string;
}

export interface SaveData {
  v: number;
  player: Player | null;
  coins: number;
  /** Free hints owned. When none are left, a hint costs coins. */
  hints: number;
  /** Highest level that may be opened, per mode. */
  unlocked: Record<Mode, number>;
  /** Best stars (1-3) per cleared level, per mode. */
  stars: Record<Mode, Record<number, number>>;
  cleared: number;
  /** Epoch ms until which Premium is active (0 = never had it). */
  premiumUntil: number;
  bonus: { last: string | null; streak: number };
  /** Whether the one-time welcome gift has been given. */
  welcomed: boolean;
  sound: boolean;
  haptics: boolean;
}

export const defaultSave = (): SaveData => ({
  v: SAVE_VERSION,
  player: null,
  coins: 0,
  hints: 3,
  unlocked: { normal: 1, hard: 1 },
  stars: { normal: {}, hard: {} },
  cleared: 0,
  premiumUntil: 0,
  bonus: { last: null, streak: 0 },
  welcomed: false,
  sound: true,
  haptics: true,
});

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const nat = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

function starsMap(v: unknown, maxLevel: number): Record<number, number> {
  const out: Record<number, number> = {};
  if (!isObj(v)) return out;
  for (const [k, s] of Object.entries(v)) {
    const lvl = Number(k);
    if (!Number.isInteger(lvl) || lvl < 1 || lvl >= maxLevel) continue;
    if (typeof s === 'number' && s >= 1 && s <= 3) out[lvl] = Math.floor(s);
  }
  return out;
}

/** Reads any stored version, migrates it to the current one and repairs invalid fields. */
export function parseSave(raw: string | null): SaveData {
  const d = defaultSave();
  if (!raw) return d;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return d;
  }
  if (!isObj(o)) return d;

  // v1 -> v2: one level track, no coins/stars/player. Cleared levels get 1 star.
  if (nat(o.v, 1) < 2) {
    const unlocked = Math.max(1, nat(o.unlocked, 1));
    const stars: Record<number, number> = {};
    for (let i = 1; i < unlocked; i++) stars[i] = 1;
    return {
      ...d,
      coins: 100,
      hints: nat(o.hints, d.hints),
      unlocked: { normal: unlocked, hard: 1 },
      stars: { normal: stars, hard: {} },
      cleared: nat(o.cleared, 0),
      welcomed: true, // the migration itself grants 100 coins
      sound: bool(o.sound, true),
      haptics: bool(o.haptics, true),
    };
  }

  const unlockedObj = isObj(o.unlocked) ? o.unlocked : {};
  const unlocked = {
    normal: Math.max(1, nat(unlockedObj.normal, 1)),
    hard: Math.max(1, nat(unlockedObj.hard, 1)),
  };
  const starsObj = isObj(o.stars) ? o.stars : {};
  const bonusObj = isObj(o.bonus) ? o.bonus : {};
  const playerObj = isObj(o.player) ? o.player : null;
  return {
    v: SAVE_VERSION,
    player:
      playerObj && playerObj.kind === 'guest' && typeof playerObj.name === 'string' && playerObj.name.length <= 40
        ? { kind: 'guest', name: playerObj.name }
        : null,
    coins: nat(o.coins, 0),
    hints: nat(o.hints, d.hints),
    unlocked,
    stars: { normal: starsMap(starsObj.normal, unlocked.normal), hard: starsMap(starsObj.hard, unlocked.hard) },
    cleared: nat(o.cleared, 0),
    premiumUntil: nat(o.premiumUntil, 0),
    bonus: {
      last: typeof bonusObj.last === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(bonusObj.last) ? bonusObj.last : null,
      streak: Math.min(7, nat(bonusObj.streak, 0)),
    },
    welcomed: bool(o.welcomed, false),
    sound: bool(o.sound, true),
    haptics: bool(o.haptics, true),
  };
}

export function loadSave(): SaveData {
  try {
    return parseSave(localStorage.getItem(KEY));
  } catch {
    return defaultSave();
  }
}

export function writeSave(data: SaveData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* storage unavailable: progress stays in memory for this session */
  }
}
