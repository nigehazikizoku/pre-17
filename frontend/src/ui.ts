/**
 * @fileoverview β-test フロントエンド UI（v2 ばね物理・SVG 演出＋バックエンド統合）。
 *
 * 【責務】
 * - `ｖ２.html` の `Sp` ばね物理演算・`playClickTick`・追加順パレットカラー・扇形ダイヤル・下部ドーム展開・
 *   SVG 状態遷移（`pull` / `link` / `waitSend` / `waitRecv` / `ok` / `confirm` / `fly` / `recv` / `fail` / `edit`）を再現する
 * - 初回アクセス時の主要SNS選択オンボーディングおよび起動モード制御を提供する
 * - すべてのデータ操作・送受信・センサー許可は `bindHandlers(handlers)` 経由でバックエンドへ委譲する
 *
 * 【疎結合ルール（厳守）】
 * - `app.ts` / `net.ts` / `sensor.ts` / `store.ts` / `link.ts` を一切 import しない。
 */

import type {
  ContactItem,
  ErrorCode,
  ReceivedRecord,
  SafeLink,
  Session,
  Template,
} from '../../backend/shared/types';
import type { UiHandlers, UiModule } from '../../backend/client/src/contracts';

type ScreenId =
  | 's-ring'
  | 's-wait'
  | 's-ok'
  | 's-fail'
  | 's-confirm'
  | 's-recv'
  | 's-fly'
  | 's-edit';

type FlowStepName =
  | 'home'
  | 'pull'
  | 'link'
  | 'waitSend'
  | 'waitRecv'
  | 'ok'
  | 'confirm'
  | 'fly'
  | 'recv'
  | 'fail'
  | 'edit';

interface DialItemEntry {
  kind: 'single' | 'package' | 'plus';
  id: string;
  label: string;
  title: string;
  subtitle: string;
  hue: number | null;
  innerHues: [number, number] | null;
  itemIds: string[];
  items: ContactItem[];
  contactItem?: ContactItem;
  template?: Template;
}

interface ModeConfig {
  name: string;
  slotWidth: number;
  tiltStep: number;
  dropStep: number;
  cardClass: string;
  savedPos: number;
  items: DialItemEntry[];
}

interface ActiveTransferContext {
  title: string;
  items: ContactItem[];
  isReceiveOnly: boolean;
  origin: 'pull' | 'dome';
}

interface PullDragState {
  y0: number;
  yPrev: number;
  tPrev: number;
  v: number;
  dot: boolean;
  far: boolean;
}

interface FlyDragState {
  off: number;
  yPrev: number;
  tPrev: number;
  v: number;
}

interface PhoneDownState {
  step: FlowStepName;
  px?: number;
  py?: number;
  mv?: number;
}

interface EditContext {
  modeIndex: number;
  itemIndex: number;
  forceNewCard?: boolean;
}

interface OnboardingSnsPreset {
  key: string;
  displayName: string;
  itemLabel: string;
  subLabel: string;
  type: ContactItem['type'];
  service?: string;
  defaultUrl: string;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const GX = 180;
const GY = 380;
const FLOOR = 712;
const PMAX = 225;
const REST = 700;
const MH = 470;
const EMPTY_HUE = 255;

const ONBOARDED_KEY = 'bump_share:onboarded:v1';
const CARD_HUE_PALETTE = [215, 150, 35, 330] as const;

const ONBOARDING_SNS_PRESETS: readonly OnboardingSnsPreset[] = [
  {
    key: 'x',
    displayName: 'X (Twitter)',
    itemLabel: 'X',
    subLabel: 'x.com',
    type: 'sns',
    service: 'x',
    defaultUrl: 'https://x.com/',
  },
  {
    key: 'instagram',
    displayName: 'Instagram',
    itemLabel: 'Instagram',
    subLabel: 'instagram.com',
    type: 'sns',
    service: 'instagram',
    defaultUrl: 'https://www.instagram.com/',
  },
  {
    key: 'line',
    displayName: 'LINE',
    itemLabel: 'LINE',
    subLabel: 'line.me',
    type: 'sns',
    service: 'line',
    defaultUrl: 'https://line.me/',
  },
  {
    key: 'github',
    displayName: 'GitHub',
    itemLabel: 'GitHub',
    subLabel: 'github.com',
    type: 'sns',
    service: 'github',
    defaultUrl: 'https://github.com/',
  },
  {
    key: 'tiktok',
    displayName: 'TikTok',
    itemLabel: 'TikTok',
    subLabel: 'tiktok.com',
    type: 'sns',
    service: 'tiktok',
    defaultUrl: 'https://www.tiktok.com/',
  },
  {
    key: 'youtube',
    displayName: 'YouTube',
    itemLabel: 'YouTube',
    subLabel: 'youtube.com',
    type: 'sns',
    service: 'youtube',
    defaultUrl: 'https://www.youtube.com/',
  },
  {
    key: 'bereal',
    displayName: 'BeReal',
    itemLabel: 'BeReal',
    subLabel: 'bere.al',
    type: 'sns',
    defaultUrl: 'https://bere.al/',
  },
  {
    key: 'web',
    displayName: 'Webサイト',
    itemLabel: 'Webサイト',
    subLabel: 'ポートフォリオ等',
    type: 'url',
    defaultUrl: 'https://example.com/',
  },
];

const VERIFY_EMOJIS = [
  '🦊', '🐳', '🦉', '🦄', '🐙', '🐝', '🦋', '🐢',
  '🌸', '🍀', '🌙', '⚡', '🔥', '💎', '🎈', '🎸',
  '🚀', '🎯', '🧭', '🪐', '🍎', '🍋', '🍉', '☕',
];

const ERROR_MESSAGES: Record<ErrorCode, string> = {
  INVALID_LINK: 'リンク形式が不正です（https://, tel:, mailto:）',
  PERMISSION_DENIED: 'センサー許可が拒否されました。中央タップでも照合できます。',
  MATCH_TIMEOUT: '相手とタイミングが合いませんでした',
  SEND_FAILED: 'データ送信に失敗しました',
  DISCONNECTED: 'サーバー接続が切れました',
  STORAGE_FAILED: '端末ストレージへの保存に失敗しました',
};

function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}

function hostOf(u: string): string {
  const m = String(u || '')
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .split(/[/?#]/)[0];
  return (m ?? '').toLowerCase();
}

function hueForOrderIndex(index: number): number {
  const len = CARD_HUE_PALETTE.length;
  const safeIndex = ((index % len) + len) % len;
  return CARD_HUE_PALETTE[safeIndex] ?? 215;
}

function resolvePackageHues(
  resolvedItems: ContactItem[],
  fallbackIdx: number,
  itemHueById: Map<string, number>,
  prevHues: [number, number] | null,
): [number, number] {
  let colorA: number;
  let colorB: number;

  if (resolvedItems.length === 0) {
    colorA = hueForOrderIndex(fallbackIdx);
    colorB = (colorA + 45) % 360;
  } else if (resolvedItems.length === 1) {
    colorA = itemHueById.get(resolvedItems[0]!.id) ?? hueForOrderIndex(fallbackIdx);
    colorB = (colorA + 45) % 360;
  } else {
    colorA = itemHueById.get(resolvedItems[0]!.id) ?? hueForOrderIndex(0);
    let secondHue: number | null = null;
    for (let i = 1; i < resolvedItems.length; i += 1) {
      const candidate = itemHueById.get(resolvedItems[i]!.id);
      if (candidate !== undefined && candidate !== colorA) {
        secondHue = candidate;
        break;
      }
    }
    colorB = secondHue ?? (colorA + 45) % 360;
  }

  let topHue = colorA;
  let bottomHue = colorB;

  if (prevHues !== null) {
    const [prevTop, prevBottom] = prevHues;
    if (topHue === prevTop || bottomHue === prevBottom) {
      topHue = colorB;
      bottomHue = colorA;
    }
  }

  return [topHue, bottomHue];
}

function isOnboarded(): boolean {
  try {
    if (typeof localStorage === 'undefined') {
      return true;
    }
    return localStorage.getItem(ONBOARDED_KEY) === '1';
  } catch {
    return true;
  }
}

function markOnboarded(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ONBOARDED_KEY, '1');
    }
  } catch {
    // ignore storage restriction
  }
}

function deriveVerificationBadge(sessionId: string): { emoji: string; code: string } {
  let hash = 2166136261;
  for (let i = 0; i < sessionId.length; i += 1) {
    hash ^= sessionId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  const emoji = VERIFY_EMOJIS[unsigned % VERIFY_EMOJIS.length] ?? '✨';
  const num = 100 + ((unsigned >>> 8) % 900);
  return { emoji, code: String(num) };
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('ja-JP', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function glyphMarkup(kind: 'alert' | 'info', color: string): string {
  const g = color === 'f-sel';
  if (kind === 'alert') {
    return (
      `<rect ${g ? 'fill="url(#sga)"' : `class="${color}"`} x="-14" y="-79" width="28" height="116" rx="6"/>` +
      `<circle ${g ? 'style="fill:var(--sel-b)"' : `class="${color}"`} cx="0" cy="65" r="14"/>`
    );
  }
  return (
    `<circle ${g ? 'style="fill:var(--sel-a)"' : `class="${color}"`} cx="0" cy="-65" r="14"/>` +
    `<rect ${g ? 'fill="url(#sgi)"' : `class="${color}"`} x="-14" y="-37" width="28" height="116" rx="6"/>`
  );
}

/* ==========================================================================
   Spring Engine (`Sp` & RAF Ticker, faithful port of ｖ２.html)
   ========================================================================== */

type TickerFn = (dt: number, now: number) => boolean | void;

const allSprings: Sp[] = [];
const tickers: TickerFn[] = [];
let rafId = 0;
let lastFrameTime = 0;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function kickEngine(): void {
  if (!rafId && typeof requestAnimationFrame === 'function') {
    lastFrameTime = performance.now();
    rafId = requestAnimationFrame(stepFrame);
  }
}

function stepFrame(now: number): void {
  rafId = 0;
  const dt = Math.min(0.033, (now - lastFrameTime) / 1000);
  lastFrameTime = now;
  for (let i = tickers.length - 1; i >= 0; i -= 1) {
    if (tickers[i]!(dt, now) === false) {
      tickers.splice(i, 1);
    }
  }
  let anyActive = false;
  for (let j = 0; j < allSprings.length; j += 1) {
    const s = allSprings[j]!;
    if (s.on) {
      anyActive = true;
      s.step(dt);
    }
  }
  if (anyActive || tickers.length > 0) {
    rafId = requestAnimationFrame(stepFrame);
  }
}

function addTicker(fn: TickerFn): void {
  if (tickers.indexOf(fn) < 0) {
    tickers.push(fn);
  }
  kickEngine();
}

class Sp {
  x: number;
  v: number;
  t: number;
  k: number;
  d: number;
  fn: (x: number, v: number) => void;
  e: number;
  on: boolean;
  done: (() => void) | null;
  timer: ReturnType<typeof setTimeout> | null;

  constructor(
    x: number,
    k: number,
    d: number,
    fn?: ((x: number, v: number) => void) | null,
    e?: number,
  ) {
    this.x = x;
    this.v = 0;
    this.t = x;
    this.k = k;
    this.d = d;
    this.fn = fn ?? (() => {});
    this.e = e ?? 0.001;
    this.on = false;
    this.done = null;
    this.timer = null;
    allSprings.push(this);
  }

  step(dt: number): void {
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i += 1) {
      const a = -this.k * (this.x - this.t) - this.d * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    if (Math.abs(this.x - this.t) < this.e && Math.abs(this.v) < this.e * 30) {
      this.x = this.t;
      this.v = 0;
      this.on = false;
      this.fn(this.x, 0);
      this.fire();
      return;
    }
    this.fn(this.x, this.v);
  }

  fire(): void {
    if (this.done) {
      const f = this.done;
      this.done = null;
      f();
    }
  }

  set(x: number): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.x = x;
    this.t = x;
    this.v = 0;
    this.on = false;
    this.done = null;
    this.fn(x, 0);
  }

  go(t: number, v?: number): void {
    this.t = t;
    if (v !== undefined) {
      this.v = v;
    }
    if (prefersReducedMotion()) {
      this.x = t;
      this.v = 0;
      this.on = false;
      this.fn(t, 0);
      this.fire();
      return;
    }
    this.on = true;
    kickEngine();
  }
}

/* ==========================================================================
   Audio Click Tick & Haptics (`playClickTick`)
   ========================================================================== */

let audioCtx: AudioContext | null = null;

function playClickTick(freq = 1100): void {
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtor) {
      if (!audioCtx) {
        audioCtx = new AudioCtor();
      }
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume();
      }
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(180, now + 0.025);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.03);
    }
  } catch {
    // ignore audio block
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(8);
    } catch {
      // ignore
    }
  }
}

function vibratePattern(pattern: number | number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // ignore
    }
  }
}

/* ==========================================================================
   Module State & External Hooks
   ========================================================================== */

let boundHandlers: UiHandlers | null = null;
let manualTapTrigger: (() => boolean) | null = null;

let currentItems: ContactItem[] = [];
let currentTemplates: Template[] = [];
let currentHistory: ReceivedRecord[] = [];
let currentReceivedLinks: SafeLink[] = [];

let activeTransfer: ActiveTransferContext | null = null;
let matchedSession: Session | null = null;
let closeEditorAfterSave = false;
let isBulkSavingOnboarding = false;
let onboardingSaveError: ErrorCode | null = null;
let themeOverride: 'system' | 'light' | 'dark' = 'system';

/**
 * `main.ts` から手動接触テスト関数を注入するためのフック（疎結合維持）。
 */
export function bindManualTapTrigger(trigger: () => boolean): void {
  manualTapTrigger = trigger;
}

/**
 * `main.ts` から起動時のローカル保存データ（`store`）を初期反映するフック（疎結合維持）。
 */
export function hydrateInitialData(
  items: ContactItem[],
  templates: Template[],
  history: ReceivedRecord[] = [],
): void {
  currentItems = items.map((i) => ({ ...i }));
  currentTemplates = templates.map((t) => ({ ...t, itemIds: [...t.itemIds] }));
  currentHistory = history.slice();
  if (mounted) {
    rebuildModesData(true);
    renderHistoryMenu();
  }
}

/* ==========================================================================
   Mounted DOM + Physics Runtime Controller
   ========================================================================== */

let mounted = false;

// DOM refs populated on mount
let phoneEl!: HTMLDivElement;
let stageRootEl!: HTMLDivElement;
let svgEl!: SVGSVGElement;
let homeEl!: HTMLDivElement;
let dialStageEl!: HTMLDivElement;
let dialWheelEl!: HTMLDivElement;
let bottomCircleEl!: HTMLDivElement;
let zoneEl!: HTMLDivElement;
let pageDotEls: HTMLElement[] = [];
let infoEl!: HTMLDivElement;
let infTitleEl!: HTMLDivElement;
let infSubEl!: HTMLDivElement;
let pbarEl!: HTMLDivElement;
let plabEl!: HTMLSpanElement;
let pdotEl!: HTMLDivElement;
let menuScrimEl!: HTMLDivElement;
let menuSheetEl!: HTMLDivElement;
let menuScrollEl!: HTMLDivElement;
let themeBtnEl!: HTMLButtonElement;

let editEl!: HTMLDivElement;
let edCardEl!: HTMLDivElement;
let edPkgEl!: HTMLDivElement;
let edTitleInput!: HTMLInputElement;
let edTypeSelect!: HTMLSelectElement;
let edServiceSelect!: HTMLSelectElement;
let edUrlInput!: HTMLInputElement;
let edCardDelBtn!: HTMLButtonElement;
let edCardErrEl!: HTMLDivElement;
let edPkgNameInput!: HTMLInputElement;
let edPkgListEl!: HTMLDivElement;
let edPkgDelBtn!: HTMLButtonElement;
let edPkgErrEl!: HTMLDivElement;

