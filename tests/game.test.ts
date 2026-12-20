import { describe, expect, it } from 'vitest';
import { Board } from '../src/game/board';
import { difficultyFor, generateLevel } from '../src/game/generator';
import { solve } from '../src/game/solver';
import { DX, DY, Level, Mode, dirBetween } from '../src/core/types';

const handmade: Level = {
  index: 0,
  mode: 'normal',
  width: 3,
  height: 3,
  arrows: [
    // A: (0,1)->(1,1) pointing right, blocked by B at (2,1)
    { id: 0, cells: [{ x: 0, y: 1 }, { x: 1, y: 1 }], dir: 1, color: 0 },
    // B: (2,2)->(2,1) pointing up, free
    { id: 1, cells: [{ x: 2, y: 2 }, { x: 2, y: 1 }], dir: 0, color: 1 },
  ],
};

describe('Board rules', () => {
  it('blocks an arrow whose path is occupied and reports the blocker', () => {
    const b = new Board(handmade);
    const r = b.tryMove(0);
    expect(r && !r.ok && r.blocker.arrowId).toBe(1);
    expect(r && !r.ok && r.blocker.freeCells).toBe(0);
    expect(b.remaining).toBe(2);
  });

  it('removes a free arrow, which then frees the one behind it', () => {
    const b = new Board(handmade);
    expect(b.tryMove(1)?.ok).toBe(true);
    expect(b.arrowAt(2, 1)).toBeUndefined();
    expect(b.tryMove(0)?.ok).toBe(true);
    expect(b.remaining).toBe(0);
  });
});

describe('Level generator', () => {
  it('is deterministic per level number', () => {
    expect(JSON.stringify(generateLevel(42))).toBe(JSON.stringify(generateLevel(42)));
  });

  const cases: [Mode, number][] = [['normal', 1000], ['hard', 400]];
  it.each(cases)('produces valid, fully covered, solvable %s boards (levels 1-%i)', (mode, count) => {
    for (let i = 1; i <= count; i++) {
      const lvl = generateLevel(i, mode);
      const d = difficultyFor(i, mode);
      expect(lvl.width).toBe(d.width);
      expect(lvl.arrows.length).toBeGreaterThan(0);
      const seen = new Set<number>();
      for (const a of lvl.arrows) {
        expect(a.cells.length).toBeGreaterThanOrEqual(2);
        for (let k = 0; k < a.cells.length; k++) {
          const c = a.cells[k];
          expect(c.x >= 0 && c.y >= 0 && c.x < lvl.width && c.y < lvl.height).toBe(true);
          const key = c.y * lvl.width + c.x;
          expect(seen.has(key)).toBe(false); // no overlaps
          seen.add(key);
          if (k > 0) expect(Math.abs(c.x - a.cells[k - 1].x) + Math.abs(c.y - a.cells[k - 1].y)).toBe(1);
        }
        expect(a.dir).toBe(dirBetween(a.cells[a.cells.length - 2], a.cells[a.cells.length - 1]));
        // own body never lies in front of the head
        const head = a.cells[a.cells.length - 1];
        let x = head.x + DX[a.dir];
        let y = head.y + DY[a.dir];
        while (x >= 0 && y >= 0 && x < lvl.width && y < lvl.height) {
          expect(a.cells.some((c) => c.x === x && c.y === y)).toBe(false);
          x += DX[a.dir];
          y += DY[a.dir];
        }
      }
      expect(seen.size, `level ${i} covers every cell`).toBe(lvl.width * lvl.height);
      expect(solve(lvl), `level ${i} solvable`).not.toBeNull();
    }
  });

  it('gets harder: later boards are bigger with more arrows', () => {
    const early = generateLevel(3);
    const late = generateLevel(80);
    expect(late.width * late.height).toBeGreaterThan(early.width * early.height);
    expect(late.arrows.length).toBeGreaterThan(early.arrows.length);
  });

  it('hard mode is bigger than normal at the same level and differs from it', () => {
    for (const i of [1, 10, 40]) {
      const n = generateLevel(i, 'normal');
      const h = generateLevel(i, 'hard');
      expect(h.width * h.height).toBeGreaterThan(n.width * n.height);
      expect(h.mode).toBe('hard');
    }
  });

  it('does not make boards that are trivially all-free past the tutorial', () => {
    for (const i of [20, 50, 100, 200]) {
      const b = new Board(generateLevel(i));
      expect(b.freeArrows().length).toBeLessThan(b.remaining);
    }
  });
});
