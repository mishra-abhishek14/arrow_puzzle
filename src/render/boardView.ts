import { Arrow, Cell, DX, DY, Level } from '../core/types';
import { Blocker, Board } from '../game/board';

/** Candy palette: base colour and a lighter tint for the glossy highlight. */
export const COLORS = ['#ff4d6d', '#ffb703', '#2ed39a', '#3ab8f0', '#a77bff', '#ff7a3d'];
const TINTS = ['#ffb3c1', '#ffe08a', '#a6f5d6', '#b5e6fb', '#dccbff', '#ffc6a6'];
const BAD = '#ff2e4c';

interface Anim {
  kind: 'exit' | 'bump';
  t: number;
  dur: number;
  /** Max distance travelled along the path, in cells. */
  dist: number;
  path: Cell[];
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  star: boolean;
}

export interface BoardEvents {
  onExit(arrow: Arrow, remaining: number): void;
  onBump(arrow: Arrow, blocker: Blocker): void;
  /** Fired once the level's fly-in animation has finished and play can start. */
  onIntroDone(): void;
  /** Fired after the last exit animation has finished. */
  onCleared(): void;
  /** Fired when a bump animation has finished playing. */
  onBumpSettled(): void;
}

const INTRO_EACH = 0.5;
const INTRO_STAGGER = 0.035;

