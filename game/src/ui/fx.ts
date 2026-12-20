import { COLORS } from '../render/boardView';
import { icon } from './dom';

const layer = () => document.getElementById('fx')!;

export function confetti(count = 60): void {
  for (let i = 0; i < count; i++) {
    const c = document.createElement('div');
    c.className = 'confetti';
    c.style.left = `${Math.random() * 100}vw`;
    c.style.background = COLORS[i % COLORS.length];
    c.style.animationDuration = `${1.6 + Math.random() * 1.4}s`;
    c.style.animationDelay = `${Math.random() * 0.4}s`;
    c.style.setProperty('--drift', `${(Math.random() - 0.5) * 160}px`);
    layer().appendChild(c);
    setTimeout(() => c.remove(), 3600);
  }
}

/** Sparkle burst centred on an element (used when a star lands). */
export function sparkle(el: Element, n = 14, color = '#ffe27a'): void {
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('div');
    s.className = 'spark';
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const d = 40 + Math.random() * 50;
    s.style.left = `${cx}px`;
    s.style.top = `${cy}px`;
    s.style.background = color;
    s.style.setProperty('--dx', `${Math.cos(a) * d}px`);
    s.style.setProperty('--dy', `${Math.sin(a) * d}px`);
    layer().appendChild(s);
    setTimeout(() => s.remove(), 800);
  }
}

/** Coins fly from one element to another; `onEach` fires as each coin lands. */
export function flyCoins(from: Element, to: Element, count: number, onEach?: (i: number) => void): Promise<void> {
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const n = Math.max(1, Math.min(12, count));
  return new Promise((resolve) => {
    for (let i = 0; i < n; i++) {
      const c = document.createElement('div');
      c.className = 'fly-coin';
      c.appendChild(icon('coin'));
      const sx = a.left + a.width / 2 + (Math.random() - 0.5) * 60;
      const sy = a.top + a.height / 2 + (Math.random() - 0.5) * 30;
      c.style.left = `${sx}px`;
      c.style.top = `${sy}px`;
      layer().appendChild(c);
      const delay = i * 70;
      const anim = c.animate(
        [
          { transform: 'translate(-50%,-50%) scale(0.4)', opacity: 0 },
          { transform: 'translate(-50%,-50%) scale(1.2)', opacity: 1, offset: 0.2 },
          { transform: `translate(calc(-50% + ${b.left + b.width / 2 - sx}px), calc(-50% + ${b.top + b.height / 2 - sy}px)) scale(0.7)`, opacity: 1 },
        ],
        { duration: 650, delay, easing: 'cubic-bezier(.5,-0.3,.6,1)', fill: 'forwards' },
      );
      anim.onfinish = () => {
        c.remove();
        onEach?.(i);
        to.animate([{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 180 });
        if (i === n - 1) resolve();
      };
    }
  });
}

/** Animates a number in an element from `from` to `to`. */
export function countUp(el: HTMLElement, from: number, to: number, ms = 700): void {
  const t0 = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / ms);
    el.textContent = String(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Big "Level N" banner that sweeps across the board at level start. */
export function banner(title: string, sub: string): void {
  const el = document.createElement('div');
  el.className = 'banner';
  const t = document.createElement('div');
  t.className = 'banner-title';
  t.textContent = title;
  const s = document.createElement('div');
  s.className = 'banner-sub';
  s.textContent = sub;
  el.append(t, s);
  layer().appendChild(el);
  setTimeout(() => el.remove(), 1700);
}