let waitOverlayEl!: HTMLDivElement;
let waitTopHintEl!: HTMLDivElement;
let confirmOverlayEl!: HTMLDivElement;
let cfVerifyEl!: HTMLDivElement;
let cfCardEl!: HTMLDivElement;
let flyOverlayEl!: HTMLDivElement;
let recvOverlayEl!: HTMLDivElement;
let recvListEl!: HTMLDivElement;
let onboardOverlayEl!: HTMLDivElement;
let onboardGridEl!: HTMLDivElement;
let onboardStatusEl!: HTMLDivElement;
let onboardErrEl!: HTMLDivElement;
let onboardStartBtn!: HTMLButtonElement;
let phoneToastEl!: HTMLDivElement;

// SVG refs
let sWaitWg!: SVGGElement;
let sWaitWgr!: SVGGElement;
let sWaitArcg!: SVGGElement;
let sWaitLkc!: SVGGElement;
let sWaitLkr!: SVGCircleElement;
let sWaitRipEls: SVGElement[] = [];
let sFlyFi!: SVGGElement;
let sFlyFh!: SVGGElement;
let sFlyFt1!: SVGRectElement;
let sFlyFt2!: SVGRectElement;
let sFailFg!: SVGGElement;
let sFailText!: SVGTextElement;
let sConfirmTitle!: SVGTextElement;
let sConfirmEmoji!: SVGTextElement;
let sConfirmCode!: SVGTextElement;
let sConfirmYes!: SVGGElement;
let sConfirmNo!: SVGGElement;
let sRecvRg!: SVGGElement;
let sRecvRgw!: SVGGElement;
let sRecvWl1!: SVGPathElement;
let sRecvWl2!: SVGPathElement;
let sRecvWl3!: SVGPathElement;
let sRecvWc1!: SVGPathElement;
let sRecvWc3!: SVGPathElement;
let sRecvBubEls: SVGCircleElement[] = [];

interface AnimatedSvgEl extends SVGElement {
  _sp?: Sp;
  _d?: number;
}

// Runtime variables
let HS = 1;
let HH = -1;
let curScreen: ScreenId = 's-ring';
let curStep: FlowStepName = 'home';
let busy = false;
let stepTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let deferredHueTimer: ReturnType<typeof setTimeout> | null = null;
let recvCardsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingRecvReveal = false;

// Dial state
const modes: [ModeConfig, ModeConfig] = [
  {
    name: '単一リンク',
    slotWidth: 94,
    tiltStep: 11,
    dropStep: 19,
    cardClass: '',
    savedPos: 0,
    items: [],
  },
  {
    name: 'パッケージ',
    slotWidth: 178,
    tiltStep: 15,
    dropStep: 36,
    cardClass: 'package-card',
    savedPos: 0,
    items: [],
  },
];

let currentModeIndex = 1;
let currentPos = 0;
let cardElements: HTMLDivElement[] = [];
let isTransitioning = false;
let onboardingOpen = false;
let onboardSelectedKeys: string[] = [];
let isDragging = false;
let startX = 0;
let startY = 0;
let startPos = 0;
let lastDetent = 0;
let snapAnimId: number | null = null;
let gesture: '' | 'pull' | 'down' | 'rotate' = '';
let onSel = false;
let pullOn = false;
let pullDrag: PullDragState | null = null;
let downCard: HTMLElement | null = null;
let lastTap = { t: 0, i: -1, m: -1 };
let dnDy = 0;
let rotS: Array<{ t: number; p: number }> = [];
let menuOpen = false;
let infoKey = '';
let pairKey = '';

// Editor state
let currentEditTarget: { modeIndex: number; itemId?: string; templateId?: string } | null = null;
let pkgSelectedIds = new Set<string>();

// Springs
let infoSp!: Sp;
let infoVis!: Sp;
let dep!: Sp;
let dnSp!: Sp;
let pullP!: Sp;
let dotS!: Sp;
let cmp!: Sp;
let menuSp!: Sp;
let posSp!: Sp;
let edSp!: Sp;
let wgs!: Sp;
let arcS!: Sp;
let angSp!: Sp;
let fsx!: Sp;
let yesP!: Sp;
let noP!: Sp;
let LY: [Sp, Sp, Sp];

// Wait animation state
const W = {
  ang: 0,
  om: 0,
  arc: 0,
  arcom: 0,
  mode: 'spin' as 'spin' | 'settle' | 'drop' | 'land' | 'rest',
  t: 0,
  ripple: false,
  link: false,
  dy: 0,
  y: -150,
  vy: 0,
  fl: FLOOR,
  bn: false,
};
let settleCb: (() => void) | null = null;

// Fly animation state
const F = {
  y: REST,
  vy: 0,
  t: 0,
  tl: 0,
  ph: 'idle' as 'idle' | 'drag' | 'back' | 'launch' | 'gone',
};

// Liquid animation state
const LOFF: [number, number, number] = [0, 95, 185];
const WT = { t0: 0, ph: 0, sa: 0 };
const BS: Array<{ x: number; y: number; r: number; vy: number; ph: number }> = [];

function getById<T extends Element>(root: ParentNode, id: string): T {
  const found = root.querySelector(`#${id}`);
  if (!found) {
    throw new Error(`Missing element #${id}`);
  }
  return found as T;
}

function showPhoneToast(msg: string, ms = 3000): void {
  if (!mounted) {
    return;
  }
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  phoneToastEl.textContent = msg;
  phoneToastEl.classList.add('on');
  toastTimer = setTimeout(() => {
    phoneToastEl.classList.remove('on');
    toastTimer = null;
  }, ms);
}

function setHue(h: number): void {
  HH = h;
  phoneEl.style.setProperty('--h', String(Math.round(h)));
  const L: Array<[number, number, number]> = [
    [0, 93, 80],
    [0.18, 78, 75],
    [0.4, 56, 78],
    [0.55, 46, 80],
    [0.7, 44, 75],
    [0.85, 50, 85],
    [1, 52, 90],
  ];
  const lg = svgEl.querySelector('#lg');
  if (lg) {
    const ls = lg.children;
    for (let i = 0; i < ls.length && i < L.length; i += 1) {
      const [t, lVal, sVal] = L[i]!;
      const hue = h + 70 * Math.max(0, (t - 0.4) / 0.6);
      ls[i]!.setAttribute('stop-color', `hsl(${hue.toFixed(0)} ${sVal}% ${lVal}%)`);
    }
  }
  const G: Array<[number, number, number]> = [
    [h + 70, 92, 50],
    [h + 70, 92, 50],
    [h + 35, 72, 46],
    [h, 80, 46],
    [h, 60, 92],
  ];
  const gg = svgEl.querySelector('#gg');
  if (gg) {
    const gs = gg.children;
    for (let j = 0; j < gs.length && j < G.length; j += 1) {
      const [gh, gsVal, glVal] = G[j]!;
      gs[j]!.setAttribute('stop-color', `hsl(${gh.toFixed(0)} ${gsVal}% ${glVal}%)`);
    }
  }
}

function fitStage(): void {
  if (!mounted) {
    return;
  }
  const pw = phoneEl.clientWidth || 360;
  const ph = phoneEl.clientHeight || 800;
  HS = Math.min(pw / 360, ph / 800);
  const offsetX = (pw - 360 * HS) / 2;
  const offsetY = (ph - 800 * HS) / 2;
  stageRootEl.style.transform = `translate(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px) scale(${HS.toFixed(4)})`;
}

function applyThemeMode(): void {
  if (!mounted) {
    return;
  }
  const root = document.documentElement;
  if (themeOverride === 'system') {
    root.removeAttribute('data-theme');
    phoneEl.removeAttribute('data-mode');
    themeBtnEl.textContent = 'テーマ: 自動';
  } else if (themeOverride === 'dark') {
    root.setAttribute('data-theme', 'dark');
    phoneEl.setAttribute('data-mode', 'dark');
    themeBtnEl.textContent = 'テーマ: ダーク';
  } else {
    root.setAttribute('data-theme', 'light');
    phoneEl.setAttribute('data-mode', 'light');
    themeBtnEl.textContent = 'テーマ: ライト';
  }
}

/* ==========================================================================
   Dynamic Data -> Dial Modes Mapping
   ========================================================================== */

function buildModeEntries(): void {
  const byId = new Map(currentItems.map((it) => [it.id, it]));
  const itemHueById = new Map<string, number>();

  // Mode 0: Single links (narrow bars) — 追加順パレット [215, 150, 35, 330] 循環
  const singleEntries: DialItemEntry[] = currentItems.map((item, idx) => {
    const hue = hueForOrderIndex(idx);
    itemHueById.set(item.id, hue);
    return {
      kind: 'single',
      id: item.id,
      label: String(idx + 1),
      title: item.label,
      subtitle: hostOf(item.value) || item.value,
      hue,
      innerHues: null,
      itemIds: [item.id],
      items: [item],
      contactItem: item,
    };
  });
  singleEntries.push({
    kind: 'plus',
    id: '__plus_single__',
    label: '+',
    title: 'リンクを追加 / 受信のみ',
    subtitle: 'タップで追加 ・ ↓で履歴 ・ ↑で空送信',
    hue: null,
    innerHues: null,
    itemIds: [],
    items: [],
  });
  modes[0].items = singleEntries;

  // Mode 1: Packages / Presets (wide bars) — 内包リンク色から2色決定＋直前パッケージと色被り時は上下反転
  let prevPkgHues: [number, number] | null = null;
  const pkgEntries: DialItemEntry[] = currentTemplates.map((tpl, idx) => {
    const resolved = tpl.itemIds
      .map((id) => byId.get(id))
      .filter((it): it is ContactItem => Boolean(it));
    const [topHue, bottomHue] = resolvePackageHues(resolved, idx, itemHueById, prevPkgHues);
    prevPkgHues = [topHue, bottomHue];
    const shortLabel = tpl.name.length <= 5 ? tpl.name : `P${idx + 1}`;
    return {
      kind: 'package',
      id: tpl.id,
      label: shortLabel,
      title: tpl.name,
      subtitle: `${resolved.length}件のリンクを一括送信`,
      hue: topHue,
      innerHues: [topHue, bottomHue],
      itemIds: resolved.map((i) => i.id),
      items: resolved,
      template: tpl,
    };
  });
  if (pkgEntries.length === 0 && currentItems.length > 0) {
    const [topHue, bottomHue] = resolvePackageHues(currentItems, 0, itemHueById, null);
    pkgEntries.push({
      kind: 'package',
      id: '__all_pkg__',
      label: 'すべて',
      title: 'すべてのリンク',
      subtitle: `${currentItems.length}件のリンクを一括送信`,
      hue: topHue,
      innerHues: [topHue, bottomHue],
      itemIds: currentItems.map((i) => i.id),
      items: [...currentItems],
    });
  }
  pkgEntries.push({
    kind: 'plus',
    id: '__plus_pkg__',
    label: '+',
    title: 'パッケージ作成 / 受信のみ',
    subtitle: 'タップで作成 ・ ↓で履歴 ・ ↑で空送信',
    hue: null,
    innerHues: null,
    itemIds: [],
    items: [],
  });
  modes[1].items = pkgEntries;
}

function syncPageDots(): void {
  pageDotEls.forEach((dot, i) => dot.classList.toggle('active', i === currentModeIndex));
}

function wrapSlot(offset: number, total: number): number {
  if (total <= 2) {
    return offset;
  }
  const half = total / 2;
  return (((offset + half) % total) + total) % total - half;
}

function selIdx(): number {
  const n = modes[currentModeIndex]!.items.length || 1;
  if (n <= 2) {
    return clamp(-Math.round(currentPos), 0, n - 1);
  }
  return (((-Math.round(currentPos)) % n) + n) % n;
}

function currentEntry(): DialItemEntry {
  const list = modes[currentModeIndex]!.items;
  return list[selIdx()] ?? list[0]!;
}

function clampPosForTotal(pos: number, total: number): number {
  if (total <= 2) {
    return clamp(pos, -(total - 1) - 0.25, 0.25);
  }
  return pos;
}

function drawInfo(): void {
  infoEl.style.opacity = String(clamp(infoSp.x, 0, 1) * clamp(infoVis.x, 0, 1));
  infoEl.style.transform = `translateY(${((1 - infoSp.x) * 14).toFixed(2)}px)`;
}

function refreshInfo(force = false): void {
  const i = selIdx();
  const entry = currentEntry();
  const key = `${currentModeIndex}:${i}:${entry.id}:${entry.title}:${entry.subtitle}`;
  if (key === infoKey && !force) {
    return;
  }
  infoKey = key;
  const isEmpty = entry.kind === 'plus' || entry.itemIds.length === 0;
  phoneEl.toggleAttribute('data-empty', isEmpty);
  infTitleEl.textContent = entry.title;
  infSubEl.textContent = entry.subtitle;
  infoSp.set(0);
  infoSp.go(1);
}

function updSel(force = false): void {
  if (deferredHueTimer !== null) {
    clearTimeout(deferredHueTimer);
    deferredHueTimer = null;
  }
  const entry = currentEntry();
  const h = entry.hue === null ? EMPTY_HUE : entry.hue;
  refreshInfo(force);
  if (h !== HH || force) {
    setHue(h);
  }
  const inn = entry.innerHues;
  const innKey = inn ? `${inn[0]},${inn[1]}` : '';
  const key = `${currentModeIndex}:${selIdx()}:${entry.id}:${h}:${innKey}`;
  if (key !== pairKey || force) {
    pairKey = key;
    phoneEl.style.setProperty('--sel-a', inn ? `hsl(${inn[0]} 72% var(--ringL))` : 'var(--sel)');
    phoneEl.style.setProperty('--sel-b', inn ? `hsl(${inn[1]} 72% var(--ringL))` : 'var(--sel)');
  }
}

function buildWheelCards(mi: number): void {
  dialWheelEl.innerHTML = '';
  const mode = modes[mi]!;
  cardElements = mode.items.map((item, i) => {
    const card = document.createElement('div');
    card.className = `card-item${mode.cardClass ? ` ${mode.cardClass}` : ''}`;
    card.dataset.i = String(i);
    card.textContent = item.label;
    const h = item.hue;
    const inn = item.innerHues;
    card.style.background =
      h === null
        ? 'var(--p-ol)'
        : inn
          ? `linear-gradient(180deg,hsl(${inn[0]} 72% var(--ringL)),hsl(${inn[1]} 72% var(--ringL)))`
          : `hsl(${h} 70% var(--ringL))`;
    card.style.color = h === null ? 'var(--p-on)' : 'var(--p-onpr)';
    dialWheelEl.appendChild(card);
    return card;
  });
}

function renderSingleCard(
  card: HTMLElement,
  index: number,
  total: number,
  pos: number,
  deploy: number,
  mode: ModeConfig,
): void {
  const rel = wrapSlot(index + pos, total);
  const x = rel * mode.slotWidth;
  const baseY = Math.pow(Math.abs(rel), 1.9) * mode.dropStep;
  const tilt = rel * mode.tiltStep;
  const c = Math.max(0, deploy);
  const sinkY = (1 - c) * 105;
  const scaleY = 0.02 + c * 0.98;
  const opacity = c <= 0.05 ? 0 : c < 0.2 ? (c - 0.05) / 0.15 : 1;
  card.style.zIndex = String(10 - Math.round(Math.abs(rel)));
  card.style.transform = `translate(${x.toFixed(2)}px, ${(baseY + sinkY).toFixed(2)}px) rotate(${tilt.toFixed(2)}deg) scaleY(${scaleY.toFixed(3)})`;
  card.style.opacity = String(opacity);
}