/** Draws a board on a canvas, animates moves and turns taps into moves. */
export class BoardView {
  private board!: Board;
  private level!: Level;
  private readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private cell = 40;
  private ox = 0;
  private oy = 0;
  private readonly anims = new Map<number, Anim>();
  private readonly exiting: Arrow[] = [];
  private readonly particles: Particle[] = [];
  private flashes = new Map<number, number>();
  private introDelay = new Map<number, number>();
  private introT = 0;
  private introLen = 0;
  private introFired = false;
  private hintId: number | null = null;
  private hintT = 0;
  private shakeT = 0;
  private time = 0;
  private last = 0;
  private running = false;
  private rafId = 0;
  private locked = false;
  private clearedFired = false;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly events: BoardEvents) {
    this.ctx = canvas.getContext('2d')!;
    canvas.addEventListener('pointerdown', (e) => this.onPointer(e));
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  load(level: Level): void {
    this.level = level;
    this.board = new Board(level);
    this.anims.clear();
    this.exiting.length = 0;
    this.particles.length = 0;
    this.flashes.clear();
    this.hintId = null;
    this.shakeT = 0;
    this.locked = false;
    this.clearedFired = false;
    this.introFired = false;
    this.introT = 0;
    // Arrows drop in row by row, sweeping from the top-left.
    const key = (a: Arrow) => Math.min(...a.cells.map((c) => c.y)) * 100 + Math.min(...a.cells.map((c) => c.x));
    const order = [...level.arrows].sort((a, b) => key(a) - key(b));
    this.introDelay = new Map(order.map((a, i) => [a.id, 0.15 + i * INTRO_STAGGER]));
    this.introLen = 0.15 + order.length * INTRO_STAGGER + INTRO_EACH;
    this.resize();
    this.start();
  }

  /** Stops input, e.g. while a popup is open or after the player runs out of hearts. */
  setLocked(v: boolean): void {
    this.locked = v;
  }

  get remaining(): number {
    return this.board ? this.board.remaining : 0;
  }

  get introFinished(): boolean {
    return this.introFired;
  }

  /** Highlights the free arrow that unblocks the most others. Returns false if none can move. */
  showHint(): boolean {
    const free = this.board.freeArrows().filter((a) => !this.anims.has(a.id));
    if (free.length === 0) return false;
    let best = free[0];
    let bestScore = -1;
    for (const a of free) {
      const score = this.board.list().filter((o) => this.board.blockerOf(o)?.arrowId === a.id).length;
      if (score > bestScore) {
        best = a;
        bestScore = score;
      }
    }
    this.hintId = best.id;
    this.hintT = 3;
    const h = best.cells[best.cells.length - 1];
    this.burst((h.x + 0.5) * this.cell, (h.y + 0.5) * this.cell, '#ffe27a', 14, true);
    return true;
  }

  /** Test helper: page coordinates of the head of every arrow, and whether it can move now. */
  debugTargets(): { x: number; y: number; free: boolean }[] {
    const r = this.canvas.getBoundingClientRect();
    return this.board.list().map((a) => {
      const hd = a.cells[a.cells.length - 1];
      return {
        x: r.left + this.ox + (hd.x + 0.5) * this.cell,
        y: r.top + this.oy + (hd.y + 0.5) * this.cell,
        free: this.board.isFree(a),
      };
    });
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame((t) => this.frame(t));
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    if (!this.level) return;
    const pad = 18;
    this.cell = Math.floor(Math.min((r.width - pad * 2) / this.level.width, (r.height - pad * 2) / this.level.height));
    this.ox = (r.width - this.cell * this.level.width) / 2;
    this.oy = (r.height - this.cell * this.level.height) / 2;
  }

  private onPointer(e: PointerEvent): void {
    if (this.locked || !this.board || !this.introFired) return;
    const r = this.canvas.getBoundingClientRect();
    const fx = (e.clientX - r.left - this.ox) / this.cell;
    const fy = (e.clientY - r.top - this.oy) / this.cell;
    const arrow = this.pick(fx, fy);
    if (!arrow || this.anims.has(arrow.id)) return;
    e.preventDefault();
    if (this.hintId === arrow.id) this.hintId = null;
    const res = this.board.tryMove(arrow.id);
    if (!res) return;
    const extended = this.extendPath(arrow, res.ok ? res.exitCells + arrow.cells.length + 2 : res.blocker.freeCells + 1);
    if (res.ok) {
      const dist = res.exitCells + arrow.cells.length + 1;
      this.anims.set(arrow.id, { kind: 'exit', t: 0, dur: 0.16 + dist * 0.032, dist, path: extended });
      this.exiting.push(arrow);
      for (const c of arrow.cells) this.burst((c.x + 0.5) * this.cell, (c.y + 0.5) * this.cell, COLORS[arrow.color], 3, false);
      this.events.onExit(arrow, this.board.remaining);
    } else {
      const dist = res.blocker.freeCells + 0.28;
      this.anims.set(arrow.id, { kind: 'bump', t: 0, dur: 0.26 + res.blocker.freeCells * 0.03, dist, path: extended });
      this.flashes.set(res.blocker.arrowId, 0.45);
      this.flashes.set(arrow.id, 0.45);
      this.shakeT = 0.22;
      const b = res.blocker.cell;
      this.burst((b.x + 0.5 - DX[arrow.dir] * 0.5) * this.cell, (b.y + 0.5 - DY[arrow.dir] * 0.5) * this.cell, BAD, 10, false);
      this.events.onBump(arrow, res.blocker);
    }
  }

  /** Exact cell first, then the nearest arrow cell within reach, so small cells stay tappable. */
  private pick(fx: number, fy: number): Arrow | undefined {
    const cx = Math.floor(fx);
    const cy = Math.floor(fy);
    const exact = this.board.arrowAt(cx, cy);
    if (exact) return exact;
    let best: Arrow | undefined;
    let bestD = 0.55;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const a = this.board.arrowAt(cx + dx, cy + dy);
        if (!a) continue;
        const nx = Math.max(cx + dx, Math.min(fx, cx + dx + 1));
        const ny = Math.max(cy + dy, Math.min(fy, cy + dy + 1));
        const d = Math.hypot(fx - nx, fy - ny);
        if (d < bestD) {
          bestD = d;
          best = a;
        }
      }
    }
    return best;
  }

  private extendPath(a: Arrow, extra: number): Cell[] {
    const path = a.cells.slice();
    const head = a.cells[a.cells.length - 1];
    for (let k = 1; k <= extra; k++) path.push({ x: head.x + DX[a.dir] * k, y: head.y + DY[a.dir] * k });
    return path;
  }

  private burst(x: number, y: number, color: string, n: number, star: boolean): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (star ? 60 : 40) + Math.random() * 120;
      const max = 0.4 + Math.random() * 0.4;
      this.particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30, life: max, max,
        size: (star ? 3 : 2) + Math.random() * 3, color, star,
      });
    }
  }

  private frame(now: number): void {
    if (!this.running) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.update(dt);
    this.draw();
    this.rafId = requestAnimationFrame((t) => this.frame(t));
  }

  private update(dt: number): void {
    this.time += dt;
    this.introT += dt;
    if (!this.introFired && this.introT >= this.introLen) {
      this.introFired = true;
      this.events.onIntroDone();
    }
    this.shakeT = Math.max(0, this.shakeT - dt);
    this.hintT = Math.max(0, this.hintT - dt);
    if (this.hintT === 0) this.hintId = null;
    for (const [id, v] of this.flashes) {
      if (v - dt <= 0) this.flashes.delete(id);
      else this.flashes.set(id, v - dt);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 260 * dt;
      p.vx *= 0.96;
    }
    for (const [id, an] of this.anims) {
      an.t += dt / an.dur;
      if (an.t >= 1) {
        this.anims.delete(id);
        if (an.kind === 'exit') {
          const i = this.exiting.findIndex((a) => a.id === id);
          if (i >= 0) this.exiting.splice(i, 1);
        } else {
          this.events.onBumpSettled();
        }
      }
    }
    if (!this.clearedFired && this.introFired && this.board.remaining === 0 && this.exiting.length === 0) {
      this.clearedFired = true;
      this.events.onCleared();
    }
  }

  private draw(): void {
    const { ctx, cell } = this;
    const w = this.canvas.width / this.dpr;
    const h = this.canvas.height / this.dpr;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!this.level) return;
    let sx = 0;
    let sy = 0;
    if (this.shakeT > 0) {
      const m = this.shakeT * 26;
      sx = (Math.random() - 0.5) * m;
      sy = (Math.random() - 0.5) * m;
    }
    ctx.translate(this.ox + sx, this.oy + sy);

    // Board panel: frosted rounded slab that fades in first.
    const bw = this.level.width * cell;
    const bh = this.level.height * cell;
    ctx.save();
    ctx.globalAlpha = easeOutCubic(Math.min(1, this.introT / 0.3));
    const pad = cell * 0.22;
    roundRect(ctx, -pad, -pad, bw + pad * 2, bh + pad * 2, cell * 0.38);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Sockets: visible where arrows have left.
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    for (let y = 0; y < this.level.height; y++) {
      for (let x = 0; x < this.level.width; x++) {
        ctx.beginPath();
        ctx.arc((x + 0.5) * cell, (y + 0.5) * cell, Math.max(2, cell * 0.08), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    for (const a of this.board.list()) this.drawArrow(a);
    for (const a of this.exiting) this.drawArrow(a);

    for (const p of this.particles) {
      const k = p.life / p.max;
      ctx.globalAlpha = Math.min(1, k * 1.5);
      ctx.fillStyle = p.color;
      if (p.star) drawStar(ctx, p.x, p.y, p.size * (0.6 + k), this.time * 6);
      else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * k + 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawArrow(a: Arrow): void {
    const { ctx, cell } = this;
    const an = this.anims.get(a.id);
    const n = a.cells.length - 1;
    let s = 0;
    let alpha = 1;
    let path = a.cells;
    if (an) {
      path = an.path;
      if (an.kind === 'exit') {
        s = easeInQuad(an.t) * an.dist;
        alpha = an.t > 0.7 ? 1 - (an.t - 0.7) / 0.3 : 1;
      } else {
        s = Math.sin(Math.PI * an.t) * an.dist;
      }
    }

    // Fly-in: each arrow drops from above with an overshoot.
    const delay = this.introDelay.get(a.id) ?? 0;
    const k = Math.max(0, Math.min(1, (this.introT - delay) / INTRO_EACH));
    if (k <= 0) return;
    const scale = easeOutBack(k);
    const drop = (1 - easeOutCubic(k)) * -cell * 2.2;
    alpha *= Math.min(1, k * 2.5);

    const flash = this.flashes.get(a.id) ?? 0;
    const hinted = this.hintId === a.id;
    const pulse = hinted ? 0.5 + 0.5 * Math.sin(this.time * 9) : 0;
    const flashing = flash > 0 && Math.floor(flash * 14) % 2 === 0;
    const color = flashing ? BAD : COLORS[a.color % COLORS.length];
    const tint = flashing ? '#ffc2cb' : TINTS[a.color % TINTS.length];

    const at = (t: number): [number, number] => {
      const i = Math.max(0, Math.min(path.length - 2, Math.floor(t)));
      const f = Math.min(1, Math.max(0, t - i));
      const p = path[i];
      const q = path[i + 1];
      return [(p.x + (q.x - p.x) * f + 0.5) * cell, (p.y + (q.y - p.y) * f + 0.5) * cell];
    };
    const pts: [number, number][] = [at(s)];
    for (let j = Math.floor(s) + 1; j < s + n; j++) pts.push([(path[j].x + 0.5) * cell, (path[j].y + 0.5) * cell]);
    pts.push(at(s + n));

    ctx.save();
    if (scale !== 1 || drop !== 0) {
      let mx = 0;
      let my = 0;
      for (const c of a.cells) {
        mx += (c.x + 0.5) * cell;
        my += (c.y + 0.5) * cell;
      }
      mx /= a.cells.length;
      my /= a.cells.length;
      ctx.translate(mx, my + drop);
      ctx.scale(scale, scale);
      ctx.translate(-mx, -my);
    }
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (hinted) {
      ctx.strokeStyle = `rgba(255,226,122,${0.35 + 0.5 * pulse})`;
      ctx.lineWidth = cell * (0.7 + 0.12 * pulse);
      strokePath(ctx, pts);
    }
    // Drop shadow
    ctx.save();
    ctx.translate(0, cell * 0.08);
    ctx.strokeStyle = 'rgba(10,0,40,0.35)';
    ctx.lineWidth = cell * 0.4;
    strokePath(ctx, pts);
    ctx.restore();
    // Body
    ctx.strokeStyle = color;
    ctx.lineWidth = cell * 0.38;
    strokePath(ctx, pts);
    // Gloss highlight along the top edge
    ctx.save();
    ctx.translate(-cell * 0.04, -cell * 0.06);
    ctx.globalAlpha = alpha * 0.75;
    ctx.strokeStyle = tint;
    ctx.lineWidth = cell * 0.1;
    strokePath(ctx, pts);
    ctx.restore();

    // Tail bead
    const [tx, ty] = pts[0];
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = alpha * 0.9;
    ctx.beginPath();
    ctx.arc(tx, ty, cell * 0.085, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = alpha;

    // Arrowhead
    const [hx, hy] = pts[pts.length - 1];
    const [px, py] = at(s + n - 0.05);
    let ang = Math.atan2(hy - py, hx - px);
    if (hx === px && hy === py) ang = [-Math.PI / 2, 0, Math.PI / 2, Math.PI][a.dir];
    const L = cell * 0.4;
    const W = cell * 0.34;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(ang);
    ctx.fillStyle = 'rgba(10,0,40,0.35)';
    ctx.beginPath();
    ctx.moveTo(L, cell * 0.08);
    ctx.lineTo(-L * 0.3, -W + cell * 0.08);
    ctx.lineTo(-L * 0.3, W + cell * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(L, 0);
    ctx.lineTo(-L * 0.3, -W);
    ctx.quadraticCurveTo(-L * 0.05, 0, -L * 0.3, W);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = tint;
    ctx.globalAlpha = alpha * 0.7;
    ctx.beginPath();
    ctx.moveTo(L * 0.55, -cell * 0.02);
    ctx.lineTo(-L * 0.12, -W * 0.7);
    ctx.lineTo(-L * 0.05, -W * 0.25);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.restore();
  }
}

function strokePath(ctx: CanvasRenderingContext2D, pts: [number, number][]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 ? r * 0.45 : r;
    const a = rot + (i * Math.PI) / 5;
    ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
}

const easeInQuad = (t: number) => t * t;
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}
