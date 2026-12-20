import './style.css';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import type { Mode } from './core/types';
import { generateLevel } from './game/generator';
import { BoardView } from './render/boardView';
import { Sfx } from './platform/audio';
import { Buzz } from './platform/haptics';
import { SaveData, defaultSave, loadSave, writeSave } from './state/save';
import {
  HEART_REFILL_COST, HINT_COST, PREMIUM_PRICE_INR, WELCOME_COINS, activatePremium, claimDailyBonus, dailyBonus,
  dayKey, DAILY_REWARDS, isPremium, livesFor, parSeconds, recordWin, spendHint, starsFor, twoStarSeconds,
} from './state/economy';
import { $, formatDate, formatTime, h, icon } from './ui/dom';
import { banner, confetti, countUp, flyCoins, sparkle } from './ui/fx';
import { SagaMap } from './ui/map';

type ScreenId = 'login' | 'map' | 'game';

interface Action {
  label: string;
  cls?: string;
  icon?: string;
  run: () => void;
}

interface ModalOptions {
  ribbon: string;
  ribbonClass?: string;
  body: Node[];
  actions?: Action[];
  row?: boolean;
  /** Show an X button; back also closes it. */
  closable?: boolean;
  /** What the phone's back button does while this popup is open. */
  onBack?: () => void;
}

const TIPS: Record<number, string> = {
  1: 'Tap an arrow. It slides out if its path is clear.',
  2: 'Blocked arrows bounce back and cost a heart.',
  3: 'Finish quickly to earn all 3 stars!',
  5: 'Stuck? Tap the bulb for a hint.',
};

/** Play-time clock that can be paused (popups, app in background). */
class Stopwatch {
  private acc = 0;
  private since: number | null = null;
  reset(): void {
    this.acc = 0;
    this.since = null;
  }
  start(): void {
    if (this.since === null) this.since = performance.now();
  }
  pause(): void {
    if (this.since !== null) {
      this.acc += performance.now() - this.since;
      this.since = null;
    }
  }
  get seconds(): number {
    return (this.acc + (this.since === null ? 0 : performance.now() - this.since)) / 1000;
  }
}

class Game {
  private save: SaveData = loadSave();
  private readonly sfx = new Sfx();
  private readonly buzz = new Buzz();
  screen: ScreenId = 'login';
  private mode: Mode = 'normal';
  private level = 1;
  private lives = 3;
  private total = 0;
  private par = 30;
  private playing = false;
  private ended = false;
  private combo = 0;
  private comboTimer = 0;
  private shownStars = 3;
  modalOpen = false;
  private modalOpts: ModalOptions | null = null;
  private readonly clock = new Stopwatch();
  readonly view: BoardView;
  private readonly map: SagaMap;

