import { Rng } from '../core/rng';
import { Arrow, Cell, DX, DY, Dir, Level, Mode } from '../core/types';

export const PALETTE_SIZE = 6;

export interface Difficulty {
  width: number;
  height: number;
  minLen: number;
  maxLen: number;
  /** Chance the body keeps going straight, giving longer straight arrows. */
  straightBias: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Difficulty curve: boards grow and arrows get longer and twistier as levels progress. */
export function difficultyFor(levelIndex: number, mode: Mode = 'normal'): Difficulty {
  const i = Math.max(1, Math.floor(levelIndex));
  if (mode === 'hard') {
    // Hard: big boards from the start, long snaking arrows, fewer straight runs.
    const width = clamp(6 + Math.floor((i - 1) / 5), 6, 11);
    return {
      width,
      height: clamp(Math.round(width * 1.4), 8, 15),
      minLen: 3,
      maxLen: clamp(6 + Math.floor(i / 6), 6, 12),
      straightBias: 0.3,
    };
  }
  const width = i <= 2 ? 3 : clamp(4 + Math.floor((i - 3) / 6), 4, 10);
  const height = clamp(Math.round(width * 1.4), 4, 14);
  return {
    width,
    height,
    minLen: 2,
    maxLen: clamp(3 + Math.floor((i - 1) / 7), 3, 9),
    straightBias: clamp(0.7 - i * 0.004, 0.35, 0.7),
  };
}

const MAX_ATTEMPTS = 400;

/**
 * Generates a board where arrows cover every cell and the level is solvable by construction.
 *
 * The grid is carved into arrows in solving order. An arrow may only be carved if the straight
 * line in front of its head, all the way to the edge, consists of cells that were already carved
 * (those arrows leave earlier). Each arrow is therefore free at its turn, so the carving order is
 * a valid solution. Cells that would be left isolated are attached to the tail of a neighbouring
 * arrow, which keeps the order valid (the cell was uncarved when that arrow and every earlier one
 * was carved, so no earlier exit line crosses it). If carving gets stuck, another seed is tried.
 */
export function generateLevel(levelIndex: number, mode: Mode = 'normal'): Level {
  const d = difficultyFor(levelIndex, mode);
  const modeSalt = mode === 'hard' ? 500009 : 0;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const rng = new Rng(levelIndex * 7919 + attempt * 104729 + 17 + modeSalt);
    const arrows = carve(d, rng);
    if (arrows) {
      colorize(arrows, d.width, d.height, rng);
      return { index: levelIndex, mode, width: d.width, height: d.height, arrows };
    }
  }
  throw new Error(`Could not generate level ${levelIndex}`);
}

