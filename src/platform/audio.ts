/** All sounds are synthesised at runtime with Web Audio, so the game ships no audio files. */
export class Sfx {
  enabled = true;
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;

  private ensure(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
      const len = this.ctx.sampleRate * 0.4;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  private tone(freq: number, start: number, dur: number, type: OscillatorType, gain: number, endFreq?: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(ctx.destination);
    o.start(start);
    o.stop(start + dur + 0.02);
  }

  /** Airy swoosh for an arrow leaving the board; pitch rises with the combo count. */
  whoosh(combo = 0): void {
    const ctx = this.ensure();
    if (!ctx || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(600, t);
    bp.frequency.exponentialRampToValueAtTime(3200, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    src.connect(bp).connect(g).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.3);
    this.tone(520 * Math.pow(2, Math.min(combo, 12) / 12), t, 0.12, 'sine', 0.08);
  }

  bump(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(160, t, 0.18, 'triangle', 0.35, 70);
    this.tone(90, t, 0.22, 'sine', 0.3, 50);
  }

  click(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    this.tone(880, ctx.currentTime, 0.05, 'square', 0.04);
  }

  win(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, t + i * 0.09, 0.32, 'triangle', 0.14));
  }

  /** Rising chime for the n-th star (0, 1, 2) landing on the win screen. */
  star(n: number): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const base = [659.25, 783.99, 987.77][Math.min(2, n)];
    this.tone(base, t, 0.35, 'triangle', 0.16);
    this.tone(base * 2, t + 0.04, 0.3, 'sine', 0.06);
  }

  coin(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(1318.5, t, 0.08, 'square', 0.035);
    this.tone(1975.5, t + 0.06, 0.14, 'square', 0.03);
  }

  /** Short upward sweep when a level starts. */
  levelStart(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(330, t, 0.25, 'sine', 0.12, 990);
    [523.25, 783.99].forEach((f, i) => this.tone(f, t + 0.18 + i * 0.08, 0.2, 'triangle', 0.08));
  }

  pop(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    this.tone(600, ctx.currentTime, 0.09, 'sine', 0.1, 1100);
  }

  lose(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    [392, 311.13, 246.94].forEach((f, i) => this.tone(f, t + i * 0.14, 0.3, 'sine', 0.16));
  }
}
