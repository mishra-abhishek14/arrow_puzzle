import type { Mode } from '../core/types';
import { h, icon } from './dom';

const SPACING = 96; // vertical px between levels
const BOTTOM = 120; // px below level 1
const TOP = 160; // px above the last shown level
const ZONE = 20; // levels per world
const CHUNK = 40; // levels added when scrolling near the top

const ZONES: Record<Mode, string[]> = {
  normal: ['Sunrise Fields', 'Lagoon Lights', 'Berry Peaks', 'Cloud Harbor', 'Neon Nights', 'Aurora Steps', 'Coral Coast', 'Starlight Summit'],
  hard: ['Ember Gorge', 'Obsidian Spires', 'Storm Citadel', 'Molten Core'],
};

export interface MapCallbacks {
  onSelect(level: number): void;
  onLocked(level: number): void;
}

interface MapData {
  mode: Mode;
  unlocked: number;
  stars: Record<number, number>;
  avatar: string;
}

/** Deterministic 0..1 noise per index, so decorations stay put between renders. */
const rand = (i: number, salt: number) => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Scrollable winding level path, level 1 at the bottom. Grows upward as the player scrolls. */
export class SagaMap {
  private data: MapData | null = null;
  private celebrate?: number;
  private shown = 0;
  private readonly track: HTMLDivElement;

  constructor(private readonly scroller: HTMLElement, private readonly cb: MapCallbacks) {
    this.track = h('div', { class: 'map-track' });
    scroller.appendChild(this.track);
    scroller.addEventListener('scroll', () => this.maybeGrow(), { passive: true });
    new ResizeObserver(() => this.data && this.render(false)).observe(scroller);
  }

  /** `celebrate`: a level just finished; its stars and the next node animate in. */
  show(data: MapData, celebrate?: number): void {
    this.celebrate = celebrate;
    const modeChanged = this.data?.mode !== data.mode;
    this.data = data;
    const want = Math.max(30, Math.ceil((data.unlocked + 25) / 10) * 10);
    if (modeChanged || this.shown < want) this.shown = want;
    this.render(true);
    this.scrollToCurrent(false);
  }

  scrollToCurrent(smooth: boolean): void {
    if (!this.data) return;
    const y = this.yOf(this.data.unlocked);
    this.scroller.scrollTo({ top: y - this.scroller.clientHeight * 0.6, behavior: smooth ? 'smooth' : 'auto' });
  }

  private get height(): number {
    return BOTTOM + (this.shown - 1) * SPACING + TOP;
  }

  /** Distance from the top of the track to a level's centre. */
  private yOf(level: number): number {
    return this.height - (BOTTOM + (level - 1) * SPACING);
  }

  private xOf(level: number, width: number): number {
    return width / 2 + Math.sin((level - 1) * 0.85) * width * 0.27;
  }

  private maybeGrow(): void {
    if (!this.data || this.scroller.scrollTop > 500) return;
    const before = this.height;
    this.shown += CHUNK;
    this.render(false);
    // Content grows at the top: keep the view where it was.
    this.scroller.scrollTop += this.height - before;
  }