function renderAllCards(deploy: number): void {
  const total = cardElements.length;
  const mode = modes[currentModeIndex]!;
  cardElements.forEach((card, i) => renderSingleCard(card, i, total, currentPos, deploy, mode));
}

function applyDeploy(): void {
  const total = cardElements.length;
  const mode = modes[currentModeIndex]!;
  const sel = selIdx();
  cardElements.forEach((card, i) => {
    if (pullOn && i === sel) {
      card.style.opacity = '0';
      return;
    }
    renderSingleCard(card, i, total, currentPos, dep.x, mode);
  });
}

function rebuildModesData(preservePos = true): void {
  buildModeEntries();
  for (let m = 0; m < 2; m += 1) {
    const len = modes[m]!.items.length;
    if (!preservePos || len <= 1) {
      modes[m]!.savedPos = 0;
    } else if (len <= 2) {
      modes[m]!.savedPos = clamp(Math.round(modes[m]!.savedPos), -(len - 1), 0);
    }
  }
  const activeLen = modes[currentModeIndex]!.items.length;
  currentPos = clampPosForTotal(modes[currentModeIndex]!.savedPos, activeLen);
  lastDetent = Math.round(currentPos);
  buildWheelCards(currentModeIndex);
  updSel(true);
  applyDeploy();
}

function updateWheel(pos: number): void {
  const total = cardElements.length || 1;
  currentPos = clampPosForTotal(pos, total);
  modes[currentModeIndex]!.savedPos = currentPos;
  const d = Math.round(currentPos);
  if (d !== lastDetent) {
    lastDetent = d;
    playClickTick(1100);
    updSel();
  }
  applyDeploy();
}

function snapToNearest(): void {
  const total = cardElements.length || 1;
  let target = Math.round(currentPos);
  if (total <= 2) {
    target = clamp(target, -(total - 1), 0);
  }
  function step(): void {
    const diff = target - currentPos;
    if (Math.abs(diff) < 0.01) {
      updateWheel(target);
      snapAnimId = null;
      return;
    }
    updateWheel(currentPos + diff * 0.28);
    snapAnimId = requestAnimationFrame(step);
  }
  snapAnimId = requestAnimationFrame(step);
}

function flingDial(vInit: number): void {
  let v = vInit;
  let prev = performance.now();
  const total = cardElements.length || 1;
  function step(now: number): void {
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    v *= Math.exp(-dt * 2.6);
    const nextPos = currentPos + v * dt;
    updateWheel(nextPos);
    if (total <= 2 && (nextPos <= -(total - 1) - 0.15 || nextPos >= 0.15)) {
      snapAnimId = null;
      snapToNearest();
      return;
    }
    if (Math.abs(v) < 1.1) {
      snapAnimId = null;
      snapToNearest();
      return;
    }
    snapAnimId = requestAnimationFrame(step);
  }
  snapAnimId = requestAnimationFrame(step);
}

function drawDn(): void {
  const si = selIdx();
  const card = cardElements[si];
  if (!card) {
    return;
  }
  renderSingleCard(card, si, cardElements.length, currentPos, dnSp.x, modes[currentModeIndex]!);
}

function isHomeInteractive(): boolean {
  return curStep === 'home' && !busy && !menuOpen && !onboardingOpen;
}

function pkgMode(): boolean {
  return currentModeIndex === 1;
}

function drawPull(): void {
  const p = pullP.x;
  const wb = pkgMode() ? 148 : 68;
  const t = pkgMode() ? clamp(cmp.x, 0, 1.12) : clamp(p / PMAX, 0, 1);
  const w = wb - (wb - 28) * t;
  const h = 280 - 164 * t;
  const cy = 584 - p;
  pbarEl.style.width = `${Math.max(8, w).toFixed(2)}px`;
  pbarEl.style.height = `${Math.max(8, h).toFixed(2)}px`;
  pbarEl.style.left = `${(180 - w / 2).toFixed(2)}px`;
  pbarEl.style.top = `${(cy - h / 2).toFixed(2)}px`;
  pbarEl.style.borderRadius = `${(8 - 2 * Math.min(1, t)).toFixed(2)}px`;
  plabEl.style.opacity = String(clamp(1 - t * 2.5, 0, 1));
  pdotEl.style.left = '166px';
  pdotEl.style.top = '431px';
  pdotEl.style.transform = `scale(${Math.max(0, dotS.x).toFixed(3)})`;
}

function showPull(on: boolean): void {
  pbarEl.style.display = on ? 'flex' : 'none';
  pdotEl.style.display = on ? 'block' : 'none';
}

function beginPull(): void {
  if (pullOn) {
    return;
  }
  updateWheel(Math.round(currentPos));
  updSel(true);
  pullOn = true;
  plabEl.textContent = currentEntry().label;
  pullP.set(0);
  dotS.set(0);
  cmp.set(0);
  showPull(true);
  drawPull();
  applyDeploy();
  infoVis.go(0);
}

function endPullVisual(): void {
  pullOn = false;
  showPull(false);
  applyDeploy();
  infoVis.go(1);
}

function resetHome(delay = true): void {
  if (menuOpen) {
    menuOpen = false;
    menuSp.set(0);
    menuSheetEl.classList.remove('on');
    menuScrimEl.style.pointerEvents = 'none';
  }
  pullOn = false;
  pullP.set(0);
  dotS.set(0);
  cmp.set(0);
  showPull(false);
  infoVis.set(1);
  dep.set(0);
  if (!delay) {
    dep.go(1);
  } else {
    dep.timer = setTimeout(() => {
      dep.go(1);
    }, 180);
  }
}

function switchModeWithWave(nextModeIndex: number, startDeploy?: number): void {
  if (isTransitioning || nextModeIndex === currentModeIndex || !isHomeInteractive() || pullOn) {
    return;
  }
  isTransitioning = true;
  if (snapAnimId !== null) {
    cancelAnimationFrame(snapAnimId);
    snapAnimId = null;
  }
  pageDotEls.forEach((dot, i) => dot.classList.toggle('active', i === nextModeIndex));
  const oldMode = modes[currentModeIndex]!;
  const oldCards = cardElements.slice();
  const oldPos = currentPos;
  const oldTotal = oldCards.length;
  const centre0 = selIdx();
  const sd = startDeploy ?? 1;

  const getWaveDelay = (rel: number): number => {
    const q = Math.round(rel);
    return (q === 0 ? 0 : q < 0 ? -q : 2 + q) * 95;
  };
  const oldDelays = oldCards.map((_, i) => getWaveDelay(wrapSlot(i + oldPos, oldTotal)));
  const retractDur = 280;
  const phase1End = (oldDelays.length > 0 ? Math.max(...oldDelays) : 0) + retractDur;
  playClickTick(1050);
  setTimeout(() => playClickTick(900), 140);
  setTimeout(() => playClickTick(760), 280);

  const startTime = performance.now();

  function expand(): void {
    const nm = modes[currentModeIndex]!;
    const nc = cardElements;
    const nt = nc.length;
    const nd = nc.map((_, i) => getWaveDelay(wrapSlot(i + currentPos, nt)));
    const expandDur = 340;
    const end = (nd.length > 0 ? Math.max(...nd) : 0) + expandDur;
    playClickTick(880);
    setTimeout(() => playClickTick(1060), 140);
    setTimeout(() => playClickTick(1260), 280);
    const st = performance.now();
    function anim(now: number): void {
      const elapsed = now - st;
      nc.forEach((card, i) => {
        const lt = (elapsed - (nd[i] ?? 0)) / expandDur;
        let v: number;
        if (lt <= 0) {
          v = 0;
        } else if (lt >= 1) {
          v = 1;
        } else {
          const c1 = 1.25;
          const c3 = c1 + 1;
          v = 1 + c3 * Math.pow(lt - 1, 3) + c1 * Math.pow(lt - 1, 2);
        }
        renderSingleCard(card, i, nt, currentPos, v, nm);
      });
      if (elapsed < end) {
        requestAnimationFrame(anim);
      } else {
        dep.set(1);
        dnSp.set(1);
        isTransitioning = false;
      }
    }
    requestAnimationFrame(anim);
  }

  function retract(now: number): void {
    const elapsed = now - startTime;
    oldCards.forEach((card, i) => {
      const lt = (elapsed - (oldDelays[i] ?? 0)) / retractDur;
      const b0 = i === centre0 ? sd : 1;
      const deployVal = lt <= 0 ? b0 : lt >= 1 ? 0 : b0 * (1 - lt * lt * lt);
      renderSingleCard(card, i, oldTotal, oldPos, deployVal, oldMode);
    });
    if (elapsed < phase1End) {
      requestAnimationFrame(retract);
    } else {
      oldCards.forEach((c) => c.remove());
      currentModeIndex = nextModeIndex;
      const nm = modes[currentModeIndex]!;
      currentPos = clampPosForTotal(nm.savedPos, nm.items.length);
      lastDetent = Math.round(currentPos);
      buildWheelCards(currentModeIndex);
      updSel(true);
      renderAllCards(0);
      setTimeout(expand, 90);
    }
  }

  requestAnimationFrame(retract);
}

/* ==========================================================================
   Menu Sheet (Dome Pull-Up: Received History & PWA Guide)
   ========================================================================== */

function drawMenu(): void {
  const m = menuSp.x;
  if (Math.abs(m) < 0.002) {
    bottomCircleEl.style.width = '';
    bottomCircleEl.style.height = '';
    bottomCircleEl.style.bottom = '';
  } else {
    const w = 300 + 820 * m;
    bottomCircleEl.style.width = `${w.toFixed(1)}px`;
    bottomCircleEl.style.height = `${w.toFixed(1)}px`;
    bottomCircleEl.style.bottom = `${(-245 - 365 * m).toFixed(1)}px`;
  }
  menuSheetEl.style.opacity = clamp((m - 0.45) * 2.2, 0, 1).toFixed(3);
}

function setMenu(open: boolean, v?: number, fetchHistory = true): void {
  menuOpen = open;
  menuSheetEl.classList.toggle('on', open);
  menuScrimEl.style.pointerEvents = open ? 'auto' : 'none';
  infoVis.go(open ? 0 : 1);
  menuSp.go(open ? 1 : 0, v);
  if (open && fetchHistory && boundHandlers) {
    boundHandlers.onOpenHistory();
  }
}

function renderHistoryMenu(): void {
  if (!mounted) {
    return;
  }
  menuScrollEl.innerHTML = '';

  const secTitle = document.createElement('div');
  secTitle.className = 'mn-sec-title';
  secTitle.textContent = `受信履歴（${currentHistory.length} / 50 件）`;
  menuScrollEl.appendChild(secTitle);

  const listBox = document.createElement('div');
  listBox.className = 'mn-list';

  if (currentHistory.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'mn-empty';
    empty.textContent = 'まだ受信履歴はありません。受け取ったリンクは最大50件まで端末内に自動保存されます。';
    listBox.appendChild(empty);
  } else {
    for (const rec of currentHistory) {
      for (const link of rec.links) {
        const row = document.createElement('div');
        row.className = 'mn-row';

        const meta = document.createElement('div');
        meta.className = 'mn-row-meta';
        const mainText = document.createElement('div');
        mainText.textContent = link.label;
        const subText = document.createElement('div');
        subText.className = 'mn-row-sub';
        subText.textContent = `${link.domain} · ${formatDate(rec.receivedAt)}`;
        meta.append(mainText, subText);

        const ch = document.createElement('span');
        ch.className = 'ch';
        ch.textContent = '›';

        row.append(meta, ch);
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          boundHandlers?.onOpenLink(link);
        });
        listBox.appendChild(row);
      }
    }
  }
  menuScrollEl.appendChild(listBox);

  // PWA guidance card
  const pwaTitle = document.createElement('div');
  pwaTitle.className = 'mn-sec-title';
  pwaTitle.textContent = 'アプリのように使う（ホーム画面に追加）';
  menuScrollEl.appendChild(pwaTitle);

  const pwaCard = document.createElement('div');
  pwaCard.className = 'mn-pwa-card';
  pwaCard.innerHTML =
    '<strong>ホーム画面に追加（PWA）</strong>' +
    'iPhone / iPad (Safari): 共有ボタン →「ホーム画面に追加」<br>' +
    'Android (Chrome): 右上メニュー →「ホーム画面に追加」<br>' +
    '※ アカウント登録不要・データはすべて端末内のみに保存されます。';
  menuScrollEl.appendChild(pwaCard);
}

/* ==========================================================================
   First-Launch SNS Onboarding Overlay
   ========================================================================== */

function renderOnboardingChoices(): void {
  if (!mounted) {
    return;
  }
  onboardGridEl.innerHTML = '';
  ONBOARDING_SNS_PRESETS.forEach((preset) => {
    const selOrder = onboardSelectedKeys.indexOf(preset.key);
    const isSelected = selOrder >= 0;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `onb-chip${isSelected ? ' selected' : ''}`;
    btn.setAttribute('aria-pressed', String(isSelected));
    if (isSelected) {
      btn.style.setProperty('--ch', String(hueForOrderIndex(selOrder)));
    }

    const head = document.createElement('div');
    head.className = 'onb-chip-head';
    const nameEl = document.createElement('span');
    nameEl.className = 'onb-chip-name';
    nameEl.textContent = preset.displayName;

    const badge = document.createElement('span');
    badge.className = 'onb-chip-badge';
    badge.textContent = isSelected ? String(selOrder + 1) : '';
    head.append(nameEl, badge);

    const sub = document.createElement('div');
    sub.className = 'onb-chip-sub';
    sub.textContent = preset.subLabel;

    btn.append(head, sub);
    btn.addEventListener('click', () => {
      onboardErrEl.textContent = '';
      onboardErrEl.classList.remove('on');
      const existingIdx = onboardSelectedKeys.indexOf(preset.key);
      if (existingIdx >= 0) {
        onboardSelectedKeys.splice(existingIdx, 1);
      } else {
        onboardSelectedKeys.push(preset.key);
      }
      playClickTick(existingIdx >= 0 ? 820 : 1160);
      renderOnboardingChoices();
    });
    onboardGridEl.appendChild(btn);
  });

  const count = onboardSelectedKeys.length;
  const ready = count >= 2;
  onboardStartBtn.disabled = !ready;
  onboardStartBtn.setAttribute('aria-disabled', String(!ready));
  if (count === 0) {
    onboardStatusEl.textContent = '2つ以上選択してください';
  } else if (count === 1) {
    onboardStatusEl.textContent = 'あと1つ以上選択してください（現在 1 件）';
  } else {
    onboardStatusEl.textContent = `${count}件選択中 — 「マイSNS」を作成します`;
  }
}

function openOnboarding(): void {
  if (!mounted) {
    return;
  }
  onboardingOpen = true;
  onboardSelectedKeys = [];
  onboardErrEl.textContent = '';
  onboardErrEl.classList.remove('on');
  renderOnboardingChoices();
  onboardOverlayEl.classList.add('on');
}