  constructor() {
    this.sfx.enabled = this.save.sound;
    this.buzz.enabled = this.save.haptics;
    this.makeTwinkles();

    this.view = new BoardView($<HTMLCanvasElement>('board'), {
      onIntroDone: () => {
        this.playing = true;
        if (!this.modalOpen) this.clock.start();
      },
      onExit: (_a, remaining) => {
        clearTimeout(this.comboTimer);
        this.sfx.whoosh(this.combo++);
        this.comboTimer = window.setTimeout(() => (this.combo = 0), 900);
        this.buzz.light();
        this.updateProgress(remaining);
      },
      onBump: () => {
        this.sfx.bump();
        this.buzz.heavy();
        this.combo = 0;
        this.lives = Math.max(0, this.lives - 1);
        this.renderHearts(true);
        if (this.lives === 0) {
          this.view.setLocked(true);
          this.clock.pause();
        }
      },
      onBumpSettled: () => {
        if (this.lives === 0 && !this.ended) {
          this.ended = true;
          this.playing = false;
          this.showFail();
        }
      },
      onCleared: () => this.onWin(),
    });

    this.map = new SagaMap($('map-scroll'), {
      onSelect: (n) => this.tap(() => this.openPrelevel(n)),
      onLocked: (n) => {
        this.toast(`Finish level ${this.save.unlocked[this.mode]} first!`);
        const node = document.querySelector(`.node[data-level="${n}"]`);
        node?.classList.add('shake');
        setTimeout(() => node?.classList.remove('shake'), 450);
      },
    });

    // Login
    $('btn-guest').onclick = () => this.tap(() => this.loginAsGuest());
    $('btn-login').onclick = () => this.tap(() => this.toast('Account login is coming soon. Play as Guest - your progress is kept.'));
    // Map
    $('btn-settings').onclick = () => this.tap(() => this.openSettings());
    $('btn-premium').onclick = () => this.tap(() => this.openPremium());
    $('chip-coins').onclick = () => this.tap(() => this.openCoinsInfo());
    $('chip-player').onclick = () => this.tap(() => this.openSettings());
    $('mode-normal').onclick = () => this.tap(() => this.setMode('normal'));
    $('mode-hard').onclick = () => this.tap(() => this.setMode('hard'));
    $('btn-map-play').onclick = () => this.tap(() => this.openPrelevel(this.save.unlocked[this.mode]));
    // Game
    $('btn-pause').onclick = () => this.tap(() => this.openPause());
    $('btn-restart').onclick = () => this.tap(() => this.startLevel(this.level));
    $('btn-hint').onclick = () => this.tap(() => this.useHint());

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.sfx.suspend();
        this.view.stop();
        this.clock.pause();
      } else if (this.screen === 'game') {
        this.view.start();
        if (this.playing && !this.ended && !this.modalOpen) this.openPause();
      }
    });
    if (Capacitor.isNativePlatform()) void CapApp.addListener('backButton', () => this.back());
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.back());
    setInterval(() => this.tick(), 200);

    if (this.save.player) this.enterMap({ greet: true });
    else this.show('login');

    // Developer shortcut: index.html#level=N (or #hard=N) opens that level directly.
    const m = location.hash.match(/(level|hard)=(\d+)/);
    if (m && this.save.player) {
      this.mode = m[1] === 'hard' ? 'hard' : 'normal';
      this.startLevel(Math.max(1, Number(m[2])));
    }
  }

  // ---------------------------------------------------------------- basics

  private tap(fn: () => void): void {
    this.sfx.pop();
    fn();
  }

  private persist(): void {
    writeSave(this.save);
  }

  private get premium(): boolean {
    return isPremium(this.save);
  }

  private show(id: ScreenId): void {
    this.screen = id;
    for (const s of ['login', 'map', 'game'] as ScreenId[]) $(`screen-${s}`).classList.toggle('active', s === id);
    if (id === 'game') this.view.start();
    else this.view.stop();
  }

  private back(): void {
    if (this.modalOpen) {
      const o = this.modalOpts;
      if (o?.onBack) o.onBack();
      else if (o?.closable) this.closeModal();
    } else if (this.screen === 'game') {
      this.openPause();
    } else if (Capacitor.isNativePlatform()) {
      void CapApp.exitApp();
    }
  }

  private makeTwinkles(): void {
    const box = $('twinkles');
    for (let i = 0; i < 40; i++) {
      const t = h('div', { class: 'twinkle' });
      t.style.left = `${Math.random() * 100}%`;
      t.style.top = `${Math.random() * 100}%`;
      t.style.animationDelay = `${-Math.random() * 3}s`;
      t.style.animationDuration = `${2 + Math.random() * 3}s`;
      box.appendChild(t);
    }
  }

  private toast(msg: string): void {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    t.style.animation = 'none';
    void t.offsetWidth;
    t.style.animation = '';
    clearTimeout(Number(t.dataset.h));
    t.dataset.h = String(window.setTimeout(() => t.classList.add('hidden'), 2200));
  }

  // ---------------------------------------------------------------- popups

  private openModal(o: ModalOptions): HTMLElement {
    if (this.screen === 'game') this.pausePlay();
    this.modalOpen = true;
    this.modalOpts = o;
    const card = $('modal-card');
    card.replaceChildren();
    card.style.animation = 'none';
    void card.offsetWidth;
    card.style.animation = '';
    card.appendChild(h('div', { class: `ribbon ${o.ribbonClass ?? ''}`, text: o.ribbon }));
    if (o.closable) {
      card.appendChild(
        h('button', { class: 'card-close', attrs: { 'aria-label': 'Close' }, on: { click: () => this.tap(() => this.closeModal()) } }, icon('close')),
      );
    }
    for (const n of o.body) card.appendChild(n);
    if (o.actions?.length) card.appendChild(this.actionRow(o.actions, o.row));
    $('modal').classList.remove('hidden');
    return card;
  }

  private actionRow(actions: Action[], row = false): HTMLElement {
    return h(
      'div',
      { class: `actions${row ? ' row' : ''}` },
      ...actions.map((a) =>
        h(
          'button',
          { class: `btn ${a.cls ?? 'btn-green'}`, attrs: a.label ? {} : { 'aria-label': a.icon ?? 'button' }, on: { click: () => this.tap(a.run) } },
          a.icon ? icon(a.icon) : null,
          a.label,
        ),
      ),
    );
  }

  private closeModal(): void {
    if (!this.modalOpen) return;
    this.modalOpen = false;
    this.modalOpts = null;
    $('modal').classList.add('hidden');
    if (this.screen === 'game') this.resumePlay();
  }

  private pausePlay(): void {
    this.clock.pause();
    this.view.setLocked(true);
  }

  private resumePlay(): void {
    if (this.ended || this.lives === 0) return;
    this.view.setLocked(false);
    if (this.playing) this.clock.start();
  }

  // ---------------------------------------------------------------- login, rewards

  private loginAsGuest(): void {
    const id = String(Math.floor(1000 + Math.random() * 9000));
    this.save.player = { kind: 'guest', name: `Guest ${id}` };
    this.persist();
    this.enterMap({ greet: true });
  }

  private enterMap(opts: { greet?: boolean; celebrate?: number } = {}): void {
    this.closeModal();
    this.show('map');
    this.renderTopbar();
    this.renderMap(opts.celebrate);
    if (opts.greet) setTimeout(() => this.greet(), 450);
  }

  /** Welcome gift (first time only), then today's daily bonus if not yet claimed. */
  private greet(): void {
    if (this.screen !== 'map' || this.modalOpen) return;
    if (!this.save.welcomed) {
      this.openModal({
        ribbon: 'Welcome!',
        ribbonClass: 'gold',
        body: [
          icon('gift', 'gift-hero'),
          h('h3', { text: `Hi ${this.save.player?.name ?? 'there'}!` }),
          h('p', { text: `Here are ${WELCOME_COINS} coins to start your journey.` }),
        ],
        actions: [
          {
            label: `Claim ${WELCOME_COINS}`,
            icon: 'coin',
            cls: 'btn-yellow',
            run: () => this.claimCoins(WELCOME_COINS, () => (this.save.welcomed = true), () => this.greet()),
          },
        ],
      });
      return;
    }
    const today = dayKey(new Date());
    const b = dailyBonus(this.save, today, this.premium);
    if (!b.available) return;
    const days = h('div', { class: 'days' });
    for (let d = 1; d <= 7; d++) {
      const amount = DAILY_REWARDS[d - 1] * (this.premium ? 2 : 1);
      const cls = ['day', d < b.day ? 'claimed' : '', d === b.day ? 'today' : '', d === 7 ? 'big' : ''].join(' ');
      days.appendChild(h('div', { class: cls }, h('span', { text: `Day ${d}` }), icon(d === 7 ? 'gift' : 'coin'), h('span', { text: String(amount) })));
    }
    this.openModal({
      ribbon: 'Daily Reward',
      ribbonClass: 'gold',
      body: [
        h('p', { text: b.day > 1 ? `Day ${b.day} streak! Come back tomorrow for more.` : 'Play every day to grow your reward.' }),
        days,
        ...(this.premium ? [h('div', { class: 'demo-note', text: 'Premium: daily rewards doubled' })] : []),
      ],
      actions: [
        {
          label: `Claim ${b.coins}`,
          icon: 'coin',
          cls: 'btn-yellow',
          run: () =>
            this.claimCoins(b.coins, () => {
              claimDailyBonus(this.save, today, this.premium);
              this.save.coins -= b.coins; // claimCoins adds them as they land
            }),
        },
      ],
    });
  }

  /** Coins fly from the popup button into the coin counter, then the popup closes. */
  private claimCoins(amount: number, commit: () => void, after?: () => void): void {
    commit();
    const startCoins = this.save.coins;
    this.save.coins += amount;
    this.persist();
    const btn = document.querySelector('#modal-card .actions .btn') as HTMLElement | null;
    btn?.setAttribute('disabled', '');
    if (this.modalOpts) this.modalOpts = { ...this.modalOpts, onBack: () => undefined };
    const target = this.screen === 'game' ? $('game-coins') : $('chip-coins');
    const n = Math.min(10, Math.max(4, Math.round(amount / 10)));
    this.buzz.success();
    void flyCoins(btn ?? $('modal-card'), target, n, (i) => {
      this.sfx.coin();
      this.setCoinText(Math.round(startCoins + (amount * (i + 1)) / n));
    }).then(() => {
      this.renderTopbar();
      this.closeModal();
      if (after) setTimeout(after, 300);
    });
  }

  private setCoinText(v: number): void {
    $('coin-count').textContent = String(v);
    $('game-coins').textContent = String(v);
  }

  private openCoinsInfo(): void {
    this.openModal({
      ribbon: 'Coins',
      ribbonClass: 'gold',
      closable: true,
      body: [
        icon('coin', 'premium-hero'),
        h('h3', { text: `You have ${this.save.coins} coins` }),
        h('p', {
          text: `Earn coins by clearing levels (more for more stars) and from the daily reward. Spend them on hints (${HINT_COST}) and heart refills (${HEART_REFILL_COST}).`,
        }),
      ],
      actions: [{ label: 'Got it', run: () => this.closeModal() }],
    });
  }

  // ---------------------------------------------------------------- map

  private renderTopbar(): void {
    const p = this.save.player;
    $('player-name').textContent = p?.name ?? 'Guest';
    $('avatar').textContent = (p?.name ?? 'G').charAt(0).toUpperCase();
    this.setCoinText(this.save.coins);
    $('btn-premium').classList.toggle('active', this.premium);
    $('mode-normal').classList.toggle('active', this.mode === 'normal');
    $('mode-hard').classList.toggle('active', this.mode === 'hard');
    $('map-play-label').textContent = `Level ${this.save.unlocked[this.mode]}`;
  }

  private renderMap(celebrate?: number): void {
    this.map.show(
      {
        mode: this.mode,
        unlocked: this.save.unlocked[this.mode],
        stars: this.save.stars[this.mode],
        avatar: (this.save.player?.name ?? 'G').charAt(0).toUpperCase(),
      },
      celebrate,
    );
  }

  private setMode(mode: Mode): void {
    if (mode === 'hard' && !this.premium) {
      this.openPremium();
      return;
    }
    if (this.mode === mode) return;
    this.mode = mode;
    this.renderTopbar();
    this.renderMap();
    if (mode === 'hard') this.toast('Hard mode: bigger boards, 2 hearts.');
  }

  // ---------------------------------------------------------------- level flow

  private openPrelevel(n: number): void {
    const lvl = generateLevel(n, this.mode);
    const par = parSeconds(lvl.arrows.length, this.mode);
    const best = this.save.stars[this.mode][n] ?? 0;
    const target = (stars: number, text: string) =>
      h('div', { class: 'target' }, ...[0, 1, 2].map((k) => icon(k < stars ? 'star' : 'star-empty')), h('span', { class: 't', text }));
    this.openModal({
      ribbon: `Level ${n}`,
      ribbonClass: this.mode === 'hard' ? '' : 'blue',
      closable: true,
      body: [
        h(
          'div',
          { class: 'big-stars' },
          ...[0, 1, 2].map((k) => h('div', { class: `big-star${k === 1 ? ' mid' : ''}${k < best ? ' on' : ''}` }, icon('star-empty'), icon('star', 'fill'))),
        ),
        h('p', { text: this.mode === 'hard' ? `Hard mode - ${lvl.arrows.length} arrows, 2 hearts` : `${lvl.arrows.length} arrows to clear` }),
        h('div', { class: 'targets' }, target(3, `under ${formatTime(par)}`), target(2, `under ${formatTime(twoStarSeconds(par))}`), target(1, 'finish the level')),
      ],
      actions: [{ label: 'Play', icon: 'play', run: () => this.startLevel(n) }],
    });
  }

  private startLevel(n: number): void {
    this.closeModal();
    this.level = n;
    const lvl = generateLevel(n, this.mode);
    this.lives = livesFor(this.mode);
    this.total = lvl.arrows.length;
    this.par = parSeconds(this.total, this.mode);
    this.playing = false;
    this.ended = false;
    this.combo = 0;
    this.clock.reset();
    this.shownStars = 3;
    $('game-title').textContent = `Level ${n}`;
    const tag = $('game-mode');
    tag.textContent = this.mode === 'hard' ? 'HARD' : 'NORMAL';
    tag.classList.toggle('hard', this.mode === 'hard');
    this.renderHearts(false);
    this.renderStarMeter(false);
    this.updateProgress(this.total);
    this.renderHintBadge();
    this.setCoinText(this.save.coins);
    $('timer').textContent = '0:00';
    const tip = this.mode === 'normal' ? TIPS[n] : undefined;
    $('tip').textContent = tip ?? '';
    $('tip').classList.toggle('hidden', !tip);
    this.show('game');
    this.view.load(lvl);
    banner(`Level ${n}`, `3 stars under ${formatTime(this.par)}`);
    this.sfx.levelStart();
  }

  private tick(): void {
    if (this.screen !== 'game' || !this.playing) return;
    const t = this.clock.seconds;
    $('timer').textContent = formatTime(t);
    const s = starsFor(t, this.par);
    if (s < this.shownStars) {
      this.shownStars = s;
      this.renderStarMeter(true);
    }
  }

  private renderStarMeter(animateLoss: boolean): void {
    $('star-meter').replaceChildren(
      ...[0, 1, 2].map((k) => icon(k < this.shownStars ? 'star' : 'star-empty', animateLoss && k === this.shownStars ? 'lost' : '')),
    );
  }

  private renderHearts(animateLoss: boolean): void {
    const max = livesFor(this.mode);
    $('hearts').replaceChildren(
      ...Array.from({ length: max }, (_, i) => icon(i < this.lives ? 'heart' : 'heart-empty', animateLoss && i === this.lives ? 'pop' : '')),
    );
  }

  private updateProgress(remaining: number): void {
    const pct = this.total ? ((this.total - remaining) / this.total) * 100 : 0;
    $('progress-fill').style.width = `${pct}%`;
  }

  private renderHintBadge(): void {
    const b = $('hint-badge');
    if (this.save.hints > 0) b.replaceChildren(String(this.save.hints));
    else b.replaceChildren(icon('coin'), String(HINT_COST));
  }

  private useHint(): void {
    if (!this.playing || this.ended) return;
    if (this.save.hints > 0) {
      this.applyHint();
      return;
    }
    if (this.save.coins < HINT_COST) {
      this.openModal({
        ribbon: 'Need coins',
        ribbonClass: 'gold',
        closable: true,
        body: [
          icon('coin', 'premium-hero'),
          h('p', { text: `A hint costs ${HINT_COST} coins and you have ${this.save.coins}. Clear levels with more stars and claim the daily reward to earn more.` }),
        ],
        actions: [{ label: 'OK', run: () => this.closeModal() }],
      });
      return;
    }
    this.openModal({
      ribbon: 'Hint',
      ribbonClass: 'gold',
      closable: true,
      body: [
        icon('bulb', 'premium-hero'),
        h('h3', { text: 'Out of free hints' }),
        h('p', { text: `Use ${HINT_COST} coins to show an arrow that can move? You have ${this.save.coins}.` }),
      ],
      actions: [{ label: `Use ${HINT_COST}`, icon: 'coin', cls: 'btn-yellow', run: () => { this.closeModal(); this.applyHint(); } }],
    });
  }

  private applyHint(): void {
    const how = spendHint(this.save);
    if (!how) return;
    if (!this.view.showHint()) {
      // Nothing can move right now (all remaining arrows are mid-flight): refund.
      if (how === 'free') this.save.hints++;
      else this.save.coins += HINT_COST;
    }
    this.persist();
    this.renderHintBadge();
    this.setCoinText(this.save.coins);
  }

  private onWin(): void {
    this.playing = false;
    this.ended = true;
    this.clock.pause();
    this.view.setLocked(true);
    const secs = this.clock.seconds;
    const stars = starsFor(secs, this.par);
    const coinsBefore = this.save.coins;
    const { coins, prev } = recordWin(this.save, this.mode, this.level, stars);
    this.persist();
    this.sfx.win();
    this.buzz.success();
    confetti();

    const starEls = [0, 1, 2].map((k) => h('div', { class: `big-star${k === 1 ? ' mid' : ''}` }, icon('star-empty'), icon('star', 'fill')));
    const reward = h('span', { text: '0' });
    const rewardStat = h('div', { class: 'stat' }, h('small', { text: 'Reward' }), h('span', { class: 'reward' }, icon('coin'), reward));
    const level = this.level;
    let hintLine: string;
    if (stars > prev && prev > 0) hintLine = 'New best!';
    else if (stars < 3) hintLine = `Finish under ${formatTime(stars === 2 ? this.par : twoStarSeconds(this.par))} for ${stars + 1} stars.`;
    else hintLine = `Level ${level} mastered!`;

    this.openModal({
      ribbon: stars === 3 ? 'Perfect!' : 'Level Complete!',
      ribbonClass: 'green',
      body: [
        h('div', { class: 'big-stars' }, ...starEls),
        h('div', { class: 'stat-row' }, h('div', { class: 'stat' }, h('small', { text: 'Time' }), h('span', { text: formatTime(secs) })), rewardStat),
        h('p', { text: hintLine }),
      ],
      row: true,
      actions: [
        { label: '', icon: 'map', cls: 'btn-ghost', run: () => this.enterMap({ celebrate: level }) },
        { label: '', icon: 'restart', cls: 'btn-purple', run: () => this.startLevel(level) },
        { label: 'Next', icon: 'play', run: () => this.goNext(level) },
      ],
      onBack: () => this.enterMap({ celebrate: level }),
    });

    // Stars land one by one, then the coin reward counts up and flies to the counter.
    starEls.slice(0, stars).forEach((el, i) =>
      setTimeout(() => {
        el.classList.add('on');
        this.sfx.star(i);
        this.buzz.light();
        setTimeout(() => sparkle(el, 16), 280);
      }, 350 + i * 380),
    );
    setTimeout(() => {
      countUp(reward, 0, coins, 600);
      if (coins <= 0 || !this.modalOpen) return;
      const n = Math.min(8, Math.max(3, Math.round(coins / 5)));
      void flyCoins(rewardStat, $('game-coins'), n, (i) => {
        this.sfx.coin();
        this.setCoinText(Math.round(coinsBefore + (coins * (i + 1)) / n));
      }).then(() => this.setCoinText(this.save.coins));
    }, 450 + stars * 380);
  }

  /** Back to the map, where the finished level's stars land and the marker moves on, then the next level opens. */
  private goNext(level: number): void {
    this.enterMap({ celebrate: level });
    setTimeout(() => {
      if (this.screen === 'map' && !this.modalOpen) this.openPrelevel(level + 1);
    }, 1500);
  }

  private showFail(): void {
    this.sfx.lose();
    const canRefill = this.save.coins >= HEART_REFILL_COST;
    const level = this.level;
    const actions: Action[] = [];
    if (canRefill) actions.push({ label: `Refill hearts ${HEART_REFILL_COST}`, icon: 'coin', cls: 'btn-yellow', run: () => this.refillHearts() });
    actions.push({ label: 'Try again', icon: 'restart', run: () => this.startLevel(level) });
    actions.push({ label: 'Map', icon: 'map', cls: 'btn-ghost', run: () => this.enterMap() });
    this.openModal({
      ribbon: 'Out of Hearts',
      body: [
        icon('heart-empty', 'premium-hero'),
        h('p', { text: 'Every arrow needs a clear path. Look before you tap!' }),
        ...(canRefill ? [] : [h('div', { class: 'demo-note', text: `Refilling hearts costs ${HEART_REFILL_COST} coins (you have ${this.save.coins}).` })]),
      ],
      actions,
      onBack: () => this.enterMap(),
    });
  }

  private refillHearts(): void {
    if (this.save.coins < HEART_REFILL_COST) return;
    this.save.coins -= HEART_REFILL_COST;
    this.persist();
    this.setCoinText(this.save.coins);
    this.lives = livesFor(this.mode);
    this.renderHearts(false);
    this.ended = false;
    this.playing = true;
    this.closeModal();
  }

  private openPause(): void {
    if (this.modalOpen) return;
    const level = this.level;
    this.openModal({
      ribbon: 'Paused',
      ribbonClass: 'blue',
      body: [
        h('p', { text: `Level ${level} - ${formatTime(this.clock.seconds)}` }),
        this.toggleRow('Sound', this.save.sound, (v) => { this.save.sound = v; this.sfx.enabled = v; }),
        this.toggleRow('Vibration', this.save.haptics, (v) => { this.save.haptics = v; this.buzz.enabled = v; }),
      ],
      actions: [
        { label: 'Resume', icon: 'play', run: () => this.closeModal() },
        { label: 'Restart', icon: 'restart', cls: 'btn-purple', run: () => this.startLevel(level) },
        { label: 'Map', icon: 'map', cls: 'btn-ghost', run: () => this.enterMap() },
      ],
      onBack: () => this.closeModal(),
    });
  }

  // ---------------------------------------------------------------- premium

  private openPremium(): void {
    const active = this.premium;
    const perks = h(
      'ul',
      { class: 'perks' },
      h('li', {}, icon('crown'), 'Hard mode: endless tougher levels'),
      h('li', {}, icon('coin'), 'Double daily rewards'),
      h('li', {}, icon('bulb'), '+5 hints every month'),
      h('li', {}, icon('star'), 'Premium crown badge'),
    );
    this.openModal({
      ribbon: 'Premium',
      ribbonClass: 'gold',
      closable: true,
      body: [
        icon('crown', 'premium-hero'),
        active
          ? h('h3', { text: `Active until ${formatDate(this.save.premiumUntil)}` })
          : h('div', { class: 'price' }, `₹${PREMIUM_PRICE_INR} `, h('small', { text: '/ month' })),
        perks,
        h('div', { class: 'demo-note', text: 'Demo mode: no real payment is taken. A real payment gateway will be connected later.' }),
      ],
      actions: active
        ? [
            { label: 'Play Hard mode', icon: 'crown', cls: 'btn-yellow', run: () => { this.closeModal(); this.setMode('hard'); } },
            { label: `Extend 30 days - ₹${PREMIUM_PRICE_INR}`, cls: 'btn-purple', run: () => this.openCheckout() },
          ]
        : [{ label: `Subscribe - ₹${PREMIUM_PRICE_INR}/month`, icon: 'crown', cls: 'btn-yellow', run: () => this.openCheckout() }],
    });
  }

  private openCheckout(): void {
    const card = this.openModal({
      ribbon: 'Checkout',
      ribbonClass: 'purple',
      closable: true,
      body: [
        h(
          'div',
          { class: 'pay-summary' },
          h('div', {}, h('span', { text: 'Outbound Premium' }), h('span', { text: '1 month' })),
          h('div', {}, h('span', { text: 'Account' }), h('span', { text: this.save.player?.name ?? 'Guest' })),
          h('div', { class: 'total' }, h('span', { text: 'Total' }), h('span', { text: `₹${PREMIUM_PRICE_INR}` })),
        ),
        h('div', { class: 'demo-note', text: 'DEMO CHECKOUT - no money will be charged.' }),
      ],
      actions: [
        {
          label: `Pay ₹${PREMIUM_PRICE_INR} (demo)`,
          run: () => {
            card.querySelector('.actions')?.remove();
            card.querySelector('.card-close')?.remove();
            if (this.modalOpts) this.modalOpts = { ...this.modalOpts, closable: false, onBack: () => undefined };
            card.append(h('div', { class: 'spinner' }), h('p', { text: 'Processing payment...' }));
            setTimeout(() => this.premiumSuccess(), 1400);
          },
        },
      ],
    });
  }

  private premiumSuccess(): void {
    activatePremium(this.save);
    this.persist();
    this.renderTopbar();
    this.sfx.win();
    this.buzz.success();
    confetti(40);
    this.openModal({
      ribbon: 'Welcome to Premium',
      ribbonClass: 'gold',
      body: [
        h('div', { class: 'success-tick' }, icon('check')),
        h('h3', { text: 'Premium activated!' }),
        h('p', { text: `Valid until ${formatDate(this.save.premiumUntil)}. +5 hints added.` }),
      ],
      actions: [
        {
          label: 'Play Hard mode',
          icon: 'crown',
          cls: 'btn-yellow',
          run: () => {
            this.closeModal();
            if (this.screen !== 'map') this.enterMap();
            this.setMode('hard');
          },
        },
        { label: 'Done', cls: 'btn-ghost', run: () => this.closeModal() },
      ],
      onBack: () => this.closeModal(),
    });
  }

  // ---------------------------------------------------------------- settings

  private toggleRow(label: string, value: boolean, set: (v: boolean) => void): HTMLElement {
    const sw = h('button', { class: `switch${value ? ' on' : ''}`, attrs: { role: 'switch', 'aria-checked': String(value), 'aria-label': label } });
    sw.onclick = () => {
      const v = !sw.classList.contains('on');
      sw.classList.toggle('on', v);
      sw.setAttribute('aria-checked', String(v));
      set(v);
      this.persist();
      this.sfx.pop();
    };
    return h('div', { class: 'toggle' }, h('span', { text: label }), sw);
  }

  private openSettings(): void {
    const name = this.save.player?.name ?? 'Guest';
    this.openModal({
      ribbon: 'Settings',
      ribbonClass: 'blue',
      closable: true,
      body: [
        h(
          'div',
          { class: 'acct' },
          h('span', { class: 'avatar', text: name.charAt(0).toUpperCase() }),
          h('div', {}, h('b', { text: name }), h('small', { text: this.premium ? `Premium until ${formatDate(this.save.premiumUntil)}` : 'Guest account' })),
        ),
        this.toggleRow('Sound', this.save.sound, (v) => { this.save.sound = v; this.sfx.enabled = v; }),
        this.toggleRow('Vibration', this.save.haptics, (v) => { this.save.haptics = v; this.buzz.enabled = v; }),
        h('button', { class: 'link-btn', text: 'Reset all progress', on: { click: () => this.tap(() => this.confirmReset()) } }),
      ],
      actions: [{ label: 'Log out', cls: 'btn-ghost', run: () => this.logout() }],
    });
  }

  private logout(): void {
    this.closeModal();
    this.save.player = null;
    this.persist();
    this.show('login');
  }

  private confirmReset(): void {
    this.openModal({
      ribbon: 'Reset?',
      closable: true,
      body: [h('p', { text: 'This erases levels, stars, coins and premium on this phone. It cannot be undone.' })],
      actions: [
        {
          label: 'Erase everything',
          cls: '',
          run: () => {
            const player = this.save.player;
            this.save = { ...defaultSave(), player };
            this.persist();
            this.mode = 'normal';
            this.enterMap({ greet: true });
          },
        },
        { label: 'Cancel', cls: 'btn-ghost', run: () => this.openSettings() },
      ],
    });
  }
}

const game = new Game();
if (import.meta.env.DEV) (window as unknown as { __outbound: unknown }).__outbound = game;