function carve(d: Difficulty, rng: Rng): Arrow[] | null {
  const { width: w, height: h } = d;
  const open = new Uint8Array(w * h).fill(1); // 1 = not yet part of an arrow
  let openCount = w * h;
  const arrows: Arrow[] = [];
  const tailAt = new Map<number, number>(); // tail cell key -> arrow index

  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  const isOpen = (x: number, y: number) => inside(x, y) && open[y * w + x] === 1;
  const openDegree = (x: number, y: number, exclude?: Set<number>) => {
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const nx = x + DX[k];
      const ny = y + DY[k];
      if (isOpen(nx, ny) && !exclude?.has(ny * w + nx)) n++;
    }
    return n;
  };
  const close = (c: Cell) => {
    open[c.y * w + c.x] = 0;
    openCount--;
  };

  while (openCount > 0) {
    // Candidate heads: open cell + direction, with the cell behind it open (the body continues
    // there) and only carved cells in front of it.
    const cands: { x: number; y: number; dir: Dir; score: number }[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!isOpen(x, y)) continue;
        for (let k = 0 as Dir; k < 4; k = (k + 1) as Dir) {
          if (!isOpen(x - DX[k], y - DY[k])) continue;
          let rx = x + DX[k];
          let ry = y + DY[k];
          let clear = true;
          while (inside(rx, ry)) {
            if (open[ry * w + rx]) {
              clear = false;
              break;
            }
            rx += DX[k];
            ry += DY[k];
          }
          // Prefer heads in tight spots so corners and pockets get used before they strand.
          if (clear) cands.push({ x, y, dir: k, score: openDegree(x, y) + rng.next() * 2.5 });
        }
      }
    }
    if (cands.length === 0) return null;
    cands.sort((a, b) => a.score - b.score);
    const c = cands[0];

    // Grow the body backwards from the head.
    const path: Cell[] = [{ x: c.x, y: c.y }, { x: c.x - DX[c.dir], y: c.y - DY[c.dir] }];
    const used = new Set(path.map((p) => p.y * w + p.x));
    const target = rng.int(d.minLen, d.maxLen);
    let back: Dir = ((c.dir + 2) % 4) as Dir; // direction of travel while growing backwards
    while (path.length < target) {
      const cur = path[path.length - 1];
      const options: Dir[] = [];
      for (let k = 0 as Dir; k < 4; k = (k + 1) as Dir) {
        const nx = cur.x + DX[k];
        const ny = cur.y + DY[k];
        if (isOpen(nx, ny) && !used.has(ny * w + nx)) options.push(k);
      }
      if (options.length === 0) break;
      let k: Dir;
      // A neighbour with no other way out would be stranded: absorb it now.
      const dead = options.filter((o) => openDegree(cur.x + DX[o], cur.y + DY[o], used) === 0);
      if (dead.length) k = rng.pick(dead);
      else if (options.includes(back) && rng.next() < d.straightBias) k = back;
      else k = rng.pick(options);
      const next = { x: cur.x + DX[k], y: cur.y + DY[k] };
      path.push(next);
      used.add(next.y * w + next.x);
      back = k;
    }

    const cells = path.reverse(); // tail -> head
    const id = arrows.length;
    arrows.push({ id, cells, dir: c.dir, color: 0 });
    for (const cell of cells) close(cell);
    tailAt.set(cells[0].y * w + cells[0].x, id);

    // Any open cell now cut off from every other open cell can never become an arrow on its own.
    // Attach it to an adjacent arrow tail, or give up on this attempt.
    for (const cell of cells) {
      for (let k = 0; k < 4; k++) {
        const sx = cell.x + DX[k];
        const sy = cell.y + DY[k];
        if (!isOpen(sx, sy) || openDegree(sx, sy) > 0) continue;
        let attached = false;
        for (let j = 0; j < 4 && !attached; j++) {
          const tx = sx + DX[j];
          const ty = sy + DY[j];
          if (!inside(tx, ty)) continue;
          const owner = tailAt.get(ty * w + tx);
          if (owner === undefined) continue;
          const a = arrows[owner];
          tailAt.delete(ty * w + tx);
          a.cells.unshift({ x: sx, y: sy });
          tailAt.set(sy * w + sx, owner);
          close({ x: sx, y: sy });
          attached = true;
        }
        if (!attached) return null;
      }
    }
  }

  // Ids follow the solving order; shuffle them so the order is not visible in the data.
  const order = rng.shuffle(arrows.map((_, i) => i));
  return arrows.map((a, i) => ({ ...a, id: order[i] })).sort((a, b) => a.id - b.id);
}

/** Neighbouring arrows get different colours where possible. */
function colorize(arrows: Arrow[], w: number, h: number, rng: Rng): void {
  const owner = new Int32Array(w * h).fill(-1);
  for (const a of arrows) for (const c of a.cells) owner[c.y * w + c.x] = a.id;
  const colorOf = new Int32Array(arrows.length).fill(-1);
  for (const a of arrows) {
    const near = new Set<number>();
    for (const c of a.cells) {
      for (let k = 0; k < 4; k++) {
        const nx = c.x + DX[k];
        const ny = c.y + DY[k];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const o = owner[ny * w + nx];
        if (o >= 0 && o !== a.id && colorOf[o] >= 0) near.add(colorOf[o]);
      }
    }
    const free = [...Array(PALETTE_SIZE).keys()].filter((k) => !near.has(k));
    colorOf[a.id] = free.length ? rng.pick(free) : rng.int(0, PALETTE_SIZE - 1);
    a.color = colorOf[a.id];
  }
}