function completeOnboarding(): void {
  if (!boundHandlers) {
    return;
  }
  if (onboardSelectedKeys.length < 2) {
    onboardErrEl.textContent = '2つ以上選択してください。';
    onboardErrEl.classList.add('on');
    return;
  }

  const chosenPresets = onboardSelectedKeys
    .map((key) => ONBOARDING_SNS_PRESETS.find((p) => p.key === key))
    .filter((p): p is OnboardingSnsPreset => Boolean(p));
  if (chosenPresets.length < 2) {
    onboardErrEl.textContent = '2つ以上選択してください。';
    onboardErrEl.classList.add('on');
    return;
  }

  const now = Date.now();
  const createdItemIds: string[] = [];
  const tplId = `preset-init-${now}`;

  // 初回サンプル項目（未編集のままのもの）のみクリーンアップして選択順に並べる
  const untouchedSampleIds = currentItems
    .filter(
      (it) =>
        (it.id === 'default-x' && it.value === 'https://x.com/example') ||
        (it.id === 'default-web' && it.value === 'https://example.com'),
    )
    .map((it) => it.id);

  onboardingSaveError = null;
  isBulkSavingOnboarding = true;
  try {
    for (const sampleId of untouchedSampleIds) {
      boundHandlers.onDeleteItem(sampleId);
    }

    chosenPresets.forEach((preset, idx) => {
      const itemId = `onb-${preset.key}-${now}-${idx}`;
      createdItemIds.push(itemId);
      boundHandlers?.onSaveItem({
        id: itemId,
        type: preset.type,
        ...(preset.service ? { service: preset.service } : {}),
        label: preset.itemLabel,
        value: preset.defaultUrl,
      });
    });

    if (!onboardingSaveError) {
      boundHandlers.onSaveTemplate({
        id: tplId,
        name: 'マイSNS',
        itemIds: createdItemIds,
      });
    }
  } finally {
    isBulkSavingOnboarding = false;
  }

  if (onboardingSaveError) {
    onboardErrEl.textContent = ERROR_MESSAGES[onboardingSaveError];
    onboardErrEl.classList.add('on');
    onboardingSaveError = null;
    return;
  }

  markOnboarded();
  onboardingOpen = false;
  onboardOverlayEl.classList.remove('on');
  playClickTick(1320);

  // パッケージモードへ切り替え、作成した「マイSNS」を中央に配置
  currentModeIndex = 1;
  buildModeEntries();
  const createdPkgIdx = modes[1].items.findIndex((entry) => entry.id === tplId);
  modes[1].savedPos = createdPkgIdx >= 0 ? -createdPkgIdx : 0;
  modes[0].savedPos = 0;
  currentPos = clampPosForTotal(modes[1].savedPos, modes[1].items.length);
  lastDetent = Math.round(currentPos);
  syncPageDots();
  buildWheelCards(currentModeIndex);
  updSel(true);
  resetHome(false);
  showPhoneToast('「マイSNS」を作成しました！URLは単一リンクから編集できます', 3400);
}

/* ==========================================================================
   Edit Screens (`#ed-card` / `#ed-pkg`)
   ========================================================================== */

function setEditHue(h: number): void {
  editEl.style.setProperty('--eh', String(Math.round(h)));
}

function hueForItemId(itemId: string | undefined): number {
  if (!itemId) {
    return hueForOrderIndex(currentItems.length);
  }
  const idx = currentItems.findIndex((i) => i.id === itemId);
  return hueForOrderIndex(idx >= 0 ? idx : currentItems.length);
}

function updateCardInputPlaceholders(): void {
  const t = edTypeSelect.value;
  edServiceSelect.style.display = t === 'sns' ? 'block' : 'none';
  if (t === 'url') {
    edUrlInput.placeholder = 'https://example.com（https://省略可）';
  } else if (t === 'sns') {
    edUrlInput.placeholder = '@ユーザー名 または https://...';
  } else if (t === 'phone') {
    edUrlInput.placeholder = '090-1234-5678';
  } else {
    edUrlInput.placeholder = 'name@example.com';
  }
}

function renderPkgChecklist(): void {
  edPkgListEl.innerHTML = '';
  if (currentItems.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'mn-empty';
    empty.textContent = 'まだリンクがありません。下の「＋ 新しいリンクを追加」から登録してください。';
    edPkgListEl.appendChild(empty);
    return;
  }
  currentItems.forEach((item, idx) => {
    const row = document.createElement('label');
    row.className = 'ed-row';
    const hue = hueForOrderIndex(idx);
    row.style.setProperty('--rh', String(hue));

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = pkgSelectedIds.has(item.id);
    cb.addEventListener('change', () => {
      if (cb.checked) {
        pkgSelectedIds.add(item.id);
      } else {
        pkgSelectedIds.delete(item.id);
      }
      // Update edit theme hue to first selected item's order color
      const firstId = Array.from(pkgSelectedIds)[0];
      setEditHue(firstId ? hueForItemId(firstId) : hueForOrderIndex(0));
    });

    const tx = document.createElement('div');
    tx.className = 'tx';
    const m = document.createElement('div');
    m.className = 'm';
    m.textContent = item.label;
    const u = document.createElement('div');
    u.className = 'u';
    u.textContent = item.value;
    tx.append(m, u);

    row.append(cb, tx);
    edPkgListEl.appendChild(row);
  });
}

function showEditError(msg: string | null): void {
  if (!msg) {
    edCardErrEl.classList.remove('on');
    edPkgErrEl.classList.remove('on');
    edCardErrEl.textContent = '';
    edPkgErrEl.textContent = '';
    return;
  }
  if (edCardEl.classList.contains('on')) {
    edCardErrEl.textContent = msg;
    edCardErrEl.classList.add('on');
  } else {
    edPkgErrEl.textContent = msg;
    edPkgErrEl.classList.add('on');
  }
}

function openEdit(ctx: EditContext): void {
  if (busy || isTransitioning || curStep === 'edit') {
    return;
  }
  showEditError(null);
  const mode = modes[ctx.modeIndex]!;
  const entry = mode.items[ctx.itemIndex];
  const isPkg = ctx.modeIndex === 1 && !ctx.forceNewCard;

  edCardEl.classList.toggle('on', !isPkg);
  edPkgEl.classList.toggle('on', isPkg);

  if (isPkg) {
    const tpl = entry?.kind === 'package' ? entry.template : undefined;
    currentEditTarget = { modeIndex: 1, templateId: tpl?.id };
    edPkgNameInput.value = tpl ? tpl.name : '';
    pkgSelectedIds = new Set(tpl ? tpl.itemIds : currentItems.map((i) => i.id));
    edPkgDelBtn.style.display = tpl ? '' : 'none';
    setEditHue(entry?.hue ?? 215);
    renderPkgChecklist();
    edPkgListEl.scrollTop = 0;
  } else {
    const item = !ctx.forceNewCard && entry?.kind === 'single' ? entry.contactItem : undefined;
    currentEditTarget = { modeIndex: 0, itemId: item?.id };
    edTypeSelect.value = item ? item.type : 'url';
    edServiceSelect.value = item?.type === 'sns' ? '' : 'x';
    edTitleInput.value = item ? item.label : '';
    edUrlInput.value = item ? item.value : '';
    edCardDelBtn.style.display = item ? '' : 'none';
    updateCardInputPlaceholders();
    setEditHue(hueForItemId(item?.id));
  }

  transitionToStep('edit');
  edSp.set(0);
  edSp.go(1);
}

/* ==========================================================================
   SVG Screen Animations (`wait`, `ok`, `confirm`, `fly`, `recv`, `fail`)
   ========================================================================== */

function applyWait(): void {
  const wtf = `translate(${GX} ${(GY + W.dy).toFixed(1)}) rotate(${W.ang.toFixed(2)}) scale(${Math.max(0, wgs.x).toFixed(3)})`;
  sWaitWg.setAttribute('transform', wtf);
  sWaitWgr.setAttribute('transform', wtf);
  sWaitArcg.setAttribute(
    'transform',
    `translate(${GX} ${GY}) rotate(${W.arc.toFixed(2)}) scale(${Math.max(0, arcS.x).toFixed(3)})`,
  );
  sWaitArcg.style.opacity = String(clamp(0.25 + W.arcom / 260, 0, 1));
}

function waitTick(dt: number): boolean | void {
  if (curScreen !== 's-wait') {
    return false;
  }
  W.t += dt;
  if (W.link) {
    const ph2 = (W.t % 1.7) / 1.7;
    sWaitLkr.setAttribute('r', (104 + 34 * (1 - Math.exp(-ph2 * 3))).toFixed(1));
    sWaitLkr.setAttribute('opacity', (0.6 * Math.exp(-ph2 * 3.2)).toFixed(3));
  }
  if (W.mode === 'drop') {
    W.vy += 1900 * dt;
    W.y += W.vy * dt;
    W.ang += W.om * dt;
    if (W.y >= W.fl && W.vy > 0) {
      if (!W.bn) {
        W.bn = true;
        W.y = W.fl;
        W.vy = -W.vy * 0.42;
        W.om = 230;
        wgs.x = 0.9;
        wgs.go(1);
        playClickTick(520);
      } else {
        W.y = W.fl;
        W.vy = 0;
        W.mode = 'land';
        angSp.x = W.ang;
        angSp.v = W.om;
        angSp.t = Math.round(W.ang / 360) * 360;
        angSp.on = true;
        settleCb = () => {
          W.mode = 'rest';
          W.om = 0;
          W.ang = 0;
          applyWait();
          if (pendingRecvReveal && curStep === 'waitRecv') {
            pendingRecvReveal = false;
            transitionToStep('recv');
          }
        };
        kickEngine();
      }
    }
    W.dy = W.y - GY;
    W.arcom = 0;
    applyWait();
    return;
  }
  if (W.mode === 'spin') {
    const w = (1 - Math.cos((W.t * 2 * Math.PI) / 1.8)) / 2;
    const ramp = 1 - Math.exp(-W.t * 1.6);
    W.om = (25 + 535 * w) * ramp;
    W.ang += W.om * dt;
    W.arcom = (40 + 660 * w) * ramp;
  } else {
    W.arcom *= Math.exp(-dt * 4);
  }
  W.arc += W.arcom * dt;
  applyWait();
  for (let j = 0; j < sWaitRipEls.length; j += 1) {
    const el = sWaitRipEls[j]!;
    if (!W.ripple || W.mode !== 'spin') {
      el.setAttribute('opacity', '0');
      continue;
    }
    const ph = (W.t + j * 0.55) % 1.65;
    el.setAttribute('r', (70 + 230 * (1 - Math.exp(-ph * 2.1))).toFixed(1));
    el.setAttribute('opacity', (0.5 * Math.exp(-ph * 2.2) * Math.min(1, W.t * 2)).toFixed(3));
  }
}

function startSettle(rest: number, cb: () => void): void {
  W.mode = 'settle';
  const t = Math.ceil((W.ang + 120 - rest) / 360) * 360 + rest;
  if (prefersReducedMotion()) {
    W.ang = t;
    applyWait();
    cb();
    return;
  }
  settleCb = cb;
  angSp.x = W.ang;
  angSp.v = W.om;
  angSp.t = t;
  angSp.on = true;
  kickEngine();
}

function enterWaitMode(from: 'pull' | 'home' | 'other', ripple: boolean, drop: boolean): void {
  angSp.on = false;
  settleCb = null;
  W.link = false;
  sWaitLkc.style.display = 'none';
  W.dy = 0;
  W.ang = 0;
  sWaitWg.style.display = drop ? 'none' : '';
  sWaitWgr.style.display = drop ? '' : 'none';
  W.om = 0;
  W.arc = 0;
  W.arcom = 0;
  W.mode = 'spin';
  W.t = 0;
  W.ripple = ripple;
  arcS.set(0);

  if (from === 'pull') {
    wgs.set(1);
  } else {
    wgs.set(0);
    wgs.timer = setTimeout(() => wgs.go(1), 160);
  }
  arcS.timer = setTimeout(() => arcS.go(1), from === 'pull' ? 0 : 260);
  if (from === 'home') {
    dep.go(0);
  } else if (from !== 'pull') {
    dep.set(0);
  }

  if (drop) {
    if (wgs.timer !== null) clearTimeout(wgs.timer);
    if (arcS.timer !== null) clearTimeout(arcS.timer);
    wgs.set(1);
    arcS.set(0);
    W.fl = FLOOR;
    W.dy = FLOOR - GY;
    if (prefersReducedMotion()) {
      W.mode = 'rest';
    } else {
      W.mode = 'drop';
      W.y = -150;
      W.vy = 0;
      W.om = 0;
      W.bn = false;
      W.dy = -150 - GY;
    }
  }
  applyWait();
  addTicker(waitTick);
}

function enterLinkMode(): void {
  enterWaitMode('pull', false, false);
  if (arcS.timer !== null) {
    clearTimeout(arcS.timer);
    arcS.timer = null;
  }
  arcS.set(0);
  W.mode = 'rest';
  W.ang = 0;
  W.om = 0;
  W.arcom = 0;
  W.link = true;
  sWaitLkc.style.display = '';
  applyWait();
}

function applyFly(): void {
  const sy = 1 + Math.min(0.45, Math.abs(F.vy) / 2400);
  const sx = 1 / Math.sqrt(sy);
  sFlyFi.setAttribute(
    'transform',
    `translate(${GX} ${F.y.toFixed(1)}) scale(${sx.toFixed(3)} ${sy.toFixed(3)})`,
  );
  const len = clamp(Math.abs(F.vy) * 0.13, 0, 230);
  const op = clamp(Math.abs(F.vy) / 700, 0, 0.45);
  [sFlyFt1, sFlyFt2].forEach((el, k) => {
    el.setAttribute('transform', `translate(${GX} ${(F.y + 79 * sy + 4 + k * 14).toFixed(1)})`);
    el.setAttribute('height', (len * (k ? 0.75 : 1)).toFixed(1));
    el.setAttribute('opacity', op.toFixed(3));
  });
  const hv = F.ph === 'idle';
  sFlyFh.setAttribute(
    'opacity',
    hv ? (0.25 + 0.55 * (0.5 + 0.5 * Math.sin(F.t * 4))).toFixed(2) : '0',
  );
  sFlyFh.setAttribute(
    'transform',
    `translate(${GX} ${(F.y - 94 - 5 * Math.sin(F.t * 4)).toFixed(1)})`,
  );
}

function startFly(): void {
  F.y = REST;
  F.vy = 0;
  F.t = 0;
  F.tl = 0;
  F.ph = 'idle';
  applyFly();
  addTicker(flyTick);
}

function flyTick(dt: number): boolean | void {
  if (curScreen !== 's-fly') {
    return false;
  }
  F.t += dt;
  if (F.ph === 'idle') {
    F.y = REST + 4 * Math.sin(F.t * 2.4);
    F.vy = 0;
  } else if (F.ph === 'back') {
    F.vy += (-150 * (F.y - REST) - 15 * F.vy) * dt;
    F.y += F.vy * dt;
    if (Math.abs(F.y - REST) < 0.6 && Math.abs(F.vy) < 6) {
      F.ph = 'idle';
      F.t = 0;
    }
  } else if (F.ph === 'launch') {
    F.vy += (-1000 - 1400 * Math.min(1, (F.t - F.tl) / 0.9)) * dt;
    F.y += F.vy * dt;
    if (F.y < -260) {
      F.y = -260;
      applyFly();
      F.ph = 'gone';
      onFlyLaunched();
      return false;
    }
  }
  applyFly();
}

function onFlyLaunched(): void {
  vibratePattern([40, 25, 70]);
  const session = matchedSession;
  void boundHandlers?.onConfirmSend?.();
  if (session?.role === 'exchange' || session?.role === 'receiver') {
    // 相互交換または空送信（受信待ち）は、未着なら受信待機へ移行
    setTimeout(() => {
      if (curStep === 'fly') {
        transitionToStep('waitRecv');
      }
    }, 260);
  } else {
    // 片方向送信完了
    showPhoneToast('連絡先を送信しました！', 2600);
    setTimeout(() => {
      if (curStep === 'fly') {
        transitionToStep('home');
      }
    }, 650);
  }
}

