// 裸K交易練習遊戲 — 完整版（階段1–5）
// 當沖5分K / 波段日K / 真實歷史日K，紅漲綠跌＋成交量，可縮放左右滑。
// 指標（均線、量均線、VWAP、RSI14、MACD 12/26/9、KD 9/3/3）預設關閉、可開關對照，
// 只用已出現K線在前端計算，不洩漏未來；秘書與檢討評分仍依裸K定義。
// 下單、停損、費用、支撐壓力與爆量判斷、檢討評分、總結算都在伺服器計算，
// 前端只拿到已出現的K線，Y軸只依可見K線計算，不洩漏未來。

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Cat,
  ChartCandlestick,
  Cherry,
  ChevronDown,
  ChevronRight,
  Coins,
  Crown,
  Flame,
  Gem,
  Ghost,
  Lock,
  PiggyBank,
  Rabbit,
  Rocket,
  Shield,
  Swords, Target,
  Ticket,
  Trophy,
  Turtle,
  type LucideIcon
} from "lucide-react";
import { OneScreen, bytesToBase64 } from "./sdk";
import { FIELDS } from "./fields";
import { api, type ApiResponse } from "./api";
import { KLINE_ASSETS } from "./klineAssets";

type GameState = ApiResponse<typeof api, "startGame">;
type Candle = GameState["candles"][number];
type Episode = GameState["episodes"][number];
type Profile = ApiResponse<typeof api, "getProfile">;
type AvatarColor = Profile["avatar"];
type AvatarIcon = Profile["avatarIcon"];
type AvatarFrame = Profile["avatarFrame"];
type Leaderboard = ApiResponse<typeof api, "getLeaderboard">;
type LeaderboardEntry = Leaderboard["entries"][number];
type EquippedTitle = Profile["equippedTitle"];
type TitleUnlock = Profile["titleUnlocks"][number];
type Learning = ApiResponse<typeof api, "getLearningStats">;
type Kmoney = ApiResponse<typeof api, "getKmoney">;
type Shop = ApiResponse<typeof api, "getShop">;
type ShopItem = Shop["items"][number];
type KmoneyDetail = NonNullable<GameState["kmoneyDetail"]>;
type Tool =
  | "profile"
  | "shop"
  | "leaderboard"
  | "backtest"
  | "learning"
  | "templates"
  | "settings"
  | "help"
  | "checklist";
type GameSettings = GameState["settings"];
type Emotion = "冷靜有計畫" | "興奮" | "害怕錯過" | "報復性交易" | "無聊手癢" | "緊張害怕";
const EMOTIONS: Emotion[] = ["冷靜有計畫", "興奮", "害怕錯過", "報復性交易", "無聊手癢", "緊張害怕"];
const SETTINGS_KEY = "luok-settings";
const UI_KEY = "luok-ui";
const DEFAULT_SETTINGS: GameSettings = {
  cost: { feeRatePct: 0.1425, feeDiscount: 0.6, taxPct: 0.3, dayTradeTaxPct: 0.15, slippagePct: 0.1 },
  risk: {
    stopMode: "manual", fixedStopPct: 3, atrMult: 2, trailingPct: 5,
    takeProfitPct: 0, maxRiskPct: 1, dailyLossLimitPct: 3, maxPositionPct: 100,
  },
};
interface UiPrefs {
  theme: "system" | "light" | "dark";
  fontSize: "s" | "m" | "l";
  reduceMotion: boolean;
  proMode: boolean;
  confirmSmallOrders: boolean;
}
const DEFAULT_UI: UiPrefs = { theme: "system", fontSize: "m", reduceMotion: false, proMode: false, confirmSmallOrders: true };
function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      cost: { ...DEFAULT_SETTINGS.cost, ...(parsed.cost ?? {}) },
      risk: { ...DEFAULT_SETTINGS.risk, ...(parsed.risk ?? {}) },
    };
  } catch { return DEFAULT_SETTINGS; }
}
function loadUi(): UiPrefs {
  try {
    const raw = localStorage.getItem(UI_KEY);
    return raw ? { ...DEFAULT_UI, ...(JSON.parse(raw) as Partial<UiPrefs>) } : DEFAULT_UI;
  } catch { return DEFAULT_UI; }
}
const STRATEGY_TEMPLATES = [
  { id: "breakout", name: "突破追價", strategy: "breakout" as const, lookback: 20, stopPct: 5, takeProfitPct: 15, maxRiskPct: 1,
    plain: "收盤衝過前20天最高價才買，賭它繼續衝。白話：門被撞開才跟進去，假突破會被停損打出來，所以停損一定要設。" },
  { id: "support", name: "支撐反彈", strategy: "supportBounce" as const, lookback: 20, stopPct: 3, takeProfitPct: 8, maxRiskPct: 1,
    plain: "跌到前20天低點附近、收紅K才買，賭它反彈。白話：在地板附近撿，跌破地板就跑，風險小、目標也小。" },
  { id: "macross", name: "均線趨勢", strategy: "maCross" as const, lookback: 20, stopPct: 8, takeProfitPct: 0, maxRiskPct: 2,
    plain: "5日均線黃金交叉20日均線買、死亡交叉賣。白話：順著大方向走，盤整時會被來回巴，趨勢盤才賺得到大波段。" },
  { id: "rsi", name: "RSI超賣反彈", strategy: "rsiRevert" as const, lookback: 14, stopPct: 4, takeProfitPct: 10, maxRiskPct: 1,
    plain: "RSI跌破30後站回30才買，賭短線跌過頭反彈。白話：橡皮筋拉太緊會彈回來，但空頭中會一直超賣，要靠停損保護。" },
];
type Mode = "intraday" | "swing" | "real";
type OrderKind = "buy" | "short" | "add" | "reduce" | "closeAll";
type Reason = "支撐反彈" | "突破壓力" | "回測不破" | "跌破支撐" | "高檔反轉" | "其他";

const UP = "#e5484d";
const DOWN = "#2fa36b";
const DIM = "#8b96a5";
const GRID = "#1e2735";
const AMBER = "#f5b544";
const STORAGE_KEY = "luok-game-id";
const SOUND_KEY = "luok-sound";
const INDICATOR_KEY = "luok-indicators";
const MIN_VISIBLE = 12;
const CAPITAL = 1_000_000;
const REASONS: Reason[] = ["支撐反彈", "突破壓力", "回測不破", "跌破支撐", "高檔反轉", "其他"];
const DISCOUNTS = [
  { value: 1, label: "無折" },
  { value: 0.6, label: "6折" },
  { value: 0.38, label: "3.8折" },
  { value: 0.28, label: "2.8折" },
];
const KIND_LABEL: Record<OrderKind, string> = {
  buy: "買進",
  short: "放空",
  add: "加碼",
  reduce: "減碼",
  closeAll: "全部平倉",
};

function fmtPrice(p: number): string {
  if (p >= 1000) return p.toFixed(0);
  if (p >= 100) return p.toFixed(1);
  return p.toFixed(2);
}
function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("zh-TW");
}
function fmtSigned(n: number): string {
  return `${n >= 0 ? "+" : "−"}${fmtInt(Math.abs(n))}`;
}
// 未實現報酬率：未實現損益 ÷ 持倉成本（均價×張數×1000），多空都適用。
function unrealizedPct(avgPrice: number, positionLots: number, unrealizedPnl: number): number | null {
  const cost = avgPrice * Math.abs(positionLots) * 1000;
  return cost > 0 ? (unrealizedPnl / cost) * 100 : null;
}
function fmtUnrealized(avgPrice: number, positionLots: number, unrealizedPnl: number): string {
  const pct = unrealizedPct(avgPrice, positionLots, unrealizedPnl);
  const arrow = unrealizedPnl > 0 ? "▲ +" : unrealizedPnl < 0 ? "▼ −" : "";
  const pctText = pct === null ? "" : `（${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(2)}%）`;
  return `${arrow}NT$${fmtInt(Math.abs(unrealizedPnl))}${pctText}`;
}
function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}
function tickSize(price: number): number {
  if (price < 10) return 0.01;
  if (price < 50) return 0.05;
  if (price < 100) return 0.1;
  if (price < 500) return 0.5;
  if (price < 1000) return 1;
  return 5;
}
function barLabel(data: GameState, c: Candle): string {
  // 真實歷史局中時間被遮成 D1、D2…，結算後才顯示真實日期。
  if (data.mode === "real" && c.time.includes("/")) return `${c.time} 日K`;
  if (data.mode !== "intraday") return `第 ${c.day + 1} 根日K`;
  const minutes = 9 * 60 + (c.indexInDay + 1) * 5;
  const end = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  return `${c.day === 0 ? "前一日" : "今日"} ${c.time}–${end}`;
}

// ---------- indicators (default off, revealed bars only) ----------
type SubIndicator = "none" | "rsi" | "macd" | "kd";
interface IndicatorSettings {
  ma: boolean;
  volMa: boolean;
  vwap: boolean;
  sub: SubIndicator;
}
const DEFAULT_INDICATORS: IndicatorSettings = { ma: true, volMa: false, vwap: false, sub: "none" };
type Series = (number | null)[];
interface IndicatorSeries {
  ma5: Series;
  ma20: Series;
  ma60: Series;
  volMa5: Series;
  volMa20: Series;
  vwap: Series;
  rsi: Series;
  dif: Series;
  dea: Series;
  hist: Series;
  k: Series;
  d: Series;
}
const MA_COLORS = { ma5: "#60a5fa", ma20: "#c084fc", ma60: "#fb923c", vwap: "#facc15" };
const VOL_MA_COLORS = { volMa5: "#38bdf8", volMa20: "#e879f9" };

function smaSeries(values: number[], period: number): Series {
  const out: Series = values.map(() => null);
  let sum = 0;
  values.forEach((v, i) => {
    sum += v;
    if (i >= period) sum -= values[i - period] ?? 0;
    if (i >= period - 1) out[i] = sum / period;
  });
  return out;
}
function emaSeries(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  values.forEach((v, i) => {
    const prev = out[i - 1];
    out.push(prev === undefined ? v : v * k + prev * (1 - k));
  });
  return out;
}

// All series derive only from candles already sent to the client (revealed
// prefix), so turning indicators on can never leak future bars.
function computeIndicators(candles: Candle[], mode: Mode): IndicatorSeries {
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const typical = candles.map((c) => (c.high + c.low + c.close) / 3);

  // VWAP: intraday = today's cumulative volume-weighted typical price
  // (previous day left blank); daily modes = rolling 20-day volume-weighted
  // average, labelled 近20日VWAP — not a same-day VWAP.
  const vwap: Series = candles.map(() => null);
  if (mode === "intraday") {
    let pv = 0;
    let vol = 0;
    candles.forEach((c, i) => {
      if (c.day !== 1) return;
      pv += (typical[i] ?? 0) * c.volume;
      vol += c.volume;
      if (vol > 0) vwap[i] = pv / vol;
    });
  } else {
    let pv = 0;
    let vol = 0;
    candles.forEach((c, i) => {
      pv += (typical[i] ?? 0) * c.volume;
      vol += c.volume;
      if (i >= 20) {
        const old = candles[i - 20];
        if (old) {
          pv -= (typical[i - 20] ?? 0) * old.volume;
          vol -= old.volume;
        }
      }
      if (i >= 19 && vol > 0) vwap[i] = pv / vol;
    });
  }

  // RSI14 (Wilder smoothing)
  const rsi: Series = candles.map(() => null);
  if (closes.length > 14) {
    let gain = 0;
    let loss = 0;
    for (let i = 1; i <= 14; i++) {
      const diff = (closes[i] ?? 0) - (closes[i - 1] ?? 0);
      if (diff > 0) gain += diff;
      else loss -= diff;
    }
    gain /= 14;
    loss /= 14;
    const rsiAt = () => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
    rsi[14] = rsiAt();
    for (let i = 15; i < closes.length; i++) {
      const diff = (closes[i] ?? 0) - (closes[i - 1] ?? 0);
      gain = (gain * 13 + Math.max(diff, 0)) / 14;
      loss = (loss * 13 + Math.max(-diff, 0)) / 14;
      rsi[i] = rsiAt();
    }
  }

  // MACD 12/26/9; DIF shown after 26 bars, DEA/histogram after 9 more.
  const ema12 = emaSeries(closes, 12);
  const ema26 = emaSeries(closes, 26);
  const difRaw = closes.map((_, i) => (ema12[i] ?? 0) - (ema26[i] ?? 0));
  const deaRaw = emaSeries(difRaw, 9);
  const dif: Series = difRaw.map((v, i) => (i >= 25 ? v : null));
  const dea: Series = deaRaw.map((v, i) => (i >= 33 ? v : null));
  const hist: Series = difRaw.map((v, i) => (i >= 33 ? v - (deaRaw[i] ?? 0) : null));

  // KD 9/3/3, seeded K=D=50 at the first RSV.
  const k: Series = candles.map(() => null);
  const d: Series = candles.map(() => null);
  let kPrev = 50;
  let dPrev = 50;
  candles.forEach((c, i) => {
    if (i < 8) return;
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - 8; j <= i; j++) {
      const bar = candles[j];
      if (!bar) continue;
      hh = Math.max(hh, bar.high);
      ll = Math.min(ll, bar.low);
    }
    const rsv = hh > ll ? ((c.close - ll) / (hh - ll)) * 100 : 50;
    kPrev = (2 / 3) * kPrev + (1 / 3) * rsv;
    dPrev = (2 / 3) * dPrev + (1 / 3) * kPrev;
    k[i] = kPrev;
    d[i] = dPrev;
  });

  return {
    ma5: smaSeries(closes, 5),
    ma20: smaSeries(closes, 20),
    ma60: smaSeries(closes, 60),
    volMa5: smaSeries(volumes, 5),
    volMa20: smaSeries(volumes, 20),
    vwap,
    rsi,
    dif,
    dea,
    hist,
    k,
    d,
  };
}
function lastValue(series: Series): number | null {
  for (let i = series.length - 1; i >= 0; i--) {
    const v = series[i];
    if (v !== null && v !== undefined) return v;
  }
  return null;
}
function vwapLabel(mode: Mode): string {
  return mode === "intraday" ? "今日VWAP" : "近20日VWAP";
}

// ---------- sound & haptics ----------
let audioCtx: AudioContext | null = null;
function playSound(kind: string, enabled: boolean) {
  if (!enabled) return;
  try {
    audioCtx ??= new AudioContext();
    const ctx = audioCtx;
    if (ctx.state === "suspended") void ctx.resume();
    const notes: Record<string, [number, number][]> = {
      next: [[660, 0.06]],
      order: [[520, 0.07], [780, 0.07]],
      fill: [[587, 0.08], [880, 0.1]],
      win: [[523, 0.1], [659, 0.1], [784, 0.16]],
      lose: [[392, 0.12], [311, 0.18]],
      stop: [[440, 0.1], [440, 0.1], [294, 0.2]],
      reject: [[196, 0.16]],
      finish: [[523, 0.12], [659, 0.12], [784, 0.12], [1047, 0.24]],
    };
    const seq = notes[kind] ?? notes.next ?? [];
    let t = ctx.currentTime;
    for (const [freq, dur] of seq) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur);
      t += dur * 0.92;
    }
  } catch {
    /* audio unavailable */
  }
}
function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}

interface Toast {
  id: number;
  text: string;
  tone: "good" | "bad" | "info";
}

export function App() {
  const queryClient = useQueryClient();
  const [gameId, setGameId] = useState<number | null>(null);
  // Desktop gets a wider chart, so start with more bars visible there.
  const [view, setView] = useState(() => {
    const wide = typeof window !== "undefined" && window.innerWidth >= 1024;
    return wide ? { visible: 90, end: 90 } : { visible: 60, end: 60 };
  });
  const [notice, setNotice] = useState("");
  const [showModeSelect, setShowModeSelect] = useState(false);
  const [showSwapConfirm, setShowSwapConfirm] = useState(false);
  const [orderKind, setOrderKind] = useState<OrderKind | null>(null);
  const [panel, setPanel] = useState<
    "signals" | "log" | "reviews" | "settlement" | "secretary" | "report" | "position" | null
  >(null);
  const [tool, setToolState] = useState<Tool | null>(null);
  // 從主頁打開工具、或進過排行榜後，關閉工具要回主頁，不要掉回交易畫面。
  // 工具之間互相跳轉（例如排行榜點玩家看個人資料）保留這個去向。
  const [toolReturnHome, setToolReturnHome] = useState(false);
  const setTool = (nextTool: Tool | null) => {
    if (nextTool === "leaderboard") setToolReturnHome(true);
    if (nextTool === null) setToolReturnHome(false);
    setToolState(nextTool);
  };
  // 個人資料編輯未儲存守門：ProfilePanel 註冊，關閉面板前先問它要不要攔下跳確認。
  const profileLeaveGuardRef = useRef<((proceed: () => void) => boolean) | null>(null);
  const [settings, setSettings] = useState<GameSettings>(loadSettings);
  const [ui, setUi] = useState<UiPrefs>(loadUi);
  const [showIndicators, setShowIndicators] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [backtestPreset, setBacktestPreset] = useState<(typeof STRATEGY_TEMPLATES)[number] | null>(null);
  const updateSettingsLocal = (next: GameSettings) => {
    setSettings(next);
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const updateUi = (next: UiPrefs) => {
    setUi(next);
    try { localStorage.setItem(UI_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  useEffect(() => {
    const root = document.documentElement;
    if (ui.theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", ui.theme);
    root.classList.toggle("reduce-motion", ui.reduceMotion);
  }, [ui.theme, ui.reduceMotion]);
  const isDark =
    ui.theme === "dark" ||
    (ui.theme === "system" && typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  const [selectedBar, setSelectedBar] = useState<number | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [soundOn, setSoundOn] = useState(() => {
    try {
      return localStorage.getItem(SOUND_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const [indicators, setIndicators] = useState<IndicatorSettings>(() => {
    try {
      const raw = localStorage.getItem(INDICATOR_KEY);
      if (!raw) return DEFAULT_INDICATORS;
      const parsed = JSON.parse(raw) as Partial<IndicatorSettings>;
      return {
        ma: parsed.ma !== false,
        volMa: parsed.volMa === true,
        vwap: parsed.vwap === true,
        sub: parsed.sub === "rsi" || parsed.sub === "macd" || parsed.sub === "kd" ? parsed.sub : "none",
      };
    } catch {
      return DEFAULT_INDICATORS;
    }
  });
  const updateIndicators = (next: IndicatorSettings) => {
    setIndicators(next);
    try {
      localStorage.setItem(INDICATOR_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const lastSeqRef = useRef<{ gameId: number; seq: number } | null>(null);
  const settledRef = useRef<number | null>(null);
  const swapModeRef = useRef<Mode | null>(null);

  const game = useQuery({
    queryKey: ["game", gameId],
    queryFn: () => api.getGame({ gameId: gameId ?? 0 }),
    enabled: gameId !== null,
  });
  const profile = useQuery({ queryKey: ["profile"], queryFn: () => api.getProfile({}) });
  const kmoney = useQuery({ queryKey: ["kmoney"], queryFn: () => api.getKmoney({}) });
  const data = game.data;

  // 首次開啟（還沒完成教學、也還沒打完任何一局）自動進新手教學；
  // 老玩家不打擾，可從「說明」重看。
  const tutorialAutoRef = useRef(false);
  useEffect(() => {
    if (tutorialAutoRef.current) return;
    const km = kmoney.data;
    if (!km || km.isGuest) return;
    tutorialAutoRef.current = true;
    if (!km.tutorialDone && km.gamesFinished === 0) setShowTutorial(true);
  }, [kmoney.data]);

  const pushToasts = (state: GameState) => {
    const prev = lastSeqRef.current;
    const maxSeq = state.events.reduce((m, e) => Math.max(m, e.seq), 0);
    if (!prev || prev.gameId !== state.gameId) {
      lastSeqRef.current = { gameId: state.gameId, seq: maxSeq };
      return;
    }
    const fresh = state.events.filter((e) => e.seq > prev.seq);
    lastSeqRef.current = { gameId: state.gameId, seq: Math.max(prev.seq, maxSeq) };
    if (fresh.length === 0) return;
    const newToasts = fresh.slice(-3).map((e) => ({ id: e.seq * 1000 + state.gameId, text: e.text, tone: e.tone }));
    setToasts((t) => [...t, ...newToasts].slice(-3));
    for (const toast of newToasts) {
      window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== toast.id)), 4200);
    }
    const types = fresh.map((e) => e.type);
    if (types.includes("finish")) {
      playSound("finish", soundRef.current);
      vibrate([60, 40, 60, 40, 120]);
    } else if (types.includes("win")) {
      playSound("win", soundRef.current);
      vibrate(80);
    } else if (types.includes("stop")) {
      playSound("stop", soundRef.current);
      vibrate([90, 50, 90]);
    } else if (types.includes("lose")) {
      playSound("lose", soundRef.current);
      vibrate(70);
    } else if (types.includes("reject")) {
      playSound("reject", soundRef.current);
      vibrate(60);
    } else if (types.includes("fill") || types.includes("forced") || types.includes("settle")) {
      playSound("fill", soundRef.current);
      vibrate(40);
    }
  };

  const applyState = (state: GameState) => {
    queryClient.setQueryData(["game", state.gameId], state);
    pushToasts(state);
    setNotice("");
    if (state.finished) {
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
      void queryClient.invalidateQueries({ queryKey: ["kmoney"] });
    }
  };

  const start = useMutation({
    mutationFn: (args: { mode: Mode; settings: GameSettings; guidedRound?: number; packId?: string }) =>
      api.startGame({
        mode: args.mode,
        settings: args.settings,
        guidedRound: args.guidedRound,
        packId: args.packId,
      }),
    onSuccess: (state) => {
      try {
        localStorage.setItem(STORAGE_KEY, String(state.gameId));
      } catch {
        /* ignore */
      }
      lastSeqRef.current = null;
      settledRef.current = null;
      queryClient.setQueryData(["game", state.gameId], state);
      setGameId(state.gameId);
      setView({ visible: state.mode !== "intraday" ? 90 : state.revealed, end: state.revealed });
      setSelectedBar(null);
      setShowModeSelect(false);
      setToolReturnHome(false);
      setShowSwapConfirm(false);
      setPanel(null);
      setOrderKind(null);
      setNotice("");
      if (swapModeRef.current) {
        const swappedMode = swapModeRef.current;
        swapModeRef.current = null;
        const text =
          swappedMode === "real"
            ? "已換一檔：新的盲測股票，名稱與日期結束才公布"
            : swappedMode === "swing"
              ? "已換一檔：新的波段盤型，本金回到 100 萬"
              : "已換一檔：新的當沖盤型，本金回到 100 萬";
        const toastId = Date.now();
        setToasts((t) => [...t, { id: toastId, text, tone: "info" as const }].slice(-3));
        window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== toastId)), 4200);
      }
      playSound("order", soundRef.current);
    },
    onError: (e) => {
      swapModeRef.current = null;
      setNotice(e.message);
    },
  });

  const next = useMutation({
    mutationFn: (id: number) => api.nextCandle({ gameId: id }),
    onSuccess: (state) => {
      applyState(state);
      setView((v) => ({ ...v, end: state.revealed }));
      setSelectedBar(null);
      if (!state.events.some((e) => e.type === "fill" || e.type === "stop" || e.type === "win" || e.type === "lose")) {
        playSound("next", soundRef.current);
      }
    },
    onError: (e) => setNotice(e.message),
  });

  const place = useMutation({
    mutationFn: (args: {
      gameId: number;
      kind: OrderKind;
      lots: number;
      stopPrice: number | null;
      reason: Reason | null;
      emotion: Emotion | null;
      noStop?: boolean;
    }) => api.placeOrder(args),
    onSuccess: (state) => {
      applyState(state);
      setOrderKind(null);
      playSound("order", soundRef.current);
      vibrate(30);
    },
    onError: (e) => setNotice(e.message),
  });

  const cancel = useMutation({
    mutationFn: (id: number) => api.cancelOrder({ gameId: id }),
    onSuccess: applyState,
    onError: (e) => setNotice(e.message),
  });

  const saveGameSettings = useMutation({
    mutationFn: (args: { gameId: number; settings: GameSettings }) => api.updateSettings(args),
    onSuccess: (state) => {
      applyState(state);
      updateSettingsLocal(state.settings);
      setNotice("");
    },
    onError: (e) => setNotice(`設定儲存失敗：${e.message}。請檢查數字範圍後再試。`),
  });

  const initRef = useRef(false);
  useEffect(() => {
    if (initRef.current) return;
    initRef.current = true;
    let stored: number | null = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      stored = raw ? Number(raw) : null;
    } catch {
      stored = null;
    }
    if (stored && Number.isInteger(stored) && stored > 0) {
      setGameId(stored);
    } else {
      setShowModeSelect(true);
    }
  }, []);

  // Frame a resumed game once; auto-open settlement when a game finishes.
  const framedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!data) return;
    if (framedRef.current !== data.gameId) {
      framedRef.current = data.gameId;
      setView({ visible: data.mode !== "intraday" ? Math.min(90, data.revealed) : data.revealed, end: data.revealed });
      pushToasts(data);
    }
    if (data.finished && settledRef.current !== data.gameId) {
      settledRef.current = data.gameId;
      setPanel("settlement");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const revealed = data?.revealed ?? 0;
  const visibleEff = clamp(view.visible, MIN_VISIBLE, Math.max(MIN_VISIBLE, revealed));
  const endEff = clamp(view.end, visibleEff, Math.max(visibleEff, revealed));
  const startIdx = endEff - visibleEff;

  const zoom = (factor: number) => {
    if (!data) return;
    setView((v) => ({ visible: clamp(Math.round(v.visible * factor), MIN_VISIBLE, data.revealed), end: v.end }));
  };

  const latest = data?.candles[data.candles.length - 1];
  const prevCandle = data?.candles[data.candles.length - 2];
  const changePct = latest && prevCandle ? (latest.close / prevCandle.close - 1) * 100 : 0;
  const shownBar =
    data && selectedBar !== null ? (data.candles[selectedBar] ?? latest) : latest;
  const remaining = data ? data.playTotal - data.playRevealed : 0;
  const pos = data?.positionLots ?? 0;
  const totalPnl = data ? data.equity - CAPITAL : 0;
  const closedCount = data?.episodes.filter((e) => e.review).length ?? 0;

  const markers = useMemo(() => {
    if (!data) return [];
    const out: { barIndex: number; price: number; side: "buy" | "sell"; kind: string }[] = [];
    for (const ep of data.episodes) {
      for (const f of [...ep.entries, ...ep.exits]) {
        out.push({ barIndex: f.barIndex, price: f.price, side: f.side, kind: f.kind });
      }
    }
    return out;
  }, [data]);

  const indicatorSeries = useMemo(
    () => (data ? computeIndicators(data.candles, data.mode) : null),
    [data],
  );

  const openOrder = (kind: OrderKind) => {
    if (!data) return;
    if (data.finished) {
      setNotice("本局已結束，按「新局」再來一局");
      return;
    }
    if (data.pending) {
      setNotice("已有待成交委託，先按「下一根」成交或取消委託");
      return;
    }
    if (kind === "short" && data.mode !== "intraday" && !data.allowShort) {
      setNotice("日K模式（波段/真實歷史）只做多，不能放空");
      return;
    }
    if ((kind === "buy" || kind === "short") && pos !== 0) {
      setNotice("已有持倉，請用加碼、減碼或全部平倉");
      return;
    }
    if (kind !== "buy" && kind !== "short" && pos === 0) {
      setNotice("沒有持倉，先買進或放空進場");
      return;
    }
    setNotice("");
    setOrderKind(kind);
  };

  // 換下一檔：同模式重新抽一檔（真實歷史再隨機抽一段盲測，挑戰局改抽隨機真實歷史），
  // 沿用本局成本/風控設定，本金回到 100 萬。空手且沒交易過直接換；
  // 有持倉、待成交、已平倉紀錄或在挑戰局中，先確認（放棄這局不計入跨局累計）。
  const swapNeedsConfirm =
    !!data &&
    !data.finished &&
    (pos !== 0 || !!data.pending || closedCount > 0 || !!data.challengeTitle);
  const doSwapStock = () => {
    if (!data || start.isPending) return;
    swapModeRef.current = data.mode;
    setShowSwapConfirm(false);
    start.mutate({ mode: data.mode, settings: data.settings });
  };
  const requestSwapStock = () => {
    if (!data || start.isPending) return;
    if (swapNeedsConfirm) setShowSwapConfirm(true);
    else doSwapStock();
  };

  const toggleSound = () => {
    setSoundOn((on) => {
      const nextOn = !on;
      try {
        localStorage.setItem(SOUND_KEY, nextOn ? "on" : "off");
      } catch {
        /* ignore */
      }
      if (nextOn) playSound("order", true);
      return nextOn;
    });
  };

  const closeTool = () => {
    let closeHandled = false;
    const finishClose = () => {
      if (closeHandled) return;
      closeHandled = true;
      const returnHome = toolReturnHome;
      setTool(null);
      if (returnHome) setShowModeSelect(true);
    };
    // 編輯個人資料有未儲存變更時，先跳確認（儲存並離開／不儲存離開／繼續編輯）。
    if (tool === "profile" && profileLeaveGuardRef.current?.(finishClose)) return;
    finishClose();
  };

  return (
    <OneScreen maxWidth="1600px" className="bg-[var(--bg)] text-[var(--text)]">
      {/* toasts */}
      <div className="pointer-events-none fixed inset-x-0 top-safe z-[60] flex flex-col items-center gap-1.5 px-4 pt-2">
        {toasts.map((t) => (
          <p
            key={t.id}
            role="status"
            className="toast-in max-w-full rounded-full px-4 py-2 text-center text-[13px] font-semibold shadow-lg"
            style={{
              background: t.tone === "good" ? "#123524" : t.tone === "bad" ? "#3d1620" : "#1c2635",
              color: t.tone === "good" ? "#4ade80" : t.tone === "bad" ? "#f87171" : "#e8ecf1",
              border: `1px solid ${t.tone === "good" ? "#2fa36b" : t.tone === "bad" ? "#e5484d" : "#334155"}`,
            }}
          >
            {t.text}
          </p>
        ))}
      </div>


      <div
        className="flex h-full min-h-0 w-full lg:grid lg:grid-cols-[210px_minmax(0,1fr)_300px] lg:grid-rows-[minmax(0,1fr)]"
        style={{ zoom: ui.fontSize === "s" ? 0.92 : ui.fontSize === "l" ? 1.12 : 1 } as React.CSSProperties}
      >
        {/* 電腦左選單：常用 / 分析 / 設定三層 */}
        <aside className="hidden min-h-0 flex-col gap-1 overflow-y-auto border-r border-[var(--border)] px-3 py-4 lg:flex" aria-label="主選單">
          <p className="px-2 text-[11px] font-black text-[var(--dim)]">常用</p>
          <MenuButton label="行情" onClick={() => setPanel(null)} />
          <MenuButton label="新局 / 模式選擇" onClick={() => setShowModeSelect(true)} />
          <MenuButton label="持倉" onClick={() => setPanel("position")} />
          <MenuButton label="績效報告" onClick={() => setPanel("report")} />
          <MenuButton label="交易日誌" onClick={() => setPanel("log")} />
          <MenuButton label="個人資料" onClick={() => setTool("profile")} />
          <MenuButton label="K錢商店" onClick={() => setTool("shop")} />
          <MenuButton label="排行榜" onClick={() => setTool("leaderboard")} />
          <p className="mt-3 px-2 text-[11px] font-black text-[var(--dim)]">分析</p>
          <MenuButton label="訊號判斷" onClick={() => setPanel("signals")} />
          <MenuButton label="每筆檢討" onClick={() => setPanel("reviews")} />
          <MenuButton label="AI秘書" onClick={() => setPanel("secretary")} />
          {ui.proMode && <MenuButton label="策略回測室" onClick={() => setTool("backtest")} />}
          {ui.proMode && <MenuButton label="復盤統計" onClick={() => setTool("learning")} />}
          {ui.proMode && <MenuButton label="策略模板庫" onClick={() => setTool("templates")} />}
          <p className="mt-3 px-2 text-[11px] font-black text-[var(--dim)]">設定</p>
          <MenuButton label="成本與風控設定" onClick={() => setTool("settings")} />
          <MenuButton label={ui.proMode ? "切換簡易模式" : "切換專業模式"} onClick={() => updateUi({ ...ui, proMode: !ui.proMode })} />
          <MenuButton label="說明" onClick={() => setTool("help")} />
          <MenuButton label="新手教學" onClick={() => setShowTutorial(true)} />
          <MenuButton label="驗收清單" onClick={() => setTool("checklist")} />
          <p className="mt-auto px-2 text-[11px] leading-relaxed text-[var(--dim)]">
            {ui.proMode ? "專業模式：回測、復盤、模板全開。" : "簡易模式：先練看K線與停損，專業功能在設定開啟。"}
          </p>
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <header className="mx-auto w-full max-w-[1100px] px-3 pt-safe lg:px-4">
        {/* player HUD */}
        <div className="flex items-center gap-2 pt-1.5 lg:pt-2.5">
          <button
            type="button"
            onClick={() => setTool("profile")}
            aria-label={`個人資料：${profile.data?.nickname ?? "玩家"}，等級 ${profile.data?.level ?? 1}${profile.data?.rank ? `，排行榜第 ${profile.data.rank} 名` : ""}，點開看戰績與成就`}
            className="shrink-0 rounded-full"
          >
            <PlayerAvatar
              nickname={profile.data?.nickname ?? "玩家"}
              avatar={profile.data?.avatar ?? "amber"}
              avatarIcon={profile.data?.avatarIcon ?? "initial"}
              avatarFrame={profile.data?.avatarFrame ?? "none"}
              avatarImageUrl={profile.data?.avatarImageUrl ?? null}
              level={profile.data?.level ?? 1}
              size={36}
            />
          </button>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] font-bold leading-tight">
              <button type="button" onClick={() => setTool("profile")} className="min-h-0 font-bold" aria-label="打開個人資料">
                {profile.data?.nickname ?? "玩家"}
              </button>
              <PlayerBadges
                rank={profile.data?.rank}
                equippedTitle={profile.data?.equippedTitle}
                nameplateStyle={profile.data?.nameplateStyle}
                fallbackLabel={profile.data?.title}
              />
              <span className="whitespace-nowrap font-normal text-[var(--dim)]">
                {profile.data?.title ?? "新手操盤手"}
                {profile.data?.rank && profile.data.rank > 10 ? `・第${profile.data.rank}名` : ""}
                {"・"}
                {data?.practicePack ? `練習・${data.practicePack}` : data ? (data.mode === "intraday" ? "當沖 5分K" : data.mode === "real" ? "真實歷史 日K" : "波段 日K") : "裸K練習"}
              </span>
            </p>
            <div
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--surface-alt)]"
              role="progressbar"
              aria-label="經驗值進度"
              aria-valuenow={profile.data?.xpInLevel ?? 0}
              aria-valuemax={profile.data?.xpForNext ?? 150}
            >
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${profile.data ? clamp((profile.data.xpInLevel / Math.max(1, profile.data.xpForNext)) * 100, 0, 100) : 0}%`,
                  background: "linear-gradient(90deg,#f5b544,#e5484d)",
                }}
              />
            </div>
          </div>
          <KMoneyCapsule
            balance={kmoney.data?.balance}
            todayEarned={kmoney.data?.todayEarned}
            dailyCap={kmoney.data?.dailyCap}
            onClick={() => setTool("shop")}
          />
          <button
            type="button"
            onClick={toggleSound}
            aria-label={soundOn ? "關閉音效" : "開啟音效"}
            className="hidden shrink-0 rounded-lg bg-[var(--surface)] min-h-11 px-2.5 py-1.5 text-xs font-semibold text-[var(--dim)] sm:block lg:min-h-8"
          >
            音效{soundOn ? "開" : "關"}
          </button>
          <button
            type="button"
            onClick={() => setTool("leaderboard")}
            aria-label="打開排行榜"
            className="shrink-0 rounded-lg bg-[var(--surface)] min-h-11 px-3 py-1.5 text-xs font-bold text-[var(--accent)] lg:min-h-8"
          >
            排行
          </button>
          <button
            type="button"
            onClick={() => setTool("settings")}
            aria-label="開啟成本、風控與顯示設定"
            className="shrink-0 rounded-lg bg-[var(--surface)] min-h-11 px-3 py-1.5 text-xs font-bold text-[var(--dim)] lg:min-h-8"
          >
            設定
          </button>
          <button
            type="button"
            onClick={() => setShowModeSelect(true)}
            className="shrink-0 rounded-lg bg-[var(--surface)] min-h-11 px-3 py-1.5 text-xs font-bold text-[var(--accent)] lg:min-h-8"
          >
            新局
          </button>
        </div>

        {/* 風險狀態列：頂部常駐 */}
        {data && latest && (
          <div
            className="num mt-1.5 flex flex-nowrap items-center gap-x-2.5 overflow-x-auto whitespace-nowrap rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-0.5 text-[11px] font-bold lg:mt-2 lg:flex-wrap lg:py-1 lg:text-[12px]"
            aria-label="風險狀態：持倉占資金比例、今日損益、距離單日熔斷"
          >
            <span>
              持倉占資金 {data.equity > 0 ? ((Math.abs(pos) * latest.close * 1000) / data.equity * 100).toFixed(0) : 0}%
              <span className="hidden font-normal text-[var(--dim)] sm:inline">{data.mode !== "intraday" ? "（波段可全倉 All in）" : `（上限 ${data.settings.risk.maxPositionPct}%）`}</span>
            </span>
            <span style={{ color: data.dayPnl >= 0 ? UP : DOWN }}>
              今日損益 {data.dayPnl >= 0 ? "▲" : "▼"} {fmtSigned(data.dayPnl)}
            </span>
            <span style={{ color: data.circuitBroken && data.mode === "intraday" ? UP : undefined }}>
              {data.mode !== "intraday"
                ? "波段不熔斷、不限倉"
                : data.settings.risk.dailyLossLimitPct > 0
                ? data.circuitBroken
                  ? "熔斷中：禁止新進場"
                  : `距熔斷還剩 ${Math.max(0, data.settings.risk.dailyLossLimitPct + Math.min(0, data.dayStartEquity > 0 ? (data.dayPnl / data.dayStartEquity) * 100 : 0)).toFixed(2)}%`
                : "熔斷未開啟"}
            </span>
            <Term label="熔斷" explain="當天虧到上限就禁止新進場，避免情緒上頭越虧越多；出場不受限。" />
          </div>
        )}

        {/* equity + progress */}
        <div className="mt-1.5 flex items-end justify-between gap-3">
          <div>
            <p className="hidden text-[11px] text-[var(--dim)] lg:block">總資金（NT$）</p>
            <p className="num text-[21px] font-black leading-none lg:text-[22px]">
              {data ? fmtInt(data.equity) : "—"}
              {data && (
                <span
                  className="ml-2 align-middle text-sm font-bold"
                  style={{ color: totalPnl >= 0 ? UP : DOWN }}
                >
                  {totalPnl >= 0 ? "▲" : "▼"} {fmtSigned(totalPnl)}（{totalPnl >= 0 ? "+" : "−"}{Math.abs((totalPnl / CAPITAL) * 100).toFixed(2)}%）
                </span>
              )}
            </p>
            <p className="num mt-1 text-[11px] text-[var(--dim)]">
              現金 {data ? fmtInt(data.cash) : "—"}・已實現 {data ? fmtSigned(data.realizedPnl) : "—"}
            </p>
          </div>
          <div className="w-[38%] shrink-0 pb-0.5">
            <p className="num text-right text-xs font-semibold" aria-live="polite">
              {data && latest
                ? data.mode === "intraday"
                  ? `今日第 ${data.todayRevealed}/${data.barsPerDay} 根・${latest.time}`
                  : `可玩第 ${data.playRevealed}/${data.playTotal} 根`
                : "開局中…"}
            </p>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--surface-alt)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                style={{ width: `${data ? (data.playRevealed / Math.max(1, data.playTotal)) * 100 : 0}%` }}
              />
            </div>
            <p className="mt-1 text-right text-[11px] text-[var(--dim)]">
              {data?.finished
                ? data.mode === "real"
                  ? `已結束・${data.patternLabel ?? ""}`
                  : `已結束・盤型：${data.patternLabel ?? ""}`
                : data?.mode === "intraday"
                  ? "13:25 強制平倉"
                  : "只做多"}
            </p>
          </div>
        </div>

        {/* 未實現損益常駐條：交易中隨時看得到賺賠，旁邊一鍵換下一檔 */}
        {data && latest && (
          <div
            className="num mt-1.5 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5"
            aria-label={
              pos !== 0
                ? `未實現損益 ${fmtUnrealized(data.avgPrice, pos, data.unrealizedPnl)}，${pos > 0 ? "多單" : "空單"} ${Math.abs(pos)} 張，均價 ${fmtPrice(data.avgPrice)}，現價 ${fmtPrice(latest.close)}`
                : "未實現損益 NT$0，目前空手"
            }
          >
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold leading-tight text-[var(--dim)]">
                未實現損益
                <span className="ml-1 font-normal">未扣賣出費稅</span>
              </p>
              <p
                className="truncate text-[17px] font-black leading-tight"
                style={{ color: data.unrealizedPnl > 0 ? UP : data.unrealizedPnl < 0 ? DOWN : undefined }}
                aria-live="polite"
              >
                {fmtUnrealized(data.avgPrice, pos, data.unrealizedPnl)}
              </p>
              <p className="truncate text-[11px] leading-tight text-[var(--dim)]">
                {pos !== 0
                  ? `${pos > 0 ? "▲ 多" : "▼ 空"} ${Math.abs(pos)} 張 @均價 ${fmtPrice(data.avgPrice)} → 現價 ${fmtPrice(latest.close)}${data.stopPrice ? `・停損 ${fmtPrice(data.stopPrice)}` : "・不設停損"}`
                  : "目前空手，買進後這裡即時顯示賺賠"}
              </p>
            </div>
            <button
              type="button"
              onClick={requestSwapStock}
              disabled={start.isPending}
              aria-label={
                data.finished
                  ? "再來一檔：同模式重新抽一檔股票"
                  : "換下一檔股票：K線不好看就換，同模式重新抽一檔"
              }
              className="min-h-11 shrink-0 rounded-xl bg-[var(--surface-alt)] px-3 text-[13px] font-black text-[var(--accent)] disabled:opacity-50"
            >
              {start.isPending ? "換股中…" : data.finished ? "再來一檔 ↻" : "換一檔 ↻"}
            </button>
          </div>
        )}

        {data?.mode === "real" && !data.finished && (
          <p
            className="mt-2 rounded-lg px-3 py-1.5 text-center text-[13px] font-black"
            style={{ background: "#3d2b10", color: AMBER, border: `1px solid ${AMBER}` }}
            aria-label="盲測模式：哪檔股票、哪段時間，結束結算才公布"
          >
            {data.challengeTitle ?? "盲測模式"}：？？？
            <span className="ml-1.5 hidden text-[11px] font-semibold text-[var(--dim)] sm:inline">
              隱藏名稱與日期，結束才公布・先看120根，再玩60根
            </span>
          </p>
        )}
        {data?.dataWarning && (
          <p className="mt-1 truncate rounded-lg bg-[var(--surface)] px-2 py-0.5 text-center text-[10px] font-semibold text-[var(--dim)] lg:mt-1.5 lg:px-3 lg:py-1 lg:text-[11px]" role="note">
            {data.dataWarning}
          </p>
        )}
        {data?.guidedRound != null && !data.finished && (
          <p
            className="mt-1.5 rounded-lg px-3 py-1.5 text-center text-[12px] font-black"
            style={{ background: "#0f241a", color: "#4ade80", border: `1px solid ${DOWN}` }}
            role="note"
          >
            引導第 {data.guidedRound} 局
            {data.guidedRound === 1
              ? "：固定波段行情，只能做多，停損預設 -8%"
              : data.guidedRound === 2
                ? "：隨機波段行情，可自訂停損，結算會說明停損分數"
                : "：波段功能全開並開放放空，結算會指出最常犯的錯誤"}
            ・完成領基本獎勵 K錢
          </p>
        )}
        {data?.sourceLabel && (
          <p
            className="mt-2 rounded-lg px-3 py-1.5 text-center text-[13px] font-black"
            style={{ background: "#3d2b10", color: AMBER, border: `1px solid ${AMBER}` }}
            aria-label={`真實歷史公布：${data.sourceLabel}`}
          >
            公布答案：{data.sourceLabel}
          </p>
        )}

        {/* signal chips */}
        {data && (
          <button
            type="button"
            onClick={() => setPanel("signals")}
            aria-label="查看支撐壓力與爆量判斷"
            className="mt-1.5 hidden w-full flex-wrap items-center gap-1.5 text-left lg:flex lg:min-h-0"
          >
            {data.signals.alerts.length > 0 ? (
              data.signals.alerts.map((a) => (
                <span
                  key={a}
                  className="rounded-full px-2.5 py-1 text-[11px] font-bold"
                  style={{ background: "#3d2b10", color: AMBER, border: `1px solid ${AMBER}` }}
                >
                  {a}
                </span>
              ))
            ) : (
              <span className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] text-[var(--dim)]">
                目前無明確訊號
              </span>
            )}
            <span className="num rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] text-[var(--dim)]">
              量 {data.signals.volumeRatio !== null ? `${data.signals.volumeRatio.toFixed(1)}倍均量` : "—"}
              {data.signals.isBurst ? "・爆量" : ""}
            </span>
            <span className="num rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] text-[var(--dim)]">
              區間位置 {Math.round(data.signals.rangePos * 100)}%{data.signals.rangePos >= 0.8 ? "・高檔" : ""}
              {data.signals.longUpper ? "・長上影" : ""}
            </span>
            {data.signals.support && (
              <span className="num rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: "#123524", color: "#4ade80" }}>
                支撐 {fmtPrice(data.signals.support.price)}
              </span>
            )}
            {data.signals.resistance && (
              <span className="num rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: "#3d1620", color: "#f87171" }}>
                壓力 {fmtPrice(data.signals.resistance.price)}
              </span>
            )}
          </button>
        )}

        <p className="num mt-1 truncate text-[11px] leading-snug text-[var(--dim)] lg:mt-1.5" aria-live="polite">
          {data && shownBar ? (
            <>
              {selectedBar !== null ? "查看 " : ""}
              {barLabel(data, shownBar)}　開 {fmtPrice(shownBar.open)}　高{" "}
              {fmtPrice(shownBar.high)}　低 {fmtPrice(shownBar.low)}　收{" "}
              <span style={{ color: shownBar.close >= shownBar.open ? UP : DOWN }}>
                {fmtPrice(shownBar.close)}
                {selectedBar === null && `（${changePct >= 0 ? "▲ +" : "▼ −"}${Math.abs(changePct).toFixed(2)}%）`}
              </span>
              <span className="hidden min-[480px]:inline">　量 {fmtInt(shownBar.volume)} 張</span>
              {selectedBar !== null && (
                <button type="button" className="ml-2 font-semibold text-[var(--accent)]" onClick={() => setSelectedBar(null)}>
                  回最新
                </button>
              )}
            </>
          ) : (
            "載入行情中…"
          )}
        </p>

        {data && (
          <button
            type="button"
            onClick={() => setPanel("secretary")}
            aria-label={`AI秘書西瓜分析師建議：${data.secretary.headline}，點開看完整建議`}
            className="mt-1 flex w-full items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-left lg:mt-1.5 lg:py-1"
          >
            <WatermelonAvatar mood={data.secretary.mood} className="h-8 w-8 shrink-0 lg:h-9 lg:w-9" />
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] font-black" style={{ color: AMBER }}>
                西瓜分析師・AI秘書
                <span className="ml-1.5 hidden font-semibold text-[var(--dim)] sm:inline">只看已出現K線・僅供參考</span>
              </span>
              <span className="block truncate text-[13px] font-semibold leading-snug">
                {data.secretary.headline}
              </span>
            </span>
            <span className="shrink-0 text-lg text-[var(--dim)]" aria-hidden="true">›</span>
          </button>
        )}

        {data && (
          <div
            className="mt-1.5 flex flex-nowrap items-center gap-1.5 overflow-x-auto lg:flex-wrap"
            role="group"
            aria-label="圖表指標：預設K線、成交量與MA5、MA20兩條均線，其他指標點加入指標展開"
          >
            <span className="hidden text-[11px] font-bold text-[var(--dim)] lg:inline">區間</span>
            {[30, 60, 90].map((n) => (
              <IndicatorChip
                key={n}
                label={`${n}根`}
                pressed={visibleEff === Math.min(n, revealed)}
                ariaLabel={`顯示最近${n}根K線`}
                onClick={() => setView({ visible: Math.min(n, revealed), end: revealed })}
              />
            ))}
            <IndicatorChip
              label="全部"
              pressed={visibleEff >= revealed}
              ariaLabel="顯示全部已出現K線"
              onClick={() => setView({ visible: revealed, end: revealed })}
            />
            <IndicatorChip
              label="MA5/20"
              pressed={indicators.ma}
              ariaLabel="開關價格均線 MA5、MA20（預設開啟）"
              onClick={() => updateIndicators({ ...indicators, ma: !indicators.ma })}
            />
            <button
              type="button"
              aria-expanded={showIndicators}
              onClick={() => setShowIndicators((v) => !v)}
              className="min-h-11 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 text-[11px] font-bold text-[var(--dim)] lg:min-h-8"
            >
              加入指標 {showIndicators ? "▴" : "▾"}
            </button>
            {showIndicators && (
              <>
            <IndicatorChip
              label="量均線"
              pressed={indicators.volMa}
              ariaLabel="開關成交量均線 量MA5、量MA20"
              onClick={() => updateIndicators({ ...indicators, volMa: !indicators.volMa })}
            />
            <IndicatorChip
              label="VWAP"
              pressed={indicators.vwap}
              ariaLabel={
                data.mode === "intraday"
                  ? "開關今日VWAP，當天成交量加權平均價"
                  : "開關近20日VWAP，近20日成交量加權平均價，不是當日VWAP"
              }
              onClick={() => updateIndicators({ ...indicators, vwap: !indicators.vwap })}
            />
            <IndicatorChip
              label="RSI14"
              pressed={indicators.sub === "rsi"}
              ariaLabel="顯示或關閉 RSI14 副圖"
              onClick={() =>
                updateIndicators({ ...indicators, sub: indicators.sub === "rsi" ? "none" : "rsi" })
              }
            />
            <IndicatorChip
              label="MACD"
              pressed={indicators.sub === "macd"}
              ariaLabel="顯示或關閉 MACD 12/26/9 副圖"
              onClick={() =>
                updateIndicators({ ...indicators, sub: indicators.sub === "macd" ? "none" : "macd" })
              }
            />
            <IndicatorChip
              label="KD"
              pressed={indicators.sub === "kd"}
              ariaLabel="顯示或關閉 KD 9/3/3 副圖"
              onClick={() =>
                updateIndicators({ ...indicators, sub: indicators.sub === "kd" ? "none" : "kd" })
              }
            />
            <span className="text-[11px] text-[var(--dim)]">
              {data.mode !== "intraday" && indicators.vwap
                ? "日K的VWAP＝近20日量加權均價"
                : "副圖一次一個，再按一次關閉"}
            </span>
              </>
            )}
          </div>
        )}
      </header>

      {/* 圖表區：手機與桌面都保證最小高度，矮視窗改捲動中欄，K線不會被資訊列擠消失 */}
      <div className="min-h-[240px] flex-1 lg:min-h-[300px]">
        <div className="relative mx-auto h-full w-full max-w-[1100px] px-1 py-1 lg:px-4">
          {data ? (
            <Chart
              candles={data.candles}
              startIdx={startIdx}
              visible={visibleEff}
              revealed={revealed}
              mode={data.mode}
              supports={data.signals.supports}
              resistances={data.signals.resistances}
              burstIndices={data.signals.burstIndices}
              markers={markers}
              stopPrice={data.stopPrice}
              dark={isDark}
              indicators={indicators}
              series={indicatorSeries}
              selectedIdx={selectedBar}
              onSelect={setSelectedBar}
              onPan={(end) => setView((v) => ({ ...v, end }))}
              onZoomTo={(visible) => setView((v) => ({ ...v, visible }))}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              {game.isError ? (
                <>
                  <p className="text-sm text-[var(--dim)]">這一局讀不到，開新局吧。</p>
                  <button
                    type="button"
                    onClick={() => setShowModeSelect(true)}
                    className="rounded-xl bg-[var(--accent)] px-6 py-3 font-bold text-[var(--on-accent)]"
                  >
                    開新局
                  </button>
                </>
              ) : (
                <p className="text-sm text-[var(--dim)]">開局中…</p>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="mx-auto w-full max-w-[1100px] px-3 lg:px-6">
        {data?.pending && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--accent)] bg-[var(--surface)] px-3 py-2">
            <p className="num text-[13px] font-semibold">
              待成交：{KIND_LABEL[data.pending.kind as OrderKind]} {data.pending.lots} 張
              {data.pending.reason ? `・${data.pending.reason}` : ""}
              {data.pending.stopPrice ? `・停損 ${fmtPrice(data.pending.stopPrice)}` : data.pending.reason ? "・不設停損" : ""}
              <span className="block text-[11px] font-normal text-[var(--dim)]">按「下一根」以開盤價＋滑價成交（次根開盤）</span>
            </p>
            <button
              type="button"
              onClick={() => data && cancel.mutate(data.gameId)}
              disabled={cancel.isPending}
              className="shrink-0 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-xs font-bold disabled:opacity-50"
            >
              取消委託
            </button>
          </div>
        )}
        {notice && (
          <p className="mb-2 rounded-lg bg-[#3d1620] px-3 py-2 text-center text-[13px] font-semibold text-[#f87171]" role="alert">
            {notice}
          </p>
        )}

        {/* trade buttons：買賣位置、顏色、文字都不同（左紅買、右綠空） */}
        <div className="grid grid-cols-5 gap-1.5">
          <TradeButton label="▲買進" color={UP} active={pos === 0 && !data?.finished} onClick={() => openOrder("buy")} />
          <TradeButton label="加碼" color={AMBER} dark active={pos !== 0} onClick={() => openOrder("add")} />
          <TradeButton label="減碼" color="#3b82f6" active={pos !== 0} onClick={() => openOrder("reduce")} />
          <TradeButton label="平倉" color="#e8ecf1" dark active={pos !== 0} onClick={() => openOrder("closeAll")} />
          <TradeButton
            label={data && data.mode !== "intraday" && !data.allowShort ? "▼放空✕" : "▼放空"}
            color={DOWN}
            active={pos === 0 && (data?.mode === "intraday" || !!data?.allowShort) && !data?.finished}
            onClick={() => openOrder("short")}
          />
        </div>

        {/* utility + next */}
        <div className="mt-1.5 flex items-stretch gap-1.5">
          <button type="button" onClick={() => setPanel("signals")} className="min-h-12 rounded-xl bg-[var(--surface)] px-2.5 text-xs font-bold">
            訊號
          </button>
          <button type="button" onClick={() => setPanel("reviews")} className="relative min-h-12 rounded-xl bg-[var(--surface)] px-2.5 text-xs font-bold">
            檢討
            {closedCount > 0 && (
              <span className="absolute right-0 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[11px] font-black text-[var(--on-accent)]">
                {closedCount}
              </span>
            )}
          </button>
          <button type="button" aria-label="縮小K線圖" onClick={() => zoom(1.45)} className="min-h-12 w-11 rounded-xl bg-[var(--surface)] text-lg font-bold">
            −
          </button>
          <button type="button" aria-label="放大K線圖" onClick={() => zoom(0.7)} className="min-h-12 w-11 rounded-xl bg-[var(--surface)] text-lg font-bold">
            ＋
          </button>
          {data?.finished ? (
            <button
              type="button"
              onClick={() => setPanel("settlement")}
              className="min-h-12 flex-1 rounded-xl bg-[var(--accent)] text-lg font-black text-[var(--on-accent)]"
            >
              看結算
            </button>
          ) : (
            <button
              type="button"
              aria-label="下一根"
              onClick={() => data && next.mutate(data.gameId)}
              disabled={!data || next.isPending}
              className={`num min-h-12 flex-1 rounded-xl bg-[var(--accent)] text-lg font-black text-[var(--on-accent)] disabled:opacity-40 ${data?.pending ? "next-glow" : ""}`}
            >
              {next.isPending ? "推進中…" : `下一根 ▶ 剩${remaining}`}
            </button>
          )}
        </div>

        {/* 手機底部分頁列：行情 / 下單 / 持倉 / 報告 / 排行 / 我的（日誌在「我的」快速入口） */}
        <nav className="mt-1.5 grid grid-cols-6 gap-1 pb-safe lg:hidden" aria-label="底部分頁">
          {(
            [
              { label: "行情", action: () => setPanel(null) },
              { label: "下單", action: () => openOrder(pos === 0 ? "buy" : "add") },
              { label: "持倉", action: () => setPanel("position") },
              { label: "報告", action: () => setPanel("report") },
              { label: "排行", action: () => setTool("leaderboard") },
              { label: "我的", action: () => setTool("profile") },
            ] as const
          ).map((tab) => (
            <button
              key={tab.label}
              type="button"
              onClick={tab.action}
              aria-label={tab.label === "排行" ? "排行榜" : tab.label === "我的" ? "我的個人資料" : tab.label}
              className="min-h-12 rounded-xl bg-[var(--surface)] text-[13px] font-black"
              style={{ color: tab.label === "下單" || tab.label === "排行" ? "var(--accent)" : undefined }}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {showModeSelect && (
        <ModeSelect
          profile={profile.data}
          kmoney={kmoney.data}
          currentUnfinished={!!data && !data.finished}
          pending={start.isPending}
          settings={settings}
          ui={ui}
          onStart={(mode) => start.mutate({ mode, settings })}
          onStartGuided={(round) => start.mutate({ mode: "swing", settings, guidedRound: round })}
          onOpenTutorial={() => { setShowModeSelect(false); setShowTutorial(true); }}
          onOpenTool={(t) => { setShowModeSelect(false); setToolReturnHome(true); setTool(t); }}
          onClose={data ? () => setShowModeSelect(false) : undefined}
        />
      )}

      {showSwapConfirm && data && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4" role="dialog" aria-label="確認換下一檔股票">
          <div className="sheet-in w-full max-w-sm rounded-3xl bg-[var(--surface)] px-5 py-5">
            <h2 className="text-lg font-black">換下一檔？</h2>
            <div className="num mt-2 space-y-1.5 text-sm leading-relaxed text-[var(--dim)]">
              <p>
                K線不好看可以換：同模式重新抽一檔，本金回到 NT$1,000,000，成本與風控設定沿用。
              </p>
              {pos !== 0 && (
                <p>
                  你還持有{pos > 0 ? "多單" : "空單"} {Math.abs(pos)} 張，未實現損益{" "}
                  <strong style={{ color: data.unrealizedPnl >= 0 ? UP : DOWN }}>
                    {fmtUnrealized(data.avgPrice, pos, data.unrealizedPnl)}
                  </strong>
                  。換掉等於放棄這局，這筆不會平倉結算；想先了結就取消、回去平倉。
                </p>
              )}
              {data.pending && (
                <p>你還有待成交委託（{KIND_LABEL[data.pending.kind as OrderKind]} {data.pending.lots} 張），換掉會一併取消。</p>
              )}
              {closedCount > 0 && (
                <p>
                  這局已平倉 {closedCount} 筆、已實現損益 {fmtSigned(data.realizedPnl)}；沒打完就換，
                  不會計入跨局累計損益與經驗值。
                </p>
              )}
              {data.challengeTitle && (
                <p>換掉會離開「{data.challengeTitle}」，改隨機抽一段真實歷史盲測。</p>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowSwapConfirm(false)}
                className="min-h-12 rounded-xl bg-[var(--surface-alt)] font-black"
              >
                取消，繼續這檔
              </button>
              <button
                type="button"
                onClick={doSwapStock}
                disabled={start.isPending}
                className="min-h-12 rounded-xl bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-50"
              >
                {start.isPending ? "換股中…" : "確定換一檔"}
              </button>
            </div>
          </div>
        </div>
      )}

      {orderKind && data && latest && (
        <OrderSheet
          key={`${data.gameId}-${orderKind}-${data.revealed}`}
          data={data}
          kind={orderKind}
          notice={notice}
          pending={place.isPending}
          onClose={() => setOrderKind(null)}
          confirmSmallOrders={ui.confirmSmallOrders}
          onSubmit={(lots, stopPrice, reason, emotion, noStop) =>
            place.mutate({ gameId: data.gameId, kind: orderKind, lots, stopPrice, reason, emotion, noStop })
          }
        />
      )}

      {panel && data && (
        <PanelShell
          title={
            panel === "signals"
              ? "支撐・壓力・爆量判斷"
              : panel === "log"
                ? "交易日誌"
                : panel === "reviews"
                  ? "每筆檢討"
                  : panel === "secretary"
                    ? "西瓜分析師・AI秘書"
                    : panel === "report"
                      ? "績效報告"
                      : panel === "position"
                        ? "持倉"
                        : "本局結算"
          }
          onClose={() => setPanel(null)}
        >
          {panel === "secretary" && <SecretaryPanel data={data} />}
          {panel === "signals" && <SignalsPanel data={data} indicators={indicators} series={indicatorSeries} />}
          {panel === "log" && <LogPanel data={data} />}
          {panel === "reviews" && <ReviewsPanel data={data} indicators={indicators} series={indicatorSeries} />}
          {panel === "report" && <ReportPanel data={data} />}
          {panel === "position" && (
            <PositionPanel
              data={data}
              onOrder={(kind) => { setPanel(null); openOrder(kind); }}
            />
          )}
          {panel === "settlement" && (
            <SettlementPanel
              data={data}
              profile={profile.data}
              indicators={indicators}
              series={indicatorSeries}
              onNewGame={() => {
                setPanel(null);
                setShowModeSelect(true);
              }}
              onOpenLeaderboard={() => {
                setPanel(null);
                setTool("leaderboard");
              }}
            />
          )}
        </PanelShell>
      )}

      {tool && (
        <PanelShell
          title={
            tool === "profile" ? "個人資料"
            : tool === "shop" ? "K錢商店"
            : tool === "leaderboard" ? "排行榜"
            : tool === "backtest" ? "策略回測室（防自欺）"
            : tool === "learning" ? "復盤統計"
            : tool === "templates" ? "策略模板庫"
            : tool === "checklist" ? "驗收清單"
            : tool === "help" ? "說明"
            : "成本、風控與顯示設定"
          }
          wide={tool === "leaderboard" || tool === "shop"}
          closeLabel={toolReturnHome ? "← 回主頁" : "✕ 關閉"}
          closeAriaLabel={toolReturnHome ? "關閉並回主頁" : "關閉面板"}
          onClose={closeTool}
        >
          {tool === "profile" && (
            <ProfilePanel
              registerLeaveGuard={(guard) => {
                profileLeaveGuardRef.current = guard;
              }}
              onOpenLeaderboard={() => setTool("leaderboard")}
              onOpenShop={() => setTool("shop")}
              onOpenLearning={() => setTool("learning")}
              onOpenGamePanel={
                data
                  ? (p) => {
                      setTool(null);
                      setPanel(p);
                    }
                  : undefined
              }
            />
          )}
          {tool === "shop" && (
            <ShopPanel
              currentUnfinished={!!data && !data.finished}
              startPending={start.isPending}
              onStartPack={(packId) => {
                setTool(null);
                start.mutate({ mode: "swing", settings, packId });
              }}
              onOpenProfile={() => setTool("profile")}
            />
          )}
          {tool === "leaderboard" && (
            <LeaderboardPanel onOpenProfile={() => setTool("profile")} />
          )}
          {tool === "backtest" && <BacktestPanel settings={settings} preset={backtestPreset} />}
          {tool === "learning" && <LearningPanel />}
          {tool === "templates" && (
            <TemplatesPanel
              onUse={(t) => { setBacktestPreset(t); setTool("backtest"); }}
            />
          )}
          {tool === "checklist" && <ChecklistPanel />}
          {tool === "help" && (
            <HelpPanel
              onOpenShop={() => setTool("shop")}
              kmoney={kmoney.data}
              reduceMotion={ui.reduceMotion}
              onOpenTutorial={() => { setTool(null); setShowTutorial(true); }}
              onStartGuided={(round) => {
                setTool(null);
                start.mutate({ mode: "swing", settings, guidedRound: round });
              }}
              guidedPending={start.isPending}
            />
          )}
          {tool === "settings" && (
            <SettingsPanel
              settings={data && !data.finished ? data.settings : settings}
              ui={ui}
              soundOn={soundOn}
              onToggleSound={toggleSound}
              onUiChange={updateUi}
              onSave={(next) => {
                updateSettingsLocal(next);
                if (data && !data.finished) saveGameSettings.mutate({ gameId: data.gameId, settings: next });
                else setNotice("");
              }}
              saving={saveGameSettings.isPending}
              inGame={!!data && !data.finished}
              onReplayTour={() => { setTool(null); setShowTutorial(true); }}
            />
          )}
        </PanelShell>
      )}

      {showTutorial && (
        <TutorialOverlay
          reduceMotion={ui.reduceMotion}
          giftClaimed={!!kmoney.data?.tutorialGiftClaimed}
          guidedRoundsDone={kmoney.data?.guidedRoundsDone ?? 0}
          onClose={() => setShowTutorial(false)}
          onStartGuided={(round) => {
            setShowTutorial(false);
            start.mutate({ mode: "swing", settings, guidedRound: round });
          }}
        />
      )}

        </div>
        {/* 電腦右欄：下單與持倉 */}
        <aside className="hidden min-h-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border)] px-4 py-4 lg:flex" aria-label="下單與持倉">
          <h2 className="text-sm font-black">持倉與下單</h2>
          {data ? (
            <>
              <dl className="grid grid-cols-2 gap-2">
                <Stat label="持倉" value={pos === 0 ? "0 張" : `${pos > 0 ? "▲ 多" : "▼ 空"} ${Math.abs(pos)} 張`} color={pos > 0 ? UP : pos < 0 ? DOWN : undefined} />
                <Stat label="均價" value={pos !== 0 ? fmtPrice(data.avgPrice) : "—"} />
                <Stat label="未實現損益" value={fmtUnrealized(data.avgPrice, pos, data.unrealizedPnl)} color={data.unrealizedPnl !== 0 ? (data.unrealizedPnl > 0 ? UP : DOWN) : undefined} />
                <Stat label="停損 / 停利" value={`${data.stopPrice ? fmtPrice(data.stopPrice) : pos !== 0 ? "不設停損" : "—"} / ${data.takeProfitPrice ? fmtPrice(data.takeProfitPrice) : "—"}`} color={AMBER} />
              </dl>
              <p className="num text-[12px] leading-relaxed text-[var(--dim)]">
                現金 NT${fmtInt(data.cash)}・總資金 NT${fmtInt(data.equity)}
                <br />今日損益 {data.dayPnl >= 0 ? "▲" : "▼"} {fmtSigned(data.dayPnl)}
                {data.circuitBroken && data.mode === "intraday" ? "・熔斷中，禁止新進場" : data.mode !== "intraday" ? "・波段可全倉 All in" : ""}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <TradeButton label="▲ 買進做多" color={UP} active={pos === 0 && !data.finished} onClick={() => openOrder("buy")} />
                <TradeButton label="▼ 放空做空" color={DOWN} active={pos === 0 && (data.mode === "intraday" || data.allowShort) && !data.finished} onClick={() => openOrder("short")} />
                <TradeButton label="加碼" color={AMBER} dark active={pos !== 0} onClick={() => openOrder("add")} />
                <TradeButton label="減碼" color="#3b82f6" active={pos !== 0} onClick={() => openOrder("reduce")} />
              </div>
              <TradeButton label="全部平倉出場" color="#e8ecf1" dark active={pos !== 0} onClick={() => openOrder("closeAll")} />
              {data.finished ? (
                <button type="button" onClick={() => setPanel("settlement")} className="min-h-14 rounded-xl bg-[var(--accent)] text-lg font-black text-[var(--on-accent)]">看結算</button>
              ) : (
                <button type="button" aria-label="下一根（右欄）" onClick={() => next.mutate(data.gameId)} disabled={next.isPending} className="num min-h-14 rounded-xl bg-[var(--accent)] text-lg font-black text-[var(--on-accent)] disabled:opacity-40">
                  {next.isPending ? "推進中…" : `下一根 ▶ 剩${remaining}`}
                </button>
              )}
              <p className="text-[11px] leading-relaxed text-[var(--dim)]">
                下單前會跳確認摘要；大部位（超過資金 50%）要二次確認。訊號以當根收盤產生、次根開盤加滑價成交。
              </p>
            </>
          ) : (
            <p className="text-sm leading-relaxed text-[var(--dim)]">還沒開局。按左邊「新局 / 模式選擇」，選當沖、波段或真實歷史盲測開始練習。</p>
          )}
        </aside>
      </div>
    </OneScreen>
  );
}

function MenuButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="min-h-11 rounded-lg px-3 text-left text-sm font-bold hover:bg-[var(--surface)]">
      {label}
    </button>
  );
}

// 專有名詞白話提示：點「？」展開說明
function Term({ label, explain }: { label: string; explain: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-flex items-center gap-1">
      <span>{label}</span>
      <button
        type="button"
        aria-label={`${label}是什麼？${explain}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[11px] font-black text-[var(--dim)] lg:h-6 lg:w-6 lg:min-h-6 lg:min-w-6"
      >
        ？
      </button>
      {open && <span className="text-[12px] font-normal leading-snug text-[var(--dim)]">{explain}</span>}
    </span>
  );
}

function IndicatorChip({
  label,
  pressed,
  ariaLabel,
  onClick,
}: {
  label: string;
  pressed: boolean;
  ariaLabel: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      aria-label={ariaLabel}
      className="min-h-11 rounded-full px-2.5 py-1 text-[11px] font-bold lg:min-h-8"
      style={{
        background: pressed ? "var(--accent)" : "var(--surface)",
        color: pressed ? "var(--on-accent)" : "var(--dim)",
        border: `1px solid ${pressed ? "var(--accent)" : "var(--border)"}`,
      }}
    >
      {label}
    </button>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="rounded-lg bg-[var(--surface)] px-2 py-1.5">
      <dt className="text-[11px] text-[var(--dim)]">{label}</dt>
      <dd className="num whitespace-nowrap text-sm font-bold" style={color ? { color } : undefined}>
        {value}
      </dd>
    </div>
  );
}

function TradeButton({
  label,
  color,
  dark,
  active,
  onClick,
}: {
  label: string;
  color: string;
  dark?: boolean;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="min-h-12 rounded-xl text-[15px] font-black transition-opacity"
      style={{
        background: color,
        color: dark ? "#141922" : "#ffffff",
        opacity: active ? 1 : 0.35,
      }}
    >
      {label}
    </button>
  );
}

// ---------- AI秘書（西瓜分析師） ----------
// 金髮雙馬尾、粉灰交叉髮夾、紅潤臉頰，頭上別一片小西瓜。
function WatermelonAvatar({
  mood,
  className,
}: {
  mood: "calm" | "warn" | "happy" | "serious";
  className?: string;
}) {
  return (
    <svg viewBox="0 0 100 100" className={className} role="img" aria-label="西瓜分析師">
      {/* twin tails */}
      <ellipse cx="14" cy="58" rx="11" ry="26" fill="#f6c453" transform="rotate(10 14 58)" />
      <ellipse cx="86" cy="58" rx="11" ry="26" fill="#f6c453" transform="rotate(-10 86 58)" />
      <circle cx="20" cy="34" r="5" fill="#f472b6" />
      <circle cx="80" cy="34" r="5" fill="#f472b6" />
      {/* body */}
      <path d="M32 100 Q50 78 68 100 Z" fill="#f472b6" />
      <path d="M42 88 Q50 94 58 88 L56 100 L44 100 Z" fill="#fff1f2" />
      {/* face */}
      <circle cx="50" cy="52" r="27" fill="#ffe3d3" />
      {/* hair fringe */}
      <path d="M23 52 Q20 22 50 22 Q80 22 77 52 Q70 36 60 40 Q64 30 50 30 Q36 30 40 40 Q30 36 23 52 Z" fill="#f6c453" />
      {/* watermelon hair accessory */}
      <g transform="translate(68 20) rotate(18)">
        <path d="M-11 0 A11 11 0 0 0 11 0 Z" fill="#2fa36b" />
        <path d="M-8.5 -0.5 A8.5 8.5 0 0 0 8.5 -0.5 Z" fill="#e5484d" />
        <circle cx="-4" cy="3.5" r="1.1" fill="#1a1206" />
        <circle cx="1" cy="5" r="1.1" fill="#1a1206" />
        <circle cx="5" cy="2.5" r="1.1" fill="#1a1206" />
      </g>
      {/* pink/grey cross hairpins */}
      <g strokeLinecap="round" strokeWidth="2.6">
        <path d="M29 38 L36 45 M36 38 L29 45" stroke="#f472b6" />
        <path d="M64 38 L71 45 M71 38 L64 45" stroke="#9ca3af" />
      </g>
      {/* blush */}
      <ellipse cx="34" cy="62" rx="6" ry="3.6" fill="#fda4af" opacity="0.85" />
      <ellipse cx="66" cy="62" rx="6" ry="3.6" fill="#fda4af" opacity="0.85" />
      {/* eyes by mood */}
      {mood === "happy" ? (
        <g fill="none" stroke="#3f2d20" strokeWidth="2.6" strokeLinecap="round">
          <path d="M35 54 Q40 49 45 54" />
          <path d="M55 54 Q60 49 65 54" />
        </g>
      ) : mood === "warn" ? (
        <g fill="none" stroke="#3f2d20" strokeWidth="2.6" strokeLinecap="round">
          <path d="M35 50 L45 55 M45 50 L35 55" />
          <path d="M55 50 L65 55 M65 50 L55 55" />
        </g>
      ) : (
        <g fill="#3f2d20">
          <ellipse cx="40" cy="53" rx="2.8" ry={mood === "serious" ? 3.4 : 4} />
          <ellipse cx="60" cy="53" rx="2.8" ry={mood === "serious" ? 3.4 : 4} />
          <circle cx="41" cy="51.5" r="1" fill="#ffffff" />
          <circle cx="61" cy="51.5" r="1" fill="#ffffff" />
        </g>
      )}
      {/* mouth by mood */}
      {mood === "happy" ? (
        <path d="M44 64 Q50 71 56 64 Q50 67 44 64 Z" fill="#b45309" />
      ) : mood === "warn" ? (
        <ellipse cx="50" cy="67" rx="3.4" ry="4" fill="#b45309" />
      ) : mood === "serious" ? (
        <path d="M45 67 L55 67" stroke="#b45309" strokeWidth="2.4" strokeLinecap="round" />
      ) : (
        <path d="M45 65 Q50 69 55 65" fill="none" stroke="#b45309" strokeWidth="2.4" strokeLinecap="round" />
      )}
    </svg>
  );
}

function SecretaryPanel({ data }: { data: GameState }) {
  const s = data.secretary;
  return (
    <div className="space-y-3">
      <section className="rounded-3xl bg-[var(--surface)] px-5 py-5">
        <div className="flex items-center gap-4">
          <WatermelonAvatar mood={s.mood} className="h-24 w-24 shrink-0" />
          <div>
            <p className="text-sm font-black" style={{ color: AMBER }}>
              西瓜分析師
              <span className="ml-1.5 text-[11px] font-semibold text-[var(--dim)]">AI秘書</span>
            </p>
            <p className="mt-1 text-lg font-black leading-snug">{s.headline}</p>
          </div>
        </div>
        <ul className="mt-4 space-y-2.5 text-sm leading-relaxed">
          {s.lines.map((line, i) => (
            <li key={i} className="flex gap-2">
              <span aria-hidden="true" style={{ color: AMBER }}>🍉</span>
              <span className={i === s.lines.length - 1 ? "text-[var(--dim)]" : undefined}>{line}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-[13px] leading-relaxed text-[var(--dim)]">
        <p className="font-bold text-[var(--text)]">秘書怎麼判斷</p>
        <p>
          只看已經出現的K線，依支撐（2個以上波段低點）、壓力、爆量（≥前20根均量2倍）、
          高檔（近60根區間前20%）、長上影線（上影≥實體2倍）這些定義提醒你。
          她不知道後面的K線，也不會先說真實歷史是哪檔股票；建議僅供參考，下單決定權在你。
          圖上的均線、量均線、VWAP、RSI、MACD、KD 開關只供你對照，秘書的判斷不看指標。
        </p>
      </section>
    </div>
  );
}

// ---------- K錢（v1.1 批次 A）----------
// 外觀素材包 SVG（klineAssets.ts，程式繪製、內容為自家程式碼產生）
// 以 innerHTML 放入；標籤文字在素材包內已跳脫。
function AssetHtml({ html, className }: { html: string; className?: string }) {
  return (
    <span
      className={className}
      style={{ display: "inline-flex", lineHeight: 0 }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// K錢圖示：素材包金色圓幣（黑描邊、中央白色 K線蠟燭，不用紅綠）。
function KMoneyIcon({ size = 20 }: { size?: number }) {
  return <AssetHtml html={KLINE_ASSETS.coin(size)} className="shrink-0" />;
}

// 餘額膠囊：主選單右上角常駐；點開 K錢商店。
function KMoneyCapsule({
  balance,
  todayEarned,
  dailyCap,
  onClick,
}: {
  balance: number | undefined;
  todayEarned: number | undefined;
  dailyCap: number | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={
        balance !== undefined
          ? `K錢餘額 ${fmtInt(balance)}，今日已獲得 ${todayEarned ?? 0} / ${dailyCap ?? 150}，點開 K錢商店`
          : "K錢載入中，點開 K錢商店"
      }
      className="num flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[13px] font-black"
    >
      <KMoneyIcon size={20} />
      <span>
        K錢 {balance !== undefined ? fmtInt(balance) : "—"}
      </span>
      {todayEarned !== undefined && dailyCap !== undefined && (
        <span className="hidden text-[11px] font-semibold text-[var(--dim)] min-[480px]:inline">
          今日 {todayEarned}/{dailyCap}
        </span>
      )}
    </button>
  );
}

const GUIDED_INFO = [
  { round: 1, label: "引導第 1 局", desc: "固定波段行情，只能做多，停損預設 -8%" },
  { round: 2, label: "引導第 2 局", desc: "隨機波段行情，可自訂停損，結算說明停損分數" },
  { round: 3, label: "引導第 3 局", desc: "波段功能全開並開放放空，結算指出最常犯的錯誤" },
] as const;

function GuidedRoundsCard({
  guidedRoundsDone,
  reward,
  pending,
  isGuest,
  onStartGuided,
}: {
  guidedRoundsDone: number;
  reward: number;
  pending: boolean;
  isGuest: boolean;
  onStartGuided: (round: number) => void;
}) {
  return (
    <section className="mt-3 rounded-2xl bg-[var(--surface)] px-4 py-3" aria-label="新手引導關">
      <p className="flex flex-wrap items-center gap-x-2 text-sm font-black">
        新手引導關
        <span className="text-[11px] font-semibold text-[var(--dim)]">
          已完成 {guidedRoundsDone}/3・每局完成領 {reward} K錢（不論賺賠，只領一次）
        </span>
      </p>
      <div className="mt-2 space-y-2">
        {GUIDED_INFO.map((g) => {
          const done = guidedRoundsDone >= g.round;
          const unlocked = g.round <= guidedRoundsDone + 1;
          return (
            <div key={g.round} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold">
                  {done ? "✔ " : ""}
                  {g.label}
                  {!unlocked && <span className="ml-1 text-[11px] text-[var(--dim)]">（先完成上一局）</span>}
                </p>
                <p className="text-[12px] leading-snug text-[var(--dim)]">{g.desc}</p>
              </div>
              <button
                type="button"
                disabled={pending || isGuest || !unlocked}
                onClick={() => onStartGuided(g.round)}
                aria-label={`開始${g.label}${done ? "（重玩練習）" : ""}`}
                className="min-h-11 shrink-0 rounded-xl bg-[var(--surface-alt)] px-3 text-[13px] font-black text-[var(--accent)] disabled:opacity-40"
              >
                {done ? "重玩" : "開始"}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// 跨局累計：總損益、總獲利、總虧損分開呈現（已完成局、含費稅）。
function CumulativePnl({ profile, title }: { profile: Profile; title: string }) {
  return (
    <section
      className="rounded-2xl bg-[var(--surface)] px-4 py-3"
      aria-label={`${title}：累計總損益 ${fmtSigned(profile.totalPnl)} 元，累計總獲利 ${fmtInt(profile.totalProfit)} 元，累計總虧損 ${fmtInt(profile.totalLoss)} 元`}
    >
      <p className="text-sm font-black">
        {title}
        <span className="ml-2 text-[11px] font-semibold text-[var(--dim)]">
          已完成 {profile.gamesFinished} 局・{profile.totalTrades} 筆交易
        </span>
      </p>
      <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-[var(--surface-alt)] px-1 py-2.5">
          <p className="text-[11px] text-[var(--dim)]">累計總損益</p>
          <p
            className="num mt-0.5 break-words text-base font-black leading-tight"
            style={{ color: profile.totalPnl >= 0 ? UP : DOWN }}
          >
            {fmtSigned(profile.totalPnl)}
          </p>
        </div>
        <div className="rounded-xl bg-[var(--surface-alt)] px-1 py-2.5">
          <p className="text-[11px] text-[var(--dim)]">累計總獲利</p>
          <p className="num mt-0.5 break-words text-base font-black leading-tight" style={{ color: UP }}>
            +{fmtInt(profile.totalProfit)}
          </p>
        </div>
        <div className="rounded-xl bg-[var(--surface-alt)] px-1 py-2.5">
          <p className="text-[11px] text-[var(--dim)]">累計總虧損</p>
          <p className="num mt-0.5 break-words text-base font-black leading-tight" style={{ color: DOWN }}>
            −{fmtInt(profile.totalLoss)}
          </p>
        </div>
      </div>
      <p className="num mt-2 text-center text-[11px] text-[var(--dim)]">
        總獲利 − 總虧損 ＝ 總損益（每筆已平倉交易含手續費與稅，單位 NT$）
      </p>
    </section>
  );
}

// ---------- mode select ----------
function ModeSelect({
  profile,
  kmoney,
  currentUnfinished,
  pending,
  settings,
  ui,
  onStart,
  onStartGuided,
  onOpenTutorial,
  onOpenTool,
  onClose,
}: {
  profile: Profile | undefined;
  kmoney: Kmoney | undefined;
  currentUnfinished: boolean;
  pending: boolean;
  settings: GameSettings;
  ui: UiPrefs;
  onStart: (mode: Mode) => void;
  onStartGuided: (round: number) => void;
  onOpenTutorial: () => void;
  onOpenTool: (tool: Tool) => void;
  onClose?: () => void;
}) {
  const [mode, setMode] = useState<Mode>("intraday");
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)]">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col px-5 pb-safe pt-safe md:max-w-xl">
        <div className="flex items-start justify-between gap-2 pt-6">
          <div className="min-w-0">
            <h1 className="text-[28px] font-black leading-tight">
              裸K<span style={{ color: UP }}>交易</span>
              <span style={{ color: DOWN }}>練習</span>
            </h1>
            <p className="mt-1 text-sm text-[var(--dim)]">
              本金 NT$100萬・整張交易・預設K線＋成交量＋MA5/20
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <KMoneyCapsule
              balance={kmoney?.balance}
              todayEarned={kmoney?.todayEarned}
              dailyCap={kmoney?.dailyCap}
              onClick={() => onOpenTool("shop")}
            />
            {onClose && (
              <button type="button" onClick={onClose} aria-label="關閉主頁，回到交易" className="rounded-lg bg-[var(--surface)] px-3 py-2 text-sm font-bold">
                回交易
              </button>
            )}
          </div>
        </div>
        <p className="mt-3 rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm font-semibold leading-relaxed">
          這是練習看 K 線做決定的遊戲。比的不是誰賺最多，而是誰的決策最穩、最有紀律。
        </p>

        {profile && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl bg-[var(--surface)] px-4 py-3">
            <PlayerAvatar
              nickname={profile.nickname}
              avatar={profile.avatar}
              avatarIcon={profile.avatarIcon}
              avatarFrame={profile.avatarFrame}
              avatarImageUrl={profile.avatarImageUrl}
              level={profile.level}
              size={44}
            />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm font-bold">
                {profile.nickname}
                <PlayerBadges rank={profile.rank} equippedTitle={profile.equippedTitle} nameplateStyle={profile.nameplateStyle} fallbackLabel={profile.title} />
                <span className="font-normal text-[var(--dim)]">{profile.title}</span>
                {profile.rank !== null && profile.rank > 10 && (
                  <span className="font-black" style={{ color: AMBER }}>
                    排行榜第 {profile.rank} 名
                  </span>
                )}
              </p>
              <p className="num mt-0.5 truncate text-[12px] text-[var(--dim)]">
                已完成 {profile.gamesFinished} 局・{profile.totalTrades} 筆交易
                {profile.avgScore !== null ? `・平均檢討 ${profile.avgScore.toFixed(0)} 分` : ""}
                {profile.currentStreak > 1 ? `・${profile.currentStreak} 連勝中` : ""}
              </p>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${clamp((profile.xpInLevel / Math.max(1, profile.xpForNext)) * 100, 0, 100)}%`,
                    background: "linear-gradient(90deg,#f5b544,#e5484d)",
                  }}
                />
              </div>
              <p className="num mt-1 text-[11px] text-[var(--dim)]">
                經驗值 {profile.xpInLevel}/{profile.xpForNext}（檢討分數越高升越快，賺賠不算經驗）
              </p>
            </div>
          </div>
        )}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onOpenTool("profile")}
            className="min-h-12 rounded-2xl bg-[var(--surface)] px-3 text-sm font-black"
          >
            個人資料
            <span className="block text-[11px] font-semibold text-[var(--dim)]">戰績・成就・改暱稱</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTool("leaderboard")}
            className="min-h-12 rounded-2xl bg-[var(--surface)] px-3 text-sm font-black"
            style={{ color: "var(--accent)" }}
          >
            排行榜
            <span className="block text-[11px] font-semibold text-[var(--dim)]">
              {profile?.rank ? `你目前第 ${profile.rank} 名` : "打完一局就上榜"}
            </span>
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenTutorial}
            className="min-h-12 rounded-2xl bg-[var(--surface)] px-3 text-sm font-black"
          >
            新手教學
            <span className="block text-[11px] font-semibold text-[var(--dim)]">
              {kmoney?.tutorialGiftClaimed ? "已領新手禮，可重看" : "完成領新手禮 K錢"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTool("help")}
            className="min-h-12 rounded-2xl bg-[var(--surface)] px-3 text-sm font-black"
          >
            說明
            <span className="block text-[11px] font-semibold text-[var(--dim)]">K錢怎麼賺・檢討分怎麼算</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTool("shop")}
            className="min-h-12 rounded-2xl bg-[var(--surface)] px-3 text-sm font-black"
            style={{ color: "var(--accent)" }}
          >
            K錢商店
            <span className="num block text-[11px] font-semibold text-[var(--dim)]">
              餘額 {kmoney ? fmtInt(kmoney.balance) : "—"}・頭像框/稱號/翅膀/行情包
            </span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTool("checklist")}
            className="min-h-12 rounded-2xl bg-[var(--surface)] px-3 text-sm font-black"
          >
            驗收清單
            <span className="block text-[11px] font-semibold text-[var(--dim)]">逐項點測對照預期結果</span>
          </button>
        </div>

        <GuidedRoundsCard
          guidedRoundsDone={kmoney?.guidedRoundsDone ?? 0}
          reward={kmoney?.earn.guidedRoundReward ?? 20}
          pending={pending}
          isGuest={!!profile?.isGuest}
          onStartGuided={onStartGuided}
        />

        {profile && (
          <div className="mt-3">
            <CumulativePnl profile={profile} title="跨局累計" />
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
          <button
            type="button"
            onClick={() => setMode("intraday")}
            aria-pressed={mode === "intraday"}
            className="rounded-2xl border-2 p-4 text-left"
            style={{
              borderColor: mode === "intraday" ? UP : "var(--border)",
              background: mode === "intraday" ? "color-mix(in srgb, var(--up) 12%, var(--surface))" : "var(--surface)",
            }}
          >
            <p className="text-lg font-black" style={{ color: UP }}>當沖衝刺（模擬分K）</p>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
              5分K 09:00–13:30
              <br />
              前一天＋今天前6根開局
              <br />
              可做多可放空
              <br />
              13:25 強制平倉
            </p>
          </button>
          <button
            type="button"
            onClick={() => setMode("swing")}
            aria-pressed={mode === "swing"}
            className="rounded-2xl border-2 p-4 text-left"
            style={{
              borderColor: mode === "swing" ? DOWN : "var(--border)",
              background: mode === "swing" ? "color-mix(in srgb, var(--down) 12%, var(--surface))" : "var(--surface)",
            }}
          >
            <p className="text-lg font-black" style={{ color: DOWN }}>波段長征</p>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
              日K 開局先看120根
              <br />
              再往後玩60根
              <br />
              只做多
              <br />
              抱波段、練耐心
            </p>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setMode("real")}
          aria-pressed={mode === "real"}
          className="mt-3 w-full rounded-2xl border-2 p-4 text-left"
          style={{
            borderColor: mode === "real" ? AMBER : "var(--border)",
            background: mode === "real" ? "color-mix(in srgb, var(--accent) 12%, var(--surface))" : "var(--surface)",
          }}
        >
          <p className="text-lg font-black" style={{ color: AMBER }}>
            真實歷史
            <span className="ml-2 text-[13px] font-bold text-[var(--dim)]">台股真實日K・隨機抽一段</span>
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
            盲測模式：隨機抽台股48檔其中一段真實走勢（還原權息價），先看120根歷史、再往後玩60根，只做多。
            局中不說是哪檔股票、哪段時間，結束結算才公布答案（例如「2024年8月的台積電」）。
            未來K線一樣遮住，練的是真實走勢的盤感。資料：台股48檔 2019–2026 日K。
          </p>
        </button>

        <p className="mt-5 text-sm font-black">分析與設定</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {ui.proMode && (
            <>
              <button type="button" onClick={() => onOpenTool("backtest")} className="min-h-12 rounded-xl bg-[var(--surface)] px-3 text-sm font-bold">策略回測室</button>
              <button type="button" onClick={() => onOpenTool("learning")} className="min-h-12 rounded-xl bg-[var(--surface)] px-3 text-sm font-bold">復盤統計</button>
              <button type="button" onClick={() => onOpenTool("templates")} className="min-h-12 rounded-xl bg-[var(--surface)] px-3 text-sm font-bold">策略模板庫</button>
            </>
          )}
          <button type="button" onClick={() => onOpenTool("settings")} className="min-h-12 rounded-xl bg-[var(--surface)] px-3 text-sm font-bold">成本與風控設定</button>
          <button type="button" onClick={() => onOpenTool("checklist")} className="min-h-12 rounded-xl bg-[var(--surface)] px-3 text-sm font-bold">驗收清單</button>
        </div>
        {!ui.proMode && (
          <p className="mt-2 text-[12px] text-[var(--dim)]">簡易模式中：回測、復盤統計、策略模板在「設定」開啟專業模式後顯示。</p>
        )}
        <p className="num mt-3 text-[12px] leading-relaxed text-[var(--dim)]">
          目前成本：手續費 {settings.cost.feeRatePct}%×{settings.cost.feeDiscount * 10}折（最低20元）、
          證交稅 {settings.cost.taxPct}%（當沖 {settings.cost.dayTradeTaxPct}%）、滑價 {settings.cost.slippagePct}%。
          風控（當沖）：單筆最大虧損 {settings.risk.maxRiskPct}%、熔斷 -{settings.risk.dailyLossLimitPct}%、
          部位上限 {settings.risk.maxPositionPct}%。波段/真實歷史可全倉 All in、不限倉不熔斷，停損預設 -8% 也可不設。
        </p>

        <div className="mt-5 rounded-2xl bg-[var(--surface)] px-4 py-3 text-[13px] leading-relaxed text-[var(--dim)]">
          <p className="font-bold text-[var(--text)]">玩法</p>
          <p>1. 看K線與量，選理由、情緒標籤、預期停損，下單前有確認摘要；按「下一根」以次根開盤價＋設定滑價（預設0.1%）成交，訊號不偷看未來。</p>
          <p>2. 漲跌停±10%鎖住當根不成交；當沖量不足只部分成交、虧到上限會熔斷。波段可全倉 All in，停損預設 -8%、可選不設停損，買進當根不觸發停損（次根起才檢查），不會才剛買就被掃出場。</p>
          <p>3. 隨機盤型局結束才公布盤型，有些局不照劇本走；真實歷史局中不說是哪檔股票，結算才公布答案。</p>
          <p>4. 每筆交易都有檢討評分：進場位置、停損、風報比、出場紀律，分數和賺賠分開看。</p>
          <p>5. AI秘書西瓜分析師會依已出現的K線給建議與提醒，僅供參考，決定權在你。</p>
          <p>6. 圖表預設K線＋成交量＋MA5/20兩條均線；其他指標（量均線、VWAP、RSI、MACD、KD）點「加入指標」展開對照。當沖VWAP是今日量加權均價；日K是近20日量加權均價。</p>
          <p>7. 交易中主畫面常駐「未實現損益」（金額＋百分比，未扣賣出費稅）。K線不好看按旁邊「換一檔」同模式重新抽一檔；空手沒交易直接換，有持倉或已平倉紀錄會先確認，放棄這局不計入跨局累計。</p>
        </div>

        {currentUnfinished && (
          <p className="mt-3 text-center text-[13px] font-semibold" style={{ color: AMBER }}>
            目前這局還沒打完，開新局會放棄這一局。
          </p>
        )}
        {profile?.isGuest && (
          <p className="mt-3 rounded-xl bg-[var(--surface)] px-4 py-3 text-center text-[13px] font-semibold leading-relaxed" role="note">
            訪客模式：可以看排行榜，但戰績記不到你名下。
            用你自己的 Muse 打開這個空間，就能取暱稱、開局上榜。
          </p>
        )}

        <div className="sticky bottom-0 mt-5 bg-[var(--bg)] pb-safe pt-3">
          <button
            type="button"
            disabled={pending || profile?.isGuest}
            onClick={() => onStart(mode)}
            className="min-h-14 w-full rounded-2xl bg-[var(--accent)] text-xl font-black text-[var(--on-accent)] disabled:opacity-50"
          >
            {profile?.isGuest ? "訪客模式不能開局" : pending ? "開局中…" : "開始遊戲 ▶"}
          </button>
          <div className="h-3" />
        </div>
      </div>
    </div>
  );
}

// ---------- order sheet ----------
function OrderSheet({
  data,
  kind,
  notice,
  pending,
  confirmSmallOrders,
  onClose,
  onSubmit,
}: {
  data: GameState;
  kind: OrderKind;
  notice: string;
  pending: boolean;
  confirmSmallOrders: boolean;
  onClose: () => void;
  onSubmit: (lots: number, stopPrice: number | null, reason: Reason | null, emotion: Emotion | null, noStop: boolean) => void;
}) {
  const latest = data.candles[data.candles.length - 1];
  const close = latest?.close ?? 0;
  const pos = data.positionLots;
  const isEntry = kind === "buy" || kind === "short" || kind === "add";
  const longSide = kind === "buy" || (kind === "add" && pos > 0);
  const swing = data.mode !== "intraday";

  const maxLots = useMemo(() => {
    if (kind === "closeAll") return Math.abs(pos);
    if (kind === "reduce") return Math.max(1, Math.abs(pos) - 1);
    if (close <= 0) return 1;
    const byEquity = Math.floor((data.equity - Math.abs(pos) * close * 1000) / (close * 1000));
    const byCash = longSide ? Math.floor(data.cash / (close * 1000 * 1.002)) : byEquity;
    return Math.max(0, Math.min(byEquity, byCash));
  }, [kind, pos, close, data.equity, data.cash, longSide]);

  const [lots, setLots] = useState(() => clamp(1, 1, Math.max(1, maxLots)));
  const defaultStop = useMemo(() => {
    if (kind === "add" && data.stopPrice) return data.stopPrice;
    const pct = swing ? 0.08 : 0.01;
    const raw = longSide ? close * (1 - pct) : close * (1 + pct);
    const t = tickSize(raw);
    return Math.round(raw / t) * t;
  }, [kind, data.stopPrice, swing, longSide, close]);
  const [stopText, setStopText] = useState(() => String(Number(defaultStop.toFixed(2))));
  const [reason, setReason] = useState<Reason | null>(null);
  const [emotion, setEmotion] = useState<Emotion | null>(null);
  const [localError, setLocalError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [noStop, setNoStop] = useState(false); // 波段可不設停損抱單
  const [bigConfirmed, setBigConfirmed] = useState(false);

  const cost = data.settings.cost;
  const riskCfg = data.settings.risk;
  // 自動停損預覽（固定% / ATR / 移動停利），與伺服器同一套算法
  const atr = useMemo(() => {
    const cs = data.candles;
    if (cs.length < 15) return null;
    let sum = 0;
    for (let i = cs.length - 14; i < cs.length; i++) {
      const bar = cs[i]; const prev = cs[i - 1];
      if (!bar || !prev) continue;
      sum += Math.max(bar.high - bar.low, Math.abs(bar.high - prev.close), Math.abs(bar.low - prev.close));
    }
    return sum / 14;
  }, [data.candles]);
  const autoStop = useMemo(() => {
    // 波段自動停損至少留 8% 空間，與伺服器同一套算法
    if (riskCfg.stopMode === "fixedPct") { const pct = swing ? Math.max(riskCfg.fixedStopPct, 8) : riskCfg.fixedStopPct; return longSide ? close * (1 - pct / 100) : close * (1 + pct / 100); }
    if (riskCfg.stopMode === "atr" && atr !== null) { const dist = swing ? Math.max(riskCfg.atrMult * atr, close * 0.08) : riskCfg.atrMult * atr; return longSide ? close - dist : close + dist; }
    if (riskCfg.stopMode === "trailing") { const pct = swing ? Math.max(riskCfg.trailingPct, 8) : riskCfg.trailingPct; return longSide ? close * (1 - pct / 100) : close * (1 + pct / 100); }
    return null;
  }, [riskCfg, longSide, close, atr, swing]);
  const stopPrice = riskCfg.stopMode === "manual" ? Number(stopText) : (autoStop ?? 0);
  const notional = close * lots * 1000;
  const feeEst = Math.max(20, Math.round(notional * (cost.feeRatePct / 100) * cost.feeDiscount));
  const sellSide = kind === "short" || (kind === "add" && pos < 0) || ((kind === "reduce" || kind === "closeAll") && pos > 0);
  const taxEst = sellSide ? Math.round(notional * ((swing ? cost.taxPct : cost.dayTradeTaxPct) / 100)) : 0;
  // 依單筆最大虧損 % 自動計算可買張數
  const suggestedLots = useMemo(() => {
    if (swing || !isEntry || stopPrice <= 0 || riskCfg.maxRiskPct <= 0) return null;
    const riskPerLot = Math.abs(close - stopPrice) * 1000;
    if (riskPerLot <= 0) return null;
    return Math.max(1, Math.floor((data.equity * (riskCfg.maxRiskPct / 100)) / riskPerLot));
  }, [swing, isEntry, stopPrice, riskCfg.maxRiskPct, close, data.equity]);
  const positionPct = data.equity > 0 ? (((Math.abs(pos) + (isEntry ? lots : 0)) * close * 1000) / data.equity) * 100 : 0;
  const isBig = isEntry && positionPct > 50;
  const risk = isEntry && !noStop && stopPrice > 0 ? Math.abs(close - stopPrice) * lots * 1000 : 0;
  const target = longSide ? data.signals.resistance?.price : data.signals.support?.price;
  const rr =
    isEntry && !noStop && target !== undefined && stopPrice > 0 && Math.abs(close - stopPrice) > 0
      ? Math.abs(target - close) / Math.abs(close - stopPrice)
      : null;

  const setStopPct = (pct: number) => {
    const raw = longSide ? close * (1 - pct) : close * (1 + pct);
    const t = tickSize(raw);
    setStopText(String(Number((Math.round(raw / t) * t).toFixed(2))));
  };
  const stepStop = (dir: number) => {
    const base = stopPrice > 0 ? stopPrice : defaultStop;
    const nextVal = base + dir * tickSize(base);
    setStopText(String(Number(nextVal.toFixed(2))));
  };

  const submit = () => {
    if (isEntry) {
      if (!reason) { setLocalError("還沒選進場理由：先點一個理由再送出，檢討時會對照訊號。"); return; }
      if (!emotion) { setLocalError("還沒選情緒標籤：誠實記錄現在的心情，復盤才看得出情緒有沒有害你虧錢。"); return; }
      if (!noStop && (!stopPrice || stopPrice <= 0)) { setLocalError("必須設停損價：先決定最多虧多少才進場，或勾「不設停損」。"); return; }
      if (!noStop && longSide && stopPrice >= close) { setLocalError(`做多停損必須低於目前收盤 ${fmtPrice(close)}：把停損往下調。`); return; }
      if (!noStop && !longSide && stopPrice <= close) { setLocalError(`放空停損必須高於目前收盤 ${fmtPrice(close)}：把停損往上調。`); return; }
      if (maxLots <= 0) { setLocalError("資金不足，買不了一張：等下一局或選價格較低的標的。"); return; }
      if (!swing && data.circuitBroken) { setLocalError("當日虧損熔斷中：今天禁止新進場，先休息看檢討，明天再戰。"); return; }
    }
    setLocalError("");
    // 下單前確認摘要；大部位二次確認；小部位確認可在設定關閉
    if (!confirming && (isBig || confirmSmallOrders)) {
      setConfirming(true);
      return;
    }
    if (isBig && !bigConfirmed) {
      setLocalError("這是大部位（超過資金 50%）：請勾選二次確認，確認你知道停損會虧多少。");
      return;
    }
    onSubmit(lots, isEntry && !noStop && riskCfg.stopMode === "manual" ? stopPrice : null, isEntry ? reason : null, isEntry ? emotion : null, isEntry && swing && noStop);
  };

  const accent = kind === "buy" || (kind === "add" && pos > 0) ? UP : kind === "short" || (kind === "add" && pos < 0) ? DOWN : AMBER;

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60 lg:items-center lg:justify-center lg:p-6" role="dialog" aria-label={`${KIND_LABEL[kind]}下單`}>
      <div className="sheet-in max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] px-5 pb-safe pt-4 lg:max-w-lg lg:rounded-3xl lg:pb-5">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-black" style={{ color: accent }}>
            {KIND_LABEL[kind]}
            {kind === "add" && <span className="ml-1 text-sm text-[var(--dim)]">（{pos > 0 ? "多單" : "空單"}加碼）</span>}
          </h2>
          <button type="button" onClick={onClose} aria-label="關閉下單面板" className="rounded-lg bg-[var(--surface-alt)] px-3 py-1.5 text-sm font-bold">
            ✕
          </button>
        </div>
        <p className="num mt-1 text-[13px] text-[var(--dim)]">
          目前收盤 {fmtPrice(close)}・次根開盤＋滑價 {cost.slippagePct}% 成交・現金 NT${fmtInt(data.cash)}
          {pos !== 0 && `・持倉 ${pos > 0 ? "多" : "空"} ${Math.abs(pos)} 張 @ ${fmtPrice(data.avgPrice)}`}
        </p>
        {pos !== 0 && (
          <p className="num mt-1 text-[13px] font-black" aria-live="polite">
            未實現損益{" "}
            <span style={{ color: data.unrealizedPnl > 0 ? UP : data.unrealizedPnl < 0 ? DOWN : undefined }}>
              {fmtUnrealized(data.avgPrice, pos, data.unrealizedPnl)}
            </span>
            <span className="ml-1 text-[11px] font-normal text-[var(--dim)]">未扣賣出費稅</span>
          </p>
        )}

        {/* lots */}
        <p className="mt-4 text-sm font-bold">
          張數{isEntry && <span className="ml-1 font-normal text-[var(--dim)]">（最多約 {maxLots} 張）</span>}
          {kind === "reduce" && <span className="ml-1 font-normal text-[var(--dim)]">（持倉 {Math.abs(pos)} 張）</span>}
        </p>
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            aria-label="減少張數"
            disabled={kind === "closeAll"}
            onClick={() => setLots((l) => Math.max(1, l - 1))}
            className="h-12 w-12 rounded-xl bg-[var(--surface-alt)] text-xl font-black disabled:opacity-40"
          >
            −
          </button>
          <input
            {...FIELDS.placeOrder.lots}
            aria-label="張數"
            value={lots}
            disabled={kind === "closeAll"}
            onChange={(e) => setLots(clamp(Math.floor(Number(e.target.value) || 1), 1, Math.max(1, maxLots)))}
            className="num h-12 flex-1 rounded-xl bg-[var(--surface-alt)] text-center text-xl font-black outline-none disabled:opacity-60"
          />
          <button
            type="button"
            aria-label="增加張數"
            disabled={kind === "closeAll"}
            onClick={() => setLots((l) => Math.min(Math.max(1, maxLots), l + 1))}
            className="h-12 w-12 rounded-xl bg-[var(--surface-alt)] text-xl font-black disabled:opacity-40"
          >
            ＋
          </button>
          {kind !== "closeAll" && maxLots > 1 && (
            <button
              type="button"
              onClick={() => setLots(maxLots)}
              className="h-12 shrink-0 rounded-xl bg-[var(--surface-alt)] px-3 text-sm font-black text-[var(--accent)]"
            >
              All in 全倉
            </button>
          )}
        </div>

        {isEntry && suggestedLots !== null && (
          <button
            type="button"
            onClick={() => setLots(clamp(suggestedLots - Math.abs(pos), 1, Math.max(1, maxLots)))}
            className="num mt-2 min-h-11 w-full rounded-xl bg-[var(--surface-alt)] px-3 text-[13px] font-bold text-[var(--accent)]"
          >
            依單筆最大虧損 {riskCfg.maxRiskPct}% 建議：共 {suggestedLots} 張（點此套用）
          </button>
        )}
        {isEntry && latest && !swing && (
          <p className="num mt-2 text-[12px] text-[var(--dim)]">
            量能提醒：上一根成交量 {fmtInt(latest.volume)} 張，單根最多成交約 {Math.floor(latest.volume * 0.1)} 張（10%參與上限），量不足會部分成交。
          </p>
        )}
        {isEntry && swing && (
          <p className="mt-2 text-[12px] font-bold text-[var(--accent)]">
            波段不限倉：可 All in 全倉（最多約 {maxLots} 張），不受單筆虧損上限、部位上限與熔斷限制。
          </p>
        )}

        {isEntry && swing && (
          <label className="mt-4 flex min-h-11 items-center gap-2 rounded-xl bg-[var(--surface-alt)] px-3 text-sm font-bold">
            <input type="checkbox" checked={noStop} onChange={(e) => setNoStop(e.target.checked)} className="h-5 w-5" aria-label="不設停損" />
            不設停損，抱波段自己出場（預設停損 -8%，買進當根不觸發）
          </label>
        )}
        {isEntry && !noStop && riskCfg.stopMode !== "manual" && (
          <div className="mt-4 rounded-xl bg-[var(--surface-alt)] px-4 py-3 text-[13px] leading-relaxed">
            <p className="font-black">
              預期停損（自動）：
              <span className="num" style={{ color: AMBER }}>{stopPrice > 0 ? fmtPrice(stopPrice) : "—"}</span>
            </p>
            <p className="text-[var(--dim)]">
              {riskCfg.stopMode === "fixedPct" && `固定百分比停損：進場價 ${longSide ? "−" : "+"}${riskCfg.fixedStopPct}%。`}
              {riskCfg.stopMode === "atr" && `ATR停損：收盤 ${longSide ? "−" : "+"} ${riskCfg.atrMult}×ATR14（ATR≈${atr !== null ? fmtPrice(atr) : "—"}），波動大停損自動放遠。`}
              {riskCfg.stopMode === "trailing" && `移動停利：初始停損 ${riskCfg.trailingPct}%，之後收盤創新高就往上移，只往有利方向。`}
              {riskCfg.takeProfitPct > 0 && ` 停利 ${riskCfg.takeProfitPct}%。`}
              在「設定」可改模式。
            </p>
          </div>
        )}

        {isEntry && (
          <>
            {!noStop && riskCfg.stopMode === "manual" && (
              <>
            <p className="mt-4 text-sm font-bold">
              <Term label="預期停損價" explain="先決定最多虧多少：價格碰到停損就自動出場，不凹單。" />
              <span className="font-normal text-[var(--dim)]">{swing ? "（預設 -8%，碰到自動出場；買進當根不觸發）" : "（必填，碰到自動出場）"}</span>
            </p>
            <div className="mt-2 flex items-center gap-2">
              <button type="button" aria-label="停損價減一檔" onClick={() => stepStop(-1)} className="h-12 w-12 rounded-xl bg-[var(--surface-alt)] text-xl font-black">
                −
              </button>
              <input
                {...FIELDS.placeOrder.stopPrice}
                aria-label="停損價"
                inputMode="decimal"
                value={stopText}
                onChange={(e) => setStopText(e.target.value)}
                className="num h-12 flex-1 rounded-xl bg-[var(--surface-alt)] text-center text-xl font-black outline-none"
                style={{ color: AMBER }}
              />
              <button type="button" aria-label="停損價加一檔" onClick={() => stepStop(1)} className="h-12 w-12 rounded-xl bg-[var(--surface-alt)] text-xl font-black">
                ＋
              </button>
            </div>
            <div className="mt-2 flex gap-2">
              {(swing ? [0.05, 0.08, 0.12] : [0.005, 0.01, 0.02]).map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setStopPct(pct)}
                  className="flex-1 rounded-lg bg-[var(--surface-alt)] py-2 text-[13px] font-bold text-[var(--dim)]"
                >
                  {longSide ? "−" : "+"}
                  {(pct * 100).toFixed(pct < 0.01 ? 1 : 0)}%
                </button>
              ))}
              {longSide && data.signals.support && (
                <button
                  type="button"
                  onClick={() => setStopText(String(Number((data.signals.support!.price - tickSize(data.signals.support!.price)).toFixed(2))))}
                  className="flex-1 rounded-lg py-2 text-[13px] font-bold"
                  style={{ background: "#123524", color: "#4ade80" }}
                >
                  支撐下方
                </button>
              )}
              {!longSide && data.signals.resistance && (
                <button
                  type="button"
                  onClick={() => setStopText(String(Number((data.signals.resistance!.price + tickSize(data.signals.resistance!.price)).toFixed(2))))}
                  className="flex-1 rounded-lg py-2 text-[13px] font-bold"
                  style={{ background: "#3d1620", color: "#f87171" }}
                >
                  壓力上方
                </button>
              )}
            </div>

              </>
            )}
            <p className="mt-4 text-sm font-bold">
              進場理由 <span className="font-normal text-[var(--dim)]">（必填，檢討會對照訊號）</span>
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  aria-pressed={reason === r}
                  className="rounded-xl py-2.5 text-sm font-bold"
                  style={{
                    background: reason === r ? accent : "var(--surface-alt)",
                    color: reason === r ? "#ffffff" : "var(--dim)",
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
            <p className="mt-4 text-sm font-bold">
              情緒標籤 <span className="font-normal text-[var(--dim)]">（必填，復盤統計用）</span>
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {EMOTIONS.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => setEmotion(e)}
                  aria-pressed={emotion === e}
                  className="min-h-11 rounded-xl py-2.5 text-sm font-bold"
                  style={{
                    background: emotion === e ? AMBER : "var(--surface-alt)",
                    color: emotion === e ? "#1a1206" : "var(--dim)",
                  }}
                >
                  {e}
                </button>
              ))}
            </div>
          </>
        )}

        <dl className="num mt-4 space-y-1 rounded-xl bg-[var(--surface-alt)] px-4 py-3 text-[13px]">
          <div className="flex justify-between">
            <dt className="text-[var(--dim)]">預估金額（以收盤估）</dt>
            <dd className="font-bold">NT${fmtInt(notional)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[var(--dim)]">手續費估（{cost.feeRatePct}%×{cost.feeDiscount * 10}折）</dt>
            <dd>NT${fmtInt(feeEst)}</dd>
          </div>
          {taxEst > 0 && (
            <div className="flex justify-between">
              <dt className="text-[var(--dim)]">證交稅估（{swing ? `${cost.taxPct}%` : `當沖${cost.dayTradeTaxPct}%`}）</dt>
              <dd>NT${fmtInt(taxEst)}</dd>
            </div>
          )}
          {isEntry && (
            <div className="flex justify-between">
              <dt className="text-[var(--dim)]">停損風險（到停損約虧）</dt>
              <dd className="font-bold" style={{ color: UP }}>{noStop ? "不設停損" : `NT$${fmtInt(risk)}`}</dd>
            </div>
          )}
          {isEntry && (
            <div className="flex justify-between">
              <dt className="text-[var(--dim)]">風報比（到{longSide ? "壓力" : "支撐"}）</dt>
              <dd className="font-bold" style={{ color: rr === null ? DIM : rr >= 1.5 ? DOWN : UP }}>
                {rr === null ? "無明確目標" : `${rr.toFixed(1)} 倍`}
              </dd>
            </div>
          )}
        </dl>

        {confirming && (
          <section className="num mt-3 rounded-2xl border-2 px-4 py-3 text-[13px] leading-relaxed" style={{ borderColor: AMBER }} aria-label="下單前確認摘要">
            <p className="text-sm font-black">下單前確認</p>
            <p>標的：{data.mode === "real" ? (data.challengeTitle ?? "盲測標的（？？？）") : data.mode === "intraday" ? "當沖模擬標的" : "波段模擬標的"}</p>
            <p>方向張數：{KIND_LABEL[kind]} {lots} 張（部位占資金約 {positionPct.toFixed(0)}%）</p>
            <p>預估金額：NT${fmtInt(notional)}（手續費估 NT${fmtInt(feeEst)}{taxEst > 0 ? `、稅估 NT$${fmtInt(taxEst)}` : ""}）</p>
            {isEntry && (noStop
              ? <p>不設停損：抱波段自己出場，跌多少靠自己喊停。</p>
              : <p>預計停損虧損：約 NT${fmtInt(risk)}（停損 {fmtPrice(stopPrice)}，未含滑價與費稅）</p>)}
            <p className="text-[var(--dim)]">成交方式：次根開盤＋滑價 {cost.slippagePct}%；鎖漲跌停或量不足可能不成交/部分成交。</p>
            {isBig && (
              <label className="mt-2 flex min-h-11 items-center gap-2 font-bold" style={{ color: UP }}>
                <input
                  type="checkbox"
                  checked={bigConfirmed}
                  onChange={(e) => setBigConfirmed(e.target.checked)}
                  className="h-5 w-5"
                  aria-label="大部位二次確認"
                />
                大部位二次確認：我知道這筆超過資金 50%{noStop ? "，且不設停損" : `，停損約虧 NT$${fmtInt(risk)}`}
              </label>
            )}
            <button type="button" onClick={() => { setConfirming(false); setBigConfirmed(false); }} className="mt-1 min-h-11 rounded-lg bg-[var(--surface-alt)] px-3 text-[13px] font-bold">
              返回修改
            </button>
          </section>
        )}

        {(localError || notice) && (
          <p className="mt-3 rounded-lg bg-[#3d1620] px-3 py-2 text-center text-[13px] font-semibold text-[#f87171]" role="alert">
            {localError || notice}
          </p>
        )}

        <button
          type="button"
          disabled={pending}
          onClick={submit}
          className="mt-4 min-h-14 w-full rounded-2xl text-lg font-black text-white disabled:opacity-50"
          style={{ background: accent, color: kind === "closeAll" || kind === "reduce" ? "#141922" : "#ffffff" }}
        >
          {pending ? "送出中…" : confirming ? `確認送出：${KIND_LABEL[kind]} ${lots} 張` : `送出委託：${KIND_LABEL[kind]} ${lots} 張`}
        </button>
        <p className="mt-2 pb-2 text-center text-[11px] text-[var(--dim)]">
          委託在按「下一根」時以次根開盤加滑價成交；漲跌停鎖住當根不成交，量不足只部分成交。
        </p>
      </div>
    </div>
  );
}

// ---------- panels ----------
function PanelShell({
  title,
  onClose,
  wide = false,
  closeLabel = "✕ 關閉",
  closeAriaLabel = "關閉面板",
  children,
}: {
  title: string;
  onClose: () => void;
  wide?: boolean;
  closeLabel?: string;
  closeAriaLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)]" role="dialog" aria-label={title}>
      <div
        className={`mx-auto w-full max-w-md px-4 pb-safe pt-safe md:max-w-2xl ${wide ? "lg:max-w-6xl" : ""}`}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between bg-[var(--bg)] py-3">
          <h2 className="text-lg font-black">{title}</h2>
          <button type="button" onClick={onClose} aria-label={closeAriaLabel} className="rounded-lg bg-[var(--surface)] px-3 py-2 text-sm font-bold">
            {closeLabel}
          </button>
        </div>
        {children}
        <div className="h-8" />
      </div>
    </div>
  );
}

function SignalsPanel({ data, indicators, series }: { data: GameState; indicators: IndicatorSettings; series: IndicatorSeries | null }) {
  const s = data.signals;
  const latest = data.candles[data.candles.length - 1];
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      {s.alerts.length > 0 ? (
        s.alerts.map((a) => (
          <p key={a} className="rounded-xl px-4 py-3 font-bold" style={{ background: "#3d2b10", color: AMBER, border: `1px solid ${AMBER}` }}>
            {a}
          </p>
        ))
      ) : (
        <p className="rounded-xl bg-[var(--surface)] px-4 py-3 text-[var(--dim)]">
          目前沒有明確訊號。等支撐/壓力/爆量條件成立再出手，不用每根都交易。
        </p>
      )}

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
        <h3 className="font-black" style={{ color: "#4ade80" }}>支撐（2個以上波段低點，價差1%內）</h3>
        {s.supports.length > 0 ? (
          <ul className="num mt-1 space-y-1">
            {s.supports.map((l) => (
              <li key={l.price} className="flex justify-between">
                <span className="font-bold">{fmtPrice(l.price)}</span>
                <span className="text-[var(--dim)]">
                  {l.touches} 個波段低點・距收盤 {latest ? (((latest.close - l.price) / latest.close) * 100).toFixed(1) : "—"}%
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[var(--dim)]">下方目前沒有成立的支撐。</p>
        )}
        <h3 className="mt-3 font-black" style={{ color: "#f87171" }}>壓力（2個以上波段高點，價差1%內）</h3>
        {s.resistances.length > 0 ? (
          <ul className="num mt-1 space-y-1">
            {s.resistances.map((l) => (
              <li key={l.price} className="flex justify-between">
                <span className="font-bold">{fmtPrice(l.price)}</span>
                <span className="text-[var(--dim)]">
                  {l.touches} 個波段高點・距收盤 {latest ? (((l.price - latest.close) / latest.close) * 100).toFixed(1) : "—"}%
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[var(--dim)]">上方目前沒有成立的壓力。</p>
        )}
        <p className="mt-2 text-[12px] text-[var(--dim)]">
          波段低點＝比左右各3根的低點都低，右邊3根走完才算成立；壓力同理用高點。
        </p>
      </section>

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
        <h3 className="font-black">量與位置</h3>
        <dl className="num mt-2 space-y-1.5">
          <div className="flex justify-between">
            <dt className="text-[var(--dim)]">最新一根量 / 前20根均量</dt>
            <dd className="font-bold" style={{ color: s.isBurst ? AMBER : undefined }}>
              {s.volumeRatio !== null ? `${s.volumeRatio.toFixed(1)} 倍` : "—"}
              {s.isBurst ? "（爆量，≥2倍）" : ""}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[var(--dim)]">收盤在近60根區間位置</dt>
            <dd className="font-bold">
              {Math.round(s.rangePos * 100)}%{s.rangePos >= 0.8 ? "（高檔，前20%）" : ""}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[var(--dim)]">長上影線（上影≥實體2倍）</dt>
            <dd className="font-bold">{s.longUpper ? "是" : "否"}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[var(--dim)]">長下影線</dt>
            <dd className="font-bold">{s.longLower ? "是" : "否"}</dd>
          </div>
        </dl>
        <div className="relative mt-3 h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]" aria-hidden="true">
          <div className="absolute inset-y-0 right-0 w-[20%] bg-[#3d1620]" />
          <div
            className="absolute inset-y-0 w-1.5 rounded bg-[var(--accent)]"
            style={{ left: `calc(${clamp(s.rangePos * 100, 0, 100)}% - 3px)` }}
          />
        </div>
        <p className="mt-1 flex justify-between text-[11px] text-[var(--dim)]">
          <span>60根低點</span>
          <span>高檔區（前20%）</span>
          <span>60根高點</span>
        </p>
      </section>

      {series && latest && (
        <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
          <h3 className="font-black">
            指標對照
            <span className="ml-2 text-[11px] font-semibold text-[var(--dim)]">
              預設關閉，在圖上方開關；只用已出現K線
            </span>
          </h3>
          <dl className="num mt-2 space-y-1.5">
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--dim)]">均線 MA5 / MA20 / MA60{indicators.ma ? "（圖上開）" : ""}</dt>
              <dd className="text-right font-bold">
                {[series.ma5, series.ma20, series.ma60]
                  .map((v) => {
                    const val = lastValue(v);
                    return val === null ? "—" : fmtPrice(val);
                  })
                  .join(" / ")}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--dim)]">量均線 量MA5 / 量MA20（張）{indicators.volMa ? "（圖上開）" : ""}</dt>
              <dd className="text-right font-bold">
                {[series.volMa5, series.volMa20]
                  .map((v) => {
                    const val = lastValue(v);
                    return val === null ? "—" : fmtInt(val);
                  })
                  .join(" / ")}
                <span className="ml-1 font-normal text-[var(--dim)]">最新量 {fmtInt(latest.volume)}</span>
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--dim)]">
                {vwapLabel(data.mode)}
                {indicators.vwap ? "（圖上開）" : ""}
              </dt>
              <dd className="text-right font-bold">
                {lastValue(series.vwap) === null ? (
                  "—"
                ) : (
                  <>
                    {fmtPrice(lastValue(series.vwap) ?? 0)}
                    <span className="ml-1 font-normal text-[var(--dim)]">
                      收盤在{latest.close >= (lastValue(series.vwap) ?? 0) ? "上" : "下"}方{" "}
                      {Math.abs((latest.close / (lastValue(series.vwap) ?? 1) - 1) * 100).toFixed(2)}%
                    </span>
                  </>
                )}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--dim)]">RSI14{indicators.sub === "rsi" ? "（副圖開）" : ""}</dt>
              <dd className="text-right font-bold">
                {lastValue(series.rsi) === null
                  ? "—"
                  : `${(lastValue(series.rsi) ?? 0).toFixed(1)}（${
                      (lastValue(series.rsi) ?? 0) >= 70
                        ? "70以上，偏熱區"
                        : (lastValue(series.rsi) ?? 0) <= 30
                          ? "30以下，偏冷區"
                          : "30–70 中性區"
                    }）`}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--dim)]">MACD 12/26/9 DIF / DEA{indicators.sub === "macd" ? "（副圖開）" : ""}</dt>
              <dd className="text-right font-bold">
                {lastValue(series.dif) === null || lastValue(series.dea) === null
                  ? "—"
                  : `${(lastValue(series.dif) ?? 0).toFixed(2)} / ${(lastValue(series.dea) ?? 0).toFixed(2)}（DIF 在 DEA ${
                      (lastValue(series.dif) ?? 0) >= (lastValue(series.dea) ?? 0) ? "上方" : "下方"
                    }）`}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--dim)]">KD 9/3/3 K / D{indicators.sub === "kd" ? "（副圖開）" : ""}</dt>
              <dd className="text-right font-bold">
                {lastValue(series.k) === null || lastValue(series.d) === null
                  ? "—"
                  : `${(lastValue(series.k) ?? 0).toFixed(1)} / ${(lastValue(series.d) ?? 0).toFixed(1)}（K 在 D ${
                      (lastValue(series.k) ?? 0) >= (lastValue(series.d) ?? 0) ? "上方" : "下方"
                    }）`}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-[12px] leading-relaxed text-[var(--dim)]">
            白話：均線看趨勢方向，價格在均線下做多要更小心；量均線看這根量比平常大還是小；
            VWAP 是量加權平均成本線，站上偏強、跌破偏弱（當沖看今日，日K看近20日）；
            RSI/KD 看短線熱不熱，MACD 看動能方向。指標都落後價格，盤整時容易來回打臉，
            先用裸K位置與停損做決定，再打開對照。秘書與檢討評分不看指標。
          </p>
        </section>
      )}

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-[13px] text-[var(--dim)]">
        <h3 className="text-sm font-black text-[var(--text)]">判斷規則（只依這些定義）</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>高檔＋爆量＋長上影＝常見警訊</li>
          <li>收盤跌破支撐＝轉弱</li>
          <li>帶量（爆量）收盤站上壓力＝突破</li>
          <li>訊號是機率提醒，不代表之後一定漲或跌；型態有時不照劇本走</li>
        </ul>
      </section>
    </div>
  );
}

function LogPanel({ data }: { data: GameState }) {
  const events = [...data.events].reverse();
  return (
    <div className="space-y-3">
      {data.episodes.length > 0 && (
        <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
          <h3 className="text-sm font-black">成交明細</h3>
          <ul className="num mt-2 space-y-1.5 text-[13px]">
            {data.episodes.flatMap((ep) =>
              [...ep.entries, ...ep.exits].map((f, i) => (
                <li key={`${ep.id}-${i}-${f.barIndex}`} className="flex justify-between gap-2">
                  <span>
                    <span className="font-bold" style={{ color: f.side === "buy" ? UP : DOWN }}>
                      {f.side === "buy" ? "買" : "賣"} {f.lots} 張 @ {fmtPrice(f.price)}
                    </span>
                    <span className="ml-1 text-[var(--dim)]">
                      {data.mode !== "intraday" && !f.time.includes("/") ? `第${f.barIndex + 1}根` : f.time}
                      {f.kind === "stop" ? "・停損" : f.kind === "forced" ? "・強制平倉" : f.kind === "settle" ? "・結算" : ""}
                    </span>
                  </span>
                  <span className="text-[var(--dim)]">
                    費 {fmtInt(f.fee)}
                    {f.tax > 0 ? ` 稅 ${fmtInt(f.tax)}` : ""}
                  </span>
                </li>
              )),
            )}
          </ul>
        </section>
      )}
      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
        <h3 className="text-sm font-black">事件紀錄</h3>
        {events.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">還沒有事件。下單或按下一根後會記錄在這裡。</p>
        ) : (
          <ul className="mt-2 space-y-2 text-[13px] leading-relaxed">
            {events.map((e) => (
              <li
                key={e.seq}
                className="border-l-2 pl-3"
                style={{
                  borderColor: e.tone === "good" ? DOWN : e.tone === "bad" ? UP : "var(--border)",
                  color: e.tone === "good" ? "#4ade80" : e.tone === "bad" ? "#f87171" : undefined,
                }}
              >
                {e.text}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ScoreBar({ label, score, max }: { label: string; score: number; max: number }) {
  return (
    <div className="flex items-center gap-2 text-[12px]">
      <span className="w-16 shrink-0 text-[var(--dim)]">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--surface-alt)]">
        <div
          className="h-full rounded-full"
          style={{
            width: `${(score / max) * 100}%`,
            background: score / max >= 0.75 ? DOWN : score / max >= 0.5 ? AMBER : UP,
          }}
        />
      </div>
      <span className="num w-12 shrink-0 text-right font-bold">
        {score}/{max}
      </span>
    </div>
  );
}

// ---------- 買賣差價動畫（復盤） ----------
// 進場點落下 → 真實價格路徑（持有期間每根收盤）跑到出場點，浮動差價
// 跟著光點跑 → 出場爆發 → 差價帶與括號展開 → 毛差價扣費稅跳到淨損益。
// 紅＝獲利、綠＝虧損（台股慣例，與全站一致）。捲到看得見才自動播，
// 可重播；開了「減少動畫」或系統偏好減少動畫時直接顯示最終結果。
function animPhase(t: number, a: number, b: number): number {
  return clamp((t - a) / (b - a), 0, 1);
}
function easeOutCubic(x: number): number {
  return 1 - Math.pow(1 - x, 3);
}
function easeInOut(x: number): number {
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}
function easeOutBack(x: number): number {
  const c = 1.70158;
  const u = x - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
}
function fmtDiffPrice(p: number): string {
  return `${p >= 0 ? "+" : "−"}${fmtPrice(Math.abs(p))}`;
}
function svgTextWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) w += (ch.codePointAt(0) ?? 0) > 255 ? fontSize : fontSize * 0.58;
  return w;
}

// 復盤動畫風格（批次 B 商店）：只換底色與路徑線條，紅漲綠跌語意不變。
const REPLAY_STYLES: Record<
  string,
  { label: string; bg: string; path: string; pathGlow: string; dashed?: boolean }
> = {
  "replay-neon": {
    label: "霓虹風",
    bg: "#070b16",
    path: "#22d3ee",
    pathGlow: "rgba(34,211,238,0.35)",
  },
  "replay-paper": {
    label: "手繪風",
    bg: "#faf3e3",
    path: "#b45309",
    pathGlow: "rgba(180,83,9,0.25)",
    dashed: true,
  },
};

function SpreadAnimation({
  data,
  ep,
  styleKey,
}: {
  data: GameState;
  ep: Episode;
  styleKey?: string | null;
}) {
  const replayStyle = styleKey ? REPLAY_STYLES[styleKey] : undefined;
  const rootRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const playedRef = useRef(false);
  const [t, setT] = useState(0);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");

  const long = ep.direction > 0;
  const entryLots = ep.entries.reduce((s, f) => s + f.lots, 0);
  const exitLots = ep.exits.reduce((s, f) => s + f.lots, 0);
  const entryAvg = entryLots > 0 ? ep.entries.reduce((s, f) => s + f.price * f.lots, 0) / entryLots : 0;
  const exitAvg = exitLots > 0 ? ep.exits.reduce((s, f) => s + f.price * f.lots, 0) / exitLots : 0;
  const lots = Math.max(1, ep.lotsTotal);
  const diffPerShare = ep.direction * (exitAvg - entryAvg);
  const diffPct = entryAvg > 0 ? (diffPerShare / entryAvg) * 100 : 0;
  const net = ep.cashflow;
  const feesTax = Math.round(ep.fees + ep.tax);
  const gross = net + feesTax;
  const win = net > 0;
  const finalColor = net >= 0 ? UP : DOWN;
  const entryColor = long ? UP : DOWN; // 買紅、賣綠
  const exitColor = long ? DOWN : UP;
  const entryLabel = long ? (ep.entries.length > 1 ? "買入均價" : "買入價") : ep.entries.length > 1 ? "放空均價" : "放空價";
  const exitLabel = long ? (ep.exits.length > 1 ? "賣出均價" : "賣出價") : ep.exits.length > 1 ? "回補均價" : "回補價";
  const firstBar = ep.firstFillBar;
  const lastBar = ep.closedBar ?? ep.exits[ep.exits.length - 1]?.barIndex ?? firstBar;
  const heldBars = Math.max(0, lastBar - firstBar);

  const play = () => {
    playedRef.current = true;
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    const reduced =
      document.documentElement.classList.contains("reduce-motion") ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setT(1);
      return;
    }
    // 用計時器不用 requestAnimationFrame：頁面被遮住/切到背景時 rAF 會
    // 暫停，動畫會永遠停在起點；計時器至少會把動畫播完停在最終結果。
    const duration = 3800;
    const start = Date.now();
    let elapsed = 0;
    setT(0);
    timerRef.current = window.setInterval(() => {
      elapsed += 33;
      const p = clamp(Math.max(elapsed, Date.now() - start) / duration, 0, 1);
      setT(p);
      if (p >= 1 && timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }, 33);
  };
  const playRef = useRef(play);
  playRef.current = play;

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !playedRef.current) playRef.current();
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    // 備援：IO 沒觸發時，掛載後檢查一次是否已在畫面內（收合的 details
    // 高度為 0，不會誤觸；之後點開由 IO 觸發）。
    const fallback = window.setTimeout(() => {
      if (playedRef.current) return;
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 && rect.top < window.innerHeight && rect.bottom > 0) playRef.current();
    }, 500);
    return () => {
      io.disconnect();
      window.clearTimeout(fallback);
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, []);

  // --- geometry (viewBox 360×208) ---
  const W = 360;
  const H = 208;
  const x0 = 64;
  const x1 = 276;
  const bracketX = 322;
  const padTop = 32;
  const padBottom = 28;
  const plotH = H - padTop - padBottom;

  const pathPrices: { bar: number; price: number }[] = [{ bar: firstBar, price: entryAvg }];
  for (let i = firstBar; i <= lastBar && i < data.candles.length; i++) {
    const c = data.candles[i];
    if (c) pathPrices.push({ bar: i, price: c.close });
  }
  pathPrices.push({ bar: lastBar, price: exitAvg });
  const span = Math.max(1, lastBar - firstBar);
  let lo = Math.min(entryAvg, exitAvg, ...pathPrices.map((p) => p.price));
  let hi = Math.max(entryAvg, exitAvg, ...pathPrices.map((p) => p.price));
  const rawRange = Math.max(hi - lo, entryAvg * 0.01, 0.01);
  lo -= rawRange * 0.2;
  hi += rawRange * 0.2;
  const y = (p: number) => padTop + ((hi - p) / (hi - lo)) * plotH;
  const points = pathPrices.map((p, i) => ({
    x: i === 0 ? x0 : i === pathPrices.length - 1 ? x1 : x0 + ((p.bar - firstBar) / span) * (x1 - x0),
    y: y(p.price),
    price: p.price,
  }));
  const yEntry = y(entryAvg);
  const yExit = y(exitAvg);

  // --- animation phases ---
  const entryP = animPhase(t, 0, 0.14);
  const pathP = easeInOut(animPhase(t, 0.12, 0.62));
  const exitP = animPhase(t, 0.62, 0.74);
  const ringP = animPhase(t, 0.64, 0.9);
  const particleP = animPhase(t, 0.66, 0.95);
  const bandP = easeOutCubic(animPhase(t, 0.7, 0.87));
  const diffShown = diffPerShare * easeOutCubic(animPhase(t, 0.72, 0.92));
  const countP = easeOutCubic(animPhase(t, 0.8, 1));
  const stampP = animPhase(t, 0.86, 1);

  // Partial price path + travelling dot (by arc length).
  const segLens = points.slice(1).map((p, i) => {
    const prev = points[i] ?? p;
    return Math.hypot(p.x - prev.x, p.y - prev.y);
  });
  const totalLen = segLens.reduce((s, v) => s + v, 0);
  let remain = totalLen * pathP;
  const partial: { x: number; y: number }[] = [{ x: x0, y: yEntry }];
  let dot = { x: x0, y: yEntry };
  let dotPrice = entryAvg;
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const prev = points[i - 1];
    if (!p || !prev) continue;
    const seg = segLens[i - 1] ?? 0;
    if (remain >= seg) {
      partial.push({ x: p.x, y: p.y });
      dot = { x: p.x, y: p.y };
      dotPrice = p.price;
      remain -= seg;
    } else {
      const f = seg > 0 ? remain / seg : 0;
      dot = { x: prev.x + (p.x - prev.x) * f, y: prev.y + (p.y - prev.y) * f };
      dotPrice = prev.price + (p.price - prev.price) * f;
      partial.push(dot);
      break;
    }
  }
  if (pathP >= 1) {
    dot = { x: x1, y: yExit };
    dotPrice = exitAvg;
  }
  const areaPts = [...partial, { x: dot.x, y: yEntry }, { x: x0, y: yEntry }]
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  const curDiff = ep.direction * (dotPrice - entryAvg);
  const floatOpacity =
    t > 0.14 && t < 0.7 ? Math.min(1, animPhase(t, 0.14, 0.2)) * (1 - animPhase(t, 0.64, 0.7)) : 0;

  const bandY = yEntry + (yExit - yEntry) * bandP;
  const shake =
    !win && t > 0.84 && t < 0.98 ? Math.sin(((t - 0.84) / 0.14) * Math.PI * 4) * 3 * (1 - (t - 0.84) / 0.14) : 0;

  const entryFill = ep.entries[0];
  const exitFill = ep.exits[ep.exits.length - 1];
  const timeLabel = (f: typeof entryFill) =>
    !f ? "" : data.mode !== "intraday" && !f.time.includes("/") ? `第${f.barIndex + 1}根` : f.time;

  const renderTag = (cx: number, cy: number, text: string, color: string, p: number) => {
    const w = svgTextWidth(text, 12) + 18;
    const x = clamp(cx - w / 2, 4, W - w - 4);
    const yy = clamp(cy, 13, H - 13);
    const s = Math.max(0.01, easeOutBack(p));
    return (
      <g opacity={p > 0 ? 1 : 0} transform={`translate(${x + w / 2} ${yy}) scale(${s}) translate(${-(x + w / 2)} ${-yy})`}>
        <rect x={x} y={yy - 11} width={w} height={22} rx={11} fill={color} />
        <text x={x + w / 2} y={yy + 0.5} textAnchor="middle" dominantBaseline="middle" fontSize={12} fontWeight={800} fill="#ffffff">
          {text}
        </text>
      </g>
    );
  };

  const particles = Array.from({ length: 20 }, (_, i) => {
    const angle = (i / 20) * Math.PI * 2 + (i % 5) * 0.37;
    const dist = 36 + ((i * 29) % 48);
    const e = easeOutCubic(particleP);
    return {
      x: x1 + Math.cos(angle) * dist * e,
      y: yExit + Math.sin(angle) * dist * e + (win ? -18 : 34) * particleP * particleP,
      r: 2 + (i % 3),
      color: [finalColor, AMBER, entryColor, exitColor][i % 4] ?? AMBER,
      opacity: particleP > 0 ? (1 - particleP) * 0.95 : 0,
    };
  });

  const floatText = `${fmtDiffPrice(curDiff)}元`;
  const floatW = svgTextWidth(floatText, 11) + 14;
  const floatX = clamp(dot.x - floatW / 2, 4, W - floatW - 4);
  const floatY = dot.y > 52 ? dot.y - 30 : dot.y + 30;
  const diffText = `${fmtDiffPrice(diffShown)}元`;
  const diffW = svgTextWidth(diffText, 12) + 16;
  const diffX = clamp(bracketX - diffW / 2, 4, W - diffW - 4);
  const diffY = clamp((yEntry + bandY) / 2, 13, H - 13);

  return (
    <div
      ref={rootRef}
      className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3 py-3"
      style={{
        background: replayStyle?.bg,
        color: replayStyle?.bg === "#070b16" ? "#e8ecf1" : undefined,
        boxShadow: stampP > 0 ? `0 0 0 2px ${finalColor}55, 0 0 26px ${finalColor}30` : undefined,
      }}
      aria-label={`買賣差價動畫：${entryLabel} ${fmtPrice(entryAvg)} 元，${exitLabel} ${fmtPrice(exitAvg)} 元，每股差價 ${fmtDiffPrice(diffPerShare)} 元（${diffPct >= 0 ? "+" : "−"}${Math.abs(diffPct).toFixed(2)}%），${lots} 張，毛差價 ${fmtSigned(gross)} 元，扣費稅 ${fmtInt(feesTax)} 元，淨損益 ${fmtSigned(net)} 元`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-black">
          買賣差價動畫{replayStyle ? `・${replayStyle.label}` : ""}
          <span className="num ml-2 text-[12px] font-bold text-[var(--dim)]">
            {long ? "▲做多" : "▼放空"} {lots} 張・持有 {heldBars} 根
          </span>
        </p>
        <button
          type="button"
          onClick={play}
          aria-label={`重播第${ep.id}筆買賣差價動畫`}
          className="min-h-11 shrink-0 rounded-full bg-[var(--surface-alt)] px-4 text-sm font-black"
        >
          ▶ 重播
        </button>
      </div>

      <div style={{ transform: shake !== 0 ? `translateX(${shake.toFixed(1)}px)` : undefined }}>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" aria-hidden="true">
          <defs>
            <clipPath id={`${uid}-profit`}>
              {long ? <rect x={0} y={0} width={W} height={yEntry} /> : <rect x={0} y={yEntry} width={W} height={H - yEntry} />}
            </clipPath>
            <clipPath id={`${uid}-loss`}>
              {long ? <rect x={0} y={yEntry} width={W} height={H - yEntry} /> : <rect x={0} y={0} width={W} height={yEntry} />}
            </clipPath>
          </defs>

          {/* 差價帶：進場價與出場價之間整片上色 */}
          {bandP > 0 && (
            <rect
              x={x0}
              y={Math.min(yEntry, bandY)}
              width={bracketX - x0}
              height={Math.max(1.5, Math.abs(bandY - yEntry))}
              fill={finalColor}
              opacity={0.14 * bandP}
            />
          )}

          {/* 價格路徑與進場價之間的面積：獲利區紅、虧損區綠 */}
          {pathP > 0 && (
            <>
              <polygon points={areaPts} fill={UP} opacity={0.2} clipPath={`url(#${uid}-profit)`} />
              <polygon points={areaPts} fill={DOWN} opacity={0.2} clipPath={`url(#${uid}-loss)`} />
            </>
          )}

          {/* 進場 / 出場價水平線 */}
          {entryP > 0 && (
            <line x1={x0} x2={x0 + (bracketX - x0) * easeOutCubic(entryP)} y1={yEntry} y2={yEntry} stroke={entryColor} strokeWidth={1.6} strokeDasharray="6 4" opacity={0.85} />
          )}
          {exitP > 0 && (
            <line
              x1={x1 - (x1 - x0) * easeOutCubic(exitP)}
              x2={x1 + (bracketX - x1) * easeOutCubic(exitP)}
              y1={yExit}
              y2={yExit}
              stroke={exitColor}
              strokeWidth={1.6}
              strokeDasharray="6 4"
              opacity={0.85}
            />
          )}

          {/* 真實價格路徑 + 光點 */}
          {pathP > 0 && (
            <>
              <polyline points={partial.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")} fill="none" stroke={replayStyle?.path ?? AMBER} strokeWidth={7} strokeLinejoin="round" strokeLinecap="round" opacity={0.22} />
              <polyline points={partial.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")} fill="none" stroke={replayStyle?.path ?? AMBER} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={replayStyle?.dashed ? "7 4" : undefined} />
              {t < 0.7 && <circle cx={dot.x} cy={dot.y} r={11} fill="none" stroke={AMBER} strokeWidth={1.6} opacity={0.55} />}
              {t < 0.7 && <circle cx={dot.x} cy={dot.y} r={5.5} fill="#ffffff" stroke={AMBER} strokeWidth={2.5} />}
            </>
          )}

          {/* 浮動差價（跟著光點） */}
          {floatOpacity > 0 && (
            <g opacity={floatOpacity}>
              <rect x={floatX} y={floatY - 10} width={floatW} height={20} rx={10} fill={curDiff >= 0 ? UP : DOWN} />
              <text x={floatX + floatW / 2} y={floatY + 0.5} textAnchor="middle" dominantBaseline="middle" fontSize={11} fontWeight={800} fill="#ffffff">
                {floatText}
              </text>
            </g>
          )}

          {/* 出場爆發：光圈 + 粒子 */}
          {ringP > 0 && ringP < 1 && (
            <>
              <circle cx={x1} cy={yExit} r={10 + 30 * easeOutCubic(ringP)} fill="none" stroke={finalColor} strokeWidth={2.5} opacity={(1 - ringP) * 0.75} />
              <circle cx={x1} cy={yExit} r={6 + 18 * easeOutCubic(ringP)} fill="none" stroke={AMBER} strokeWidth={2} opacity={(1 - ringP) * 0.6} />
            </>
          )}
          {particles.map((p, i) =>
            p.opacity > 0 ? <circle key={i} cx={p.x} cy={p.y} r={p.r} fill={p.color} opacity={p.opacity} /> : null,
          )}

          {/* 進場點（落下） */}
          {entryP > 0 && (
            <g
              transform={`translate(${x0} ${yEntry - 30 * (1 - easeOutCubic(entryP))}) scale(${Math.max(0.01, easeOutBack(entryP))})`}
            >
              <polygon points={long ? "0,11 -7,21 7,21" : "0,-11 -7,-21 7,-21"} fill={entryColor} />
              <circle r={6.5} fill={entryColor} stroke="#ffffff" strokeWidth={2} />
            </g>
          )}
          {/* 出場點（彈出） */}
          {exitP > 0 && (
            <g transform={`translate(${x1} ${yExit}) scale(${Math.max(0.01, easeOutBack(exitP))})`}>
              <polygon points={long ? "0,-11 -7,-21 7,-21" : "0,11 -7,21 7,21"} fill={exitColor} />
              <circle r={6.5} fill={exitColor} stroke="#ffffff" strokeWidth={2} />
            </g>
          )}

          {/* 差價括號 */}
          {bandP > 0 && (
            <g stroke={finalColor} strokeWidth={2.2} opacity={bandP}>
              <line x1={bracketX} x2={bracketX} y1={yEntry} y2={bandY} />
              <line x1={bracketX - 7} x2={bracketX + 7} y1={yEntry} y2={yEntry} />
              <line x1={bracketX - 7} x2={bracketX + 7} y1={bandY} y2={bandY} />
            </g>
          )}
          {bandP > 0.25 && (
            <g opacity={animPhase(bandP, 0.25, 0.6)}>
              <rect x={diffX} y={diffY - 11} width={diffW} height={22} rx={11} fill={finalColor} />
              <text x={diffX + diffW / 2} y={diffY + 0.5} textAnchor="middle" dominantBaseline="middle" fontSize={12} fontWeight={900} fill="#ffffff">
                {diffText}
              </text>
            </g>
          )}

          {renderTag(x0, yEntry + (yExit < yEntry ? 26 : -26), `${entryLabel} ${fmtPrice(entryAvg)}`, entryColor, entryP)}
          {renderTag(x1, yExit + (yExit < yEntry ? -26 : 26), `${exitLabel} ${fmtPrice(exitAvg)}`, exitColor, exitP)}

          <text x={x0} y={H - 6} textAnchor="middle" fontSize={10} fill={DIM}>
            {timeLabel(entryFill)}
          </text>
          <text x={x1} y={H - 6} textAnchor="middle" fontSize={10} fill={DIM}>
            {timeLabel(exitFill)}
          </text>
        </svg>
      </div>

      {/* 毛差價 − 費稅 ＝ 淨損益（跳數字） */}
      <div className="num mt-1 grid grid-cols-3 items-end gap-2 text-center">
        <div>
          <p className="text-[11px] font-bold text-[var(--dim)]">毛差價</p>
          <p className="text-lg font-black leading-tight" style={{ color: finalColor }}>
            {fmtSigned(gross * countP)}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-bold text-[var(--dim)]">− 費稅</p>
          <p className="text-lg font-black leading-tight text-[var(--dim)]">−{fmtInt(feesTax * countP)}</p>
        </div>
        <div className="relative">
          <p className="text-[11px] font-bold text-[var(--dim)]">＝ 淨損益</p>
          <p
            className="text-[22px] font-black leading-tight"
            style={{ color: finalColor, transform: `scale(${1 + 0.16 * Math.sin(stampP * Math.PI)})` }}
          >
            {fmtSigned(net * countP)}
          </p>
          {stampP > 0 && (
            <span
              className="absolute -top-3 right-0 rounded-md px-2 py-0.5 text-[13px] font-black"
              style={{
                color: finalColor,
                border: `2.5px solid ${finalColor}`,
                transform: `rotate(-9deg) scale(${Math.max(0.01, easeOutBack(stampP))})`,
                background: "var(--bg)",
              }}
            >
              {net > 0 ? "獲利" : net < 0 ? "虧損" : "打平"}
            </span>
          )}
        </div>
      </div>
      <p className="num mt-1.5 text-center text-[12px] text-[var(--dim)]">
        每股差價 {fmtDiffPrice(diffPerShare)} 元（{diffPct >= 0 ? "+" : "−"}
        {Math.abs(diffPct).toFixed(2)}%）× {lots} 張 × 1,000 股 − 費稅 {fmtInt(feesTax)} ＝ 淨損益 {fmtSigned(net)} 元
      </p>
    </div>
  );
}

function EpisodeReview({ data, ep, defaultOpen, indicators, series, onOpen }: { data: GameState; ep: Episode; defaultOpen?: boolean; indicators: IndicatorSettings; series: IndicatorSeries | null; onOpen?: () => void }) {
  const shop = useQuery({ queryKey: ["shop"], queryFn: () => api.getShop({}) });
  const replayStyleKey =
    shop.data?.items.find((i) => i.slot === "replay" && i.equipped)?.visual ?? null;
  const review = ep.review;
  if (!review) return null;
  const start = Math.max(0, ep.snapshot.barIndex - 25);
  const end = Math.min(data.revealed, (ep.closedBar ?? ep.snapshot.barIndex) + 7);
  const visible = Math.max(12, end - start);
  const markers = [...ep.entries, ...ep.exits].map((f) => ({
    barIndex: f.barIndex,
    price: f.price,
    side: f.side,
    kind: f.kind,
  }));
  return (
    <details
      open={defaultOpen}
      className="rounded-2xl bg-[var(--surface)] px-4 py-3"
      onToggle={(e) => {
        if ((e.target as HTMLDetailsElement).open) onOpen?.();
      }}
    >
      <summary className="cursor-pointer list-none">
        <span className="flex items-center justify-between gap-2">
          <span className="text-sm font-black">
            第{ep.id}筆・{ep.direction > 0 ? "▲做多" : "▼放空"}・{ep.reason}・{ep.emotion}
            <span className="ml-2 font-bold" style={{ color: ep.cashflow >= 0 ? UP : DOWN }}>
              {fmtSigned(ep.cashflow)}
            </span>
          </span>
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-black"
            style={{
              background: review.scoreTotal >= 80 ? "#123524" : review.scoreTotal >= 60 ? "#3d2b10" : "#3d1620",
              color: review.scoreTotal >= 80 ? "#4ade80" : review.scoreTotal >= 60 ? AMBER : "#f87171",
              border: `2px solid ${review.scoreTotal >= 80 ? DOWN : review.scoreTotal >= 60 ? AMBER : UP}`,
            }}
            aria-label={`檢討評分 ${review.scoreTotal} 分，${review.grade} 級`}
          >
            {review.grade}
          </span>
        </span>
        <span className="num mt-0.5 block text-[12px] text-[var(--dim)]">
          檢討 {review.scoreTotal}/100 分（與賺賠分開看）・點開看差價動畫與說明
        </span>
      </summary>

      <div className="mt-3 space-y-3 text-[13px] leading-relaxed">
        <SpreadAnimation data={data} ep={ep} styleKey={replayStyleKey} />
        <div className="relative h-44 w-full overflow-hidden rounded-xl bg-[var(--bg)]">
          <Chart
            candles={data.candles}
            startIdx={start}
            visible={visible}
            revealed={data.revealed}
            mode={data.mode}
            supports={ep.snapshot.support !== null ? [{ price: ep.snapshot.support, touches: 2 }] : []}
            resistances={ep.snapshot.resistance !== null ? [{ price: ep.snapshot.resistance, touches: 2 }] : []}
            burstIndices={data.signals.burstIndices}
            markers={markers}
            stopPrice={ep.stopPrice}
            indicators={indicators}
            series={series}
            selectedIdx={null}
            interactive={false}
          />
        </div>
        <p className="text-[11px] text-[var(--dim)]">
          圖上標記：支撐/壓力（進場當下）、爆量K（黃點）、進出場點（▲買 ▼賣）、停損線（黃虛線）。
        </p>
        <div className="space-y-1.5">
          <ScoreBar label="進場位置" score={review.scoreEntry} max={30} />
          <ScoreBar label="停損設定" score={review.scoreStop} max={25} />
          <ScoreBar label="風報比" score={review.scoreRR} max={20} />
          <ScoreBar label="出場紀律" score={review.scoreExit} max={25} />
        </div>
        <p>
          <strong>結果：</strong>
          {review.result}
        </p>
        {review.errorTags.length > 0 && (
          <p className="flex flex-wrap gap-1.5" aria-label={`錯誤標籤：${review.errorTags.join("、")}`}>
            {review.errorTags.map((t) => (
              <span key={t} className="rounded-full px-2.5 py-1 text-[11px] font-black" style={{ background: "#3d1620", color: "#f87171" }}>
                {t}
              </span>
            ))}
          </p>
        )}
        <p>
          <strong>原因（進場當下數字）：</strong>
          {review.reasonText}
        </p>
        <div>
          <p className="font-bold" style={{ color: "#4ade80" }}>做對的事</p>
          <ul className="list-disc pl-5">
            {review.didRight.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
        <div>
          <p className="font-bold" style={{ color: "#f87171" }}>做錯的事</p>
          <ul className="list-disc pl-5">
            {review.didWrong.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
        <div>
          <p className="font-bold" style={{ color: AMBER }}>下次怎麼做</p>
          <ul className="list-disc pl-5">
            {review.nextTime.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </div>
    </details>
  );
}

function ReviewsPanel({ data, indicators, series }: { data: GameState; indicators: IndicatorSettings; series: IndicatorSeries | null }) {
  const closed = data.episodes.filter((e) => e.review);
  if (closed.length === 0) {
    return (
      <p className="rounded-2xl bg-[var(--surface)] px-4 py-6 text-center text-sm text-[var(--dim)]">
        還沒有完成的交易。完成一筆（進場到出場）後，這裡會出現檢討與評分。
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {[...closed].reverse().map((ep, i) => (
        <EpisodeReview key={ep.id} data={data} ep={ep} defaultOpen={i === 0} indicators={indicators} series={series} />
      ))}
    </div>
  );
}

function EquityCurve({ curve }: { curve: number[] }) {
  if (curve.length < 2) return null;
  const w = 320;
  const h = 90;
  const lo = Math.min(...curve, CAPITAL);
  const hi = Math.max(...curve, CAPITAL);
  const range = Math.max(1, hi - lo);
  const pts = curve
    .map((v, i) => `${((i / (curve.length - 1)) * w).toFixed(1)},${(h - 6 - ((v - lo) / range) * (h - 12)).toFixed(1)}`)
    .join(" ");
  const baseY = h - 6 - ((CAPITAL - lo) / range) * (h - 12);
  const final = curve[curve.length - 1] ?? CAPITAL;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="資金曲線">
      <line x1={0} x2={w} y1={baseY} y2={baseY} stroke={DIM} strokeDasharray="4 4" strokeWidth={1} />
      <polyline points={pts} fill="none" stroke={final >= CAPITAL ? UP : DOWN} strokeWidth={2.5} strokeLinejoin="round" />
    </svg>
  );
}

// 本局 K錢收入明細：逐行 +N、未領到顯示原因、總額飄字。
// K錢只看紀律與學習，賺賠金額不影響數量。
function KMoneyDetailSection({
  data,
  detail,
  reviewOpened,
}: {
  data: GameState;
  detail: KmoneyDetail;
  reviewOpened: boolean;
}) {
  const queryClient = useQueryClient();
  const [claimMessage, setClaimMessage] = useState("");
  const claim = useMutation({
    mutationFn: () => api.claimReviewReward({ gameId: data.gameId }),
    onSuccess: (res) => {
      setClaimMessage(res.message);
      void queryClient.invalidateQueries({ queryKey: ["kmoney"] });
      void queryClient.invalidateQueries({ queryKey: ["game", data.gameId] });
    },
    onError: (e) => setClaimMessage(e.message),
  });
  const lineDelay = (i: number) => ({ animationDelay: `${Math.min(i * 90, 540)}ms` });
  return (
    <section
      className="rounded-2xl bg-[var(--surface)] px-4 py-3"
      aria-label={`本局 K錢收入合計 ${detail.total}，餘額 ${detail.balanceAfter}，今日已獲得 ${detail.todayEarned} / ${detail.dailyCap}`}
    >
      <p className="flex flex-wrap items-center gap-x-2 text-sm font-black">
        <KMoneyIcon size={20} />
        本局 K錢收入
        <span className="num ml-auto text-[12px] font-semibold text-[var(--dim)]">
          K錢 {fmtInt(detail.balanceAfter)}
        </span>
      </p>
      <div className="num mt-2 space-y-1.5 text-sm">
        {detail.lines.map((line, i) => (
          <p key={line.key} className="kmoney-line-in flex items-baseline justify-between gap-2" style={lineDelay(i)}>
            <span>
              {line.label}
              {line.note && <span className="block text-[11px] text-[var(--dim)]">{line.note}</span>}
            </span>
            <span className="font-black" style={{ color: line.amount > 0 ? "#b8860b" : "var(--dim)" }}>
              +{line.amount}
            </span>
          </p>
        ))}
        {detail.missed.map((m, i) => (
          <p
            key={m.key}
            className="kmoney-line-in text-[12px] leading-relaxed text-[var(--dim)]"
            style={lineDelay(detail.lines.length + i)}
          >
            {m.reason}
          </p>
        ))}
        <p
          className="kmoney-total-float flex items-baseline justify-between border-t border-[var(--border)] pt-2 font-black"
          style={{ animationDelay: `${Math.min((detail.lines.length + detail.missed.length) * 90, 620)}ms` }}
        >
          <span>本局合計</span>
          <span style={{ color: "#b8860b" }}>+{detail.total}</span>
        </p>
        <p className="text-[12px] text-[var(--dim)]">
          今日已獲得 {detail.todayEarned} / {detail.dailyCap}
          {detail.capped &&
            `・今日 K錢已達上限 ${detail.dailyCap}，明天再來。今天的練習仍會記入你的成長統計`}
        </p>
      </div>
      {detail.reviewClaimable && !detail.reviewClaimed && (
        <div className="mt-3">
          <button
            type="button"
            disabled={!reviewOpened || claim.isPending}
            onClick={() => claim.mutate()}
            aria-label={
              reviewOpened
                ? `領取復盤看完獎勵 ${detail.reviewAmount} K錢`
                : "先點開下方任一筆檢討看完差價動畫與檢討內容，才能領復盤獎勵"
            }
            className="min-h-11 w-full rounded-xl bg-[var(--surface-alt)] px-3 text-sm font-black text-[var(--accent)] disabled:opacity-50"
          >
            {claim.isPending
              ? "領取中…"
              : reviewOpened
                ? `復盤看完了，領 +${detail.reviewAmount} K錢`
                : `點開下方檢討看完動畫與內容，領復盤 +${detail.reviewAmount} K錢`}
          </button>
        </div>
      )}
      {claimMessage && (
        <p className="mt-2 text-center text-[13px] font-bold" role="status">
          {claimMessage}
        </p>
      )}
      {detail.streakSaveUsed && (
        <p className="mt-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-[13px] font-bold" role="status">
          連勝保護券已自動使用：這局虧損不中斷你的連勝顯示（不影響成就與排行榜成績）。
        </p>
      )}
      <p className="mt-2 text-[11px] leading-relaxed text-[var(--dim)]">
        K錢只獎勵紀律與學習：賠錢的局，只要做到停損與節制，一樣拿得到。K錢不影響排行榜，也不能換成模擬本金。
      </p>
    </section>
  );
}

// 引導第 2 局：特別說明停損位置為什麼得到這個分數（依檢討評分定義）。
function GuidedRound2Note({ data }: { data: GameState }) {
  const closed = data.episodes.filter((e) => e.review);
  return (
    <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed" aria-label="引導第2局停損分數說明">
      <h3 className="font-black">為什麼你的停損位置得到這個分數</h3>
      {closed.length === 0 ? (
        <p className="mt-1 text-[var(--dim)]">
          這局沒有完成交易，所以沒有停損分數。下一局試著買進並自己決定停損價，再回來看這段說明。
        </p>
      ) : (
        <>
          <p className="mt-1 text-[var(--dim)]">
            停損分滿分 25 分，看三件事：有沒有設、距離進場價合不合理（波段約 5%–12% 最好，太近容易被正常波動掃出場，太遠一次錯誤虧太多）、
            有沒有放在支撐下方（做多時跌破支撐才出場，位置有依據）。
          </p>
          <ul className="num mt-2 space-y-1.5">
            {closed.map((ep) => {
              const dist =
                ep.stopPrice !== null && ep.decisionClose > 0
                  ? (Math.abs(ep.decisionClose - ep.stopPrice) / ep.decisionClose) * 100
                  : null;
              return (
                <li key={ep.id} className="flex items-baseline justify-between gap-2">
                  <span>
                    第{ep.id}筆：{ep.stopPrice === null ? "沒設停損" : `停損 ${fmtPrice(ep.stopPrice)}，距進場 ${dist?.toFixed(1)}%`}
                  </span>
                  <span className="font-black">停損分 {ep.review?.scoreStop}/25</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[var(--dim)]">
            逐筆的做對/做錯細節在下方檢討裡。記住：停損是進場前就決定的「認錯價」，不是跌了才想的。
          </p>
        </>
      )}
    </section>
  );
}

// 引導第 3 局：指出最常犯的一個錯誤並給一句改善建議。
function GuidedRound3Note({ data }: { data: GameState }) {
  const closed = data.episodes.filter((e) => e.review);
  const counts = new Map<string, number>();
  for (const ep of closed) {
    for (const tag of ep.review?.errorTags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    for (const m of ep.review?.mistakes ?? []) counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const advice: Record<string, string> = {
    追高: "下次高檔區（區間 80% 以上）不追買，等回測支撐或帶量突破成立再進場。",
    沒停損: "下次每筆進場都先決定認錯價，放寬停損等於沒有停損。",
    凹單: "下次停損到了就出場，不攤平、不把小虧凹成大虧。",
    過度交易: "下次先寫好進場條件，訊號沒成立就抱現金，交易筆數少一點。",
    停損太近: "下次停損至少留 5%–8% 空間，或放在支撐/壓力外側。",
    停損太遠: "下次停損拉近一點，或用張數控制單筆風險。",
    風報比不足: "下次進場前先算：到壓力/支撐的空間至少要是停損距離的 1.5 倍。",
    高檔追買: "下次高檔不追，等回測或突破成立。",
    虧損加碼: "下次不攤平：虧損加碼前先問自己訊號還在不在。",
    出場紀律: "下次出場照計畫：停損到就走，沒到就讓計畫走完。",
    出場太早: "下次讓計畫走完，別進場沒幾根就先跑。",
  };
  return (
    <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed" aria-label="引導第3局最常犯的錯誤">
      <h3 className="font-black">你最常犯的一個錯誤</h3>
      {closed.length === 0 ? (
        <p className="mt-1 text-[var(--dim)]">
          這局沒有完成交易。抱現金也是一種選擇，但完成交易才有檢討可以學。
        </p>
      ) : top ? (
        <p className="mt-1">
          這局最常出現的是「<strong style={{ color: "#f87171" }}>{top[0]}</strong>」（{top[1]} 次）。
          {advice[top[0]] ?? "下一局只改這一個毛病就好，其他先不動。"}
        </p>
      ) : (
        <p className="mt-1 text-[var(--dim)]">
          這局沒有記錄到明顯錯誤，紀律很好。保持這個流程，下一局一樣先看訊號、算風報比、設好停損。
        </p>
      )}
      <p className="mt-2 text-[var(--dim)]">
        引導關到這裡結束。之後每天完成一局、做到停損與節制、看完復盤，都能領 K錢。
      </p>
    </section>
  );
}

function SettlementPanel({
  data,
  profile,
  indicators,
  series,
  onNewGame,
  onOpenLeaderboard,
}: {
  data: GameState;
  profile: Profile | undefined;
  indicators: IndicatorSettings;
  series: IndicatorSeries | null;
  onNewGame: () => void;
  onOpenLeaderboard: () => void;
}) {
  const s = data.summary;
  const closed = data.episodes.filter((e) => e.review);
  const [reviewOpened, setReviewOpened] = useState(false);
  const confetti = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        left: (i * 37) % 100,
        delay: (i % 12) * 0.18,
        color: [UP, DOWN, AMBER, "#3b82f6"][i % 4],
        rotate: (i * 53) % 360,
      })),
    [],
  );
  return (
    <div className="relative space-y-3">
      {s.totalPnl > 0 && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-64 overflow-hidden" aria-hidden="true">
          {confetti.map((c, i) => (
            <span
              key={i}
              className="confetti-piece"
              style={{
                left: `${c.left}%`,
                background: c.color,
                animationDelay: `${c.delay}s`,
                transform: `rotate(${c.rotate}deg)`,
              }}
            />
          ))}
        </div>
      )}

      <section className="rounded-3xl bg-[var(--surface)] px-5 py-5 text-center">
        <p className="text-sm text-[var(--dim)]">
          {data.practicePack
            ? `練習行情包「${data.practicePack}」結束・本局盤型（不計排行榜與戰績）`
            : data.mode === "intraday"
              ? "當沖衝刺結束・本局盤型"
              : data.mode === "real"
                ? "真實歷史結束・這段是"
                : "波段長征結束・本局盤型"}
        </p>
        <p className="mt-1 text-3xl font-black" style={{ color: AMBER }}>
          {data.patternLabel ?? "—"}
        </p>
        {data.sourceDetail && (
          <p className="num mt-1 text-[13px] text-[var(--dim)]">{data.sourceDetail}</p>
        )}
        <div className="mt-3 flex items-center justify-center gap-4">
          <div
            className="flex h-20 w-20 items-center justify-center rounded-full text-4xl font-black"
            style={{
              border: `4px solid ${s.avgScore !== null && s.avgScore >= 80 ? DOWN : s.avgScore !== null && s.avgScore >= 60 ? AMBER : UP}`,
              color: s.avgScore !== null && s.avgScore >= 80 ? "#4ade80" : s.avgScore !== null && s.avgScore >= 60 ? AMBER : "#f87171",
              background: "var(--bg)",
            }}
            aria-label={`本局評級 ${s.grade}`}
          >
            {s.grade}
          </div>
          <div className="text-left">
            <p className="num text-2xl font-black" style={{ color: s.totalPnl >= 0 ? UP : DOWN }}>
              {fmtSigned(s.totalPnl)}
            </p>
            <p className="num text-[13px] text-[var(--dim)]">
              總資金 NT${fmtInt(data.equity)}（{((s.totalPnl / CAPITAL) * 100).toFixed(2)}%）
            </p>
            <p className="num text-[13px] text-[var(--dim)]">
              平均檢討 {s.avgScore !== null ? `${s.avgScore.toFixed(0)} 分` : "未交易"}
              {data.practicePack ? "・練習局不計經驗" : `・經驗值 +${s.xpEarned}`}
            </p>
          </div>
        </div>
        <div className="mt-4">
          <EquityCurve curve={data.equityCurve} />
          <p className="text-[11px] text-[var(--dim)]">資金曲線（虛線＝本金100萬）</p>
        </div>
      </section>

      <section className="grid grid-cols-3 gap-2 text-center">
        <SummaryStat label="交易筆數" value={`${s.trades} 筆`} />
        <SummaryStat label="勝率" value={s.winRate !== null ? `${s.winRate.toFixed(0)}%` : "—"} />
        <SummaryStat label="賺賠比" value={s.payoffRatio !== null ? s.payoffRatio.toFixed(2) : "—"} />
        <SummaryStat label="平均獲利" value={s.avgWin !== null ? fmtInt(s.avgWin) : "—"} />
        <SummaryStat label="平均虧損" value={s.avgLoss !== null ? fmtInt(s.avgLoss) : "—"} />
        <SummaryStat label="手續費＋稅" value={fmtInt(s.feesTax)} />
        <SummaryStat
          label="最大回撤"
          value={`${fmtInt(s.maxDrawdown)}（${s.maxDrawdownPct.toFixed(1)}%）`}
        />
        <SummaryStat label="本局總損益" value={fmtSigned(s.totalPnl)} />
        <SummaryStat label="經驗值" value={`+${s.xpEarned}`} />
      </section>

      {profile && <CumulativePnl profile={profile} title="跨局累計（含本局）" />}

      {data.kmoneyDetail && (
        <KMoneyDetailSection data={data} detail={data.kmoneyDetail} reviewOpened={reviewOpened} />
      )}

      {data.guidedRound === 2 && <GuidedRound2Note data={data} />}
      {data.guidedRound === 3 && <GuidedRound3Note data={data} />}

      {profile?.rank != null && (
        <button
          type="button"
          onClick={onOpenLeaderboard}
          aria-label={`你目前在排行榜第 ${profile.rank} 名，共 ${profile.playerCount} 位玩家，點開看排行榜`}
          className="flex min-h-12 w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-2xl bg-[var(--surface)] px-4 py-2 text-left"
        >
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-black">
            <span>
              排行榜第 <span className="num text-lg" style={{ color: AMBER }}>{profile.rank}</span> 名
              <span className="ml-2 text-[12px] font-semibold text-[var(--dim)]">共 {profile.playerCount} 位玩家</span>
            </span>
            <PlayerBadges rank={profile.rank} equippedTitle={profile.equippedTitle} nameplateStyle={profile.nameplateStyle} fallbackLabel={profile.title} />
          </span>
          <span className="text-sm font-black text-[var(--accent)]">看排行榜 ›</span>
        </button>
      )}

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
        <h3 className="text-sm font-black">最常犯的錯誤</h3>
        {s.topMistakes.length > 0 ? (
          <ol className="mt-2 space-y-1.5 text-sm">
            {s.topMistakes.map((m, i) => (
              <li key={m.tag} className="flex justify-between">
                <span>
                  {i + 1}. {m.tag}
                </span>
                <span className="num font-bold" style={{ color: "#f87171" }}>
                  {m.count} 次
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-1 text-sm text-[var(--dim)]">
            {s.trades === 0 ? "這局沒有交易，抱現金也是一種選擇，但沒有檢討分數。" : "這局沒有記錄到明顯錯誤，紀律很好。"}
          </p>
        )}
      </section>

      {closed.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-black">交易紀錄與檢討</h3>
          {closed.map((ep) => (
            <EpisodeReview
              key={ep.id}
              data={data}
              ep={ep}
              indicators={indicators}
              series={series}
              onOpen={() => setReviewOpened(true)}
            />
          ))}
        </section>
      )}

      <ReportPanel data={data} />
      <button
        type="button"
        onClick={onNewGame}
        className="min-h-14 w-full rounded-2xl bg-[var(--accent)] text-lg font-black text-[var(--on-accent)]"
      >
        再來一局 ▶
      </button>
    </div>
  );
}

function SummaryStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-[var(--surface)] px-2 py-3">
      <p className="text-[11px] text-[var(--dim)]">{label}</p>
      <p className="num mt-0.5 break-words text-[13px] font-black leading-tight">{value}</p>
    </div>
  );
}

// ---------- 績效報告 / 持倉 / 設定 / 回測 / 復盤 / 模板 / 導覽 ----------
function DataLimitations() {
  return (
    <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-[13px] leading-relaxed text-[var(--dim)]">
      <h3 className="text-sm font-black text-[var(--text)]">資料限制（先講清楚，免得自欺）</h3>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        <li>存活者偏差：48 檔是現在還活著的大型股，已下市/衰敗的股票不在裡面，歷史報酬會偏好看。</li>
        <li>還原權息價：報酬含股利再投資，與當時實際成交價不同；早期價格比當時低。</li>
        <li>成交量為 Yahoo 數據，略低於證交所總量；量能上限（10%參與）是假設。</li>
        <li>滑價、漲跌停鎖住不成交、結算平倉都是模型假設，真實排隊成交可能更差。</li>
        <li>整張限制：高價股算出不到 1 張時最低買 1 張，可能超過單筆風險上限。</li>
        <li>未含融資利息、借券費、股利稅；當沖為模擬分K，僅供參考。</li>
        <li>過去績效不代表未來；樣本外與滾動測試就是用來戳破「參數調到剛好賺錢」的假象。</li>
      </ul>
    </section>
  );
}

function EquityDrawdownChart({ curve, drawdown, benchmark }: { curve: number[]; drawdown: number[]; benchmark: number[] | null }) {
  if (curve.length < 2) return <p className="text-sm text-[var(--dim)]">還沒有足夠資料畫曲線，先按幾根「下一根」。</p>;
  const w = 340;
  const eqH = 110;
  const ddH = 56;
  const all = [...curve, ...(benchmark ?? []), CAPITAL];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const range = Math.max(1, hi - lo);
  const x = (i: number, n: number) => (i / Math.max(1, n - 1)) * w;
  const yEq = (v: number) => eqH - 6 - ((v - lo) / range) * (eqH - 12);
  const pts = curve.map((v, i) => `${x(i, curve.length).toFixed(1)},${yEq(v).toFixed(1)}`).join(" ");
  const benchPts = benchmark
    ? benchmark.map((v, i) => `${x(i, benchmark.length).toFixed(1)},${yEq(v).toFixed(1)}`).join(" ")
    : null;
  const ddLo = Math.min(-1, ...drawdown);
  const yDd = (v: number) => 4 + (v / ddLo) * (ddH - 10);
  const ddPts = drawdown.map((v, i) => `${x(i, drawdown.length).toFixed(1)},${yDd(v).toFixed(1)}`).join(" ");
  const final = curve[curve.length - 1] ?? CAPITAL;
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${eqH + ddH + 18}`} className="w-full" role="img" aria-label="資金曲線與回撤曲線，共用時間軸">
        <line x1={0} x2={w} y1={yEq(CAPITAL)} y2={yEq(CAPITAL)} stroke={DIM} strokeDasharray="4 4" />
        {benchPts && <polyline points={benchPts} fill="none" stroke={DIM} strokeWidth={1.6} strokeDasharray="5 3" />}
        <polyline points={pts} fill="none" stroke={final >= CAPITAL ? UP : DOWN} strokeWidth={2.5} strokeLinejoin="round" />
        <text x={2} y={12} fill={DIM} fontSize={10}>資金曲線{benchmark ? "（虛線＝對照組）" : ""}</text>
        <g transform={`translate(0 ${eqH + 14})`}>
          <line x1={0} x2={w} y1={yDd(0)} y2={yDd(0)} stroke={DIM} strokeDasharray="4 4" />
          <polyline points={ddPts} fill="none" stroke={DOWN} strokeWidth={2} strokeLinejoin="round" />
          <text x={2} y={10} fill={DIM} fontSize={10}>回撤 %（同一時間軸）</text>
        </g>
      </svg>
    </div>
  );
}

function ReportPanel({ data }: { data: GameState }) {
  const s = data.summary;
  const pct = (v: number | null, digits = 2) =>
    v === null ? "—" : `${v >= 0 ? "▲ +" : "▼ −"}${Math.abs(v).toFixed(digits)}%`;
  return (
    <div className="space-y-3">
      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
        <h3 className="text-sm font-black">績效總覽</h3>
        <div className="mt-2 grid grid-cols-2 gap-2 text-center sm:grid-cols-3">
          <SummaryStat label="總報酬" value={pct(s.returnPct)} />
          <SummaryStat label="年化報酬" value={s.annualizedReturnPct === null ? "不適用（單日）" : pct(s.annualizedReturnPct, 1)} />
          <SummaryStat label="最大回撤" value={`${fmtInt(s.maxDrawdown)}（${s.maxDrawdownPct.toFixed(1)}%）`} />
          <SummaryStat label="勝率" value={s.winRate !== null ? `${s.winRate.toFixed(0)}%` : "—"} />
          <SummaryStat label="盈虧比" value={s.payoffRatio !== null ? s.payoffRatio.toFixed(2) : "—"} />
          <SummaryStat label="期望值/筆" value={s.expectancy !== null ? fmtSigned(s.expectancy) : "—"} />
          <SummaryStat label="夏普值" value={s.sharpe !== null ? s.sharpe.toFixed(2) : "—"} />
          <SummaryStat label="交易次數" value={`${s.trades} 筆`} />
          <SummaryStat label="平均持有" value={s.avgHoldDays !== null ? `${s.avgHoldDays.toFixed(1)} 天` : "—"} />
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-[var(--dim)]">
          <Term label="夏普值" explain="每承擔一分波動換到多少報酬，越高越穩；這裡無風險利率以 0 計。" />
          <Term label="最大回撤" explain="資金從最高點跌到最低點的幅度，是最痛的那一段。" />
          <Term label="期望值" explain="平均每筆賺/虧多少；勝率低但盈虧比高，期望值也可以是正的。" />
        </p>
      </section>

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
        <h3 className="text-sm font-black">和 {s.benchmarkLabel} 比較</h3>
        {s.benchmarkReturnPct === null ? (
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            盲測局中先不公布 0050 對照，避免由曲線猜出是哪段期間；結算後這裡會出現同期間 0050 買進持有報酬與超額報酬。
          </p>
        ) : (
          <dl className="num mt-2 space-y-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-[var(--dim)]">你的報酬</dt><dd className="font-black" style={{ color: s.returnPct >= 0 ? UP : DOWN }}>{pct(s.returnPct)}</dd></div>
            <div className="flex justify-between"><dt className="text-[var(--dim)]">{s.benchmarkLabel}</dt><dd className="font-black" style={{ color: s.benchmarkReturnPct >= 0 ? UP : DOWN }}>{pct(s.benchmarkReturnPct)}</dd></div>
            <div className="flex justify-between"><dt className="text-[var(--dim)]">超額報酬（你 − 對照）</dt><dd className="font-black" style={{ color: (s.excessReturnPct ?? 0) >= 0 ? UP : DOWN }}>{pct(s.excessReturnPct)}</dd></div>
          </dl>
        )}
        <div className="mt-3">
          <EquityDrawdownChart curve={data.equityCurve} drawdown={s.drawdownCurve} benchmark={data.benchmarkCurve} />
        </div>
      </section>

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
        <h3 className="text-sm font-black">每月報酬表</h3>
        {s.monthlyReturns.length === 0 ? (
          <p className="mt-1 text-sm text-[var(--dim)]">還沒有報酬資料，先推進幾根K線。</p>
        ) : (
          <table className="num mt-2 w-full text-sm">
            <thead>
              <tr className="text-left text-[12px] text-[var(--dim)]"><th className="py-1">期間</th><th className="py-1 text-right">報酬</th></tr>
            </thead>
            <tbody>
              {s.monthlyReturns.map((m) => (
                <tr key={m.label} className="border-t border-[var(--border)]">
                  <td className="py-1.5">{m.label}</td>
                  <td className="py-1.5 text-right font-bold" style={{ color: m.returnPct >= 0 ? UP : DOWN }}>
                    {m.returnPct >= 0 ? "▲ +" : "▼ −"}{Math.abs(m.returnPct).toFixed(2)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data.mode === "real" && !data.finished && (
          <p className="mt-1 text-[12px] text-[var(--dim)]">盲測局中以約 20 根分段，結算後改顯示真實月份。</p>
        )}
      </section>

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-[13px] leading-relaxed text-[var(--dim)]">
        <h3 className="text-sm font-black text-[var(--text)]">成交方法（防偷看未來）</h3>
        <p>訊號一律以當根收盤產生、次根開盤加滑價成交；程式有防偷看檢查，快照只能用決策根以前的資料。漲跌停 ±10% 鎖住當根不成交，成交量不足時限制可成交張數（10%參與上限）。</p>
      </section>
      <DataLimitations />
    </div>
  );
}

function PositionPanel({ data, onOrder }: { data: GameState; onOrder: (kind: OrderKind) => void }) {
  const pos = data.positionLots;
  const latest = data.candles[data.candles.length - 1];
  if (pos === 0) {
    return (
      <div className="space-y-3">
        <section className="rounded-2xl bg-[var(--surface)] px-4 py-6 text-center">
          <p className="font-black">目前空手</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            空手也是部位。等訊號成立（支撐/壓力/爆量）再進場，不要為了交易而交易。
          </p>
          <button type="button" onClick={() => onOrder("buy")} className="mt-4 min-h-12 rounded-xl px-6 font-black text-white" style={{ background: UP }}>
            ▲ 買進做多
          </button>
        </section>
        <p className="num text-center text-[13px] text-[var(--dim)]">現金 NT${fmtInt(data.cash)}・總資金 NT${fmtInt(data.equity)}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
        <p className="text-lg font-black" style={{ color: pos > 0 ? UP : DOWN }}>
          {pos > 0 ? "▲ 多單" : "▼ 空單"} {Math.abs(pos)} 張
        </p>
        <dl className="num mt-3 space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-[var(--dim)]">均價</dt><dd className="font-bold">{fmtPrice(data.avgPrice)}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">最新收盤</dt><dd className="font-bold">{latest ? fmtPrice(latest.close) : "—"}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">未實現損益（未扣賣出費稅）</dt><dd className="font-black" style={{ color: data.unrealizedPnl >= 0 ? UP : DOWN }}>{fmtUnrealized(data.avgPrice, pos, data.unrealizedPnl)}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">停損價</dt><dd className="font-bold" style={{ color: AMBER }}>{data.stopPrice ? fmtPrice(data.stopPrice) : "—"}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">停利價</dt><dd className="font-bold" style={{ color: AMBER }}>{data.takeProfitPrice ? fmtPrice(data.takeProfitPrice) : "未設"}</dd></div>
          <div className="flex justify-between"><dt className="text-[var(--dim)]">占資金比例</dt><dd className="font-bold">{latest && data.equity > 0 ? ((Math.abs(pos) * latest.close * 1000) / data.equity * 100).toFixed(0) : 0}%</dd></div>
        </dl>
        <div className="mt-4 grid grid-cols-3 gap-2">
          <button type="button" onClick={() => onOrder("add")} className="min-h-12 rounded-xl font-black" style={{ background: AMBER, color: "#1a1206" }}>加碼</button>
          <button type="button" onClick={() => onOrder("reduce")} className="min-h-12 rounded-xl bg-[#3b82f6] font-black text-white">減碼</button>
          <button type="button" onClick={() => onOrder("closeAll")} className="min-h-12 rounded-xl bg-[var(--surface-alt)] font-black">全部平倉</button>
        </div>
      </section>
    </div>
  );
}

function NumberField({
  label, value, step, min, max, suffix, explain, onChange,
}: {
  label: string; value: number; step: number; min: number; max: number; suffix: string;
  explain?: string; onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="text-[13px] font-bold">
        {explain ? <Term label={label} explain={explain} /> : label}
      </span>
      <span className="mt-1 flex items-center gap-2">
        <input
          type="number"
          aria-label={label}
          value={value}
          step={step}
          min={min}
          max={max}
          onChange={(e) => onChange(clamp(Number(e.target.value) || 0, min, max))}
          className="num min-h-11 w-full rounded-xl bg-[var(--surface-alt)] px-3 text-center font-black outline-none"
        />
        <span className="shrink-0 text-[13px] text-[var(--dim)]">{suffix}</span>
      </span>
    </label>
  );
}

function SettingsPanel({
  settings, ui, soundOn, onToggleSound, onUiChange, onSave, saving, inGame, onReplayTour,
}: {
  settings: GameSettings; ui: UiPrefs; soundOn: boolean; onToggleSound: () => void;
  onUiChange: (ui: UiPrefs) => void; onSave: (s: GameSettings) => void; saving: boolean;
  inGame: boolean; onReplayTour: () => void;
}) {
  const [draft, setDraft] = useState<GameSettings>(settings);
  const cost = draft.cost;
  const risk = draft.risk;
  const setCost = (patch: Partial<GameSettings["cost"]>) => setDraft({ ...draft, cost: { ...cost, ...patch } });
  const setRisk = (patch: Partial<GameSettings["risk"]>) => setDraft({ ...draft, risk: { ...risk, ...patch } });
  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
        <h3 className="font-black">交易成本（所有模擬與回測自動套用）</h3>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <NumberField label="手續費率" value={cost.feeRatePct} step={0.0005} min={0} max={1} suffix="%" explain="台股標準 0.1425%，買賣各收一次，最低 20 元。" onChange={(v) => setCost({ feeRatePct: v })} />
          <NumberField label="手續費折扣" value={Math.round(cost.feeDiscount * 10 * 10) / 10} step={0.1} min={0.5} max={10} suffix="折" explain="6折就是手續費打六折，依你的券商折扣填。" onChange={(v) => setCost({ feeDiscount: v / 10 })} />
          <NumberField label="證交稅" value={cost.taxPct} step={0.05} min={0} max={2} suffix="%" explain="賣出時收，標準 0.3%。" onChange={(v) => setCost({ taxPct: v })} />
          <NumberField label="現股當沖稅" value={cost.dayTradeTaxPct} step={0.05} min={0} max={2} suffix="%" explain="現股當沖賣出稅率減半，0.15%。" onChange={(v) => setCost({ dayTradeTaxPct: v })} />
          <NumberField label="滑價" value={cost.slippagePct} step={0.05} min={0} max={2} suffix="%" explain="成交價比開盤價不利的幅度，預設 0.1%。" onChange={(v) => setCost({ slippagePct: v })} />
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {DISCOUNTS.map((d) => (
            <button key={d.value} type="button" aria-pressed={cost.feeDiscount === d.value} onClick={() => setCost({ feeDiscount: d.value })}
              className="min-h-11 rounded-full px-3 text-[13px] font-bold"
              style={{ background: cost.feeDiscount === d.value ? "var(--accent)" : "var(--surface-alt)", color: cost.feeDiscount === d.value ? "var(--on-accent)" : "var(--dim)" }}>
              {d.label}
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
        <h3 className="font-black">風控</h3>
        <p className="mt-1 text-[12px] leading-relaxed text-[var(--dim)]">單筆最大虧損、熔斷、單一標的上限只管當沖；波段/真實歷史可全倉 All in、不限倉不熔斷，停損預設 -8%（自動停損至少 8%）也可不設，買進當根不觸發停損。</p>
        <p className="mt-2 text-[13px] font-bold">停損模式</p>
        <div className="mt-1 grid grid-cols-4 gap-2">
          {([
            ["manual", "手動價"], ["fixedPct", "固定%"], ["atr", "ATR"], ["trailing", "移動停利"],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={risk.stopMode === value} onClick={() => setRisk({ stopMode: value })}
              className="min-h-11 rounded-xl text-[13px] font-bold"
              style={{ background: risk.stopMode === value ? "var(--accent)" : "var(--surface-alt)", color: risk.stopMode === value ? "var(--on-accent)" : "var(--dim)" }}>
              {label}
            </button>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <NumberField label="固定停損" value={risk.fixedStopPct} step={0.5} min={0.1} max={30} suffix="%" onChange={(v) => setRisk({ fixedStopPct: v })} />
          <NumberField label="ATR倍數" value={risk.atrMult} step={0.5} min={0.5} max={6} suffix="倍" explain="ATR 是平均真實波幅；停損放 2 倍 ATR 外，波動大自動放遠。" onChange={(v) => setRisk({ atrMult: v })} />
          <NumberField label="移動停利" value={risk.trailingPct} step={0.5} min={0.5} max={30} suffix="%" explain="停損跟著收盤新高往上移，只往有利方向，鎖住獲利。" onChange={(v) => setRisk({ trailingPct: v })} />
          <NumberField label="停利" value={risk.takeProfitPct} step={1} min={0} max={100} suffix="%（0=不設）" onChange={(v) => setRisk({ takeProfitPct: v })} />
          <NumberField label="單筆最大虧損" value={risk.maxRiskPct} step={0.5} min={0} max={20} suffix="%資金" explain="依停損距離自動算可買張數；0=不限。整張限制下最低1張。" onChange={(v) => setRisk({ maxRiskPct: v })} />
          <NumberField label="當日熔斷" value={risk.dailyLossLimitPct} step={0.5} min={0} max={30} suffix="%" explain="當天虧到這個比例就禁止新進場；0=關閉。" onChange={(v) => setRisk({ dailyLossLimitPct: v })} />
          <NumberField label="單一標的上限" value={risk.maxPositionPct} step={5} min={5} max={100} suffix="%資金" onChange={(v) => setRisk({ maxPositionPct: v })} />
        </div>
        <button type="button" disabled={saving} onClick={() => onSave(draft)}
          className="mt-4 min-h-12 w-full rounded-xl bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-50">
          {saving ? "儲存中…" : inGame ? "儲存並套用到本局" : "儲存設定（新局與回測套用）"}
        </button>
      </section>

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
        <h3 className="font-black">顯示與操作</h3>
        <div className="mt-3 space-y-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">深淺色</span>
            <span className="flex gap-1">
              {([["system", "跟隨系統"], ["light", "淺色"], ["dark", "深色"]] as const).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={ui.theme === v} onClick={() => onUiChange({ ...ui, theme: v })}
                  className="min-h-11 rounded-lg px-3 font-bold"
                  style={{ background: ui.theme === v ? "var(--accent)" : "var(--surface-alt)", color: ui.theme === v ? "var(--on-accent)" : "var(--dim)" }}>
                  {label}
                </button>
              ))}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">字體大小</span>
            <span className="flex gap-1">
              {([["s", "小"], ["m", "中"], ["l", "大"]] as const).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={ui.fontSize === v} onClick={() => onUiChange({ ...ui, fontSize: v })}
                  className="min-h-11 rounded-lg px-4 font-bold"
                  style={{ background: ui.fontSize === v ? "var(--accent)" : "var(--surface-alt)", color: ui.fontSize === v ? "var(--on-accent)" : "var(--dim)" }}>
                  {label}
                </button>
              ))}
            </span>
          </div>
          {([
            ["音效", soundOn, onToggleSound],
            ["減少動畫", ui.reduceMotion, () => onUiChange({ ...ui, reduceMotion: !ui.reduceMotion })],
            ["專業模式（回測/復盤/模板）", ui.proMode, () => onUiChange({ ...ui, proMode: !ui.proMode })],
            ["小部位下單確認", ui.confirmSmallOrders, () => onUiChange({ ...ui, confirmSmallOrders: !ui.confirmSmallOrders })],
          ] as const).map(([label, on, toggle]) => (
            <div key={label} className="flex items-center justify-between gap-2">
              <span className="font-bold">{label}</span>
              <button type="button" aria-pressed={on} aria-label={`${label}目前${on ? "開啟" : "關閉"}，點按切換`} onClick={toggle}
                className="min-h-11 rounded-lg px-4 font-black"
                style={{ background: on ? "var(--accent)" : "var(--surface-alt)", color: on ? "var(--on-accent)" : "var(--dim)" }}>
                {on ? "開" : "關"}
              </button>
            </div>
          ))}
          <p className="text-[12px] text-[var(--dim)]">大部位（超過資金 50%）永遠要二次確認，不能關閉。</p>
          <button type="button" onClick={onReplayTour} className="min-h-11 w-full rounded-xl bg-[var(--surface-alt)] font-bold">
            重看新手教學（介紹＋5步互動）
          </button>
        </div>
      </section>
    </div>
  );
}

function BacktestPanel({ settings, preset }: { settings: GameSettings; preset: (typeof STRATEGY_TEMPLATES)[number] | null }) {
  const stocks = useQuery({ queryKey: ["stockList"], queryFn: () => api.getStockList({}) });
  const [code, setCode] = useState("2330");
  const [strategy, setStrategy] = useState<BacktestParamsStrategy>(preset?.strategy ?? "maCross");
  const [lookback, setLookback] = useState(preset?.lookback ?? 20);
  const [stopPct, setStopPct] = useState(preset?.stopPct ?? 5);
  const [takeProfitPct, setTakeProfitPct] = useState(preset?.takeProfitPct ?? 0);
  const [maxRiskPct, setMaxRiskPct] = useState(preset?.maxRiskPct ?? 2);
  const [splitPct, setSplitPct] = useState(70);
  const run = useMutation({
    mutationFn: () => api.runBacktest({ code, strategy, lookback, stopPct, takeProfitPct, maxRiskPct, splitPct, settings }),
  });
  const r = run.data;
  const pct = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "▲ +" : "▼ −"}${Math.abs(v).toFixed(1)}%`);
  return (
    <div className="space-y-3">
      <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
        <p className="text-[13px] leading-relaxed text-[var(--dim)]">
          用真實歷史（還原權息）驗證策略：訊號收盤產生、次日開盤成交，套用你的成本/滑價設定。
          先看樣本外，樣本內賺錢不算數。
        </p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[13px] font-bold">標的</span>
            <select aria-label="回測標的" value={code} onChange={(e) => setCode(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl bg-[var(--surface-alt)] px-3 font-bold outline-none">
              {(stocks.data?.stocks ?? [{ code: "2330", name: "台積電" }]).map((s) => (
                <option key={s.code} value={s.code}>{s.code} {s.name}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[13px] font-bold">策略</span>
            <select aria-label="回測策略" value={strategy} onChange={(e) => setStrategy(e.target.value as BacktestParamsStrategy)}
              className="mt-1 min-h-11 w-full rounded-xl bg-[var(--surface-alt)] px-3 font-bold outline-none">
              <option value="breakout">突破壓力</option>
              <option value="supportBounce">支撐反彈</option>
              <option value="maCross">均線交叉</option>
              <option value="rsiRevert">RSI超賣反彈</option>
            </select>
          </label>
          <NumberField label="回望天數" value={lookback} step={5} min={5} max={120} suffix="天" onChange={setLookback} />
          <NumberField label="停損" value={stopPct} step={1} min={0.5} max={30} suffix="%" onChange={setStopPct} />
          <NumberField label="停利（0=不設）" value={takeProfitPct} step={5} min={0} max={100} suffix="%" onChange={setTakeProfitPct} />
          <NumberField label="單筆最大虧損" value={maxRiskPct} step={0.5} min={0} max={20} suffix="%資金" onChange={setMaxRiskPct} />
          <NumberField label="樣本內比例" value={splitPct} step={5} min={50} max={90} suffix="%" explain="預設 70/30：前段調參數，後段驗證，後段沒看過才算數。" onChange={setSplitPct} />
        </div>
        <button type="button" disabled={run.isPending} onClick={() => run.mutate()}
          className="mt-4 min-h-12 w-full rounded-xl bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-50">
          {run.isPending ? "回測中…" : "開始回測"}
        </button>
        {run.isError && (
          <p className="mt-2 rounded-lg bg-[#3d1620] px-3 py-2 text-center text-[13px] font-semibold text-[#f87171]" role="alert">
            回測失敗：{run.error.message}。請換標的或調整參數再試。
          </p>
        )}
      </section>

      {r && (
        <>
          <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
            <h3 className="font-black">{r.code} {r.name}・{r.startDate}–{r.endDate}（{r.bars} 根）</h3>
            <p className="num mt-1 text-[13px] text-[var(--dim)]">
              同期間本標的買進持有（還原權息）{pct(r.benchmarkReturnPct)}；樣本切分日 {r.splitDate}（{splitPct}/{100 - splitPct}）
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="num w-full min-w-[420px] text-[13px]">
                <thead>
                  <tr className="text-left text-[var(--dim)]">
                    <th className="py-1">區間</th><th className="py-1 text-right">報酬</th><th className="py-1 text-right">交易</th>
                    <th className="py-1 text-right">勝率</th><th className="py-1 text-right">最大回撤</th><th className="py-1 text-right">夏普</th>
                  </tr>
                </thead>
                <tbody>
                  {([["樣本內", r.inSample], ["樣本外", r.outSample], ["全期間", r.full]] as const).map(([label, m]) => (
                    <tr key={label} className="border-t border-[var(--border)]" style={label === "樣本外" ? { fontWeight: 900 } : undefined}>
                      <td className="py-1.5">{label}{label === "樣本外" ? " ★" : ""}</td>
                      <td className="py-1.5 text-right" style={{ color: m.returnPct >= 0 ? UP : DOWN }}>{pct(m.returnPct)}</td>
                      <td className="py-1.5 text-right">{m.trades}</td>
                      <td className="py-1.5 text-right">{m.winRate !== null ? `${m.winRate.toFixed(0)}%` : "—"}</td>
                      <td className="py-1.5 text-right">{m.maxDrawdownPct.toFixed(1)}%</td>
                      <td className="py-1.5 text-right">{m.sharpe !== null ? m.sharpe.toFixed(2) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--dim)]">
              白話：樣本外★是沒拿來調參數的後段，它賺錢才比較可信。樣本內大賺、樣本外虧錢，通常是參數背答案。
            </p>
            <div className="mt-3">
              <EquityDrawdownChart curve={r.full.equityCurve} drawdown={r.full.equityCurve.map((v, i, arr) => {
                const peak = Math.max(...arr.slice(0, i + 1), CAPITAL);
                return ((v - peak) / peak) * 100;
              })} benchmark={null} />
            </div>
          </section>

          <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
            <h3 className="font-black">滾動測試（5段）</h3>
            <ul className="num mt-2 space-y-1.5 text-[13px]">
              {r.walkForward.map((f) => (
                <li key={f.label} className="flex justify-between gap-2">
                  <span>{f.label}</span>
                  <span className="font-bold" style={{ color: f.returnPct >= 0 ? UP : DOWN }}>
                    {pct(f.returnPct)}・{f.trades}筆{f.winRate !== null ? `・勝率${f.winRate.toFixed(0)}%` : ""}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-[var(--dim)]">每段都用同一組參數；只有一段賺錢、其他段虧，代表策略靠運氣。</p>
          </section>

          <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
            <h3 className="font-black">參數熱力圖（樣本外報酬 %）</h3>
            <div className="mt-2 overflow-x-auto">
              <table className="num w-full min-w-[380px] text-center text-[13px]">
                <thead>
                  <tr>
                    <th className="py-1 text-[var(--dim)]">停損＼回望</th>
                    {r.heatmap.lookbacks.map((lb) => <th key={lb} className="py-1">{lb}天</th>)}
                  </tr>
                </thead>
                <tbody>
                  {r.heatmap.stopPcts.map((sp, i) => (
                    <tr key={sp}>
                      <td className="py-1 font-bold">{sp}%</td>
                      {(r.heatmap.cells[i] ?? []).map((v, j) => (
                        <td key={j} className="py-1">
                          <button
                            type="button"
                            aria-label={`套用回望${r.heatmap.lookbacks[j]}天、停損${sp}%，樣本外報酬${v}%`}
                            onClick={() => { setLookback(r.heatmap.lookbacks[j] ?? 20); setStopPct(sp); }}
                            className="min-h-11 w-full rounded-lg font-bold"
                            style={{
                              background: v >= 0 ? `rgba(229,72,77,${Math.min(0.75, 0.15 + Math.abs(v) / 60)})` : `rgba(47,163,107,${Math.min(0.75, 0.15 + Math.abs(v) / 60)})`,
                              color: "#ffffff",
                            }}
                          >
                            {v >= 0 ? "+" : ""}{v.toFixed(1)}
                          </button>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--dim)]">
              紅色賺、綠色虧，點格子套用參數。整片紅比較可信；只有一格紅、旁邊全綠，是背答案。
            </p>
          </section>

          {r.monteCarlo && (
            <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
              <h3 className="font-black">蒙地卡羅 {r.monteCarlo.paths} 次模擬</h3>
              <dl className="num mt-2 space-y-1.5 text-sm">
                <div className="flex justify-between"><dt className="text-[var(--dim)]">報酬中位數</dt><dd className="font-black">{pct(r.monteCarlo.p50ReturnPct)}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--dim)]">較差 5% 情境</dt><dd className="font-bold" style={{ color: r.monteCarlo.p5ReturnPct >= 0 ? UP : DOWN }}>{pct(r.monteCarlo.p5ReturnPct)}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--dim)]">較好 95% 情境</dt><dd className="font-bold">{pct(r.monteCarlo.p95ReturnPct)}</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--dim)]">虧錢機率</dt><dd className="font-bold">{r.monteCarlo.probLossPct.toFixed(1)}%</dd></div>
                <div className="flex justify-between"><dt className="text-[var(--dim)]">最大回撤中位數 / 95%</dt><dd className="font-bold">{r.monteCarlo.medianMaxDrawdownPct.toFixed(1)}% / {r.monteCarlo.p95MaxDrawdownPct.toFixed(1)}%</dd></div>
              </dl>
              <p className="mt-2 text-[12px] leading-relaxed text-[var(--dim)]">
                把實際交易報酬打亂重抽 1000 次，看運氣成分多大。這是分布估計，不是預測未來。
              </p>
            </section>
          )}

          {r.recentTrades.length > 0 && (
            <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
              <h3 className="font-black">最近交易</h3>
              <ul className="num mt-2 space-y-1.5 text-[13px]">
                {r.recentTrades.map((t, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span>{t.entryDate} 買 {t.lots}張 @{fmtPrice(t.entryPrice)} → {t.exitDate} @{fmtPrice(t.exitPrice)}</span>
                    <span className="font-bold" style={{ color: t.pnl >= 0 ? UP : DOWN }}>{t.pnl >= 0 ? "▲" : "▼"} {fmtSigned(t.pnl)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {!r && !run.isPending && (
        <p className="rounded-2xl bg-[var(--surface)] px-4 py-6 text-center text-sm leading-relaxed text-[var(--dim)]">
          選標的與策略，按「開始回測」。結果會給樣本內外、滾動測試、熱力圖與蒙地卡羅，幫你戳破自欺。
        </p>
      )}
      <DataLimitations />
    </div>
  );
}
type BacktestParamsStrategy = "breakout" | "supportBounce" | "maCross" | "rsiRevert";

function LearningPanel() {
  const stats = useQuery({ queryKey: ["learning"], queryFn: () => api.getLearningStats({}) });
  const d = stats.data;
  const table = (title: string, rows: Learning["byReason"]) => (
    <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
      <h3 className="font-black">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-1 text-sm text-[var(--dim)]">還沒有完成的交易。先打完一筆（進場到出場），這裡就會統計。</p>
      ) : (
        <table className="num mt-2 w-full text-sm">
          <thead><tr className="text-left text-[12px] text-[var(--dim)]"><th className="py-1">分類</th><th className="py-1 text-right">筆數</th><th className="py-1 text-right">勝率</th><th className="py-1 text-right">損益</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-t border-[var(--border)]">
                <td className="py-1.5 font-bold">{row.label}</td>
                <td className="py-1.5 text-right">{row.trades}</td>
                <td className="py-1.5 text-right">{row.winRate !== null ? `${row.winRate.toFixed(0)}%` : "—"}</td>
                <td className="py-1.5 text-right font-bold" style={{ color: row.pnl >= 0 ? UP : DOWN }}>{row.pnl >= 0 ? "▲" : "▼"} {fmtSigned(row.pnl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
  return (
    <div className="space-y-3">
      {stats.isLoading && <p className="text-center text-sm text-[var(--dim)]">統計中…</p>}
      {stats.isError && <p className="rounded-lg bg-[#3d1620] px-3 py-2 text-center text-[13px] font-semibold text-[#f87171]" role="alert">統計讀取失敗，請關閉後再打開一次。</p>}
      {d && (
        <>
          <p className="num text-sm text-[var(--dim)]">共 {d.totalTrades} 筆已完成交易（跨所有局，含費稅）</p>
          {table("各進場理由勝率與損益", d.byReason)}
          {table("各情緒標籤勝率與損益", d.byEmotion)}
          <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
            <h3 className="font-black">錯誤標籤</h3>
            <div className="mt-2 grid grid-cols-4 gap-2 text-center">
              {d.errorTags.map((t) => (
                <div key={t.tag} className="rounded-xl bg-[var(--surface-alt)] px-1 py-3">
                  <p className="text-[12px] text-[var(--dim)]">{t.tag}</p>
                  <p className="num text-lg font-black" style={{ color: t.count > 0 ? UP : undefined }}>{t.count} 次</p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--dim)]">
              追高＝高檔區追買；沒停損＝放寬停損或抱到結算虧超過計畫；凹單＝虧損加碼或浮虧遠超停損還抱；過度交易＝一局交易筆數過多。先改次數最多的那個。
            </p>
          </section>
          <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
            <h3 className="font-black">月度損益與損失（以遊玩月份計）</h3>
            {d.monthly.length === 0 ? (
              <p className="mt-1 text-sm text-[var(--dim)]">還沒有資料。</p>
            ) : (
              <table className="num mt-2 w-full text-sm">
                <thead><tr className="text-left text-[12px] text-[var(--dim)]"><th className="py-1">月份</th><th className="py-1 text-right">筆數</th><th className="py-1 text-right">淨損益</th><th className="py-1 text-right">虧損合計</th></tr></thead>
                <tbody>
                  {d.monthly.map((m) => (
                    <tr key={m.month} className="border-t border-[var(--border)]">
                      <td className="py-1.5">{m.month}</td>
                      <td className="py-1.5 text-right">{m.trades}</td>
                      <td className="py-1.5 text-right font-bold" style={{ color: m.pnl >= 0 ? UP : DOWN }}>{m.pnl >= 0 ? "▲" : "▼"} {fmtSigned(m.pnl)}</td>
                      <td className="py-1.5 text-right" style={{ color: DOWN }}>−{fmtInt(m.loss)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}

// ---------- 個人資料與排行榜 ----------
const AVATAR_STYLES: Record<AvatarColor, { bg: string; fg: string; label: string }> = {
  amber: { bg: "linear-gradient(135deg,#f5b544,#e5484d)", fg: "#1a1206", label: "琥珀" },
  red: { bg: "linear-gradient(135deg,#e5484d,#7f1d2d)", fg: "#ffffff", label: "紅" },
  green: { bg: "linear-gradient(135deg,#2fa36b,#14532d)", fg: "#ffffff", label: "綠" },
  blue: { bg: "linear-gradient(135deg,#3b82f6,#1e3a8a)", fg: "#ffffff", label: "藍" },
  purple: { bg: "linear-gradient(135deg,#a855f7,#581c87)", fg: "#ffffff", label: "紫" },
  pink: { bg: "linear-gradient(135deg,#f472b6,#9d174d)", fg: "#ffffff", label: "粉" },
  teal: { bg: "linear-gradient(135deg,#2dd4bf,#134e4a)", fg: "#04211d", label: "湖水綠" },
  orange: { bg: "linear-gradient(135deg,#fb923c,#9a3412)", fg: "#ffffff", label: "橘" },
  indigo: { bg: "linear-gradient(135deg,#818cf8,#312e81)", fg: "#ffffff", label: "靛" },
  slate: { bg: "linear-gradient(135deg,#94a3b8,#334155)", fg: "#ffffff", label: "灰" },
};
const AVATAR_KEYS = Object.keys(AVATAR_STYLES) as AvatarColor[];

const AVATAR_ICONS: Record<AvatarIcon, { Icon: LucideIcon | null; label: string }> = {
  initial: { Icon: null, label: "暱稱首字" },
  candle: { Icon: ChartCandlestick, label: "K線" },
  rocket: { Icon: Rocket, label: "火箭" },
  cat: { Icon: Cat, label: "貓" },
  crown: { Icon: Crown, label: "皇冠" },
  flame: { Icon: Flame, label: "火焰" },
  trophy: { Icon: Trophy, label: "獎盃" },
  gem: { Icon: Gem, label: "鑽石" },
  target: { Icon: Target, label: "靶心" },
  shield: { Icon: Shield, label: "盾牌" },
  coins: { Icon: Coins, label: "金幣" },
  piggy: { Icon: PiggyBank, label: "撲滿" },
  swords: { Icon: Swords, label: "雙劍" },
  ghost: { Icon: Ghost, label: "幽靈" },
  cherry: { Icon: Cherry, label: "櫻桃" },
  turtle: { Icon: Turtle, label: "烏龜" },
  rabbit: { Icon: Rabbit, label: "兔子" },
};
const AVATAR_ICON_KEYS = Object.keys(AVATAR_ICONS) as AvatarIcon[];

type FrameRarity = Profile["frameUnlocks"][number]["rarity"];
const RARITY_META: Record<FrameRarity, { label: string; color: string }> = {
  common: { label: "普通", color: "#94a3b8" },
  rare: { label: "稀有", color: "#3b82f6" },
  epic: { label: "史詩", color: "#a855f7" },
  legendary: { label: "傳奇", color: "#f59e0b" },
  mythic: { label: "神話", color: "#ec4899" },
};

// 頭像框動態規格：spin = 外框流光轉一圈秒數（越稀有越快），
// 稀有以上加掃光（sheen）與呼吸光暈（glow），史詩以上加粒子
// （sparkle 星芒／ember 火星／star 星光），神話反向旋轉跟別人不一樣。
interface AvatarFrameDef {
  ring: string | null;
  label: string;
  // 外觀素材包頭像框 id（SVG 覆蓋在頭像上，頭像佔框內 80%）。
  asset?: string;
  spin?: number;
  reverse?: boolean;
  glow?: string;
  glowClass?: string;
  sheen?: boolean;
  fx?: "sparkle" | "ember" | "star";
  fxColors?: string[];
}
const AVATAR_FRAMES: Record<AvatarFrame, AvatarFrameDef> = {
  none: { ring: null, label: "無外框" },
  duo: {
    ring: "conic-gradient(from 90deg,#e5484d 0 50%,#2fa36b 50% 100%)",
    label: "紅綠框",
    spin: 10,
  },
  slate: {
    ring: "conic-gradient(from 210deg,#cbd5e1,#64748b,#e2e8f0,#64748b,#cbd5e1)",
    label: "鐵灰框",
    spin: 12,
  },
  silver: {
    ring: "conic-gradient(from 210deg,#f8fafc,#94a3b8,#ffffff,#94a3b8,#f8fafc)",
    label: "銀框",
    spin: 7,
    sheen: true,
    glow: "rgba(148,163,184,0.55)",
  },
  emerald: {
    ring: "conic-gradient(from 210deg,#6ee7b7,#047857,#a7f3d0,#047857,#6ee7b7)",
    label: "翡翠框",
    spin: 7,
    sheen: true,
    glow: "rgba(16,185,129,0.55)",
  },
  sapphire: {
    ring: "conic-gradient(from 210deg,#93c5fd,#1d4ed8,#bfdbfe,#1d4ed8,#93c5fd)",
    label: "藍寶框",
    spin: 7,
    sheen: true,
    glow: "rgba(59,130,246,0.55)",
  },
  gold: {
    ring: "conic-gradient(from 210deg,#f6d365,#b8860b,#ffe9a8,#b8860b,#f6d365)",
    label: "金框",
    spin: 5,
    sheen: true,
    glow: "rgba(245,181,68,0.6)",
    fx: "sparkle",
    fxColors: ["#fde68a", "#f5b544", "#fff7d6"],
  },
  rainbow: {
    ring: "conic-gradient(#e5484d,#f5b544,#2fa36b,#3b82f6,#a855f7,#e5484d)",
    label: "彩虹框",
    spin: 4.5,
    sheen: true,
    glow: "rgba(168,85,247,0.55)",
    fx: "sparkle",
    fxColors: ["#e5484d", "#f5b544", "#2fa36b", "#3b82f6", "#a855f7"],
  },
  flame: {
    ring: "conic-gradient(from 200deg,#fde68a,#f59e0b,#e5484d,#7f1d1d,#f59e0b,#fde68a)",
    label: "烈焰框",
    spin: 3.2,
    sheen: true,
    glowClass: "frame-glow-flicker",
    fx: "ember",
    fxColors: ["#f59e0b", "#f97316", "#e5484d", "#fde68a"],
  },
  galaxy: {
    ring: "conic-gradient(from 200deg,#22d3ee,#a855f7,#ec4899,#312e81,#22d3ee)",
    label: "星河框",
    spin: 3.6,
    reverse: true,
    sheen: true,
    glowClass: "frame-glow-mythic",
    fx: "star",
    fxColors: ["#67e8f9", "#e9d5ff", "#f9a8d4", "#ffffff"],
  },
  // K錢商店專屬款（批次 B，外觀素材包，購買解鎖）
  FRAME_BASIC_01: { ring: null, label: "木紋框", asset: "FRAME_BASIC_01" },
  FRAME_RARE_01: { ring: null, label: "海藍框", asset: "FRAME_RARE_01" },
  FRAME_EPIC_01: { ring: null, label: "紫晶框", asset: "FRAME_EPIC_01" },
  FRAME_LEGEND_01: { ring: null, label: "金穗框", asset: "FRAME_LEGEND_01" },
};

// 粒子繞框的角度（度，0 = 右、90 = 下）：星芒／星光繞整圈，火星從下半圈往上飄。
const FRAME_FX_ANGLES: Record<"sparkle" | "ember" | "star", number[]> = {
  sparkle: [-90, -18, 54, 126, 198],
  star: [-90, -18, 54, 126, 198],
  ember: [15, 55, 95, 135, 170],
};

const MODE_LABEL: Record<Mode, string> = {
  intraday: "當沖",
  swing: "波段",
  real: "真實歷史",
};

interface AvatarLook {
  nickname: string;
  avatar: AvatarColor;
  avatarIcon?: AvatarIcon;
  avatarFrame?: AvatarFrame;
  avatarImageUrl?: string | null;
}

// 自訂頭像：有上傳照片優先顯示照片，否則圖示/暱稱首字＋底色，外加外框與等級徽章。
function PlayerAvatar({
  nickname,
  avatar,
  avatarIcon = "initial",
  avatarFrame = "none",
  avatarImageUrl = null,
  level,
  size = 40,
}: AvatarLook & { level?: number; size?: number }) {
  const style = AVATAR_STYLES[avatar] ?? AVATAR_STYLES.amber;
  const initial = [...nickname.trim()][0] ?? "玩";
  const Icon = AVATAR_ICONS[avatarIcon]?.Icon ?? null;
  const frame = AVATAR_FRAMES[avatarFrame] ?? AVATAR_FRAMES.none;
  const ring = frame.ring;
  // 素材包框：頭像佔框內 80%（四周各留 10%），框 SVG 蓋最上層。
  const ringWidth = frame.asset
    ? Math.round(size * 0.1)
    : ring
      ? Math.max(2, Math.round(size * 0.07))
      : 0;
  const badge = level !== undefined ? Math.max(16, Math.round(size * 0.42)) : 0;
  const outer = frame.asset ? size : size + ringWidth * 2;
  const innerSize = frame.asset ? size - ringWidth * 2 : size;
  // 粒子只在夠大的頭像上出現，小尺寸（名單小圖）只留旋轉外框，避免擠成一團。
  const showFx = Boolean(frame.fx) && size >= 36;
  const fxSize = Math.max(4, Math.min(8, Math.round(size * 0.16)));
  return (
    <span
      className="relative inline-block shrink-0"
      // 盒子就是圓圈本身（正方形），等級徽章用負偏移貼在圓邊右下，
      // 四周 margin 對稱預留徽章空間，圓圈在任何置中排版都不會偏左上。
      style={{
        width: outer,
        height: outer,
        margin: badge ? badge / 4 : 0,
      }}
      aria-hidden="true"
    >
      {ring && (frame.glow || frame.glowClass) && (
        <span
          className={`absolute left-0 top-0 rounded-full ${frame.glowClass ?? "frame-glow-pulse"}`}
          style={
            {
              width: outer,
              height: outer,
              "--frame-glow": frame.glow ?? "transparent",
            } as React.CSSProperties
          }
        />
      )}
      {ring && (
        <span
          className={`absolute left-0 top-0 rounded-full ${frame.spin ? "frame-ring-spin" : ""} ${frame.reverse ? "frame-ring-spin-rev" : ""}`}
          style={{
            width: outer,
            height: outer,
            background: ring,
            animationDuration: frame.spin ? `${frame.spin}s` : undefined,
          }}
        />
      )}
      {ring && frame.sheen && (
        <span
          className="frame-sheen pointer-events-none absolute left-0 top-0 rounded-full"
          style={
            {
              width: outer,
              height: outer,
              background:
                "conic-gradient(from 0deg, transparent 0deg 300deg, rgba(255,255,255,0.9) 332deg, transparent 356deg)",
              "--ring-w": `${ringWidth}px`,
            } as React.CSSProperties
          }
        />
      )}
      <span
        className="absolute flex items-center justify-center overflow-hidden rounded-full font-black"
        style={{
          left: ringWidth,
          top: ringWidth,
          width: innerSize,
          height: innerSize,
          background: style.bg,
          color: style.fg,
          fontSize: Math.round(innerSize * 0.42),
          boxShadow: ring ? "inset 0 0 0 2px var(--surface)" : undefined,
        }}
      >
        {avatarImageUrl ? (
          <img
            src={avatarImageUrl}
            alt=""
            className="h-full w-full object-cover"
            draggable={false}
          />
        ) : Icon ? (
          <Icon size={Math.round(innerSize * 0.56)} strokeWidth={2.2} aria-hidden="true" />
        ) : (
          initial
        )}
      </span>
      {frame.asset && (
        <span
          className="pointer-events-none absolute left-0 top-0"
          style={{ width: outer, height: outer }}
        >
          <AssetHtml html={KLINE_ASSETS.frame(frame.asset, outer)} />
        </span>
      )}
      {showFx &&
        frame.fx &&
        FRAME_FX_ANGLES[frame.fx].map((deg, i) => {
          const rad = (deg * Math.PI) / 180;
          const r = outer / 2 - fxSize / 4;
          const colors = frame.fxColors ?? ["#ffffff"];
          return (
            <span
              key={deg}
              className={`pointer-events-none absolute z-[1] ${frame.fx === "ember" ? "frame-particle-ember" : "frame-particle-star"}`}
              style={{
                left: outer / 2 + r * Math.cos(rad),
                top: outer / 2 + r * Math.sin(rad),
                width: fxSize,
                height: fxSize,
                background: colors[i % colors.length],
                animationDelay: `${i * 0.37}s`,
              }}
            />
          );
        })}
      {level !== undefined && (
        <span
          className="num absolute z-[2] flex aspect-square shrink-0 items-center justify-center rounded-full border-2 font-black leading-none"
          style={{
            // 徽章中心落在圓周 45° 處，貼著圓邊，不懸空也不偏位。
            left: outer / 2 + outer * 0.3536 - badge / 2,
            top: outer / 2 + outer * 0.3536 - badge / 2,
            width: badge,
            height: badge,
            background: "var(--surface)",
            borderColor: "var(--bg)",
            color: "var(--text)",
            fontSize: Math.max(9, size * (level >= 10 ? 0.22 : 0.26)),
          }}
        >
          {level}
        </span>
      )}
    </span>
  );
}

// 最近幾局勝負點：紅「勝」、綠「敗」、灰「平」（沒交易或損益 0），
// 左邊是比較舊的局、右邊是最新一局。直接寫中文，不用 W/L/D 英文縮寫。
const FORM_LABEL = { W: "勝", L: "敗", D: "平" } as const;
function FormDots({
  form,
  label = false,
}: {
  form: ("W" | "L" | "D")[];
  label?: boolean;
}) {
  if (form.length === 0) return null;
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1"
      role="img"
      aria-label={`最近 ${form.length} 局戰績（左舊右新）：${form.map((f) => FORM_LABEL[f]).join("、")}`}
    >
      {label && (
        <span className="text-[11px] font-semibold text-[var(--dim)]" aria-hidden="true">
          近{form.length}局
        </span>
      )}
      {form.map((f, i) => (
        <span
          key={i}
          className="flex aspect-square h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-black leading-none text-white"
          style={{ background: f === "W" ? UP : f === "L" ? DOWN : "#64748b" }}
          aria-hidden="true"
        >
          {FORM_LABEL[f]}
        </span>
      ))}
    </span>
  );
}

function streakText(streak: number): string | null {
  if (streak >= 2) return `${streak} 連勝`;
  if (streak <= -2) return `${-streak} 連敗`;
  return null;
}

// 翅膀名牌：稀有以上的稱號名牌、排行榜前三名標籤，兩邊長翅膀。
// 越稀有翅膀越大；史詩以上帶光暈，傳奇／神話（與第一名）會輕輕扇動，
// 神話還帶星光。普通稱號與第 4–10 名標籤沒有翅膀。
interface WingSpec {
  width: number;
  color: string;
  light: string;
  flap?: boolean;
  sparkle?: boolean;
  glow?: string;
}
const TITLE_WINGS: Partial<Record<FrameRarity, WingSpec>> = {
  rare: { width: 19, color: "#3b82f6", light: "#bfdbfe" },
  epic: { width: 22, color: "#a855f7", light: "#e9d5ff", glow: "rgba(168,85,247,0.55)" },
  legendary: {
    width: 25,
    color: "#f59e0b",
    light: "#fde68a",
    flap: true,
    glow: "rgba(245,158,11,0.65)",
  },
  mythic: {
    width: 28,
    color: "#ec4899",
    light: "#67e8f9",
    flap: true,
    sparkle: true,
    glow: "rgba(236,72,153,0.7)",
  },
};
const RANK_WINGS: Record<number, WingSpec> = {
  1: { width: 25, color: "#f5b544", light: "#fff3c4", flap: true, glow: "rgba(245,181,68,0.65)" },
  2: { width: 21, color: "#94a3b8", light: "#f8fafc" },
  3: { width: 21, color: "#cd7f32", light: "#f3c39a" },
};
// K錢商店名牌特效（批次 B，外觀素材包藍/紫/金羽翼）：
// 裝備後取代稱號稀有度的預設翅膀；小尺寸名牌用同色羽毛翼，
// 商店預覽用素材包完整翅膀 SVG。
const WING_STYLES: Record<string, WingSpec> = {
  WING_RARE: { width: 23, color: "#4aa3df", light: "#cfeaff", glow: "rgba(74,163,223,0.5)" },
  WING_EPIC: { width: 26, color: "#8e5be8", light: "#e6d6ff", glow: "rgba(142,91,232,0.65)" },
  WING_LEGEND: {
    width: 29,
    color: "#f5b700",
    light: "#fff0a8",
    flap: true,
    sparkle: true,
    glow: "rgba(245,183,0,0.75)",
  },
};

// 單邊翅膀（三層羽毛＋淺色覆羽）；左邊由外層鏡像，扇動動畫共用。
function WingSide({
  spec,
  side,
  scale = 1,
}: {
  spec: WingSpec;
  side: "left" | "right";
  scale?: number;
}) {
  const width = Math.round(spec.width * scale);
  const overlap = Math.round(width * 0.34);
  return (
    <span
      aria-hidden="true"
      className="relative inline-flex shrink-0"
      style={{
        zIndex: 0,
        transform: side === "left" ? "scaleX(-1) translateY(-1px)" : "translateY(-1px)",
        marginRight: side === "left" ? -overlap : undefined,
        marginLeft: side === "right" ? -overlap : undefined,
      }}
    >
      <svg
        width={width}
        height={Math.round((width * 28) / 38)}
        viewBox="-1 -1 38 28"
        className={spec.flap ? "wing-flap" : undefined}
        style={{
          display: "block",
          filter: spec.glow ? `drop-shadow(0 0 3px ${spec.glow})` : undefined,
        }}
      >
        <g stroke="rgba(15,23,42,0.25)" strokeWidth={0.7} strokeLinejoin="round">
          <path d="M4 23 C10 17 18 14 27 14 C21 19 12 22 6 25 Z" fill={spec.color} opacity={0.55} />
          <path d="M4 21 C10 12 20 7 32 7 C25 13 14 18 6 23 Z" fill={spec.color} opacity={0.8} />
          <path d="M4 19 C9 8 19 2 35 1 C28 8 16 14 6 21 Z" fill={spec.color} />
          <path d="M5 18 C8 11 14 7 21 6 C16 11 10 15 6 19 Z" fill={spec.light} opacity={0.95} />
        </g>
        <ellipse cx={5} cy={20} rx={3.2} ry={3} fill={spec.light} />
        {spec.sparkle && (
          <>
            <path
              d="M31 0 L32.2 2.8 L35 4 L32.2 5.2 L31 8 L29.8 5.2 L27 4 L29.8 2.8 Z"
              fill={spec.light}
            />
            <circle cx={23} cy={11} r={1.2} fill={spec.light} opacity={0.9} />
          </>
        )}
      </svg>
    </span>
  );
}

// 把名牌夾在兩邊翅膀中間；沒有翅膀規格就原樣顯示。
function WingedPlate({
  spec,
  scale = 1,
  children,
}: {
  spec: WingSpec | null;
  scale?: number;
  children: React.ReactNode;
}) {
  if (!spec) return <>{children}</>;
  return (
    <span className="inline-flex shrink-0 items-center">
      <WingSide spec={spec} side="left" scale={scale} />
      <span className="relative inline-flex" style={{ zIndex: 1 }}>
        {children}
      </span>
      <WingSide spec={spec} side="right" scale={scale} />
    </span>
  );
}

// 名次專屬標籤：前三名金銀銅（第一名皇冠＋閃耀，兩邊金銀銅翅膀）、
// 第 4–10 名「前十名」無翅膀。排行榜裡看目前榜單名次；
// 個人資料旁看全部時間累計損益名次。
function RankTagChip({
  rank,
  wingScale = 1,
}: {
  rank: number | null | undefined;
  wingScale?: number;
}) {
  if (rank === null || rank === undefined || rank > 10) return null;
  const style =
    rank === 1
      ? {
          background: "linear-gradient(135deg,#ffe9a8,#f5b544 55%,#d97706)",
          color: "#1a1206",
        }
      : rank === 2
        ? {
            background: "linear-gradient(135deg,#f8fafc,#c0c8d4 55%,#8a97ab)",
            color: "#1a1206",
          }
        : rank === 3
          ? {
              background: "linear-gradient(135deg,#f3c39a,#d08a4e 55%,#92592a)",
              color: "#1a1206",
            }
          : {
              background: "color-mix(in srgb, #f5b544 16%, var(--surface))",
              color: "var(--text)",
              border: "1px solid #d97706",
            };
  const label =
    rank === 1
      ? "排行榜第一名"
      : rank === 2
        ? "排行榜第二名"
        : rank === 3
          ? "排行榜第三名"
          : "排行榜前十名";
  return (
    <WingedPlate spec={RANK_WINGS[rank] ?? null} scale={wingScale}>
      <span
        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-black leading-tight ${rank === 1 ? "rank-tag-first" : ""}`}
        style={style}
        role="img"
        aria-label={`名次專屬標籤：${label}${rank <= 3 ? "（翅膀名牌）" : ""}`}
      >
        {rank === 1 ? (
          <Crown size={12} aria-hidden="true" />
        ) : rank <= 3 ? (
          <Trophy size={11} aria-hidden="true" />
        ) : null}
        {label}
      </span>
    </WingedPlate>
  );
}

// 裝備稱號名牌：稀有度色框＋色點，文字用主題色，深淺模式都讀得到；
// 稀有以上兩邊長翅膀（見 TITLE_WINGS），普通沒有。
function EquippedTitleChip({
  title,
  wingScale = 1,
  wingStyle,
}: {
  title: { label: string; rarity: FrameRarity } | null;
  wingScale?: number;
  // 商店名牌特效 visual key；有裝備就取代稀有度預設翅膀。
  wingStyle?: string | null;
}) {
  if (!title) return null;
  const rarity = RARITY_META[title.rarity];
  const wings =
    (wingStyle ? WING_STYLES[wingStyle] : undefined) ??
    TITLE_WINGS[title.rarity] ??
    null;
  const chipRarity =
    title.rarity === "legendary"
      ? "legend"
      : title.rarity === "mythic"
        ? "myth"
        : title.rarity;
  return (
    <WingedPlate spec={wings} scale={wingScale}>
      <span
        className={`kx-title kx-title--${chipRarity} shrink-0`}
        style={{ fontSize: 11, padding: "1px 8px", borderWidth: 2, boxShadow: "0 2px 0 #1a1a1a" }}
        role="img"
        aria-label={`裝備稱號：${title.label}（${rarity.label}${wings ? "，翅膀名牌" : ""}）`}
      >
        <span>{title.label}</span>
      </span>
    </WingedPlate>
  );
}

// 暱稱旁的徽章組：名次專屬標籤＋裝備稱號，都沒有就不佔位。
function PlayerBadges({
  rank,
  equippedTitle,
  nameplateStyle,
  fallbackLabel,
  className = "",
}: {
  rank?: number | null;
  equippedTitle?: { label: string; rarity: FrameRarity } | null;
  nameplateStyle?: string | null;
  // 沒裝備稱號但有商店翅膀時，用等級稱謂當名牌文字讓翅膀看得到。
  fallbackLabel?: string;
  className?: string;
}) {
  const hasRankTag = rank !== null && rank !== undefined && rank <= 10;
  const fallbackTitle =
    !equippedTitle && nameplateStyle && fallbackLabel
      ? { label: fallbackLabel, rarity: "rare" as FrameRarity }
      : null;
  if (!hasRankTag && !equippedTitle && !fallbackTitle) return null;
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 align-middle ${className}`}>
      <RankTagChip rank={rank} />
      <EquippedTitleChip
        title={equippedTitle ?? fallbackTitle}
        wingStyle={nameplateStyle}
      />
    </span>
  );
}

function fmtDateMs(ms: number): string {
  return new Date(ms).toLocaleDateString("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });
}

// 可收合區塊：次要內容預設收起，版面乾淨；標題列顯示摘要，點開看細節。
function CollapsibleSection({
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="rounded-2xl bg-[var(--surface)] px-4 py-2" aria-label={title}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`${open ? "收合" : "展開"}${title}`}
        className="flex min-h-11 w-full items-center gap-2 text-left"
      >
        <span className="text-sm font-black">{title}</span>
        {summary && (
          <span className="num min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--dim)]">
            {summary}
          </span>
        )}
        <ChevronDown
          size={18}
          className="ml-auto shrink-0 text-[var(--dim)] transition-transform"
          style={{ transform: open ? "rotate(180deg)" : undefined }}
          aria-hidden="true"
        />
      </button>
      {open && <div className="pb-2">{children}</div>}
    </section>
  );
}

// 戰績區塊（自己與排行榜點開別人共用）：累計損益、生涯數字、各模式、成就、最近戰績。
function PlayerStatsSections({
  p,
  emptyTitle,
  emptyText,
}: {
  p: Profile;
  emptyTitle: string;
  emptyText: string;
}) {
  const unlocked = p.achievements.filter((a) => a.unlocked).length;
  return (
    <>
    {p.gamesFinished === 0 ? (
      <section className="rounded-2xl bg-[var(--surface)] px-4 py-4 text-sm leading-relaxed text-[var(--dim)]">
        <p className="font-black text-[var(--text)]">{emptyTitle}</p>
        <p className="mt-1">
          {emptyText}
        </p>
      </section>
    ) : (
      <>
        <CumulativePnl profile={p} title="跨局累計" />

        <section className="grid grid-cols-3 gap-2 text-center" aria-label="生涯戰績">
          <SummaryStat label="完成局數" value={`${p.gamesFinished} 局`} />
          <SummaryStat
            label="局勝率"
            value={p.gameWinRate !== null ? `${p.gameWinRate.toFixed(0)}%` : "—"}
          />
          <SummaryStat label="交易筆數" value={`${p.totalTrades} 筆`} />
          <SummaryStat
            label="筆勝率"
            value={p.tradeWinRate !== null ? `${p.tradeWinRate.toFixed(0)}%` : "—"}
          />
          <SummaryStat
            label="平均檢討"
            value={p.avgScore !== null ? `${p.avgScore.toFixed(0)} 分` : "—"}
          />
          <SummaryStat label="最高檢討" value={p.bestScore !== null ? `${p.bestScore} 分` : "—"} />
          <SummaryStat
            label="最佳單局"
            value={p.bestGamePnl !== null ? fmtSigned(p.bestGamePnl) : "—"}
          />
          <SummaryStat
            label="最差單局"
            value={p.worstGamePnl !== null ? fmtSigned(p.worstGamePnl) : "—"}
          />
          <SummaryStat label="最長連勝" value={`${p.maxWinStreak} 局`} />
        </section>

        <section className="rounded-2xl bg-[var(--surface)] px-4 py-3" aria-label="各模式戰績">
          <h3 className="text-sm font-black">各模式戰績</h3>
          <ul className="num mt-2 divide-y divide-[var(--border)] text-sm">
            {(Object.keys(MODE_LABEL) as Mode[]).map((mode) => (
              <li key={mode} className="flex items-center justify-between py-2">
                <span className="font-bold">{MODE_LABEL[mode]}</span>
                <span className="text-[var(--dim)]">{p.byMode[mode].games} 局</span>
                <span
                  className="min-w-24 text-right font-black"
                  style={{ color: p.byMode[mode].pnl > 0 ? UP : p.byMode[mode].pnl < 0 ? DOWN : undefined }}
                >
                  {p.byMode[mode].games ? `${p.byMode[mode].pnl >= 0 ? "▲" : "▼"} ${fmtSigned(p.byMode[mode].pnl)}` : "—"}
                </span>
              </li>
            ))}
          </ul>
          <p className="num mt-1 text-[12px] text-[var(--dim)]">
            累計手續費＋稅 NT${fmtInt(p.totalFeesTax)}（已扣在損益裡，交易越頻繁成本越高）
          </p>
        </section>
      </>
    )}

    <CollapsibleSection
      title="成就徽章"
      summary={`已解鎖 ${unlocked}/${p.achievements.length}`}
    >
      <div className="mt-1 grid grid-cols-2 gap-2">
        {p.achievements.map((a) => (
          <div
            key={a.id}
            className="rounded-xl px-3 py-2.5"
            style={{
              background: a.unlocked ? "rgba(245,181,68,0.16)" : "var(--surface-alt)",
              border: `1px solid ${a.unlocked ? AMBER : "transparent"}`,
              opacity: a.unlocked ? 1 : 0.75,
            }}
          >
            <p className="text-[13px] font-black" style={{ color: a.unlocked ? AMBER : undefined }}>
              {a.unlocked ? "★ " : "☆ "}
              {a.label}
            </p>
            <p className="mt-0.5 text-[12px] leading-snug text-[var(--dim)]">{a.desc}</p>
            <p className="num mt-1 text-[11px] font-semibold text-[var(--dim)]">{a.progress}</p>
          </div>
        ))}
      </div>
    </CollapsibleSection>

    {p.recentGames.length > 0 && (
      <CollapsibleSection
        title="最近戰績"
        summary={`最近 ${p.recentGames.length} 局`}
      >
        <ul className="num divide-y divide-[var(--border)] text-sm">
          {p.recentGames.map((g) => (
            <li key={g.gameId} className="flex items-center gap-2 py-2">
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-black text-white"
                style={{ background: g.pnl > 0 ? UP : g.pnl < 0 ? DOWN : "#64748b" }}
                aria-label={g.pnl > 0 ? "勝" : g.pnl < 0 ? "敗" : "平"}
              >
                {g.pnl > 0 ? "勝" : g.pnl < 0 ? "敗" : "平"}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">
                  {g.challengeTitle ?? g.label}
                  <span className="ml-1.5 text-[11px] font-semibold text-[var(--dim)]">
                    {MODE_LABEL[g.mode]}・{fmtDateMs(g.finishedAtMs)}
                  </span>
                </span>
                <span className="block text-[11px] text-[var(--dim)]">
                  {g.trades} 筆交易
                  {g.avgScore !== null ? `・檢討 ${g.avgScore.toFixed(0)} 分` : "・未交易"}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-black" style={{ color: g.pnl > 0 ? UP : g.pnl < 0 ? DOWN : undefined }}>
                  {fmtSigned(g.pnl)}
                </span>
                <span className="block text-[11px] text-[var(--dim)]">
                  {g.returnPct >= 0 ? "+" : "−"}
                  {Math.abs(g.returnPct).toFixed(2)}%
                </span>
              </span>
            </li>
          ))}
        </ul>
      </CollapsibleSection>
    )}
    </>
  );
}

// 上傳照片先在前端置中裁成正方形、縮到 256px JPEG 再送，省流量也免伺服器處理圖片。
async function fileToAvatarPayload(
  file: File,
): Promise<{ dataBase64: string; mimeType: "image/jpeg" }> {
  if (!file.type.startsWith("image/")) {
    throw new Error("這不是圖片檔，選一張照片吧。");
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("這張照片讀不出來，換一張 JPG 或 PNG 試試。"));
      el.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (side === 0) throw new Error("這張照片讀不出來，換一張 JPG 或 PNG 試試。");
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) throw new Error("照片處理失敗，再試一次。");
    ctx2d.drawImage(
      img,
      (img.naturalWidth - side) / 2,
      (img.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      256,
      256,
    );
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob) throw new Error("照片處理失敗，再試一次。");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { dataBase64: bytesToBase64(bytes), mimeType: "image/jpeg" };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ProfilePanel({
  registerLeaveGuard,
  onOpenLeaderboard,
  onOpenShop,
  onOpenLearning,
  onOpenGamePanel,
}: {
  // 註冊離開守門給外層：關閉面板前呼叫，有未儲存變更就攔下跳確認、回傳 true。
  registerLeaveGuard?: (guard: ((proceed: () => void) => boolean) | null) => void;
  onOpenLeaderboard: () => void;
  onOpenShop: () => void;
  onOpenLearning: () => void;
  onOpenGamePanel?: (panel: "report" | "log" | "reviews") => void;
}) {
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ["profile"], queryFn: () => api.getProfile({}) });
  const p = profile.data;
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftMotto, setDraftMotto] = useState("");
  const [draftAvatar, setDraftAvatar] = useState<AvatarColor>("amber");
  const [draftIcon, setDraftIcon] = useState<AvatarIcon>("initial");
  const [draftFrame, setDraftFrame] = useState<AvatarFrame>("none");
  const [formError, setFormError] = useState("");
  const [saved, setSaved] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const photoInputRef = useRef<HTMLInputElement>(null);
  // 未儲存離開確認：pendingLeave 是使用者原本想做的離開動作，確認後才執行。
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const [leaveError, setLeaveError] = useState("");

  // 有沒有未儲存變更（頭像照片即選即套用，不算在內）。
  const changedFields: string[] = [];
  if (editing && p) {
    if (draftName.trim() !== p.nickname) changedFields.push("暱稱");
    if (draftMotto !== p.motto) changedFields.push("座右銘");
    if (draftIcon !== p.avatarIcon) changedFields.push("頭像圖示");
    if (draftAvatar !== p.avatar) changedFields.push("頭像底色");
    if (draftFrame !== p.avatarFrame) changedFields.push("頭像外框");
  }
  const isDirty = changedFields.length > 0;

  // 離開編輯（取消、關閉面板、去排行榜/快速入口）前守門：
  // 有未儲存變更就跳確認，沒改東西直接放行。
  const requestLeave = (proceed: () => void): boolean => {
    if (!isDirty) {
      proceed();
      return false;
    }
    setLeaveError("");
    setPendingLeave(() => proceed);
    return true;
  };
  useEffect(() => {
    if (!registerLeaveGuard) return;
    registerLeaveGuard((proceed) => requestLeave(proceed));
    return () => registerLeaveGuard(null);
  });

  const save = useMutation({
    mutationFn: () =>
      api.updateProfile({
        nickname: draftName,
        avatar: draftAvatar,
        avatarIcon: draftIcon,
        avatarFrame: draftFrame,
        motto: draftMotto,
        // 稱號在稱號櫃即點即裝備，編輯表單儲存時保留目前裝備。
        equippedTitleId: p?.equippedTitleId ?? null,
      }),
    onSuccess: () => {
      setEditing(false);
      setFormError("");
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
    onError: (e) => setFormError(`儲存失敗：${e.message}`),
  });

  // 稱號即點即裝備（再點一次卸下），不用進編輯表單；其餘欄位用已儲存值。
  const [titleStatus, setTitleStatus] = useState("");
  const [titleError, setTitleError] = useState("");
  const equipTitle = useMutation({
    mutationFn: (titleId: TitleUnlock["id"] | null) => {
      if (!p) throw new Error("個人資料還沒讀好，再試一次。");
      return api.updateProfile({
        nickname: p.nickname,
        avatar: p.avatar,
        avatarIcon: p.avatarIcon,
        avatarFrame: p.avatarFrame,
        motto: p.motto,
        equippedTitleId: titleId,
      });
    },
    onSuccess: (_data, titleId) => {
      setTitleError("");
      const label = p?.titleUnlocks.find((t) => t.id === titleId)?.label;
      setTitleStatus(
        titleId && label
          ? `已裝備稱號「${label}」，個人資料、頂部與排行榜暱稱旁都看得到。`
          : "已卸下稱號。",
      );
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
    onError: (e) => {
      setTitleStatus("");
      setTitleError(`裝備失敗：${e.message}`);
    },
  });

  const startEdit = () => {
    if (!p) return;
    setDraftName(p.nickname);
    setDraftMotto(p.motto);
    setDraftAvatar(p.avatar);
    setDraftIcon(p.avatarIcon);
    setDraftFrame(p.avatarFrame);
    setFormError("");
    setPhotoError("");
    setSaved(false);
    setEditing(true);
  };

  const submit = () => {
    if (!draftName.trim()) {
      setFormError("暱稱不能空白，取一個名字吧。");
      return;
    }
    save.mutate();
  };

  // 未儲存確認框三個選擇：儲存並離開／不儲存離開／繼續編輯。
  const leaveKeepEditing = () => {
    if (save.isPending) return;
    setPendingLeave(null);
    setLeaveError("");
  };
  const leaveDiscard = () => {
    if (save.isPending) return;
    const proceed = pendingLeave;
    setPendingLeave(null);
    setLeaveError("");
    setEditing(false);
    proceed?.();
  };
  const leaveSave = () => {
    if (!draftName.trim()) {
      setLeaveError("暱稱不能空白，先取一個名字再儲存，或選「不儲存離開」。");
      return;
    }
    setLeaveError("");
    save.mutate(undefined, {
      onSuccess: () => {
        const proceed = pendingLeave;
        setPendingLeave(null);
        proceed?.();
      },
      onError: (e) => setLeaveError(`儲存失敗：${e.message}，可以再試一次或選「不儲存離開」。`),
    });
  };

  // 頭像照片即選即套用（不用等按儲存），排行榜同步更新。
  const onPickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError("");
    try {
      const payload = await fileToAvatarPayload(file);
      await api.setAvatarImage(payload);
      await queryClient.invalidateQueries({ queryKey: ["profile"] });
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : "照片上傳失敗，換一張試試。");
    } finally {
      setPhotoBusy(false);
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  };

  const onRemovePhoto = async () => {
    setPhotoBusy(true);
    setPhotoError("");
    try {
      await api.removeAvatarImage({});
      await queryClient.invalidateQueries({ queryKey: ["profile"] });
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : "移除照片失敗，再試一次。");
    } finally {
      setPhotoBusy(false);
    }
  };

  if (profile.isLoading) return <p className="py-8 text-center text-sm text-[var(--dim)]">讀取個人資料中…</p>;
  if (profile.isError || !p) {
    return (
      <p className="rounded-lg bg-[#3d1620] px-3 py-2 text-center text-[13px] font-semibold text-[#f87171]" role="alert">
        個人資料讀取失敗，請關閉後再打開一次。
      </p>
    );
  }

  const streak = streakText(p.currentStreak);
  const unlockedTitleCount = p.titleUnlocks.filter((t) => t.unlocked).length;
  const equippedTitleDef = p.titleUnlocks.find((t) => t.equipped) ?? null;

  return (
    <div className="space-y-3">
      {/* 個人卡 */}
      <section className="rounded-3xl bg-[var(--surface)] px-5 py-5" aria-label="個人卡">
        <div className="flex items-center gap-4">
          {p.isGuest ? (
            <PlayerAvatar
              nickname={p.nickname}
              avatar={p.avatar}
              avatarIcon={p.avatarIcon}
              avatarFrame={p.avatarFrame}
              avatarImageUrl={p.avatarImageUrl}
              level={p.level}
              size={64}
            />
          ) : (
            <button
              type="button"
              onClick={editing ? () => requestLeave(() => setEditing(false)) : startEdit}
              aria-label="自訂頭像：上傳照片、選圖示、顏色與外框"
              aria-expanded={editing}
              className="shrink-0 rounded-full"
            >
              <PlayerAvatar
                nickname={p.nickname}
                avatar={p.avatar}
                avatarIcon={p.avatarIcon}
                avatarFrame={p.avatarFrame}
                avatarImageUrl={p.avatarImageUrl}
                level={p.level}
                size={64}
              />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 break-words text-xl font-black leading-tight">
              {p.nickname}
              <PlayerBadges rank={p.rank} equippedTitle={p.equippedTitle} nameplateStyle={p.nameplateStyle} fallbackLabel={p.title} />
              {p.isOwner && (
                <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 align-middle text-[11px] font-bold text-[var(--dim)]">
                  主人
                </span>
              )}
            </p>
            <p className="mt-0.5 text-sm font-bold" style={{ color: AMBER }}>
              Lv.{p.level} {p.title}
              {p.rank !== null && <span className="ml-2 text-[var(--dim)]">排行榜第 {p.rank} 名</span>}
            </p>
            <p className="mt-0.5 break-words text-[13px] text-[var(--dim)]">
              {p.motto ? `「${p.motto}」` : "還沒寫座右銘"}
              {p.joinedAtMs ? `・${fmtDateMs(p.joinedAtMs)} 加入` : ""}
            </p>
          </div>
        </div>
        <div
          className="mt-4 h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]"
          role="progressbar"
          aria-label={`經驗值 ${p.xpInLevel}/${p.xpForNext}，距離下一級還差 ${p.xpForNext - p.xpInLevel}`}
          aria-valuenow={p.xpInLevel}
          aria-valuemax={p.xpForNext}
        >
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${clamp((p.xpInLevel / Math.max(1, p.xpForNext)) * 100, 0, 100)}%`,
              background: "linear-gradient(90deg,#f5b544,#e5484d)",
            }}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <p className="num text-[12px] text-[var(--dim)]">
            經驗值 {p.xpInLevel}/{p.xpForNext}（總經驗 {fmtInt(p.totalXp)}，檢討分數越高升越快，賺賠不算經驗）
            {streak ? `・目前 ${streak}` : ""}
          </p>
          <FormDots form={p.recentForm} label />
        </div>
        {p.streakProtected && (
          <p className="mt-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-[12px] font-bold" role="status">
            連勝保護券生效中：最近一局虧損不中斷連勝顯示（不影響成就與排行榜成績）。
          </p>
        )}
        <div className={`mt-3 grid gap-2 ${p.isGuest ? "grid-cols-1" : "grid-cols-2"}`}>
          {!p.isGuest && (
            <button
              type="button"
              onClick={editing ? () => requestLeave(() => setEditing(false)) : startEdit}
              aria-expanded={editing}
              className="min-h-11 rounded-xl bg-[var(--surface-alt)] text-sm font-black"
            >
              {editing ? "取消編輯" : "編輯個人資料"}
            </button>
          )}
          <button
            type="button"
            onClick={() => requestLeave(onOpenLeaderboard)}
            className="min-h-11 rounded-xl bg-[var(--accent)] text-sm font-black text-[var(--on-accent)]"
          >
            看排行榜{p.rank !== null ? `（第 ${p.rank} 名）` : ""}
          </button>
        </div>
        {saved && !editing && (
          <p className="mt-2 text-center text-[13px] font-bold" style={{ color: DOWN }} role="status">
            已儲存，排行榜上的名字和頭像也更新了。
          </p>
        )}
        {!p.isGuest && (
          <button
            type="button"
            onClick={() => downloadStatsCard(p)}
            aria-label={`下載戰績圖（${p.cardStyle ? "已裝備的商店樣式" : "預設樣式"}）`}
            className="mt-2 min-h-11 w-full rounded-xl px-3 text-sm font-black"
            style={{ border: "1px solid var(--border)" }}
          >
            下載戰績圖{p.cardStyle ? "（商店樣式）" : "（預設樣式，商店有更多）"}
          </button>
        )}

        {editing && (
          <form
            className="mt-4 space-y-3 border-t border-[var(--border)] pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div>
              <label htmlFor="profile-nickname" className="text-[13px] font-bold">
                暱稱（排行榜上顯示的名字）
              </label>
              <input
                id="profile-nickname"
                {...FIELDS.updateProfile.nickname}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="例如：西瓜操盤手"
                className="mt-1 min-h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-base"
              />
              <p className="num mt-1 text-[12px] leading-relaxed text-[var(--dim)]">
                {p.nicknameFreeAvailable
                  ? "暱稱每 30 天可免費改 1 次，你目前有免費額度。"
                  : `免費改名額度已用掉，下次免費是 ${p.nextNicknameFreeAtMs ? fmtDateMs(p.nextNicknameFreeAtMs) : "30 天後"}；`}
                {p.nicknameCards > 0
                  ? `你有改暱稱卡 ${p.nicknameCards} 張，改名時會自動使用。`
                  : "沒有改暱稱卡，可到 K錢商店買（50 K錢）。"}
              </p>
            </div>
            <div>
              <label htmlFor="profile-motto" className="text-[13px] font-bold">
                座右銘（可留空）
              </label>
              <input
                id="profile-motto"
                {...FIELDS.updateProfile.motto}
                value={draftMotto}
                onChange={(e) => setDraftMotto(e.target.value)}
                placeholder="例如：停損先行，不追高"
                className="mt-1 min-h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-base"
              />
            </div>
            <fieldset>
              <legend className="text-[13px] font-bold">自訂頭像</legend>
              <div className="mt-2 flex items-center gap-4">
                <PlayerAvatar
                  nickname={draftName || p.nickname}
                  avatar={draftAvatar}
                  avatarIcon={draftIcon}
                  avatarFrame={draftFrame}
                  avatarImageUrl={p.avatarImageUrl}
                  level={p.level}
                  size={72}
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    aria-label="選擇頭像照片"
                    onChange={(e) => void onPickPhoto(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    disabled={photoBusy}
                    onClick={() => photoInputRef.current?.click()}
                    className="min-h-11 w-full rounded-xl bg-[var(--surface-alt)] px-3 text-sm font-black disabled:opacity-50"
                  >
                    {photoBusy ? "處理照片中…" : p.avatarImageUrl ? "換一張照片" : "上傳照片當頭像"}
                  </button>
                  {p.avatarImageUrl && (
                    <button
                      type="button"
                      disabled={photoBusy}
                      onClick={() => void onRemovePhoto()}
                      className="min-h-11 w-full rounded-xl px-3 text-sm font-bold text-[var(--dim)] disabled:opacity-50"
                      style={{ border: "1px solid var(--border)" }}
                    >
                      移除照片，改用圖示頭像
                    </button>
                  )}
                  <p className="text-[12px] leading-relaxed text-[var(--dim)]">
                    照片選好立刻套用、自動裁成正方形；圖示、顏色與外框按下方儲存才套用。
                    {p.avatarImageUrl ? "有照片時優先顯示照片。" : ""}
                  </p>
                </div>
              </div>
              {photoError && (
                <p className="mt-2 rounded-lg bg-[#3d1620] px-3 py-2 text-[13px] font-semibold text-[#f87171]" role="alert">
                  {photoError}
                </p>
              )}

              <p className="mt-4 text-[13px] font-bold">圖示</p>
              <div className="mt-2 grid grid-cols-6 gap-2 sm:grid-cols-9">
                {AVATAR_ICON_KEYS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDraftIcon(key)}
                    aria-pressed={draftIcon === key}
                    aria-label={`頭像圖示：${AVATAR_ICONS[key].label}`}
                    className="flex min-h-11 items-center justify-center rounded-full p-1"
                    style={{
                      outline: draftIcon === key ? "3px solid var(--accent)" : "3px solid transparent",
                      outlineOffset: 1,
                    }}
                  >
                    <PlayerAvatar
                      nickname={draftName || p.nickname}
                      avatar={draftAvatar}
                      avatarIcon={key}
                      size={38}
                    />
                  </button>
                ))}
              </div>

              <p className="mt-4 text-[13px] font-bold">底色</p>
              <div className="mt-2 grid grid-cols-5 gap-2 sm:grid-cols-10">
                {AVATAR_KEYS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDraftAvatar(key)}
                    aria-pressed={draftAvatar === key}
                    aria-label={`頭像底色：${AVATAR_STYLES[key].label}`}
                    className="flex min-h-11 items-center justify-center rounded-full p-1"
                    style={{
                      outline: draftAvatar === key ? "3px solid var(--accent)" : "3px solid transparent",
                      outlineOffset: 1,
                    }}
                  >
                    <PlayerAvatar
                      nickname={draftName || p.nickname}
                      avatar={key}
                      avatarIcon={draftIcon}
                      size={38}
                    />
                  </button>
                ))}
              </div>

              <p className="mt-4 text-[13px] font-bold">
                外框
                <span className="ml-2 text-[11px] font-semibold text-[var(--dim)]">
                  稀有度：普通 → 稀有 → 史詩 → 傳奇 → 神話，升級、解成就或到 K錢商店購買解鎖；外框流光會轉，越稀有轉越快，還有掃光、光暈與粒子
                </span>
              </p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {p.frameUnlocks.map((fu) => {
                  const rarity = RARITY_META[fu.rarity];
                  const selected = draftFrame === fu.frame;
                  return (
                    <button
                      key={fu.frame}
                      type="button"
                      disabled={!fu.unlocked}
                      onClick={() => setDraftFrame(fu.frame)}
                      aria-pressed={selected}
                      aria-label={`頭像外框：${AVATAR_FRAMES[fu.frame].label}，${rarity.label}${fu.unlocked ? "" : `，未解鎖，${fu.condition}`}`}
                      className="flex min-h-11 items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left disabled:opacity-60"
                      style={{
                        background: "var(--surface-alt)",
                        outline: selected
                          ? `3px solid ${rarity.color}`
                          : "3px solid transparent",
                        outlineOffset: 1,
                      }}
                    >
                      <PlayerAvatar
                        nickname={draftName || p.nickname}
                        avatar={draftAvatar}
                        avatarIcon={draftIcon}
                        avatarFrame={fu.frame}
                        size={38}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[13px] font-black">
                          {AVATAR_FRAMES[fu.frame].label}
                          <span
                            className="rounded-full px-1.5 py-px text-[10px] font-black text-white"
                            style={{ background: rarity.color }}
                          >
                            {rarity.label}
                          </span>
                          {!fu.unlocked && (
                            <Lock size={13} className="text-[var(--dim)]" aria-hidden="true" />
                          )}
                        </span>
                        <span className="block text-[11px] leading-snug text-[var(--dim)]">
                          {fu.unlocked ? "已解鎖" : fu.condition}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
            {formError && (
              <p className="rounded-lg bg-[#3d1620] px-3 py-2 text-[13px] font-semibold text-[#f87171]" role="alert">
                {formError}
              </p>
            )}
            {isDirty && (
              <p className="text-center text-[12px] font-bold" style={{ color: AMBER }} role="status">
                有未儲存變更（{changedFields.join("、")}），記得按儲存；直接離開會先提醒你。
              </p>
            )}
            <button
              type="submit"
              disabled={save.isPending}
              className="min-h-12 w-full rounded-xl bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-50"
            >
              {save.isPending ? "儲存中…" : "儲存個人資料"}
            </button>
          </form>
        )}
      </section>

      {!p.isGuest && (
        <CollapsibleSection
          title="稱號櫃"
          summary={
            equippedTitleDef
              ? `裝備中：${equippedTitleDef.label}${p.equippedTitle ? "" : "（暫時失效）"}・已解鎖 ${unlockedTitleCount}/${p.titleUnlocks.length}`
              : `未裝備・已解鎖 ${unlockedTitleCount}/${p.titleUnlocks.length}，點開挑一個裝上`
          }
        >
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--dim)]">
            點已解鎖的稱號立刻裝備到暱稱旁（個人資料、頂部、大廳、排行榜都看得到），再點一次卸下。
            稀有度：普通 → 稀有 → 史詩 → 傳奇 → 神話；稀有以上的稱號名牌兩邊會長翅膀，
            越稀有翅膀越大，傳奇、神話還會扇動，排行榜前三名標籤也有金銀銅翅膀。
            名次稱號看全部時間累計損益名次，掉出名次暫時不顯示，回到名次自動恢復。
            商店稱號（初出茅廬等 6 個）到 K錢商店購買後也會出現在這裡。
          </p>
          {titleStatus && (
            <p className="mt-2 text-[13px] font-bold" style={{ color: DOWN }} role="status">
              {titleStatus}
            </p>
          )}
          {titleError && (
            <p className="mt-2 rounded-lg bg-[#3d1620] px-3 py-2 text-[13px] font-semibold text-[#f87171]" role="alert">
              {titleError}
            </p>
          )}
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {p.titleUnlocks.map((t) => {
              const rarity = RARITY_META[t.rarity];
              const lapsed = t.equipped && !t.unlocked;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={(!t.unlocked && !t.equipped) || equipTitle.isPending}
                  onClick={() => equipTitle.mutate(t.equipped ? null : t.id)}
                  aria-pressed={t.equipped}
                  aria-label={`稱號：${t.label}，${rarity.label}${t.equipped ? "，裝備中，點一下卸下" : t.unlocked ? "，點一下裝備" : `，未解鎖，${t.condition}`}`}
                  className="min-h-11 rounded-2xl px-3 py-2.5 text-left disabled:opacity-60"
                  style={{
                    background: t.equipped
                      ? `color-mix(in srgb, ${rarity.color} 18%, var(--surface))`
                      : "var(--surface-alt)",
                    outline: t.equipped ? `3px solid ${rarity.color}` : "3px solid transparent",
                    outlineOffset: 1,
                  }}
                >
                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-black">
                    {/* 稀有以上直接預覽翅膀名牌的樣子（含未解鎖，先看得到目標） */}
                    <WingedPlate spec={TITLE_WINGS[t.rarity] ?? null} scale={0.9}>
                      {TITLE_WINGS[t.rarity] ? (
                        <span
                          className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[13px] font-black leading-tight"
                          style={{
                            background: `color-mix(in srgb, ${rarity.color} 18%, var(--surface))`,
                            border: `1px solid ${rarity.color}`,
                          }}
                        >
                          {t.label}
                        </span>
                      ) : (
                        <span>{t.label}</span>
                      )}
                    </WingedPlate>
                    <span
                      className="rounded-full px-1.5 py-px text-[10px] font-black text-white"
                      style={{ background: rarity.color }}
                    >
                      {rarity.label}
                    </span>
                    {t.equipped && (
                      <span className="rounded-full bg-[var(--accent)] px-1.5 py-px text-[10px] font-black text-[var(--on-accent)]">
                        {lapsed ? "裝備中（暫時失效）" : "裝備中"}
                      </span>
                    )}
                    {!t.unlocked && !t.equipped && (
                      <Lock size={13} className="text-[var(--dim)]" aria-hidden="true" />
                    )}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-[var(--dim)]">
                    {lapsed
                      ? `目前未達條件（${t.condition}），暫時不顯示；回到條件自動恢復，點一下可卸下。`
                      : t.unlocked
                        ? t.equipped
                          ? "點一下卸下"
                          : `已解鎖・${t.condition}`
                        : t.condition}
                  </span>
                </button>
              );
            })}
          </div>
          {p.equippedTitleId !== null && (
            <button
              type="button"
              disabled={equipTitle.isPending}
              onClick={() => equipTitle.mutate(null)}
              className="mt-2 min-h-11 w-full rounded-xl px-3 text-sm font-bold text-[var(--dim)] disabled:opacity-50"
              style={{ border: "1px solid var(--border)" }}
            >
              不裝備稱號
            </button>
          )}
        </CollapsibleSection>
      )}

      <PlayerStatsSections
        p={p}
        emptyTitle={p.isGuest ? "訪客模式" : "還沒有戰績"}
        emptyText={
          p.isGuest
            ? "你是用公開連結進來的訪客，可以看排行榜，但戰績沒辦法記在你名下。用你自己的 Muse 打開這個空間，就能取暱稱、開局、登上排行榜。"
            : "打完第一局（當沖、波段或真實歷史都可以），這裡就會出現你的勝率、最佳單局、成就，名字也會登上排行榜。先取個暱稱，再去開局吧。"
        }
      />

      <CollapsibleSection title="快速入口" summary="排行榜・復盤統計・報告">
        <div className="mt-1 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => requestLeave(onOpenLeaderboard)} className="min-h-11 rounded-xl bg-[var(--surface-alt)] text-sm font-bold">
            排行榜
          </button>
          <button type="button" onClick={() => requestLeave(onOpenShop)} className="min-h-11 rounded-xl bg-[var(--surface-alt)] text-sm font-bold">
            K錢商店
          </button>
          <button type="button" onClick={() => requestLeave(onOpenLearning)} className="min-h-11 rounded-xl bg-[var(--surface-alt)] text-sm font-bold">
            復盤統計
          </button>
          {onOpenGamePanel && (
            <>
              <button type="button" onClick={() => requestLeave(() => onOpenGamePanel("report"))} className="min-h-11 rounded-xl bg-[var(--surface-alt)] text-sm font-bold">
                本局績效報告
              </button>
              <button type="button" onClick={() => requestLeave(() => onOpenGamePanel("log"))} className="min-h-11 rounded-xl bg-[var(--surface-alt)] text-sm font-bold">
                交易日誌
              </button>
              <button type="button" onClick={() => requestLeave(() => onOpenGamePanel("reviews"))} className="min-h-11 rounded-xl bg-[var(--surface-alt)] text-sm font-bold">
                每筆檢討
              </button>
            </>
          )}
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-[var(--dim)]">
          戰績只計打完的局（含手續費與稅）；放棄或換一檔的局不計入。把這個空間分享給朋友，
          他們打完的局會用自己的名字一起上排行榜。
        </p>
      </CollapsibleSection>

      {/* 未儲存離開確認：儲存並離開／不儲存離開／繼續編輯 */}
      {pendingLeave && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 px-4"
          role="alertdialog"
          aria-modal="true"
          aria-label="個人資料還沒儲存"
          onClick={leaveKeepEditing}
        >
          <div
            className="sheet-in w-full max-w-sm rounded-3xl bg-[var(--surface)] px-5 py-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-black">你改了個人資料，還沒儲存</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              改了：{changedFields.join("、")}。現在離開的話，這些變更就不會套用。
              （頭像照片是即選即套用，不受影響。）
            </p>
            {leaveError && (
              <p className="mt-3 rounded-lg bg-[#3d1620] px-3 py-2 text-[13px] font-semibold text-[#f87171]" role="alert">
                {leaveError}
              </p>
            )}
            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={leaveSave}
                disabled={save.isPending}
                className="min-h-12 w-full rounded-xl bg-[var(--accent)] text-sm font-black text-[var(--on-accent)] disabled:opacity-50"
              >
                {save.isPending ? "儲存中…" : "儲存並離開"}
              </button>
              <button
                type="button"
                onClick={leaveDiscard}
                disabled={save.isPending}
                className="min-h-12 w-full rounded-xl bg-[var(--surface-alt)] text-sm font-black disabled:opacity-50"
                style={{ color: UP }}
              >
                不儲存離開
              </button>
              <button
                type="button"
                onClick={leaveKeepEditing}
                disabled={save.isPending}
                autoFocus
                className="min-h-12 w-full rounded-xl text-sm font-black disabled:opacity-50"
                style={{ border: "1px solid var(--border)" }}
              >
                繼續編輯
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- K錢商店（v1.1 批次 B）----------
// 六分頁：頭像框、稱號、名牌特效、戰績圖樣式、便利券、行情包。
// 只賣外觀與便利項目，不影響交易結果與排行榜成績；神話級不販售。
// 點商品即時預覽到自己的頭像/名牌；500 以上購買前二次確認；
// 已擁有商品灰階顯示，頂部預覽仍看得到原色。
const SHOP_TABS = [
  { key: "frame", label: "頭像框" },
  { key: "title", label: "稱號" },
  { key: "nameplate", label: "名牌特效" },
  { key: "card", label: "戰績圖樣式" },
  { key: "ticket", label: "便利券" },
  { key: "pack", label: "行情包" },
] as const;
type ShopTabKey = (typeof SHOP_TABS)[number]["key"];

interface CardStyleDef {
  label: string;
  bg: [string, string];
  border: string;
  accent: string;
  text: string;
  sub: string;
}
const CARD_STYLES: Record<string, CardStyleDef> = {
  "card-default": {
    label: "預設深藍",
    bg: ["#16202e", "#0d141f"],
    border: "#334155",
    accent: "#f5b544",
    text: "#e8ecf1",
    sub: "#93a1b3",
  },
  "card-classic": {
    label: "經典黑金",
    bg: ["#1a1a1a", "#000000"],
    border: "#f5b700",
    accent: "#f5b700",
    text: "#fff7d6",
    sub: "#c9b458",
  },
  "card-ocean": {
    label: "海洋藍",
    bg: ["#0c4a6e", "#082f49"],
    border: "#38bdf8",
    accent: "#7dd3fc",
    text: "#f0f9ff",
    sub: "#bae6fd",
  },
  "card-sakura": {
    label: "櫻花粉",
    bg: ["#fdf2f8", "#fce7f3"],
    border: "#db2777",
    accent: "#be185d",
    text: "#500724",
    sub: "#9d174d",
  },
  "card-galaxy": {
    label: "星河紫",
    bg: ["#2e1065", "#0f0524"],
    border: "#a855f7",
    accent: "#e9d5ff",
    text: "#faf5ff",
    sub: "#c4b5fd",
  },
};

// 戰績圖下載：用裝備中的商店樣式（沒裝備用預設）畫 PNG。
function downloadStatsCard(p: Profile) {
  const style = CARD_STYLES[p.cardStyle ?? "card-default"] ?? CARD_STYLES["card-default"];
  if (!style) return;
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const grad = ctx.createLinearGradient(0, 0, 1080, 1350);
  grad.addColorStop(0, style.bg[0]);
  grad.addColorStop(1, style.bg[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 1350);
  ctx.strokeStyle = style.border;
  ctx.lineWidth = 14;
  ctx.strokeRect(36, 36, 1008, 1278);
  ctx.textAlign = "center";
  ctx.fillStyle = style.accent;
  ctx.font = "900 54px 'Noto Sans TC', sans-serif";
  ctx.fillText("裸K交易練習・戰績圖", 540, 150);
  ctx.fillStyle = style.text;
  ctx.font = "900 96px 'Noto Sans TC', sans-serif";
  ctx.fillText(p.nickname, 540, 290);
  ctx.fillStyle = style.sub;
  ctx.font = "700 44px 'Noto Sans TC', sans-serif";
  ctx.fillText(
    `Lv.${p.level} ${p.title}${p.rank ? `・排行榜第 ${p.rank} 名` : ""}`,
    540,
    365,
  );
  if (p.equippedTitle) {
    ctx.fillStyle = style.accent;
    ctx.font = "900 46px 'Noto Sans TC', sans-serif";
    ctx.fillText(`稱號「${p.equippedTitle.label}」`, 540, 440);
  }
  const stats: [string, string][] = [
    ["累計總損益", fmtSigned(p.totalPnl)],
    ["累計總獲利", `+${fmtInt(p.totalProfit)}`],
    ["累計總虧損", `−${fmtInt(p.totalLoss)}`],
    ["完成局數", `${p.gamesFinished} 局`],
    ["勝率", p.gameWinRate !== null ? `${p.gameWinRate.toFixed(0)}%` : "—"],
    ["平均檢討分", p.avgScore !== null ? `${p.avgScore.toFixed(0)} 分` : "—"],
    ["最佳單局", p.bestGamePnl !== null ? fmtSigned(p.bestGamePnl) : "—"],
    [
      "目前連勝",
      p.currentStreak > 0
        ? `${p.currentStreak} 連勝`
        : p.currentStreak < 0
          ? `${-p.currentStreak} 連敗`
          : "—",
    ],
  ];
  stats.forEach(([label, value], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = col === 0 ? 300 : 780;
    const y = 570 + row * 150;
    ctx.fillStyle = style.sub;
    ctx.font = "700 38px 'Noto Sans TC', sans-serif";
    ctx.fillText(label, x, y);
    ctx.fillStyle = style.text;
    ctx.font = "900 58px 'Noto Sans TC', sans-serif";
    ctx.fillText(value, x, y + 72);
  });
  ctx.fillStyle = style.sub;
  ctx.font = "600 34px 'Noto Sans TC', sans-serif";
  ctx.fillText("比的不是誰賺最多，而是誰的決策最穩、最有紀律。", 540, 1210);
  ctx.font = "500 30px 'Noto Sans TC', sans-serif";
  ctx.fillText(
    `教育用模擬，歷史績效不代表未來，不構成投資建議・${fmtDateMs(Date.now())}`,
    540,
    1265,
  );
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `裸K戰績圖-${p.nickname}.png`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }, "image/png");
}

function ShopPanel({
  currentUnfinished,
  startPending,
  onStartPack,
  onOpenProfile,
}: {
  currentUnfinished: boolean;
  startPending: boolean;
  onStartPack: (packId: string) => void;
  onOpenProfile: () => void;
}) {
  const queryClient = useQueryClient();
  const shop = useQuery({ queryKey: ["shop"], queryFn: () => api.getShop({}) });
  const profile = useQuery({ queryKey: ["profile"], queryFn: () => api.getProfile({}) });
  const [tab, setTab] = useState<ShopTabKey>("frame");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [confirmItem, setConfirmItem] = useState<ShopItem | null>(null);
  const [success, setSuccess] = useState<{ message: string; item: ShopItem } | null>(null);
  const [packConfirm, setPackConfirm] = useState<ShopItem | null>(null);
  const [notice, setNotice] = useState("");

  const applyShop = (next: Shop) => {
    queryClient.setQueryData(["shop"], next);
    void queryClient.invalidateQueries({ queryKey: ["kmoney"] });
    void queryClient.invalidateQueries({ queryKey: ["profile"] });
    void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
  };
  const buy = useMutation({
    mutationFn: (item: ShopItem) => api.buyShopItem({ itemId: item.id }),
    onSuccess: (res, item) => {
      applyShop(res.shop);
      setConfirmItem(null);
      setNotice("");
      setSuccess({ message: res.message, item });
    },
    onError: (e) => {
      setConfirmItem(null);
      setNotice(e.message);
    },
  });
  const equip = useMutation({
    mutationFn: (args: { slot: ShopItem["slot"]; itemId: string | null }) =>
      api.equipShopItem({
        slot: args.slot as "frame" | "title" | "nameplate" | "card" | "replay",
        itemId: args.itemId,
      }),
    onSuccess: (res) => {
      applyShop(res.shop);
      setNotice(res.message);
      setSuccess(null);
    },
    onError: (e) => setNotice(e.message),
  });
  const makeup = useMutation({
    mutationFn: () => api.useMakeupTicket({}),
    onSuccess: (res) => {
      applyShop(res.shop);
      setNotice(res.message);
      setSuccess(null);
    },
    onError: (e) => setNotice(e.message),
  });
  const autoUse = useMutation({
    mutationFn: (on: boolean) => api.setTicketAutoUse({ autoUseStreakSave: on }),
    onSuccess: (res) => {
      applyShop(res.shop);
      setNotice(res.message);
    },
    onError: (e) => setNotice(e.message),
  });

  if (shop.isLoading) {
    return <p className="py-8 text-center text-sm text-[var(--dim)]">讀取商店中…</p>;
  }
  if (shop.isError || !shop.data) {
    return (
      <p className="rounded-lg bg-[#3d1620] px-3 py-2 text-center text-[13px] font-semibold text-[#f87171]" role="alert">
        商店讀取失敗，請關閉後再打開一次。
      </p>
    );
  }
  const data = shop.data;
  const p = profile.data;
  const items = data.items.filter((i) => i.tab === tab);
  const previewItem = data.items.find((i) => i.id === previewId) ?? null;
  const previewFrame = (
    previewItem?.slot === "frame" ? previewItem.visual : (p?.avatarFrame ?? "none")
  ) as AvatarFrame;
  const previewTitle =
    previewItem?.slot === "title"
      ? { label: previewItem.name, rarity: previewItem.rarity }
      : (p?.equippedTitle ?? null);
  const previewWing =
    previewItem?.slot === "nameplate"
      ? previewItem.visual
      : (p?.nameplateStyle ?? null);
  const previewCardStyle =
    previewItem?.slot === "card"
      ? previewItem.visual
      : (p?.cardStyle ?? "card-default");
  const cardStyle = CARD_STYLES[previewCardStyle] ?? CARD_STYLES["card-default"];
  const busy = buy.isPending || equip.isPending || makeup.isPending || autoUse.isPending;

  const requestBuy = (item: ShopItem) => {
    setNotice("");
    if (item.price >= data.confirmAbove) setConfirmItem(item);
    else buy.mutate(item);
  };
  const requestStartPack = (item: ShopItem) => {
    if (currentUnfinished) setPackConfirm(item);
    else onStartPack(item.id);
  };

  return (
    <div className="space-y-3">
      {/* 商店頂部：餘額與今日已獲得/上限＋即時預覽 */}
      <section
        className="sticky top-14 z-[5] rounded-2xl bg-[var(--surface)] px-4 py-3 shadow-sm"
        aria-label="商店餘額與預覽"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="num flex items-center gap-1.5 text-base font-black">
            <KMoneyIcon size={22} />
            K錢 {fmtInt(data.balance)}
          </p>
          <p className="num text-[12px] font-semibold text-[var(--dim)]">
            今日已獲得 {data.todayEarned} / {data.dailyCap}
          </p>
          <p className="ml-auto text-[11px] font-semibold text-[var(--dim)]">
            只賣外觀與便利，不影響成績
          </p>
        </div>
        <div className="mt-2.5 flex items-center gap-3">
          <PlayerAvatar
            nickname={p?.nickname ?? "玩家"}
            avatar={p?.avatar ?? "amber"}
            avatarIcon={p?.avatarIcon ?? "initial"}
            avatarFrame={previewFrame}
            avatarImageUrl={p?.avatarImageUrl ?? null}
            level={p?.level ?? 1}
            size={48}
          />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm font-black">
              {p?.nickname ?? "玩家"}
              <PlayerBadges
                rank={p?.rank}
                equippedTitle={previewTitle}
                nameplateStyle={previewWing}
                fallbackLabel={p?.title}
              />
            </p>
            <p className="text-[11px] text-[var(--dim)]" role="status">
              {previewItem
                ? `預覽中：「${previewItem.name}」套用到你的頭像/名牌，買了裝備才會真的換上。`
                : "點任一商品，先預覽套用到你的頭像與名牌。"}
            </p>
          </div>
          {cardStyle && (
            <div
              className="hidden h-14 w-24 shrink-0 flex-col items-center justify-center rounded-lg px-1 text-center min-[420px]:flex"
              style={{
                background: `linear-gradient(135deg, ${cardStyle.bg[0]}, ${cardStyle.bg[1]})`,
                border: `2px solid ${cardStyle.border}`,
                color: cardStyle.text,
              }}
              aria-label={`戰績圖預覽：${cardStyle.label}`}
              role="img"
            >
              <span className="max-w-full truncate text-[11px] font-black">
                {p?.nickname ?? "玩家"}
              </span>
              <span className="num text-[10px]" style={{ color: cardStyle.sub }}>
                累計 {p ? fmtSigned(p.totalPnl) : "—"}
              </span>
            </div>
          )}
          {previewItem && (
            <button
              type="button"
              onClick={() => setPreviewId(null)}
              className="min-h-11 shrink-0 rounded-xl bg-[var(--surface-alt)] px-3 text-[13px] font-black"
            >
              清除預覽
            </button>
          )}
        </div>
        {data.isGuest && (
          <p className="mt-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-[13px] font-semibold" role="note">
            訪客模式只能預覽商品；用你自己的 Muse 打開這個空間，就能賺 K錢購買與裝備。
          </p>
        )}
      </section>

      {notice && (
        <p className="rounded-xl bg-[var(--surface)] px-4 py-2.5 text-[13px] font-bold" role="status">
          {notice}
        </p>
      )}

      {/* 分頁 */}
      <nav className="grid grid-cols-3 gap-1.5 sm:grid-cols-6" aria-label="商店分頁">
        {SHOP_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            aria-pressed={tab === t.key}
            aria-label={`商店分頁：${t.label}`}
            className="min-h-11 rounded-xl px-2 text-[13px] font-black"
            style={
              tab === t.key
                ? { background: "var(--accent)", color: "var(--on-accent)" }
                : { background: "var(--surface)", color: "var(--dim)" }
            }
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === "ticket" && (
        <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm" aria-label="我的便利券">
          <h3 className="font-black">我的便利券</h3>
          <div className="mt-2 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="num min-w-0 flex-1">
                <strong>補簽券 {data.tickets.makeup} 張</strong>
                <span className="block text-[12px] text-[var(--dim)]">
                  連續天數 {data.tickets.streakDays} 天
                  {data.tickets.makeupEligible
                    ? "・昨天漏掉了，現在可用補簽券補上"
                    : "・昨天漏掉、今天還沒完成局時可用"}
                </span>
              </p>
              <button
                type="button"
                disabled={busy || data.isGuest || data.tickets.makeup <= 0 || !data.tickets.makeupEligible}
                onClick={() => makeup.mutate()}
                aria-label="使用補簽券補上昨天"
                className="min-h-11 shrink-0 rounded-xl bg-[var(--accent)] px-4 font-black text-[var(--on-accent)] disabled:opacity-40"
              >
                {makeup.isPending ? "使用中…" : "使用補簽券"}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="num min-w-0 flex-1">
                <strong>連勝保護券 {data.tickets.streakSave} 張</strong>
                <span className="block text-[12px] text-[var(--dim)]">
                  2 連勝以上輸掉一局時自動使用，連勝顯示不斷（不影響成就與排行榜成績）
                </span>
              </p>
              <button
                type="button"
                disabled={busy || data.isGuest}
                onClick={() => autoUse.mutate(!data.tickets.autoUseStreakSave)}
                aria-pressed={data.tickets.autoUseStreakSave}
                aria-label={`連勝保護券自動使用${data.tickets.autoUseStreakSave ? "已開啟，點一下關閉" : "已關閉，點一下開啟"}`}
                className="min-h-11 shrink-0 rounded-xl bg-[var(--surface-alt)] px-4 font-black disabled:opacity-40"
              >
                自動使用：{data.tickets.autoUseStreakSave ? "開" : "關"}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="num min-w-0 flex-1">
                <strong>改暱稱卡 {data.tickets.nicknameCards} 張</strong>
                <span className="block text-[12px] text-[var(--dim)]">
                  {data.tickets.nicknameFreeAvailable
                    ? "暱稱每 30 天免費改 1 次，你目前有免費額度"
                    : `免費額度已用掉，下次免費 ${data.tickets.nextNicknameFreeAtMs ? fmtDateMs(data.tickets.nextNicknameFreeAtMs) : "30 天後"}，改名時自動用卡`}
                </span>
              </p>
              <button
                type="button"
                onClick={onOpenProfile}
                aria-label="去個人資料改暱稱"
                className="min-h-11 shrink-0 rounded-xl bg-[var(--surface-alt)] px-4 font-black"
              >
                去改暱稱
              </button>
            </div>
          </div>
        </section>
      )}

      {tab === "pack" && (
        <p className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-[13px] leading-relaxed text-[var(--dim)]" role="note">
          練習行情包是波段日K專練指定盤型，買一次永久擁有、可以重複練。
          練習局<strong className="text-[var(--text)]">不計入排行榜、戰績、經驗與 K錢</strong>，
          專心練盤型，不用怕輸了掉名次。
        </p>
      )}
      {tab === "card" && (
        <p className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-[13px] leading-relaxed text-[var(--dim)]" role="note">
          戰績圖樣式裝備後，到個人資料按「下載戰績圖」就會套用；
          復盤動畫風格裝備後，每筆檢討的買賣差價動畫會換風格。都只換外觀。
        </p>
      )}

      {/* 商品格：手機兩欄、電腦四欄 */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {items.map((item) => (
          <ShopItemCard
            key={item.id}
            item={item}
            shop={data}
            profile={p}
            busy={busy || startPending}
            previewing={previewId === item.id}
            onPreview={() => setPreviewId(item.id)}
            onBuy={() => requestBuy(item)}
            onEquip={(itemId) => equip.mutate({ slot: item.slot, itemId })}
            onStartPack={() => requestStartPack(item)}
          />
        ))}
      </div>

      <p className="text-[12px] leading-relaxed text-[var(--dim)]">
        商店規則：固定價格、不使用隨機抽獎；神話級外觀僅限成就或 Boss 掉落，不販售。
        每季上架 1–2 件限定外觀，下架後不再販售（已擁有可繼續裝備）。
        不販售提示、額外下單次數、延長局長、更好的滑價或手續費等影響成績的項目。
        K錢不設儲值、不接真錢、不能換現金或實物、玩家之間不能轉讓。
      </p>

      {/* 500 以上二次確認 */}
      {confirmItem && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 px-4"
          role="alertdialog"
          aria-modal="true"
          aria-label={`確認購買「${confirmItem.name}」`}
          onClick={() => setConfirmItem(null)}
        >
          <div
            className="sheet-in w-full max-w-sm rounded-3xl bg-[var(--surface)] px-5 py-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-black">確定購買「{confirmItem.name}」？</h2>
            <div className="num mt-2 space-y-1 text-sm leading-relaxed text-[var(--dim)]">
              <p>價格：{fmtInt(confirmItem.price)} K錢</p>
              <p>
                目前餘額 {fmtInt(data.balance)}，買完剩{" "}
                {fmtInt(data.balance - confirmItem.price)} K錢。
              </p>
              <p>這是外觀/便利項目，不影響交易結果與排行榜成績。</p>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmItem(null)}
                className="min-h-12 rounded-xl bg-[var(--surface-alt)] font-black"
              >
                先不要
              </button>
              <button
                type="button"
                autoFocus
                disabled={buy.isPending}
                onClick={() => buy.mutate(confirmItem)}
                aria-label={`確定花 ${confirmItem.price} K錢購買「${confirmItem.name}」`}
                className="min-h-12 rounded-xl bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-50"
              >
                {buy.isPending ? "購買中…" : "確定購買"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 購買成功：要現在裝備嗎 */}
      {success && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 px-4"
          role="alertdialog"
          aria-modal="true"
          aria-label="購買成功"
          onClick={() => setSuccess(null)}
        >
          <div
            className="sheet-in w-full max-w-sm rounded-3xl bg-[var(--surface)] px-5 py-5"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="flex items-center gap-2 text-lg font-black">
              <KMoneyIcon size={24} /> 購買成功
            </p>
            <p className="num mt-2 text-sm leading-relaxed text-[var(--dim)]">
              {success.message}
              <span className="block">目前餘額 {fmtInt(data.balance)} K錢。</span>
            </p>
            <div className="mt-4 space-y-2">
              {["frame", "title", "nameplate", "card", "replay"].includes(success.item.slot) && (
                <button
                  type="button"
                  autoFocus
                  disabled={equip.isPending}
                  onClick={() =>
                    equip.mutate({ slot: success.item.slot, itemId: success.item.id })
                  }
                  aria-label={`現在裝備「${success.item.name}」`}
                  className="min-h-12 w-full rounded-xl bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-50"
                >
                  {equip.isPending ? "裝備中…" : "現在裝備"}
                </button>
              )}
              {success.item.slot === "pack" && (
                <button
                  type="button"
                  autoFocus
                  disabled={startPending}
                  onClick={() => {
                    const item = success.item;
                    setSuccess(null);
                    requestStartPack(item);
                  }}
                  aria-label={`開始練習「${success.item.name}」`}
                  className="min-h-12 w-full rounded-xl bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-50"
                >
                  開始練習
                </button>
              )}
              {success.item.visual === "makeup" && data.tickets.makeupEligible && (
                <button
                  type="button"
                  autoFocus
                  disabled={makeup.isPending}
                  onClick={() => makeup.mutate()}
                  aria-label="現在使用補簽券補上昨天"
                  className="min-h-12 w-full rounded-xl bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-50"
                >
                  {makeup.isPending ? "使用中…" : "現在使用補簽券"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSuccess(null)}
                className="min-h-12 w-full rounded-xl bg-[var(--surface-alt)] font-black"
              >
                稍後再說
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 練習包開局確認（目前這局未打完） */}
      {packConfirm && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 px-4"
          role="alertdialog"
          aria-modal="true"
          aria-label={`確認開始練習「${packConfirm.name}」`}
          onClick={() => setPackConfirm(null)}
        >
          <div
            className="sheet-in w-full max-w-sm rounded-3xl bg-[var(--surface)] px-5 py-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-black">開始「{packConfirm.name}」練習？</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              目前這局還沒打完，開始練習會放棄這一局（不計入跨局累計）。
              練習局本身也不計排行榜、戰績與 K錢。
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPackConfirm(null)}
                className="min-h-12 rounded-xl bg-[var(--surface-alt)] font-black"
              >
                先打完這局
              </button>
              <button
                type="button"
                autoFocus
                disabled={startPending}
                onClick={() => {
                  const item = packConfirm;
                  setPackConfirm(null);
                  onStartPack(item.id);
                }}
                aria-label={`確定開始練習「${packConfirm.name}」`}
                className="min-h-12 rounded-xl bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-50"
              >
                {startPending ? "開局中…" : "確定開始練習"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ShopItemCard({
  item,
  shop,
  profile,
  busy,
  previewing,
  onPreview,
  onBuy,
  onEquip,
  onStartPack,
}: {
  item: ShopItem;
  shop: Shop;
  profile: Profile | undefined;
  busy: boolean;
  previewing: boolean;
  onPreview: () => void;
  onBuy: () => void;
  onEquip: (itemId: string | null) => void;
  onStartPack: () => void;
}) {
  const rarity = RARITY_META[item.rarity];
  const isTicket = item.slot === "ticket";
  const limitReached =
    (item.weeklyLimit !== null && item.purchasedThisWeek >= item.weeklyLimit) ||
    item.nextAvailableAtMs !== null;
  const insufficient = shop.balance < item.price;
  const seasonBlocked = item.seasonState !== "available" && !item.owned;

  let buttonLabel: string;
  let buttonAction: (() => void) | null = null;
  let primary = false;
  if (shop.isGuest) {
    buttonLabel = "訪客不能購買";
  } else if (item.slot === "pack" && item.owned) {
    buttonLabel = "開始練習";
    buttonAction = onStartPack;
    primary = true;
  } else if (!isTicket && item.owned && item.equipped) {
    buttonLabel = "裝備中（點一下卸下）";
    buttonAction = () => onEquip(null);
  } else if (!isTicket && item.owned) {
    buttonLabel = "裝備";
    buttonAction = () => onEquip(item.id);
    primary = true;
  } else if (seasonBlocked) {
    buttonLabel = item.seasonState === "ended" ? "已下架" : "尚未上架";
  } else if (limitReached) {
    buttonLabel =
      item.weeklyLimit !== null ? "本週已達限購" : "30 天內已買過";
  } else if (insufficient) {
    buttonLabel = `K錢不足・還差 ${item.price - shop.balance}`;
  } else {
    buttonLabel = `購買・${fmtInt(item.price)} K錢`;
    buttonAction = onBuy;
    primary = true;
  }

  const limitText = item.seasonLabel
    ? `${item.seasonLabel} ${item.seasonFrom}～${item.seasonTo}`
    : item.weeklyLimit !== null
      ? `每週限購 ${item.weeklyLimit} 張・本週已買 ${item.purchasedThisWeek}`
      : item.limitDays !== null
        ? item.nextAvailableAtMs
          ? `每 ${item.limitDays} 天限購 1 張・下次 ${fmtDateMs(item.nextAvailableAtMs)}`
          : `每 ${item.limitDays} 天限購 1 張`
        : null;

  return (
    <article
      className="flex flex-col rounded-2xl bg-[var(--surface)] p-3"
      style={{
        border: `2px solid ${previewing ? "var(--accent)" : rarity.color}`,
      }}
      aria-label={`${item.name}，${rarity.label}，${item.price} K錢${item.owned ? "，已擁有" : ""}${item.equipped ? "，裝備中" : ""}`}
    >
      <button
        type="button"
        onClick={onPreview}
        aria-label={`預覽「${item.name}」套用到我的頭像與名牌`}
        aria-pressed={previewing}
        className="flex min-h-[84px] w-full items-center justify-center rounded-xl bg-[var(--surface-alt)] px-2 py-2"
      >
        <span
          className="flex items-center justify-center"
          style={
            item.owned && !isTicket
              ? { filter: "grayscale(0.85)", opacity: 0.75 }
              : undefined
          }
        >
          <ShopItemVisual item={item} profile={profile} />
        </span>
      </button>
      <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm font-black leading-tight">
        {item.name}
        <span
          className="rounded-full px-1.5 py-px text-[10px] font-black text-white"
          style={{ background: rarity.color }}
        >
          {rarity.label}
        </span>
        {item.seasonLabel && (
          <span className="rounded-full bg-[var(--accent)] px-1.5 py-px text-[10px] font-black text-[var(--on-accent)]">
            {item.seasonLabel}
          </span>
        )}
        {!isTicket && item.owned && (
          <span className="rounded-full bg-[var(--surface-alt)] px-1.5 py-px text-[10px] font-black text-[var(--dim)]">
            已擁有
          </span>
        )}
        {isTicket && item.inventoryCount > 0 && (
          <span className="num rounded-full bg-[var(--surface-alt)] px-1.5 py-px text-[10px] font-black text-[var(--dim)]">
            持有 {item.inventoryCount} 張
          </span>
        )}
      </p>
      <p className="mt-1 flex-1 text-[12px] leading-relaxed text-[var(--dim)]">
        {item.desc}
      </p>
      {limitText && (
        <p className="num mt-1 text-[11px] font-semibold text-[var(--dim)]">{limitText}</p>
      )}
      <p className="num mt-2 flex items-center gap-1.5 text-sm font-black">
        <KMoneyIcon size={18} />
        {fmtInt(item.price)} K錢
        {insufficient && !item.owned && (
          <span className="text-[11px] font-bold" style={{ color: UP }}>
            還差 {fmtInt(item.price - shop.balance)}
          </span>
        )}
      </p>
      <button
        type="button"
        disabled={busy || buttonAction === null}
        onClick={() => buttonAction?.()}
        aria-label={`${buttonLabel}：「${item.name}」`}
        className="mt-2 min-h-11 w-full rounded-xl px-2 text-[13px] font-black disabled:opacity-50"
        style={
          primary
            ? { background: "var(--accent)", color: "var(--on-accent)" }
            : { background: "var(--surface-alt)", color: "var(--text)" }
        }
      >
        {buttonLabel}
      </button>
    </article>
  );
}

function ShopItemVisual({
  item,
  profile,
}: {
  item: ShopItem;
  profile: Profile | undefined;
}) {
  if (item.slot === "frame") {
    return (
      <PlayerAvatar
        nickname={profile?.nickname ?? "玩家"}
        avatar={profile?.avatar ?? "amber"}
        avatarIcon={profile?.avatarIcon ?? "initial"}
        avatarFrame={item.visual as AvatarFrame}
        avatarImageUrl={profile?.avatarImageUrl ?? null}
        size={56}
      />
    );
  }
  if (item.slot === "title") {
    return (
      <EquippedTitleChip
        title={{ label: item.name, rarity: item.rarity }}
        wingScale={0.9}
      />
    );
  }
  if (item.slot === "nameplate") {
    // 素材包完整翅膀 SVG，名牌標籤放在正中央空位。
    return (
      <span className="relative inline-flex items-center justify-center" aria-hidden="true">
        <AssetHtml html={KLINE_ASSETS.wings(item.id, 156)} />
        <span className="absolute">
          <EquippedTitleChip
            title={{
              label: profile?.equippedTitle?.label ?? "裝備稱號",
              rarity: item.rarity,
            }}
          />
        </span>
      </span>
    );
  }
  if (item.slot === "card") {
    const style = CARD_STYLES[item.visual] ?? CARD_STYLES["card-default"];
    if (!style) return null;
    return (
      <span
        className="flex h-[72px] w-full max-w-[150px] flex-col items-center justify-center rounded-lg px-2 text-center"
        style={{
          background: `linear-gradient(135deg, ${style.bg[0]}, ${style.bg[1]})`,
          border: `2px solid ${style.border}`,
          color: style.text,
        }}
      >
        <span className="max-w-full truncate text-[12px] font-black">
          {profile?.nickname ?? "玩家"}
        </span>
        <span className="num text-[10px]" style={{ color: style.sub }}>
          累計 {profile ? fmtSigned(profile.totalPnl) : "—"}
        </span>
        <span className="text-[10px] font-bold" style={{ color: style.accent }}>
          {style.label}
        </span>
      </span>
    );
  }
  if (item.slot === "replay") {
    const style = REPLAY_STYLES[item.visual];
    return (
      <span
        className="flex h-[72px] w-full max-w-[150px] flex-col items-center justify-center rounded-lg px-2"
        style={{ background: style?.bg ?? "var(--bg)" }}
      >
        <svg viewBox="0 0 120 44" className="w-full" aria-hidden="true">
          <polyline
            points="6,34 30,28 52,36 74,18 96,22 114,8"
            fill="none"
            stroke={style?.path ?? AMBER}
            strokeWidth={3.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray={style?.dashed ? "6 4" : undefined}
          />
          <circle cx={6} cy={34} r={4} fill={UP} />
          <circle cx={114} cy={8} r={4} fill={DOWN} />
        </svg>
        <span
          className="text-[10px] font-black"
          style={{ color: item.visual === "replay-neon" ? "#e8ecf1" : "#500724" }}
        >
          {style?.label ?? "復盤動畫"}
        </span>
      </span>
    );
  }
  if (item.slot === "ticket") {
    return (
      <span className="flex flex-col items-center gap-1" aria-hidden="true">
        {item.id === "TICKET_MAKEUP" || item.id === "TICKET_STREAK_SAVE" ? (
          <AssetHtml html={KLINE_ASSETS.ticket(item.id, 88)} />
        ) : (
          <Ticket size={40} style={{ color: "var(--accent)" }} strokeWidth={2} />
        )}
        <span className="num text-[11px] font-black text-[var(--dim)]">
          持有 {item.inventoryCount} 張
        </span>
      </span>
    );
  }
  // 練習行情包：迷你K線示意
  return (
    <svg viewBox="0 0 120 64" className="h-[72px] w-full max-w-[150px]" aria-hidden="true">
      {[
        { x: 14, o: 40, c: 28, h: 20, l: 46, up: true },
        { x: 34, o: 28, c: 36, h: 22, l: 42, up: false },
        { x: 54, o: 36, c: 24, h: 16, l: 40, up: true },
        { x: 74, o: 24, c: 32, h: 18, l: 38, up: false },
        { x: 94, o: 32, c: 16, h: 8, l: 36, up: true },
      ].map((b) => (
        <g key={b.x} stroke={b.up ? UP : DOWN} fill={b.up ? UP : DOWN}>
          <line x1={b.x + 5} x2={b.x + 5} y1={b.h} y2={b.l} strokeWidth={2} />
          <rect
            x={b.x}
            y={Math.min(b.o, b.c)}
            width={10}
            height={Math.max(4, Math.abs(b.c - b.o))}
            rx={1.5}
          />
        </g>
      ))}
    </svg>
  );
}

type LeaderboardMetric = "pnl" | "score" | "winRate" | "level";
const METRIC_LABEL: Record<LeaderboardMetric, string> = {
  pnl: "累計損益",
  score: "檢討分",
  winRate: "勝率",
  level: "等級",
};

function metricValue(e: LeaderboardEntry, metric: LeaderboardMetric): number {
  switch (metric) {
    case "pnl":
      return e.totalPnl;
    case "score":
      return e.avgScore ?? -1;
    case "winRate":
      return e.gameWinRate ?? -1;
    case "level":
      return e.totalXp;
  }
}

function metricText(e: LeaderboardEntry, metric: LeaderboardMetric): string {
  switch (metric) {
    case "pnl":
      return `${e.totalPnl >= 0 ? "▲" : "▼"} ${fmtSigned(e.totalPnl)}`;
    case "score":
      return e.avgScore !== null ? `${e.avgScore.toFixed(0)} 分` : "—";
    case "winRate":
      return e.gameWinRate !== null ? `${e.gameWinRate.toFixed(0)}%` : "—";
    case "level":
      return `Lv.${e.level}`;
  }
}

const MEDAL = ["#f5b544", "#c0c8d4", "#d08a4e"];

function LeaderboardPanel({ onOpenProfile }: { onOpenProfile: () => void }) {
  const [period, setPeriod] = useState<"all" | "week">("all");
  const [metric, setMetric] = useState<LeaderboardMetric>("pnl");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const board = useQuery({
    queryKey: ["leaderboard", period],
    queryFn: () => api.getLeaderboard({ period }),
  });
  const d = board.data;
  const sorted = useMemo(() => {
    if (!d) return [];
    return [...d.entries].sort(
      (a, b) => metricValue(b, metric) - metricValue(a, metric) || b.totalPnl - a.totalPnl,
    );
  }, [d, metric]);
  const podium = sorted.slice(0, 3);
  const me = sorted.find((e) => e.isMe);
  const myRank = me ? sorted.indexOf(me) + 1 : null;
  const prevEntry = myRank !== null && myRank > 1 ? sorted[myRank - 2] : undefined;
  const gapToPrev =
    me && prevEntry ? Math.max(0, metricValue(prevEntry, metric) - metricValue(me, metric)) : null;
  const maxAbsMetric = Math.max(1, ...sorted.map((e) => Math.abs(metricValue(e, metric))));

  // 電腦版預設先打開自己（或第一名）的資料，右欄不空著；手機先看榜。
  useEffect(() => {
    if (selectedId !== null || sorted.length === 0) return;
    if (typeof window !== "undefined" && window.innerWidth >= 1024) {
      setSelectedId((me ?? sorted[0])?.playerId ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sorted.length]);

  const selectPlayer = (playerId: string) => setSelectedId(playerId);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="排行榜期間">
        {(
          [
            { key: "all", label: "全部時間" },
            { key: "week", label: "本週" },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={period === t.key}
            onClick={() => setPeriod(t.key)}
            className="min-h-11 rounded-xl text-sm font-black"
            style={
              period === t.key
                ? { background: "var(--accent)", color: "var(--on-accent)" }
                : { background: "var(--surface)" }
            }
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="排名依據">
        {(Object.keys(METRIC_LABEL) as LeaderboardMetric[]).map((m) => (
          <IndicatorChip
            key={m}
            label={METRIC_LABEL[m]}
            pressed={metric === m}
            ariaLabel={`依${METRIC_LABEL[m]}排名`}
            onClick={() => setMetric(m)}
          />
        ))}
        <span className="text-[11px] text-[var(--dim)]">
          {period === "week" ? "本週一（台北時間）起打完的局" : "生涯累計"}・含費稅・點玩家看個人資料・名字旁圓點是最近5局：紅勝、綠敗、灰平（左舊右新）
        </span>
      </div>

      {board.isLoading && <p className="py-8 text-center text-sm text-[var(--dim)]">讀取排行榜中…</p>}
      {board.isError && (
        <p className="rounded-lg bg-[#3d1620] px-3 py-2 text-center text-[13px] font-semibold text-[#f87171]" role="alert">
          排行榜讀取失敗，請關閉後再打開一次。
        </p>
      )}

      {d && sorted.length === 0 && (
        <section className="rounded-2xl bg-[var(--surface)] px-4 py-5 text-center">
          <p className="font-black">{period === "week" ? "本週還沒人上榜" : "還沒有人上榜"}</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            {period === "week"
              ? "本週榜從週一開始算，打完一局就上榜，第一名等你來拿。"
              : "打完第一局，名字就會出現在這裡。把空間分享給朋友，就能一起比。"}
          </p>
          <button
            type="button"
            onClick={onOpenProfile}
            className="mt-3 min-h-11 rounded-xl bg-[var(--accent)] px-5 font-black text-[var(--on-accent)]"
          >
            先去取暱稱
          </button>
        </section>
      )}

      {d && sorted.length > 0 && (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start lg:gap-4">
          <div className={`space-y-3 ${selectedId ? "hidden lg:block" : ""}`}>
            {/* 前三名榮耀舞台 */}
            <section
              className="relative overflow-hidden rounded-3xl px-4 pb-0 pt-4"
              style={{
                background:
                  "radial-gradient(ellipse 70% 45% at 50% 0%, rgba(245,181,68,0.28), transparent 70%), linear-gradient(180deg,#232c52 0%,#141a36 55%,#0b0f22 100%)",
              }}
              aria-label={`榮耀舞台前三名：${podium.map((e, i) => `第 ${i + 1} 名 ${e.nickname}`).join("、")}，點頭像看個人資料`}
            >
              {/* 星空點點 */}
              <div
                className="pointer-events-none absolute inset-0 opacity-70"
                style={{
                  backgroundImage:
                    "radial-gradient(circle, rgba(255,255,255,0.9) 1px, transparent 1.6px), radial-gradient(circle, rgba(255,255,255,0.55) 1px, transparent 1.6px), radial-gradient(circle, rgba(245,181,68,0.8) 1.2px, transparent 1.8px)",
                  backgroundSize: "110px 70px, 70px 90px, 150px 110px",
                  backgroundPosition: "0 0, 35px 25px, 70px 10px",
                }}
                aria-hidden="true"
              />
              {/* 聚光燈 */}
              <div
                className="stage-spotlight pointer-events-none absolute -top-2 left-[8%] h-56 w-28 opacity-35"
                style={{
                  background:
                    "linear-gradient(180deg, rgba(255,233,168,0.95), rgba(255,233,168,0))",
                  clipPath: "polygon(42% 0, 58% 0, 100% 100%, 0 100%)",
                }}
                aria-hidden="true"
              />
              <div
                className="stage-spotlight pointer-events-none absolute -top-2 right-[8%] h-56 w-28 opacity-35"
                style={{
                  background:
                    "linear-gradient(180deg, rgba(147,197,253,0.95), rgba(147,197,253,0))",
                  clipPath: "polygon(42% 0, 58% 0, 100% 100%, 0 100%)",
                  animationDelay: "-2.5s",
                }}
                aria-hidden="true"
              />
              <p className="relative flex items-center justify-center gap-1.5 text-[12px] font-black tracking-[0.3em] text-[#f5b544]">
                <Trophy size={14} aria-hidden="true" />
                榮耀舞台
              </p>
              <div className="relative mt-2 flex items-end justify-center gap-2 sm:gap-4">
                {[podium[1], podium[0], podium[2]].map((e, slot) => {
                  if (!e) return <div key={slot} className="min-w-0 flex-1" aria-hidden="true" />;
                  const rank = slot === 1 ? 1 : slot === 0 ? 2 : 3;
                  const height = rank === 1 ? 82 : rank === 2 ? 58 : 42;
                  const stepBg =
                    rank === 1
                      ? "linear-gradient(180deg,#ffe9a8 0%,#f5b544 45%,#b8860b 100%)"
                      : rank === 2
                        ? "linear-gradient(180deg,#f1f5f9 0%,#c0c8d4 45%,#7d8aa0 100%)"
                        : "linear-gradient(180deg,#f3c39a 0%,#d08a4e 45%,#92592a 100%)";
                  return (
                    <div key={e.playerId} className="flex min-w-0 flex-1 flex-col items-center">
                      <button
                        type="button"
                        onClick={() => selectPlayer(e.playerId)}
                        aria-label={`第 ${rank} 名 ${e.nickname}${e.equippedTitle ? `，稱號 ${e.equippedTitle.label}` : ""}，${METRIC_LABEL[metric]} ${metricText(e, metric)}，點開看個人資料`}
                        aria-pressed={selectedId === e.playerId}
                        className="flex min-w-0 flex-col items-center rounded-2xl px-1 py-1"
                        style={
                          selectedId === e.playerId
                            ? { outline: "2px solid #f5b544", outlineOffset: 1 }
                            : undefined
                        }
                      >
                        {rank === 1 ? (
                          <Crown
                            size={26}
                            className="stage-crown"
                            style={{ color: "#f5b544" }}
                            aria-hidden="true"
                          />
                        ) : (
                          <span className="h-[26px]" aria-hidden="true" />
                        )}
                        <span
                          className="inline-block leading-none"
                          style={{
                            // drop-shadow 跟著圓形頭像的實際輪廓發光，
                            // 不用 box-shadow（會以方形盒子為準、看起來歪一邊）。
                            filter:
                              rank === 1
                                ? "drop-shadow(0 0 14px rgba(245,181,68,0.65))"
                                : "drop-shadow(0 0 8px rgba(255,255,255,0.3))",
                          }}
                        >
                          <PlayerAvatar
                            nickname={e.nickname}
                            avatar={e.avatar}
                            avatarIcon={e.avatarIcon}
                            avatarFrame={e.avatarFrame}
                            avatarImageUrl={e.avatarImageUrl}
                            level={e.level}
                            size={rank === 1 ? 66 : 50}
                          />
                        </span>
                        <span
                          className="mt-1.5 max-w-full truncate text-[13px] font-black text-white"
                          style={e.isMe ? { color: "#f5b544" } : undefined}
                        >
                          {e.nickname}
                          {e.isMe ? "（你）" : ""}
                        </span>
                        <span className="mt-1 flex min-h-[46px] flex-col items-center gap-1">
                          {/* 舞台欄位窄，翅膀縮小版才不會擠到隔壁名次 */}
                          <RankTagChip rank={rank} wingScale={0.6} />
                          <EquippedTitleChip title={e.equippedTitle} wingScale={0.6} wingStyle={e.nameplateStyle} />
                        </span>
                        <span
                          className="num max-w-full truncate text-[13px] font-black"
                          style={{
                            color:
                              metric === "pnl"
                                ? e.totalPnl >= 0
                                  ? "#ff8a80"
                                  : "#69d2a0"
                                : "#ffffff",
                          }}
                        >
                          {metricText(e, metric)}
                        </span>
                        <span className="num text-[11px] text-white/70">
                          {e.gamesFinished} 局・勝率{" "}
                          {e.gameWinRate !== null ? `${e.gameWinRate.toFixed(0)}%` : "—"}
                        </span>
                      </button>
                      <div
                        className="num mt-1.5 flex w-full items-start justify-center rounded-t-lg pt-1.5 text-2xl font-black"
                        style={{
                          height,
                          background: stepBg,
                          color: "#1a1206",
                          boxShadow:
                            "inset 0 2px 0 rgba(255,255,255,0.65), inset 0 -10px 18px rgba(0,0,0,0.28)",
                          textShadow: "0 1px 0 rgba(255,255,255,0.5)",
                        }}
                        aria-hidden="true"
                      >
                        {rank}
                      </div>
                    </div>
                  );
                })}
              </div>
              {/* 舞台地板反光 */}
              <div
                className="pointer-events-none absolute inset-x-6 bottom-0 h-10"
                style={{
                  background:
                    "radial-gradient(ellipse 60% 100% at 50% 100%, rgba(245,181,68,0.35), transparent 70%)",
                }}
                aria-hidden="true"
              />
            </section>

            {/* 我的名次卡 */}
            {me && myRank !== null ? (
              <button
                type="button"
                onClick={() => selectPlayer(me.playerId)}
                aria-label={`你目前第 ${myRank} 名，共 ${sorted.length} 位玩家，點開看你的個人資料`}
                className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left"
                style={{ background: "rgba(245,181,68,0.16)", outline: `1px solid ${AMBER}` }}
              >
                <PlayerAvatar
                  nickname={me.nickname}
                  avatar={me.avatar}
                  avatarIcon={me.avatarIcon}
                  avatarFrame={me.avatarFrame}
                  avatarImageUrl={me.avatarImageUrl}
                  level={me.level}
                  size={42}
                />
                <span className="min-w-0 flex-1">
                  <span className="num flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm font-black">
                    <span>
                      你目前第 <span style={{ color: AMBER }}>{myRank}</span> 名
                      <span className="ml-1.5 text-[12px] font-semibold text-[var(--dim)]">
                        共 {sorted.length} 位玩家
                      </span>
                    </span>
                    <PlayerBadges rank={myRank} equippedTitle={me.equippedTitle} nameplateStyle={me.nameplateStyle} fallbackLabel={me.title} />
                  </span>
                  <span className="num block text-[12px] text-[var(--dim)]">
                    {gapToPrev !== null
                      ? `離上一名差 ${fmtInt(gapToPrev)}${metric === "pnl" ? " 元" : metric === "level" ? " 經驗" : metric === "score" ? " 分" : "%"}，打完一局就有機會超車`
                      : "守住第一名，別被超車了"}
                  </span>
                </span>
                <ChevronRight size={20} className="shrink-0 text-[var(--dim)]" aria-hidden="true" />
              </button>
            ) : (
              <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-center text-[13px] leading-relaxed text-[var(--dim)]">
                你還沒上榜，打完一局（當沖、波段或真實歷史都可以）名字就會出現在這裡。
              </section>
            )}

            {/* 完整名單 */}
            <section className="rounded-2xl bg-[var(--surface)] px-2 py-2" aria-label="完整排名，點玩家看個人資料">
              <div
                className="num hidden px-2 pb-1 pt-1 text-[11px] font-bold text-[var(--dim)] md:grid md:grid-cols-[2.5rem_minmax(0,1fr)_3rem_3.5rem_3.5rem_7rem_7rem] md:items-center md:gap-2"
                aria-hidden="true"
              >
                <span className="text-center">名次</span>
                <span>玩家</span>
                <span className="text-right">局數</span>
                <span className="text-right">勝率</span>
                <span className="text-right">檢討</span>
                <span>近況</span>
                <span className="text-right">{METRIC_LABEL[metric]}</span>
              </div>
              <ol className="divide-y divide-[var(--border)]">
                {sorted.map((e, i) => {
                  const streak = streakText(e.currentStreak);
                  const barPct = Math.round((Math.abs(metricValue(e, metric)) / maxAbsMetric) * 100);
                  const selected = selectedId === e.playerId;
                  return (
                    <li key={e.playerId}>
                      <button
                        type="button"
                        onClick={() => selectPlayer(e.playerId)}
                        aria-pressed={selected}
                        aria-label={`第 ${i + 1} 名 ${e.nickname}${e.isMe ? "（你）" : ""}${e.equippedTitle ? `，稱號 ${e.equippedTitle.label}` : ""}，${METRIC_LABEL[metric]} ${metricText(e, metric)}，點開看個人資料`}
                        className="grid w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl px-1.5 py-2.5 text-left md:grid-cols-[2.5rem_minmax(0,1fr)_3rem_3.5rem_3.5rem_7rem_7rem]"
                        style={
                          selected
                            ? { background: "rgba(245,181,68,0.16)", outline: `1px solid ${AMBER}` }
                            : e.isMe
                              ? { background: "rgba(245,181,68,0.08)" }
                              : undefined
                        }
                      >
                        <span
                          className="num flex aspect-square h-8 w-8 shrink-0 items-center justify-center justify-self-center rounded-full text-sm font-black leading-none"
                          style={
                            i < 3
                              ? { background: MEDAL[i], color: "#1a1206" }
                              : { background: "var(--surface-alt)", color: "var(--dim)" }
                          }
                        >
                          {i + 1}
                        </span>
                        <span className="flex min-w-0 items-center gap-2.5">
                          <PlayerAvatar
                            nickname={e.nickname}
                            avatar={e.avatar}
                            avatarIcon={e.avatarIcon}
                            avatarFrame={e.avatarFrame}
                            avatarImageUrl={e.avatarImageUrl}
                            level={e.level}
                            size={40}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-black">
                              {e.nickname}
                              {e.isMe && <span style={{ color: AMBER }}>（你）</span>}
                              {e.isOwner && !e.isMe && (
                                <span className="ml-1.5 text-[11px] font-semibold text-[var(--dim)]">主人</span>
                              )}
                            </span>
                            {(i < 10 || e.equippedTitle) && (
                              <span className="mt-0.5 block">
                                <PlayerBadges rank={i + 1} equippedTitle={e.equippedTitle} nameplateStyle={e.nameplateStyle} fallbackLabel={e.title} />
                              </span>
                            )}
                            <span className="num block truncate text-[11px] leading-snug text-[var(--dim)]">
                              {e.title}
                              <span className="md:hidden">
                                ・{e.gamesFinished} 局・勝率{" "}
                                {e.gameWinRate !== null ? `${e.gameWinRate.toFixed(0)}%` : "—"}・檢討{" "}
                                {e.avgScore !== null ? `${e.avgScore.toFixed(0)} 分` : "—"}
                                {streak ? `・${streak}` : ""}
                              </span>
                            </span>
                            {e.motto && (
                              <span className="block truncate text-[11px] text-[var(--dim)]">「{e.motto}」</span>
                            )}
                          </span>
                        </span>
                        <span className="num hidden text-right text-sm font-bold md:block">
                          {e.gamesFinished}
                        </span>
                        <span className="num hidden text-right text-sm font-bold md:block">
                          {e.gameWinRate !== null ? `${e.gameWinRate.toFixed(0)}%` : "—"}
                        </span>
                        <span className="num hidden text-right text-sm font-bold md:block">
                          {e.avgScore !== null ? `${e.avgScore.toFixed(0)} 分` : "—"}
                        </span>
                        <span className="hidden flex-wrap items-center gap-1.5 md:flex">
                          <FormDots form={e.recentForm} />
                          {streak && (
                            <span
                              className="text-[11px] font-black"
                              style={{ color: e.currentStreak > 0 ? UP : DOWN }}
                            >
                              {streak}
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 text-right">
                          <span
                            className="num block text-[15px] font-black"
                            style={{
                              color:
                                metric === "pnl" ? (e.totalPnl >= 0 ? UP : DOWN) : undefined,
                            }}
                          >
                            {metricText(e, metric)}
                          </span>
                          <span
                            className="mt-1 block h-1.5 w-20 overflow-hidden rounded-full bg-[var(--surface-alt)] md:ml-auto"
                            aria-hidden="true"
                          >
                            <span
                              className="block h-full rounded-full"
                              style={{
                                width: `${barPct}%`,
                                background:
                                  metric === "pnl"
                                    ? e.totalPnl >= 0
                                      ? UP
                                      : DOWN
                                    : "var(--accent)",
                              }}
                            />
                          </span>
                          <span className="mt-1 flex justify-end md:hidden">
                            <FormDots form={e.recentForm} />
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>

            {sorted.length === 1 && (
              <p className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-center text-[13px] leading-relaxed text-[var(--dim)]">
                目前只有你一位玩家。把這個空間分享給朋友，他們打完的局會用自己的名字上榜，
                就能比誰的紀律和損益比較強。
              </p>
            )}

            {d.bestGames.length > 0 && (
              <CollapsibleSection
                title="單局最佳戰績"
                summary={`${period === "week" ? "本週" : "生涯"}最高：${d.bestGames[0]?.nickname ?? ""} ${d.bestGames[0] ? fmtSigned(d.bestGames[0].pnl) : ""}`}
              >
                <ol className="num divide-y divide-[var(--border)] text-sm">
                  {d.bestGames.map((g, i) => (
                    <li key={`${g.playerId}-${g.finishedAtMs}-${i}`}>
                      <button
                        type="button"
                        onClick={() => selectPlayer(g.playerId)}
                        aria-label={`${g.nickname} 的最佳單局，獲利 ${fmtSigned(g.pnl)}，點開看個人資料`}
                        className="flex w-full items-center gap-2.5 rounded-xl px-1 py-2 text-left"
                      >
                        <span className="w-5 shrink-0 text-center font-black text-[var(--dim)]">{i + 1}</span>
                        <PlayerAvatar
                          nickname={g.nickname}
                          avatar={g.avatar}
                          avatarIcon={g.avatarIcon}
                          avatarFrame={g.avatarFrame}
                          avatarImageUrl={g.avatarImageUrl}
                          size={30}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-bold">
                            <span className="truncate">
                              {g.nickname}
                              {g.isMe && <span style={{ color: AMBER }}>（你）</span>}
                            </span>
                            <EquippedTitleChip title={g.equippedTitle} wingStyle={g.nameplateStyle} />
                          </span>
                          <span className="block truncate text-[11px] text-[var(--dim)]">
                            {g.challengeTitle ?? g.label}・{new Date(g.finishedAtMs).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric" })}
                            {g.avgScore !== null ? `・檢討 ${g.avgScore.toFixed(0)} 分` : ""}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block font-black" style={{ color: UP }}>
                            ▲ {fmtSigned(g.pnl)}
                          </span>
                          <span className="block text-[11px] text-[var(--dim)]">
                            +{g.returnPct.toFixed(2)}%
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </CollapsibleSection>
            )}

            <p className="px-1 text-[11px] leading-relaxed text-[var(--dim)]">
              排名只計打完的局（含費稅）；檢討分看紀律、和賺賠分開。等級看生涯經驗值，本週榜不重置。
              名次專屬標籤（第一名金、第二名銀、第三名銅、前十名）依目前這張榜的名次即時顯示；
              個人資料旁的標籤依全部時間累計損益名次。暱稱旁另一枚是玩家自己裝備的稱號，
              在個人資料「稱號櫃」解鎖與更換。
            </p>
          </div>

          {/* 玩家個人資料：手機點開全屏、電腦右欄常駐 */}
          <div className={selectedId ? "" : "hidden lg:block"}>
            {selectedId ? (
              <PlayerDetailCard
                playerId={selectedId}
                onBack={() => setSelectedId(null)}
                onOpenOwnProfile={onOpenProfile}
              />
            ) : (
              <section className="rounded-3xl bg-[var(--surface)] px-5 py-8 text-center text-sm leading-relaxed text-[var(--dim)]">
                <p className="font-black text-[var(--text)]">點一位玩家</p>
                <p className="mt-1">他的頭像、座右銘、勝率、成就和最近戰績會顯示在這裡。</p>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// 排行榜點開的玩家個人資料卡。
function PlayerDetailCard({
  playerId,
  onBack,
  onOpenOwnProfile,
}: {
  playerId: string;
  onBack: () => void;
  onOpenOwnProfile: () => void;
}) {
  const detail = useQuery({
    queryKey: ["playerProfile", playerId],
    queryFn: () => api.getPlayerProfile({ playerId }),
  });
  const p = detail.data;
  const streak = p ? streakText(p.currentStreak) : null;

  return (
    <div className="space-y-3 lg:sticky lg:top-16">
      <button
        type="button"
        onClick={onBack}
        className="min-h-11 rounded-xl bg-[var(--surface)] px-4 text-sm font-black lg:hidden"
        aria-label="回到排行榜"
      >
        ← 回排行榜
      </button>
      {detail.isLoading && (
        <p className="py-8 text-center text-sm text-[var(--dim)]">讀取玩家資料中…</p>
      )}
      {detail.isError && (
        <p className="rounded-lg bg-[#3d1620] px-3 py-2 text-center text-[13px] font-semibold text-[#f87171]" role="alert">
          玩家資料讀取失敗，請回排行榜再點一次。
        </p>
      )}
      {p && (
        <>
          <section className="rounded-3xl bg-[var(--surface)] px-5 py-5" aria-label={`${p.nickname} 的個人卡`}>
            <div className="flex items-center gap-4">
              <PlayerAvatar
                nickname={p.nickname}
                avatar={p.avatar}
                avatarIcon={p.avatarIcon}
                avatarFrame={p.avatarFrame}
                avatarImageUrl={p.avatarImageUrl}
                level={p.level}
                size={72}
              />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 break-words text-xl font-black leading-tight">
                  {p.nickname}
                  <PlayerBadges rank={p.rank} equippedTitle={p.equippedTitle} nameplateStyle={p.nameplateStyle} fallbackLabel={p.title} />
                  {p.isMe && (
                    <span className="rounded-full px-2 py-0.5 align-middle text-[11px] font-bold" style={{ background: "rgba(245,181,68,0.2)", color: AMBER }}>
                      你
                    </span>
                  )}
                  {p.isOwner && !p.isMe && (
                    <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 align-middle text-[11px] font-bold text-[var(--dim)]">
                      主人
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-sm font-bold" style={{ color: AMBER }}>
                  Lv.{p.level} {p.title}
                  {p.rank !== null && (
                    <span className="ml-2 text-[var(--dim)]">
                      排行榜第 {p.rank} 名／共 {p.playerCount} 人
                    </span>
                  )}
                </p>
                <p className="mt-0.5 break-words text-[13px] text-[var(--dim)]">
                  {p.motto ? `「${p.motto}」` : "還沒寫座右銘"}
                  {p.joinedAtMs ? `・${fmtDateMs(p.joinedAtMs)} 加入` : ""}
                </p>
              </div>
            </div>
            <div
              className="mt-4 h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]"
              role="progressbar"
              aria-label={`經驗值 ${p.xpInLevel}/${p.xpForNext}`}
              aria-valuenow={p.xpInLevel}
              aria-valuemax={p.xpForNext}
            >
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${clamp((p.xpInLevel / Math.max(1, p.xpForNext)) * 100, 0, 100)}%`,
                  background: "linear-gradient(90deg,#f5b544,#e5484d)",
                }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <p className="num text-[12px] text-[var(--dim)]">
                經驗值 {p.xpInLevel}/{p.xpForNext}（總經驗 {fmtInt(p.totalXp)}）
                {streak ? `・目前 ${streak}` : ""}
              </p>
              <FormDots form={p.recentForm} label />
            </div>
            {p.isMe && (
              <button
                type="button"
                onClick={onOpenOwnProfile}
                className="mt-3 min-h-11 w-full rounded-xl bg-[var(--accent)] text-sm font-black text-[var(--on-accent)]"
              >
                編輯個人資料・自訂頭像
              </button>
            )}
          </section>
          <PlayerStatsSections
            p={p}
            emptyTitle="還沒有戰績"
            emptyText={
              p.isMe
                ? "打完第一局，這裡就會出現你的勝率、最佳單局與成就。"
                : `${p.nickname} 還沒打完任何一局，等他開打再來比。`
            }
          />
        </>
      )}
    </div>
  );
}

function TemplatesPanel({ onUse }: { onUse: (t: (typeof STRATEGY_TEMPLATES)[number]) => void }) {
  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-[var(--dim)]">模板是起點不是聖杯：套用到回測室，用樣本外與滾動測試驗證後再相信。</p>
      {STRATEGY_TEMPLATES.map((t) => (
        <section key={t.id} className="rounded-2xl bg-[var(--surface)] px-4 py-4">
          <h3 className="font-black">{t.name}</h3>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t.plain}</p>
          <p className="num mt-2 text-[12px] text-[var(--dim)]">
            參數：回望 {t.lookback} 天・停損 {t.stopPct}%・停利 {t.takeProfitPct > 0 ? `${t.takeProfitPct}%` : "不設"}・單筆風險 {t.maxRiskPct}%
          </p>
          <button type="button" onClick={() => onUse(t)} className="mt-3 min-h-11 rounded-xl bg-[var(--accent)] px-4 font-black text-[var(--on-accent)]">
            套用到回測室
          </button>
        </section>
      ))}
    </div>
  );
}

// ---------- 說明頁（常駐主選單）----------
function HelpSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed">
      <h3 className="font-black">{title}</h3>
      <div className="mt-1.5 space-y-1.5 text-[var(--dim)]">{children}</div>
    </section>
  );
}

function HelpPanel({
  kmoney,
  reduceMotion,
  onOpenTutorial,
  onStartGuided,
  guidedPending,
  onOpenShop,
}: {
  kmoney: Kmoney | undefined;
  reduceMotion: boolean;
  onOpenTutorial: () => void;
  onStartGuided: (round: number) => void;
  guidedPending: boolean;
  onOpenShop: () => void;
}) {
  const earn = kmoney?.earn;
  return (
    <div className="space-y-3">
      <section className="rounded-2xl bg-[var(--surface)] px-4 py-3">
        <p className="flex items-center gap-2 text-base font-black">
          <KMoneyIcon size={24} />
          <span className="num">K錢 {kmoney ? fmtInt(kmoney.balance) : "—"}</span>
          <span className="num ml-auto text-[12px] font-semibold text-[var(--dim)]">
            今日 {kmoney?.todayEarned ?? 0} / {kmoney?.dailyCap ?? 150}
          </span>
        </p>
        <p className="mt-2 text-sm font-semibold leading-relaxed">
          這是練習看 K 線做決定的遊戲。比的不是誰賺最多，而是誰的決策最穩、最有紀律。
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenTutorial}
            className="min-h-11 rounded-xl bg-[var(--accent)] px-3 font-black text-[var(--on-accent)]"
          >
            {kmoney?.tutorialDone ? "重看新手教學" : "開始新手教學"}
          </button>
          <button
            type="button"
            disabled={guidedPending || (kmoney?.guidedRoundsDone ?? 0) >= 3}
            onClick={() => onStartGuided((kmoney?.guidedRoundsDone ?? 0) + 1)}
            className="min-h-11 rounded-xl bg-[var(--surface-alt)] px-3 font-black text-[var(--accent)] disabled:opacity-50"
          >
            {(kmoney?.guidedRoundsDone ?? 0) >= 3
              ? "引導關已完成"
              : `引導第 ${(kmoney?.guidedRoundsDone ?? 0) + 1} 局`}
          </button>
        </div>
      </section>

      <GuidedRoundsCard
        guidedRoundsDone={kmoney?.guidedRoundsDone ?? 0}
        reward={earn?.guidedRoundReward ?? 20}
        pending={guidedPending}
        isGuest={!!kmoney?.isGuest}
        onStartGuided={onStartGuided}
      />

      <HelpSection title="遊戲目標">
        <p>
          你有 NT$100 萬模擬本金（不是真錢）。畫面上是一檔股票的 K 線，每按一次「下一根」，時間往前走一根 K。
          你決定買、賣、還是觀望；結束後系統用檢討分評你的決策品質，分數和賺賠分開看。
        </p>
        <p>
          <Term label="檢討分" explain="滿分 100：進場位置 30、停損 25、風報比 20、出場紀律 25。賠錢但做對事，分數也可以很高。" />
          是這個遊戲的核心成績；排行榜與經驗值也以決策品質為重。
        </p>
      </HelpSection>

      <HelpSection title="K 線怎麼看">
        <p>
          台股慣例紅色代表上漲、綠色代表下跌。每一根 K 線代表一段時間內的開盤、最高、最低、收盤；
          下面的柱子是<Term label="成交量" explain="這段時間成交了多少張，柱子越高代表越多人交易。" />。
        </p>
        <p>
          <Term label="支撐" explain="價格跌到附近容易止跌的位置，通常是前面的低點。" />在下方、
          <Term label="壓力" explain="價格漲到附近容易被擋住的位置，通常是前面的高點。" />在上方；
          <Term label="爆量" explain="成交量達到前 20 根平均的 2 倍以上，代表這根 K 有大量交易。" />
          要看收盤站哪一邊才有意義。
        </p>
      </HelpSection>

      <HelpSection title="停損是什麼">
        <p>
          <Term label="停損" explain="進場前先決定的認錯價。價格跌到這裡就自動賣出，避免小虧變大虧。" />
          是你預先決定的「認錯價」。先決定最多虧多少，才決定買多少張。
        </p>
        <p>
          K錢的「合理停損」定義：波段停損距離進場價不超過 {earn?.stopMaxSwingPct ?? 12}%、
          當沖不超過 {earn?.stopMaxIntradayPct ?? 3}%；設定後只能往有利方向移動（移動停利），
          往不利方向放寬，該筆視為未設停損。
        </p>
      </HelpSection>

      <HelpSection title="檢討分怎麼算">
        <p>每筆交易 100 分：進場位置 30 分、停損設定 25 分、風報比 20 分、出場紀律 25 分。</p>
        <p>
          <Term label="風報比" explain="到壓力（或支撐）的空間除以停損距離。1.5 倍以上算合格。" />
          只看下單當下已出現的資料，不偷看後面的 K 線。分數和賺賠是分開的。
        </p>
      </HelpSection>

      <HelpSection title="K錢怎麼賺">
        <p>
          K錢只從紀律、學習、挑戰取得，賺賠金額不影響數量。日常來源每日上限 {kmoney?.dailyCap ?? 150}，
          一次性獎勵（成就、每週任務、新手禮、引導獎勵）不計入上限。
        </p>
        {earn && (
          <ul className="num list-disc space-y-1 pl-5">
            <li>每日首局完成一局：+{earn.dailyFirstGame}（每日 1 次）</li>
            <li>
              紀律加成（每日前 {earn.disciplineGamesPerDay} 局）：全程合理停損 +{earn.disciplineStopLoss}、
              填完進場理由 +{earn.disciplineReason}、交易筆數節制 +{earn.disciplineRestraint}
              （當沖 ≤ {earn.restraintIntraday} 筆、波段 ≤ {earn.restraintSwing} 筆）
            </li>
            <li>
              檢討分加成（每日前 {earn.disciplineGamesPerDay} 局，取最高一檔）：
              {[...earn.scoreTiers].sort((a, b) => a.minScore - b.minScore).map((t) => `${t.minScore} 分 +${t.amount}`).join("、")}
              ；前 {earn.newbieGames} 局門檻下調 {earn.newbieScoreDiscount} 分
            </li>
            <li>復盤看完（差價動畫與檢討內容）：+{earn.reviewWatched}（每日前 {earn.disciplineGamesPerDay} 局，結算當日領）</li>
            <li>每週任務 3 個，每個 +{earn.weeklyTaskAmount}（週一重置）</li>
            <li>成就首次達成：每個 +10～+100</li>
            <li>新手教學完成禮 +{earn.tutorialGift}、引導關每局 +{earn.guidedRoundReward}（各只領一次）</li>
          </ul>
        )}
        <p>
          防刷：一局至少 1 筆完整交易（進場加出場）且走完至少 20 根 K 才發獎勵；
          同一段行情重複遊玩不重複發放。
        </p>
        <p>每日挑戰（+30）與 Boss 首通獎勵會在後續批次開放；連續天數目前先累計（已連續 {kmoney?.streakDays ?? 0} 天）。</p>
      </HelpSection>

      {kmoney && kmoney.weeklyTasks.length > 0 && (
        <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm" aria-label="每週任務">
          <h3 className="font-black">每週任務（週一重置）</h3>
          <ul className="num mt-2 space-y-2">
            {kmoney.weeklyTasks.map((t) => (
              <li key={t.id} className="flex items-baseline justify-between gap-2">
                <span>
                  {t.claimed ? "✔ " : ""}
                  {t.label}
                  <span className="block text-[12px] text-[var(--dim)]">
                    進度 {t.progress}/{t.target}
                    {t.claimed ? "・已領取" : ""}
                  </span>
                </span>
                <span className="font-black" style={{ color: "#b8860b" }}>+{t.amount}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <HelpSection title="K錢怎麼花">
        <p>
          K錢商店已開放（點頂部 K錢膠囊、大廳或個人資料的「K錢商店」）：
          頭像框（普通 100／稀有 300／史詩 800／傳說 2,000，神話不販售）、
          稱號（150／400／800）、名牌翅膀特效（400／900／1,500）、
          戰績圖樣式（150–400）與復盤動畫風格（200）、
          便利券（補簽券 80 每週限 2、連勝保護券 120 每週限 1、改暱稱卡 50 每 30 天限 1）、
          練習行情包（120–300，不計排行榜與戰績）。
          點商品可先預覽套用到自己的頭像與名牌，500 以上購買前會二次確認。
        </p>
        <p>
          商店只賣外觀與便利項目，不販售提示、額外下單次數、延長局長、更好的滑價或手續費等影響成績的項目；
          連勝保護券只保留連勝顯示，不影響成就與排行榜成績。
          K錢與每局模擬本金完全分離、不能互相兌換；不顯示於排行榜、不作為排名依據；
          不設儲值、不接真錢、不能換現金或實物、玩家之間不能轉讓；所有商品固定價格，不使用隨機抽獎。
        </p>
        <button
          type="button"
          onClick={onOpenShop}
          aria-label="打開 K錢商店"
          className="min-h-11 w-full rounded-xl bg-[var(--accent)] px-3 font-black text-[var(--on-accent)]"
        >
          打開 K錢商店
        </button>
      </HelpSection>

      <HelpSection title="常見問題">
        <p><strong>賠錢還拿得到 K錢嗎？</strong>拿得到。只要每筆都設合理停損、填理由、筆數節制，賠錢的局一樣有紀律加成。</p>
        <p><strong>為什麼這局沒拿到獎勵？</strong>結算頁 K錢明細會逐項寫原因：沒完整交易、筆數超上限、停損太寬或放寬、檢討分未達門檻、今日已達上限，或同一段行情重複遊玩。</p>
        <p><strong>K錢會讓我變強嗎？</strong>不會。它只能換外觀，不影響交易結果與排行榜成績。</p>
        <p><strong>資料來源？</strong>真實歷史模式為台股 48 檔 2019–2026 真實日 K（還原權息價），局中隱藏股票與日期，結算才公布；當沖為模擬 5 分 K。</p>
      </HelpSection>

      {kmoney && (
        <section className="rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm" aria-label="K錢流水帳">
          <h3 className="font-black">K錢流水帳（最近 {Math.min(kmoney.ledger.length, 200)} 筆）</h3>
          {kmoney.ledger.length === 0 ? (
            <p className="mt-1 text-[var(--dim)]">還沒有收支紀錄。完成一局或新手教學後，這裡會逐筆記錄。</p>
          ) : (
            <ul className="num mt-2 space-y-1.5">
              {kmoney.ledger.slice(0, 30).map((e, i) => (
                <li key={`${e.time}-${i}`} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block truncate">{e.label}</span>
                    <span className="block text-[11px] text-[var(--dim)]">
                      {new Date(e.time).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}・餘額 {fmtInt(e.balance)}
                    </span>
                  </span>
                  <span className="shrink-0 font-black" style={{ color: e.amount >= 0 ? "#b8860b" : "var(--dim)" }}>
                    {e.amount >= 0 ? `+${e.amount}` : e.amount}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {kmoney.ledger.length > 30 && (
            <p className="mt-2 text-[12px] text-[var(--dim)]">只顯示最近 30 筆，完整流水帳保留最近 200 筆。</p>
          )}
        </section>
      )}

      {kmoney?.isOwner && !kmoney.isGuest && (
        <KmoneyDebugSection kmoney={kmoney} reduceMotion={reduceMotion} />
      )}
    </div>
  );
}

// 除錯頁（僅空間主人）：流水帳在上方；這裡做手動調整、重置與平衡檢查。
function KmoneyDebugSection({ kmoney, reduceMotion }: { kmoney: Kmoney; reduceMotion: boolean }) {
  const queryClient = useQueryClient();
  const [amountText, setAmountText] = useState("100");
  const [message, setMessage] = useState("");
  const debug = useMutation({
    mutationFn: (args: { op: "adjust" | "resetDaily" | "resetTutorial" | "resetGuided"; amount?: number }) =>
      api.debugKmoney(args),
    onSuccess: (_res, args) => {
      setMessage(
        args.op === "adjust"
          ? "已調整餘額並寫入流水帳"
          : args.op === "resetDaily"
            ? "今日上限已重置"
            : args.op === "resetTutorial"
              ? "教學已重置（新手禮可再領一次）"
              : "引導關進度已重置",
      );
      void queryClient.invalidateQueries({ queryKey: ["kmoney"] });
    },
    onError: (e) => setMessage(e.message),
  });
  const earn = kmoney.earn;
  // 平衡檢查：用 DATA 數值即時模擬。休閒 = 每天 1 局（紀律全拿、
  // 檢討 70 分檔、復盤看完）；重度 = 每天 3 局（檢討 85 分檔）。
  // 每日挑戰 +30 為批次 D，模擬分「本批現行」與「含每日挑戰」兩列，
  // 方便對照規格預期（休閒約 70–90/日、700–900/週；重度碰 150 上限）。
  const disciplinePerGame =
    earn.disciplineStopLoss + earn.disciplineReason + earn.disciplineRestraint;
  const tier70 = earn.scoreTiers.find((t) => t.minScore === 70)?.amount ?? 10;
  const tier85 = earn.scoreTiers.find((t) => t.minScore === 85)?.amount ?? 20;
  const casualDailyNow = Math.min(
    kmoney.dailyCap,
    earn.dailyFirstGame + disciplinePerGame + tier70 + earn.reviewWatched,
  );
  const casualDailyWithChallenge = Math.min(kmoney.dailyCap, casualDailyNow + 30);
  const heavyDailyNow = Math.min(
    kmoney.dailyCap,
    earn.dailyFirstGame +
      earn.disciplineGamesPerDay * (disciplinePerGame + tier85 + earn.reviewWatched),
  );
  const heavyDailyWithChallenge = Math.min(kmoney.dailyCap, heavyDailyNow + 30);
  const weeklyTasksTotal = earn.weeklyTaskAmount * 3;
  const sim30 = (daily: number) =>
    Array.from({ length: 30 }, (_, i) => daily * (i + 1) + weeklyTasksTotal * Math.floor((i + 1) / 7));
  const casualCurve = sim30(casualDailyWithChallenge);
  const heavyCurve = sim30(heavyDailyWithChallenge);
  const curveMax = Math.max(...heavyCurve, 1);
  const toPoints = (curve: number[]) =>
    curve
      .map((v, i) => `${((i / 29) * 320).toFixed(1)},${(86 - (v / curveMax) * 78).toFixed(1)}`)
      .join(" ");
  return (
    <section className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm leading-relaxed" aria-label="K錢除錯">
      <h3 className="font-black">除錯（僅空間主人）</h3>
      <div className="mt-2 flex items-center gap-2">
        <label className="text-[13px] font-bold" htmlFor="debug-kmoney-amount">
          手動加減
        </label>
        <input
          {...FIELDS.debugKmoney.amount}
          id="debug-kmoney-amount"
          inputMode="numeric"
          value={amountText}
          onChange={(e) => setAmountText(e.target.value)}
          className="num min-h-11 w-24 rounded-xl bg-[var(--surface-alt)] px-3 font-bold"
          aria-label="除錯調整 K錢金額，可填負數"
        />
        <button
          type="button"
          disabled={debug.isPending}
          onClick={() => {
            const amount = Number(amountText);
            if (!Number.isInteger(amount) || amount === 0) {
              setMessage("請填非 0 整數（負數為扣除，餘額不為負）");
              return;
            }
            debug.mutate({ op: "adjust", amount });
          }}
          className="min-h-11 rounded-xl bg-[var(--surface-alt)] px-3 font-black text-[var(--accent)] disabled:opacity-50"
        >
          調整餘額
        </button>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <button type="button" disabled={debug.isPending} onClick={() => debug.mutate({ op: "resetDaily" })} className="min-h-11 rounded-xl bg-[var(--surface-alt)] px-2 text-[13px] font-black disabled:opacity-50">
          重置今日上限
        </button>
        <button type="button" disabled={debug.isPending} onClick={() => debug.mutate({ op: "resetTutorial" })} className="min-h-11 rounded-xl bg-[var(--surface-alt)] px-2 text-[13px] font-black disabled:opacity-50">
          重置教學
        </button>
        <button type="button" disabled={debug.isPending} onClick={() => debug.mutate({ op: "resetGuided" })} className="min-h-11 rounded-xl bg-[var(--surface-alt)] px-2 text-[13px] font-black disabled:opacity-50">
          重置引導關
        </button>
      </div>
      {message && (
        <p className="mt-2 text-[13px] font-bold" role="status">
          {message}
        </p>
      )}
      <div className="num mt-3 space-y-1 text-[13px]">
        <p className="font-black">平衡檢查（依目前 DATA 數值模擬）</p>
        <p>
          休閒玩家（每天 1 局、紀律全拿、檢討 70 分檔、復盤看完）：
          本批現行每日 {casualDailyNow}、每週約 {casualDailyNow * 7 + weeklyTasksTotal}（含每週任務）；
          加上每日挑戰（批次 D +30）後每日 {casualDailyWithChallenge}、每週約{" "}
          {casualDailyWithChallenge * 7 + weeklyTasksTotal}。
        </p>
        <p>
          重度玩家（每天 3 局、檢討 85 分檔）：
          本批現行每日 {heavyDailyNow}；加上每日挑戰後每日 {heavyDailyWithChallenge}
          （上限 {kmoney.dailyCap}）。
        </p>
        <p className="text-[var(--dim)]">
          規格預期：休閒每天約 70–90、每週約 700–900（每日挑戰上線後對照）；重度每天碰到 150 上限。
          {reduceMotion ? "（減少動畫開啟中）" : ""}
        </p>
        <svg viewBox="0 0 320 92" className="w-full" role="img" aria-label={`模擬 30 天 K錢收入曲線：休閒約 ${casualCurve[29]}，重度約 ${heavyCurve[29]}（含每日挑戰與每週任務）`}>
          <polyline points={toPoints(heavyCurve)} fill="none" stroke="#b8860b" strokeWidth={2.5} strokeLinejoin="round" />
          <polyline points={toPoints(casualCurve)} fill="none" stroke={DOWN} strokeWidth={2.5} strokeLinejoin="round" />
        </svg>
        <p className="text-[12px] text-[var(--dim)]">
          模擬 30 天累計（含每日挑戰與每週任務）：休閒約 {fmtInt(casualCurve[29] ?? 0)} K錢（綠）、
          重度約 {fmtInt(heavyCurve[29] ?? 0)} K錢（金）。不含成就、連續獎勵與一次性禮包。
        </p>
      </div>
    </section>
  );
}

function ChecklistPanel() {
  const phase1 = [
    ["手機打開遊戲", "底部分頁有行情/下單/持倉/報告/排行/我的，K線圖佔主畫面一半以上，所有按鈕至少 44px 好按。"],
    ["電腦打開遊戲", "三欄：左選單（常用/分析/設定）、中圖表、右下單與持倉。"],
    ["頂部風險狀態列", "常駐顯示持倉占資金比例、今日損益、距離熔斷還剩多少。"],
    ["按買進下單", "底部抽屜出現；選理由、情緒、停損後按送出，先跳確認摘要（標的/張數/預估金額/停損虧損）。"],
    ["下大部位（>50%資金）", "確認摘要要求勾選二次確認，沒勾不能送出。"],
    ["設定關閉小部位確認", "小部位直接送出；大部位仍要二次確認。"],
    ["買賣按鈕", "左紅▲買進、右綠▼放空，位置顏色文字都不同，不會按錯邊。"],
    ["未實現損益條", "主畫面常駐顯示未實現損益金額＋百分比與均價→現價；空手顯示 NT$0，下單面板與持倉頁同步顯示。"],
    ["換一檔", "按未實現損益條旁「換一檔」同模式重新抽一檔；空手沒交易直接換，有持倉/待成交/已平倉先跳確認，放棄這局不計跨局累計。"],
  ];
  const phase2 = [
    ["圖表預設", "K線＋成交量＋MA5/MA20；其他指標點「加入指標」展開。"],
    ["點一根K線", "十字游標標出該根，頂部顯示開高低收量；雙指縮放、拖曳平移可用。"],
    ["區間快捷鈕", "30/60/90根/全部一鍵切換顯示範圍。"],
    ["買賣點與停損線", "圖上有買/賣標記與黃色停損線。"],
    ["復盤差價動畫", "點開每筆檢討自動播：價格從買入跑到賣出、差價帶展開、毛差價扣費稅跳到淨損益；可按重播，減少動畫開啟時直接顯示結果。"],
    ["報告頁", "資金曲線與回撤圖共用時間軸；有年化/夏普/期望值/月報酬與0050對照。"],
    ["深淺色與字體", "設定可切跟隨系統/淺/深、字體小中大、減少動畫、音效。"],
    ["新手教學", "首次開啟自動進教學（介紹＋5步互動），可略過；主選單「說明」與設定可重看。專有名詞旁「？」有白話說明。"],
  ];
  const phase3 = [
    ["個人資料", "點頂部頭像、底部分頁「我的」或大廳「個人資料」：看暱稱、等級經驗、累計損益、勝率、連勝、各模式戰績、成就徽章與最近戰績。"],
    ["改暱稱/頭像/座右銘", "個人資料按「編輯個人資料」儲存後，頂部、大廳與排行榜立刻換成新名字；暱稱空白會擋下並提示。"],
    ["編輯未儲存提醒", "編輯個人資料改了暱稱/座右銘/頭像圖示/底色/外框還沒按儲存，就按取消編輯、點頭像收合、關閉面板、看排行榜或快速入口離開，會跳確認列出改了什麼：儲存並離開／不儲存離開／繼續編輯；沒改東西直接離開不跳。表單裡也會顯示有未儲存變更，頭像照片即選即套用不受影響。"],
    ["排行榜", "底部分頁「排行」或頂部「排行」：前三名頒獎台＋完整名單，自己那列有框標示；可切全部時間/本週（週一重置）與累計損益/檢討分/勝率/等級四種排名。按右上「回主頁」關閉排行榜會回到主頁，不會跳回交易畫面；主頁按「回交易」可繼續目前這局。"],
    ["單局最佳戰績", "排行榜下方列獲利最高的局（誰、哪段走勢、賺多少）；沒交易或虧損的局不進這張榜。"],
    ["結算看名次", "打完一局結算頁顯示目前排行榜名次，按「看排行榜」直接跳過去。"],
    ["朋友一起上榜", "把空間分享給朋友，他們打完的局用自己的暱稱上榜；每個人的個人資料只算自己的局。"],
  ];
  const phase4 = [
    ["自訂頭像（照片）", "個人資料點大頭像或「編輯個人資料」→「上傳照片當頭像」選照片：立刻套用並自動裁正方形，頂部、大廳、排行榜同步換；「移除照片」回到圖示頭像。"],
    ["自訂頭像（圖示/底色/外框）", "編輯個人資料裡選圖示（K線/火箭/貓等）、10 種底色、外框，上方大預覽即時變化，按儲存套用。"],
    ["頭像框稀有度", "外框分普通（紅綠/鐵灰 Lv.2）→稀有（銀 Lv.3/翡翠 Lv.4/藍寶三棲成就）→史詩（金 Lv.5/彩虹 Lv.7）→傳奇（烈焰，封神一局成就）→神話（星河，百萬獲利成就）；未解鎖有鎖頭與條件，伺服器也會擋未解鎖硬選。頭框都有動態：外框流光旋轉（越稀有轉越快，星河反向轉），稀有以上加掃光與呼吸光暈，史詩金框/彩虹框有閃爍星芒、傳奇烈焰框光暈像火跳動還冒火星、神話星河框有星光閃爍；頂部、個人資料、排行榜與選框預覽都看得到，開啟減少動畫時全部靜止。"],
    ["排行榜榮耀舞台", "前三名站在深藍舞台上：聚光燈搖擺、星空、第一名皇冠浮動＋金色光暈、獎台階梯金銀銅；點任一位看個人資料。"],
    ["版面收合", "成就徽章、最近戰績、單局最佳戰績、快速入口預設收合，標題列有摘要（已解鎖幾項/最高單局），點開才展開，手機電腦都乾淨。"],
    ["排行榜直觀展示", "「你目前第 X 名」卡顯示離上一名差多少；每列有相對長條一眼比大小，近況勝/敗/平圓點（最近5局）與連勝連敗標示。"],
    ["點開看個人資料（手機）", "點頒獎台、名單任一列或單局最佳戰績：整頁切到該玩家資料（頭像/座右銘/名次/累計損益/勝率/各模式/成就/最近戰績），「回排行榜」返回。"],
    ["點開看個人資料（電腦）", "排行榜變寬版雙欄：左邊榜單、右邊常駐玩家資料，點不同玩家右欄即時換人；名單多出局數/勝率/檢討/近況欄位。"],
    ["名次專屬標籤", "前三名暱稱旁有金「排行榜第一名」（皇冠閃耀）/銀「第二名」/銅「第三名」標籤，第 4–10 名「排行榜前十名」；頒獎台、名單、個人資料、頂部、大廳、結算都看得到。排行榜裡依目前榜單（期間＋排名依據），個人資料旁依全部時間累計損益。"],
    ["稱號櫃裝備稱號", "個人資料「稱號櫃」共 20 個稱號（普通→神話）：成就、等級、累計費稅或目前名次解鎖，未解鎖有鎖頭與條件；點已解鎖立刻裝備到暱稱旁，再點一次卸下，排行榜與點開的個人資料同步顯示，伺服器擋未解鎖硬選。"],
    ["名次稱號失效恢復", "「榜首王者/頒獎台常客/前十強」看目前全部時間名次：掉出名次暫時不顯示（稱號櫃標暫時失效），回到名次自動恢復，不用重裝。"],
    ["翅膀名牌", "稀有以上的稱號名牌兩邊長翅膀（稀有藍小翅膀→史詩紫→傳奇金→神話粉帶星光，越稀有越大，傳奇/神話會扇動），普通稱號沒有；排行榜前三名標籤也有金/銀/銅翅膀（第一名金翅膀會扇動），第 4–10 名沒有。頂部、個人資料、排行榜舞台與名單、單局最佳都看得到，稱號櫃裡可先預覽；減少動畫開啟時翅膀不扇動。"],
  ];
  const batchA = [
    ["主選單看 K錢膠囊", "右上角金色圓幣膠囊顯示「K錢 餘額」與今日已獲得/150；點開進 K錢商店。舊玩家首次開啟自動補發早期玩家禮 +50，戰績/頭像框/稱號完整保留。"],
    ["打完一局看結算", "結算頁有「本局 K錢收入」明細：每日首局 +20、全程設停損 +8、填完理由 +4、筆數節制 +8、檢討分檔、逐行出現、總額飄字；沒領到的項目寫明原因。賠錢但有停損節制一樣領得到。"],
    ["點開檢討領復盤獎勵", "結算頁點開任一筆檢討看完差價動畫與內容後，按「復盤看完了，領 +3 K錢」入帳（每日前 3 局、結算當日有效）。"],
    ["防刷驗證", "一局沒做完整交易就結束 → 結算明細顯示未領原因；同一段真實歷史/挑戰重複打 → 不重複發放；交易筆數超過上限（當沖 6、波段 5）→ 節制獎勵未領並寫明筆數。"],
    ["停損合理範圍", "波段停損距離超過 12%（當沖 3%）或中途放寬停損 → 全程設停損獎勵未領，明細寫明原因。"],
    ["每日上限", "日常來源一天最多 150；達上限時明細顯示「今日 K錢已達上限 150，明天再來」，一次性獎勵（成就/每週任務）不受影響。"],
    ["新手教學", "主選單「新手教學」或說明頁進入：介紹頁＋5 步互動（按下一根 3 次、買進、設 -5% 停損、選理由、看損益條、賣出看檢討、K錢介紹），走完領新手禮 +50（只領一次）；略過不發禮。"],
    ["引導關 3 局", "主選單/說明頁「新手引導關」依序開：第 1 局固定波段只做多停損預設 -8%、第 2 局結算說明停損分數、第 3 局開放放空並指出最常犯錯誤；每局完成領 +20（不論賺賠，只領一次）。"],
    ["說明頁", "主選單「說明」常駐：定位句、遊戲目標、K線怎麼看、停損、檢討分、K錢怎麼賺/怎麼花、每週任務進度、常見問題、流水帳；專有名詞旁「？」白話提示。"],
    ["每週任務與成就", "本週完成 3 局/一局全程停損/檢討 70 分兩次，各 +40（週一重置）；成就首次達成 +10～+100。都在結算明細逐行顯示。"],
    ["除錯（僅主人）", "說明頁底部除錯區：流水帳、手動加減餘額、重置今日上限/教學/引導關、平衡檢查與模擬 30 天收入曲線（休閒/重度每日每週數字）。"],
    ["後續批次（等確認）", "Boss 盤（批次 C）、每日挑戰與排行榜主榜改版/合規文案（批次 D）尚未開放；歷史極端行情挑戰入口已依要求移除，舊戰績與成就保留。"],
  ];
  const batchB = [
    ["打開 K錢商店", "點頂部 K錢膠囊、大廳「K錢商店」、電腦左選單或個人資料快速入口：商店頂部固定顯示餘額與今日已獲得/150，六分頁（頭像框/稱號/名牌特效/戰績圖樣式/便利券/行情包），手機兩欄、電腦四欄，按鈕至少 44px。"],
    ["商品定價", "頭像框普通 100/稀有 300/史詩 800/傳說 2,000（神話不販售）；稱號 150/400/800；名牌特效 400/900/1,500；戰績圖 150–400；復盤動畫風格 200；補簽券 80、連勝保護券 120、改暱稱卡 50；練習行情包 120–300。頭像框為木紋/海藍/紫晶/金穗、翅膀為藍/紫/金羽翼（外觀素材包）；每季限定外觀下架後不再販售、已擁有可繼續裝備。"],
    ["外觀素材包視覺", "K錢圖示、頭像框（木紋/海藍/紫晶/金穗）、翅膀（藍/紫/金羽翼）、補簽與連勝保護券、稱號標籤都用素材包 SVG；裝備後頂部、大廳、個人資料、排行榜同步顯示。Boss 圖示留待批次 C。"],
    ["預覽即時套用", "點任一商品，商店頂部自己的頭像/名牌/戰績圖小圖立刻換成預覽樣式；按「清除預覽」回到目前裝備。未購買只是預覽，不會真的換上。"],
    ["購買與狀態按鈕", "餘額夠按「購買・N K錢」扣款入帳並寫流水帳，跳「已購買，要現在裝備嗎」；已擁有灰階＋「已擁有」標籤，按「裝備」換上、裝備中再點卸下；餘額不夠按鈕顯示「K錢不足・還差 N」不能買。"],
    ["500 以上二次確認", "買 800/900/1,500/2,000 的商品先跳確認（價格、目前餘額、買完剩多少），按「先不要」不扣款；500 以下直接購買。"],
    ["裝備後到處看得到", "裝備商店頭像框/稱號/翅膀後，頂部、大廳、個人資料、排行榜舞台與名單、點開的個人資料都同步顯示；商店稱號也會出現在稱號櫃。沒裝備稱號但有翅膀時，翅膀配等級稱謂顯示。"],
    ["戰績圖與復盤風格", "裝備戰績圖樣式後到個人資料按「下載戰績圖」，下載的 PNG 套用該底圖邊框；裝備復盤動畫風格後，每筆檢討的買賣差價動畫換成霓虹/手繪風，紅漲綠跌不變。"],
    ["補簽券", "便利券分頁買補簽券（80，每週限 2，買滿顯示本週已達限購）；昨天漏掉連續天數、今天還沒完成局時，「使用補簽券」補上昨天、連續天數 +1；沒中斷時按鈕不能按並說明原因。"],
    ["連勝保護券", "買連勝保護券（120，每週限 1）；自動使用開啟時，2 連勝以上輸掉一局自動消耗 1 張，結算頁與個人資料顯示保護生效、連勝顯示不斷；不影響成就與排行榜成績。可在便利券分頁關閉自動使用。"],
    ["改暱稱卡", "暱稱每 30 天免費改 1 次（第一次取名字不消耗）；額度用掉後改名會被擋並顯示下次免費日期，買改暱稱卡（50，每 30 天限 1）後改名自動用卡。個人資料編輯表單有顯示額度與持卡數。"],
    ["練習行情包", "買盤整/假突破/高檔反轉/低檔止跌專題（120–300）後按「開始練習」開波段專練局，頂部與結算標示練習；打完不計排行榜、戰績、經驗與 K錢，結算 K錢明細寫明原因。沒買不能開，伺服器也會擋。"],
    ["不賣影響成績的商品", "商店沒有提示、額外下單次數、延長局長、滑價/手續費優惠等商品；訪客只能預覽不能購買。"],
    ["歷史極端行情挑戰已移除", "大廳不再顯示疫情急跌/航運狂潮/空頭熊市/AI狂飆/八月股災 5 個挑戰入口；當沖/波段/真實歷史與其他功能保留，舊挑戰戰績與「極端行情生還者」成就保留。"],
    ["本批未做（等確認）", "Boss 盤（批次 C）、每日挑戰與排行榜主榜改版/合規文案（批次 D）尚未開放，等確認再做。"],
  ];
  const render = (title: string, rows: string[][]) => (
    <section className="rounded-2xl bg-[var(--surface)] px-4 py-4">
      <h3 className="font-black">{title}</h3>
      <ul className="mt-2 space-y-2.5 text-sm leading-relaxed">
        {rows.map(([op, expect]) => (
          <li key={op}><strong>{op}</strong> → {expect}</li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-[var(--dim)]">
        畫面描述：手機直式，頂部風險列＋資金，中間大K線圖，下方買賣鈕與底部分頁；
        電腦三欄，左選單、中圖表、右下單持倉。逐項操作對照預期結果即可驗收。
      </p>
      {render("v1.1 批次 B：K錢商店", batchB)}
      {render("v1.1 批次 A：K錢核心與新手教學", batchA)}
      {render("階段一：版面與下單防呆", phase1)}
      {render("階段二：圖表與視覺", phase2)}
      {render("個人資料與排行榜", phase3)}
      {render("自訂頭像與排行榜改版", phase4)}
    </div>
  );
}

// ---------- 新手教學（v1.1 批次 A）----------
// 固定教學行情、結果固定，不計入戰績與排行榜：1 頁介紹 + 5 步互動。
// 走完領新手禮 +50 K錢（只領一次）；略過不發禮，可從說明重看再領。
const TUTORIAL_CANDLES = [
  { open: 96, high: 97, low: 95, close: 96.5, volume: 800 },
  { open: 96.5, high: 97.5, low: 96, close: 97, volume: 900 },
  { open: 97, high: 98, low: 96.5, close: 97.5, volume: 1100 },
  { open: 97.5, high: 98.5, low: 97, close: 98, volume: 1000 },
  { open: 98, high: 99, low: 97.5, close: 98.5, volume: 1300 },
  { open: 98.5, high: 99.5, low: 98, close: 99, volume: 1200 },
  { open: 99, high: 100, low: 98.5, close: 99.5, volume: 1500 },
  { open: 99.5, high: 100.5, low: 99, close: 100, volume: 1800 },
  { open: 100, high: 102, low: 99.5, close: 101.5, volume: 2200 },
  { open: 101.5, high: 103, low: 101, close: 102.5, volume: 2000 },
  { open: 102.5, high: 104, low: 102, close: 103.5, volume: 1900 },
] as const;

function TutorialChart({
  revealed,
  highlight,
  stopPrice,
}: {
  revealed: number;
  highlight: "chart" | "volume" | null;
  stopPrice: number | null;
}) {
  const shown = TUTORIAL_CANDLES.slice(0, revealed);
  const W = 340;
  const priceH = 150;
  const volH = 44;
  const lo = 94;
  const hi = 105;
  const y = (price: number) => 8 + ((hi - price) / (hi - lo)) * (priceH - 16);
  const slot = W / TUTORIAL_CANDLES.length;
  const maxVol = 2400;
  return (
    <div
      className="rounded-2xl bg-[var(--bg)] px-2 py-2"
      style={
        highlight
          ? { outline: `3px solid ${AMBER}`, outlineOffset: 2 }
          : undefined
      }
      role="img"
      aria-label={`教學K線圖，已出現 ${revealed} 根，最新收盤 ${shown[shown.length - 1]?.close ?? "—"} 元`}
    >
      <svg viewBox={`0 0 ${W} ${priceH + volH + 8}`} className="w-full">
        {stopPrice !== null && (
          <>
            <line x1={0} x2={W} y1={y(stopPrice)} y2={y(stopPrice)} stroke={AMBER} strokeDasharray="5 4" strokeWidth={1.5} />
            <text x={W - 56} y={y(stopPrice) - 4} fontSize={11} fill={AMBER} fontWeight="bold">
              停損 {stopPrice}
            </text>
          </>
        )}
        {shown.map((c, i) => {
          const cx = slot * i + slot / 2;
          const up = c.close >= c.open;
          const color = up ? UP : DOWN;
          const bodyTop = y(Math.max(c.open, c.close));
          const bodyH = Math.max(8, Math.abs(y(c.open) - y(c.close)));
          const volBarH = (c.volume / maxVol) * (volH - 6);
          return (
            <g key={i}>
              <line x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth={2} />
              <rect x={cx - slot * 0.3} y={bodyTop} width={slot * 0.6} height={bodyH} fill={color} rx={1} />
              <rect
                x={cx - slot * 0.3}
                y={priceH + 8 + (volH - 6 - volBarH)}
                width={slot * 0.6}
                height={volBarH}
                fill={color}
                opacity={highlight === "volume" ? 1 : 0.55}
                rx={1}
              />
            </g>
          );
        })}
      </svg>
      <p className="num text-center text-[12px] text-[var(--dim)]">
        最新收盤 {shown[shown.length - 1]?.close ?? "—"} 元・成交量 {fmtInt(shown[shown.length - 1]?.volume ?? 0)} 張
      </p>
    </div>
  );
}

function TutorialOverlay({
  reduceMotion,
  giftClaimed,
  guidedRoundsDone,
  onClose,
  onStartGuided,
}: {
  reduceMotion: boolean;
  giftClaimed: boolean;
  guidedRoundsDone: number;
  onClose: () => void;
  onStartGuided: (round: number) => void;
}) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0); // 0 介紹，1–5 互動步驟
  const [sub, setSub] = useState(0);
  const [revealed, setRevealed] = useState(5);
  const [nextCount, setNextCount] = useState(0);
  const [bought, setBought] = useState(false);
  const [stopSet, setStopSet] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [sold, setSold] = useState(false);
  const [giftMessage, setGiftMessage] = useState("");
  const complete = useMutation({
    mutationFn: (skipped: boolean) => api.completeTutorial({ skipped }),
    onSuccess: (res, skipped) => {
      void queryClient.invalidateQueries({ queryKey: ["kmoney"] });
      if (skipped) {
        onClose();
      } else {
        setGiftMessage(
          giftClaimed
            ? `新手禮已經領過了，目前 K錢 ${fmtInt(res.balance)}`
            : `領取新手禮 +50 K錢，目前 K錢 ${fmtInt(res.balance)}`,
        );
      }
    },
    onError: (e) => setGiftMessage(e.message),
  });
  const close = TUTORIAL_CANDLES[revealed - 1]?.close ?? 100;
  const entryPrice = 100;
  const stopPrice = 95;
  const unrealized = bought && !sold ? Math.round((close - entryPrice) * 1000) : 0;
  const nextGuided = Math.min(guidedRoundsDone + 1, 3);

  const primaryBtn =
    "min-h-12 flex-1 rounded-xl bg-[var(--accent)] px-3 font-black text-[var(--on-accent)] disabled:opacity-50";
  const ghostBtn =
    "min-h-12 rounded-xl bg-[var(--surface-alt)] px-4 font-bold disabled:opacity-50";

  return (
    <div
      className="fixed inset-0 z-[70] overflow-y-auto bg-black/60 px-4 pb-safe pt-safe"
      role="dialog"
      aria-label="新手教學"
    >
      <div className={`${reduceMotion ? "" : "sheet-in"} mx-auto my-6 w-full rounded-3xl bg-[var(--surface)] px-5 py-5 lg:max-w-lg`}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[12px] font-black text-[var(--dim)]">
            新手教學 {step === 0 ? "介紹" : `第 ${step} / 5 步`}
          </p>
          <button
            type="button"
            onClick={() => complete.mutate(true)}
            disabled={complete.isPending}
            className="min-h-11 rounded-lg bg-[var(--surface-alt)] px-3 text-sm font-bold disabled:opacity-50"
            aria-label="略過新手教學"
          >
            略過
          </button>
        </div>

        {step === 0 && (
          <>
            <h2 className="mt-2 text-xl font-black">歡迎來到裸K交易練習場</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[var(--dim)]">
              <li>你有 100 萬模擬本金，不是真錢，可以放心練習。</li>
              <li>畫面上是一檔股票的 K 線。每按一次「下一根」，時間就往前走一根 K。</li>
              <li>你要決定：買、賣、還是先觀望。</li>
              <li>結束後，系統會幫你打分數，告訴你哪裡做得好、哪裡可以更好。</li>
              <li>重點：這個遊戲比的不是誰賺最多，而是誰的決策最穩、最有紀律。</li>
            </ol>
            <div className="mt-4 flex gap-2">
              <button type="button" className={primaryBtn} onClick={() => { setStep(1); setSub(0); }}>
                開始教學
              </button>
            </div>
          </>
        )}

        {step >= 1 && step <= 4 && (
          <div className="mt-3">
            <TutorialChart
              revealed={revealed}
              highlight={step === 1 ? (sub === 0 ? "chart" : sub === 1 ? "volume" : null) : null}
              stopPrice={stopSet ? stopPrice : null}
            />
          </div>
        )}

        {step === 1 && sub === 0 && (
          <>
            <h2 className="mt-3 text-lg font-black">第 1 步：認識畫面</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              這是 K 線。台股慣例是紅色代表上漲、綠色代表下跌。每一根 K 線代表一段時間內的開盤、最高、最低、收盤。
            </p>
            <div className="mt-4 flex gap-2">
              <button type="button" className={primaryBtn} onClick={() => setSub(1)}>下一步</button>
            </div>
          </>
        )}
        {step === 1 && sub === 1 && (
          <>
            <h2 className="mt-3 text-lg font-black">下面的柱子是成交量</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              下面的柱子是成交量，越高代表越多人交易。
            </p>
            <div className="mt-4 flex gap-2">
              <button type="button" className={primaryBtn} onClick={() => setSub(2)}>下一步</button>
            </div>
          </>
        )}
        {step === 1 && sub === 2 && (
          <>
            <h2 className="mt-3 text-lg font-black">按「下一根」讓時間往前走</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              按這裡，時間會往前走一根。試著按 3 次看看。（已按 {nextCount} / 3 次）
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className={`${primaryBtn} ${reduceMotion ? "" : "next-glow"}`}
                aria-label={`下一根，教學已按 ${nextCount} 次，還要按 ${3 - nextCount} 次`}
                onClick={() => {
                  const n = nextCount + 1;
                  setNextCount(n);
                  setRevealed((r) => Math.min(r + 1, TUTORIAL_CANDLES.length));
                  if (n >= 3) {
                    setStep(2);
                    setSub(0);
                  }
                }}
              >
                下一根 ▶（{nextCount}/3）
              </button>
            </div>
          </>
        )}

        {step === 2 && !bought && (
          <>
            <h2 className="mt-3 text-lg font-black">第 2 步：第一筆交易</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              現在試著買進 1 張。教學行情固定，買進價 {entryPrice} 元。
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="min-h-12 flex-1 rounded-xl px-3 font-black text-white"
                style={{ background: UP }}
                onClick={() => setBought(true)}
              >
                ▲ 買進 1 張
              </button>
              <button type="button" className={ghostBtn} disabled aria-label="放空（教學中不可按）">
                ▼ 放空
              </button>
            </div>
          </>
        )}
        {step === 2 && bought && !stopSet && (
          <>
            <h2 className="mt-3 text-lg font-black">很好！你已經持有部位</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              接下來最重要的一件事：設定停損。停損是你預先決定的「認錯價」。
              價格跌到這裡就自動賣出，避免小虧變大虧。請把停損設在 -5%（{stopPrice} 元）。
            </p>
            <div className="mt-4 flex gap-2">
              <button type="button" className={primaryBtn} onClick={() => setStopSet(true)}>
                停損設在 -5%（{stopPrice} 元）
              </button>
            </div>
          </>
        )}
        {step === 2 && bought && stopSet && (
          <>
            <h2 className="mt-3 text-lg font-black">選一個進場理由</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              也請選一個進場理由，之後檢討時才能知道你當初怎麼想。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={reason === r}
                  onClick={() => setReason(r)}
                  className="min-h-11 rounded-full px-3 text-sm font-bold"
                  style={{
                    background: reason === r ? "var(--accent)" : "var(--surface-alt)",
                    color: reason === r ? "var(--on-accent)" : "var(--text)",
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className={primaryBtn}
                disabled={!reason}
                onClick={() => { setStep(3); setNextCount(0); }}
              >
                {reason ? "下一步" : "先選一個理由"}
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <div
              className="num mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2"
              aria-label={`未實現損益 ${unrealized >= 0 ? "+" : "−"}${fmtInt(Math.abs(unrealized))} 元，多單 1 張，均價 ${entryPrice}，現價 ${close}，停損 ${stopPrice}`}
              style={{ outline: `3px solid ${AMBER}`, outlineOffset: 2 }}
            >
              <p className="text-[11px] font-bold text-[var(--dim)]">未實現損益</p>
              <p className="text-lg font-black" style={{ color: unrealized >= 0 ? UP : DOWN }}>
                {unrealized >= 0 ? "+" : "−"}NT${fmtInt(Math.abs(unrealized))}
                <span className="ml-2 text-sm">（{unrealized >= 0 ? "+" : "−"}{Math.abs(((close - entryPrice) / entryPrice) * 100).toFixed(1)}%）</span>
              </p>
              <p className="text-[12px] text-[var(--dim)]">
                ▲ 多 1 張 @均價 {entryPrice} → 現價 {close}・停損 {stopPrice}
              </p>
            </div>
            <h2 className="mt-3 text-lg font-black">第 3 步：看懂損益條</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              這裡顯示你現在賺或賠多少、均價與現價、停損價。看這條，比盯著 K 線更能保持冷靜。
              再按「下一根」3 次，看看價格怎麼走。（已按 {nextCount} / 3 次）
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className={primaryBtn}
                aria-label={`下一根，教學已按 ${nextCount} 次，還要按 ${3 - nextCount} 次`}
                onClick={() => {
                  const n = nextCount + 1;
                  setNextCount(n);
                  setRevealed((r) => Math.min(r + 1, TUTORIAL_CANDLES.length));
                  if (n >= 3) setStep(4);
                }}
              >
                下一根 ▶（{nextCount}/3）
              </button>
            </div>
          </>
        )}

        {step === 4 && !sold && (
          <>
            <h2 className="mt-3 text-lg font-black">第 4 步：賣出與檢討</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              價格來到 {close} 元。按賣出，完成這筆交易。
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="min-h-12 flex-1 rounded-xl px-3 font-black text-white"
                style={{ background: DOWN }}
                onClick={() => setSold(true)}
              >
                ▼ 賣出 1 張（{close} 元）
              </button>
            </div>
          </>
        )}
        {step === 4 && sold && (
          <>
            <h2 className="mt-3 text-lg font-black">檢討：84 分</h2>
            <p className="num mt-1 text-sm leading-relaxed text-[var(--dim)]">
              這筆買 {entryPrice} 賣 {close}，獲利 NT${fmtInt(Math.round((close - entryPrice) * 1000))}（教學固定行情，未扣費稅）。
              系統用 100 分評你這筆交易：進場位置 30 分、停損 25 分、風險報酬比 20 分、出場紀律 25 分。
              分數和賺賠是分開的，賠錢但做對事，分數也可以很高。
            </p>
            <div className="mt-3 space-y-1.5">
              <ScoreBar label="進場位置" score={24} max={30} />
              <ScoreBar label="停損設定" score={23} max={25} />
              <ScoreBar label="風報比" score={16} max={20} />
              <ScoreBar label="出場紀律" score={21} max={25} />
            </div>
            <div className="mt-4 flex gap-2">
              <button type="button" className={primaryBtn} onClick={() => setStep(5)}>下一步</button>
            </div>
          </>
        )}

        {step === 5 && (
          <>
            <h2 className="mt-3 flex items-center gap-2 text-lg font-black">
              <KMoneyIcon size={26} /> 第 5 步：K錢與目標
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              做到停損、不亂交易、認真檢討，就能獲得 K錢。K錢可以換頭像框、稱號等外觀，
              但不會讓你變強，也不會影響排行榜。
            </p>
            <div className="num mt-3 space-y-1.5 rounded-2xl bg-[var(--bg)] px-4 py-3 text-sm">
              <p className="flex justify-between"><span>每日首局</span><strong>+20</strong></p>
              <p className="flex justify-between"><span>全程設停損</span><strong>+8</strong></p>
              <p className="flex justify-between"><span>填完進場理由</span><strong>+4</strong></p>
              <p className="flex justify-between"><span>交易筆數節制</span><strong>+8</strong></p>
              <p className="flex justify-between"><span>復盤看完</span><strong>+3</strong></p>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
              每天有一題大家都一樣的挑戰，之後還有 Boss 行情等你挑戰（後續批次開放）。
              教學完成！先玩 3 局引導關熟悉一下吧。
            </p>
            {giftMessage && (
              <p className="mt-3 text-center text-sm font-black" role="status">
                {giftMessage}
              </p>
            )}
            <div className="mt-4 flex flex-col gap-2">
              {!giftMessage && (
                <button
                  type="button"
                  className={primaryBtn}
                  disabled={complete.isPending}
                  onClick={() => complete.mutate(false)}
                >
                  {complete.isPending ? "領取中…" : giftClaimed ? "完成教學" : "領取新手禮 +50 K錢"}
                </button>
              )}
              {giftMessage && guidedRoundsDone < 3 && (
                <button
                  type="button"
                  className={primaryBtn}
                  onClick={() => onStartGuided(nextGuided)}
                >
                  開始引導第 {nextGuided} 局 ▶
                </button>
              )}
              <button type="button" className={ghostBtn} onClick={onClose}>
                先逛逛主選單
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- chart ----------
interface ChartMarker {
  barIndex: number;
  price: number;
  side: "buy" | "sell";
  kind: string;
}
interface ChartProps {
  candles: Candle[];
  startIdx: number;
  visible: number;
  revealed: number;
  mode: Mode;
  supports: { price: number; touches: number }[];
  resistances: { price: number; touches: number }[];
  burstIndices: number[];
  markers: ChartMarker[];
  stopPrice: number | null;
  dark?: boolean;
  indicators: IndicatorSettings;
  series: IndicatorSeries | null;
  selectedIdx: number | null;
  interactive?: boolean;
  onSelect?: (idx: number | null) => void;
  onPan?: (end: number) => void;
  onZoomTo?: (visible: number) => void;
}

function Chart(props: ChartProps) {
  const { candles, startIdx, visible, revealed, interactive = true } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const geomRef = useRef({ padL: 4, plotW: 0, slot: 1 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ w: rect.width, h: rect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w === 0 || size.h === 0) return;
    geomRef.current = drawChart(canvas, props, size.w, size.h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props, size]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    mode: "drag" | "pinch";
    startX: number;
    startY: number;
    startTime: number;
    startEnd: number;
    startDist: number;
    startVisible: number;
    moved: boolean;
  } | null>(null);
  const end = startIdx + visible;

  if (!interactive) {
    return (
      <div ref={wrapRef} className="relative h-full w-full">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="檢討K線圖，標出支撐壓力、爆量K、進出場點、停損與已開啟的指標"
          className="absolute inset-0 h-full w-full"
        />
      </div>
    );
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      gesture.current = {
        mode: "drag",
        startX: e.clientX,
        startY: e.clientY,
        startTime: Date.now(),
        startEnd: end,
        startDist: 0,
        startVisible: visible,
        moved: false,
      };
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (a && b) {
        gesture.current = {
          mode: "pinch",
          startX: 0,
          startY: 0,
          startTime: Date.now(),
          startEnd: end,
          startDist: Math.hypot(a.x - b.x, a.y - b.y),
          startVisible: visible,
          moved: true,
        };
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (Math.abs(e.clientX - g.startX) > 8 || Math.abs(e.clientY - g.startY) > 8) g.moved = true;
    if (g.mode === "pinch" && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (a && b && g.startDist > 0) {
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        props.onZoomTo?.(clamp(Math.round((g.startVisible * g.startDist) / dist), MIN_VISIBLE, revealed));
      }
    } else if (g.mode === "drag" && pointers.current.size === 1 && g.moved) {
      const slot = Math.max(1, (size.w - 58) / visible);
      const shift = Math.round((e.clientX - g.startX) / slot);
      props.onPan?.(clamp(g.startEnd - shift, visible, revealed));
    }
  };

  const onPointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = gesture.current;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) {
      // Tap (no drag) selects a bar to inspect.
      if (g && g.mode === "drag" && !g.moved && Date.now() - g.startTime < 500) {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const { padL, slot } = geomRef.current;
        const idx = startIdx + Math.floor((x - padL) / Math.max(1, slot));
        if (idx >= startIdx && idx < startIdx + visible && idx < candles.length) {
          props.onSelect?.(props.selectedIdx === idx ? null : idx);
        }
      }
      gesture.current = null;
    } else if (pointers.current.size === 1) {
      const [remaining] = [...pointers.current.values()];
      if (remaining) {
        gesture.current = {
          mode: "drag",
          startX: remaining.x,
          startY: remaining.y,
          startTime: Date.now(),
          startEnd: end,
          startDist: 0,
          startVisible: visible,
          moved: true,
        };
      }
    }
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`K線圖，目前顯示第 ${startIdx + 1} 到第 ${end} 根，可左右滑動、縮放，點選查看單根${props.indicators.ma ? "，均線開" : ""}${props.indicators.volMa ? "，量均線開" : ""}${props.indicators.vwap ? "，VWAP開" : ""}${props.indicators.sub !== "none" ? `，${props.indicators.sub.toUpperCase()}副圖開` : ""}`}
        className="absolute inset-0 h-full w-full touch-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onWheel={(e) => {
          props.onZoomTo?.(clamp(Math.round(visible * (e.deltaY > 0 ? 1.15 : 0.87)), MIN_VISIBLE, revealed));
        }}
      />
    </div>
  );
}

function drawChart(
  canvas: HTMLCanvasElement,
  props: ChartProps,
  w: number,
  h: number,
): { padL: number; plotW: number; slot: number } {
  const { candles, startIdx, visible, mode, supports, resistances, markers, stopPrice, selectedIdx, indicators, series } = props;
  const gridColor = props.dark === false ? "#dde5ee" : GRID;
  const dimColor = props.dark === false ? "#5b6b7d" : DIM;
  const burstSet = new Set(props.burstIndices);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  const padL = 4;
  const padR = 56;
  const plotW = w - padL - padR;
  const slot = plotW / visible;
  if (!ctx) return { padL, plotW, slot };
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const slice = candles.slice(startIdx, startIdx + visible);
  if (slice.length === 0) return { padL, plotW, slot };

  const padT = 20;
  const timeH = 18;
  const plotH = h - padT - timeH;
  const hasSub = indicators.sub !== "none" && series !== null;
  const subH = hasSub ? Math.round(plotH * 0.2) : 0;
  const volH = Math.round(plotH * (hasSub ? 0.15 : 0.18));
  const priceH = plotH - volH - subH - (hasSub ? 26 : 10);
  const volTop = padT + priceH + 10;
  const subTop = volTop + volH + 16;
  const panesBottom = hasSub ? subTop + subH : volTop + volH;
  const bodyW = Math.max(1, slot * 0.62);

  // Y range from visible bars only — never from future bars. Nearest
  // support/resistance/stop may extend it a little so lines stay visible.
  let lo = Infinity;
  let hi = -Infinity;
  let maxVol = 0;
  for (const c of slice) {
    lo = Math.min(lo, c.low);
    hi = Math.max(hi, c.high);
    maxVol = Math.max(maxVol, c.volume);
  }
  if (series) {
    const overlay: Series[] = [];
    if (indicators.ma) overlay.push(series.ma5, series.ma20);
    if (indicators.vwap) overlay.push(series.vwap);
    for (const line of overlay) {
      for (let i = startIdx; i < startIdx + slice.length; i++) {
        const v = line[i];
        if (v !== null && v !== undefined) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
    }
    if (indicators.volMa) {
      for (const line of [series.volMa5, series.volMa20]) {
        for (let i = startIdx; i < startIdx + slice.length; i++) {
          const v = line[i];
          if (v !== null && v !== undefined) maxVol = Math.max(maxVol, v);
        }
      }
    }
  }
  const baseRange = Math.max(hi - lo, hi * 0.002);
  const linePrices = [
    supports[0]?.price,
    resistances[0]?.price,
    stopPrice ?? undefined,
  ].filter((p): p is number => p !== undefined && p !== null);
  for (const p of linePrices) {
    if (p > hi && p < hi + baseRange * 0.6) hi = p;
    if (p < lo && p > lo - baseRange * 0.6) lo = p;
  }
  const range = Math.max(hi - lo, hi * 0.002);
  hi += range * 0.07;
  lo -= range * 0.07;
  const y = (p: number) => padT + ((hi - p) / (hi - lo)) * priceH;
  const xAt = (globalIdx: number) => padL + (globalIdx - startIdx + 0.5) * slot;

  ctx.font = "10px system-ui, sans-serif";

  // Grid + price labels
  ctx.strokeStyle = gridColor;
  ctx.fillStyle = dimColor;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const p = lo + ((hi - lo) * i) / 4;
    const yy = Math.round(y(p)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(padL, yy);
    ctx.lineTo(padL + plotW, yy);
    ctx.stroke();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(fmtPrice(p), padL + plotW + 6, yy);
  }

  // Previous-day / today divider (intraday boundary at global index 54)
  ctx.fillStyle = DIM;
  ctx.textBaseline = "alphabetic";
  if (mode === "intraday") {
    const boundary = 54;
    if (startIdx < boundary && boundary < startIdx + visible) {
      const x = padL + (boundary - startIdx) * slot;
      ctx.strokeStyle = "#3a4658";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, panesBottom);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = "right";
      ctx.fillText("前一日", x - 4, padT - 6);
      ctx.textAlign = "left";
      ctx.fillText("今日", x + 4, padT - 6);
    } else {
      ctx.textAlign = "left";
      ctx.fillText(startIdx >= boundary ? "今日" : "前一日", padL + 2, padT - 6);
    }
  } else {
    ctx.textAlign = "left";
    ctx.fillText(startIdx + visible <= 120 ? (mode === "real" ? "真實歷史120根" : "歷史120根") : mode === "real" ? "真實歷史進行中" : "波段進行中", padL + 2, padT - 6);
    const boundary = 120;
    if (startIdx < boundary && boundary < startIdx + visible) {
      const x = padL + (boundary - startIdx) * slot;
      ctx.strokeStyle = "#3a4658";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, panesBottom);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = "left";
      ctx.fillText("開始玩", x + 4, padT - 6);
    }
  }

  // Support / resistance lines
  const drawLevel = (price: number, color: string, label: string, strong: boolean) => {
    if (price < lo || price > hi) return;
    const yy = y(price);
    ctx.strokeStyle = color;
    ctx.globalAlpha = strong ? 0.85 : 0.35;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, yy);
    ctx.lineTo(padL + plotW, yy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    if (strong) {
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(`${label} ${fmtPrice(price)}`, padL + 3, yy - 2);
      ctx.textBaseline = "alphabetic";
    }
  };
  resistances.forEach((l, i) => drawLevel(l.price, UP, "壓力", i === 0));
  supports.forEach((l, i) => drawLevel(l.price, DOWN, "支撐", i === 0));

  // Stop line
  if (stopPrice !== null && stopPrice >= lo && stopPrice <= hi) {
    const yy = y(stopPrice);
    ctx.strokeStyle = AMBER;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, yy);
    ctx.lineTo(padL + plotW, yy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = AMBER;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText(`停損 ${fmtPrice(stopPrice)}`, padL + plotW - 3, yy - 2);
    ctx.textBaseline = "alphabetic";
  }

  // Selected bar highlight
  if (selectedIdx !== null && selectedIdx >= startIdx && selectedIdx < startIdx + visible) {
    const cx = xAt(selectedIdx);
    ctx.fillStyle = "rgba(245,181,68,0.10)";
    ctx.fillRect(cx - slot / 2, padT, slot, panesBottom - padT);
    ctx.strokeStyle = "rgba(245,181,68,0.5)";
    ctx.beginPath();
    ctx.moveTo(cx, padT);
    ctx.lineTo(cx, panesBottom);
    ctx.stroke();
    const sel = candles[selectedIdx];
    if (sel) {
      const cy = y(sel.close);
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, cy);
      ctx.lineTo(padL + plotW, cy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = AMBER;
      ctx.fillRect(padL + plotW + 2, cy - 8, padR - 4, 16);
      ctx.fillStyle = "#1a1206";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold 10px system-ui, sans-serif";
      ctx.fillText(fmtPrice(sel.close), padL + plotW + 2 + (padR - 4) / 2, cy);
      ctx.font = "10px system-ui, sans-serif";
      ctx.textBaseline = "alphabetic";
    }
  }

  // Candles + volume + burst dots
  slice.forEach((c, i) => {
    const globalIdx = startIdx + i;
    const cx = padL + (i + 0.5) * slot;
    const color = c.close >= c.open ? UP : DOWN;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, y(c.high));
    ctx.lineTo(cx, y(c.low));
    ctx.stroke();
    const top = y(Math.max(c.open, c.close));
    const bottom = y(Math.min(c.open, c.close));
    ctx.fillRect(cx - bodyW / 2, top, bodyW, Math.max(1, bottom - top));
    const vh = maxVol > 0 ? (c.volume / maxVol) * volH : 0;
    ctx.globalAlpha = burstSet.has(globalIdx) ? 1 : 0.7;
    ctx.fillRect(cx - bodyW / 2, volTop + volH - vh, bodyW, vh);
    ctx.globalAlpha = 1;
    if (burstSet.has(globalIdx)) {
      ctx.fillStyle = AMBER;
      ctx.beginPath();
      ctx.arc(cx, y(c.high) - 6, Math.max(2, Math.min(4, slot * 0.22)), 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // Indicator lines (only revealed bars; series computed from the prefix)
  const drawSeriesLine = (
    line: Series,
    color: string,
    yFn: (v: number) => number,
    width = 1.4,
    dash: number[] = [],
  ) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    let pen = false;
    slice.forEach((_, i) => {
      const globalIdx = startIdx + i;
      const v = line[globalIdx];
      if (v === null || v === undefined) {
        pen = false;
        return;
      }
      const cx = padL + (i + 0.5) * slot;
      const cy = yFn(v);
      if (!pen) {
        ctx.moveTo(cx, cy);
        pen = true;
      } else {
        ctx.lineTo(cx, cy);
      }
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  };
  const legendIdx =
    selectedIdx !== null && selectedIdx >= startIdx && selectedIdx < startIdx + slice.length
      ? selectedIdx
      : startIdx + slice.length - 1;
  if (series && indicators.volMa) {
    const yVol = (v: number) => volTop + volH - (maxVol > 0 ? (v / maxVol) * volH : 0);
    drawSeriesLine(series.volMa5, VOL_MA_COLORS.volMa5, yVol);
    drawSeriesLine(series.volMa20, VOL_MA_COLORS.volMa20, yVol);
  }
  if (series && indicators.ma) {
    drawSeriesLine(series.ma5, MA_COLORS.ma5, y);
    drawSeriesLine(series.ma20, MA_COLORS.ma20, y);
  }
  if (series && indicators.vwap) {
    drawSeriesLine(series.vwap, MA_COLORS.vwap, y, 1.8, [5, 3]);
  }
  // Overlay legend with values at the inspected / latest visible bar
  if (series && (indicators.ma || indicators.vwap)) {
    const parts: { text: string; color: string }[] = [];
    const pushPart = (label: string, line: Series, color: string) => {
      const v = line[legendIdx];
      parts.push({ text: `${label} ${v === null || v === undefined ? "—" : fmtPrice(v)}`, color });
    };
    if (indicators.ma) {
      pushPart("MA5", series.ma5, MA_COLORS.ma5);
      pushPart("MA20", series.ma20, MA_COLORS.ma20);
    }
    if (indicators.vwap) pushPart(vwapLabel(mode), series.vwap, MA_COLORS.vwap);
    ctx.font = "bold 10px system-ui, sans-serif";
    const textW = parts.reduce((sum, part) => sum + ctx.measureText(part.text).width + 8, 8);
    ctx.fillStyle = "rgba(11,14,19,0.78)";
    ctx.fillRect(padL + 2, padT + 2, Math.min(textW, plotW - 4), 16);
    let lx = padL + 6;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const part of parts) {
      ctx.fillStyle = part.color;
      ctx.fillText(part.text, lx, padT + 10);
      lx += ctx.measureText(part.text).width + 8;
    }
    ctx.font = "10px system-ui, sans-serif";
    ctx.textBaseline = "alphabetic";
  }

  // Sub-pane: RSI14 / MACD 12/26/9 / KD 9/3/3 (one at a time)
  if (hasSub && series) {
    ctx.strokeStyle = GRID;
    ctx.beginPath();
    ctx.moveTo(padL, subTop - 13.5);
    ctx.lineTo(padL + plotW, subTop - 13.5);
    ctx.stroke();
    const subLabelParts: { text: string; color: string }[] = [];
    if (indicators.sub === "rsi" || indicators.sub === "kd") {
      const ySub = (v: number) => subTop + ((100 - clamp(v, 0, 100)) / 100) * subH;
      const guides = indicators.sub === "rsi" ? [30, 70] : [20, 80];
      ctx.strokeStyle = "#2a3648";
      ctx.setLineDash([3, 4]);
      for (const g of guides) {
        ctx.beginPath();
        ctx.moveTo(padL, ySub(g));
        ctx.lineTo(padL + plotW, ySub(g));
        ctx.stroke();
        ctx.fillStyle = DIM;
        ctx.textAlign = "left";
        ctx.fillText(String(g), padL + plotW + 6, ySub(g) + 3);
      }
      ctx.setLineDash([]);
      if (indicators.sub === "rsi") {
        drawSeriesLine(series.rsi, "#c084fc", ySub, 1.6);
        const v = series.rsi[legendIdx];
        subLabelParts.push({
          text: `RSI14 ${v === null || v === undefined ? "—" : v.toFixed(1)}`,
          color: "#c084fc",
        });
      } else {
        drawSeriesLine(series.k, "#60a5fa", ySub, 1.6);
        drawSeriesLine(series.d, "#fb923c", ySub, 1.6);
        const kv = series.k[legendIdx];
        const dv = series.d[legendIdx];
        subLabelParts.push({
          text: `KD 9/3/3 K ${kv === null || kv === undefined ? "—" : kv.toFixed(1)}`,
          color: "#60a5fa",
        });
        subLabelParts.push({
          text: `D ${dv === null || dv === undefined ? "—" : dv.toFixed(1)}`,
          color: "#fb923c",
        });
      }
    } else {
      // MACD auto-scale from visible DIF/DEA/histogram
      let mLo = 0;
      let mHi = 0;
      for (const line of [series.dif, series.dea, series.hist]) {
        for (let i = startIdx; i < startIdx + slice.length; i++) {
          const v = line[i];
          if (v !== null && v !== undefined) {
            mLo = Math.min(mLo, v);
            mHi = Math.max(mHi, v);
          }
        }
      }
      const mRange = Math.max(mHi - mLo, 0.01);
      mHi += mRange * 0.1;
      mLo -= mRange * 0.1;
      const ySub = (v: number) => subTop + ((mHi - v) / (mHi - mLo)) * subH;
      ctx.strokeStyle = "#2a3648";
      ctx.beginPath();
      ctx.moveTo(padL, ySub(0));
      ctx.lineTo(padL + plotW, ySub(0));
      ctx.stroke();
      slice.forEach((_, i) => {
        const v = series.hist[startIdx + i];
        if (v === null || v === undefined) return;
        const cx = padL + (i + 0.5) * slot;
        ctx.fillStyle = v >= 0 ? UP : DOWN;
        ctx.globalAlpha = 0.75;
        const top = Math.min(ySub(0), ySub(v));
        ctx.fillRect(cx - bodyW / 2, top, bodyW, Math.max(1, Math.abs(ySub(v) - ySub(0))));
        ctx.globalAlpha = 1;
      });
      drawSeriesLine(series.dif, "#60a5fa", ySub, 1.6);
      drawSeriesLine(series.dea, "#fb923c", ySub, 1.6);
      const difV = series.dif[legendIdx];
      const deaV = series.dea[legendIdx];
      subLabelParts.push({
        text: `MACD 12/26/9 DIF ${difV === null || difV === undefined ? "—" : difV.toFixed(2)}`,
        color: "#60a5fa",
      });
      subLabelParts.push({
        text: `DEA ${deaV === null || deaV === undefined ? "—" : deaV.toFixed(2)}`,
        color: "#fb923c",
      });
    }
    ctx.font = "bold 10px system-ui, sans-serif";
    let lx = padL + 2;
    ctx.textAlign = "left";
    for (const part of subLabelParts) {
      ctx.fillStyle = part.color;
      ctx.fillText(part.text, lx, subTop - 3);
      lx += ctx.measureText(part.text).width + 8;
    }
    ctx.font = "10px system-ui, sans-serif";
  }

  // Entry / exit markers
  for (const m of markers) {
    if (m.barIndex < startIdx || m.barIndex >= startIdx + visible) continue;
    const cx = xAt(m.barIndex);
    const cy = y(clamp(m.price, lo, hi));
    const isBuy = m.side === "buy";
    ctx.fillStyle = m.kind === "stop" ? AMBER : isBuy ? UP : DOWN;
    ctx.beginPath();
    if (isBuy) {
      ctx.moveTo(cx, cy + 14);
      ctx.lineTo(cx - 6, cy + 24);
      ctx.lineTo(cx + 6, cy + 24);
    } else {
      ctx.moveTo(cx, cy - 14);
      ctx.lineTo(cx - 6, cy - 24);
      ctx.lineTo(cx + 6, cy - 24);
    }
    ctx.closePath();
    ctx.fill();
    ctx.font = "bold 10px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = isBuy ? "top" : "bottom";
    ctx.fillText(m.kind === "stop" ? "停" : isBuy ? "買" : "賣", cx, isBuy ? cy + 25 : cy - 25);
    ctx.font = "10px system-ui, sans-serif";
    ctx.textBaseline = "alphabetic";
  }

  // Volume scale label
  ctx.fillStyle = DIM;
  ctx.textAlign = "left";
  const volLabel = `量（張）最高 ${fmtInt(maxVol)}・黃點＝爆量`;
  ctx.fillText(volLabel, padL + 2, volTop - 2);
  if (series && indicators.volMa) {
    let lx = padL + 2 + ctx.measureText(volLabel).width + 6;
    const v5 = series.volMa5[legendIdx];
    const v20 = series.volMa20[legendIdx];
    ctx.font = "bold 10px system-ui, sans-serif";
    ctx.fillStyle = VOL_MA_COLORS.volMa5;
    const t5 = `量MA5 ${v5 === null || v5 === undefined ? "—" : fmtInt(v5)}`;
    ctx.fillText(t5, lx, volTop - 2);
    lx += ctx.measureText(t5).width + 6;
    ctx.fillStyle = VOL_MA_COLORS.volMa20;
    ctx.fillText(`量MA20 ${v20 === null || v20 === undefined ? "—" : fmtInt(v20)}`, lx, volTop - 2);
    ctx.font = "10px system-ui, sans-serif";
  }

  // Latest close dashed line + price chip
  const latest = candles[candles.length - 1];
  if (latest && startIdx + visible >= candles.length) {
    const yy = y(latest.close);
    const color = latest.close >= latest.open ? UP : DOWN;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.55;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, yy);
    ctx.lineTo(padL + plotW, yy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    const chipW = padR - 4;
    ctx.fillRect(padL + plotW + 2, yy - 8, chipW, 16);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(fmtPrice(latest.close), padL + plotW + 2 + chipW / 2, yy);
    ctx.textBaseline = "alphabetic";
  }

  // Time labels
  ctx.fillStyle = DIM;
  ctx.textAlign = "center";
  const step = Math.max(1, Math.ceil(visible / 5));
  slice.forEach((c, i) => {
    const globalIdx = startIdx + i;
    if (globalIdx % step !== 0 && i !== slice.length - 1) return;
    const cx = clamp(padL + (i + 0.5) * slot, 22, padL + plotW - 22);
    ctx.fillText(c.time.includes("/") ? c.time.slice(5) : c.time, cx, h - 4);
  });

  return { padL, plotW, slot };
}
