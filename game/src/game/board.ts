import { Arrow, Cell, DX, DY, Level } from '../core/types';

export interface Blocker {
  arrowId: number;
  /** Number of free cells between the head and the blocking cell. */
  freeCells: number;
  cell: Cell;
}

export type MoveResult = { ok: true; arrow: Arrow; exitCells: number } | { ok: false; arrow: Arrow; blocker: Blocker };

/** Pure game rules. Rendering and animation live elsewhere. */
export class Board {
  readonly width: number;
  readonly height: number;
  private readonly arrows = new Map<number, Arrow>();
  private readonly occ: Int32Array;

  constructor(level: Level) {
    this.width = level.width;
    this.height = level.height;
    this.occ = new Int32Array(level.width * level.height).fill(-1);
    for (const a of level.arrows) {
      this.arrows.set(a.id, a);
      for (const c of a.cells) this.occ[c.y * this.width + c.x] = a.id;
    }
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  arrowAt(x: number, y: number): Arrow | undefined {
    if (!this.inside(x, y)) return undefined;
    const id = this.occ[y * this.width + x];
    return id < 0 ? undefined : this.arrows.get(id);
  }

  get remaining(): number {
    return this.arrows.size;
  }

  list(): Arrow[] {
    return [...this.arrows.values()];
  }

  /** First arrow (other than itself) in the straight line ahead of the arrow's head, if any. */
  blockerOf(arrow: Arrow): Blocker | null {
    const head = arrow.cells[arrow.cells.length - 1];
    let x = head.x + DX[arrow.dir];
    let y = head.y + DY[arrow.dir];
    let free = 0;
    while (this.inside(x, y)) {
      const id = this.occ[y * this.width + x];
      if (id >= 0 && id !== arrow.id) return { arrowId: id, freeCells: free, cell: { x, y } };
      free++;
      x += DX[arrow.dir];
      y += DY[arrow.dir];
    }
    return null;
  }

  /** Cells from the head to the board edge, used for exit animation length. */
  distanceToEdge(arrow: Arrow): number {
    const head = arrow.cells[arrow.cells.length - 1];
    switch (arrow.dir) {
      case 0: return head.y;
      case 1: return this.width - 1 - head.x;
      case 2: return this.height - 1 - head.y;
      default: return head.x;
    }
  }

  isFree(arrow: Arrow): boolean {
    return this.blockerOf(arrow) === null;
  }

  freeArrows(): Arrow[] {
    return this.list().filter((a) => this.isFree(a));
  }

  /** Attempt to send an arrow out. On success the arrow is removed from the board immediately. */
  tryMove(id: number): MoveResult | null {
    const arrow = this.arrows.get(id);
    if (!arrow) return null;
    const blocker = this.blockerOf(arrow);
    if (blocker) return { ok: false, arrow, blocker };
    const exitCells = this.distanceToEdge(arrow);
    this.arrows.delete(id);
    for (const c of arrow.cells) this.occ[c.y * this.width + c.x] = -1;
    return { ok: true, arrow, exitCells };
  }
}