  private render(animate: boolean): void {
    const d = this.data!;
    const width = this.scroller.clientWidth || 390;
    const H = this.height;
    this.track.replaceChildren();
    this.track.style.height = `${H}px`;
    this.scroller.classList.toggle('mode-hard', d.mode === 'hard');

    // Worlds: coloured bands with a signpost at the start of each.
    const zones = Math.ceil(this.shown / ZONE);
    for (let z = 0; z < zones; z++) {
      const firstLevel = z * ZONE + 1;
      const bottomY = z === 0 ? H : this.yOf(firstLevel) + SPACING / 2;
      const topY = z === zones - 1 ? 0 : this.yOf(firstLevel + ZONE) + SPACING / 2;
      const names = ZONES[d.mode];
      const band = h('div', { class: `zone zone-${d.mode}-${z % 4}`, style: `top:${topY}px;height:${bottomY - topY}px` });
      this.track.appendChild(band);
      const sign = h(
        'div',
        { class: 'zone-sign', style: `top:${this.yOf(firstLevel) + 44}px` },
        h('span', { class: 'zone-num', text: `World ${z + 1}` }),
        h('span', { text: names[z % names.length] }),
      );
      this.track.appendChild(sign);
    }

    // Decorations: floating arrow shapes and bubbles beside the path.
    for (let i = 1; i <= this.shown; i++) {
      if (rand(i, 1) < 0.45) continue;
      const side = this.xOf(i, width) > width / 2 ? -1 : 1;
      const x = width / 2 + side * width * (0.3 + rand(i, 2) * 0.12);
      const y = this.yOf(i) + (rand(i, 3) - 0.5) * 50;
      const kind = rand(i, 4) < 0.5 ? 'deco-arrow' : 'deco-bubble';
      const deco = h('div', {
        class: `deco ${kind} c${Math.floor(rand(i, 5) * 6)}`,
        style: `left:${x}px;top:${y}px;--rot:${Math.floor(rand(i, 6) * 4) * 90}deg;animation-delay:${-rand(i, 7) * 6}s`,
      });
      if (kind === 'deco-arrow') deco.appendChild(icon('arrow'));
      this.track.appendChild(deco);
    }

    // Road
    const pts: [number, number][] = [];
    for (let i = 1; i <= this.shown; i++) pts.push([this.xOf(i, width), this.yOf(i)]);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'map-road');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(H));
    const mk = (cls: string, points: [number, number][]) => {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', smoothPath(points));
      p.setAttribute('class', cls);
      svg.appendChild(p);
    };
    mk('road-base', pts);
    mk('road-done', pts.slice(0, Math.min(d.unlocked, this.shown)));
    mk('road-dash', pts);
    this.track.appendChild(svg);

    // Level nodes
    for (let i = 1; i <= this.shown; i++) {
      const done = i < d.unlocked;
      const current = i === d.unlocked;
      const milestone = i % 10 === 0;
      const cls = [
        'node', done ? 'done' : current ? 'current' : 'locked', milestone ? 'milestone' : '',
        animate && this.celebrate === i ? 'celebrate' : '', animate && this.celebrate === i - 1 && current ? 'unlocking' : '',
      ].join(' ');
      const dist = Math.abs(i - d.unlocked);
      const node = h('button', {
        class: cls,
        style: `left:${this.xOf(i, width)}px;top:${this.yOf(i)}px;${animate && dist < 12 ? `animation-delay:${dist * 40}ms` : 'animation:none'}`,
        attrs: { 'aria-label': `Level ${i}${done ? `, ${d.stars[i] ?? 0} stars` : current ? ', current' : ', locked'}`, 'data-level': String(i) },
        on: { click: () => (i <= d.unlocked ? this.cb.onSelect(i) : this.cb.onLocked(i)) },
      });
      if (i > d.unlocked) node.appendChild(icon('lock', 'node-lock'));
      else node.appendChild(h('span', { class: 'node-num', text: String(i) }));
      if (done) {
        const s = d.stars[i] ?? 0;
        node.appendChild(h('span', { class: 'node-stars' }, ...[0, 1, 2].map((k) => icon(k < s ? 'star' : 'star-empty', `ns${k}`))));
      }
      if (milestone && !done) node.appendChild(icon('gift', 'node-gift'));
      if (current) node.appendChild(h('span', { class: 'pin' }, h('span', { class: 'pin-face' }, h('span', { text: d.avatar }))));
      this.track.appendChild(node);
    }
  }
}

/** Catmull-Rom spline through the points, as an SVG path. */
function smoothPath(p: [number, number][]): string {
  if (p.length === 0) return '';
  if (p.length === 1) return `M${p[0][0]},${p[0][1]}`;
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[Math.max(0, i - 1)];
    const p1 = p[i];
    const p2 = p[i + 1];
    const p3 = p[Math.min(p.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}