function wavePts(level: number, A: number, ph: number, k: number): string {
  let s = '';
  for (let x = 0; x <= 360; x += 10) {
    const y = level + A * Math.sin(k * x + ph) + A * 0.45 * Math.sin(2.3 * k * x - ph * 1.4);
    s += `${x ? ' L' : 'M'}${x} ${y.toFixed(1)}`;
  }
  return s;
}

function stirLiquid(speed: number): void {
  if (curScreen === 's-recv') {
    WT.sa = Math.min(22, WT.sa + Math.abs(speed) * 0.05);
  }
}

function startWater(): void {
  LY.forEach((q, i) => q.set(840 + LOFF[i]! + 10 * i));
  WT.t0 = performance.now();
  WT.sa = 0;
  BS.forEach((o) => {
    o.y = 860 + Math.random() * 260;
    o.vy = 0;
  });
  sRecvRg.setAttribute('opacity', '1');
  sRecvRgw.setAttribute('opacity', '0');
  recvOverlayEl.classList.remove('cards-in');
  if (recvCardsTimer !== null) {
    clearTimeout(recvCardsTimer);
  }
  recvCardsTimer = setTimeout(() => {
    recvCardsTimer = null;
    if (curStep === 'recv') {
      recvOverlayEl.classList.add('cards-in');
    }
  }, prefersReducedMotion() ? 0 : 850);
  addTicker(waterTick);
}

function waterTick(dt: number, now: number): boolean | void {
  if (curScreen !== 's-recv') {
    LY.forEach((q) => {
      q.on = false;
    });
    return false;
  }
  const p = Math.min(1, (now - WT.t0) / 2400);
  const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
  const base = prefersReducedMotion() ? 270 : 840 - 570 * e;
  WT.ph += dt * 2.6;
  WT.sa *= Math.exp(-dt * 2.2);

  const wlEls = [sRecvWl1, sRecvWl2, sRecvWl3];
  for (let i = 0; i < 3; i += 1) {
    const sp = LY[i]!;
    sp.t = base + LOFF[i]!;
    sp.on = true;
    const A = 3 + Math.min(16, Math.abs(sp.v) / 36) + WT.sa * (1 - i * 0.25);
    const d = wavePts(sp.x, A, WT.ph * (1 + i * 0.18) + i * 1.9, 0.021 - i * 0.002);
    wlEls[i]!.setAttribute('d', `${d} L360 900 L0 900 Z`);
    if (i === 0) sRecvWc1.setAttribute('d', d);
    if (i === 2) sRecvWc3.setAttribute('d', d);
  }

  const lv = LY[0].x;
  for (let k = 0; k < BS.length; k += 1) {
    const o = BS[k]!;
    o.vy = Math.max(-150, o.vy - 45 * dt);
    o.y += o.vy * dt;
    o.x += Math.sin(now / 480 + o.ph) * 16 * dt;
    if (o.y < lv + 8) {
      o.y = 840 + Math.random() * 220;
      o.x = 20 + Math.random() * 320;
      o.vy = -(20 + Math.random() * 30);
    }
    const bubEl = sRecvBubEls[k];
    if (bubEl) {
      bubEl.setAttribute('cx', o.x.toFixed(1));
      bubEl.setAttribute('cy', o.y.toFixed(1));
      bubEl.setAttribute('r', o.r.toFixed(1));
    }
  }

  const gt = `translate(${GX} ${(FLOOR + 2.5 * Math.sin(now / 430)).toFixed(2)})`;
  sRecvRg.setAttribute('transform', gt);
  sRecvRgw.setAttribute('transform', gt);
  // 液体が「！」を覆いながらせり上がるにつれて色が抜け、空っぽの枠線「！」へ変わる
  const drain = clamp((FLOOR + 30 - lv) / 90, 0, 1);
  sRecvRg.setAttribute('opacity', (1 - drain).toFixed(2));
  sRecvRgw.setAttribute('opacity', drain.toFixed(2));
}

function enterSvgScreen(id: ScreenId): void {
  const screenEl = svgEl.querySelector(`#${id}`);
  if (screenEl) {
    screenEl.querySelectorAll<AnimatedSvgEl>('[data-e]').forEach((el) => {
      const sp = el._sp;
      if (!sp) return;
      sp.set(0);
      sp.timer = setTimeout(() => sp.go(1), el._d ?? 0);
    });
  }
  if (id === 's-fail') {
    fsx.set(0);
    fsx.timer = setTimeout(() => fsx.go(0, -700), 140);
  }
  if (id === 's-recv') {
    startWater();
  }
  if (id === 's-fly') {
    startFly();
  }
}

/* ==========================================================================
   Overlay Rendering (`wait`, `confirm`, `recv`)
   ========================================================================== */

function updateWaitOverlay(): void {
  const isWait =
    !pendingRecvReveal && (curStep === 'link' || curStep === 'waitSend' || curStep === 'waitRecv');
  waitOverlayEl.classList.toggle('on', isWait);
  if (!isWait) {
    return;
  }
  if (curStep === 'link') {
    waitTopHintEl.textContent = '「！」を相手と同時にタップ';
  } else if (curStep === 'waitSend') {
    waitTopHintEl.textContent = '相手を探しています…（もう一度タップで再照合）';
  } else {
    waitTopHintEl.textContent = matchedSession
      ? '相手の送信を待っています…'
      : '「！」を相手と同時にタップ';
  }
}

function populateConfirmOverlay(): void {
  const session = matchedSession;
  const isRecvOnly = (activeTransfer?.isReceiveOnly ?? false) || session?.role === 'receiver';
  const badge = deriveVerificationBadge(session?.sessionId ?? 'match');

  sConfirmEmoji.textContent = badge.emoji;
  sConfirmCode.textContent = badge.code;
  sConfirmTitle.textContent = isRecvOnly
    ? '受信のみ（受け取る）'
    : `${(activeTransfer?.title ?? '連絡先').slice(0, 12)}を送信`;
  cfVerifyEl.textContent = `相手と ${badge.emoji} ${badge.code} が同じか確認`;

  cfCardEl.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'cf-card-head';
  head.textContent = isRecvOnly
    ? 'あなたの送信内容：なし（受信のみ）'
    : `送信するリンク（${activeTransfer?.items.length ?? 0}件）`;
  cfCardEl.appendChild(head);

  if (isRecvOnly) {
    const row = document.createElement('div');
    row.className = 'cf-item';
    const t = document.createElement('div');
    t.className = 'cf-item-title';
    t.textContent = '自分の連絡先は送信せず、相手のリンクのみ受け取ります。';
    row.appendChild(t);
    cfCardEl.appendChild(row);
  } else {
    for (const item of activeTransfer?.items ?? []) {
      const row = document.createElement('div');
      row.className = 'cf-item';
      const t = document.createElement('div');
      t.className = 'cf-item-title';
      t.textContent = item.label;
      const u = document.createElement('div');
      u.className = 'cf-item-url';
      u.textContent = item.value;
      row.append(t, u);
      cfCardEl.appendChild(row);
    }
  }
}

function populateRecvOverlay(): void {
  recvListEl.innerHTML = '';
  currentReceivedLinks.forEach((link, idx) => {
    const card = document.createElement('div');
    card.className = 'recv-card';
    const hue = hueForOrderIndex(idx);

    const dot = document.createElement('div');
    dot.className = 'recv-card-dot';
    dot.style.setProperty('--rh', String(hue));

    const meta = document.createElement('div');
    meta.className = 'recv-card-meta';
    const label = document.createElement('div');
    label.className = 'recv-card-label';
    label.textContent = link.label;
    const domain = document.createElement('div');
    domain.className = 'recv-card-domain';
    domain.textContent = `${link.domain} · ${link.value}`;
    meta.append(label, domain);

    const openTag = document.createElement('span');
    openTag.className = 'recv-open-tag';
    openTag.textContent = '開く';

    card.append(dot, meta, openTag);
    card.addEventListener('click', (e) => {
      e.stopPropagation();
      boundHandlers?.onOpenLink(link);
    });
    recvListEl.appendChild(card);
  });
}

/* ==========================================================================
   Central Step Transition Controller
   ========================================================================== */

const STEP_TO_SCREEN: Record<FlowStepName, ScreenId> = {
  home: 's-ring',
  pull: 's-ring',
  link: 's-wait',
  waitSend: 's-wait',
  waitRecv: 's-wait',
  ok: 's-ok',
  confirm: 's-confirm',
  fly: 's-fly',
  recv: 's-recv',
  fail: 's-fail',
  edit: 's-edit',
};

function applyScreenVisibility(scr: ScreenId): void {
  curScreen = scr;
  const allIds: ScreenId[] = [
    's-ring',
    's-wait',
    's-ok',
    's-fail',
    's-confirm',
    's-recv',
    's-fly',
    's-edit',
  ];
  for (const id of allIds) {
    svgEl.querySelector(`#${id}`)?.classList.toggle('on', id === scr);
  }
  homeEl.classList.toggle('on', scr === 's-ring');
  editEl.classList.toggle('on', scr === 's-edit');
  confirmOverlayEl.classList.toggle('on', scr === 's-confirm');
  flyOverlayEl.classList.toggle('on', scr === 's-fly');
  recvOverlayEl.classList.toggle('on', scr === 's-recv');
  updateWaitOverlay();
}

function transitionToStep(next: FlowStepName, failText?: string): void {
  if (stepTimer !== null) {
    clearTimeout(stepTimer);
    stepTimer = null;
  }
  const prev = curStep;

  // Smooth rotational settle from spinning wait -> ok / fail / recv
  if (curScreen === 's-wait' && W.mode === 'spin' && (next === 'ok' || next === 'fail' || next === 'recv')) {
    if (busy) {
      return;
    }
    busy = true;
    startSettle(next === 'ok' ? 180 : 0, () => {
      busy = false;
      finishStep(next, prev, failText);
    });
    return;
  }

  finishStep(next, prev, failText);
}

function finishStep(next: FlowStepName, prev: FlowStepName, failText?: string): void {
  curStep = next;
  const scr = STEP_TO_SCREEN[next];

  if (next === 'home') {
    pendingRecvReveal = false;
    if (recvCardsTimer !== null) {
      clearTimeout(recvCardsTimer);
      recvCardsTimer = null;
    }
    recvOverlayEl.classList.remove('cards-in');
    activeTransfer = null;
    matchedSession = null;
    resetHome(prev !== 'edit');
    if (prev === 'recv') {
      // #s-recv の 0.3s フェードアウト中に液体グラデーション(#lg)や --sel が変色しないよう、完了後に色相を戻す
      const entry = currentEntry();
      infTitleEl.textContent = entry.title;
      infSubEl.textContent = entry.subtitle;
      infoSp.set(0);
      infoSp.go(1);
      if (deferredHueTimer !== null) {
        clearTimeout(deferredHueTimer);
      }
      deferredHueTimer = setTimeout(() => {
        deferredHueTimer = null;
        if (curStep === 'home') {
          updSel(true);
        }
      }, 330);
    } else {
      updSel(true);
    }
  } else if (next === 'link') {
    endPullVisual();
    enterLinkMode();
  } else if (next === 'waitSend') {
    enterWaitMode(prev === 'link' ? 'pull' : 'other', true, false);
  } else if (next === 'waitRecv') {
    enterWaitMode(prev === 'home' ? 'home' : 'other', false, true);
  } else if (next === 'confirm') {
    populateConfirmOverlay();
  } else if (next === 'recv') {
    populateRecvOverlay();
  } else if (next === 'fail') {
    sFailText.textContent = failText ?? '検出失敗';
  }

  applyScreenVisibility(scr);
  if (scr !== 's-ring' && scr !== 's-wait') {
    enterSvgScreen(scr);
  }

  if (next === 'ok') {
    stepTimer = setTimeout(() => {
      if (curStep === 'ok') {
        transitionToStep('confirm');
      }
    }, 1050);
  }
}

function triggerSendOrReceiveFromPull(entry: DialItemEntry): void {
  if (!boundHandlers) {
    return;
  }
  const isReceiveOnly = entry.kind === 'plus' || entry.itemIds.length === 0;
  activeTransfer = {
    title: entry.title,
    items: entry.items,
    isReceiveOnly,
    origin: 'pull',
  };
  matchedSession = null;

  // ＋カード（空ファイル送信）も含め、引き上げ時は同じ「！」待機（link）へ遷移する
  transitionToStep('link');
  if (isReceiveOnly) {
    void boundHandlers.onSelectRole('receiver');
  } else {
    void boundHandlers.onSelectItems(entry.itemIds);
  }
}

function commitPull(v: number): void {
  const entry = currentEntry();
  dep.go(0);
  const enter = () => {
    triggerSendOrReceiveFromPull(entry);
  };
  if (pkgMode()) {
    pullP.done = () => {
      dotS.go(1);
      cmp.done = enter;
      cmp.go(1);
    };
  } else {
    dotS.go(1);
    pullP.done = enter;
  }
  pullP.go(PMAX, v);
}

function startManualSearch(): void {
  if (curStep === 'link') {
    transitionToStep('waitSend');
  }
  if (manualTapTrigger) {
    const fired = manualTapTrigger();
    if (fired) {
      playClickTick(1280);
    }
  }
}

/* ==========================================================================
   Mount DOM & Bind All Pointer / Touch / Keyboard Interactions
   ========================================================================== */

