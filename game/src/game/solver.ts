import { Level } from '../core/types';
import { Board } from './board';

/**
 * Removing an arrow never blocks another one (it only frees cells), so greedily removing any free
 * arrow until none is left decides solvability exactly. Returns a removal order, or null if stuck.
 */
export function solve(level: Level): number[] | null {
  const board = new Board(level);
  const order: number[] = [];
  while (board.remaining > 0) {
    const free = board.freeArrows();
    if (free.length === 0) return null;
    for (const a of free) {
      board.tryMove(a.id);
      order.push(a.id);
    }
  }
  return order;
}
