export type Mode = 'normal' | 'hard';

/** Directions: 0 = up, 1 = right, 2 = down, 3 = left. */
export type Dir = 0 | 1 | 2 | 3;

export const DX: readonly number[] = [0, 1, 0, -1];
export const DY: readonly number[] = [-1, 0, 1, 0];

export interface Cell {
  x: number;
  y: number;
}

/**
 * An arrow is a path of orthogonally adjacent cells.
 * cells[0] is the tail, cells[cells.length - 1] is the head.
 * The arrow travels in `dir`, which is the direction of its last segment.
 */
export interface Arrow {
  id: number;
  cells: Cell[];
  dir: Dir;
  color: number;
}

export interface Level {
  index: number;
  mode: Mode;
  width: number;
  height: number;
  arrows: Arrow[];
}

export function dirBetween(a: Cell, b: Cell): Dir {
  if (b.x > a.x) return 1;
  if (b.x < a.x) return 3;
  if (b.y > a.y) return 2;
  return 0;
}