function mountUi(): void {
  if (mounted || typeof document === 'undefined') {
    return;
  }
  const root = document.getElementById('app');
  if (!root) {
    return;
  }

  const ggl =
    '<rect x="-14" y="-79" width="28" height="116" rx="6" fill="url(#gg)"/>' +
    '<circle cx="0" cy="65" r="14" style="fill:var(--selc)"/>';

  let bubsMarkup = '';
  for (let bb = 0; bb < 10; bb += 1) {
    bubsMarkup += '<circle fill="none" stroke="#fff" stroke-width="2" opacity=".75" r="0" cx="0" cy="900"/>';
  }
  let failLines = '';
  [220, 180, 130].forEach((w, k) => {
    failLines += `<rect class="f-ol e" data-e="rise" data-d="${380 + k * 90}" x="${(360 - w) / 2}" y="${640 + k * 24}" width="${w}" height="8" rx="4"/>`;
  });

  root.innerHTML = `
    <div class="phone" id="phone" aria-label="β-test">
      <div id="stage-root">
        <svg id="svg" viewBox="0 0 360 800" role="img" aria-label="β-test 画面">
          <defs>
            <linearGradient id="sga" gradientUnits="userSpaceOnUse" x1="0" y1="-79" x2="0" y2="37">
              <stop offset="0" style="stop-color:var(--sel-a)"/>
              <stop offset="1" style="stop-color:var(--sel-b)"/>
            </linearGradient>
            <linearGradient id="sgi" gradientUnits="userSpaceOnUse" x1="0" y1="-37" x2="0" y2="79">
              <stop offset="0" style="stop-color:var(--sel-a)"/>
              <stop offset="1" style="stop-color:var(--sel-b)"/>
            </linearGradient>
            <linearGradient id="gg" gradientUnits="userSpaceOnUse" x1="0" y1="-79" x2="0" y2="37">
              <stop offset="0" stop-color="#f60a0a"/>
              <stop offset=".25" stop-color="#f60a0a"/>
              <stop offset=".45" stop-color="#5a30c4"/>
              <stop offset=".62" stop-color="#2438d6"/>
              <stop offset="1" stop-color="#dde6f4"/>
            </linearGradient>
            <linearGradient id="lg" gradientUnits="userSpaceOnUse" x1="0" y1="250" x2="0" y2="800">
              <stop offset="0" stop-color="#e2effb"/>
              <stop offset=".18" stop-color="#9ccfee"/>
              <stop offset=".4" stop-color="#3b55e0"/>
              <stop offset=".55" stop-color="#2438d6"/>
              <stop offset=".7" stop-color="#6a2fbc"/>
              <stop offset=".85" stop-color="#e8141f"/>
              <stop offset="1" stop-color="#f60a0a"/>
            </linearGradient>
          </defs>
          <rect class="f-bg" width="360" height="800"/>
          <g class="scr on" id="s-ring"></g>
          <g class="scr" id="s-wait">
            <g id="rip">
              <circle class="s-sel" fill="none" stroke-width="3" cx="180" cy="380" r="0" opacity="0"/>
              <circle class="s-sel" fill="none" stroke-width="3" cx="180" cy="380" r="0" opacity="0"/>
              <circle class="s-sel" fill="none" stroke-width="3" cx="180" cy="380" r="0" opacity="0"/>
            </g>
            <g id="arcg" transform="translate(180 380)">
              <circle class="s-selc" r="97" fill="none" stroke-width="6"/>
              <path class="s-sel" d="M0 -97 A97 97 0 1 1 -97 0" fill="none" stroke-width="6" stroke-linecap="round"/>
            </g>
            <g id="lkc" style="display:none">
              <circle class="f-selc" cx="180" cy="380" r="104" opacity=".55"/>
              <circle class="s-sel" fill="none" stroke-width="3" cx="180" cy="380" r="104"/>
              <circle id="lkr" class="s-sel" fill="none" stroke-width="2" cx="180" cy="380" r="104" opacity="0"/>
            </g>
            <g id="wg">${glyphMarkup('alert', 'f-sel')}</g>
            <g id="wgr" style="display:none">${ggl}</g>
          </g>
          <g class="scr" id="s-ok">
            <circle class="f-okc e" data-e="pop" cx="180" cy="380" r="120"/>
            <g transform="translate(180 380)">${glyphMarkup('info', 'f-sel')}</g>
          </g>
          <g class="scr" id="s-fail">
            <circle class="f-erc e" data-e="pop" cx="180" cy="380" r="120"/>
            <g id="fg">${glyphMarkup('alert', 'f-er')}</g>
            <text id="fail-text" class="t f-er e" data-e="rise" data-d="300" x="180" y="590" font-size="22">検出失敗</text>
            ${failLines}
          </g>
          <g class="scr" id="s-confirm">
            <circle class="f-selc e" data-e="pop" cx="180" cy="180" r="80"/>
            <text id="cf-emoji" class="t e" data-e="pop" data-d="60" x="180" y="182" font-size="42">✨</text>
            <text id="cf-code" class="t f-sel e" data-e="pop" data-d="100" x="180" y="218" font-size="18">000</text>
            <text id="cf-title" class="t f-sel e" data-e="rise" data-d="160" x="180" y="320" font-size="22">〜に送信</text>
            <g class="e" data-e="rise" data-d="280">
              <g class="pr" id="b-yes">
                <rect class="f-sel" x="32" y="360" width="140" height="50" rx="25"/>
                <text class="t f-onpr" x="102" y="392" font-size="16">はい</text>
              </g>
              <g class="pr" id="b-no">
                <rect class="s-sel" x="188.5" y="360.5" width="139" height="49" rx="24.5" fill="none" stroke-width="1.5"/>
                <text class="t f-sel" x="258" y="392" font-size="16">いいえ</text>
              </g>
            </g>
            <g class="e" data-e="rise" data-d="420">
              <rect class="f-sc" x="32" y="450" width="296" height="200" rx="28"/>
            </g>
          </g>
          <g class="scr" id="s-recv">
            <g id="rg">${ggl}</g>
            <g id="water">
              <path id="wl1" fill="url(#lg)" fill-opacity=".5"/>
              <path id="wl2" fill="url(#lg)" fill-opacity=".78"/>
              <path id="wl3" fill="url(#lg)"/>
              <path id="wc1" fill="none" style="stroke:var(--sel)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>
              <path id="wc3" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" opacity=".55"/>
              <g id="bub">${bubsMarkup}</g>
            </g>
            <g id="rgw" opacity="0">
              <rect x="-14" y="-79" width="28" height="116" rx="6" fill="none" stroke="#ffffff" stroke-width="3.2"/>
              <circle cx="0" cy="65" r="14" fill="none" stroke="#ffffff" stroke-width="3.2"/>
            </g>
          </g>
          <g class="scr" id="s-fly">
            <g id="fh" class="s-sel" fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" opacity="0">
              <path d="M-14 0 L0 -12 L14 0"/>
              <path d="M-14 -18 L0 -30 L14 -18"/>
            </g>
            <rect id="ft1" class="f-sel" x="-13" y="0" width="8" height="0" rx="4" opacity="0"/>
            <rect id="ft2" class="f-sel" x="5" y="0" width="8" height="0" rx="4" opacity="0"/>
            <g id="fi">${glyphMarkup('info', 'f-sel')}</g>
          </g>
          <g class="scr" id="s-edit"></g>
        </svg>

        <div id="home" class="on">
          <div class="page-dots" id="page-dots">
            <span class="dot" data-page="0" title="単一リンク"></span>
            <span class="dot active" data-page="1" title="パッケージ"></span>
          </div>
          <div id="info">
            <div id="inf-t"></div>
            <div id="inf-sub"></div>
          </div>
          <div class="dial-stage" id="dial-stage">
            <div class="dial-wheel" id="dial-wheel"></div>
          </div>
          <div class="bottom-circle" id="bottom-circle"></div>
          <div class="bottom-swipe-zone" id="bottom-swipe-zone">
            <span class="dome-hint">タップ / ↑: 履歴 ・ ↔: 切替</span>
          </div>
          <div id="pbar"><span id="plab"></span></div>
          <div id="pdot"></div>
          <div id="menu-scrim"></div>
          <div id="menu-sheet">
            <div class="mn-handle"></div>
            <div class="mn-acc">
              <div class="mn-av">!</div>
              <div>
                <div class="mn-nm">β-test</div>
                <div class="mn-id">履歴・アプリ情報</div>
              </div>
              <button class="mn-theme-btn" id="mn-theme-btn" type="button">テーマ: 自動</button>
            </div>
            <div class="mn-scroll" id="mn-scroll"></div>
          </div>
        </div>

        <div id="edit">
          <div id="ed-card">
            <div class="ed-top">
              <button class="ed-btn back" id="ed-card-back" type="button" aria-label="戻る">‹</button>
              <span class="sp"></span>
              <button class="ed-btn del" id="ed-card-del" type="button">消去</button>
              <button class="ed-btn save" id="ed-card-save" type="button">保存</button>
            </div>
            <div class="ed-err" id="ed-card-err"></div>
            <div class="ed-card-body">
              <input class="ed-field f-title" id="ed-title" type="text" placeholder="タイトル（例: X / ポートフォリオ）" autocomplete="off"/>
              <div class="ed-color-bar"></div>
              <select class="ed-field" id="ed-type">
                <option value="url">URL（https://...）</option>
                <option value="sns">SNS（@ID から自動生成）</option>
                <option value="phone">電話番号</option>
                <option value="email">メール</option>
              </select>
              <select class="ed-field" id="ed-service" style="display:none">
                <option value="x">X (Twitter)</option>
                <option value="instagram">Instagram</option>
                <option value="github">GitHub</option>
                <option value="line">LINE</option>
                <option value="tiktok">TikTok</option>
                <option value="youtube">YouTube</option>
                <option value="">その他 (URL直接入力)</option>
              </select>
              <input class="ed-field" id="ed-url" type="text" inputmode="url" placeholder="https://example.com" autocomplete="off" spellcheck="false"/>
              <p class="ed-hint">カードのテーマカラーは追加した順番（青→緑→オレンジ→ピンク）で自動的に決まります。</p>
            </div>
          </div>
          <div id="ed-pkg">
            <div class="ed-top">
              <button class="ed-btn back" id="ed-pkg-back" type="button" aria-label="戻る">‹</button>
              <span class="sp"></span>
              <button class="ed-btn del" id="ed-pkg-del" type="button">消去</button>
              <button class="ed-btn save" id="ed-pkg-save" type="button">保存</button>
            </div>
            <div class="ed-err" id="ed-pkg-err"></div>
            <input class="ed-field f-name" id="ed-name" type="text" placeholder="パッケージ名（例: ハッカソン用）" autocomplete="off"/>
            <div id="ed-list"></div>
            <button id="ed-add" type="button">＋ 新しいリンクを追加</button>
          </div>
        </div>

        <div class="svg-overlay" id="wait-overlay">
          <div class="wait-top-hint" id="wait-top-hint"></div>
          <div class="wait-bottom-actions">
            <button class="pill-action ghost" id="wait-cancel-btn" type="button">キャンセルして戻る</button>
          </div>
        </div>

        <div class="svg-overlay" id="confirm-overlay">
          <div class="cf-verify" id="cf-verify"></div>
          <div class="cf-card" id="cf-card"></div>
        </div>

        <div class="svg-overlay" id="fly-overlay">
          <div class="fly-top-group">
            <div class="wait-top-hint">下の「i」を上へ勢いよくはじいて送信</div>
            <button class="pill-action ghost" id="fly-cancel-btn" type="button">キャンセル</button>
          </div>
        </div>

        <div class="svg-overlay" id="recv-overlay">
          <div class="recv-header">
            <div class="recv-title">連絡先を受け取りました</div>
            <div class="recv-sub">リンクをタップして確認後に開く ・ 液面をなぞると揺れます</div>
          </div>
          <div class="recv-list" id="recv-list"></div>
          <div class="recv-footer">
            <button class="recv-done-btn" id="recv-done-btn" type="button">ホームに戻る</button>
          </div>
        </div>

        <div id="onboard-overlay" role="dialog" aria-modal="true" aria-labelledby="onb-title">
          <div class="onb-header">
            <div class="onb-kicker">BUMP SHARE</div>
            <h2 class="onb-title" id="onb-title">よく使うSNSを選ぼう</h2>
            <p class="onb-desc">2つ以上選ぶと、まとめて交換できる初期パッケージ「マイSNS」を自動で作成します。URLやIDは後からいつでも編集できます。</p>
          </div>
          <div class="onb-grid" id="onb-grid"></div>
          <div class="onb-footer">
            <div class="onb-status" id="onb-status">2つ以上選択してください</div>
            <div class="onb-err" id="onb-err"></div>
            <button class="onb-start-btn" id="onb-start-btn" type="button" disabled aria-disabled="true">はじめる（パッケージを作成）</button>
          </div>
        </div>

        <div id="phone-toast"></div>
      </div>
    </div>
  `;

  // Bind DOM refs
  phoneEl = getById<HTMLDivElement>(root, 'phone');
  stageRootEl = getById<HTMLDivElement>(root, 'stage-root');
  svgEl = getById<SVGSVGElement>(root, 'svg');
  homeEl = getById<HTMLDivElement>(root, 'home');
  dialStageEl = getById<HTMLDivElement>(root, 'dial-stage');
  dialWheelEl = getById<HTMLDivElement>(root, 'dial-wheel');
  bottomCircleEl = getById<HTMLDivElement>(root, 'bottom-circle');
  zoneEl = getById<HTMLDivElement>(root, 'bottom-swipe-zone');
  pageDotEls = Array.from(root.querySelectorAll<HTMLElement>('.dot'));
  infoEl = getById<HTMLDivElement>(root, 'info');
  infTitleEl = getById<HTMLDivElement>(root, 'inf-t');
  infSubEl = getById<HTMLDivElement>(root, 'inf-sub');
  pbarEl = getById<HTMLDivElement>(root, 'pbar');
  plabEl = getById<HTMLSpanElement>(root, 'plab');
  pdotEl = getById<HTMLDivElement>(root, 'pdot');
  menuScrimEl = getById<HTMLDivElement>(root, 'menu-scrim');
  menuSheetEl = getById<HTMLDivElement>(root, 'menu-sheet');
  menuScrollEl = getById<HTMLDivElement>(root, 'mn-scroll');
  themeBtnEl = getById<HTMLButtonElement>(root, 'mn-theme-btn');

  editEl = getById<HTMLDivElement>(root, 'edit');
  edCardEl = getById<HTMLDivElement>(root, 'ed-card');
  edPkgEl = getById<HTMLDivElement>(root, 'ed-pkg');
  edTitleInput = getById<HTMLInputElement>(root, 'ed-title');
  edTypeSelect = getById<HTMLSelectElement>(root, 'ed-type');
  edServiceSelect = getById<HTMLSelectElement>(root, 'ed-service');
  edUrlInput = getById<HTMLInputElement>(root, 'ed-url');
  edCardDelBtn = getById<HTMLButtonElement>(root, 'ed-card-del');
  edCardErrEl = getById<HTMLDivElement>(root, 'ed-card-err');
  edPkgNameInput = getById<HTMLInputElement>(root, 'ed-name');
  edPkgListEl = getById<HTMLDivElement>(root, 'ed-list');
  edPkgDelBtn = getById<HTMLButtonElement>(root, 'ed-pkg-del');
  edPkgErrEl = getById<HTMLDivElement>(root, 'ed-pkg-err');

  waitOverlayEl = getById<HTMLDivElement>(root, 'wait-overlay');
  waitTopHintEl = getById<HTMLDivElement>(root, 'wait-top-hint');
  confirmOverlayEl = getById<HTMLDivElement>(root, 'confirm-overlay');
  cfVerifyEl = getById<HTMLDivElement>(root, 'cf-verify');
  cfCardEl = getById<HTMLDivElement>(root, 'cf-card');
  flyOverlayEl = getById<HTMLDivElement>(root, 'fly-overlay');
  recvOverlayEl = getById<HTMLDivElement>(root, 'recv-overlay');
  recvListEl = getById<HTMLDivElement>(root, 'recv-list');
  onboardOverlayEl = getById<HTMLDivElement>(root, 'onboard-overlay');
  onboardGridEl = getById<HTMLDivElement>(root, 'onb-grid');
  onboardStatusEl = getById<HTMLDivElement>(root, 'onb-status');
  onboardErrEl = getById<HTMLDivElement>(root, 'onb-err');
  onboardStartBtn = getById<HTMLButtonElement>(root, 'onb-start-btn');
  phoneToastEl = getById<HTMLDivElement>(root, 'phone-toast');

  sWaitWg = getById<SVGGElement>(svgEl, 'wg');
  sWaitWgr = getById<SVGGElement>(svgEl, 'wgr');
  sWaitArcg = getById<SVGGElement>(svgEl, 'arcg');
  sWaitLkc = getById<SVGGElement>(svgEl, 'lkc');
  sWaitLkr = getById<SVGCircleElement>(svgEl, 'lkr');
  sWaitRipEls = Array.from(getById<SVGGElement>(svgEl, 'rip').children) as SVGElement[];
  sFlyFi = getById<SVGGElement>(svgEl, 'fi');
  sFlyFh = getById<SVGGElement>(svgEl, 'fh');
  sFlyFt1 = getById<SVGRectElement>(svgEl, 'ft1');
  sFlyFt2 = getById<SVGRectElement>(svgEl, 'ft2');
  sFailFg = getById<SVGGElement>(svgEl, 'fg');
  sFailText = getById<SVGTextElement>(svgEl, 'fail-text');
  sConfirmTitle = getById<SVGTextElement>(svgEl, 'cf-title');
  sConfirmEmoji = getById<SVGTextElement>(svgEl, 'cf-emoji');
  sConfirmCode = getById<SVGTextElement>(svgEl, 'cf-code');
  sConfirmYes = getById<SVGGElement>(svgEl, 'b-yes');
  sConfirmNo = getById<SVGGElement>(svgEl, 'b-no');
  sRecvRg = getById<SVGGElement>(svgEl, 'rg');
  sRecvRgw = getById<SVGGElement>(svgEl, 'rgw');
  sRecvWl1 = getById<SVGPathElement>(svgEl, 'wl1');
  sRecvWl2 = getById<SVGPathElement>(svgEl, 'wl2');
  sRecvWl3 = getById<SVGPathElement>(svgEl, 'wl3');
  sRecvWc1 = getById<SVGPathElement>(svgEl, 'wc1');
  sRecvWc3 = getById<SVGPathElement>(svgEl, 'wc3');
  sRecvBubEls = Array.from(getById<SVGGElement>(svgEl, 'bub').children) as SVGCircleElement[];

  sRecvRg.setAttribute('transform', `translate(${GX} ${FLOOR})`);
  sRecvRgw.setAttribute('transform', `translate(${GX} ${FLOOR})`);

  BS.length = 0;
  for (let z = 0; z < sRecvBubEls.length; z += 1) {
    BS.push({
      x: 20 + Math.random() * 320,
      y: 900,
      r: 3 + Math.random() * 6,
      vy: 0,
      ph: Math.random() * 6,
    });
  }

  // Instantiate springs (exact parameters from ｖ２.html)
  infoSp = new Sp(1, 260, 22, drawInfo);
  infoVis = new Sp(1, 300, 26, drawInfo);
  dep = new Sp(1, 300, 24, applyDeploy);
  dnSp = new Sp(1, 240, 19, drawDn, 0.004);
  pullP = new Sp(0, 170, 12, drawPull, 0.05);
  dotS = new Sp(0, 320, 15, drawPull);
  cmp = new Sp(0, 230, 19, drawPull);
  menuSp = new Sp(0, 230, 24, drawMenu, 0.002);
  posSp = new Sp(0, 120, 15, (x) => updateWheel(x), 0.01);
  edSp = new Sp(0, 220, 22, (x) => {
    editEl.style.transform = `translateY(${((1 - x) * 60).toFixed(1)}px)`;
  });
  wgs = new Sp(1, 300, 14, applyWait);
  arcS = new Sp(1, 200, 18, applyWait);
  angSp = new Sp(
    0,
    110,
    11,
    (x, v) => {
      W.ang = x;
      applyWait();
      if (settleCb && Math.abs(x - angSp.t) < 2 && Math.abs(v) < 40) {
        const cb = settleCb;
        settleCb = null;
        cb();
      }
    },
    0.1,
  );
  fsx = new Sp(
    0,
    520,
    9,
    (x) => {
      sFailFg.setAttribute('transform', `translate(${(GX + x).toFixed(2)} ${GY})`);
    },
    0.05,
  );
  yesP = new Sp(1, 420, 24, (x) => {
    sConfirmYes.style.transform = `scale(${x.toFixed(3)})`;
  });
  noP = new Sp(1, 420, 24, (x) => {
    sConfirmNo.style.transform = `scale(${x.toFixed(3)})`;
  });
  LY = [
    new Sp(840, 30, 5.2, null, 0.05),
    new Sp(930, 23, 4.8, null, 0.05),
    new Sp(1025, 18, 4.5, null, 0.05),
  ];

  // Bind generic SVG entrance springs (`[data-e]`)
  svgEl.querySelectorAll<AnimatedSvgEl>('[data-e]').forEach((el) => {
    const pop = el.getAttribute('data-e') === 'pop';
    const sp = new Sp(0, pop ? 240 : 150, pop ? 14 : 19, (x) => {
      if (pop) {
        el.style.transform = `scale(${Math.max(0, 0.25 + 0.75 * x).toFixed(3)})`;
      } else {
        el.style.transform = `translateY(${((1 - x) * 44).toFixed(2)}px)`;
      }
      el.style.opacity = String(clamp(x * 1.8, 0, 1));
    });
    el._sp = sp;
    el._d = Number(el.getAttribute('data-d')) || 0;
    sp.set(0);
  });

  /* ---------- Dial Stage Pointer Listeners ---------- */
  dialStageEl.addEventListener('pointerdown', (e) => {
    if (isTransitioning || !isHomeInteractive()) {
      return;
    }
    if (snapAnimId !== null) {
      cancelAnimationFrame(snapAnimId);
      snapAnimId = null;
    }
    posSp.on = false;
    rotS = [];
    isDragging = true;
    gesture = '';
    startX = e.clientX;
    startY = e.clientY;
    startPos = currentPos;
    const targetEl = e.target instanceof Element ? e.target : null;
    const card = targetEl?.closest<HTMLElement>('.card-item') ?? null;
    downCard = card;
    onSel =
      Boolean(card) &&
      card === cardElements[selIdx()] &&
      Math.abs(currentPos - Math.round(currentPos)) < 0.12;
    try {
      dialStageEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });

  dialStageEl.addEventListener('pointermove', (e) => {
    if (!isDragging || isTransitioning) {
      return;
    }
    const dx = (e.clientX - startX) / HS;
    const dy = (e.clientY - startY) / HS;
    if (!gesture) {
      if (Math.hypot(dx, dy) < 7) {
        return;
      }
      if (onSel && dy < 0 && Math.abs(dy) > Math.abs(dx)) {
        gesture = 'pull';
      } else if (onSel && dy > 0 && dy > Math.abs(dx)) {
        gesture = 'down';
      } else {
        gesture = 'rotate';
      }
      if (gesture === 'down') {
        updateWheel(Math.round(currentPos));
        dnSp.on = false;
        dnSp.set(1);
      }
      if (gesture === 'pull') {
        updateWheel(Math.round(currentPos));
        beginPull();
        pullDrag = {
          y0: e.clientY,
          yPrev: e.clientY,
          tPrev: performance.now(),
          v: 0,
          dot: false,
          far: false,
        };
        pullP.on = false;
        pullP.done = null;
      }
    }
    if (gesture === 'down') {
      dnDy = dy;
      dnSp.x = 1 - clamp(dy / 120, 0, 1);
      dnSp.v = 0;
      drawDn();
      return;
    }
    if (gesture === 'pull' && pullDrag) {
      const now = performance.now();
      const dtm = Math.max(1, now - pullDrag.tPrev) / 1000;
      pullDrag.v = pullDrag.v * 0.6 + (((pullDrag.yPrev - e.clientY) / HS) / dtm) * 0.4;
      pullDrag.yPrev = e.clientY;
      pullDrag.tPrev = now;
      const raw = clamp((pullDrag.y0 - e.clientY) / HS, 0, 340);
      pullP.x = raw <= PMAX ? raw : PMAX + (raw - PMAX) * (pkgMode() ? 0.08 : 0.2);
      pullP.v = 0;
      const far = pullP.x >= 70;
      const dtFlag = pullP.x >= 130;
      if (far !== pullDrag.far) {
        pullDrag.far = far;
        dep.go(far ? 0 : 1);
      }
      if (!pkgMode() && dtFlag !== pullDrag.dot) {
        pullDrag.dot = dtFlag;
        dotS.go(dtFlag ? 1 : 0);
      }
      drawPull();
      return;
    }
    const sw = modes[currentModeIndex]!.slotWidth;
    const rawPos = startPos + dx / sw;
    const nearest = Math.round(rawPos);
    const offset = rawPos - nearest;
    rotS.push({ t: performance.now(), p: rawPos });
    if (rotS.length > 8) {
      rotS.shift();
    }
    updateWheel(nearest + offset * 0.72);
  });

  function handleDialUp(e: PointerEvent, cancel: boolean): void {
    if (!isDragging) {
      return;
    }
    isDragging = false;
    try {
      dialStageEl.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (gesture === 'down') {
      if (!cancel && dnDy > 70) {
        const si = selIdx();
        const entry = modes[currentModeIndex]!.items[si];
        playClickTick(950);
        if (entry?.kind === 'plus') {
          dnSp.go(1);
          setMenu(true);
        } else {
          dnSp.set(1);
          openEdit({ modeIndex: currentModeIndex, itemIndex: si });
        }
      } else {
        dnSp.go(1);
      }
      return;
    }
    if (gesture === 'pull' && pullDrag) {
      const pd = pullDrag;
      pullDrag = null;
      const v = pd.v * 0.6;
      if (!cancel && (pullP.x >= 80 || (pullP.x > 35 && pd.v > 500))) {
        commitPull(-v);
      } else {
        dotS.go(0);
        dep.go(1);
        pullP.done = endPullVisual;
        pullP.go(0, -v);
      }
      return;
    }
    if (!gesture && !cancel && downCard?.dataset.i !== undefined) {
      const ti = Number(downCard.dataset.i);
      const nowT = performance.now();
      const tappedItem = modes[currentModeIndex]!.items[ti];
      // Double-tap any card opens editor
      if (lastTap.i === ti && lastTap.m === currentModeIndex && nowT - lastTap.t < 380) {
        lastTap = { t: 0, i: -1, m: -1 };
        snapToNearest();
        openEdit({ modeIndex: currentModeIndex, itemIndex: ti });
        return;
      }
      lastTap = { t: nowT, i: ti, m: currentModeIndex };
      // Single tap on centered "+" card also opens editor directly
      if (ti === selIdx() && tappedItem?.kind === 'plus') {
        openEdit({ modeIndex: currentModeIndex, itemIndex: ti });
        return;
      }
      // Single tap on side card rotates it to center
      if (ti !== selIdx()) {
        const n = cardElements.length;
        const relT = Math.round(wrapSlot(ti + currentPos, n));
        posSp.on = true;
        posSp.x = currentPos;
        posSp.v = 0;
        posSp.go(Math.round(currentPos) - relT);
        return;
      }
    }
    if (gesture === 'rotate' && !cancel && rotS.length > 1) {
      const a = rotS[0]!;
      const b = rotS[rotS.length - 1]!;
      const tn = performance.now();
      const dtv = (b.t - a.t) / 1000;
      if (dtv > 0 && tn - b.t < 90) {
        const vv = clamp((b.p - a.p) / dtv, -16, 16);
        if (Math.abs(vv) > 1.6) {
          flingDial(vv);
          return;
        }
      }
    }
    snapToNearest();
  }

  dialStageEl.addEventListener('pointerup', (e) => handleDialUp(e, false));
  dialStageEl.addEventListener('pointercancel', (e) => handleDialUp(e, true));

  /* ---------- Bottom Dome Zone (Tap / Up = History Sheet / Side = Mode Wave) ---------- */
  let zoneDrag = false;
  let zoneStartX = 0;
  let zoneStartY = 0;
  let zoneDeltaX = 0;
  let zoneDeltaY = 0;
  let zoneMode: '' | 'sheet' | 'wave' = '';
  let zoneS: Array<{ t: number; y: number }> = [];

  zoneEl.addEventListener('pointerdown', (e) => {
    if (isTransitioning || !isHomeInteractive()) {
      return;
    }
    zoneDrag = true;
    zoneMode = '';
    zoneStartX = e.clientX;
    zoneStartY = e.clientY;
    zoneDeltaX = 0;
    zoneDeltaY = 0;
    zoneS = [];
    try {
      zoneEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });

  zoneEl.addEventListener('pointermove', (e) => {
    if (!zoneDrag) {
      return;
    }
    zoneDeltaX = (e.clientX - zoneStartX) / HS;
    zoneDeltaY = (e.clientY - zoneStartY) / HS;
    if (!zoneMode && zoneDeltaY < -9 && -zoneDeltaY > Math.abs(zoneDeltaX)) {
      zoneMode = 'sheet';
      menuSp.on = false;
      infoVis.go(0);
      menuSheetEl.classList.add('on');
    } else if (!zoneMode && Math.abs(zoneDeltaX) > 22 && Math.abs(zoneDeltaX) > Math.abs(zoneDeltaY)) {
      zoneMode = 'wave';
    }
    if (zoneMode === 'sheet') {
      zoneS.push({ t: performance.now(), y: zoneDeltaY });
      if (zoneS.length > 6) {
        zoneS.shift();
      }
      menuSp.x = clamp(-zoneDeltaY / (MH * 0.8), 0, 1.04);
      menuSp.v = 0;
      drawMenu();
    }
  });

  zoneEl.addEventListener('pointerup', (e) => {
    if (!zoneDrag) {
      return;
    }
    zoneDrag = false;
    try {
      zoneEl.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (zoneMode === 'sheet') {
      let v = 0;
      if (zoneS.length > 1) {
        const a = zoneS[0]!;
        const b = zoneS[zoneS.length - 1]!;
        v = -(b.y - a.y) / Math.max(0.001, (b.t - a.t) / 1000) / MH;
      }
      setMenu(menuSp.x > 0.3 || v > 1.2, v);
      return;
    }
    if (zoneMode === 'wave') {
      if (Math.abs(zoneDeltaX) > 28) {
        switchModeWithWave(currentModeIndex === 0 ? 1 : 0);
      }
      return;
    }
    // 半円タップで履歴画面（ドーム拡大シート）を開く
    if (Math.abs(zoneDeltaX) < 12 && Math.abs(zoneDeltaY) < 12 && isHomeInteractive()) {
      playClickTick(950);
      setMenu(true);
    }
  });

  zoneEl.addEventListener('pointercancel', () => {
    zoneDrag = false;
    if (zoneMode === 'sheet') {
      setMenu(menuSp.x > 0.5);
    }
  });

  // Menu scrim & sheet drag-down close
  menuScrimEl.addEventListener('click', () => setMenu(false));
  const sh = { on: false, y0: 0, moved: false, t: [] as Array<{ t: number; y: number }> };
  menuSheetEl.addEventListener('pointerdown', (e) => {
    const targetEl = e.target instanceof Element ? e.target : null;
    if (targetEl?.closest('.mn-scroll') && menuScrollEl.scrollTop > 0) {
      return;
    }
    if (targetEl?.closest('button, .mn-row')) {
      return;
    }
    sh.on = true;
    sh.y0 = e.clientY;
    sh.t = [];
    sh.moved = false;
    try {
      menuSheetEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });
  menuSheetEl.addEventListener('pointermove', (e) => {
    if (!sh.on) {
      return;
    }
    const d = (e.clientY - sh.y0) / HS;
    if (Math.abs(d) > 6) {
      sh.moved = true;
    }
    sh.t.push({ t: performance.now(), y: d });
    if (sh.t.length > 6) {
      sh.t.shift();
    }
    menuSp.on = false;
    menuSp.x = clamp(1 - Math.max(0, d) / MH, 0, 1);
    menuSp.v = 0;
    drawMenu();
  });
  const handleSheetUp = () => {
    if (!sh.on) {
      return;
    }
    sh.on = false;
    let v = 0;
    if (sh.t.length > 1) {
      const a = sh.t[0]!;
      const b = sh.t[sh.t.length - 1]!;
      v = (b.y - a.y) / Math.max(0.001, (b.t - a.t) / 1000) / MH;
    }
    if (sh.moved) {
      setMenu(menuSp.x > 0.7 && v < 1.2, -v);
    }
  };
  menuSheetEl.addEventListener('pointerup', handleSheetUp);
  menuSheetEl.addEventListener('pointercancel', handleSheetUp);

  themeBtnEl.addEventListener('click', (e) => {
    e.stopPropagation();
    themeOverride =
      themeOverride === 'system' ? 'dark' : themeOverride === 'dark' ? 'light' : 'system';
    applyThemeMode();
  });

  // Page dots mode switch
  pageDotEls.forEach((dot) => {
    dot.addEventListener('click', () => {
      const tp = Number(dot.dataset.page);
      if (tp === currentModeIndex) {
        return;
      }
      switchModeWithWave(tp);
    });
  });

  /* ---------- Onboarding Overlay Actions ---------- */
  onboardStartBtn.addEventListener('click', () => {
    completeOnboarding();
  });

  /* ---------- Edit Screen Actions ---------- */
  edTypeSelect.addEventListener('change', () => {
    updateCardInputPlaceholders();
  });

  getById<HTMLButtonElement>(root, 'ed-card-back').addEventListener('click', () => {
    transitionToStep('home');
  });
  getById<HTMLButtonElement>(root, 'ed-pkg-back').addEventListener('click', () => {
    transitionToStep('home');
  });

  getById<HTMLButtonElement>(root, 'ed-card-save').addEventListener('click', () => {
    if (!boundHandlers) {
      return;
    }
    showEditError(null);
    const type = edTypeSelect.value as ContactItem['type'];
    const service = type === 'sns' && edServiceSelect.value ? edServiceSelect.value : undefined;
    const value = edUrlInput.value.trim();
    const label =
      edTitleInput.value.trim() ||
      (service
        ? service.toUpperCase()
        : type === 'url'
          ? value.replace(/^https?:\/\//i, '').slice(0, 32)
          : type);
    if (!value) {
      showEditError('URL・ID・連絡先を入力してください。');
      return;
    }
    const targetId = currentEditTarget?.itemId;
    closeEditorAfterSave = true;
    boundHandlers.onSaveItem({
      ...(targetId ? { id: targetId } : {}),
      type,
      service,
      label,
      value,
    });
  });

  edCardDelBtn.addEventListener('click', () => {
    const id = currentEditTarget?.itemId;
    if (!boundHandlers || !id) {
      return;
    }
    closeEditorAfterSave = true;
    boundHandlers.onDeleteItem(id);
  });

  getById<HTMLButtonElement>(root, 'ed-pkg-save').addEventListener('click', () => {
    if (!boundHandlers) {
      return;
    }
    showEditError(null);
    const name = edPkgNameInput.value.trim();
    if (!name) {
      showEditError('パッケージ名を入力してください。');
      return;
    }
    if (pkgSelectedIds.size === 0) {
      showEditError('含めるリンクを 1 件以上選択してください。');
      return;
    }
    const tplId = currentEditTarget?.templateId ?? `preset-${Date.now()}`;
    closeEditorAfterSave = true;
    boundHandlers.onSaveTemplate({
      id: tplId,
      name,
      itemIds: Array.from(pkgSelectedIds),
    });
  });

  edPkgDelBtn.addEventListener('click', () => {
    const id = currentEditTarget?.templateId;
    if (!boundHandlers || !id) {
      return;
    }
    closeEditorAfterSave = true;
    boundHandlers.onDeleteTemplate(id);
  });

  getById<HTMLButtonElement>(root, 'ed-add').addEventListener('click', () => {
    // Switch inside editor to create a new link item
    currentEditTarget = { modeIndex: 0 };
    showEditError(null);
    edCardEl.classList.add('on');
    edPkgEl.classList.remove('on');
    edTypeSelect.value = 'url';
    edServiceSelect.value = 'x';
    edTitleInput.value = '';
    edUrlInput.value = '';
    edCardDelBtn.style.display = 'none';
    updateCardInputPlaceholders();
    setEditHue(hueForOrderIndex(currentItems.length));
  });

  /* ---------- Wait / Fly / Recv Overlay Button Actions ---------- */
  getById<HTMLButtonElement>(root, 'wait-cancel-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    boundHandlers?.onCancel();
  });

  getById<HTMLButtonElement>(root, 'fly-cancel-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    boundHandlers?.onCancel();
  });

  getById<HTMLButtonElement>(root, 'recv-done-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    boundHandlers?.onCancel();
  });

  /* ---------- SVG Touch / Pointer Controls (link, confirm, fly, recv, fail) ---------- */
  let phoneDown: PhoneDownState | null = null;
  let flyDrag: FlyDragState | null = null;

  function toSvgPoint(e: PointerEvent): { x: number; y: number } {
    const r = svgEl.getBoundingClientRect();
    const s = r.width / 360 || 1;
    return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s };
  }

  function spawnTapMark(p: { x: number; y: number }): void {
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('class', 'f-onv');
    c.setAttribute('cx', p.x.toFixed(1));
    c.setAttribute('cy', p.y.toFixed(1));
    c.setAttribute('r', '8');
    svgEl.appendChild(c);
    if (prefersReducedMotion()) {
      setTimeout(() => c.remove(), 200);
      return;
    }
    let t = 0;
    addTicker((dt) => {
      t += dt;
      c.setAttribute('r', (8 + 28 * (1 - Math.exp(-t * 14))).toFixed(1));
      c.setAttribute('opacity', (0.35 * Math.exp(-t * 7)).toFixed(3));
      if (t > 0.7) {
        c.remove();
        return false;
      }
    });
  }

  function inRect(p: { x: number; y: number }, x: number, y: number, w: number, h: number): boolean {
    return p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h;
  }

  phoneEl.addEventListener('pointerdown', (e) => {
    if (busy || curStep === 'home' || curStep === 'edit') {
      return;
    }
    const targetEl = e.target instanceof Element ? e.target : null;
    if (targetEl?.closest('button, .recv-card, .cf-card')) {
      return;
    }
    const p = toSvgPoint(e);
    spawnTapMark(p);
    phoneDown = { step: curStep };

    if (curStep === 'fly') {
      if ((F.ph === 'idle' || F.ph === 'back') && Math.hypot(p.x - 180, p.y - F.y) < 120) {
        flyDrag = { off: F.y - p.y, yPrev: p.y, tPrev: performance.now(), v: 0 };
        F.ph = 'drag';
        F.vy = 0;
        try {
          phoneEl.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
    } else if (curStep === 'confirm') {
      if (inRect(p, 32, 360, 140, 50)) {
        yesP.go(0.92);
      } else if (inRect(p, 188, 360, 140, 50)) {
        noP.go(0.92);
      }
    }
  });

  phoneEl.addEventListener('pointermove', (e) => {
    if (flyDrag) {
      const qf = toSvgPoint(e);
      const nf = performance.now();
      const dtf = Math.max(1, nf - flyDrag.tPrev) / 1000;
      flyDrag.v = flyDrag.v * 0.6 + ((qf.y - flyDrag.yPrev) / dtf) * 0.4;
      flyDrag.yPrev = qf.y;
      flyDrag.tPrev = nf;
      F.y = clamp(qf.y + flyDrag.off, -100, 780);
      F.vy = 0;
      applyFly();
      return;
    }
    if (phoneDown && phoneDown.step === 'recv') {
      const q2 = toSvgPoint(e);
      if (phoneDown.px === undefined || phoneDown.py === undefined) {
        phoneDown.px = q2.x;
        phoneDown.py = q2.y;
        phoneDown.mv = 0;
      }
      const ddx = q2.x - phoneDown.px;
      phoneDown.mv = (phoneDown.mv ?? 0) + Math.abs(ddx) + Math.abs(q2.y - phoneDown.py);
      phoneDown.px = q2.x;
      phoneDown.py = q2.y;
      if (Math.abs(ddx) > 0.4) {
        stirLiquid(ddx * 40);
      }
    }
  });

  function handlePhoneRelease(e: PointerEvent, cancel: boolean): void {
    if (!phoneDown) {
      return;
    }
    const p = toSvgPoint(e);
    const step = phoneDown.step;
    yesP.go(1);
    noP.go(1);

    if (flyDrag) {
      const f0 = flyDrag;
      flyDrag = null;
      phoneDown = null;
      const vf = clamp(f0.v, -2600, 1200);
      if (!cancel && (vf < -450 || F.y < 430)) {
        F.ph = 'launch';
        F.tl = F.t - 0.25;
        F.vy = Math.min(vf, -650);
      } else {
        F.ph = 'back';
        F.vy = vf * 0.5;
      }
      return;
    }

    phoneDown = null;
    if (cancel || curStep !== step || busy) {
      return;
    }

    if (step === 'confirm') {
      if (inRect(p, 32, 360, 140, 50)) {
        playClickTick(1300);
        const fromDomeReceive = activeTransfer?.origin === 'dome';
        setTimeout(() => {
          if (curStep !== 'confirm') {
            return;
          }
          if (fromDomeReceive) {
            transitionToStep('waitRecv');
            void boundHandlers?.onConfirmSend?.();
          } else {
            // 通常カード・＋カード（空送信）ともに「i」を上へはじく発射画面（fly）へ進む
            transitionToStep('fly');
          }
        }, 200);
      } else if (inRect(p, 188, 360, 140, 50)) {
        playClickTick(700);
        setTimeout(() => {
          boundHandlers?.onCancel();
        }, 180);
      }
      return;
    }

    if (step === 'link' || step === 'waitSend') {
      if (!matchedSession && Math.hypot(p.x - 180, p.y - 380) < 120) {
        startManualSearch();
      }
      return;
    }

    if (step === 'waitRecv') {
      if (pendingRecvReveal) {
        pendingRecvReveal = false;
        transitionToStep('recv');
        return;
      }
      if (
        !matchedSession &&
        (Math.hypot(p.x - 180, p.y - 380) < 130 || Math.hypot(p.x - 180, p.y - FLOOR) < 130)
      ) {
        startManualSearch();
      }
      return;
    }

    if (step === 'fail') {
      boundHandlers?.onCancel();
    }
  }

  phoneEl.addEventListener('pointerup', (e) => handlePhoneRelease(e, false));
  phoneEl.addEventListener('pointercancel', (e) => handlePhoneRelease(e, true));

  // Keyboard convenience on desktop
  window.addEventListener('keydown', (e) => {
    if (!isHomeInteractive()) {
      return;
    }
    if (e.key === 'ArrowLeft') {
      posSp.on = true;
      posSp.x = currentPos;
      posSp.v = 0;
      posSp.go(Math.round(currentPos) + 1);
    } else if (e.key === 'ArrowRight') {
      posSp.on = true;
      posSp.x = currentPos;
      posSp.v = 0;
      posSp.go(Math.round(currentPos) - 1);
    } else if (e.key === 'ArrowUp') {
      beginPull();
      commitPull(0);
    }
  });

  mounted = true;
  currentModeIndex = 1;
  syncPageDots();
  fitStage();
  window.addEventListener('resize', fitStage);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(fitStage).observe(phoneEl);
  }
  applyThemeMode();
  applyWait();
  rebuildModesData(false);
  renderHistoryMenu();
  resetHome(false);
  if (!isOnboarded()) {
    openOnboarding();
  }
}

/* ==========================================================================
   UiModule Contract Implementation
   ========================================================================== */

export function bindHandlers(handlers: UiHandlers): void {
  boundHandlers = handlers;
}

export function showHome(): void {
  mountUi();
  if (!mounted) {
    return;
  }
  closeEditorAfterSave = false;
  transitionToStep('home');
}

export function showRoleSelect(): void {
  showHome();
}

export function showItemPicker(items: ContactItem[], templates: Template[]): void {
  currentItems = items.map((i) => ({ ...i }));
  currentTemplates = templates.map((t) => ({ ...t, itemIds: [...t.itemIds] }));
  mountUi();
  if (!mounted) {
    return;
  }
  rebuildModesData(true);
  if (curStep !== 'home') {
    transitionToStep('home');
  }
}

export function showReadyToExchange(): void {
  mountUi();
  if (!mounted) {
    return;
  }
  if (curStep !== 'link' && curStep !== 'waitSend') {
    transitionToStep('link');
  } else {
    updateWaitOverlay();
  }
}

export function showReadyToSend(): void {
  showReadyToExchange();
}

export function showWaitingReceive(): void {
  mountUi();
  if (!mounted) {
    return;
  }
  // ＋カード上引き（空送信）から来た場合は link/waitSend のまま維持する
  if (activeTransfer?.origin === 'pull' && (curStep === 'link' || curStep === 'waitSend')) {
    updateWaitOverlay();
    return;
  }
  if (curStep !== 'waitRecv') {
    transitionToStep('waitRecv');
  } else {
    updateWaitOverlay();
  }
}

export function showMatchConfirm(session: Session): void {
  mountUi();
  if (!mounted) {
    return;
  }
  vibratePattern([35, 30, 60]);
  matchedSession = session;
  transitionToStep('ok');
}

export function showEditor(items: ContactItem[], templates: Template[]): void {
  currentItems = items.map((i) => ({ ...i }));
  currentTemplates = templates.map((t) => ({ ...t, itemIds: [...t.itemIds] }));
  if (isBulkSavingOnboarding) {
    return;
  }
  mountUi();
  if (!mounted) {
    return;
  }
  rebuildModesData(true);
  if (closeEditorAfterSave) {
    closeEditorAfterSave = false;
    showPhoneToast('保存しました', 2000);
    transitionToStep('home');
    return;
  }
  if (curStep !== 'edit') {
    openEdit({ modeIndex: currentModeIndex, itemIndex: selIdx() });
  } else if (edPkgEl.classList.contains('on')) {
    renderPkgChecklist();
  }
}

export function playSendAnimation(): void {
  vibratePattern([45, 30, 80]);
  if (curStep !== 'recv' && curStep !== 'fly') {
    showPhoneToast('連絡先を送信しました！', 2600);
  }
}

export function playReceiveAnimation(): void {
  vibratePattern([45, 30, 80]);
}

export function showReceivedLinks(links: SafeLink[]): void {
  currentReceivedLinks = links.map((l) => ({ ...l }));
  mountUi();
  if (!mounted) {
    return;
  }
  if (deferredHueTimer !== null) {
    clearTimeout(deferredHueTimer);
    deferredHueTimer = null;
  }
  // 相手から届いたカードの色を液体(#lg)と落下「！」(#gg)へ反映する
  phoneEl.removeAttribute('data-empty');
  const firstHue = hueForOrderIndex(0);
  const secondHue = links.length > 1 ? hueForOrderIndex(1) : firstHue;
  setHue(firstHue);
  phoneEl.style.setProperty('--sel-a', `hsl(${firstHue} 72% var(--ringL))`);
  phoneEl.style.setProperty(
    '--sel-b',
    links.length > 1 ? `hsl(${secondHue} 72% var(--ringL))` : `hsl(${firstHue} 72% var(--ringL))`,
  );

  if (prefersReducedMotion()) {
    pendingRecvReveal = false;
    transitionToStep('recv');
    return;
  }
  // 送られたカード色の「！」が上から落ちてバウンド着地 → 液体がせり上がり「！」が空になる演出を連続再生
  pendingRecvReveal = true;
  transitionToStep('waitRecv');
}

export function confirmOpenLink(link: SafeLink): boolean {
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    return window.confirm(
      `${link.label}\nドメイン: ${link.domain}\n(${link.value})\n\nこの外部リンクを開きますか？`,
    );
  }
  return true;
}

export function showHistory(records: ReceivedRecord[]): void {
  currentHistory = records.slice();
  mountUi();
  if (!mounted) {
    return;
  }
  renderHistoryMenu();
  if (!menuOpen && curStep === 'home') {
    setMenu(true, undefined, false);
  }
}

export function showError(error: ErrorCode): void {
  if (isBulkSavingOnboarding) {
    onboardingSaveError = error;
    return;
  }
  mountUi();
  if (!mounted) {
    return;
  }
  closeEditorAfterSave = false;
  const msg = ERROR_MESSAGES[error];
  if (curStep === 'edit') {
    showEditError(msg);
    return;
  }
  if (error === 'PERMISSION_DENIED') {
    showPhoneToast(msg, 3800);
    return;
  }
  if (curStep === 'home') {
    showPhoneToast(msg, 3500);
    return;
  }
  transitionToStep('fail', msg);
}

export const uiBeta: UiModule = {
  bindHandlers,
  showHome,
  showRoleSelect,
  showReadyToExchange,
  showReadyToSend,
  showWaitingReceive,
  showMatchConfirm,
  showEditor,
  showItemPicker,
  playSendAnimation,
  playReceiveAnimation,
  showReceivedLinks,
  confirmOpenLink,
  showHistory,
  showError,
};
