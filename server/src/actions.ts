// 裸K交易練習遊戲 — 完整版（階段 1–5）
//
// 當沖 5分K（前一天54根＋今天54根，13:25強制平倉）與波段日K
// （開局120根＋再玩60根，只做多）。完整K線只存在伺服器，action 只回傳
// 已出現的部分，未出現K線與盤型不外洩。下單以下一根開盤價加不利滑價
// 1檔成交；手續費0.1425%（折數可調、最低20元），證交稅賣出0.3%
// （當沖0.15%）；鎖漲停買不到、鎖跌停賣不掉；進場必設停損與理由。
// 支撐/壓力/爆量/高檔/長上影只依規格定義判斷；每筆檢討評分只看
// 下單當下已出現的資料，分數與賺賠分開。
// 真實歷史模式：台股48檔真實日K（2019–2026，來源見 realData.ts），
// 隨機抽一段180根（先看120根、再玩60根，只做多）；局中隱藏股票
// 名稱、代號與真實日期，結束結算才公布「某年某月的某某股票」，
// 未出現K線一樣不外洩。AI秘書（西瓜分析師）只依已出現K線與規格
// 判斷定義給建議，不洩漏未來與股票身分，不說一定漲跌。

import { defineAction, z, type ActionsModule, type Ctx } from "./sdk";
import { eq } from "drizzle-orm";
import * as schema from "./schema";
import { BENCHMARK_0050_DATA, REAL_STOCK_DATA } from "./realData";

type Mode = "intraday" | "swing" | "real";

const CAPITAL = 1_000_000;
const BARS_PER_DAY = 54; // 09:00–13:30 in 5-minute bars
const MODE_CFG: Record<Mode, { total: number; initial: number; hist: number }> = {
  intraday: { total: 108, initial: 60, hist: 54 },
  swing: { total: 180, initial: 120, hist: 120 },
  real: { total: 180, initial: 120, hist: 120 },
};

// ══════════ DATA 設定區（v1.1 第一次大更新・批次 A+B）══════════
// 所有 K錢數值集中在這裡，調整平衡只改這區，不用翻邏輯。
// K錢規章（程式必須全部遵守）：
// 1. K錢是跨局累積的獎勵貨幣，與每局 NT$100 萬模擬本金完全分離，
//    兩者不能互相兌換。
// 2. K錢只能從「紀律、學習、挑戰」取得，賺賠金額不影響 K錢數量。
//    賠錢的玩家，只要做到停損與節制，一樣拿得到。
// 3. K錢只能購買外觀與便利項目，商店只販售「不影響交易結果與
//    排行榜成績」的商品（批次 B 商店已開放，目錄見 DATA.shop）。
// 4. K錢不顯示於排行榜，也不作為任何排名依據。
// 5. 不設儲值、不接真錢、不換現金或實物、玩家之間不能轉讓。
// 6. 所有商品固定價格、固定掉落，不使用隨機抽獎。
// 7. 日常來源每日總上限 150 K錢（一次性獎勵不計入上限）。
// 8. 每筆收支都寫入流水帳（時間/來源/金額/餘額），保留最近 200 筆。
// 9. 餘額不得為負；購買前檢查餘額，不足顯示「還差 N K錢」。
// 10. 防刷：一局至少 1 筆完整交易（進場加出場）且至少走完 20 根 K
//     才發放該局獎勵；同一種子（真實歷史同一片段）重複遊玩不重複發放。
// 商店不得販售（新增商品必須遵守）：提示、額外下單次數、
// 延長局長、更好的滑價或手續費、重玩次數、任何影響每日挑戰與
// 排行榜成績的項目。神話級外觀僅限成就或 Boss 掉落，不販售。
// 練習行情包僅供練習：不計入排行榜、戰績、經驗與 K錢。
// 連勝保護券只保留連勝「顯示」，不影響成就與排行榜成績。
const DATA = {
  kmoney: {
    dailyCap: 150, // 日常來源每日總上限
    ledgerKeep: 200, // 流水帳保留筆數
    earn: {
      dailyFirstGame: 20, // 每日首局（每日 1 次，計入上限）
      dailyChallenge: 30, // 每日挑戰（批次 D，本批尚未啟用）
      disciplineStopLoss: 8, // 每筆都設合理停損（每日前 3 局）
      disciplineReason: 4, // 每筆都填進場理由（每日前 3 局）
      disciplineRestraint: 8, // 交易筆數未超過上限（每日前 3 局）
      reviewWatched: 3, // 復盤看完（每日前 3 局）
      // 檢討分加成（每日前 3 局，取最高一檔）
      scoreTiers: [
        { minScore: 85, amount: 20 },
        { minScore: 70, amount: 10 },
        { minScore: 60, amount: 5 },
      ],
      newbieGames: 10, // 新手保護：前 10 局檢討分門檻下調
      newbieScoreDiscount: 10,
      disciplineGamesPerDay: 3, // 紀律/檢討分/復盤每日有效局數
      restraintMaxTrades: { intraday: 6, swing: 5, real: 5 },
      // 停損「合理範圍」：停損距離進場價不超過此 %（防超寬停損領獎）；
      // 設定後往不利方向放寬，該筆視為未設停損。
      stopMaxDistancePct: { intraday: 3, swing: 12, real: 12 },
      antiFarmMinBars: 20, // 至少走完幾根可玩 K
      antiFarmMinTrades: 1, // 至少幾筆完整交易
      // 連續完成挑戰獎勵（批次 D 每日挑戰啟用後發放；本批只累計天數）
      streakRewards: [
        { days: 3, amount: 30 },
        { days: 7, amount: 100 },
        { days: 14, amount: 250 },
        { days: 30, amount: 600 },
      ],
      weeklyTaskAmount: 40, // 每週任務每個獎勵（不計入每日上限）
      tutorialGift: 50, // 新手教學完成禮（只領一次，不計入上限）
      earlyPlayerGift: 50, // 舊玩家一次性早期玩家禮（不計入上限）
      guidedRoundReward: 20, // 引導關每局基本獎勵（只領一次，不計入上限）
    },
  },
  // 成就首次達成獎勵（id 對應 achievementsOf；不計入每日上限）
  achievements: {
    "first-game": 10,
    "games-10": 30,
    "games-50": 100,
    "first-win": 10,
    "big-win": 50,
    "huge-win": 100,
    "streak-3": 30,
    "streak-5": 60,
    discipline: 80,
    "near-perfect": 60,
    "all-modes": 40,
    challenge: 50,
    "in-profit": 40,
    rich: 100,
  } as Record<string, number>,
  // 每週任務（週一重置，Asia/Taipei）。本批以現有模式可達成的版本
  // 上線；「本週完成 3 次每日挑戰」待批次 D 每日挑戰上線後替換第一項。
  weeklyTasks: [
    { id: "weekly-games-3", label: "本週完成 3 局（任一模式）", target: 3 },
    { id: "weekly-stop-1", label: "本週有一局全程每筆都設合理停損", target: 1 },
    { id: "weekly-score70-2", label: "本週檢討分達 70 分兩次", target: 2 },
  ],
  guided: {
    // 第 1 局固定波段行情種子（所有玩家同一段，只做多、停損預設 -8%）
    round1Seed: 20261230,
    rounds: [
      { round: 1, label: "引導第 1 局：固定波段行情", desc: "只能做多，停損預設 -8%，先熟悉買進、停損與出場。" },
      { round: 2, label: "引導第 2 局：隨機波段行情", desc: "可自訂停損；結算會特別說明你的停損位置為什麼得到這個分數。" },
      { round: 3, label: "引導第 3 局：開放放空", desc: "波段功能全開並開放放空；結算會指出你最常犯的一個錯誤。" },
    ],
  },
  // K錢商店（批次 B）：固定價格、固定掉落，不使用隨機抽獎。
  // 頭像框/稱號/翅膀/券的 id、名稱、稀有度、價格依使用者上傳的
  // 外觀素材包（kline-assets.js）items 對齊；Boss 掉落款不販售。
  // 定價：頭像框普通100/稀有300/史詩800/傳說2000（神話不販售）；
  // 稱號150/400/800；名牌特效400/900/1500；戰績圖150–400；
  // 復盤動畫風格200；補簽券80每週限2、連勝保護券120每週限1、
  // 改暱稱卡50每30天限1；練習行情包120–300（不計排行榜）。
  // 500 以上購買前二次確認（前端依 confirmAbove 判斷，伺服器驗證餘額與限購）。
  shop: {
    confirmAbove: 500,
    items: [
      {"id": "FRAME_BASIC_01", "tab": "frame", "slot": "frame", "name": "木紋框", "rarity": "common", "price": 100, "visual": "FRAME_BASIC_01", "desc": "溫潤木紋外框，低調耐看。商店專屬款，不與等級/成就款重複。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "FRAME_RARE_01", "tab": "frame", "slot": "frame", "name": "海藍框", "rarity": "rare", "price": 300, "visual": "FRAME_RARE_01", "desc": "海藍漸層外框，附旋轉掃光。商店專屬款。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "FRAME_EPIC_01", "tab": "frame", "slot": "frame", "name": "紫晶框", "rarity": "epic", "price": 800, "visual": "FRAME_EPIC_01", "desc": "紫晶外框，四顆寶石加閃爍星芒。商店專屬款。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "FRAME_LEGEND_01", "tab": "frame", "slot": "frame", "name": "金穗框", "rarity": "legendary", "price": 2000, "visual": "FRAME_LEGEND_01", "desc": "金穗葉環外框，快速掃光加星芒。商店專屬款，神話級不販售。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "TITLE_01", "tab": "title", "slot": "title", "name": "初出茅廬", "rarity": "common", "price": 150, "visual": "TITLE_01", "desc": "裝備在暱稱旁的稱號標籤。買了就是你的，不用解成就。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "TITLE_02", "tab": "title", "slot": "title", "name": "紀律新星", "rarity": "common", "price": 150, "visual": "TITLE_02", "desc": "裝備在暱稱旁的稱號標籤。紀律先行，獲利後到。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "TITLE_03", "tab": "title", "slot": "title", "name": "停損學徒", "rarity": "rare", "price": 400, "visual": "TITLE_03", "desc": "稀有稱號標籤，名牌兩邊有藍色小翅膀。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "TITLE_04", "tab": "title", "slot": "title", "name": "耐心的獵人", "rarity": "rare", "price": 400, "visual": "TITLE_04", "desc": "稀有稱號標籤，名牌兩邊有藍色小翅膀。等訊號成立再出手。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "TITLE_05", "tab": "title", "slot": "title", "name": "回撤克星", "rarity": "epic", "price": 800, "visual": "TITLE_05", "desc": "史詩稱號標籤，名牌兩邊有紫色翅膀。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "TITLE_06", "tab": "title", "slot": "title", "name": "裸K信徒", "rarity": "epic", "price": 800, "visual": "TITLE_06", "desc": "史詩稱號標籤，名牌兩邊有紫色翅膀。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "WING_RARE", "tab": "nameplate", "slot": "nameplate", "name": "藍羽翼", "rarity": "rare", "price": 400, "visual": "WING_RARE", "desc": "名牌翅膀換成藍色羽毛翼，裝備稱號時顯示。只換外觀。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "WING_EPIC", "tab": "nameplate", "slot": "nameplate", "name": "紫羽翼", "rarity": "epic", "price": 900, "visual": "WING_EPIC", "desc": "名牌翅膀換成紫色大羽翼，附光暈。只換外觀。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "WING_LEGEND", "tab": "nameplate", "slot": "nameplate", "name": "金羽翼", "rarity": "legendary", "price": 1500, "visual": "WING_LEGEND", "desc": "傳說翅膀：金色大羽翼，會輕輕扇動。只換外觀。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "CARD_CLASSIC", "tab": "card", "slot": "card", "name": "戰績圖・經典黑金", "rarity": "common", "price": 150, "visual": "card-classic", "desc": "戰績分享圖底圖與邊框：黑底金框。在個人資料下載戰績圖時套用。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "CARD_OCEAN", "tab": "card", "slot": "card", "name": "戰績圖・海洋藍", "rarity": "rare", "price": 250, "visual": "card-ocean", "desc": "戰績分享圖底圖與邊框：深海藍。在個人資料下載戰績圖時套用。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "CARD_SAKURA", "tab": "card", "slot": "card", "name": "戰績圖・櫻花粉", "rarity": "rare", "price": 300, "visual": "card-sakura", "desc": "戰績分享圖底圖與邊框：櫻花粉。在個人資料下載戰績圖時套用。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "CARD_GALAXY", "tab": "card", "slot": "card", "name": "戰績圖・星河紫", "rarity": "epic", "price": 400, "visual": "card-galaxy", "desc": "戰績分享圖底圖與邊框：星河紫。在個人資料下載戰績圖時套用。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "REPLAY_NEON", "tab": "card", "slot": "replay", "name": "復盤動畫・霓虹風", "rarity": "rare", "price": 200, "visual": "replay-neon", "desc": "買賣差價動畫換成深底霓虹線條風格。只換外觀，不影響評分。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "REPLAY_PAPER", "tab": "card", "slot": "replay", "name": "復盤動畫・手繪風", "rarity": "rare", "price": 200, "visual": "replay-paper", "desc": "買賣差價動畫換成米白手繪風格。只換外觀，不影響評分。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "TICKET_MAKEUP", "tab": "ticket", "slot": "ticket", "name": "補簽券", "rarity": "common", "price": 80, "visual": "makeup", "desc": "昨天漏掉連續天數、今天還沒完成局時，使用補上昨天。每週限購 2 張。", "weeklyLimit": 2, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "TICKET_STREAK_SAVE", "tab": "ticket", "slot": "ticket", "name": "連勝保護券", "rarity": "common", "price": 120, "visual": "streak-save", "desc": "2 連勝以上輸掉一局時自動使用，連勝顯示不斷（不影響成就與排行榜成績）。每週限購 1 張。", "weeklyLimit": 1, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "TICKET_NICKNAME", "tab": "ticket", "slot": "ticket", "name": "改暱稱卡", "rarity": "common", "price": 50, "visual": "nickname", "desc": "暱稱每 30 天可免費改 1 次；用卡可立刻再改。每 30 天限購 1 張。", "weeklyLimit": null, "limitDays": 30, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": null},
      {"id": "PACK_RANGE", "tab": "pack", "slot": "pack", "name": "盤整專題", "rarity": "rare", "price": 120, "visual": "pack-range", "desc": "練習行情包：專練盤整盤型（波段日K）。僅供練習，不計排行榜、戰績與 K錢。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": "range"},
      {"id": "PACK_FALSE_BREAKOUT", "tab": "pack", "slot": "pack", "name": "假突破專題", "rarity": "rare", "price": 180, "visual": "pack-false-breakout", "desc": "練習行情包：專練假突破盤型（波段日K）。僅供練習，不計排行榜、戰績與 K錢。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": "false_breakout"},
      {"id": "PACK_TOP_REVERSAL", "tab": "pack", "slot": "pack", "name": "高檔反轉專題", "rarity": "epic", "price": 240, "visual": "pack-top-reversal", "desc": "練習行情包：專練高檔爆量反轉盤型（波段日K）。僅供練習，不計排行榜、戰績與 K錢。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": "top_volume_reversal"},
      {"id": "PACK_BOTTOM", "tab": "pack", "slot": "pack", "name": "低檔止跌專題", "rarity": "epic", "price": 300, "visual": "pack-bottom", "desc": "練習行情包：專練低檔爆量止跌盤型（波段日K）。僅供練習，不計排行榜、戰績與 K錢。", "weeklyLimit": null, "limitDays": null, "seasonLabel": null, "seasonFrom": null, "seasonTo": null, "pattern": "bottom_volume_stop"},
    ],
  },
} as const;

// 商店商品型別與查詢（目錄在 DATA.shop，價格/限購調整只改那裡）。
type ShopItem = (typeof DATA.shop.items)[number];
type ShopSlot = ShopItem["slot"];
function shopItemById(id: string): ShopItem | null {
  return DATA.shop.items.find((i) => i.id === id) ?? null;
}
function isTicketItem(item: ShopItem): boolean {
  return item.slot === "ticket";
}
// 練習行情包的局：games.pattern 存 "practice:<商品id>:<盤型>"，
// 戰績/排行榜/K錢/成就/經驗一律不計（見 statsOfGames 與結算）。
function practicePackOf(pattern: string): ShopItem | null {
  if (!pattern.startsWith("practice:")) return null;
  const itemId = pattern.split(":")[1] ?? "";
  return shopItemById(itemId);
}
function isPracticeGame(pattern: string): boolean {
  return pattern.startsWith("practice:");
}

const PATTERNS = [
  { key: "bull", label: "多頭" },
  { key: "bear", label: "空頭" },
  { key: "range", label: "盤整" },
  { key: "false_breakout", label: "假突破" },
  { key: "false_breakdown", label: "假跌破" },
  { key: "top_volume_reversal", label: "高檔爆量反轉" },
  { key: "bottom_volume_stop", label: "低檔爆量止跌" },
] as const;
type PatternKey = (typeof PATTERNS)[number]["key"];

const REASONS = ["支撐反彈", "突破壓力", "回測不破", "跌破支撐", "高檔反轉", "其他"] as const;
type Reason = (typeof REASONS)[number];

const EMOTIONS = ["冷靜有計畫", "興奮", "害怕錯過", "報復性交易", "無聊手癢", "緊張害怕"] as const;
type Emotion = (typeof EMOTIONS)[number];

// ---------- 交易成本與風控設定（階段1＋階段3） ----------
// 百分比欄位以「%」為單位（0.1425 表示 0.1425%），所有模擬與回測自動套用。
interface CostSettings {
  feeRatePct: number; // 手續費率，預設 0.1425%
  feeDiscount: number; // 折數，0.6 = 6折
  taxPct: number; // 證交稅，預設 0.3%
  dayTradeTaxPct: number; // 現股當沖證交稅，預設 0.15%
  slippagePct: number; // 滑價，預設 0.1%
}
type StopMode = "manual" | "fixedPct" | "atr" | "trailing";
interface RiskSettings {
  stopMode: StopMode; // 手動價 / 固定百分比 / ATR / 移動停利
  fixedStopPct: number;
  atrMult: number;
  trailingPct: number;
  takeProfitPct: number; // 0 = 不設停利
  maxRiskPct: number; // 單筆最大虧損 % 資金，0 = 不限
  dailyLossLimitPct: number; // 當日最大虧損熔斷 %，0 = 不限
  maxPositionPct: number; // 單一標的資金比例上限 %
}
interface GameSettings {
  cost: CostSettings;
  risk: RiskSettings;
}
const DEFAULT_SETTINGS: GameSettings = {
  cost: { feeRatePct: 0.1425, feeDiscount: 0.6, taxPct: 0.3, dayTradeTaxPct: 0.15, slippagePct: 0.1 },
  risk: {
    stopMode: "manual",
    fixedStopPct: 3,
    atrMult: 2,
    trailingPct: 5,
    takeProfitPct: 0,
    maxRiskPct: 1,
    dailyLossLimitPct: 3,
    maxPositionPct: 100,
  },
};
function mergeSettings(partial: Partial<GameSettings> | undefined | null, base: GameSettings = DEFAULT_SETTINGS): GameSettings {
  return {
    cost: { ...base.cost, ...(partial?.cost ?? {}) },
    risk: { ...base.risk, ...(partial?.risk ?? {}) },
  };
}
// 成交量參與上限：單根最多成交該根成交量的 10%，量不足就部分成交。
const VOLUME_PARTICIPATION = 0.1;
function volumeCapLots(bar: Candle): number {
  return Math.max(0, Math.floor(bar.volume * VOLUME_PARTICIPATION));
}

interface Candle {
  day: number; // intraday: 0=前一天 1=今天；swing: 第幾天
  indexInDay: number;
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // 張
}

// ---------- Taiwan tick size （升降單位） ----------
export function tickSize(price: number): number {
  if (price < 10) return 0.01;
  if (price < 50) return 0.05;
  if (price < 100) return 0.1;
  if (price < 500) return 0.5;
  if (price < 1000) return 1;
  return 5;
}
function roundTick(price: number): number {
  const t = tickSize(price);
  return Math.round(price / t) * t;
}
function floorTick(price: number): number {
  const t = tickSize(price);
  return Math.floor(price / t) * t;
}
function ceilTick(price: number): number {
  const t = tickSize(price);
  return Math.ceil(price / t) * t;
}
const EPS = 1e-9;

// ---------- seeded RNG ----------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- market generation ----------
interface Plan {
  drift: number[];
  anchor: (number | null)[];
  anchorK: number[];
  volMult: number[];
  wickUp: number[];
  wickDown: number[];
  gapAtHistEnd: number;
}

function buildPlan(
  mode: Mode,
  pattern: PatternKey,
  startPrice: number,
  followsScript: boolean,
  eventIdx: number,
  rand: () => number,
): Plan {
  const { total, hist } = MODE_CFG[mode];
  const swing = mode === "swing";
  const drift = new Array<number>(total).fill(0);
  const anchor = new Array<number | null>(total).fill(null);
  const anchorK = new Array<number>(total).fill(0);
  const volMult = new Array<number>(total).fill(1);
  const wickUp = new Array<number>(total).fill(0);
  const wickDown = new Array<number>(total).fill(0);
  const ev = eventIdx;
  const center = startPrice;
  const band = swing ? 0.032 : 0.013;
  const resistance = center * (1 + band);
  const support = center * (1 - band);
  const rangeK = swing ? 0.055 : 0.16;
  const histDrift = swing ? 0.0016 : 0.00045;
  const playDrift = swing ? 0.0026 : 0.0007;
  const failDrift = swing ? 0.0024 : 0.00065;
  const climbDrift = swing ? 0.0011 : 0.0003;
  const eventDrift = swing ? 0.005 : 0.0016;
  const wick = swing ? 0.016 : 0.0042;
  let gapAtHistEnd = (rand() - 0.5) * 0.006;

  const setRange = (from: number, to: number, d: number, a: number | null = null, k = 0, vm = 1) => {
    for (let i = Math.max(0, from); i < to && i < total; i++) {
      drift[i] = d;
      anchor[i] = a;
      anchorK[i] = k;
      volMult[i] = vm;
    }
  };

  switch (pattern) {
    case "bull": {
      gapAtHistEnd = 0.004 + (rand() - 0.5) * 0.006;
      setRange(0, hist, histDrift, null, 0, 1.05);
      if (followsScript) {
        setRange(hist, total, playDrift, null, 0, 1.25);
      } else {
        setRange(hist, ev, playDrift * 1.15, null, 0, 1.3);
        setRange(ev, total, -failDrift, null, 0, 1.15);
      }
      break;
    }
    case "bear": {
      gapAtHistEnd = -0.004 + (rand() - 0.5) * 0.006;
      setRange(0, hist, -histDrift, null, 0, 1.05);
      if (followsScript) {
        setRange(hist, total, -playDrift, null, 0, 1.25);
      } else {
        setRange(hist, ev, -playDrift * 1.15, null, 0, 1.3);
        setRange(ev, total, failDrift, null, 0, 1.15);
      }
      break;
    }
    case "range": {
      setRange(0, total, 0, center, rangeK, 0.9);
      if (!followsScript) {
        const dir = rand() < 0.5 ? 1 : -1;
        setRange(ev + 8, total, dir * playDrift * 1.4, null, 0, 1.6);
        volMult[Math.min(ev + 8, total - 1)] = 2.6;
      }
      break;
    }
    case "false_breakout": {
      setRange(0, hist, 0, center, rangeK, 0.95);
      setRange(hist, ev, climbDrift, resistance * 1.004, swing ? 0.08 : 0.1, 1.2);
      drift[ev] = eventDrift;
      anchor[ev] = resistance * 1.007;
      anchorK[ev] = swing ? 0.3 : 0.35;
      volMult[ev] = 3.1;
      if (followsScript) {
        setRange(ev + 1, total, -climbDrift * 1.3, center * 0.996, rangeK * 0.75, 1.2);
      } else {
        setRange(ev + 1, total, playDrift * 0.85, null, 0, 1.3);
      }
      break;
    }
    case "false_breakdown": {
      setRange(0, hist, 0, center, rangeK, 0.95);
      setRange(hist, ev, -climbDrift, support * 0.996, swing ? 0.08 : 0.1, 1.2);
      drift[ev] = -eventDrift;
      anchor[ev] = support * 0.993;
      anchorK[ev] = swing ? 0.3 : 0.35;
      volMult[ev] = 3.1;
      if (followsScript) {
        setRange(ev + 1, total, climbDrift * 1.3, center * 1.004, rangeK * 0.75, 1.2);
      } else {
        setRange(ev + 1, total, -playDrift * 0.85, null, 0, 1.3);
      }
      break;
    }
    case "top_volume_reversal": {
      gapAtHistEnd = 0.003 + (rand() - 0.5) * 0.005;
      setRange(0, hist, histDrift * 1.1, null, 0, 1.1);
      setRange(hist, ev, playDrift * 1.15, null, 0, 1.3);
      drift[ev] = -eventDrift * 0.55;
      wickUp[ev] = wick;
      volMult[ev] = 3.4;
      if (followsScript) {
        setRange(ev + 1, total, -playDrift * 1.2, null, 0, 1.35);
      } else {
        setRange(ev + 1, ev + 6, -failDrift * 0.75, null, 0, 1.1);
        setRange(ev + 6, total, playDrift, null, 0, 1.25);
      }
      break;
    }
    case "bottom_volume_stop": {
      gapAtHistEnd = -0.003 + (rand() - 0.5) * 0.005;
      setRange(0, hist, -histDrift * 1.1, null, 0, 1.1);
      setRange(hist, ev, -playDrift * 1.15, null, 0, 1.3);
      drift[ev] = eventDrift * 0.55;
      wickDown[ev] = wick;
      volMult[ev] = 3.4;
      if (followsScript) {
        setRange(ev + 1, total, playDrift * 1.2, null, 0, 1.35);
      } else {
        setRange(ev + 1, ev + 6, failDrift * 0.75, null, 0, 1.1);
        setRange(ev + 6, total, -playDrift, null, 0, 1.25);
      }
      break;
    }
  }
  return { drift, anchor, anchorK, volMult, wickUp, wickDown, gapAtHistEnd };
}

function generateGame(
  mode: Mode,
  seed: number,
  forcedPattern?: PatternKey,
): { pattern: PatternKey; candles: Candle[] } {
  const { total, hist } = MODE_CFG[mode];
  const swing = mode === "swing";
  const rand = mulberry32(seed);
  const gauss = () => {
    const u = Math.max(rand(), 1e-9);
    const v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  const pattern =
    forcedPattern ?? PATTERNS[Math.floor(rand() * PATTERNS.length)]?.key ?? "range";
  // ~32% of games the pattern does not follow the script （失敗案例）.
  const followsScript = rand() < 0.68;
  const eventIdx = swing ? hist + 14 + Math.floor(rand() * 23) : hist + 14 + Math.floor(rand() * 17);
  const startPrice = roundTick(Math.exp(Math.log(18) + rand() * (Math.log(950) - Math.log(18))));
  const plan = buildPlan(mode, pattern, startPrice, followsScript, eventIdx, rand);

  const sigma = swing ? 0.013 * (0.7 + rand() * 0.9) : 0.0018 * (0.7 + rand() * 1.1);
  const waveAmp = swing ? 0.0016 + rand() * 0.0012 : 0.00045 + rand() * 0.0003;
  const wavePeriod = 11 + rand() * 8;
  const wavePhase = rand() * Math.PI * 2;
  const dailyLots = swing ? 4000 + rand() * 36000 : 1500 + rand() * 9000;

  const candles: Candle[] = [];
  let prevClose = startPrice;
  let limitUp = floorTick(startPrice * 1.1);
  let limitDown = ceilTick(startPrice * 0.9);

  for (let i = 0; i < total; i++) {
    if (swing) {
      // Daily ±10% limits are based on the previous close.
      limitUp = floorTick(prevClose * 1.1);
      limitDown = ceilTick(prevClose * 0.9);
    } else if (i === hist) {
      limitUp = floorTick(prevClose * 1.1);
      limitDown = ceilTick(prevClose * 0.9);
    }
    const gap =
      i === 0
        ? (rand() - 0.5) * 0.004
        : i === hist && !swing
          ? plan.gapAtHistEnd
          : gauss() * (swing ? 0.0035 : 0.0003);
    let open = prevClose * Math.exp(gap);

    const anchorPrice = plan.anchor[i] ?? null;
    const pull = anchorPrice !== null ? (plan.anchorK[i] ?? 0) * Math.log(anchorPrice / prevClose) : 0;
    const wave = waveAmp * Math.sin((2 * Math.PI * i) / wavePeriod + wavePhase);
    const ret = (plan.drift[i] ?? 0) + pull + wave + gauss() * sigma;
    let close = open * Math.exp(ret);

    const upWick = Math.abs(gauss()) * sigma * 0.55 + (plan.wickUp[i] ?? 0);
    const downWick = Math.abs(gauss()) * sigma * 0.55 + (plan.wickDown[i] ?? 0);
    let high = Math.max(open, close) * Math.exp(upWick);
    let low = Math.min(open, close) * Math.exp(-downWick);

    const clampP = (p: number) => Math.min(limitUp, Math.max(limitDown, p));
    open = roundTick(clampP(open));
    close = roundTick(clampP(close));
    high = roundTick(clampP(high));
    low = roundTick(clampP(low));
    high = Math.max(high, open, close);
    low = Math.min(low, open, close);

    const indexInDay = swing ? 0 : i % BARS_PER_DAY;
    const uShape = swing
      ? 1
      : 1 + 0.9 * Math.exp(-indexInDay / 6) + 0.7 * Math.exp(-(BARS_PER_DAY - 1 - indexInDay) / 5);
    const moveBoost = 1 + Math.min(1.2, Math.abs(ret) / (sigma * 1.8));
    let vol =
      (dailyLots / (swing ? 1 : BARS_PER_DAY)) *
      uShape *
      moveBoost *
      (plan.volMult[i] ?? 1) *
      Math.exp(gauss() * 0.34 - 0.06);
    if (rand() < 0.015) vol *= 2 + rand();
    const volume = Math.max(1, Math.round(vol));

    let time: string;
    if (swing) {
      time = `D${i + 1}`;
    } else {
      const minutes = 9 * 60 + indexInDay * 5;
      time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    }
    candles.push({
      day: swing ? i : i < hist ? 0 : 1,
      indexInDay,
      time,
      open,
      high,
      low,
      close,
      volume,
    });
    prevClose = close;
  }
  return { pattern, candles };
}

// ---------- 真實歷史模式 ----------
interface RealBar {
  date: number; // YYYYMMDD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // 張
}
interface RealStock {
  code: string;
  name: string;
  bars: RealBar[];
}

let realCache: RealStock[] | null = null;
function realStocks(): RealStock[] {
  if (realCache) return realCache;
  realCache = REAL_STOCK_DATA.map((line) => {
    const [code = "", name = "", rest = ""] = line.split("|");
    const bars = rest.split(";").map((part) => {
      const [date = "0", open = "0", high = "0", low = "0", close = "0", volume = "0"] =
        part.split(",");
      return {
        date: Number(date),
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
        volume: Number(volume),
      };
    });
    return { code, name, bars };
  });
  return realCache;
}

function fmtDate(d: number): string {
  const y = Math.floor(d / 10000);
  const m = Math.floor((d % 10000) / 100);
  const dd = d % 100;
  return `${y}/${String(m).padStart(2, "0")}/${String(dd).padStart(2, "0")}`;
}

interface RealMeta {
  code: string;
  name: string;
  startDate: number;
  endDate: number;
  label: string; // 例如「2024年8月的台積電」
  challengeTitle: string | null;
}

function parseRealPattern(pattern: string): RealMeta | null {
  const parts = pattern.split("|");
  if (parts[0] !== "real" || parts.length < 6) return null;
  return {
    code: parts[1] ?? "",
    name: parts[2] ?? "",
    startDate: Number(parts[3] ?? 0),
    endDate: Number(parts[4] ?? 0),
    label: parts[5] ?? "",
    challengeTitle: parts[6] ?? null,
  };
}

// 隨機抽一檔股票的一段180根真實日K。公布標示以「開始玩那根」的年月為準，
// 但局中不外洩，結束結算才公布（見 toState 的遮蔽）。
// 歷史最後一根收盤須在15–950元，100萬本金才買得起至少1張。
function pickRealGame(): { pattern: string; candles: Candle[] } {
  const stocks = realStocks();
  const { total, initial } = MODE_CFG.real;
  for (let attempt = 0; attempt < 300; attempt++) {
    const stock = stocks[Math.floor(Math.random() * stocks.length)];
    if (!stock || stock.bars.length < total) continue;
    const start = Math.floor(Math.random() * (stock.bars.length - total + 1));
    const window = stock.bars.slice(start, start + total);
    const refClose = window[initial - 1]?.close ?? 0;
    if (refClose < 15 || refClose > 950) continue;
    const candles: Candle[] = window.map((b, i) => {
      // 調整後價格可能不在升降單位上，取整到合法檔位並維持高低包住開收。
      const open = roundTick(b.open);
      const close = roundTick(b.close);
      const high = Math.max(roundTick(b.high), open, close);
      const low = Math.min(roundTick(b.low), open, close);
      return {
        day: i,
        indexInDay: 0,
        time: fmtDate(b.date),
        open,
        high,
        low,
        close,
        volume: Math.max(1, b.volume),
      };
    });
    const playStart = window[initial]?.date ?? window[0]?.date ?? 0;
    const label = `${Math.floor(playStart / 10000)}年${Math.floor((playStart % 10000) / 100)}月的${stock.name}`;
    const pattern = `real|${stock.code}|${stock.name}|${window[0]?.date ?? 0}|${window[total - 1]?.date ?? 0}|${label}`;
    return { pattern, candles };
  }
  throw new Error("真實歷史資料載入失敗，請再試一次");
}

// 0050 還原權息收盤（買進持有對照用），date -> close
let benchCache: Map<number, number> | null = null;
function benchmark0050(): Map<number, number> {
  if (benchCache) return benchCache;
  const [, , rest = ""] = BENCHMARK_0050_DATA.split("|");
  benchCache = new Map(
    rest.split(";").map((part) => {
      const f = part.split(",");
      return [Number(f[0] ?? 0), Number(f[4] ?? 0)] as [number, number];
    }),
  );
  return benchCache;
}

// Price limits for a bar: ±10% of the reference close (intraday: previous
// day close for today's bars; swing: previous bar close).
function limitsFor(mode: Mode, candles: Candle[], barIdx: number): { up: number; down: number } {
  const { hist } = MODE_CFG[mode];
  let ref: number;
  if (mode !== "intraday") {
    ref = barIdx > 0 ? (candles[barIdx - 1]?.close ?? candles[0]?.open ?? 0) : (candles[0]?.open ?? 0);
  } else if (barIdx >= hist) {
    ref = candles[hist - 1]?.close ?? 0;
  } else {
    ref = candles[0]?.open ?? 0;
  }
  return { up: floorTick(ref * 1.1), down: ceilTick(ref * 0.9) };
}

// ---------- 判斷規則（只依規格定義） ----------
interface Level {
  price: number;
  touches: number;
}

function swingPoints(candles: Candle[], kind: "low" | "high"): number[] {
  const out: number[] = [];
  for (let i = 3; i + 3 < candles.length; i++) {
    const c = candles[i];
    if (!c) continue;
    const v = kind === "low" ? c.low : c.high;
    let ok = true;
    for (let j = i - 3; j <= i + 3; j++) {
      if (j === i) continue;
      const o = candles[j];
      if (!o) continue;
      const ov = kind === "low" ? o.low : o.high;
      if (kind === "low" ? ov <= v : ov >= v) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(v);
  }
  return out;
}

// 支撐：2個以上波段低點、價差1%以內；壓力同理用高點。
function clusterLevels(prices: number[]): Level[] {
  const sorted = [...prices].sort((a, b) => a - b);
  const levels: Level[] = [];
  let cluster: number[] = [];
  const flush = () => {
    if (cluster.length >= 2) {
      levels.push({
        price: cluster.reduce((s, p) => s + p, 0) / cluster.length,
        touches: cluster.length,
      });
    }
    cluster = [];
  };
  for (const p of sorted) {
    const first = cluster[0];
    if (first === undefined || p <= first * 1.01) {
      cluster.push(p);
    } else {
      flush();
      cluster = [p];
    }
  }
  flush();
  return levels;
}

function volumeRatioAt(candles: Candle[], idx: number): number | null {
  if (idx < 20) return null;
  let sum = 0;
  for (let i = idx - 20; i < idx; i++) sum += candles[i]?.volume ?? 0;
  const avg = sum / 20;
  const vol = candles[idx]?.volume ?? 0;
  return avg > 0 ? vol / avg : null;
}

function burstIndices(candles: Candle[]): number[] {
  const out: number[] = [];
  for (let i = 20; i < candles.length; i++) {
    const r = volumeRatioAt(candles, i);
    if (r !== null && r >= 2) out.push(i);
  }
  return out;
}

interface SignalInfo {
  close: number;
  support: Level | null; // nearest below close
  resistance: Level | null; // nearest above close
  supports: Level[];
  resistances: Level[];
  volumeRatio: number | null; // latest bar vs previous 20-bar average
  isBurst: boolean;
  rangePos: number; // 0..1 position of close in last-60 high/low range
  longUpper: boolean;
  longLower: boolean;
  alerts: string[]; // 警訊 / 突破 / 轉弱 labels per spec definitions
}

function signalInfo(candles: Candle[]): SignalInfo {
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const close = last?.close ?? 0;
  const supportsAll = clusterLevels(swingPoints(candles, "low"));
  const resistancesAll = clusterLevels(swingPoints(candles, "high"));
  const supports = supportsAll.filter((l) => l.price < close).sort((a, b) => b.price - a.price);
  const resistances = resistancesAll.filter((l) => l.price > close).sort((a, b) => a.price - b.price);

  const ratio = volumeRatioAt(candles, candles.length - 1);
  const isBurst = ratio !== null && ratio >= 2;

  const window = candles.slice(-60);
  let hi = -Infinity;
  let lo = Infinity;
  for (const c of window) {
    hi = Math.max(hi, c.high);
    lo = Math.min(lo, c.low);
  }
  const rangePos = hi > lo ? (close - lo) / (hi - lo) : 0.5;

  const body = last ? Math.abs(last.close - last.open) : 0;
  const upper = last ? last.high - Math.max(last.open, last.close) : 0;
  const lower = last ? Math.min(last.open, last.close) - last.low : 0;
  const longUpper = upper > 0 && upper >= 2 * body;
  const longLower = lower > 0 && lower >= 2 * body;

  const alerts: string[] = [];
  if (rangePos >= 0.8 && isBurst && longUpper) alerts.push("高檔爆量長上影警訊");
  if (prev) {
    const brokenRes = resistancesAll
      .filter((l) => prev.close <= l.price && close > l.price)
      .sort((a, b) => b.price - a.price)[0];
    if (brokenRes) alerts.push(isBurst ? "帶量收盤站上壓力（突破）" : "收盤站上壓力（未爆量）");
    const brokenSup = supportsAll
      .filter((l) => prev.close >= l.price && close < l.price)
      .sort((a, b) => a.price - b.price)[0];
    if (brokenSup) alerts.push(isBurst ? "爆量收盤跌破支撐（轉弱）" : "收盤跌破支撐（轉弱）");
  }

  return {
    close,
    support: supports[0] ?? null,
    resistance: resistances[0] ?? null,
    supports: supports.slice(0, 3),
    resistances: resistances.slice(0, 3),
    volumeRatio: ratio,
    isBurst,
    rangePos,
    longUpper,
    longLower,
    alerts,
  };
}

// ---------- trading state ----------
type OrderKind = "buy" | "short" | "add" | "reduce" | "closeAll";
type FillKind = OrderKind | "stop" | "takeProfit" | "forced" | "settle";

interface Fill {
  barIndex: number;
  time: string;
  side: "buy" | "sell";
  lots: number;
  price: number;
  fee: number;
  tax: number;
  kind: FillKind;
}

interface Snapshot {
  barIndex: number;
  close: number;
  support: number | null;
  resistance: number | null;
  volumeRatio: number | null;
  isBurst: boolean;
  rangePos: number;
  longUpper: boolean;
  alerts: string[];
}

interface Review {
  scoreEntry: number;
  scoreStop: number;
  scoreRR: number;
  scoreExit: number;
  scoreTotal: number;
  grade: string;
  result: string;
  reasonText: string;
  didRight: string[];
  didWrong: string[];
  nextTime: string[];
  mistakes: string[];
  errorTags: string[]; // 追高 / 沒停損 / 凹單 / 過度交易
}

interface Episode {
  id: number;
  direction: 1 | -1;
  reason: Reason;
  emotion: Emotion | "未記錄";
  stopPrice: number | null; // null = 波段不設停損
  initialStopPrice?: number | null; // 進場當下停損（K錢合理範圍判定用）
  decisionClose: number;
  snapshot: Snapshot;
  entries: Fill[];
  exits: Fill[];
  lotsOpen: number;
  lotsTotal: number;
  cashflow: number;
  fees: number;
  tax: number;
  firstFillBar: number;
  closedBar: number | null;
  exitKind: FillKind | null;
  addedToLoser: boolean;
  plannedRisk: number; // 進場時預估最大虧損（停損距離×張數）
  maxAdversePct: number; // 持有期間最大浮虧 %
  stopWidened: boolean; // 加碼時把停損放寬
  review: Review | null;
}

interface Pending {
  kind: OrderKind;
  lots: number;
  stopPrice: number | null;
  reason: Reason | null;
  emotion: Emotion | null;
  decisionBar: number;
  decisionClose: number;
  snapshot: Snapshot | null;
}

interface GameEvent {
  seq: number;
  barIndex: number;
  type: string;
  text: string;
  tone: "good" | "bad" | "info";
}

// 本局 K錢結算明細（結算時由伺服器算好存進 state，結算頁照著顯示）。
interface KmoneyLine {
  key: string;
  label: string;
  amount: number; // 實際入帳（達每日上限時可能小於 fullAmount）
  fullAmount: number;
  countsToCap: boolean;
  note: string | null;
}
interface KmoneyDetail {
  lines: KmoneyLine[];
  missed: { key: string; label: string; reason: string }[];
  total: number; // 本局合計（不含之後才領的復盤 +3）
  balanceAfter: number;
  todayEarned: number; // 今日已獲得（計入上限的部分，含本局）
  dailyCap: number;
  capped: boolean; // 今日已達上限
  reviewClaimable: boolean; // 復盤看完 +3 是否可領
  reviewClaimed: boolean;
  reviewAmount: number;
  antiFarmPassed: boolean;
  settledDate: string; // Asia/Taipei 日期 YYYY-MM-DD
  streakSaveUsed: boolean; // 本局是否自動用了連勝保護券（批次 B）
}

interface TradeState {
  cash: number;
  guidedRound: number | null; // 引導關 1–3，null = 一般局
  allowShort: boolean; // 引導第 3 局波段開放放空
  kmoneyDetail: KmoneyDetail | null;
  positionLots: number; // signed
  avgPrice: number;
  stopPrice: number | null;
  takeProfitPrice: number | null;
  feeDiscount: number;
  settings: GameSettings;
  pending: Pending | null;
  episodes: Episode[];
  events: GameEvent[];
  equityCurve: number[];
  totalFees: number;
  totalTax: number;
  realizedPnl: number;
  eventSeq: number;
  episodeSeq: number;
  dayKey: number; // 目前交易日標記（熔斷用）
  dayStartEquity: number;
  circuitBroken: boolean;
}

function freshState(settings: GameSettings): TradeState {
  return {
    cash: CAPITAL,
    guidedRound: null,
    allowShort: false,
    kmoneyDetail: null,
    positionLots: 0,
    avgPrice: 0,
    stopPrice: null,
    takeProfitPrice: null,
    feeDiscount: settings.cost.feeDiscount,
    settings,
    pending: null,
    episodes: [],
    events: [],
    equityCurve: [CAPITAL],
    totalFees: 0,
    totalTax: 0,
    realizedPnl: 0,
    eventSeq: 0,
    episodeSeq: 0,
    dayKey: -1,
    dayStartEquity: CAPITAL,
    circuitBroken: false,
  };
}

function parseState(json: string): TradeState {
  try {
    const raw = JSON.parse(json) as Partial<TradeState>;
    if (typeof raw.cash !== "number") return freshState(DEFAULT_SETTINGS);
    const settings = mergeSettings(raw.settings, {
      ...DEFAULT_SETTINGS,
      cost: { ...DEFAULT_SETTINGS.cost, feeDiscount: raw.feeDiscount ?? DEFAULT_SETTINGS.cost.feeDiscount },
    });
    const state = { ...freshState(settings), ...raw, settings } as TradeState;
    state.feeDiscount = settings.cost.feeDiscount;
    state.guidedRound ??= null;
    state.allowShort ??= false;
    state.kmoneyDetail ??= null;
    if (state.kmoneyDetail) state.kmoneyDetail.streakSaveUsed ??= false;
    for (const ep of state.episodes) {
      ep.emotion ??= "未記錄";
      ep.initialStopPrice ??= ep.stopPrice;
      ep.plannedRisk ??= 0;
      ep.maxAdversePct ??= 0;
      ep.stopWidened ??= false;
      if (ep.review) ep.review.errorTags ??= [];
    }
    if (state.pending) state.pending.emotion ??= null;
    return state;
  } catch {
    return freshState(DEFAULT_SETTINGS);
  }
}

function equityAt(state: TradeState, mark: number): number {
  return state.cash + state.positionLots * mark * 1000;
}

function feeOf(notional: number, cost: CostSettings): number {
  return Math.max(20, Math.round(notional * (cost.feeRatePct / 100) * cost.feeDiscount));
}
function taxOf(mode: Mode, notional: number, cost: CostSettings): number {
  return Math.round(notional * ((mode === "intraday" ? cost.dayTradeTaxPct : cost.taxPct) / 100));
}
// 不利滑價：買進往上、賣出往下，取整到升降單位並夾在漲跌停內。
function slippagePrice(side: "buy" | "sell", base: number, cost: CostSettings, up: number, down: number): number {
  const slipped = side === "buy" ? base * (1 + cost.slippagePct / 100) : base * (1 - cost.slippagePct / 100);
  const ticked = side === "buy" ? ceilTick(slipped) : floorTick(slipped);
  return Math.min(up, Math.max(down, ticked));
}
// ATR14（只用已出現K線）
function atr14(candles: Candle[]): number | null {
  if (candles.length < 15) return null;
  let sum = 0;
  for (let i = candles.length - 14; i < candles.length; i++) {
    const bar = candles[i];
    const prev = candles[i - 1];
    if (!bar || !prev) continue;
    sum += Math.max(bar.high - bar.low, Math.abs(bar.high - prev.close), Math.abs(bar.low - prev.close));
  }
  return sum / 14;
}
// 防偷看未來檢查：訊號只能用決策根（含）以前的資料，成交必須在決策根之後。
function assertNoLookahead(decisionBar: number, snapshotBar: number, fillBar: number) {
  if (snapshotBar > decisionBar) throw new Error("防偷看檢查失敗：訊號用到了未出現的K線");
  if (fillBar <= decisionBar) throw new Error("防偷看檢查失敗：成交根必須在訊號根之後");
}

function pushEvent(state: TradeState, barIndex: number, type: string, text: string, tone: GameEvent["tone"]) {
  state.eventSeq += 1;
  state.events.push({ seq: state.eventSeq, barIndex, type, text, tone });
  if (state.events.length > 200) state.events = state.events.slice(-200);
}

function openEpisode(state: TradeState): Episode | null {
  const ep = state.episodes[state.episodes.length - 1];
  return ep && ep.lotsOpen > 0 ? ep : null;
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString("zh-TW");
}
function fmtP(p: number): string {
  if (p >= 1000) return p.toFixed(0);
  if (p >= 100) return p.toFixed(1);
  return p.toFixed(2);
}

// Apply a fill. Entry meta is required when opening/adding.
function applyFill(
  state: TradeState,
  mode: Mode,
  bar: Candle,
  barIndex: number,
  side: "buy" | "sell",
  lots: number,
  price: number,
  kind: FillKind,
  entryMeta: {
    reason: Reason;
    emotion: Emotion;
    stopPrice: number | null;
    decisionClose: number;
    snapshot: Snapshot;
  } | null,
): Fill {
  const notional = price * lots * 1000;
  const fee = feeOf(notional, state.settings.cost);
  const tax = side === "sell" ? taxOf(mode, notional, state.settings.cost) : 0;
  const fill: Fill = { barIndex, time: bar.time, side, lots, price, fee, tax, kind };

  const posBefore = state.positionLots;
  const signed = side === "buy" ? lots : -lots;
  const isEntry =
    posBefore === 0 || Math.sign(posBefore) === Math.sign(signed);

  state.cash += side === "buy" ? -notional - fee : notional - fee - tax;
  state.totalFees += fee;
  state.totalTax += tax;

  if (isEntry) {
    let ep = openEpisode(state);
    if (!ep) {
      if (!entryMeta) throw new Error("進場資料缺失");
      state.episodeSeq += 1;
      ep = {
        id: state.episodeSeq,
        direction: side === "buy" ? 1 : -1,
        reason: entryMeta.reason,
        emotion: entryMeta.emotion,
        stopPrice: entryMeta.stopPrice,
        initialStopPrice: entryMeta.stopPrice,
        decisionClose: entryMeta.decisionClose,
        snapshot: entryMeta.snapshot,
        entries: [],
        exits: [],
        lotsOpen: 0,
        lotsTotal: 0,
        cashflow: 0,
        fees: 0,
        tax: 0,
        firstFillBar: barIndex,
        closedBar: null,
        exitKind: null,
        addedToLoser: false,
        plannedRisk: entryMeta.stopPrice === null ? 0 : Math.abs(entryMeta.decisionClose - entryMeta.stopPrice) * lots * 1000,
        maxAdversePct: 0,
        stopWidened: false,
        review: null,
      };
      state.episodes.push(ep);
    } else {
      // 加碼：更新停損；虧損中加碼、放寬停損都記一筆
      if (entryMeta) {
        const widened =
          entryMeta.stopPrice === null
            ? ep.stopPrice !== null
            : ep.stopPrice !== null &&
              (ep.direction === 1 ? entryMeta.stopPrice < ep.stopPrice - EPS : entryMeta.stopPrice > ep.stopPrice + EPS);
        if (widened) ep.stopWidened = true;
        ep.stopPrice = entryMeta.stopPrice;
        ep.plannedRisk +=
          entryMeta.stopPrice === null ? 0 : Math.abs(entryMeta.decisionClose - entryMeta.stopPrice) * lots * 1000;
      }
      const avg = state.avgPrice;
      if ((ep.direction === 1 && price < avg * 0.998) || (ep.direction === -1 && price > avg * 1.002)) {
        ep.addedToLoser = true;
      }
    }
    const totalLots = Math.abs(posBefore) + lots;
    state.avgPrice =
      totalLots > 0 ? (state.avgPrice * Math.abs(posBefore) + price * lots) / totalLots : price;
    ep.entries.push(fill);
    ep.lotsOpen += lots;
    ep.lotsTotal += lots;
    ep.cashflow += side === "buy" ? -notional - fee : notional - fee - tax;
    ep.fees += fee;
    ep.tax += tax;
    state.positionLots = posBefore + signed;
    state.stopPrice = ep.stopPrice;
    const tpPct = state.settings.risk.takeProfitPct;
    state.takeProfitPrice =
      tpPct > 0 ? roundTick(state.avgPrice * (1 + (ep.direction * tpPct) / 100)) : null;
  } else {
    const ep = openEpisode(state);
    state.positionLots = posBefore + signed;
    if (ep) {
      ep.exits.push(fill);
      ep.lotsOpen -= lots;
      ep.cashflow += side === "buy" ? -notional - fee : notional - fee - tax;
      ep.fees += fee;
      ep.tax += tax;
      if (ep.lotsOpen <= 0) {
        ep.lotsOpen = 0;
        ep.closedBar = barIndex;
        ep.exitKind = kind;
        state.realizedPnl += ep.cashflow;
        ep.review = buildReview(mode, ep);
        // 過度交易：本局完成筆數超過門檻後，每筆都標記
        const closedCount = state.episodes.filter((e) => e.review !== null).length;
        const threshold = mode === "intraday" ? 6 : 8;
        if (closedCount > threshold && !ep.review.errorTags.includes("過度交易")) {
          ep.review.errorTags.push("過度交易");
        }
      }
    }
    if (state.positionLots === 0) {
      state.avgPrice = 0;
      state.stopPrice = null;
      state.takeProfitPrice = null;
    }
  }
  return fill;
}

// ---------- 每筆檢討（評分只看下單當下資料） ----------
function gradeOf(score: number): string {
  if (score >= 90) return "S";
  if (score >= 80) return "A";
  if (score >= 70) return "B";
  if (score >= 60) return "C";
  return "D";
}

function buildReview(mode: Mode, ep: Episode): Review {
  const snap = ep.snapshot;
  const close = ep.decisionClose;
  const long = ep.direction === 1;
  const pnl = ep.cashflow;
  const didRight: string[] = [];
  const didWrong: string[] = [];
  const nextTime: string[] = [];
  const mistakes: string[] = [];
  const facts: string[] = [];

  if (snap.volumeRatio !== null) {
    facts.push(`進場前一根量是前20根均量的${snap.volumeRatio.toFixed(1)}倍${snap.isBurst ? "（爆量）" : ""}`);
  }
  facts.push(`收盤位在近60根區間的${Math.round(snap.rangePos * 100)}%位置${snap.rangePos >= 0.8 ? "（高檔）" : ""}`);
  if (snap.support !== null) facts.push(`最近支撐 ${fmtP(snap.support)}（距收盤 ${(((close - snap.support) / close) * 100).toFixed(1)}%）`);
  if (snap.resistance !== null) facts.push(`最近壓力 ${fmtP(snap.resistance)}（距收盤 ${(((snap.resistance - close) / close) * 100).toFixed(1)}%）`);
  if (snap.longUpper) facts.push("進場前一根是長上影線（上影≥實體2倍）");
  if (snap.alerts.length > 0) facts.push(`當下訊號：${snap.alerts.join("、")}`);

  // --- 進場位置 30 ---
  let scoreEntry = 8;
  const supDist = snap.support !== null ? (close - snap.support) / close : null;
  const resDist = snap.resistance !== null ? (snap.resistance - close) / close : null;
  const hasBreakout = snap.alerts.some((a) => a.includes("站上壓力"));
  const hasBreakdown = snap.alerts.some((a) => a.includes("跌破支撐"));
  const hasWarning = snap.alerts.some((a) => a.includes("警訊"));
  let signalAligned = false;

  if (long && ep.reason === "支撐反彈") {
    if (supDist !== null && supDist >= 0 && supDist <= 0.015) {
      scoreEntry = 27; signalAligned = true;
      didRight.push(`買在支撐 ${fmtP(snap.support ?? 0)} 上方 ${((supDist ?? 0) * 100).toFixed(1)}%，位置貼近支撐`);
    } else if (supDist !== null && supDist <= 0.03) {
      scoreEntry = 20; signalAligned = true;
      didWrong.push(`離支撐還有 ${((supDist ?? 0) * 100).toFixed(1)}%，反彈位置不夠貼`);
    } else {
      scoreEntry = 10;
      didWrong.push(snap.support === null ? "當下沒有成立的支撐（需2個以上波段低點），支撐反彈的理由站不住" : `離支撐 ${((supDist ?? 0) * 100).toFixed(1)}% 太遠，不算支撐反彈`);
      mistakes.push("理由與訊號不符");
    }
  } else if (long && ep.reason === "突破壓力") {
    if (hasBreakout && snap.isBurst) {
      scoreEntry = 28; signalAligned = true;
      didRight.push(`帶量收盤站上壓力，量是均量的${(snap.volumeRatio ?? 0).toFixed(1)}倍，符合突破定義`);
    } else if (hasBreakout) {
      scoreEntry = 20; signalAligned = true;
      didWrong.push(`收盤站上壓力但量只有均量的${(snap.volumeRatio ?? 0).toFixed(1)}倍，未達爆量2倍，突破力道待確認`);
    } else {
      scoreEntry = 10;
      didWrong.push(snap.resistance !== null ? `收盤還在壓力 ${fmtP(snap.resistance)} 下方 ${((resDist ?? 0) * 100).toFixed(1)}%，尚未突破就先買` : "當下沒有成立的壓力可突破");
      mistakes.push("理由與訊號不符");
    }
  } else if (long && ep.reason === "回測不破") {
    if (supDist !== null && supDist >= 0 && supDist <= 0.015) {
      scoreEntry = 24; signalAligned = true;
      didRight.push(`回測支撐 ${fmtP(snap.support ?? 0)} 附近不破，距支撐 ${((supDist ?? 0) * 100).toFixed(1)}%`);
    } else {
      scoreEntry = 11;
      didWrong.push("當下價格不在支撐附近，回測不破的條件不明確");
      mistakes.push("理由與訊號不符");
    }
  } else if (!long && ep.reason === "跌破支撐") {
    if (hasBreakdown && snap.isBurst) {
      scoreEntry = 28; signalAligned = true;
      didRight.push(`爆量收盤跌破支撐，量是均量的${(snap.volumeRatio ?? 0).toFixed(1)}倍，符合轉弱定義`);
    } else if (hasBreakdown) {
      scoreEntry = 21; signalAligned = true;
      didWrong.push(`收盤跌破支撐但量只有均量的${(snap.volumeRatio ?? 0).toFixed(1)}倍，未達爆量`);
    } else {
      scoreEntry = 10;
      didWrong.push(snap.support !== null ? `收盤還在支撐 ${fmtP(snap.support)} 上方，尚未跌破就先放空` : "當下沒有成立的支撐可跌破");
      mistakes.push("理由與訊號不符");
    }
  } else if (!long && ep.reason === "高檔反轉") {
    const conds = [snap.rangePos >= 0.8, snap.isBurst, snap.longUpper].filter(Boolean).length;
    if (conds === 3) {
      scoreEntry = 28; signalAligned = true;
      didRight.push(`高檔（區間${Math.round(snap.rangePos * 100)}%）＋爆量${(snap.volumeRatio ?? 0).toFixed(1)}倍＋長上影，常見警訊齊全`);
    } else if (conds === 2) {
      scoreEntry = 20; signalAligned = true;
      didWrong.push("高檔反轉三條件只成立兩項，警訊不完整");
    } else {
      scoreEntry = 9;
      didWrong.push(`高檔反轉條件不足（區間位置${Math.round(snap.rangePos * 100)}%、量${snap.volumeRatio !== null ? snap.volumeRatio.toFixed(1) + "倍" : "不足20根"}、${snap.longUpper ? "有" : "無"}長上影）`);
      mistakes.push("理由與訊號不符");
    }
  } else if (ep.reason === "其他") {
    const aligned = long ? hasBreakout : hasBreakdown || hasWarning;
    scoreEntry = aligned ? 16 : 8;
    signalAligned = aligned;
    if (!aligned) {
      didWrong.push("這筆沒有明確訊號，理由選「其他」也要先等訊號出現");
      mistakes.push("無明確訊號進場");
    }
  } else {
    scoreEntry = 5;
    didWrong.push(`理由「${ep.reason}」與${long ? "做多" : "放空"}方向不搭`);
    mistakes.push("理由與訊號不符");
  }

  if (long && snap.rangePos >= 0.9 && ep.reason !== "突破壓力") {
    scoreEntry = Math.max(0, scoreEntry - 6);
    didWrong.push(`收盤在近60根區間 ${Math.round(snap.rangePos * 100)}% 的高檔追買，常見警訊位置`);
    mistakes.push("高檔追買");
  }
  if (!long && snap.rangePos <= 0.1 && ep.reason !== "跌破支撐") {
    scoreEntry = Math.max(0, scoreEntry - 6);
    didWrong.push(`收盤在近60根區間 ${Math.round(snap.rangePos * 100)}% 的低檔追空，容易被反彈掃到`);
    mistakes.push("低檔追空");
  }
  if (!signalAligned && !mistakes.includes("無明確訊號進場") && ep.reason !== "其他") {
    // 理由與訊號不符已記錄
  }

  // --- 停損設定 25 ---
  const noStop = ep.stopPrice === null;
  const stopDistPct = noStop ? 999 : (Math.abs(close - (ep.stopPrice ?? close)) / close) * 100;
  // 波段停損要給呼吸空間：8% 左右算合理，不再用當沖的窄尺度扣分
  const scale = mode !== "intraday" ? 6 : 1;
  let scoreStop: number;
  if (noStop) {
    scoreStop = 5;
    didWrong.push("這筆沒設停損（波段抱單自己出場）：跌多少都靠自己喊停，檢討時要看有沒有照計畫走");
    mistakes.push("沒設停損");
  } else if (stopDistPct < 0.2 * scale) {
    scoreStop = 8;
    didWrong.push(`停損距進場只有 ${stopDistPct.toFixed(2)}%，太近容易被正常波動掃出場`);
    mistakes.push("停損太近");
  } else if (stopDistPct < 0.4 * scale) {
    scoreStop = 16;
    didWrong.push(`停損距進場 ${stopDistPct.toFixed(2)}%，偏近`);
    mistakes.push("停損太近");
  } else if (stopDistPct <= 1.5 * scale) {
    scoreStop = 23;
    didRight.push(`停損距進場 ${stopDistPct.toFixed(2)}%，在合理範圍`);
  } else if (stopDistPct <= 2.5 * scale) {
    scoreStop = 17;
    didWrong.push(`停損距進場 ${stopDistPct.toFixed(2)}%，偏遠，單筆風險放大`);
    mistakes.push("停損太遠");
  } else {
    scoreStop = 10;
    didWrong.push(`停損距進場 ${stopDistPct.toFixed(2)}% 太遠，一次錯誤虧損過大`);
    mistakes.push("停損太遠");
  }
  if (long && snap.support !== null && ep.stopPrice !== null && ep.stopPrice < snap.support) {
    scoreStop = Math.min(25, scoreStop + 2);
    didRight.push(`停損 ${fmtP(ep.stopPrice)} 放在支撐 ${fmtP(snap.support)} 下方，跌破支撐才出場`);
  }
  if (!long && snap.resistance !== null && ep.stopPrice !== null && ep.stopPrice > snap.resistance) {
    scoreStop = Math.min(25, scoreStop + 2);
    didRight.push(`停損 ${fmtP(ep.stopPrice)} 放在壓力 ${fmtP(snap.resistance)} 上方`);
  }

  // --- 風報比 20 ---
  let scoreRR = 12;
  const risk = ep.stopPrice === null ? 0 : Math.abs(close - ep.stopPrice);
  const target = long ? snap.resistance : snap.support;
  if (target !== null && risk > 0) {
    const reward = Math.abs(target - close);
    const rr = reward / risk;
    if (rr >= 2) scoreRR = 20;
    else if (rr >= 1.5) scoreRR = 16;
    else if (rr >= 1) scoreRR = 12;
    else if (rr >= 0.5) scoreRR = 7;
    else scoreRR = 3;
    if (rr >= 1.5) {
      didRight.push(`到${long ? "壓力" : "支撐"} ${fmtP(target)} 的空間是停損距離的 ${rr.toFixed(1)} 倍，風報比合格`);
    } else {
      didWrong.push(`到${long ? "壓力" : "支撐"} ${fmtP(target)} 只有停損距離的 ${rr.toFixed(1)} 倍，風報比不足`);
      mistakes.push("風報比不足");
    }
  } else {
    facts.push(noStop ? "沒設停損，風報比無從計算（給中間分）" : long ? "上方沒有成立的壓力，風報比無從計算（給中間分）" : "下方沒有成立的支撐，風報比無從計算（給中間分）");
  }

  // --- 出場紀律 25 ---
  const heldBars = (ep.closedBar ?? ep.firstFillBar) - ep.firstFillBar;
  let scoreExit = 16;
  if (ep.exitKind === "stop") {
    scoreExit = 25;
    didRight.push("碰到停損自動出場，照計畫執行，沒有凹單");
  } else if (ep.exitKind === "takeProfit") {
    scoreExit = 24;
    didRight.push("碰到停利自動出場，照計畫把獲利收進口袋");
  } else if (ep.exitKind === "forced" || ep.exitKind === "settle") {
    scoreExit = 16;
    didWrong.push(ep.exitKind === "forced" ? "抱到13:25被強制平倉，出場時機不是自己選的" : "抱到最後一根被結算平倉");
    mistakes.push("出場紀律");
  } else if (heldBars < 3) {
    scoreExit = 14;
    didWrong.push(`進場後 ${heldBars} 根就出場，計畫還沒走完就先跑`);
    mistakes.push("出場太早");
  } else {
    scoreExit = pnl >= 0 ? 21 : 18;
    didRight.push(`持有 ${heldBars} 根後主動出場`);
  }
  if (ep.addedToLoser) {
    scoreExit = Math.max(0, scoreExit - 4);
    didWrong.push("虧損中加碼攤平，風險越滾越大");
    mistakes.push("虧損加碼");
  }

  if (didRight.length === 0) didRight.push(noStop ? "有選進場理由，抱波段靠自己出場" : "有設停損並選了進場理由，這是基本紀律");
  if (mistakes.includes("理由與訊號不符") || mistakes.includes("無明確訊號進場")) {
    nextTime.push("下次等訊號真的成立（支撐/壓力/爆量定義都符合）再進場，理由要對得上圖");
  }
  if (mistakes.includes("停損太近")) nextTime.push(`下次停損至少留 ${mode !== "intraday" ? "5%～8%（波段預設8%）" : "0.4%"} 以上空間，或放在支撐/壓力外側`);
  if (mistakes.includes("沒設停損")) nextTime.push("不設停損抱波段可以，但進場前先寫好自己出場的條件（跌破哪裡就走），別靠感覺凹單");
  if (mistakes.includes("停損太遠")) nextTime.push("下次停損拉近一點，或用張數控制單筆風險");
  if (mistakes.includes("風報比不足")) nextTime.push("下次進場前先算：到壓力/支撐的空間至少要是停損距離的1.5倍");
  if (mistakes.includes("高檔追買")) nextTime.push("下次高檔區（區間80%以上）不追買，等回測或帶量突破成立");
  if (mistakes.includes("低檔追空")) nextTime.push("下次低檔區不追空，等反彈到壓力或跌破支撐成立");
  if (mistakes.includes("虧損加碼")) nextTime.push("下次不攤平：虧損加碼前先問自己訊號還在不在");
  if (mistakes.includes("出場紀律") || mistakes.includes("出場太早")) nextTime.push("下次出場照計畫：停損到就走，沒到就讓計畫走完");
  if (nextTime.length === 0) nextTime.push("維持這個進場流程，下次一樣先看訊號、算風報比、設好停損");

  const scoreTotal = scoreEntry + scoreStop + scoreRR + scoreExit;
  const avgEntry = ep.entries.reduce((s, f) => s + f.price * f.lots, 0) / Math.max(1, ep.lotsTotal);
  const exitLots = ep.exits.reduce((s, f) => s + f.lots, 0);
  const avgExit = exitLots > 0 ? ep.exits.reduce((s, f) => s + f.price * f.lots, 0) / exitLots : 0;

  return {
    scoreEntry,
    scoreStop,
    scoreRR,
    scoreExit,
    scoreTotal,
    grade: gradeOf(scoreTotal),
    result: `${long ? "做多" : "放空"} ${ep.lotsTotal} 張，均價 ${fmtP(avgEntry)} → ${fmtP(avgExit)}，${pnl >= 0 ? "獲利" : "虧損"} NT$${fmt(Math.abs(pnl))}（含費稅 NT$${fmt(ep.fees + ep.tax)}），持有 ${heldBars} 根`,
    reasonText: facts.join("；") + "。以上是常見警訊與定義判斷，不代表之後一定漲或跌。",
    didRight,
    didWrong: didWrong.length > 0 ? didWrong : ["這筆沒有明顯錯誤"],
    nextTime,
    mistakes: [...new Set(mistakes)],
    errorTags: (() => {
      const tags: string[] = [];
      if (long && snap.rangePos >= 0.9 && ep.reason !== "突破壓力") tags.push("追高");
      if (ep.stopWidened || ep.stopPrice === null) tags.push("沒停損");
      if (
        (ep.exitKind === "forced" || ep.exitKind === "settle") &&
        pnl < 0 &&
        ep.plannedRisk > 0 &&
        Math.abs(pnl) > ep.plannedRisk * 1.5 &&
        !tags.includes("沒停損")
      ) {
        tags.push("沒停損");
      }
      if (ep.addedToLoser || ep.maxAdversePct > Math.max(2 * stopDistPct, stopDistPct + 3)) tags.push("凹單");
      return tags;
    })(),
  };
}

// ---------- 總結算 ----------
interface Summary {
  trades: number;
  wins: number;
  winRate: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  payoffRatio: number | null;
  totalPnl: number;
  feesTax: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  topMistakes: { tag: string; count: number }[];
  avgScore: number | null;
  grade: string;
  xpEarned: number;
  // 績效報告（階段2）
  returnPct: number;
  annualizedReturnPct: number | null; // 當沖單日不年化
  sharpe: number | null;
  expectancy: number | null; // 每筆期望值（NT$）
  avgHoldBars: number | null;
  avgHoldDays: number | null;
  benchmarkLabel: string;
  benchmarkReturnPct: number | null;
  excessReturnPct: number | null;
  monthlyReturns: { label: string; returnPct: number }[];
  drawdownCurve: number[]; // 每根的回撤 %
}

function buildSummary(
  state: TradeState,
  equity: number,
  finished: boolean,
  mode: Mode,
  revealedCandles: Candle[],
  benchmarkCurve: number[] | null,
  benchmarkLabel: string,
): Summary {
  const closed = state.episodes.filter((e) => e.review !== null);
  const pnls = closed.map((e) => e.cashflow);
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p < 0);
  const avgWin = wins.length ? wins.reduce((s, p) => s + p, 0) / wins.length : null;
  const avgLoss = losses.length ? Math.abs(losses.reduce((s, p) => s + p, 0) / losses.length) : null;

  let peak = CAPITAL;
  let maxDD = 0;
  let maxDDPct = 0;
  for (const eq of state.equityCurve) {
    peak = Math.max(peak, eq);
    const dd = peak - eq;
    if (dd > maxDD) {
      maxDD = dd;
      maxDDPct = peak > 0 ? (dd / peak) * 100 : 0;
    }
  }

  const mistakeCounts = new Map<string, number>();
  for (const e of closed) {
    for (const m of e.review?.mistakes ?? []) {
      mistakeCounts.set(m, (mistakeCounts.get(m) ?? 0) + 1);
    }
  }
  const topMistakes = [...mistakeCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  const scores = closed.map((e) => e.review?.scoreTotal ?? 0);
  const avgScore = scores.length ? scores.reduce((s, v) => s + v, 0) / scores.length : null;

  // 績效報告計算
  const playBars = Math.max(0, state.equityCurve.length - 1);
  const returnPct = ((equity - CAPITAL) / CAPITAL) * 100;
  const annualizedReturnPct =
    mode !== "intraday" && playBars > 0 && equity > 0
      ? (Math.pow(equity / CAPITAL, 252 / playBars) - 1) * 100
      : null;
  const barReturns: number[] = [];
  for (let i = 1; i < state.equityCurve.length; i++) {
    const prev = state.equityCurve[i - 1] ?? CAPITAL;
    if (prev > 0) barReturns.push((state.equityCurve[i] ?? prev) / prev - 1);
  }
  let sharpe: number | null = null;
  if (barReturns.length >= 5) {
    const mean = barReturns.reduce((s, v) => s + v, 0) / barReturns.length;
    const variance = barReturns.reduce((s, v) => s + (v - mean) ** 2, 0) / barReturns.length;
    const std = Math.sqrt(variance);
    const barsPerYear = mode === "intraday" ? 252 * BARS_PER_DAY : 252;
    sharpe = std > 0 ? (mean / std) * Math.sqrt(barsPerYear) : null;
  }
  const expectancy = closed.length ? pnls.reduce((s, p) => s + p, 0) / closed.length : null;
  const holdBars = closed.map((e) => (e.closedBar ?? e.firstFillBar) - e.firstFillBar);
  const avgHoldBars = holdBars.length ? holdBars.reduce((s, v) => s + v, 0) / holdBars.length : null;
  const avgHoldDays =
    avgHoldBars === null ? null : mode === "intraday" ? avgHoldBars / BARS_PER_DAY : avgHoldBars;

  const benchmarkReturnPct =
    benchmarkCurve && benchmarkCurve.length > 0
      ? (((benchmarkCurve[benchmarkCurve.length - 1] ?? CAPITAL) - CAPITAL) / CAPITAL) * 100
      : null;

  // 每月報酬：真實歷史結算後用真實月份；其餘以約20根（一個月）分段，
  // 當沖以今日一段計。局中不洩漏真實日期。
  const monthlyReturns: { label: string; returnPct: number }[] = [];
  const cfg = MODE_CFG[mode];
  if (mode === "real" && finished) {
    let prevEq = CAPITAL;
    let curMonth = "";
    let curEq = CAPITAL;
    revealedCandles.forEach((c, i) => {
      if (i < cfg.initial) return;
      const month = c.time.slice(0, 7);
      const eq = state.equityCurve[i - cfg.initial + 1] ?? curEq;
      if (curMonth && month !== curMonth) {
        monthlyReturns.push({ label: curMonth, returnPct: prevEq > 0 ? (curEq / prevEq - 1) * 100 : 0 });
        prevEq = curEq;
      }
      curMonth = month;
      curEq = eq;
    });
    if (curMonth) {
      monthlyReturns.push({ label: curMonth, returnPct: prevEq > 0 ? (curEq / prevEq - 1) * 100 : 0 });
    }
  } else {
    const bucket = mode === "intraday" ? Math.max(1, playBars) : 20;
    for (let start = 0; start < playBars; start += bucket) {
      const end = Math.min(playBars, start + bucket);
      const from = state.equityCurve[start] ?? CAPITAL;
      const to = state.equityCurve[end] ?? from;
      monthlyReturns.push({
        label: mode === "intraday" ? "今日" : `第${Math.floor(start / bucket) + 1}段（約20根）`,
        returnPct: from > 0 ? (to / from - 1) * 100 : 0,
      });
    }
  }

  let runPeak = CAPITAL;
  const drawdownCurve = state.equityCurve.map((eq) => {
    runPeak = Math.max(runPeak, eq);
    return runPeak > 0 ? ((eq - runPeak) / runPeak) * 100 : 0;
  });

  return {
    trades: closed.length,
    wins: wins.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : null,
    avgWin,
    avgLoss,
    payoffRatio: avgWin !== null && avgLoss !== null && avgLoss > 0 ? avgWin / avgLoss : null,
    totalPnl: equity - CAPITAL,
    feesTax: state.totalFees + state.totalTax,
    maxDrawdown: maxDD,
    maxDrawdownPct: maxDDPct,
    topMistakes,
    avgScore,
    grade: avgScore !== null ? gradeOf(Math.round(avgScore)) : "—",
    xpEarned: finished ? 50 + scores.reduce((s, v) => s + v, 0) : 0,
    returnPct,
    annualizedReturnPct,
    sharpe,
    expectancy,
    avgHoldBars,
    avgHoldDays,
    benchmarkLabel,
    benchmarkReturnPct,
    excessReturnPct: benchmarkReturnPct === null ? null : returnPct - benchmarkReturnPct,
    monthlyReturns,
    drawdownCurve,
  };
}

// ---------- 成交引擎 ----------
function snapshotOf(candles: Candle[]): Snapshot {
  const info = signalInfo(candles);
  return {
    barIndex: candles.length - 1,
    close: info.close,
    support: info.support?.price ?? null,
    resistance: info.resistance?.price ?? null,
    volumeRatio: info.volumeRatio,
    isBurst: info.isBurst,
    rangePos: info.rangePos,
    longUpper: info.longUpper,
    alerts: info.alerts,
  };
}

const KIND_LABEL: Record<OrderKind, string> = {
  buy: "買進",
  short: "放空",
  add: "加碼",
  reduce: "減碼",
  closeAll: "全部平倉",
};

function executePending(state: TradeState, mode: Mode, candles: Candle[], barIdx: number) {
  const pending = state.pending;
  if (!pending) return;
  state.pending = null;
  const bar = candles[barIdx];
  if (!bar) return;
  const { up, down } = limitsFor(mode, candles, barIdx);

  let side: "buy" | "sell";
  let lots = pending.lots;
  if (pending.kind === "buy") side = "buy";
  else if (pending.kind === "short") side = "sell";
  else if (pending.kind === "add") side = state.positionLots > 0 ? "buy" : "sell";
  else {
    side = state.positionLots > 0 ? "sell" : "buy";
    lots = pending.kind === "closeAll" ? Math.abs(state.positionLots) : Math.min(lots, Math.abs(state.positionLots));
  }
  if (lots <= 0 || (pending.kind !== "buy" && pending.kind !== "short" && state.positionLots === 0)) {
    pushEvent(state, barIdx, "reject", `${KIND_LABEL[pending.kind]}未成交：已無持倉`, "bad");
    return;
  }

  // 防偷看未來：訊號在決策根收盤產生，這根開盤才成交
  assertNoLookahead(pending.decisionBar, pending.snapshot?.barIndex ?? pending.decisionBar, barIdx);

  // 漲跌停 ±10% 鎖住當根不成交：鎖漲停買不到、鎖跌停賣不掉（以開盤價判定）
  if (side === "buy" && bar.open >= up - EPS) {
    pushEvent(state, barIdx, "reject", `${KIND_LABEL[pending.kind]}未成交：開盤鎖漲停 ${fmtP(up)}，買不到`, "bad");
    return;
  }
  if (side === "sell" && bar.open <= down + EPS) {
    pushEvent(state, barIdx, "reject", `${KIND_LABEL[pending.kind]}未成交：開盤鎖跌停 ${fmtP(down)}，賣不掉`, "bad");
    return;
  }

  // 成交量不足時限制可成交張數（單根最多參與 10% 成交量），其餘取消。
  // 波段/真實歷史（日K）不套量能上限：全倉 All in 要能整筆成交。
  const daily = mode !== "intraday";
  const cap = daily ? Number.POSITIVE_INFINITY : volumeCapLots(bar);
  let partialNote = "";
  if (cap <= 0) {
    pushEvent(state, barIdx, "reject", `${KIND_LABEL[pending.kind]}未成交：這根成交量只有 ${fmt(bar.volume)} 張，量不足以成交`, "bad");
    return;
  }
  if (lots > cap) {
    partialNote = `（量不足，只成交 ${cap}/${lots} 張，其餘取消）`;
    lots = cap;
  }

  // 下一根開盤價 ± 不利滑價（設定 %）
  const price = slippagePrice(side, bar.open, state.settings.cost, up, down);

  const isEntry = pending.kind === "buy" || pending.kind === "short" || pending.kind === "add";
  if (isEntry) {
    const equity = equityAt(state, bar.open);
    if (side === "buy") {
      // 開盤跳漲時不整筆拒絕：自動縮到現金買得起的張數（All in 照樣進場）
      while (lots > 0 && price * lots * 1000 + feeOf(price * lots * 1000, state.settings.cost) > state.cash) lots -= 1;
      if (lots <= 0) {
        pushEvent(state, barIdx, "reject", `${KIND_LABEL[pending.kind]}未成交：資金不足買一張（現金 NT$${fmt(state.cash)}）`, "bad");
        return;
      }
      if (lots < pending.lots && !partialNote) partialNote = `（開盤價較高，縮為現金買得起的 ${lots}/${pending.lots} 張）`;
    }
    if (!daily) {
      const totalNotional = (Math.abs(state.positionLots) + lots) * price * 1000;
      const maxNotional = equity * (state.settings.risk.maxPositionPct / 100);
      if (totalNotional > maxNotional) {
        pushEvent(state, barIdx, "reject", `${KIND_LABEL[pending.kind]}未成交：部位 NT$${fmt(totalNotional)} 超過單一標的上限 ${state.settings.risk.maxPositionPct}%（NT$${fmt(maxNotional)}）`, "bad");
        return;
      }
    }
  }

  const meta =
    isEntry && pending.reason && pending.emotion && pending.snapshot
      ? {
          reason: pending.reason,
          emotion: pending.emotion,
          stopPrice: pending.stopPrice,
          decisionClose: pending.decisionClose,
          snapshot: pending.snapshot,
        }
      : null;
  const fill = applyFill(state, mode, bar, barIdx, side, lots, price, pending.kind, meta);
  const costText = fill.tax > 0 ? `手續費 NT$${fmt(fill.fee)}＋稅 NT$${fmt(fill.tax)}` : `手續費 NT$${fmt(fill.fee)}`;
  pushEvent(
    state,
    barIdx,
    "fill",
    `${KIND_LABEL[pending.kind]}成交：${side === "buy" ? "買" : "賣"} ${lots} 張 @ ${fmtP(price)}（開盤 ${fmtP(bar.open)}＋滑價 ${state.settings.cost.slippagePct}%，${costText}）${partialNote}`,
    "info",
  );
  const ep = state.episodes[state.episodes.length - 1];
  if (!isEntry && ep && ep.lotsOpen === 0 && ep.review) {
    pushEvent(
      state,
      barIdx,
      ep.cashflow >= 0 ? "win" : "lose",
      `這筆${ep.cashflow >= 0 ? "獲利" : "虧損"} NT$${fmt(Math.abs(ep.cashflow))}，檢討評分 ${ep.review.scoreTotal} 分（${ep.review.grade}）`,
      ep.cashflow >= 0 ? "good" : "bad",
    );
  }
}

function checkStop(state: TradeState, mode: Mode, candles: Candle[], barIdx: number) {
  const bar = candles[barIdx];
  if (!bar || state.positionLots === 0 || state.stopPrice === null) return;
  // 波段買進/加碼當根不觸發停損：才剛成交就被同一根的低點掃出場太冤，次根起才檢查
  if (mode !== "intraday") {
    const ep = openEpisode(state);
    const lastEntry = ep?.entries[ep.entries.length - 1];
    if (ep && (ep.firstFillBar === barIdx || lastEntry?.barIndex === barIdx)) return;
  }
  const stop = state.stopPrice;
  const { up, down } = limitsFor(mode, candles, barIdx);
  const lots =
    mode !== "intraday" ? Math.abs(state.positionLots) : Math.min(Math.abs(state.positionLots), Math.max(1, volumeCapLots(bar)));

  if (state.positionLots > 0 && bar.low <= stop + EPS) {
    if (bar.high <= down + EPS) {
      pushEvent(state, barIdx, "reject", `停損 ${fmtP(stop)} 已觸發，但鎖跌停賣不掉，持倉保留`, "bad");
      return;
    }
    const base = bar.open <= stop ? bar.open : stop; // 跳空越過停損用開盤價
    const price = slippagePrice("sell", base, state.settings.cost, up, down);
    const fill = applyFill(state, mode, bar, barIdx, "sell", lots, price, "stop", null);
    pushEvent(state, barIdx, "stop", `停損出場：賣 ${lots} 張 @ ${fmtP(price)}（停損 ${fmtP(stop)}，手續費 NT$${fmt(fill.fee)}＋稅 NT$${fmt(fill.tax)}）${state.positionLots !== 0 ? "，量不足尚有持倉" : ""}`, "bad");
  } else if (state.positionLots < 0 && bar.high >= stop - EPS) {
    if (bar.low >= up - EPS) {
      pushEvent(state, barIdx, "reject", `停損 ${fmtP(stop)} 已觸發，但鎖漲停買不回，持倉保留`, "bad");
      return;
    }
    const base = bar.open >= stop ? bar.open : stop;
    const price = slippagePrice("buy", base, state.settings.cost, up, down);
    const fill = applyFill(state, mode, bar, barIdx, "buy", lots, price, "stop", null);
    pushEvent(state, barIdx, "stop", `停損出場：買回 ${lots} 張 @ ${fmtP(price)}（停損 ${fmtP(stop)}，手續費 NT$${fmt(fill.fee)}）${state.positionLots !== 0 ? "，量不足尚有持倉" : ""}`, "bad");
  }
  const ep = state.episodes[state.episodes.length - 1];
  if (ep && ep.lotsOpen === 0 && ep.exitKind === "stop" && ep.review && ep.closedBar === barIdx) {
    pushEvent(
      state,
      barIdx,
      ep.cashflow >= 0 ? "win" : "lose",
      `這筆${ep.cashflow >= 0 ? "獲利" : "虧損"} NT$${fmt(Math.abs(ep.cashflow))}，檢討評分 ${ep.review.scoreTotal} 分（${ep.review.grade}）`,
      ep.cashflow >= 0 ? "good" : "bad",
    );
  }
}

// 停利檢查（同根同時碰到停損與停利時，保守假設停損先成交）
function checkTakeProfit(state: TradeState, mode: Mode, candles: Candle[], barIdx: number) {
  const bar = candles[barIdx];
  if (!bar || state.positionLots === 0 || state.takeProfitPrice === null) return;
  const tp = state.takeProfitPrice;
  const { up, down } = limitsFor(mode, candles, barIdx);
  const lots =
    mode !== "intraday" ? Math.abs(state.positionLots) : Math.min(Math.abs(state.positionLots), Math.max(1, volumeCapLots(bar)));
  if (state.positionLots > 0 && bar.high >= tp - EPS) {
    const base = Math.max(bar.open, tp);
    const price = slippagePrice("sell", base, state.settings.cost, up, down);
    const fill = applyFill(state, mode, bar, barIdx, "sell", lots, price, "takeProfit", null);
    pushEvent(state, barIdx, "fill", `停利出場：賣 ${lots} 張 @ ${fmtP(price)}（停利 ${fmtP(tp)}，手續費 NT$${fmt(fill.fee)}＋稅 NT$${fmt(fill.tax)}）`, "good");
  } else if (state.positionLots < 0 && bar.low <= tp + EPS) {
    const base = Math.min(bar.open, tp);
    const price = slippagePrice("buy", base, state.settings.cost, up, down);
    const fill = applyFill(state, mode, bar, barIdx, "buy", lots, price, "takeProfit", null);
    pushEvent(state, barIdx, "fill", `停利出場：買回 ${lots} 張 @ ${fmtP(price)}（停利 ${fmtP(tp)}，手續費 NT$${fmt(fill.fee)}）`, "good");
  }
  const ep = state.episodes[state.episodes.length - 1];
  if (ep && ep.lotsOpen === 0 && ep.exitKind === "takeProfit" && ep.review && ep.closedBar === barIdx) {
    pushEvent(
      state,
      barIdx,
      ep.cashflow >= 0 ? "win" : "lose",
      `這筆${ep.cashflow >= 0 ? "獲利" : "虧損"} NT$${fmt(Math.abs(ep.cashflow))}，檢討評分 ${ep.review.scoreTotal} 分（${ep.review.grade}）`,
      ep.cashflow >= 0 ? "good" : "bad",
    );
  }
}

// 收盤後更新：移動停利往有利方向移動、記錄最大浮虧、當日虧損熔斷判定。
// 只用這根已收盤的資料，下一根才生效，不偷看未來。
function afterBarClose(state: TradeState, mode: Mode, bar: Candle, barIdx: number) {
  const ep = openEpisode(state);
  if (ep && state.positionLots !== 0 && state.avgPrice > 0) {
    const adverse =
      ep.direction === 1
        ? Math.max(0, (state.avgPrice - bar.low) / state.avgPrice) * 100
        : Math.max(0, (bar.high - state.avgPrice) / state.avgPrice) * 100;
    ep.maxAdversePct = Math.max(ep.maxAdversePct, adverse);
    if (state.settings.risk.stopMode === "trailing" && state.stopPrice !== null) {
      const trailPct = state.settings.risk.trailingPct;
      const candidate =
        ep.direction === 1
          ? floorTick(bar.close * (1 - trailPct / 100))
          : ceilTick(bar.close * (1 + trailPct / 100));
      const improved =
        ep.direction === 1 ? candidate > state.stopPrice + EPS : candidate < state.stopPrice - EPS;
      if (improved) {
        state.stopPrice = candidate;
        ep.stopPrice = candidate;
        pushEvent(state, barIdx, "info", `移動停利更新：停損移到 ${fmtP(candidate)}（收盤 ${fmtP(bar.close)} 下方 ${trailPct}%）`, "info");
      }
    }
  }
  // 熔斷：當日權益跌幅達上限，禁止新進場（出場不受限）。波段/真實歷史不熔斷。
  const limit = mode !== "intraday" ? 0 : state.settings.risk.dailyLossLimitPct;
  if (limit > 0 && state.dayStartEquity > 0 && !state.circuitBroken) {
    const equity = equityAt(state, bar.close);
    const dayPnlPct = ((equity - state.dayStartEquity) / state.dayStartEquity) * 100;
    if (dayPnlPct <= -limit) {
      state.circuitBroken = true;
      pushEvent(
        state,
        barIdx,
        "reject",
        `當日虧損熔斷：今日權益 ${dayPnlPct.toFixed(2)}% 已達上限 -${limit}%，本日禁止新進場（可出場）`,
        "bad",
      );
    }
  }
}

// 強制平倉（當沖13:25開盤）/ 結算平倉（最後一根收盤）
function forceClose(state: TradeState, mode: Mode, candles: Candle[], barIdx: number, kind: "forced" | "settle") {
  const bar = candles[barIdx];
  if (!bar || state.positionLots === 0) return;
  const { up, down } = limitsFor(mode, candles, barIdx);
  // 結算平倉以收盤價結算全部持倉（不受量能限制，屬結算假設，報告有標示）
  const lots =
    kind === "settle"
      ? Math.abs(state.positionLots)
      : Math.min(Math.abs(state.positionLots), Math.max(1, volumeCapLots(bar)));
  const long = state.positionLots > 0;
  const base = kind === "forced" ? bar.open : bar.close;

  if (kind === "forced") {
    if (long && bar.open <= down + EPS) {
      pushEvent(state, barIdx, "reject", "13:25強制平倉失敗：鎖跌停賣不掉，改以收盤價結算", "bad");
      return;
    }
    if (!long && bar.open >= up - EPS) {
      pushEvent(state, barIdx, "reject", "13:25強制平倉失敗：鎖漲停買不回，改以收盤價結算", "bad");
      return;
    }
  }
  const price = slippagePrice(long ? "sell" : "buy", base, state.settings.cost, up, down);
  const fill = applyFill(state, mode, bar, barIdx, long ? "sell" : "buy", lots, price, kind, null);
  pushEvent(
    state,
    barIdx,
    kind,
    `${kind === "forced" ? "13:25強制平倉" : "結算平倉"}：${long ? "賣" : "買回"} ${lots} 張 @ ${fmtP(price)}（手續費 NT$${fmt(fill.fee)}${fill.tax > 0 ? `＋稅 NT$${fmt(fill.tax)}` : ""}）`,
    "info",
  );
  const ep = state.episodes[state.episodes.length - 1];
  if (ep && ep.review && ep.closedBar === barIdx) {
    pushEvent(
      state,
      barIdx,
      ep.cashflow >= 0 ? "win" : "lose",
      `這筆${ep.cashflow >= 0 ? "獲利" : "虧損"} NT$${fmt(Math.abs(ep.cashflow))}，檢討評分 ${ep.review.scoreTotal} 分（${ep.review.grade}）`,
      ep.cashflow >= 0 ? "good" : "bad",
    );
  }
}

// ---------- AI秘書（西瓜分析師） ----------
// 只用已出現K線算出的 signalInfo 與目前持倉，依規格定義給建議；
// 不看未出現K線、不提股票身分，用「常見警訊」說法，不說一定漲跌。
interface Secretary {
  mood: "calm" | "warn" | "happy" | "serious";
  headline: string;
  lines: string[];
}

function secretaryAdvice(
  mode: Mode,
  info: SignalInfo,
  state: TradeState,
  finished: boolean,
  barsLeft: number,
): Secretary {
  const close = info.close;
  const pos = state.positionLots;
  const lines: string[] = [];
  const supDist = info.support ? ((close - info.support.price) / close) * 100 : null;
  const resDist = info.resistance ? ((info.resistance.price - close) / close) * 100 : null;
  const volText =
    info.volumeRatio !== null ? `量是前20根均量的${info.volumeRatio.toFixed(1)}倍` : "量能資料不足20根";
  const rangeText = `收盤在近60根區間的${Math.round(info.rangePos * 100)}%位置`;
  const levelText = [
    info.support ? `支撐 ${fmtP(info.support.price)}（下方 ${supDist?.toFixed(1)}%）` : "下方沒有成立的支撐",
    info.resistance ? `壓力 ${fmtP(info.resistance.price)}（上方 ${resDist?.toFixed(1)}%）` : "上方沒有成立的壓力",
  ].join("、");
  const disclaimer = "以上只依已出現的K線與支撐/壓力/爆量定義判斷，是常見警訊與提醒，僅供參考，決定權在你。";

  if (finished) {
    return {
      mood: "happy",
      headline: "本局結束啦，先看檢討再開新局。",
      lines: [
        "檢討分數只看下單當下的資料，和賺賠分開看，分數高才是真的進步。",
        "看看最常犯的錯誤，下一局只改一個毛病就好。",
        disclaimer,
      ],
    };
  }

  if (state.circuitBroken && pos === 0) {
    return {
      mood: "warn",
      headline: "今天熔斷了，先休息，禁止新進場。",
      lines: [
        `當日虧損已達上限 -${state.settings.risk.dailyLossLimitPct}%，風控先把你拉住。`,
        "熔斷不是懲罰，是避免情緒上頭時越虧越多。看檢討，明天再戰。",
        disclaimer,
      ],
    };
  }

  if (state.pending) {
    const p = state.pending;
    return {
      mood: "serious",
      headline: `委託送出了：${KIND_LABEL[p.kind]} ${p.lots} 張，等下一根開盤成交。`,
      lines: [
        p.reason ? `理由「${p.reason}」${p.stopPrice !== null ? `、停損 ${fmtP(p.stopPrice)}` : "、不設停損抱波段"}，成交前還可以取消。` : "成交前還可以取消委託。",
        "下單後就照計畫走，別因為還沒出現的K線自己嚇自己。",
        disclaimer,
      ],
    };
  }

  const hasWarning = info.alerts.some((a) => a.includes("警訊"));
  const hasBreakout = info.alerts.some((a) => a.includes("站上壓力"));
  const hasBreakdown = info.alerts.some((a) => a.includes("跌破支撐"));

  if (hasWarning) {
    lines.push(`${rangeText}（高檔）、${volText}（爆量）、又是長上影線，三個常見警訊湊齊了。`);
    if (pos > 0) lines.push("你有多單：先想好減碼或守停損，別在高檔加碼追。");
    else if (pos < 0) lines.push("你有空單：警訊不等於一定會跌，停損守在壓力上方，照紀律來。");
    else lines.push("還沒進場就先別追，等回測支撐或警訊消失再說。");
    lines.push(levelText + "。", disclaimer);
    return { mood: "warn", headline: "高檔爆量長上影，常見警訊出現，先別追高。", lines };
  }

  if (hasBreakout) {
    lines.push(`${volText}${info.isBurst ? "（爆量）" : "（未達爆量2倍）"}，${rangeText}。`);
    if (pos > 0) lines.push("你有多單：讓計畫走，停損別亂往下移，碰到壓力想好要不要減碼。");
    else if (pos < 0) lines.push("你有空單：這是逆勢，停損到了就認，別凹單。");
    else if (info.isBurst)
      lines.push("想進場可以小量試單，或等回測壓力不破再買，停損放壓力下方，先算風報比。");
    else lines.push("量沒跟上，突破力道待確認，先觀察下一根量有沒有放大，別急著追。");
    lines.push(levelText + "。", disclaimer);
    return {
      mood: info.isBurst ? "happy" : "serious",
      headline: info.isBurst
        ? "帶量收盤站上壓力，突破定義成立。"
        : "收盤站上壓力，但量還沒跟上，先別急。",
      lines,
    };
  }

  if (hasBreakdown) {
    lines.push(`${volText}${info.isBurst ? "（爆量）" : ""}，${rangeText}。`);
    if (pos > 0) lines.push("你有多單：跌破支撐是轉弱訊號，紀律出場或減碼，千萬別攤平。");
    else if (pos < 0) lines.push("你有空單：順勢但別在低檔加碼追空，反彈掃到停損很痛。");
    else
      lines.push(
        mode === "intraday"
          ? "想放空要等反彈到原支撐附近再考慮，停損放支撐上方；不想空就抱現金等止跌訊號。"
          : "日K只做多，別急著接刀，等低檔爆量長下影這類止跌訊號出現再說。",
      );
    lines.push(levelText + "。", disclaimer);
    return { mood: "warn", headline: "收盤跌破支撐，轉弱訊號出現。", lines };
  }

  if (pos !== 0) {
    const long = pos > 0;
    const unreal = Math.round((close - state.avgPrice) * pos * 1000);
    const stopDist =
      state.stopPrice !== null ? (Math.abs(close - state.stopPrice) / close) * 100 : null;
    lines.push(
      `均價 ${fmtP(state.avgPrice)}，未實現${unreal >= 0 ? "獲利" : "虧損"} NT$${fmt(Math.abs(unreal))}；${state.stopPrice !== null ? `停損 ${fmtP(state.stopPrice)}（距收盤 ${stopDist !== null ? stopDist.toFixed(1) + "%" : "—"}）` : "不設停損抱波段，出場靠自己喊停"}。`,
    );
    if (long && resDist !== null && resDist <= 1)
      lines.push(`快碰到壓力 ${fmtP(info.resistance?.price ?? 0)} 了，先想好：減碼落袋，還是帶量突破就抱。`);
    else if (long && supDist !== null && supDist <= 1)
      lines.push(`價格貼近支撐 ${fmtP(info.support?.price ?? 0)}，守住就抱，收盤跌破就照紀律走。`);
    else if (!long && supDist !== null && supDist <= 1)
      lines.push(`快碰到支撐 ${fmtP(info.support?.price ?? 0)}，空單想好要不要先回補一部分。`);
    else if (!long && resDist !== null && resDist <= 1)
      lines.push(`價格貼近壓力 ${fmtP(info.resistance?.price ?? 0)}，守住壓力對空單有利，站上就照停損走。`);
    else lines.push(`${rangeText}，${volText}，目前沒有新的警訊或突破訊號。`);
    if (mode === "intraday" && barsLeft <= 6)
      lines.push(`只剩 ${barsLeft} 根就13:25強制平倉，先想好出場，別等被強制。`);
    lines.push(levelText + "。", disclaimer);
    return {
      mood: unreal >= 0 ? "happy" : "serious",
      headline: `持有${long ? "多" : "空"}單 ${Math.abs(pos)} 張，${state.stopPrice === null ? (unreal >= 0 ? "目前是賺的，抱波段別亂跑" : "目前是虧的，記得自己喊停") : unreal >= 0 ? "目前是賺的，守好停損" : "目前是虧的，停損紀律最重要"}。`,
      lines,
    };
  }

  // 空手
  let mood: Secretary["mood"] = "calm";
  let headline = "目前沒有明確訊號，抱現金也是操作。";
  if (supDist !== null && supDist <= 1.5 && info.support) {
    mood = "serious";
    headline = `價格貼近支撐 ${fmtP(info.support.price)}，支撐反彈的候選位置。`;
    lines.push(
      `距支撐只有 ${supDist.toFixed(1)}%。想試單就把停損放支撐下方，並先算到壓力的空間夠不夠風報比1.5倍。`,
    );
  } else if (resDist !== null && resDist <= 1 && info.resistance) {
    mood = "serious";
    headline = `貼近壓力 ${fmtP(info.resistance.price)} 但還沒突破，先別偷跑。`;
    lines.push("等帶量收盤站上壓力（量達均量2倍）才算突破定義成立，沒站上就先看戲。");
  } else if (info.rangePos >= 0.8) {
    mood = "warn";
    headline = `高檔區（區間 ${Math.round(info.rangePos * 100)}%），追買風險偏高。`;
    lines.push("高檔常見警訊是爆量長上影，現在還沒出現，但這個位置進場停損很難放，等回測比較划算。");
  } else if (info.rangePos <= 0.2) {
    mood = "serious";
    headline = `低檔區（區間 ${Math.round(info.rangePos * 100)}%），別急著接，也別追空。`;
    lines.push("等止跌訊號：例如低檔爆量、長下影線，或收盤站回支撐上方，再考慮進場。");
  } else if (info.isBurst) {
    mood = "serious";
    headline = `爆量了（${volText}），但方向訊號還沒成立。`;
    lines.push("爆量要看收盤站哪邊：站上壓力是突破，跌破支撐是轉弱，兩邊都沒碰就先觀察。");
  } else {
    lines.push(`${rangeText}，${volText}，支撐壓力都還有一段距離。`);
    lines.push("等價格到支撐附近、或帶量突破壓力，訊號成立再下單，理由才對得上圖。");
  }
  if (mode === "intraday" && barsLeft <= 6)
    lines.push(`只剩 ${barsLeft} 根就收盤，這時候開新倉時間太短，抱現金收尾也可以。`);
  lines.push(levelText + "。", disclaimer);
  return { mood, headline, lines };
}

// ---------- response schemas ----------
const candleSchema = z.object({
  day: z.number(),
  indexInDay: z.number(),
  time: z.string(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number(),
});
const levelSchema = z.object({ price: z.number(), touches: z.number() });
const fillSchema = z.object({
  barIndex: z.number(),
  time: z.string(),
  side: z.enum(["buy", "sell"]),
  lots: z.number(),
  price: z.number(),
  fee: z.number(),
  tax: z.number(),
  kind: z.string(),
});
const reviewSchema = z.object({
  scoreEntry: z.number(),
  scoreStop: z.number(),
  scoreRR: z.number(),
  scoreExit: z.number(),
  scoreTotal: z.number(),
  grade: z.string(),
  result: z.string(),
  reasonText: z.string(),
  didRight: z.array(z.string()),
  didWrong: z.array(z.string()),
  nextTime: z.array(z.string()),
  mistakes: z.array(z.string()),
  errorTags: z.array(z.string()),
});
const episodeSchema = z.object({
  id: z.number(),
  direction: z.number(),
  reason: z.string(),
  emotion: z.string(),
  stopPrice: z.number().nullable(),
  decisionClose: z.number(),
  snapshot: z.object({
    barIndex: z.number(),
    close: z.number(),
    support: z.number().nullable(),
    resistance: z.number().nullable(),
    volumeRatio: z.number().nullable(),
    isBurst: z.boolean(),
    rangePos: z.number(),
    longUpper: z.boolean(),
    alerts: z.array(z.string()),
  }),
  entries: z.array(fillSchema),
  exits: z.array(fillSchema),
  lotsOpen: z.number(),
  lotsTotal: z.number(),
  cashflow: z.number(),
  fees: z.number(),
  tax: z.number(),
  firstFillBar: z.number(),
  closedBar: z.number().nullable(),
  exitKind: z.string().nullable(),
  review: reviewSchema.nullable(),
});

const settingsSchema = z.object({
  cost: z.object({
    feeRatePct: z.number().min(0).max(1),
    feeDiscount: z.number().min(0.05).max(1),
    taxPct: z.number().min(0).max(2),
    dayTradeTaxPct: z.number().min(0).max(2),
    slippagePct: z.number().min(0).max(2),
  }),
  risk: z.object({
    stopMode: z.enum(["manual", "fixedPct", "atr", "trailing"]),
    fixedStopPct: z.number().min(0.1).max(30),
    atrMult: z.number().min(0.5).max(6),
    trailingPct: z.number().min(0.5).max(30),
    takeProfitPct: z.number().min(0).max(100),
    maxRiskPct: z.number().min(0).max(20),
    dailyLossLimitPct: z.number().min(0).max(30),
    maxPositionPct: z.number().min(5).max(100),
  }),
});

const gameStateSchema = z.object({
  gameId: z.number(),
  mode: z.enum(["intraday", "swing", "real"]),
  barsPerDay: z.number(),
  totalBars: z.number(),
  initialRevealed: z.number(),
  revealed: z.number(),
  todayRevealed: z.number(),
  playRevealed: z.number(),
  playTotal: z.number(),
  finished: z.boolean(),
  patternLabel: z.string().nullable(),
  // 真實歷史模式：局中隱藏股票名稱、代號與真實日期（K線時間遮成
  // D1、D2…），結束結算才公布「某年某月的某某股票（代號）」與
  // sourceDetail（完整日期範圍）。
  sourceLabel: z.string().nullable(),
  sourceDetail: z.string().nullable(),
  challengeTitle: z.string().nullable(),
  blindMode: z.boolean(),
  // 引導關（1–3，null = 一般局）與波段開放放空（引導第 3 局）。
  guidedRound: z.number().nullable(),
  allowShort: z.boolean(),
  // 練習行情包名稱（批次 B 商店；null = 一般局）。練習局不計入
  // 排行榜、戰績、經驗與 K錢。
  practicePack: z.string().nullable(),
  // 本局 K錢結算明細（未結束為 null；舊局結束於 v1.1 前也為 null）。
  kmoneyDetail: z
    .object({
      lines: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          amount: z.number(),
          fullAmount: z.number(),
          countsToCap: z.boolean(),
          note: z.string().nullable(),
        }),
      ),
      missed: z.array(
        z.object({ key: z.string(), label: z.string(), reason: z.string() }),
      ),
      total: z.number(),
      balanceAfter: z.number(),
      todayEarned: z.number(),
      dailyCap: z.number(),
      capped: z.boolean(),
      reviewClaimable: z.boolean(),
      reviewClaimed: z.boolean(),
      reviewAmount: z.number(),
      antiFarmPassed: z.boolean(),
      settledDate: z.string(),
      streakSaveUsed: z.boolean(),
    })
    .nullable(),
  dataWarning: z.string().nullable(),
  settings: settingsSchema,
  takeProfitPrice: z.number().nullable(),
  circuitBroken: z.boolean(),
  dayStartEquity: z.number(),
  dayPnl: z.number(),
  benchmarkCurve: z.array(z.number()).nullable(),
  // AI秘書（西瓜分析師）：只依已出現K線與規格定義的建議。
  secretary: z.object({
    mood: z.enum(["calm", "warn", "happy", "serious"]),
    headline: z.string(),
    lines: z.array(z.string()),
  }),
  candles: z.array(candleSchema),
  cash: z.number(),
  equity: z.number(),
  positionLots: z.number(),
  avgPrice: z.number(),
  stopPrice: z.number().nullable(),
  unrealizedPnl: z.number(),
  realizedPnl: z.number(),
  feeDiscount: z.number(),
  pending: z
    .object({
      kind: z.string(),
      lots: z.number(),
      stopPrice: z.number().nullable(),
      reason: z.string().nullable(),
      emotion: z.string().nullable(),
    })
    .nullable(),
  signals: z.object({
    support: levelSchema.nullable(),
    resistance: levelSchema.nullable(),
    supports: z.array(levelSchema),
    resistances: z.array(levelSchema),
    volumeRatio: z.number().nullable(),
    isBurst: z.boolean(),
    rangePos: z.number(),
    longUpper: z.boolean(),
    longLower: z.boolean(),
    alerts: z.array(z.string()),
    burstIndices: z.array(z.number()),
  }),
  episodes: z.array(episodeSchema),
  events: z.array(
    z.object({
      seq: z.number(),
      barIndex: z.number(),
      type: z.string(),
      text: z.string(),
      tone: z.enum(["good", "bad", "info"]),
    }),
  ),
  equityCurve: z.array(z.number()),
  summary: z.object({
    trades: z.number(),
    wins: z.number(),
    winRate: z.number().nullable(),
    avgWin: z.number().nullable(),
    avgLoss: z.number().nullable(),
    payoffRatio: z.number().nullable(),
    totalPnl: z.number(),
    feesTax: z.number(),
    maxDrawdown: z.number(),
    maxDrawdownPct: z.number(),
    topMistakes: z.array(z.object({ tag: z.string(), count: z.number() })),
    avgScore: z.number().nullable(),
    grade: z.string(),
    xpEarned: z.number(),
    returnPct: z.number(),
    annualizedReturnPct: z.number().nullable(),
    sharpe: z.number().nullable(),
    expectancy: z.number().nullable(),
    avgHoldBars: z.number().nullable(),
    avgHoldDays: z.number().nullable(),
    benchmarkLabel: z.string(),
    benchmarkReturnPct: z.number().nullable(),
    excessReturnPct: z.number().nullable(),
    monthlyReturns: z.array(z.object({ label: z.string(), returnPct: z.number() })),
    drawdownCurve: z.array(z.number()),
  }),
});
type GameState = z.infer<typeof gameStateSchema>;

function toState(row: typeof schema.games.$inferSelect, state: TradeState): GameState {
  const mode = row.mode as Mode;
  const cfg = MODE_CFG[mode];
  const all = JSON.parse(row.candlesJson) as Candle[];
  const revealed = Math.min(row.revealed, cfg.total);
  const finished = revealed >= cfg.total;
  const candles = all.slice(0, revealed);
  const lastClose = candles[candles.length - 1]?.close ?? 0;
  const equity = equityAt(state, lastClose);
  const info = signalInfo(candles);
  const realMeta = mode === "real" ? parseRealPattern(row.pattern) : null;
  // 真實歷史局中遮蔽：股票身分與真實日期都不送前端，結算才公布。
  const hideReal = mode === "real" && !finished;
  const shownCandles = hideReal ? candles.map((c, i) => ({ ...c, time: `D${i + 1}` })) : candles;
  const maskFill = (f: Fill): Fill => (hideReal ? { ...f, time: `D${f.barIndex + 1}` } : f);
  // 對照組：真實歷史結算後用同期間 0050 買進持有（還原權息）；
  // 模擬模式用本標的買進持有。真實歷史局中不給，避免由曲線猜出期間。
  let benchmarkCurve: number[] | null = null;
  let benchmarkLabel = "0050 買進持有";
  if (mode === "real" && finished) {
    const bench = benchmark0050();
    const startCandle = all[cfg.initial - 1];
    const startDate = startCandle ? Number(startCandle.time.replaceAll("/", "")) : 0;
    const base = bench.get(startDate) ?? null;
    if (base && base > 0) {
      benchmarkCurve = [CAPITAL];
      let lastBench = base;
      for (let i = cfg.initial; i < revealed; i++) {
        const c = all[i];
        const d = c ? Number(c.time.replaceAll("/", "")) : 0;
        lastBench = bench.get(d) ?? lastBench;
        benchmarkCurve.push(Math.round(CAPITAL * (lastBench / base)));
      }
    }
  } else if (mode !== "real") {
    benchmarkLabel = "本標的買進持有";
    const base = all[cfg.initial - 1]?.close ?? 0;
    if (base > 0) {
      benchmarkCurve = [CAPITAL];
      for (let i = cfg.initial; i < revealed; i++) {
        benchmarkCurve.push(Math.round(CAPITAL * ((all[i]?.close ?? base) / base)));
      }
    }
  }
  return {
    gameId: row.id,
    mode,
    barsPerDay: BARS_PER_DAY,
    totalBars: cfg.total,
    initialRevealed: cfg.initial,
    revealed,
    todayRevealed: mode === "intraday" ? Math.max(0, revealed - BARS_PER_DAY) : 0,
    playRevealed: Math.max(0, revealed - cfg.initial),
    playTotal: cfg.total - cfg.initial,
    finished,
    patternLabel: finished
      ? realMeta
        ? realMeta.label
        : (PATTERNS.find(
            (p) => p.key === (practicePackOf(row.pattern)?.pattern ?? row.pattern),
          )?.label ?? row.pattern)
      : null,
    sourceLabel: realMeta && finished ? `${realMeta.label}（${realMeta.code}）` : null,
    sourceDetail:
      realMeta && finished
        ? `${realMeta.name}（${realMeta.code}）真實日K ${fmtDate(realMeta.startDate)}–${fmtDate(realMeta.endDate)}（還原權息價）`
        : null,
    challengeTitle: realMeta?.challengeTitle ?? null,
    blindMode: mode === "real" && !finished,
    guidedRound: state.guidedRound,
    allowShort: state.allowShort,
    practicePack: practicePackOf(row.pattern)?.name ?? null,
    kmoneyDetail: finished ? state.kmoneyDetail : null,
    dataWarning: isPracticeGame(row.pattern)
      ? "練習行情包：專練這個盤型，不計入排行榜、戰績、經驗與 K錢，放心試。"
      : mode === "intraday"
        ? "僅供參考：當沖為模擬5分K，非真實歷史分K資料，練的是紀律與位置判斷。"
        : mode === "real"
          ? "真實歷史使用還原權息股價計算報酬，與當時實際成交價不同。"
          : null,
    settings: state.settings,
    takeProfitPrice: state.takeProfitPrice,
    circuitBroken: state.circuitBroken,
    dayStartEquity: Math.round(state.dayStartEquity),
    dayPnl: Math.round(equity - state.dayStartEquity),
    benchmarkCurve,
    secretary: secretaryAdvice(mode, info, state, finished, cfg.total - revealed),
    candles: shownCandles,
    cash: Math.round(state.cash),
    equity: Math.round(equity),
    positionLots: state.positionLots,
    avgPrice: state.avgPrice,
    stopPrice: state.stopPrice,
    unrealizedPnl:
      state.positionLots !== 0 ? Math.round((lastClose - state.avgPrice) * state.positionLots * 1000) : 0,
    realizedPnl: Math.round(state.realizedPnl),
    feeDiscount: state.feeDiscount,
    pending: state.pending
      ? {
          kind: state.pending.kind,
          lots: state.pending.lots,
          stopPrice: state.pending.stopPrice,
          reason: state.pending.reason,
          emotion: state.pending.emotion,
        }
      : null,
    signals: {
      support: info.support,
      resistance: info.resistance,
      supports: info.supports,
      resistances: info.resistances,
      volumeRatio: info.volumeRatio,
      isBurst: info.isBurst,
      rangePos: info.rangePos,
      longUpper: info.longUpper,
      longLower: info.longLower,
      alerts: info.alerts,
      burstIndices: burstIndices(candles),
    },
    episodes: state.episodes.map((e) => ({
      id: e.id,
      direction: e.direction,
      reason: e.reason,
      emotion: e.emotion,
      stopPrice: e.stopPrice,
      decisionClose: e.decisionClose,
      snapshot: e.snapshot,
      entries: e.entries.map(maskFill),
      exits: e.exits.map(maskFill),
      lotsOpen: e.lotsOpen,
      lotsTotal: e.lotsTotal,
      cashflow: Math.round(e.cashflow),
      fees: e.fees,
      tax: e.tax,
      firstFillBar: e.firstFillBar,
      closedBar: e.closedBar,
      exitKind: e.exitKind,
      review: e.review,
    })),
    events: state.events.slice(-60),
    equityCurve: state.equityCurve.map((v) => Math.round(v)),
    summary: buildSummary(state, equity, finished, mode, candles, benchmarkCurve, benchmarkLabel),
  };
}

async function loadGame(ctx: Ctx, gameId: number) {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select().from(schema.games).where(eq(schema.games.id, gameId)).limit(1);
  if (!row) throw new Error("找不到這一局，請開新局");
  // 每一局只屬於開局的玩家（舊局 player_key 為 null，算主人的）：
  // 分享給朋友一起上榜，不代表能讀或動別人的局，戰績也不能被別人改。
  if (gamePlayerKey(row) !== playerOf(ctx).key) {
    throw new Error("這是別人的局，請開自己的新局");
  }
  const candles = JSON.parse(row.candlesJson) as Candle[];
  const state = parseState(row.stateJson);
  return { db, row, candles, state };
}

async function saveGame(
  ctx: Ctx,
  row: typeof schema.games.$inferSelect,
  revealed: number,
  state: TradeState,
): Promise<GameState> {
  const cfg = MODE_CFG[row.mode as Mode];
  const finished = revealed >= cfg.total ? 1 : 0;
  // 本局剛結束：結算 K錢（紀律/學習獎勵，與賺賠無關），明細存進
  // state 供結算頁顯示。K錢結算失敗不擋本局結算，但會留下事件。
  if (finished && !row.finished && !state.kmoneyDetail) {
    try {
      state.kmoneyDetail = await awardKmoneyForGame(ctx, row, state);
    } catch {
      pushEvent(state, revealed - 1, "kmoney", "K錢結算暫時失敗，餘額未異動，請稍後重新整理確認", "info");
    }
  }
  const db = ctx.db<typeof schema>();
  const [updated] = await db
    .update(schema.games)
    .set({
      revealed,
      stateJson: JSON.stringify(state),
      finished,
      finishedAt: finished && !row.finishedAt ? new Date() : row.finishedAt,
    })
    .where(eq(schema.games.id, row.id))
    .returning();
  if (!updated) throw new Error("存檔失敗，請再試一次");
  // 一局結束會改變個人戰績與排行榜，讓其他人的畫面一起更新。
  if (finished && !row.finished) ctx.invalidateQueries();
  return toState(updated, state);
}

const TITLES = [
  "新手操盤手",
  "見習操盤手",
  "紀律學徒",
  "裸K行者",
  "盤感獵手",
  "停損大師",
  "市場忍者",
  "傳奇操盤手",
];

// ---------- 個人資料與排行榜 ----------
// 玩家身分只認伺服器驗證過的 ctx.viewer，不收前端傳的人名：
// 主人 = "owner"、分享連結訪客 = "guest"、被分享的朋友 = "peer:<museId>"。
// 沒有 viewer（主人自己的 Muse 代呼叫等）視為主人。
// 個人資料與排行榜的數字一律由已完成局即時加總，不另外存一份會漂移的戰績。
const AVATARS = [
  "amber",
  "red",
  "green",
  "blue",
  "purple",
  "pink",
  "teal",
  "orange",
  "indigo",
  "slate",
] as const;
type AvatarKey = (typeof AVATARS)[number];

// 自訂頭像圖示（initial = 暱稱首字）與外框；有上傳照片時照片優先。
const AVATAR_ICONS = [
  "initial",
  "candle",
  "rocket",
  "cat",
  "crown",
  "flame",
  "trophy",
  "gem",
  "target",
  "shield",
  "coins",
  "piggy",
  "swords",
  "ghost",
  "cherry",
  "turtle",
  "rabbit",
] as const;
type AvatarIconKey = (typeof AVATAR_ICONS)[number];

const AVATAR_FRAMES = [
  "none",
  "duo",
  "slate",
  "silver",
  "emerald",
  "sapphire",
  "gold",
  "rainbow",
  "flame",
  "galaxy",
  // K錢商店專屬款（批次 B，外觀素材包 id，購買解鎖）
  "FRAME_BASIC_01",
  "FRAME_RARE_01",
  "FRAME_EPIC_01",
  "FRAME_LEGEND_01",
] as const;
type AvatarFrameKey = (typeof AVATAR_FRAMES)[number];

// 頭像框稀有度分級：普通 → 稀有 → 史詩 → 傳奇 → 神話，
// 依等級或成就解鎖（伺服器在 updateProfile 驗證，不能繞過前端硬選）。
type FrameRarity = "common" | "rare" | "epic" | "legendary" | "mythic";
interface FrameUnlock {
  rarity: FrameRarity;
  level?: number;
  achievement?: string;
  condition: string;
}
const FRAME_UNLOCKS: Record<AvatarFrameKey, FrameUnlock> = {
  none: { rarity: "common", condition: "一開始就有" },
  duo: { rarity: "common", level: 2, condition: "等級 Lv.2 解鎖" },
  slate: { rarity: "common", level: 2, condition: "等級 Lv.2 解鎖" },
  silver: { rarity: "rare", level: 3, condition: "等級 Lv.3 解鎖" },
  emerald: { rarity: "rare", level: 4, condition: "等級 Lv.4 解鎖" },
  sapphire: {
    rarity: "rare",
    achievement: "all-modes",
    condition: "成就「三棲玩家」解鎖（當沖/波段/真實歷史都完成過）",
  },
  gold: { rarity: "epic", level: 5, condition: "等級 Lv.5 解鎖" },
  rainbow: { rarity: "epic", level: 7, condition: "等級 Lv.7 解鎖" },
  flame: {
    rarity: "legendary",
    achievement: "huge-win",
    condition: "成就「封神一局」解鎖（單局獲利 NT$150,000 以上）",
  },
  galaxy: {
    rarity: "mythic",
    achievement: "rich",
    condition: "成就「百萬獲利」解鎖（跨局總獲利 NT$1,000,000 以上）",
  },
  // 商店專屬款：condition 顯示購買方式，解鎖看 ownedItems。
  FRAME_BASIC_01: { rarity: "common", condition: "K錢商店購買（100 K錢）" },
  FRAME_RARE_01: { rarity: "rare", condition: "K錢商店購買（300 K錢）" },
  FRAME_EPIC_01: { rarity: "epic", condition: "K錢商店購買（800 K錢）" },
  FRAME_LEGEND_01: { rarity: "legendary", condition: "K錢商店購買（2,000 K錢）" },
};

// 商店頭像框的 visual key 集合（判斷是否商店款）。
const SHOP_FRAME_KEYS: Set<string> = new Set(
  DATA.shop.items.filter((i) => i.slot === "frame").map((i) => i.visual),
);

function frameUnlocked(
  frame: AvatarFrameKey,
  level: number,
  unlockedAchievements: Set<string>,
  ownedShopFrames?: Set<string>,
): boolean {
  if (SHOP_FRAME_KEYS.has(frame)) return ownedShopFrames?.has(frame) ?? false;
  const rule = FRAME_UNLOCKS[frame];
  if (rule.level !== undefined && level < rule.level) return false;
  if (rule.achievement !== undefined && !unlockedAchievements.has(rule.achievement))
    return false;
  return true;
}

// 稱號櫃：可裝備在暱稱旁的稱號，稀有度同頭像框五級。
// 解鎖靠成就、等級、累計費稅或目前名次（全部時間累計損益排名）；
// 伺服器在 updateProfile 驗證，不能繞過前端硬選。
// 名次稱號是「目前持有」型：掉出名次暫時不顯示，回到名次自動恢復，
// 裝備紀錄不清除。等級稱謂（新手操盤手…）是另一回事，照舊顯示。
const PLAYER_TITLE_IDS = [
  "rookie",
  "first-win",
  "ten-games",
  "all-modes",
  "discipline",
  "streak-3",
  "in-profit",
  "fee-king",
  "big-win",
  "streak-5",
  "survivor",
  "fifty-games",
  "near-perfect",
  "rank-top10",
  "level-7",
  "huge-win",
  "rank-top3",
  "rank-1",
  "million",
  "level-8",
  // K錢商店稱號（批次 B，外觀素材包 id，購買解鎖）
  "TITLE_01",
  "TITLE_02",
  "TITLE_03",
  "TITLE_04",
  "TITLE_05",
  "TITLE_06",
] as const;
type PlayerTitleId = (typeof PLAYER_TITLE_IDS)[number];

interface TitleContext {
  stats: PlayerStats;
  level: number;
  // 全部時間累計損益名次；還沒完成任何局為 null。
  rank: number | null;
  achievements: Set<string>;
  // 已購買的商店稱號 id（批次 B）。
  ownedShopTitles: Set<string>;
}
interface PlayerTitleDef {
  id: PlayerTitleId;
  label: string;
  rarity: FrameRarity;
  condition: string;
  unlocked: (c: TitleContext) => boolean;
}
const PLAYER_TITLES: PlayerTitleDef[] = [
  { id: "rookie", label: "裸K新手", rarity: "common", condition: "一開始就有", unlocked: () => true },
  { id: "first-win", label: "首勝獵手", rarity: "common", condition: "成就「首勝」：單局獲利結束", unlocked: (c) => c.achievements.has("first-win") },
  { id: "ten-games", label: "盤感漸入佳境", rarity: "rare", condition: "成就「十局老手」：累計完成 10 局", unlocked: (c) => c.achievements.has("games-10") },
  { id: "all-modes", label: "三棲操盤手", rarity: "rare", condition: "成就「三棲玩家」：三種模式都完成過", unlocked: (c) => c.achievements.has("all-modes") },
  { id: "discipline", label: "停損守門員", rarity: "rare", condition: "成就「紀律模範」：至少 5 筆、平均檢討 80 分以上", unlocked: (c) => c.achievements.has("discipline") },
  { id: "streak-3", label: "三連勝之火", rarity: "rare", condition: "成就「三連勝」：連續 3 局獲利", unlocked: (c) => c.achievements.has("streak-3") },
  { id: "in-profit", label: "累計翻正者", rarity: "rare", condition: "成就「累計翻正」：跨局累計總損益為正", unlocked: (c) => c.achievements.has("in-profit") },
  { id: "fee-king", label: "手續費大戶", rarity: "rare", condition: "累計手續費＋稅達 NT$10,000", unlocked: (c) => c.stats.totalFeesTax >= 10_000 },
  { id: "big-win", label: "大賺一局高手", rarity: "epic", condition: "成就「大賺一局」：單局獲利 NT$50,000 以上", unlocked: (c) => c.achievements.has("big-win") },
  { id: "streak-5", label: "五連勝烈焰", rarity: "epic", condition: "成就「五連勝」：連續 5 局獲利", unlocked: (c) => c.achievements.has("streak-5") },
  { id: "survivor", label: "極端行情生還者", rarity: "epic", condition: "成就「極端行情生還者」：曾完成 1 局歷史挑戰（挑戰入口已移除，舊玩家保留）", unlocked: (c) => c.achievements.has("challenge") },
  { id: "fifty-games", label: "五十局磨練者", rarity: "epic", condition: "成就「五十局磨練」：累計完成 50 局", unlocked: (c) => c.achievements.has("games-50") },
  { id: "near-perfect", label: "近乎滿分者", rarity: "epic", condition: "成就「近乎滿分」：單筆檢討 95 分以上", unlocked: (c) => c.achievements.has("near-perfect") },
  { id: "rank-top10", label: "前十強", rarity: "epic", condition: "目前在排行榜前 10 名（全部時間累計損益）", unlocked: (c) => c.rank !== null && c.rank <= 10 },
  { id: "level-7", label: "老練獵手", rarity: "legendary", condition: "等級 Lv.7 解鎖", unlocked: (c) => c.level >= 7 },
  { id: "huge-win", label: "封神操盤手", rarity: "legendary", condition: "成就「封神一局」：單局獲利 NT$150,000 以上", unlocked: (c) => c.achievements.has("huge-win") },
  { id: "rank-top3", label: "頒獎台常客", rarity: "legendary", condition: "目前在排行榜前 3 名（全部時間累計損益）", unlocked: (c) => c.rank !== null && c.rank <= 3 },
  { id: "rank-1", label: "榜首王者", rarity: "mythic", condition: "目前是排行榜第一名（全部時間累計損益）", unlocked: (c) => c.rank === 1 },
  { id: "million", label: "百萬獲利王", rarity: "mythic", condition: "成就「百萬獲利」：跨局總獲利 NT$1,000,000 以上", unlocked: (c) => c.achievements.has("rich") },
  { id: "level-8", label: "裸K宗師", rarity: "mythic", condition: "等級 Lv.8 解鎖", unlocked: (c) => c.level >= 8 },
  // 商店稱號（批次 B）：購買解鎖，定價普通150/稀有400/史詩800。
  { id: "TITLE_01", label: "初出茅廬", rarity: "common", condition: "K錢商店購買（150 K錢）", unlocked: (c) => c.ownedShopTitles.has("TITLE_01") },
  { id: "TITLE_02", label: "紀律新星", rarity: "common", condition: "K錢商店購買（150 K錢）", unlocked: (c) => c.ownedShopTitles.has("TITLE_02") },
  { id: "TITLE_03", label: "停損學徒", rarity: "rare", condition: "K錢商店購買（400 K錢）", unlocked: (c) => c.ownedShopTitles.has("TITLE_03") },
  { id: "TITLE_04", label: "耐心的獵人", rarity: "rare", condition: "K錢商店購買（400 K錢）", unlocked: (c) => c.ownedShopTitles.has("TITLE_04") },
  { id: "TITLE_05", label: "回撤克星", rarity: "epic", condition: "K錢商店購買（800 K錢）", unlocked: (c) => c.ownedShopTitles.has("TITLE_05") },
  { id: "TITLE_06", label: "裸K信徒", rarity: "epic", condition: "K錢商店購買（800 K錢）", unlocked: (c) => c.ownedShopTitles.has("TITLE_06") },
];

const titleObjectSchema = z.object({
  id: z.enum(PLAYER_TITLE_IDS),
  label: z.string(),
  rarity: z.enum(["common", "rare", "epic", "legendary", "mythic"]),
});

// 裝備中且目前仍符合條件才顯示（名次稱號掉名次時回 null，紀錄保留）。
function equippedTitleOf(
  storedId: string | null | undefined,
  ctx: TitleContext,
): z.infer<typeof titleObjectSchema> | null {
  const def = PLAYER_TITLES.find((t) => t.id === storedId);
  if (!def || !def.unlocked(ctx)) return null;
  return { id: def.id, label: def.label, rarity: def.rarity };
}

function titleUnlocksOf(ctx: TitleContext, storedId: string | null | undefined) {
  return PLAYER_TITLES.map((t) => ({
    id: t.id,
    label: t.label,
    rarity: t.rarity,
    unlocked: t.unlocked(ctx),
    condition: t.condition,
    equipped: storedId === t.id,
  }));
}

// 對外公開的玩家 ID：player_key 的雜湊，不洩漏 peer 的 museId，
// 排行榜點開個人資料時用它查人（伺服器掃描候選 key 比對雜湊）。
function publicPlayerId(playerKey: string): string {
  const hash = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < playerKey.length; i++) {
      h ^= playerKey.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  };
  return `p${hash(0x811c9dc5)}${hash(0x9e3779b1)}`;
}

interface AvatarDisplay {
  avatar: AvatarKey;
  avatarIcon: AvatarIconKey;
  avatarFrame: AvatarFrameKey;
  avatarBlobKey: string | null;
}

function avatarDisplayOf(
  player: typeof schema.players.$inferSelect | undefined,
): AvatarDisplay {
  return {
    avatar: (AVATARS.includes(player?.avatar as AvatarKey)
      ? player?.avatar
      : "amber") as AvatarKey,
    avatarIcon: (AVATAR_ICONS.includes(player?.avatarIcon as AvatarIconKey)
      ? player?.avatarIcon
      : "initial") as AvatarIconKey,
    avatarFrame: (AVATAR_FRAMES.includes(player?.avatarFrame as AvatarFrameKey)
      ? player?.avatarFrame
      : "none") as AvatarFrameKey,
    avatarBlobKey: player?.avatarBlobKey ?? null,
  };
}

async function avatarImageUrlOf(
  ctx: Ctx,
  blobKey: string | null,
): Promise<string | null> {
  if (!blobKey) return null;
  try {
    return await ctx.blobs.getUrl(blobKey);
  } catch {
    return null;
  }
}

interface PlayerIdentity {
  key: string;
  defaultNickname: string;
}

function playerOf(ctx: Ctx): PlayerIdentity {
  const viewer = ctx.viewer;
  if (viewer?.source === "peer") {
    return { key: `peer:${viewer.museId}`, defaultNickname: viewer.name?.trim() || "朋友玩家" };
  }
  if (viewer?.source === "local" && viewer.onBehalfOf) {
    return {
      key: `peer:${viewer.onBehalfOf.museId}`,
      defaultNickname: viewer.onBehalfOf.name?.trim() || "朋友玩家",
    };
  }
  if (viewer?.source === "cloudflare" && !viewer.isOwner) {
    return { key: "guest", defaultNickname: "訪客玩家" };
  }
  return { key: "owner", defaultNickname: "主人玩家" };
}

// 公開連結訪客沒有可驗證的個人身分，不能讓所有訪客共用一個玩家紀錄：
// 訪客只能看排行榜與自己的空個人頁，開局與改資料要登入（用自己的
// Muse 打開空間，成為 peer 玩家）才行。
function isGuestViewer(ctx: Ctx): boolean {
  return ctx.viewer?.source === "cloudflare" && !ctx.viewer.isOwner;
}

const GUEST_MESSAGE =
  "訪客模式只能看排行榜；用你自己的 Muse 打開這個空間，就能用自己的名字開局上榜。";

// 舊局沒有 player_key，算主人的。
function gamePlayerKey(row: typeof schema.games.$inferSelect): string {
  return row.playerKey ?? "owner";
}

async function ensurePlayer(ctx: Ctx, identity: PlayerIdentity) {
  const db = ctx.db<typeof schema>();
  const [existing] = await db
    .select()
    .from(schema.players)
    .where(eq(schema.players.playerKey, identity.key))
    .limit(1);
  if (existing) return existing;
  const [created] = await db
    .insert(schema.players)
    .values({ playerKey: identity.key, nickname: identity.defaultNickname })
    .returning();
  return created ?? null;
}

function levelOf(totalXp: number): { level: number; title: string; xpInLevel: number; xpForNext: number } {
  // Level thresholds: cumulative XP for level L is 150*(L-1)^2
  let level = 1;
  while (150 * level * level <= totalXp) level += 1;
  const curBase = 150 * (level - 1) * (level - 1);
  const nextBase = 150 * level * level;
  return {
    level,
    title: TITLES[Math.min(level - 1, TITLES.length - 1)] ?? "傳奇操盤手",
    xpInLevel: totalXp - curBase,
    xpForNext: nextBase - curBase,
  };
}

interface GameResult {
  gameId: number;
  mode: Mode;
  label: string; // 結算後公布的盤型 / 真實歷史標籤
  challengeTitle: string | null;
  pnl: number;
  returnPct: number;
  trades: number;
  avgScore: number | null;
  finishedAtMs: number;
}

interface PlayerStats {
  gamesFinished: number;
  gamesWon: number;
  totalXp: number;
  totalTrades: number;
  tradeWins: number;
  avgScore: number | null;
  bestScore: number | null;
  totalProfit: number;
  totalLoss: number;
  totalPnl: number;
  bestGamePnl: number | null;
  worstGamePnl: number | null;
  bestTradePnl: number | null;
  currentStreak: number; // 正數連勝、負數連敗（以局計，0 = 還沒打完任何局或上一局損益為 0）
  maxWinStreak: number;
  recentForm: ("W" | "L" | "D")[]; // 最近 5 局，舊到新
  byMode: Record<Mode, { games: number; pnl: number }>;
  challengeGames: number;
  totalFeesTax: number;
  results: GameResult[]; // 舊到新
}

function gameLabel(row: typeof schema.games.$inferSelect): { label: string; challengeTitle: string | null } {
  const pack = practicePackOf(row.pattern);
  if (pack) return { label: `${pack.name}（練習）`, challengeTitle: null };
  if (row.mode === "real") {
    const meta = parseRealPattern(row.pattern);
    return { label: meta?.label ?? "真實歷史", challengeTitle: meta?.challengeTitle ?? null };
  }
  return {
    label: PATTERNS.find((p) => p.key === row.pattern)?.label ?? row.pattern,
    challengeTitle: null,
  };
}

// 只吃已完成局。單局損益 = 已平倉交易 cashflow 加總（含費稅），
// 與跨局累計同一套算法，排行榜和個人頁永遠對得起來。
function statsOfGames(rows: (typeof schema.games.$inferSelect)[]): PlayerStats {
  const sorted = [...rows].sort((a, b) => {
    const ta = (a.finishedAt ?? a.createdAt).getTime();
    const tb = (b.finishedAt ?? b.createdAt).getTime();
    return ta - tb || a.id - b.id;
  });
  const stats: PlayerStats = {
    gamesFinished: 0,
    gamesWon: 0,
    totalXp: 0,
    totalTrades: 0,
    tradeWins: 0,
    avgScore: null,
    bestScore: null,
    totalProfit: 0,
    totalLoss: 0,
    totalPnl: 0,
    bestGamePnl: null,
    worstGamePnl: null,
    bestTradePnl: null,
    currentStreak: 0,
    maxWinStreak: 0,
    recentForm: [],
    byMode: {
      intraday: { games: 0, pnl: 0 },
      swing: { games: 0, pnl: 0 },
      real: { games: 0, pnl: 0 },
    },
    challengeGames: 0,
    totalFeesTax: 0,
    results: [],
  };
  let scoreSum = 0;
  let streak = 0;
  for (const row of sorted) {
    // 練習行情包不計入任何累計（排行榜/戰績/經驗/成就）。
    if (isPracticeGame(row.pattern)) continue;
    const state = parseState(row.stateJson);
    const closed = state.episodes.filter((e) => e.review !== null);
    const scores = closed.map((e) => e.review?.scoreTotal ?? 0);
    let gamePnl = 0;
    for (const e of closed) {
      gamePnl += e.cashflow;
      if (e.cashflow > 0) {
        stats.totalProfit += e.cashflow;
        stats.tradeWins += 1;
      } else if (e.cashflow < 0) {
        stats.totalLoss += -e.cashflow;
      }
      stats.bestTradePnl =
        stats.bestTradePnl === null ? e.cashflow : Math.max(stats.bestTradePnl, e.cashflow);
      stats.totalFeesTax += e.fees + e.tax;
    }
    stats.gamesFinished += 1;
    if (gamePnl > 0) stats.gamesWon += 1;
    stats.totalXp += 50 + scores.reduce((s, v) => s + v, 0);
    stats.totalTrades += scores.length;
    scoreSum += scores.reduce((s, v) => s + v, 0);
    for (const s of scores) {
      stats.bestScore = stats.bestScore === null ? s : Math.max(stats.bestScore, s);
    }
    stats.bestGamePnl = stats.bestGamePnl === null ? gamePnl : Math.max(stats.bestGamePnl, gamePnl);
    stats.worstGamePnl = stats.worstGamePnl === null ? gamePnl : Math.min(stats.worstGamePnl, gamePnl);
    if (gamePnl > 0) streak = streak > 0 ? streak + 1 : 1;
    else if (gamePnl < 0) streak = streak < 0 ? streak - 1 : -1;
    else streak = 0;
    stats.maxWinStreak = Math.max(stats.maxWinStreak, streak);
    const mode = row.mode as Mode;
    stats.byMode[mode].games += 1;
    stats.byMode[mode].pnl += gamePnl;
    const { label, challengeTitle } = gameLabel(row);
    if (challengeTitle) stats.challengeGames += 1;
    stats.results.push({
      gameId: row.id,
      mode,
      label,
      challengeTitle,
      pnl: Math.round(gamePnl),
      returnPct: (gamePnl / CAPITAL) * 100,
      trades: closed.length,
      avgScore: scores.length ? scores.reduce((s, v) => s + v, 0) / scores.length : null,
      finishedAtMs: (row.finishedAt ?? row.createdAt).getTime(),
    });
  }
  stats.currentStreak = streak;
  stats.totalProfit = Math.round(stats.totalProfit);
  stats.totalLoss = Math.round(stats.totalLoss);
  stats.totalPnl = stats.totalProfit - stats.totalLoss;
  stats.bestGamePnl = stats.bestGamePnl === null ? null : Math.round(stats.bestGamePnl);
  stats.worstGamePnl = stats.worstGamePnl === null ? null : Math.round(stats.worstGamePnl);
  stats.bestTradePnl = stats.bestTradePnl === null ? null : Math.round(stats.bestTradePnl);
  stats.totalFeesTax = Math.round(stats.totalFeesTax);
  stats.byMode.intraday.pnl = Math.round(stats.byMode.intraday.pnl);
  stats.byMode.swing.pnl = Math.round(stats.byMode.swing.pnl);
  stats.byMode.real.pnl = Math.round(stats.byMode.real.pnl);
  stats.avgScore = stats.totalTrades > 0 ? scoreSum / stats.totalTrades : null;
  stats.recentForm = stats.results.slice(-5).map((r) => (r.pnl > 0 ? "W" : r.pnl < 0 ? "L" : "D"));
  return stats;
}

interface Achievement {
  id: string;
  label: string;
  desc: string;
  unlocked: boolean;
  progress: string;
}

function achievementsOf(s: PlayerStats): Achievement[] {
  const modesPlayed = (["intraday", "swing", "real"] as Mode[]).filter(
    (m) => s.byMode[m].games > 0,
  ).length;
  const defs: (Omit<Achievement, "unlocked"> & { done: boolean })[] = [
    { id: "first-game", label: "初登板", desc: "完成第 1 局", done: s.gamesFinished >= 1, progress: `${Math.min(s.gamesFinished, 1)}/1 局` },
    { id: "games-10", label: "十局老手", desc: "累計完成 10 局", done: s.gamesFinished >= 10, progress: `${Math.min(s.gamesFinished, 10)}/10 局` },
    { id: "games-50", label: "五十局磨練", desc: "累計完成 50 局", done: s.gamesFinished >= 50, progress: `${Math.min(s.gamesFinished, 50)}/50 局` },
    { id: "first-win", label: "首勝", desc: "單局獲利結束", done: s.gamesWon >= 1, progress: `${Math.min(s.gamesWon, 1)}/1 勝` },
    { id: "big-win", label: "大賺一局", desc: "單局獲利 NT$50,000 以上", done: (s.bestGamePnl ?? 0) >= 50_000, progress: `最佳單局 ${s.bestGamePnl === null ? "—" : `NT$${s.bestGamePnl.toLocaleString("zh-TW")}`}` },
    { id: "huge-win", label: "封神一局", desc: "單局獲利 NT$150,000 以上", done: (s.bestGamePnl ?? 0) >= 150_000, progress: `最佳單局 ${s.bestGamePnl === null ? "—" : `NT$${s.bestGamePnl.toLocaleString("zh-TW")}`}` },
    { id: "streak-3", label: "三連勝", desc: "連續 3 局獲利", done: s.maxWinStreak >= 3, progress: `最長連勝 ${Math.min(s.maxWinStreak, 3)}/3` },
    { id: "streak-5", label: "五連勝", desc: "連續 5 局獲利", done: s.maxWinStreak >= 5, progress: `最長連勝 ${Math.min(s.maxWinStreak, 5)}/5` },
    { id: "discipline", label: "紀律模範", desc: "至少 5 筆交易，平均檢討 80 分以上", done: s.totalTrades >= 5 && (s.avgScore ?? 0) >= 80, progress: `平均檢討 ${s.avgScore === null ? "—" : `${s.avgScore.toFixed(0)} 分`}・${s.totalTrades} 筆` },
    { id: "near-perfect", label: "近乎滿分", desc: "單筆檢討評分 95 分以上", done: (s.bestScore ?? 0) >= 95, progress: `最高檢討 ${s.bestScore === null ? "—" : `${s.bestScore} 分`}` },
    { id: "all-modes", label: "三棲玩家", desc: "當沖、波段、真實歷史都完成過", done: modesPlayed >= 3, progress: `${modesPlayed}/3 種模式` },
    { id: "challenge", label: "極端行情生還者", desc: "曾完成 1 局歷史極端行情挑戰（入口已移除，舊玩家保留）", done: s.challengeGames >= 1, progress: `${Math.min(s.challengeGames, 1)}/1 局挑戰` },
    { id: "in-profit", label: "累計翻正", desc: "跨局累計總損益為正", done: s.totalPnl > 0, progress: `累計 ${s.totalPnl >= 0 ? "+" : "−"}NT$${Math.abs(s.totalPnl).toLocaleString("zh-TW")}` },
    { id: "rich", label: "百萬獲利", desc: "跨局累計總獲利 NT$1,000,000 以上", done: s.totalProfit >= 1_000_000, progress: `總獲利 NT$${s.totalProfit.toLocaleString("zh-TW")}` },
  ];
  return defs.map(({ done, ...rest }) => ({ ...rest, unlocked: done }));
}

// 本週起點：Asia/Taipei 週一 00:00（換算成 UTC 毫秒）。
function taipeiWeekStartMs(now = new Date()): number {
  const TAIPEI_OFFSET = 8 * 60 * 60 * 1000;
  const local = new Date(now.getTime() + TAIPEI_OFFSET);
  const day = local.getUTCDay(); // 0=週日
  const sinceMonday = (day + 6) % 7;
  const mondayLocalMidnight = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate() - sinceMonday,
  );
  return mondayLocalMidnight - TAIPEI_OFFSET;
}

// ══════════ K錢錢包與玩家存檔（v1.1 批次 A）══════════
// 存檔放 players.save_json，餘額放 players.kmoney。載入時
// deepMerge(DEFAULT_SAVE, loaded) 再 migrate()；遷移前把舊存檔
// 備份到 save_backup_json。舊玩家 K錢預設 0，依過往局數一次性
// 補發「早期玩家禮」50；既有頭像框、稱號與戰績完整保留（不動
// players 其他欄位與 games）。
const SAVE_VERSION = 2; // v1 = 無 K錢存檔（save_json 為 {}）；v2 = 本批

interface LedgerEntry {
  time: string; // ISO 時間
  source: string; // 來源代碼，如 discipline_stoploss
  label: string; // 中文說明
  amount: number; // 正 = 入帳，負 = 支出
  balance: number; // 入帳後餘額
}
interface PlayerSave {
  saveVersion: number;
  kmoneyLedger: LedgerEntry[];
  dailyEarned: { date: string; amount: number; rewardedGames: number };
  streak: { days: number; lastDate: string | null; makeupTickets: number };
  ownedItems: string[]; // 商店擁有物品 id（批次 B；便利券不放這裡，看 tickets）
  equipped: Record<string, string>; // 裝備中物品：slot -> 商品 id（nameplate/card/replay）
  bossProgress: Record<string, { stars: number; firstClear: boolean }>; // 批次 C
  tutorialDone: boolean;
  tutorialGiftClaimed: boolean;
  guidedRoundsDone: number; // 已完成引導關數 0–3
  weeklyTasks: { weekKey: string; claimed: string[] };
  purchasedThisWeek: Record<string, number>; // 本週限購紀錄（週一重置）
  claimedAchievements: string[]; // 已領 K錢的成就 id
  earlyGiftClaimed: boolean;
  // 便利券庫存（批次 B）：補簽券在 streak.makeupTickets。
  tickets: {
    streakSave: number; // 連勝保護券張數
    nicknameCards: number; // 改暱稱卡張數
    autoUseStreakSave: boolean; // 連勝保護券自動使用開關
    protectedGameIds: number[]; // 已被保護券救下的局（連勝顯示用）
  };
  // 暱稱每 30 天免費改 1 次；lastFreeAt 為上次用掉免費額度的時間。
  nicknameChange: { lastFreeAt: string | null };
  // 購買紀錄（改暱稱卡每 30 天限購 1 張靠這個判斷），保留最近 100 筆。
  purchaseLog: { itemId: string; time: string }[];
}
const DEFAULT_SAVE: PlayerSave = {
  saveVersion: SAVE_VERSION,
  kmoneyLedger: [],
  dailyEarned: { date: "", amount: 0, rewardedGames: 0 },
  streak: { days: 0, lastDate: null, makeupTickets: 0 },
  ownedItems: [],
  equipped: {},
  bossProgress: {},
  tutorialDone: false,
  tutorialGiftClaimed: false,
  guidedRoundsDone: 0,
  weeklyTasks: { weekKey: "", claimed: [] },
  purchasedThisWeek: {},
  claimedAchievements: [],
  earlyGiftClaimed: false,
  tickets: {
    streakSave: 0,
    nicknameCards: 0,
    autoUseStreakSave: true,
    protectedGameIds: [],
  },
  nicknameChange: { lastFreeAt: null },
  purchaseLog: [],
};

function deepMerge<T>(base: T, loaded: unknown): T {
  if (Array.isArray(base)) return (Array.isArray(loaded) ? loaded : base) as T;
  if (base !== null && typeof base === "object") {
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    if (loaded !== null && typeof loaded === "object") {
      for (const [key, value] of Object.entries(loaded as Record<string, unknown>)) {
        out[key] = key in out ? deepMerge(out[key], value) : value;
      }
    }
    return out as T;
  }
  return (loaded === undefined ? base : loaded) as T;
}

function taipeiDateKey(now = new Date()): string {
  const local = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const y = local.getUTCFullYear();
  const m = String(local.getUTCMonth() + 1).padStart(2, "0");
  const d = String(local.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function taipeiWeekKey(now = new Date()): string {
  return taipeiDateKey(new Date(taipeiWeekStartMs(now)));
}

// 從 players.save_json 讀存檔（不做遷移寫回，給個人資料/排行榜顯示用）。
function parseSave(saveJson: string | null | undefined): PlayerSave {
  try {
    return deepMerge(DEFAULT_SAVE, JSON.parse(saveJson || "{}") as unknown);
  } catch {
    return deepMerge(DEFAULT_SAVE, {});
  }
}
function ownedShopVisuals(save: PlayerSave, slot: ShopSlot): Set<string> {
  const out = new Set<string>();
  for (const id of save.ownedItems) {
    const item = shopItemById(id);
    if (item && item.slot === slot) out.add(item.visual);
  }
  return out;
}
// 裝備中的外觀 visual（nameplate/card/replay）；沒擁有就視為未裝備。
function equippedVisual(save: PlayerSave, slot: ShopSlot): string | null {
  const itemId = save.equipped[slot];
  if (!itemId || !save.ownedItems.includes(itemId)) return null;
  const item = shopItemById(itemId);
  return item && item.slot === slot ? item.visual : null;
}
// 連勝顯示：被連勝保護券救下的虧損局不中斷連勝（只影響顯示，
// 成就與排行榜成績仍看原始戰績）。
function displayStreakOf(stats: PlayerStats, protectedGameIds: number[]): number {
  if (protectedGameIds.length === 0) return stats.currentStreak;
  const protectedSet = new Set(protectedGameIds);
  let streak = 0;
  for (const r of stats.results) {
    if (r.pnl > 0) streak = streak > 0 ? streak + 1 : 1;
    else if (r.pnl < 0) {
      if (protectedSet.has(r.gameId) && streak > 0) continue;
      streak = streak < 0 ? streak - 1 : -1;
    } else streak = 0;
  }
  return streak;
}
const NICKNAME_FREE_DAYS = 30;
function nicknameFreeInfo(save: PlayerSave): {
  freeAvailable: boolean;
  nextFreeAtMs: number | null;
} {
  const last = save.nicknameChange.lastFreeAt;
  if (!last) return { freeAvailable: true, nextFreeAtMs: null };
  const nextMs = new Date(last).getTime() + NICKNAME_FREE_DAYS * 24 * 60 * 60 * 1000;
  return { freeAvailable: Date.now() >= nextMs, nextFreeAtMs: nextMs };
}
// 補簽券可用時機：昨天漏掉連續天數、今天還沒完成局（lastDate 是前天）。
function makeupEligible(save: PlayerSave): boolean {
  const twoDaysAgo = taipeiDateKey(new Date(Date.now() - 2 * 24 * 60 * 60 * 1000));
  return save.streak.lastDate === twoDaysAgo && save.streak.days > 0;
}
// 限定商品販售期間（Asia/Taipei 日期，含頭尾）；非限定商品永遠可買。
function seasonState(item: ShopItem): "available" | "upcoming" | "ended" {
  // 目前目錄無限定商品（seasonFrom/To 皆 null）；每季限定上架時填日期即可。
  const from = item.seasonFrom as string | null;
  const to = item.seasonTo as string | null;
  if (!from || !to) return "available";
  const today = taipeiDateKey();
  if (today < from) return "upcoming";
  if (today > to) return "ended";
  return "available";
}

interface Wallet {
  playerKey: string;
  balance: number;
  save: PlayerSave;
}

// 讀錢包並做存檔遷移（需要時寫回）。finishedGames 用來判斷早期
// 玩家禮與成就回溯標記；呼叫端若已算好戰績可傳入省一次查詢。
async function loadWallet(
  ctx: Ctx,
  identity: PlayerIdentity,
  knownStats?: PlayerStats,
): Promise<Wallet> {
  const player = await ensurePlayer(ctx, identity);
  if (!player) throw new Error("玩家資料載入失敗，請再試一次");
  let loaded: unknown = {};
  try {
    loaded = JSON.parse(player.saveJson || "{}") as unknown;
  } catch {
    loaded = {};
  }
  const loadedVersion =
    loaded !== null && typeof loaded === "object" && "saveVersion" in loaded
      ? Number((loaded as { saveVersion: unknown }).saveVersion) || 1
      : 1;
  const save = deepMerge(DEFAULT_SAVE, loaded);
  let balance = Math.max(0, player.kmoney ?? 0);
  let dirty = false;

  if (loadedVersion < SAVE_VERSION) {
    // migrate()：備份舊存檔 → 補齊新欄位（deepMerge 已做）→ 一次性補發。
    const stats = knownStats ?? (await loadPlayerStats(ctx, identity.key));
    if (stats.gamesFinished > 0 && !save.earlyGiftClaimed) {
      save.earlyGiftClaimed = true;
      balance += DATA.kmoney.earn.earlyPlayerGift;
      save.kmoneyLedger.push({
        time: new Date().toISOString(),
        source: "early_player_gift",
        label: "早期玩家禮（v1.1 上線前已完成局數補發）",
        amount: DATA.kmoney.earn.earlyPlayerGift,
        balance,
      });
    }
    // K錢上線前已解鎖的成就標記為已領（不回溯發放，早期玩家禮補償），
    // 之後新解鎖的成就才發 K錢。
    for (const a of achievementsOf(stats)) {
      if (a.unlocked && !save.claimedAchievements.includes(a.id)) {
        save.claimedAchievements.push(a.id);
      }
    }
    save.saveVersion = SAVE_VERSION;
    save.kmoneyLedger = save.kmoneyLedger.slice(-DATA.kmoney.ledgerKeep);
    const db = ctx.db<typeof schema>();
    await db
      .update(schema.players)
      .set({
        kmoney: balance,
        saveJson: JSON.stringify(save),
        saveBackupJson: player.saveJson || "{}",
        updatedAt: new Date(),
      })
      .where(eq(schema.players.playerKey, identity.key));
    dirty = false;
  }

  // 跨日重置今日已得（Asia/Taipei）。
  const today = taipeiDateKey();
  if (save.dailyEarned.date !== today) {
    save.dailyEarned = { date: today, amount: 0, rewardedGames: 0 };
    dirty = true;
  }
  const weekKey = taipeiWeekKey();
  if (save.weeklyTasks.weekKey !== weekKey) {
    save.weeklyTasks = { weekKey, claimed: [] };
    save.purchasedThisWeek = {};
    dirty = true;
  }
  if (dirty) await persistWallet(ctx, identity.key, balance, save);
  return { playerKey: identity.key, balance, save };
}

async function persistWallet(
  ctx: Ctx,
  playerKey: string,
  balance: number,
  save: PlayerSave,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.players)
    .set({
      kmoney: Math.max(0, Math.round(balance)),
      saveJson: JSON.stringify(save),
      updatedAt: new Date(),
    })
    .where(eq(schema.players.playerKey, playerKey));
}

// 入帳一筆並寫流水帳。amount 可為負（支出/除錯調整），餘額不為負。
function applyLedger(
  wallet: Wallet,
  source: string,
  label: string,
  amount: number,
): number {
  const next = Math.max(0, wallet.balance + amount);
  const applied = next - wallet.balance;
  wallet.balance = next;
  if (applied !== 0) {
    wallet.save.kmoneyLedger.push({
      time: new Date().toISOString(),
      source,
      label,
      amount: applied,
      balance: next,
    });
    wallet.save.kmoneyLedger = wallet.save.kmoneyLedger.slice(-DATA.kmoney.ledgerKeep);
  }
  return applied;
}

async function loadPlayerStats(ctx: Ctx, playerKey: string): Promise<PlayerStats> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.games).where(eq(schema.games.finished, 1));
  return statsOfGames(rows.filter((r) => gamePlayerKey(r) === playerKey));
}

// 每筆交易是否「有合理停損」：進場當下設了停損、距離在合理範圍內、
// 且之後沒有往不利方向放寬（stopWidened 視為未設停損）。
function episodeStopOk(mode: Mode, ep: Episode): boolean {
  if (ep.stopWidened) return false;
  const stop = ep.initialStopPrice ?? ep.stopPrice;
  if (stop === null || stop === undefined) return false;
  if (ep.decisionClose <= 0) return false;
  const distPct = (Math.abs(ep.decisionClose - stop) / ep.decisionClose) * 100;
  return distPct <= DATA.kmoney.earn.stopMaxDistancePct[mode] + 1e-9;
}
function gameAllStopsOk(mode: Mode, state: TradeState): boolean {
  const closed = state.episodes.filter((e) => e.review !== null);
  return closed.length > 0 && closed.every((e) => episodeStopOk(mode, e));
}
function gameAvgScore(state: TradeState): number | null {
  const closed = state.episodes.filter((e) => e.review !== null);
  if (closed.length === 0) return null;
  return closed.reduce((s, e) => s + (e.review?.scoreTotal ?? 0), 0) / closed.length;
}

// 一局結束時結算 K錢。只在 finished 轉換那一刻呼叫一次；流水帳
// source 帶 gameId，重試時先檢查避免重複入帳。
async function awardKmoneyForGame(
  ctx: Ctx,
  row: typeof schema.games.$inferSelect,
  state: TradeState,
): Promise<KmoneyDetail> {
  const mode = row.mode as Mode;
  const cfg = MODE_CFG[mode];
  const earn = DATA.kmoney.earn;
  const identity = { key: gamePlayerKey(row), defaultNickname: "玩家" };
  const db = ctx.db<typeof schema>();
  const allRows = await db.select().from(schema.games);
  const myRows = allRows.filter((r) => gamePlayerKey(r) === identity.key);
  const finishedBefore = myRows.filter((r) => r.finished === 1 && r.id !== row.id);
  const statsBefore = statsOfGames(finishedBefore);
  const wallet = await loadWallet(ctx, identity, statsBefore);
  const today = taipeiDateKey();

  const detail: KmoneyDetail = {
    lines: [],
    missed: [],
    total: 0,
    balanceAfter: wallet.balance,
    todayEarned: wallet.save.dailyEarned.amount,
    dailyCap: DATA.kmoney.dailyCap,
    capped: wallet.save.dailyEarned.amount >= DATA.kmoney.dailyCap,
    reviewClaimable: false,
    reviewClaimed: false,
    reviewAmount: earn.reviewWatched,
    antiFarmPassed: false,
    settledDate: today,
    streakSaveUsed: false,
  };

  // 練習行情包：不發 K錢、不累計連續天數/成就/每週任務，
  // 明細寫明原因，結算頁照常顯示檢討分。
  if (isPracticeGame(row.pattern)) {
    detail.missed.push({
      key: "practice_pack",
      label: "本局獎勵",
      reason: "練習行情包僅供練習：不發 K錢，也不計入排行榜、戰績與經驗。",
    });
    return detail;
  }

  // 冪等：這局已入過帳（例如存檔重試）就不再發。
  const alreadyAwarded = wallet.save.kmoneyLedger.some((e) =>
    e.source.startsWith(`game:${row.id}:`),
  );
  if (alreadyAwarded) return detail;

  const closed = state.episodes.filter((e) => e.review !== null);
  const playBars = cfg.total - cfg.initial;
  const antiFarmOk =
    closed.length >= earn.antiFarmMinTrades && playBars >= earn.antiFarmMinBars;
  detail.antiFarmPassed = antiFarmOk;

  // 同一種子重複遊玩不重複發放（真實歷史比對同一片段 pattern）。
  const sameSeedPlayed = finishedBefore.some((r) =>
    mode === "real" ? r.pattern === row.pattern : r.mode === mode && r.seed === row.seed,
  );

  const pushLine = (
    key: string,
    label: string,
    fullAmount: number,
    countsToCap: boolean,
    source: string,
  ) => {
    let granted = fullAmount;
    let note: string | null = null;
    if (countsToCap) {
      const room = Math.max(0, DATA.kmoney.dailyCap - wallet.save.dailyEarned.amount);
      granted = Math.min(fullAmount, room);
      if (granted < fullAmount) {
        note =
          granted === 0
            ? `今日 K錢已達上限 ${DATA.kmoney.dailyCap}`
            : `今日上限只剩 ${room}，本項入帳 ${granted}`;
      }
    }
    if (granted > 0) {
      applyLedger(wallet, source, label, granted);
      if (countsToCap) wallet.save.dailyEarned.amount += granted;
      detail.total += granted;
    }
    detail.lines.push({ key, label, amount: granted, fullAmount, countsToCap, note });
  };

  if (!antiFarmOk) {
    detail.missed.push({
      key: "anti_farm",
      label: "本局獎勵",
      reason:
        closed.length < earn.antiFarmMinTrades
          ? "未領：本局沒有完整交易（進場加出場至少 1 筆）才發放獎勵"
          : `未領：本局只走完 ${playBars} 根 K，至少 ${earn.antiFarmMinBars} 根才發放獎勵`,
    });
  } else if (sameSeedPlayed) {
    detail.missed.push({
      key: "same_seed",
      label: "本局獎勵",
      reason: "未領：同一段行情重複遊玩不重複發放 K錢（防刷）",
    });
  } else {
    const rewardedToday = wallet.save.dailyEarned.rewardedGames;
    const inDisciplineWindow = rewardedToday < earn.disciplineGamesPerDay;

    // 每日首局
    if (rewardedToday === 0) {
      pushLine("daily_first", "每日首局", earn.dailyFirstGame, true, `game:${row.id}:daily_first`);
    } else {
      detail.missed.push({
        key: "daily_first",
        label: "每日首局",
        reason: "未領：今天的首局獎勵已經領過了",
      });
    }

    // 紀律加成（每日前 3 局）
    const stopOk = gameAllStopsOk(mode, state);
    const reasonOk = closed.every((e) => e.reason && e.reason.length > 0);
    const restraintLimit = earn.restraintMaxTrades[mode];
    const restraintOk = closed.length <= restraintLimit;
    if (!inDisciplineWindow) {
      detail.missed.push({
        key: "discipline_window",
        label: "紀律加成",
        reason: `未領：紀律加成每日前 ${earn.disciplineGamesPerDay} 局有效，今天已領滿`,
      });
    } else {
      if (stopOk) {
        pushLine("discipline_stoploss", "全程設停損", earn.disciplineStopLoss, true, `game:${row.id}:discipline_stoploss`);
      } else {
        const bad = closed.find((e) => !episodeStopOk(mode, e));
        detail.missed.push({
          key: "discipline_stoploss",
          label: "全程設停損",
          reason: bad?.stopWidened
            ? "未領：有交易把停損往不利方向放寬，視為未設停損"
            : (bad?.initialStopPrice ?? bad?.stopPrice) == null
              ? "未領：有交易沒有設停損"
              : `未領：有交易停損距離超過合理範圍（${mode === "intraday" ? "當沖" : "波段"}上限 ${earn.stopMaxDistancePct[mode]}%）`,
        });
      }
      if (reasonOk) {
        pushLine("discipline_reason", "填完進場理由", earn.disciplineReason, true, `game:${row.id}:discipline_reason`);
      } else {
        detail.missed.push({
          key: "discipline_reason",
          label: "填完進場理由",
          reason: "未領：有交易沒有填進場理由",
        });
      }
      if (restraintOk) {
        pushLine("discipline_restraint", "交易筆數節制", earn.disciplineRestraint, true, `game:${row.id}:discipline_restraint`);
      } else {
        detail.missed.push({
          key: "discipline_restraint",
          label: "交易筆數節制",
          reason: `未領：交易筆數 ${closed.length} 筆，超過${mode === "intraday" ? "當沖" : "波段"}上限 ${restraintLimit} 筆`,
        });
      }

      // 檢討分加成（取最高一檔；新手前 10 局門檻下調）
      const avg = gameAvgScore(state);
      const discount =
        statsBefore.gamesFinished < earn.newbieGames ? earn.newbieScoreDiscount : 0;
      const tier = earn.scoreTiers.find((t) => avg !== null && avg >= t.minScore - discount);
      if (tier && avg !== null) {
        pushLine(
          "score_bonus",
          `檢討分 ${Math.round(avg)}（${tier.minScore} 分檔${discount ? "，新手門檻下調" : ""}）`,
          tier.amount,
          true,
          `game:${row.id}:score_bonus`,
        );
      } else {
        const lowest = earn.scoreTiers[earn.scoreTiers.length - 1];
        detail.missed.push({
          key: "score_bonus",
          label: "檢討分加成",
          reason: `未領：檢討分 ${avg === null ? "—" : Math.round(avg)}，未達 ${lowest ? lowest.minScore - discount : 60} 分門檻`,
        });
      }

      // 復盤看完 +3：結算頁看完動畫與檢討後領取（同日有效）
      detail.reviewClaimable = true;
    }

    wallet.save.dailyEarned.rewardedGames += 1;

    // 連續天數累計（獎勵待批次 D 每日挑戰啟用後發放）
    if (wallet.save.streak.lastDate !== today) {
      const yesterday = taipeiDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
      wallet.save.streak.days =
        wallet.save.streak.lastDate === yesterday ? wallet.save.streak.days + 1 : 1;
      wallet.save.streak.lastDate = today;
    }
  }

  // 引導關基本獎勵：不論賺賠、完成即可領（每關一次，不計入上限）。
  // 引導進度也只在完成時推進。
  if (state.guidedRound !== null) {
    const round = state.guidedRound;
    if (round === wallet.save.guidedRoundsDone + 1) {
      wallet.save.guidedRoundsDone = round;
      pushLine(
        "guided_reward",
        `引導第 ${round} 局完成獎勵`,
        earn.guidedRoundReward,
        false,
        `game:${row.id}:guided_reward`,
      );
    } else {
      detail.missed.push({
        key: "guided_reward",
        label: `引導第 ${round} 局完成獎勵`,
        reason: "未領：這一關的基本獎勵已經領過了",
      });
    }
  }

  // 成就首次達成（不計入上限）：以含本局的戰績比對未領清單。
  const statsAfter = statsOfGames([
    ...finishedBefore,
    { ...row, finished: 1, finishedAt: new Date(), stateJson: JSON.stringify(state) },
  ]);
  for (const a of achievementsOf(statsAfter)) {
    if (!a.unlocked || wallet.save.claimedAchievements.includes(a.id)) continue;
    wallet.save.claimedAchievements.push(a.id);
    const amount = DATA.achievements[a.id] ?? 10;
    pushLine(
      `achievement_${a.id}`,
      `成就「${a.label}」首次達成`,
      amount,
      false,
      `game:${row.id}:achievement_${a.id}`,
    );
  }

  // 每週任務（不計入上限）：以本週已完成局（含本局）即時計算進度。
  const weekStart = taipeiWeekStartMs();
  const weekRows = [...finishedBefore, { ...row, finished: 1, finishedAt: new Date(), stateJson: JSON.stringify(state) }]
    .filter((r) => (r.finishedAt ?? r.createdAt).getTime() >= weekStart);
  const weekProgress = weeklyTaskProgress(weekRows);
  for (const task of DATA.weeklyTasks) {
    if (wallet.save.weeklyTasks.claimed.includes(task.id)) continue;
    if ((weekProgress[task.id] ?? 0) >= task.target) {
      wallet.save.weeklyTasks.claimed.push(task.id);
      pushLine(
        `weekly_${task.id}`,
        `每週任務：${task.label}`,
        earn.weeklyTaskAmount,
        false,
        `game:${row.id}:weekly_${task.id}`,
      );
    }
  }

  // 連勝保護券（批次 B）：2 連勝以上輸掉一局時自動使用，連勝
  // 顯示不斷；只影響顯示，不影響成就與排行榜成績。
  const gamePnl = closed.reduce((s, e) => s + e.cashflow, 0);
  const streakBefore = displayStreakOf(
    statsBefore,
    wallet.save.tickets.protectedGameIds,
  );
  if (
    gamePnl < 0 &&
    streakBefore >= 2 &&
    wallet.save.tickets.autoUseStreakSave &&
    wallet.save.tickets.streakSave > 0 &&
    !wallet.save.tickets.protectedGameIds.includes(row.id)
  ) {
    wallet.save.tickets.streakSave -= 1;
    wallet.save.tickets.protectedGameIds = [
      ...wallet.save.tickets.protectedGameIds,
      row.id,
    ].slice(-50);
    detail.streakSaveUsed = true;
    pushEvent(
      state,
      cfg.total - 1,
      "kmoney",
      `連勝保護券已自動使用：這局虧損不中斷你的 ${streakBefore} 連勝（剩 ${wallet.save.tickets.streakSave} 張，不影響成就與排行榜成績）`,
      "good",
    );
  }

  detail.balanceAfter = wallet.balance;
  detail.todayEarned = wallet.save.dailyEarned.amount;
  detail.capped = wallet.save.dailyEarned.amount >= DATA.kmoney.dailyCap;
  await persistWallet(ctx, wallet.playerKey, wallet.balance, wallet.save);
  return detail;
}

// 每週任務進度：只算防刷通過（至少 1 筆完整交易）的已完成局。
function weeklyTaskProgress(
  rows: (typeof schema.games.$inferSelect)[],
): Record<string, number> {
  let games = 0;
  let stopGames = 0;
  let score70 = 0;
  for (const r of rows) {
    if (isPracticeGame(r.pattern)) continue;
    const st = parseState(r.stateJson);
    const closed = st.episodes.filter((e) => e.review !== null);
    if (closed.length < DATA.kmoney.earn.antiFarmMinTrades) continue;
    games += 1;
    if (gameAllStopsOk(r.mode as Mode, st)) stopGames += 1;
    const avg = gameAvgScore(st);
    if (avg !== null && avg >= 70) score70 += 1;
  }
  return {
    "weekly-games-3": games,
    "weekly-stop-1": stopGames,
    "weekly-score70-2": score70,
  };
}

// ---------- 策略回測（階段4：防自欺） ----------
// 訊號一律以當日收盤產生、次日開盤加滑價成交，assertNoLookahead 檢查；
// 漲跌停鎖住不成交、成交量 10% 參與上限、成本依設定套用、還原權息價。
type StrategyKey = "breakout" | "supportBounce" | "maCross" | "rsiRevert";
interface BacktestParams {
  strategy: StrategyKey;
  lookback: number;
  stopPct: number;
  takeProfitPct: number;
  maxRiskPct: number;
  cost: CostSettings;
}
interface BacktestTrade {
  entryDate: number;
  exitDate: number;
  lots: number;
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  returnPct: number; // pnl / 進場時權益 %
}
interface BacktestResult {
  returnPct: number;
  finalEquity: number;
  trades: number;
  winRate: number | null;
  maxDrawdownPct: number;
  sharpe: number | null;
  expectancy: number | null;
  equityCurve: number[];
  tradeList: BacktestTrade[];
}

function smaAt(bars: RealBar[], idx: number, period: number): number | null {
  if (idx < period - 1) return null;
  let sum = 0;
  for (let i = idx - period + 1; i <= idx; i++) sum += bars[i]?.close ?? 0;
  return sum / period;
}
function rsiAt(bars: RealBar[], idx: number): number | null {
  if (idx < 14) return null;
  let gain = 0;
  let loss = 0;
  for (let i = idx - 13; i <= idx; i++) {
    const diff = (bars[i]?.close ?? 0) - (bars[i - 1]?.close ?? 0);
    if (diff > 0) gain += diff;
    else loss -= diff;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

// 進場訊號：只看 idx（含）以前的資料
function entrySignal(bars: RealBar[], idx: number, p: BacktestParams): boolean {
  const bar = bars[idx];
  if (!bar || idx < p.lookback) return false;
  switch (p.strategy) {
    case "breakout": {
      let hh = -Infinity;
      for (let i = idx - p.lookback; i < idx; i++) hh = Math.max(hh, bars[i]?.high ?? 0);
      return bar.close > hh;
    }
    case "supportBounce": {
      let ll = Infinity;
      for (let i = idx - p.lookback; i < idx; i++) ll = Math.min(ll, bars[i]?.low ?? Infinity);
      return bar.close <= ll * 1.02 && bar.close > bar.open;
    }
    case "maCross": {
      const fast = smaAt(bars, idx, 5);
      const slow = smaAt(bars, idx, p.lookback);
      const fastPrev = smaAt(bars, idx - 1, 5);
      const slowPrev = smaAt(bars, idx - 1, p.lookback);
      return fast !== null && slow !== null && fastPrev !== null && slowPrev !== null && fast > slow && fastPrev <= slowPrev;
    }
    case "rsiRevert": {
      const r = rsiAt(bars, idx);
      const rPrev = rsiAt(bars, idx - 1);
      return r !== null && rPrev !== null && rPrev < 30 && r >= 30;
    }
  }
}
function exitSignal(bars: RealBar[], idx: number, p: BacktestParams): boolean {
  if (p.strategy !== "maCross") return false;
  const fast = smaAt(bars, idx, 5);
  const slow = smaAt(bars, idx, p.lookback);
  return fast !== null && slow !== null && fast < slow;
}

// 在 [from, to) 區間回測（指標可用區間前的資料暖身，交易只發生在區間內）
function runBacktestSegment(bars: RealBar[], from: number, to: number, p: BacktestParams): BacktestResult {
  let cash = CAPITAL;
  let lots = 0;
  let avgPrice = 0;
  let stopPrice = 0;
  let tpPrice = 0;
  let entryBar = -1;
  let entryEquity = CAPITAL;
  let pendingEntry = false;
  let pendingExit = false;
  const equityCurve: number[] = [];
  const tradeList: BacktestTrade[] = [];

  const closePosition = (barIdx: number, price: number) => {
    const bar = bars[barIdx];
    if (!bar || lots <= 0) return;
    const notional = price * lots * 1000;
    const fee = feeOf(notional, p.cost);
    const tax = Math.round(notional * (p.cost.taxPct / 100));
    const proceeds = notional - fee - tax;
    const costBasis = avgPrice * lots * 1000;
    const pnl = proceeds - costBasis;
    cash += proceeds;
    tradeList.push({
      entryDate: bars[entryBar]?.date ?? 0,
      exitDate: bar.date,
      lots,
      entryPrice: avgPrice,
      exitPrice: price,
      pnl: Math.round(pnl),
      returnPct: entryEquity > 0 ? (pnl / entryEquity) * 100 : 0,
    });
    lots = 0;
    avgPrice = 0;
  };

  for (let i = from; i < to; i++) {
    const bar = bars[i];
    if (!bar) continue;
    const prevClose = bars[i - 1]?.close ?? bar.open;
    const up = floorTick(prevClose * 1.1);
    const down = ceilTick(prevClose * 0.9);

    // 次日開盤成交（訊號在昨日收盤產生）
    if (pendingExit && lots > 0) {
      assertNoLookahead(i - 1, i - 1, i);
      if (bar.open > down + EPS) {
        const cap = Math.max(1, Math.floor(bar.volume * VOLUME_PARTICIPATION));
        const sellLots = Math.min(lots, cap);
        const price = slippagePrice("sell", bar.open, p.cost, up, down);
        if (sellLots >= lots) closePosition(i, price);
        else {
          const keep = lots - sellLots;
          const totalLots = lots;
          lots = sellLots;
          closePosition(i, price);
          lots = keep;
          void totalLots;
        }
      }
      pendingExit = lots > 0;
    }
    if (pendingEntry && lots === 0) {
      assertNoLookahead(i - 1, i - 1, i);
      pendingEntry = false;
      if (bar.open < up - EPS) {
        const price = slippagePrice("buy", bar.open, p.cost, up, down);
        const stopDist = price * (p.stopPct / 100);
        const byRisk = p.maxRiskPct > 0 && stopDist > 0 ? Math.floor((cash * (p.maxRiskPct / 100)) / (stopDist * 1000)) : 9999;
        const byCash = Math.floor(cash / (price * 1000 * 1.01));
        const cap = Math.floor(bar.volume * VOLUME_PARTICIPATION);
        // 整張限制：風險上限算出不到1張時，最低仍可買1張（報告標示此限制）
        const buyLots = Math.min(Math.max(1, byRisk), byCash, cap);
        if (buyLots >= 1) {
          const notional = price * buyLots * 1000;
          cash -= notional + feeOf(notional, p.cost);
          lots = buyLots;
          avgPrice = price;
          entryBar = i;
          entryEquity = cash + notional;
          stopPrice = price * (1 - p.stopPct / 100);
          tpPrice = p.takeProfitPct > 0 ? price * (1 + p.takeProfitPct / 100) : Infinity;
        }
      }
    }

    // 盤中停損/停利（同根都碰到，保守假設停損先）
    if (lots > 0) {
      if (bar.low <= stopPrice && bar.high > down + EPS) {
        const base = bar.open <= stopPrice ? bar.open : stopPrice;
        closePosition(i, slippagePrice("sell", base, p.cost, up, down));
      } else if (bar.high >= tpPrice) {
        const base = Math.max(bar.open, tpPrice);
        closePosition(i, slippagePrice("sell", base, p.cost, up, down));
      }
    }

    equityCurve.push(cash + lots * bar.close * 1000);

    // 收盤產生訊號，次日開盤成交
    if (i + 1 < to) {
      if (lots === 0 && !pendingEntry && entrySignal(bars, i, p)) pendingEntry = true;
      if (lots > 0 && (exitSignal(bars, i, p) || i - entryBar >= 60)) pendingExit = true;
    }
  }
  if (lots > 0) {
    const last = bars[to - 1];
    if (last) closePosition(to - 1, last.close);
    if (equityCurve.length > 0) equityCurve[equityCurve.length - 1] = cash;
  }

  const finalEquity = cash;
  let peak = CAPITAL;
  let maxDDPct = 0;
  for (const eq of equityCurve) {
    peak = Math.max(peak, eq);
    if (peak > 0) maxDDPct = Math.max(maxDDPct, ((peak - eq) / peak) * 100);
  }
  const rets: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    const prev = equityCurve[i - 1] ?? CAPITAL;
    if (prev > 0) rets.push((equityCurve[i] ?? prev) / prev - 1);
  }
  let sharpe: number | null = null;
  if (rets.length >= 20) {
    const mean = rets.reduce((s, v) => s + v, 0) / rets.length;
    const std = Math.sqrt(rets.reduce((s, v) => s + (v - mean) ** 2, 0) / rets.length);
    sharpe = std > 0 ? (mean / std) * Math.sqrt(252) : null;
  }
  const wins = tradeList.filter((t) => t.pnl > 0).length;
  return {
    returnPct: ((finalEquity - CAPITAL) / CAPITAL) * 100,
    finalEquity: Math.round(finalEquity),
    trades: tradeList.length,
    winRate: tradeList.length ? (wins / tradeList.length) * 100 : null,
    maxDrawdownPct: maxDDPct,
    sharpe,
    expectancy: tradeList.length ? tradeList.reduce((s, t) => s + t.pnl, 0) / tradeList.length : null,
    equityCurve: equityCurve.filter((_, i) => i % 5 === 0 || i === equityCurve.length - 1).map((v) => Math.round(v)),
    tradeList,
  };
}

// 蒙地卡羅：以實際交易報酬率重抽 1000 次，看結果分布（不是預測）
function monteCarlo(trades: BacktestTrade[], seed: number) {
  if (trades.length === 0) return null;
  const rand = mulberry32(seed);
  const finals: number[] = [];
  const drawdowns: number[] = [];
  let lossCount = 0;
  for (let path = 0; path < 1000; path++) {
    let equity = CAPITAL;
    let peak = CAPITAL;
    let maxDD = 0;
    for (let t = 0; t < trades.length; t++) {
      const pick = trades[Math.floor(rand() * trades.length)];
      equity *= 1 + (pick?.returnPct ?? 0) / 100;
      peak = Math.max(peak, equity);
      if (peak > 0) maxDD = Math.max(maxDD, ((peak - equity) / peak) * 100);
    }
    finals.push(((equity - CAPITAL) / CAPITAL) * 100);
    drawdowns.push(maxDD);
    if (equity < CAPITAL) lossCount += 1;
  }
  finals.sort((a, b) => a - b);
  drawdowns.sort((a, b) => a - b);
  const pct = (arr: number[], q: number) => arr[Math.min(arr.length - 1, Math.floor(q * arr.length))] ?? 0;
  return {
    paths: 1000,
    p5ReturnPct: pct(finals, 0.05),
    p50ReturnPct: pct(finals, 0.5),
    p95ReturnPct: pct(finals, 0.95),
    probLossPct: (lossCount / 1000) * 100,
    medianMaxDrawdownPct: pct(drawdowns, 0.5),
    p95MaxDrawdownPct: pct(drawdowns, 0.95),
  };
}

function defaultNicknameOf(key: string): string {
  return key === "owner" ? "主人玩家" : key === "guest" ? "訪客玩家" : "朋友玩家";
}

// 全部時間排行榜名次（累計損益，含費稅）：個人頁名次、名次專屬標籤與
// 名次稱號都用這一份，和 getLeaderboard 全部時間榜同一套排序
// （損益高者前，同損益比經驗值，再比暱稱）。
function allTimeRankMap(
  finishedRows: (typeof schema.games.$inferSelect)[],
  playerRows: (typeof schema.players.$inferSelect)[],
): Map<string, number> {
  const nicknameOf = new Map(playerRows.map((p) => [p.playerKey, p.nickname]));
  const byPlayer = new Map<string, (typeof finishedRows)[number][]>();
  for (const row of finishedRows) {
    if (isPracticeGame(row.pattern)) continue;
    const key = gamePlayerKey(row);
    const list = byPlayer.get(key) ?? [];
    list.push(row);
    byPlayer.set(key, list);
  }
  const ranked = [...byPlayer.entries()]
    .map(([key, rows]) => {
      const s = statsOfGames(rows);
      return {
        key,
        totalPnl: s.totalPnl,
        totalXp: s.totalXp,
        nickname: nicknameOf.get(key) ?? defaultNicknameOf(key),
      };
    })
    .sort(
      (a, b) =>
        b.totalPnl - a.totalPnl ||
        b.totalXp - a.totalXp ||
        a.nickname.localeCompare(b.nickname, "zh-TW"),
    );
  return new Map(ranked.map((r, i) => [r.key, i + 1]));
}

// 個人資料回應（自己與排行榜點開別人共用同一份形狀）。
const profileResponse = z.object({
  playerId: z.string(),
  nickname: z.string(),
  avatar: z.enum(AVATARS),
  avatarIcon: z.enum(AVATAR_ICONS),
  avatarFrame: z.enum(AVATAR_FRAMES),
  avatarImageUrl: z.string().nullable(),
  // 頭像框稀有度與解鎖狀態（依等級/成就），前端照這個顯示鎖頭與條件。
  frameUnlocks: z.array(
    z.object({
      frame: z.enum(AVATAR_FRAMES),
      rarity: z.enum(["common", "rare", "epic", "legendary", "mythic"]),
      unlocked: z.boolean(),
      condition: z.string(),
    }),
  ),
  motto: z.string(),
  // 裝備中的稱號 id（null = 不裝備）；equippedTitle 是目前實際顯示的
  // 稱號（名次稱號掉名次時為 null，id 保留、回名次自動恢復）。
  equippedTitleId: z.enum(PLAYER_TITLE_IDS).nullable(),
  equippedTitle: titleObjectSchema.nullable(),
  // 商店外觀（批次 B）：名牌翅膀樣式與戰績圖樣式的 visual key。
  nameplateStyle: z.string().nullable(),
  cardStyle: z.string().nullable(),
  // 連勝保護券是否正救著最近一局（連勝顯示不斷）。
  streakProtected: z.boolean(),
  // 改暱稱狀態（只有自己看得到正確值，別人一律回預設）。
  nicknameFreeAvailable: z.boolean(),
  nicknameCards: z.number(),
  nextNicknameFreeAtMs: z.number().nullable(),
  // 稱號櫃：全部稱號的稀有度、解鎖狀態與條件，前端照這個顯示鎖頭。
  titleUnlocks: z.array(
    z.object({
      id: z.enum(PLAYER_TITLE_IDS),
      label: z.string(),
      rarity: z.enum(["common", "rare", "epic", "legendary", "mythic"]),
      unlocked: z.boolean(),
      condition: z.string(),
      equipped: z.boolean(),
    }),
  ),
  isMe: z.boolean(),
  isOwner: z.boolean(),
  isGuest: z.boolean(),
  joinedAtMs: z.number().nullable(),
  gamesFinished: z.number(),
  gamesWon: z.number(),
  gameWinRate: z.number().nullable(),
  totalXp: z.number(),
  level: z.number(),
  title: z.string(),
  xpInLevel: z.number(),
  xpForNext: z.number(),
  totalTrades: z.number(),
  tradeWinRate: z.number().nullable(),
  avgScore: z.number().nullable(),
  bestScore: z.number().nullable(),
  // 跨局累計（已完成局、每筆已平倉交易含費稅）：
  // totalProfit＝獲利筆加總、totalLoss＝虧損筆加總（正數）、
  // totalPnl＝totalProfit − totalLoss。
  totalProfit: z.number(),
  totalLoss: z.number(),
  totalPnl: z.number(),
  bestGamePnl: z.number().nullable(),
  worstGamePnl: z.number().nullable(),
  bestTradePnl: z.number().nullable(),
  currentStreak: z.number(),
  maxWinStreak: z.number(),
  recentForm: z.array(z.enum(["W", "L", "D"])),
  byMode: z.object({
    intraday: z.object({ games: z.number(), pnl: z.number() }),
    swing: z.object({ games: z.number(), pnl: z.number() }),
    real: z.object({ games: z.number(), pnl: z.number() }),
  }),
  totalFeesTax: z.number(),
  achievements: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      desc: z.string(),
      unlocked: z.boolean(),
      progress: z.string(),
    }),
  ),
  recentGames: z.array(
    z.object({
      gameId: z.number(),
      mode: z.enum(["intraday", "swing", "real"]),
      label: z.string(),
      challengeTitle: z.string().nullable(),
      pnl: z.number(),
      returnPct: z.number(),
      trades: z.number(),
      avgScore: z.number().nullable(),
      finishedAtMs: z.number(),
    }),
  ),
  // 在排行榜（累計損益）的位置；還沒完成任何局時為 null。
  rank: z.number().nullable(),
  playerCount: z.number(),
});

async function buildProfile(
  ctx: Ctx,
  targetKey: string,
  identity: PlayerIdentity,
  preloaded?: {
    playerRows: (typeof schema.players.$inferSelect)[];
    finishedRows: (typeof schema.games.$inferSelect)[];
  },
): Promise<z.infer<typeof profileResponse>> {
  const db = ctx.db<typeof schema>();
  const [playerRows, finishedRows] = preloaded
    ? [preloaded.playerRows, preloaded.finishedRows]
    : await Promise.all([
        db.select().from(schema.players),
        db.select().from(schema.games).where(eq(schema.games.finished, 1)),
      ]);
  const player = playerRows.find((p) => p.playerKey === targetKey);
  const mine = finishedRows.filter((row) => gamePlayerKey(row) === targetKey);
  const s = statsOfGames(mine);
  const lv = levelOf(s.totalXp);
  const display = avatarDisplayOf(player);

  // 排行榜名次（全部時間累計損益）：名次標籤與名次稱號都看這個。
  const rankMap = allTimeRankMap(finishedRows, playerRows);
  const rank = rankMap.get(targetKey) ?? null;
  const achievementList = achievementsOf(s);
  const unlockedAchievementIds = new Set(
    achievementList.filter((a) => a.unlocked).map((a) => a.id),
  );
  const save = parseSave(player?.saveJson);
  const titleCtx: TitleContext = {
    stats: s,
    level: lv.level,
    rank,
    achievements: unlockedAchievementIds,
    ownedShopTitles: ownedShopVisuals(save, "title"),
  };
  const equippedTitleId = (
    PLAYER_TITLE_IDS.includes(player?.equippedTitle as PlayerTitleId)
      ? player?.equippedTitle
      : null
  ) as PlayerTitleId | null;

  const firstGameMs = mine.length
    ? Math.min(...mine.map((r) => r.createdAt.getTime()))
    : null;
  const defaultNickname =
    targetKey === identity.key
      ? identity.defaultNickname
      : targetKey === "owner"
        ? "主人玩家"
        : targetKey === "guest"
          ? "訪客玩家"
          : "朋友玩家";
  return {
    playerId: publicPlayerId(targetKey),
    nickname: player?.nickname ?? defaultNickname,
    avatar: display.avatar,
    avatarIcon: display.avatarIcon,
    avatarFrame: display.avatarFrame,
    avatarImageUrl: await avatarImageUrlOf(ctx, display.avatarBlobKey),
    frameUnlocks: AVATAR_FRAMES.map((frame) => ({
      frame,
      rarity: FRAME_UNLOCKS[frame].rarity,
      unlocked: frameUnlocked(
        frame,
        lv.level,
        unlockedAchievementIds,
        ownedShopVisuals(save, "frame"),
      ),
      condition: FRAME_UNLOCKS[frame].condition,
    })),
    motto: player?.motto ?? "",
    equippedTitleId,
    equippedTitle: equippedTitleOf(equippedTitleId, titleCtx),
    nameplateStyle: equippedVisual(save, "nameplate"),
    cardStyle: equippedVisual(save, "card"),
    streakProtected: (() => {
      const last = s.results[s.results.length - 1];
      return (
        !!last &&
        last.pnl < 0 &&
        save.tickets.protectedGameIds.includes(last.gameId)
      );
    })(),
    nicknameFreeAvailable:
      targetKey === identity.key ? nicknameFreeInfo(save).freeAvailable : true,
    nicknameCards: targetKey === identity.key ? save.tickets.nicknameCards : 0,
    nextNicknameFreeAtMs:
      targetKey === identity.key ? nicknameFreeInfo(save).nextFreeAtMs : null,
    titleUnlocks: titleUnlocksOf(titleCtx, equippedTitleId),
    isMe: targetKey === identity.key,
    isOwner: targetKey === "owner",
    isGuest: targetKey === identity.key && isGuestViewer(ctx),
    joinedAtMs: player ? player.createdAt.getTime() : firstGameMs,
    gamesFinished: s.gamesFinished,
    gamesWon: s.gamesWon,
    gameWinRate: s.gamesFinished ? (s.gamesWon / s.gamesFinished) * 100 : null,
    totalXp: s.totalXp,
    level: lv.level,
    title: lv.title,
    xpInLevel: lv.xpInLevel,
    xpForNext: lv.xpForNext,
    totalTrades: s.totalTrades,
    tradeWinRate: s.totalTrades ? (s.tradeWins / s.totalTrades) * 100 : null,
    avgScore: s.avgScore,
    bestScore: s.bestScore,
    totalProfit: s.totalProfit,
    totalLoss: s.totalLoss,
    totalPnl: s.totalPnl,
    bestGamePnl: s.bestGamePnl,
    worstGamePnl: s.worstGamePnl,
    bestTradePnl: s.bestTradePnl,
    currentStreak: displayStreakOf(s, save.tickets.protectedGameIds),
    maxWinStreak: s.maxWinStreak,
    recentForm: s.recentForm,
    byMode: s.byMode,
    totalFeesTax: s.totalFeesTax,
    achievements: achievementList,
    recentGames: s.results.slice(-10).reverse(),
    rank,
    playerCount: rankMap.size,
  };
}

// ---------- K錢錢包回傳 ----------
const kmoneyWalletSchema = z.object({
  balance: z.number(),
  todayEarned: z.number(),
  dailyCap: z.number(),
  rewardedGamesToday: z.number(),
  streakDays: z.number(),
  tutorialDone: z.boolean(),
  tutorialGiftClaimed: z.boolean(),
  guidedRoundsDone: z.number(),
  gamesFinished: z.number(),
  isOwner: z.boolean(),
  isGuest: z.boolean(),
  weeklyTasks: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      target: z.number(),
      progress: z.number(),
      amount: z.number(),
      claimed: z.boolean(),
    }),
  ),
  ledger: z.array(
    z.object({
      time: z.string(),
      source: z.string(),
      label: z.string(),
      amount: z.number(),
      balance: z.number(),
    }),
  ),
  // 獲得規則數值（DATA.kmoney.earn 的公開子集，說明頁照著顯示）
  earn: z.object({
    dailyFirstGame: z.number(),
    disciplineStopLoss: z.number(),
    disciplineReason: z.number(),
    disciplineRestraint: z.number(),
    reviewWatched: z.number(),
    scoreTiers: z.array(z.object({ minScore: z.number(), amount: z.number() })),
    newbieGames: z.number(),
    newbieScoreDiscount: z.number(),
    disciplineGamesPerDay: z.number(),
    restraintIntraday: z.number(),
    restraintSwing: z.number(),
    stopMaxIntradayPct: z.number(),
    stopMaxSwingPct: z.number(),
    weeklyTaskAmount: z.number(),
    tutorialGift: z.number(),
    guidedRoundReward: z.number(),
  }),
});

async function walletView(
  ctx: Ctx,
  wallet: Wallet,
  stats: PlayerStats,
): Promise<z.infer<typeof kmoneyWalletSchema>> {
  const earn = DATA.kmoney.earn;
  const db = ctx.db<typeof schema>();
  const weekStart = taipeiWeekStartMs();
  const rows = await db.select().from(schema.games).where(eq(schema.games.finished, 1));
  const weekRows = rows.filter(
    (r) =>
      gamePlayerKey(r) === wallet.playerKey &&
      (r.finishedAt ?? r.createdAt).getTime() >= weekStart,
  );
  const progress = weeklyTaskProgress(weekRows);
  const viewer = ctx.viewer;
  return {
    balance: wallet.balance,
    todayEarned: wallet.save.dailyEarned.amount,
    dailyCap: DATA.kmoney.dailyCap,
    rewardedGamesToday: wallet.save.dailyEarned.rewardedGames,
    streakDays: wallet.save.streak.days,
    tutorialDone: wallet.save.tutorialDone,
    tutorialGiftClaimed: wallet.save.tutorialGiftClaimed,
    guidedRoundsDone: wallet.save.guidedRoundsDone,
    gamesFinished: stats.gamesFinished,
    isOwner: !viewer || viewer.isOwner === true || viewer.source === "local",
    isGuest: isGuestViewer(ctx),
    weeklyTasks: DATA.weeklyTasks.map((t) => ({
      id: t.id,
      label: t.label,
      target: t.target,
      progress: Math.min(progress[t.id] ?? 0, t.target),
      amount: earn.weeklyTaskAmount,
      claimed: wallet.save.weeklyTasks.claimed.includes(t.id),
    })),
    ledger: [...wallet.save.kmoneyLedger].reverse(),
    earn: {
      dailyFirstGame: earn.dailyFirstGame,
      disciplineStopLoss: earn.disciplineStopLoss,
      disciplineReason: earn.disciplineReason,
      disciplineRestraint: earn.disciplineRestraint,
      reviewWatched: earn.reviewWatched,
      scoreTiers: earn.scoreTiers.map((t) => ({ minScore: t.minScore, amount: t.amount })),
      newbieGames: earn.newbieGames,
      newbieScoreDiscount: earn.newbieScoreDiscount,
      disciplineGamesPerDay: earn.disciplineGamesPerDay,
      restraintIntraday: earn.restraintMaxTrades.intraday,
      restraintSwing: earn.restraintMaxTrades.swing,
      stopMaxIntradayPct: earn.stopMaxDistancePct.intraday,
      stopMaxSwingPct: earn.stopMaxDistancePct.swing,
      weeklyTaskAmount: earn.weeklyTaskAmount,
      tutorialGift: earn.tutorialGift,
      guidedRoundReward: earn.guidedRoundReward,
    },
  };
}

// ---------- K錢商店回傳（批次 B）----------
// 商品目錄與價格在 DATA.shop；狀態（已擁有/裝備中/限購/限定期間）
// 一律伺服器算，前端照著顯示按鈕，不能繞過前端硬買或硬裝備。
const shopItemSchema = z.object({
  id: z.string(),
  tab: z.enum(["frame", "title", "nameplate", "card", "ticket", "pack"]),
  slot: z.enum(["frame", "title", "nameplate", "card", "replay", "ticket", "pack"]),
  name: z.string(),
  rarity: z.enum(["common", "rare", "epic", "legendary", "mythic"]),
  price: z.number(),
  visual: z.string(),
  desc: z.string(),
  owned: z.boolean(),
  equipped: z.boolean(),
  inventoryCount: z.number(), // 便利券持有張數（非券類為 0）
  weeklyLimit: z.number().nullable(),
  purchasedThisWeek: z.number(),
  limitDays: z.number().nullable(),
  nextAvailableAtMs: z.number().nullable(), // 30 天限購的下次可買時間
  seasonLabel: z.string().nullable(),
  seasonFrom: z.string().nullable(),
  seasonTo: z.string().nullable(),
  seasonState: z.enum(["available", "upcoming", "ended"]),
});
const shopResponseSchema = z.object({
  balance: z.number(),
  todayEarned: z.number(),
  dailyCap: z.number(),
  confirmAbove: z.number(),
  isGuest: z.boolean(),
  items: z.array(shopItemSchema),
  tickets: z.object({
    makeup: z.number(),
    streakSave: z.number(),
    nicknameCards: z.number(),
    autoUseStreakSave: z.boolean(),
    streakDays: z.number(),
    streakLastDate: z.string().nullable(),
    makeupEligible: z.boolean(),
    nicknameFreeAvailable: z.boolean(),
    nextNicknameFreeAtMs: z.number().nullable(),
  }),
});
type ShopView = z.infer<typeof shopResponseSchema>;

async function shopView(ctx: Ctx, wallet: Wallet): Promise<ShopView> {
  const db = ctx.db<typeof schema>();
  const [player] = await db
    .select()
    .from(schema.players)
    .where(eq(schema.players.playerKey, wallet.playerKey))
    .limit(1);
  const save = wallet.save;
  const now = Date.now();
  const items = DATA.shop.items.map((item) => {
    const owned = save.ownedItems.includes(item.id);
    const equipped =
      item.slot === "frame"
        ? player?.avatarFrame === item.visual
        : item.slot === "title"
          ? player?.equippedTitle === item.visual
          : save.equipped[item.slot] === item.id && owned;
    const inventoryCount =
      item.visual === "makeup"
        ? save.streak.makeupTickets
        : item.visual === "streak-save"
          ? save.tickets.streakSave
          : item.visual === "nickname"
            ? save.tickets.nicknameCards
            : 0;
    let nextAvailableAtMs: number | null = null;
    if (item.limitDays !== null) {
      const last = [...save.purchaseLog]
        .reverse()
        .find((p) => p.itemId === item.id);
      if (last) {
        const nextMs =
          new Date(last.time).getTime() + item.limitDays * 24 * 60 * 60 * 1000;
        if (nextMs > now) nextAvailableAtMs = nextMs;
      }
    }
    return {
      id: item.id,
      tab: item.tab,
      slot: item.slot,
      name: item.name,
      rarity: item.rarity,
      price: item.price,
      visual: item.visual,
      desc: item.desc,
      owned,
      equipped,
      inventoryCount,
      weeklyLimit: item.weeklyLimit,
      purchasedThisWeek: save.purchasedThisWeek[item.id] ?? 0,
      limitDays: item.limitDays,
      nextAvailableAtMs,
      seasonLabel: item.seasonLabel,
      seasonFrom: item.seasonFrom,
      seasonTo: item.seasonTo,
      seasonState: seasonState(item),
    };
  });
  const nick = nicknameFreeInfo(save);
  return {
    balance: wallet.balance,
    todayEarned: save.dailyEarned.amount,
    dailyCap: DATA.kmoney.dailyCap,
    confirmAbove: DATA.shop.confirmAbove,
    isGuest: isGuestViewer(ctx),
    items,
    tickets: {
      makeup: save.streak.makeupTickets,
      streakSave: save.tickets.streakSave,
      nicknameCards: save.tickets.nicknameCards,
      autoUseStreakSave: save.tickets.autoUseStreakSave,
      streakDays: save.streak.days,
      streakLastDate: save.streak.lastDate,
      makeupEligible: makeupEligible(save),
      nicknameFreeAvailable: nick.freeAvailable,
      nextNicknameFreeAtMs: nick.nextFreeAtMs,
    },
  };
}

export const Actions = {
  startGame: defineAction({
    description: "開始新局：當沖5分K（模擬分K，僅供參考）、波段日K、真實歷史盲測日K（還原權息，局中隱藏股票與日期）、新手引導關（guidedRound 1–3，波段；第1局固定行情只做多、第3局開放放空），或 K錢商店練習行情包（packId，波段專練指定盤型，不計排行榜/戰績/K錢），本金100萬，套用交易成本與風控設定。",
    request: z.object({
      mode: z.enum(["intraday", "swing", "real"]),
      feeDiscount: z.number().min(0.05).max(1).optional(),
      settings: settingsSchema.optional(),
      guidedRound: z.number().int().min(1).max(3).optional(),
      packId: z.string().max(40).optional(),
    }),
    response: gameStateSchema,
    async handler(ctx, args): Promise<GameState> {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const identity = playerOf(ctx);
      // 引導關依序進行：第 N 關要在完成第 N-1 關後才能開（已完成的
      // 可以重玩練習，但基本獎勵只領一次）。
      if (args.guidedRound !== undefined) {
        const wallet = await loadWallet(ctx, identity);
        if (args.guidedRound > wallet.save.guidedRoundsDone + 1) {
          throw new Error(
            `引導關要依序完成：先完成第 ${wallet.save.guidedRoundsDone + 1} 局，才能開第 ${args.guidedRound} 局`,
          );
        }
      }
      // 練習行情包（批次 B 商店）：驗證擁有後開波段專練局，
      // pattern 標記 practice:，結算不計排行榜/戰績/K錢。
      let pack: ShopItem | null = null;
      if (args.packId !== undefined) {
        pack = shopItemById(args.packId);
        if (!pack || pack.slot !== "pack" || !pack.pattern) {
          throw new Error("找不到這個練習行情包");
        }
        const wallet = await loadWallet(ctx, identity);
        if (!wallet.save.ownedItems.includes(pack.id)) {
          throw new Error(`還沒擁有「${pack.name}」，先到 K錢商店購買（${pack.price} K錢）`);
        }
      }
      const seed =
        args.guidedRound === 1
          ? DATA.guided.round1Seed
          : Math.floor(Math.random() * 2 ** 31);
      const mode: Mode =
        args.guidedRound !== undefined || pack ? "swing" : args.mode;
      const generated =
        args.guidedRound !== undefined
          ? generateGame("swing", seed)
          : pack
            ? generateGame("swing", seed, pack.pattern as PatternKey)
            : mode === "real"
              ? pickRealGame()
              : generateGame(mode, seed);
      const pattern = pack
        ? `practice:${pack.id}:${pack.pattern}`
        : generated.pattern;
      const candles = generated.candles;
      const settings = mergeSettings(args.settings);
      if (args.feeDiscount !== undefined && !args.settings) settings.cost.feeDiscount = args.feeDiscount;
      const state = freshState(settings);
      state.guidedRound = args.guidedRound ?? null;
      state.allowShort = args.guidedRound === 3;
      state.dayKey = mode === "intraday" ? 1 : MODE_CFG[mode].initial - 1;
      await ensurePlayer(ctx, identity);
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .insert(schema.games)
        .values({
          mode,
          pattern,
          seed,
          candlesJson: JSON.stringify(candles),
          revealed: MODE_CFG[mode].initial,
          stateJson: JSON.stringify(state),
          finished: 0,
          playerKey: identity.key,
        })
        .returning();
      if (!row) throw new Error("開局失敗，請再試一次");
      return toState(row, state);
    },
  }),

  getGame: defineAction({
    description: "讀取進行中的一局：只回傳已出現K線、持倉、訊號、檢討與事件。",
    request: z.object({ gameId: z.number().int().positive() }),
    response: gameStateSchema,
    async handler(ctx, args): Promise<GameState> {
      const { row, state } = await loadGame(ctx, args.gameId);
      return toState(row, state);
    },
  }),

  nextCandle: defineAction({
    description: "推進一根K線：先以開盤價成交待成交委託，再檢查停損與強制平倉，最後公布這根K線。",
    request: z.object({ gameId: z.number().int().positive() }),
    response: gameStateSchema,
    async handler(ctx, args): Promise<GameState> {
      const { row, candles, state } = await loadGame(ctx, args.gameId);
      const mode = row.mode as Mode;
      const cfg = MODE_CFG[mode];
      if (row.revealed >= cfg.total) return toState(row, state);
      const barIdx = row.revealed;
      const bar = candles[barIdx];
      if (!bar) return toState(row, state);

      // 新交易日：重置熔斷基準（以昨收權益為準）
      const dayKey = mode === "intraday" ? bar.day : barIdx;
      if (dayKey !== state.dayKey) {
        const prevClose = candles[barIdx - 1]?.close ?? bar.open;
        state.dayKey = dayKey;
        state.dayStartEquity = equityAt(state, prevClose);
        state.circuitBroken = false;
      }

      executePending(state, mode, candles, barIdx);

      const isForcedBar = mode === "intraday" && bar.day === 1 && bar.indexInDay === BARS_PER_DAY - 1;
      if (isForcedBar) {
        // 13:25 強制平倉（最後一根 13:25–13:30 的開盤）
        forceClose(state, mode, candles, barIdx, "forced");
      } else {
        checkStop(state, mode, candles, barIdx);
        checkTakeProfit(state, mode, candles, barIdx);
      }
      afterBarClose(state, mode, bar, barIdx);

      const revealed = barIdx + 1;
      if (revealed >= cfg.total && state.positionLots !== 0) {
        forceClose(state, mode, candles, barIdx, "settle");
      }
      state.equityCurve.push(equityAt(state, bar.close));
      if (revealed >= cfg.total) {
        const realMeta = mode === "real" ? parseRealPattern(row.pattern) : null;
        if (realMeta) {
          pushEvent(
            state,
            barIdx,
            "finish",
            `本局結束：這段是${realMeta.label}（${realMeta.code}），真實日K ${fmtDate(realMeta.startDate)}–${fmtDate(realMeta.endDate)}`,
            "info",
          );
        } else {
          const label = PATTERNS.find((p) => p.key === row.pattern)?.label ?? row.pattern;
          pushEvent(state, barIdx, "finish", `本局結束，盤型公布：${label}`, "info");
        }
      }
      return saveGame(ctx, row, revealed, state);
    },
  }),

  placeOrder: defineAction({
    description: "下單（買進/放空/加碼/減碼/全部平倉）：訊號以當根收盤產生、次根開盤加滑價成交；進場必選理由與情緒標籤。當沖必設停損並受單筆風險、部位上限與熔斷限制；波段/真實歷史可全倉 All in、停損預設放寬且可不設（noStop）。",
    request: z.object({
      gameId: z.number().int().positive(),
      kind: z.enum(["buy", "short", "add", "reduce", "closeAll"]),
      lots: z.number().int().min(1).max(10000),
      stopPrice: z.number().positive().nullable().optional(),
      noStop: z.boolean().optional(),
      reason: z.enum(REASONS).nullable().optional(),
      emotion: z.enum(EMOTIONS).nullable().optional(),
    }),
    response: gameStateSchema,
    async handler(ctx, args): Promise<GameState> {
      const { row, candles, state } = await loadGame(ctx, args.gameId);
      const mode = row.mode as Mode;
      const cfg = MODE_CFG[mode];
      if (row.revealed >= cfg.total) throw new Error("本局已結束，請開新局");
      if (state.pending) throw new Error("已有待成交委託，請先取消再下新單");

      const revealedCandles = candles.slice(0, row.revealed);
      const last = revealedCandles[revealedCandles.length - 1];
      if (!last) throw new Error("行情未載入");
      const close = last.close;
      const pos = state.positionLots;
      const isEntry = args.kind === "buy" || args.kind === "short" || args.kind === "add";

      if (args.kind === "buy" && pos !== 0) throw new Error("已有持倉，請用加碼或先平倉");
      if (args.kind === "short") {
        if (mode !== "intraday" && !state.allowShort)
          throw new Error("日K模式（波段/真實歷史）只做多，不能放空");
        if (pos !== 0) throw new Error("已有持倉，請用加碼或先平倉");
      }
      if (args.kind === "add" && pos === 0) throw new Error("沒有持倉，請用買進或放空進場");
      if ((args.kind === "reduce" || args.kind === "closeAll") && pos === 0) {
        throw new Error("沒有持倉可以出場");
      }
      if (args.kind === "reduce" && args.lots >= Math.abs(pos)) {
        throw new Error("減碼張數須小於持倉，全部出場請按「全部平倉」");
      }
      if (mode === "intraday" && isEntry && row.revealed - BARS_PER_DAY >= BARS_PER_DAY - 1) {
        throw new Error("下一根就是13:25強制平倉，不能再進場");
      }

      let stopPrice: number | null = null;
      let reason: Reason | null = null;
      let emotion: Emotion | null = null;
      let snapshot: Snapshot | null = null;
      const daily = mode !== "intraday";
      if (isEntry) {
        if (!daily && state.circuitBroken) {
          throw new Error(`當日虧損熔斷中（上限 -${state.settings.risk.dailyLossLimitPct}%），本日禁止新進場`);
        }
        if (!args.reason) throw new Error("進場前必須選理由");
        if (!args.emotion) throw new Error("進場前必須選情緒標籤");
        reason = args.reason;
        emotion = args.emotion;
        const longSide = args.kind === "buy" || (args.kind === "add" && pos > 0);
        const risk = state.settings.risk;
        // 波段/真實歷史可不設停損抱單；自動停損至少留 8% 空間，不剛買就被掃出場
        const noStop = daily && args.noStop === true;
        if (noStop) {
          stopPrice = null;
        } else if (risk.stopMode === "manual") {
          if (!args.stopPrice || args.stopPrice <= 0) throw new Error("進場必須設停損價");
          stopPrice = roundTick(args.stopPrice);
        } else if (risk.stopMode === "fixedPct") {
          const pct = daily ? Math.max(risk.fixedStopPct, 8) : risk.fixedStopPct;
          const raw = longSide ? close * (1 - pct / 100) : close * (1 + pct / 100);
          stopPrice = longSide ? floorTick(raw) : ceilTick(raw);
        } else if (risk.stopMode === "atr") {
          const atr = atr14(revealedCandles);
          if (atr === null) throw new Error("ATR 資料不足（需15根以上）");
          const dist = daily ? Math.max(risk.atrMult * atr, close * 0.08) : risk.atrMult * atr;
          const raw = longSide ? close - dist : close + dist;
          stopPrice = longSide ? floorTick(raw) : ceilTick(raw);
        } else {
          const pct = daily ? Math.max(risk.trailingPct, 8) : risk.trailingPct;
          const raw = longSide ? close * (1 - pct / 100) : close * (1 + pct / 100);
          stopPrice = longSide ? floorTick(raw) : ceilTick(raw);
        }
        if (stopPrice !== null && longSide && stopPrice >= close) throw new Error(`做多停損必須低於目前收盤 ${fmtP(close)}`);
        if (stopPrice !== null && !longSide && stopPrice <= close) throw new Error(`放空停損必須高於目前收盤 ${fmtP(close)}`);

        const equity = equityAt(state, close);
        const estNotional = close * args.lots * 1000;
        const totalNotional = (Math.abs(pos) + args.lots) * close * 1000;
        const maxNotional = equity * (risk.maxPositionPct / 100);
        if (!daily && totalNotional > maxNotional) {
          throw new Error(
            `部位約 NT$${fmt(totalNotional)} 超過單一標的上限 ${risk.maxPositionPct}%（NT$${fmt(maxNotional)}），請減少張數`,
          );
        }
        if (longSide && estNotional + feeOf(estNotional, state.settings.cost) > state.cash) {
          throw new Error(`現金 NT$${fmt(state.cash)} 不夠買 ${args.lots} 張（約 NT$${fmt(estNotional)}），請減少張數`);
        }
        // 依「單筆最大虧損 % 資金」限制張數（波段/真實歷史不限，可全倉 All in）
        if (!daily && risk.maxRiskPct > 0 && stopPrice !== null) {
          const riskPerLot = Math.abs(close - stopPrice) * 1000;
          // 整張限制：算出不到1張時最低可買1張，否則高價股永遠不能交易
          const maxLotsByRisk =
            riskPerLot > 0 ? Math.max(1, Math.floor((equity * (risk.maxRiskPct / 100)) / riskPerLot)) : 0;
          if (Math.abs(pos) + args.lots > maxLotsByRisk) {
            throw new Error(
              `超過單筆最大虧損 ${risk.maxRiskPct}%：停損距離每張約虧 NT$${fmt(riskPerLot)}，最多 ${Math.max(0, maxLotsByRisk)} 張（目前持倉 ${Math.abs(pos)} 張）`,
            );
          }
        }
        snapshot = snapshotOf(revealedCandles);
        // 防偷看未來：快照只能用決策根（含）以前的資料
        assertNoLookahead(row.revealed - 1, snapshot.barIndex, row.revealed);
      }

      state.pending = {
        kind: args.kind,
        lots: args.kind === "closeAll" ? Math.abs(pos) : args.lots,
        stopPrice,
        reason,
        emotion,
        decisionBar: row.revealed - 1,
        decisionClose: close,
        snapshot,
      };
      pushEvent(
        state,
        row.revealed - 1,
        "order",
        `委託送出：${KIND_LABEL[args.kind]} ${state.pending.lots} 張${reason ? `（${reason}・${emotion}，${stopPrice !== null ? `停損 ${fmtP(stopPrice)}` : "不設停損"}）` : ""}，下一根開盤成交`,
        "info",
      );
      return saveGame(ctx, row, row.revealed, state);
    },
  }),

  cancelOrder: defineAction({
    description: "取消待成交委託（尚未推進下一根前）。",
    request: z.object({ gameId: z.number().int().positive() }),
    response: gameStateSchema,
    async handler(ctx, args): Promise<GameState> {
      const { row, state } = await loadGame(ctx, args.gameId);
      if (!state.pending) throw new Error("沒有待成交委託");
      pushEvent(state, row.revealed - 1, "order", `已取消委託：${KIND_LABEL[state.pending.kind]} ${state.pending.lots} 張`, "info");
      state.pending = null;
      return saveGame(ctx, row, row.revealed, state);
    },
  }),

  setFeeDiscount: defineAction({
    description: "調整手續費折數（0.1–1，例如0.6=6折），影響之後的成交。",
    request: z.object({
      gameId: z.number().int().positive(),
      feeDiscount: z.number().min(0.1).max(1),
    }),
    response: gameStateSchema,
    async handler(ctx, args): Promise<GameState> {
      const { row, state } = await loadGame(ctx, args.gameId);
      state.feeDiscount = args.feeDiscount;
      state.settings.cost.feeDiscount = args.feeDiscount;
      return saveGame(ctx, row, row.revealed, state);
    },
  }),

  updateSettings: defineAction({
    description: "更新交易成本（手續費率/折扣/證交稅/當沖稅/滑價）與風控設定（停損停利模式、單筆風險、熔斷、部位上限），影響之後的成交。",
    request: z.object({ gameId: z.number().int().positive(), settings: settingsSchema }),
    response: gameStateSchema,
    async handler(ctx, args): Promise<GameState> {
      const { row, state } = await loadGame(ctx, args.gameId);
      state.settings = mergeSettings(args.settings);
      state.feeDiscount = state.settings.cost.feeDiscount;
      pushEvent(state, row.revealed - 1, "info", "交易成本與風控設定已更新，之後的成交自動套用", "info");
      return saveGame(ctx, row, row.revealed, state);
    },
  }),

  getStockList: defineAction({
    description: "回測可選標的清單：台股48檔＋0050（還原權息日K 2019–2026）。",
    request: z.object({}),
    response: z.object({
      stocks: z.array(z.object({ code: z.string(), name: z.string() })),
    }),
    async handler() {
      const stocks = realStocks().map((s) => ({ code: s.code, name: s.name }));
      stocks.push({ code: "0050", name: "元大台灣50" });
      return { stocks };
    },
  }),

  runBacktest: defineAction({
    description: "策略回測（防自欺）：樣本內外切分（預設70/30）、滾動測試5段、參數熱力圖（樣本外報酬）、蒙地卡羅1000次；訊號收盤產生、次日開盤成交，套用成本/滑價/漲跌停/量能限制。",
    request: z.object({
      code: z.string().max(10),
      strategy: z.enum(["breakout", "supportBounce", "maCross", "rsiRevert"]),
      lookback: z.number().int().min(5).max(120),
      stopPct: z.number().min(0.5).max(30),
      takeProfitPct: z.number().min(0).max(100),
      maxRiskPct: z.number().min(0).max(20),
      splitPct: z.number().min(50).max(90).default(70),
      settings: settingsSchema.optional(),
    }),
    response: z.object({
      code: z.string(),
      name: z.string(),
      bars: z.number(),
      startDate: z.string(),
      endDate: z.string(),
      splitDate: z.string(),
      inSample: z.object({
        returnPct: z.number(), finalEquity: z.number(), trades: z.number(),
        winRate: z.number().nullable(), maxDrawdownPct: z.number(),
        sharpe: z.number().nullable(), expectancy: z.number().nullable(),
      }),
      outSample: z.object({
        returnPct: z.number(), finalEquity: z.number(), trades: z.number(),
        winRate: z.number().nullable(), maxDrawdownPct: z.number(),
        sharpe: z.number().nullable(), expectancy: z.number().nullable(),
      }),
      full: z.object({
        returnPct: z.number(), finalEquity: z.number(), trades: z.number(),
        winRate: z.number().nullable(), maxDrawdownPct: z.number(),
        sharpe: z.number().nullable(), expectancy: z.number().nullable(),
        equityCurve: z.array(z.number()),
      }),
      benchmarkReturnPct: z.number(),
      walkForward: z.array(z.object({
        label: z.string(), returnPct: z.number(), trades: z.number(), winRate: z.number().nullable(),
      })),
      heatmap: z.object({
        lookbacks: z.array(z.number()),
        stopPcts: z.array(z.number()),
        cells: z.array(z.array(z.number())), // [stopPct列][lookback欄] 樣本外報酬%
      }),
      monteCarlo: z.object({
        paths: z.number(), p5ReturnPct: z.number(), p50ReturnPct: z.number(),
        p95ReturnPct: z.number(), probLossPct: z.number(),
        medianMaxDrawdownPct: z.number(), p95MaxDrawdownPct: z.number(),
      }).nullable(),
      recentTrades: z.array(z.object({
        entryDate: z.string(), exitDate: z.string(), lots: z.number(),
        entryPrice: z.number(), exitPrice: z.number(), pnl: z.number(),
      })),
    }),
    async handler(ctx, args) {
      void ctx;
      const settings = mergeSettings(args.settings);
      let stock = realStocks().find((s) => s.code === args.code);
      if (!stock && args.code === "0050") {
        const [, name = "元大台灣50", rest = ""] = BENCHMARK_0050_DATA.split("|");
        stock = {
          code: "0050",
          name,
          bars: rest.split(";").map((part) => {
            const f = part.split(",");
            return {
              date: Number(f[0] ?? 0), open: Number(f[1] ?? 0), high: Number(f[2] ?? 0),
              low: Number(f[3] ?? 0), close: Number(f[4] ?? 0), volume: Number(f[5] ?? 0),
            };
          }),
        };
      }
      if (!stock) throw new Error("找不到這檔股票");
      const bars = stock.bars;
      const params: BacktestParams = {
        strategy: args.strategy,
        lookback: args.lookback,
        stopPct: args.stopPct,
        takeProfitPct: args.takeProfitPct,
        maxRiskPct: args.maxRiskPct,
        cost: settings.cost,
      };
      const splitIdx = Math.floor(bars.length * (args.splitPct / 100));
      const summarize = (r: BacktestResult) => ({
        returnPct: r.returnPct,
        finalEquity: r.finalEquity,
        trades: r.trades,
        winRate: r.winRate,
        maxDrawdownPct: r.maxDrawdownPct,
        sharpe: r.sharpe,
        expectancy: r.expectancy,
      });
      const inSample = runBacktestSegment(bars, 0, splitIdx, params);
      const outSample = runBacktestSegment(bars, splitIdx, bars.length, params);
      const full = runBacktestSegment(bars, 0, bars.length, params);

      const firstClose = bars[0]?.close ?? 1;
      const lastClose = bars[bars.length - 1]?.close ?? firstClose;
      const benchmarkReturnPct = (lastClose / firstClose - 1) * 100;

      const folds = 5;
      const walkForward = Array.from({ length: folds }, (_, f) => {
        const from = Math.floor((bars.length * f) / folds);
        const to = Math.floor((bars.length * (f + 1)) / folds);
        const r = runBacktestSegment(bars, from, to, params);
        return {
          label: `${fmtDate(bars[from]?.date ?? 0)}–${fmtDate(bars[to - 1]?.date ?? 0)}`,
          returnPct: r.returnPct,
          trades: r.trades,
          winRate: r.winRate,
        };
      });

      const lookbacks = [10, 20, 30, 40, 60];
      const stopPcts = [2, 3, 5, 8, 12];
      const cells = stopPcts.map((sp) =>
        lookbacks.map((lb) => {
          const r = runBacktestSegment(bars, splitIdx, bars.length, { ...params, lookback: lb, stopPct: sp });
          return Math.round(r.returnPct * 10) / 10;
        }),
      );

      return {
        code: stock.code,
        name: stock.name,
        bars: bars.length,
        startDate: fmtDate(bars[0]?.date ?? 0),
        endDate: fmtDate(bars[bars.length - 1]?.date ?? 0),
        splitDate: fmtDate(bars[splitIdx]?.date ?? 0),
        inSample: summarize(inSample),
        outSample: summarize(outSample),
        full: { ...summarize(full), equityCurve: full.equityCurve },
        benchmarkReturnPct,
        walkForward,
        heatmap: { lookbacks, stopPcts, cells },
        monteCarlo: monteCarlo(full.tradeList, 20261229),
        recentTrades: full.tradeList.slice(-15).reverse().map((t) => ({
          entryDate: fmtDate(t.entryDate),
          exitDate: fmtDate(t.exitDate),
          lots: t.lots,
          entryPrice: t.entryPrice,
          exitPrice: t.exitPrice,
          pnl: t.pnl,
        })),
      };
    },
  }),

  getLearningStats: defineAction({
    description: "復盤統計：各進場理由與情緒標籤的勝率和損益、錯誤標籤（追高/沒停損/凹單/過度交易）次數、每月損益與損失（以遊玩月份計）。",
    request: z.object({}),
    response: z.object({
      totalTrades: z.number(),
      byReason: z.array(z.object({
        label: z.string(), trades: z.number(), winRate: z.number().nullable(), pnl: z.number(),
      })),
      byEmotion: z.array(z.object({
        label: z.string(), trades: z.number(), winRate: z.number().nullable(), pnl: z.number(),
      })),
      errorTags: z.array(z.object({ tag: z.string(), count: z.number() })),
      monthly: z.array(z.object({
        month: z.string(), trades: z.number(), pnl: z.number(), loss: z.number(),
      })),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const me = playerOf(ctx).key;
      const rows = (await db.select().from(schema.games)).filter(
        (row) => gamePlayerKey(row) === me && !isPracticeGame(row.pattern),
      );
      type Agg = { trades: number; wins: number; pnl: number };
      const byReason = new Map<string, Agg>();
      const byEmotion = new Map<string, Agg>();
      const tagCounts = new Map<string, number>();
      const monthly = new Map<string, { trades: number; pnl: number; loss: number }>();
      let totalTrades = 0;
      const add = (map: Map<string, Agg>, key: string, pnl: number) => {
        const a = map.get(key) ?? { trades: 0, wins: 0, pnl: 0 };
        a.trades += 1;
        if (pnl > 0) a.wins += 1;
        a.pnl += pnl;
        map.set(key, a);
      };
      for (const row of rows) {
        const state = parseState(row.stateJson);
        const created = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
        const month = `${created.getFullYear()}/${String(created.getMonth() + 1).padStart(2, "0")}`;
        for (const ep of state.episodes) {
          if (!ep.review) continue;
          totalTrades += 1;
          add(byReason, ep.reason, ep.cashflow);
          add(byEmotion, ep.emotion, ep.cashflow);
          for (const tag of ep.review.errorTags) {
            tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
          }
          const m = monthly.get(month) ?? { trades: 0, pnl: 0, loss: 0 };
          m.trades += 1;
          m.pnl += ep.cashflow;
          if (ep.cashflow < 0) m.loss += -ep.cashflow;
          monthly.set(month, m);
        }
      }
      const toList = (map: Map<string, Agg>) =>
        [...map.entries()]
          .map(([label, a]) => ({
            label,
            trades: a.trades,
            winRate: a.trades ? (a.wins / a.trades) * 100 : null,
            pnl: Math.round(a.pnl),
          }))
          .sort((x, y) => y.trades - x.trades);
      return {
        totalTrades,
        byReason: toList(byReason),
        byEmotion: toList(byEmotion),
        errorTags: ["追高", "沒停損", "凹單", "過度交易"].map((tag) => ({
          tag,
          count: tagCounts.get(tag) ?? 0,
        })),
        monthly: [...monthly.entries()]
          .map(([month, m]) => ({ month, trades: m.trades, pnl: Math.round(m.pnl), loss: Math.round(m.loss) }))
          .sort((a, b) => a.month.localeCompare(b.month)),
      };
    },
  }),

  getProfile: defineAction({
    description:
      "我的個人資料：暱稱、自訂頭像（顏色/圖示/外框/上傳照片）、座右銘、裝備稱號與稱號櫃解鎖狀態、等級經驗、跨局累計損益（總獲利/總虧損/總損益分開計）、勝率、連勝、最佳單局、各模式戰績、成就與最近戰績。只算自己已完成的局。",
    request: z.object({}),
    response: profileResponse,
    async handler(ctx): Promise<z.infer<typeof profileResponse>> {
      const identity = playerOf(ctx);
      return buildProfile(ctx, identity.key, identity);
    },
  }),

  getPlayerProfile: defineAction({
    description:
      "看某位玩家的公開個人資料（從排行榜點開）：暱稱、自訂頭像、座右銘、等級、名次、跨局累計損益、勝率、連勝、各模式戰績、成就與最近戰績。playerId 是排行榜回傳的公開 ID。",
    request: z.object({ playerId: z.string().min(1).max(64) }),
    response: profileResponse,
    async handler(ctx, args): Promise<z.infer<typeof profileResponse>> {
      const identity = playerOf(ctx);
      const db = ctx.db<typeof schema>();
      const [playerRows, finishedRows] = await Promise.all([
        db.select().from(schema.players),
        db.select().from(schema.games).where(eq(schema.games.finished, 1)),
      ]);
      const candidates = new Set<string>(["owner", "guest"]);
      for (const p of playerRows) candidates.add(p.playerKey);
      for (const row of finishedRows) candidates.add(gamePlayerKey(row));
      const targetKey = [...candidates].find(
        (key) => publicPlayerId(key) === args.playerId,
      );
      if (!targetKey) throw new Error("找不到這位玩家，可能已經不在排行榜上了。");
      return buildProfile(ctx, targetKey, identity, { playerRows, finishedRows });
    },
  }),

  updateProfile: defineAction({
    description:
      "更新我的個人資料：暱稱（最多12字，每30天免費改1次，之後用改暱稱卡）、頭像顏色、頭像圖示、頭像外框（含商店購買款）、座右銘（最多40字）、裝備稱號（null 為不裝備，未解鎖的稱號會被擋下）。只能改自己的。",
    request: z.object({
      nickname: z.string().trim().min(1, "暱稱不能空白").max(12, "暱稱最多12字"),
      avatar: z.enum(AVATARS),
      avatarIcon: z.enum(AVATAR_ICONS),
      avatarFrame: z.enum(AVATAR_FRAMES),
      motto: z.string().trim().max(40, "座右銘最多40字"),
      equippedTitleId: z.enum(PLAYER_TITLE_IDS).nullable(),
    }),
    response: z.object({
      nickname: z.string(),
      avatar: z.enum(AVATARS),
      avatarIcon: z.enum(AVATAR_ICONS),
      avatarFrame: z.enum(AVATAR_FRAMES),
      motto: z.string(),
      equippedTitleId: z.enum(PLAYER_TITLE_IDS).nullable(),
    }),
    async handler(ctx, args) {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const identity = playerOf(ctx);
      const existing = await ensurePlayer(ctx, identity);
      if (!existing) throw new Error("個人資料建立失敗，請再試一次");
      const db = ctx.db<typeof schema>();
      // 頭像框稀有度解鎖驗證：沒達等級/成就不能選。
      const finishedRows = await db
        .select()
        .from(schema.games)
        .where(eq(schema.games.finished, 1));
      const stats = statsOfGames(
        finishedRows.filter((row) => gamePlayerKey(row) === identity.key),
      );
      const unlockedAchievements = new Set(
        achievementsOf(stats)
          .filter((a) => a.unlocked)
          .map((a) => a.id),
      );
      const wallet = await loadWallet(ctx, identity, stats);
      // 已裝備著的外框可保留（舊資料或規則調整時不擋儲存），
      // 但不能新選還沒解鎖的外框。
      if (
        args.avatarFrame !== existing.avatarFrame &&
        !frameUnlocked(
          args.avatarFrame,
          levelOf(stats.totalXp).level,
          unlockedAchievements,
          ownedShopVisuals(wallet.save, "frame"),
        )
      ) {
        throw new Error(
          `這個頭像框還沒解鎖：${FRAME_UNLOCKS[args.avatarFrame].condition}。`,
        );
      }
      // 稱號解鎖驗證：沒達成就/等級/名次不能裝備。例外是原本就裝備著的
      // 名次稱號掉名次時，保留原裝備不擋儲存（顯示暫停、回名次恢復）。
      if (args.equippedTitleId !== null && args.equippedTitleId !== existing.equippedTitle) {
        const playerRows = await db.select().from(schema.players);
        const def = PLAYER_TITLES.find((t) => t.id === args.equippedTitleId);
        const titleCtx: TitleContext = {
          stats,
          level: levelOf(stats.totalXp).level,
          rank: allTimeRankMap(finishedRows, playerRows).get(identity.key) ?? null,
          achievements: unlockedAchievements,
          ownedShopTitles: ownedShopVisuals(wallet.save, "title"),
        };
        if (!def || !def.unlocked(titleCtx)) {
          throw new Error(
            `這個稱號還沒解鎖：${def?.condition ?? "條件未達成"}。`,
          );
        }
      }
      // 改暱稱（批次 B）：每 30 天免費 1 次，之後用改暱稱卡。
      // 第一次從預設暱稱改成自己的名字不消耗免費額度。
      let nicknameConsumed: "free" | "card" | null = null;
      if (
        args.nickname !== existing.nickname &&
        existing.nickname !== identity.defaultNickname
      ) {
        const nick = nicknameFreeInfo(wallet.save);
        if (nick.freeAvailable) {
          nicknameConsumed = "free";
        } else if (wallet.save.tickets.nicknameCards > 0) {
          nicknameConsumed = "card";
        } else {
          const nextDate = nick.nextFreeAtMs
            ? new Date(nick.nextFreeAtMs).toLocaleDateString("zh-TW", {
                timeZone: "Asia/Taipei",
              })
            : "30 天後";
          throw new Error(
            `暱稱每 30 天可免費改 1 次，下次免費改名是 ${nextDate}；也可以到 K錢商店買改暱稱卡（50 K錢）立刻改。其他欄位先把暱稱改回「${existing.nickname}」就能儲存。`,
          );
        }
      }
      const [updated] = await db
        .update(schema.players)
        .set({
          nickname: args.nickname,
          avatar: args.avatar,
          avatarIcon: args.avatarIcon,
          avatarFrame: args.avatarFrame,
          motto: args.motto,
          equippedTitle: args.equippedTitleId,
          updatedAt: new Date(),
        })
        .where(eq(schema.players.playerKey, identity.key))
        .returning();
      if (!updated) throw new Error("儲存失敗，請再試一次");
      if (nicknameConsumed === "free") {
        wallet.save.nicknameChange.lastFreeAt = new Date().toISOString();
        await persistWallet(ctx, wallet.playerKey, wallet.balance, wallet.save);
      } else if (nicknameConsumed === "card") {
        wallet.save.tickets.nicknameCards -= 1;
        await persistWallet(ctx, wallet.playerKey, wallet.balance, wallet.save);
      }
      ctx.invalidateQueries();
      const display = avatarDisplayOf(updated);
      return {
        nickname: updated.nickname,
        avatar: display.avatar,
        avatarIcon: display.avatarIcon,
        avatarFrame: display.avatarFrame,
        motto: updated.motto,
        equippedTitleId: (
          PLAYER_TITLE_IDS.includes(updated.equippedTitle as PlayerTitleId)
            ? updated.equippedTitle
            : null
        ) as PlayerTitleId | null,
      };
    },
  }),

  setAvatarImage: defineAction({
    description:
      "上傳我的頭像照片（JPEG/PNG/WebP，base64；前端先裁成正方形縮圖再送）。只能改自己的，舊照片會被取代。",
    request: z.object({
      dataBase64: z.string().min(1).max(700_000, "照片太大了，換一張小一點的"),
      mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    }),
    response: z.object({ avatarImageUrl: z.string() }),
    async handler(ctx, args) {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const identity = playerOf(ctx);
      const existing = await ensurePlayer(ctx, identity);
      if (!existing) throw new Error("個人資料建立失敗，請再試一次");
      let bytes: Uint8Array;
      try {
        const binary = atob(args.dataBase64);
        bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      } catch {
        throw new Error("這張照片讀不出來，換一張 JPG 或 PNG 試試。");
      }
      const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
      const isPng =
        bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
      const isWebp =
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
      const matches =
        (args.mimeType === "image/jpeg" && isJpeg) ||
        (args.mimeType === "image/png" && isPng) ||
        (args.mimeType === "image/webp" && isWebp);
      if (!matches || bytes.length === 0) {
        throw new Error("這張照片讀不出來，換一張 JPG 或 PNG 試試。");
      }
      const ext = args.mimeType === "image/png" ? "png" : args.mimeType === "image/webp" ? "webp" : "jpg";
      const blobKey = `avatars/${publicPlayerId(identity.key)}-${Date.now()}.${ext}`;
      await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.players)
        .set({ avatarBlobKey: blobKey, updatedAt: new Date() })
        .where(eq(schema.players.playerKey, identity.key));
      if (existing.avatarBlobKey && existing.avatarBlobKey !== blobKey) {
        try {
          await ctx.blobs.delete(existing.avatarBlobKey);
        } catch {
          // 舊照片刪不掉不影響新頭像。
        }
      }
      ctx.invalidateQueries();
      return { avatarImageUrl: await ctx.blobs.getUrl(blobKey) };
    },
  }),

  removeAvatarImage: defineAction({
    description: "移除我的頭像照片，回到圖示/顏色頭像。只能改自己的。",
    request: z.object({}),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx): Promise<{ ok: true }> {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const identity = playerOf(ctx);
      const existing = await ensurePlayer(ctx, identity);
      if (!existing) throw new Error("個人資料建立失敗，請再試一次");
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.players)
        .set({ avatarBlobKey: null, updatedAt: new Date() })
        .where(eq(schema.players.playerKey, identity.key));
      if (existing.avatarBlobKey) {
        try {
          await ctx.blobs.delete(existing.avatarBlobKey);
        } catch {
          // 刪不掉不影響顯示，紀錄已清掉。
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getLeaderboard: defineAction({
    description:
      "排行榜：所有玩家依累計損益排名（全部時間或本週，週一重置），含等級、勝率、平均檢討分、連勝、最佳單局、裝備稱號與全部時間名次；另附單局最佳戰績榜。只計已完成局，含費稅。",
    request: z.object({
      period: z.enum(["all", "week"]).default("all"),
    }),
    response: z.object({
      period: z.enum(["all", "week"]),
      weekStartMs: z.number(),
      entries: z.array(
        z.object({
          rank: z.number(),
          playerId: z.string(),
          nickname: z.string(),
          avatar: z.enum(AVATARS),
          avatarIcon: z.enum(AVATAR_ICONS),
          avatarFrame: z.enum(AVATAR_FRAMES),
          avatarImageUrl: z.string().nullable(),
          motto: z.string(),
          // 目前實際顯示的裝備稱號（名次稱號掉名次時為 null）。
          equippedTitle: titleObjectSchema.nullable(),
          nameplateStyle: z.string().nullable(),
          // 全部時間累計損益名次（本週榜也回這個，名次稱號看它）。
          allTimeRank: z.number().nullable(),
          isMe: z.boolean(),
          isOwner: z.boolean(),
          level: z.number(),
          title: z.string(),
          totalXp: z.number(),
          gamesFinished: z.number(),
          gameWinRate: z.number().nullable(),
          totalTrades: z.number(),
          avgScore: z.number().nullable(),
          totalPnl: z.number(),
          totalProfit: z.number(),
          totalLoss: z.number(),
          bestGamePnl: z.number().nullable(),
          currentStreak: z.number(),
          recentForm: z.array(z.enum(["W", "L", "D"])),
        }),
      ),
      bestGames: z.array(
        z.object({
          playerId: z.string(),
          nickname: z.string(),
          avatar: z.enum(AVATARS),
          avatarIcon: z.enum(AVATAR_ICONS),
          avatarFrame: z.enum(AVATAR_FRAMES),
          avatarImageUrl: z.string().nullable(),
          equippedTitle: titleObjectSchema.nullable(),
          nameplateStyle: z.string().nullable(),
          isMe: z.boolean(),
          mode: z.enum(["intraday", "swing", "real"]),
          label: z.string(),
          challengeTitle: z.string().nullable(),
          pnl: z.number(),
          returnPct: z.number(),
          avgScore: z.number().nullable(),
          finishedAtMs: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const identity = playerOf(ctx);
      const weekStartMs = taipeiWeekStartMs();
      const [finishedRows, playerRows] = await Promise.all([
        db.select().from(schema.games).where(eq(schema.games.finished, 1)),
        db.select().from(schema.players),
      ]);
      // 舊局沒有 finished_at，用開局時間近似完成時間（多半同一天打完），
      // 和個人頁最近戰績顯示的日期同一套算法。
      const inPeriod =
        args.period === "week"
          ? finishedRows.filter(
              (row) => (row.finishedAt ?? row.createdAt).getTime() >= weekStartMs,
            )
          : finishedRows;
      const profileOf = new Map(playerRows.map((p) => [p.playerKey, p]));
      // 頭像照片網址先一次查好，displayOf 保持同步。
      const imageUrlOf = new Map<string, string | null>();
      await Promise.all(
        playerRows
          .filter((p) => p.avatarBlobKey)
          .map(async (p) => {
            imageUrlOf.set(p.playerKey, await avatarImageUrlOf(ctx, p.avatarBlobKey));
          }),
      );
      const displayOf = (key: string) => {
        const p = profileOf.get(key);
        const display = avatarDisplayOf(p);
        return {
          playerId: publicPlayerId(key),
          nickname:
            p?.nickname ??
            (key === "owner" ? "主人玩家" : key === "guest" ? "訪客玩家" : "朋友玩家"),
          avatar: display.avatar,
          avatarIcon: display.avatarIcon,
          avatarFrame: display.avatarFrame,
          avatarImageUrl: imageUrlOf.get(key) ?? null,
          motto: p?.motto ?? "",
          nameplateStyle: equippedVisual(parseSave(p?.saveJson), "nameplate"),
        };
      };

      const byPlayer = new Map<string, typeof inPeriod>();
      for (const row of inPeriod) {
        const key = gamePlayerKey(row);
        const list = byPlayer.get(key) ?? [];
        list.push(row);
        byPlayer.set(key, list);
      }
      // 本週榜只算本週戰績；等級與經驗值永遠是生涯累計，另外算。
      const careerByPlayer = new Map<string, typeof finishedRows>();
      for (const row of finishedRows) {
        const key = gamePlayerKey(row);
        const list = careerByPlayer.get(key) ?? [];
        list.push(row);
        careerByPlayer.set(key, list);
      }

      // 裝備稱號顯示看生涯戰績＋全部時間名次（本週榜也一樣）。
      const rankMap = allTimeRankMap(finishedRows, playerRows);
      const careerStatsOf = new Map(
        [...careerByPlayer.entries()].map(([key, rows]) => [key, statsOfGames(rows)]),
      );
      const equippedTitleOfKey = new Map(
        [...careerStatsOf.entries()].map(([key, career]) => [
          key,
          equippedTitleOf(profileOf.get(key)?.equippedTitle, {
            stats: career,
            level: levelOf(career.totalXp).level,
            rank: rankMap.get(key) ?? null,
            achievements: new Set(
              achievementsOf(career)
                .filter((a) => a.unlocked)
                .map((a) => a.id),
            ),
            ownedShopTitles: ownedShopVisuals(
              parseSave(profileOf.get(key)?.saveJson),
              "title",
            ),
          }),
        ]),
      );

      const entries = [...byPlayer.entries()]
        .map(([key, rows]) => {
          const s = statsOfGames(rows);
          const career = careerStatsOf.get(key) ?? s;
          const lv = levelOf(career.totalXp);
          return {
            key,
            ...displayOf(key),
            equippedTitle: equippedTitleOfKey.get(key) ?? null,
            allTimeRank: rankMap.get(key) ?? null,
            isMe: key === identity.key,
            isOwner: key === "owner",
            level: lv.level,
            title: lv.title,
            totalXp: career.totalXp,
            gamesFinished: s.gamesFinished,
            gameWinRate: s.gamesFinished ? (s.gamesWon / s.gamesFinished) * 100 : null,
            totalTrades: s.totalTrades,
            avgScore: s.avgScore,
            totalPnl: s.totalPnl,
            totalProfit: s.totalProfit,
            totalLoss: s.totalLoss,
            bestGamePnl: s.bestGamePnl,
            currentStreak: displayStreakOf(
              s,
              parseSave(profileOf.get(key)?.saveJson).tickets.protectedGameIds,
            ),
            recentForm: s.recentForm,
          };
        })
        .sort(
          (a, b) =>
            b.totalPnl - a.totalPnl ||
            b.totalXp - a.totalXp ||
            a.nickname.localeCompare(b.nickname, "zh-TW"),
        )
        .map(({ key: _key, ...entry }, i) => ({ rank: i + 1, ...entry }));

      const bestGames = [...byPlayer.entries()]
        .flatMap(([key, rows]) => {
          const display = displayOf(key);
          return statsOfGames(rows).results.map((r) => ({
            playerId: display.playerId,
            nickname: display.nickname,
            avatar: display.avatar,
            avatarIcon: display.avatarIcon,
            avatarFrame: display.avatarFrame,
            avatarImageUrl: display.avatarImageUrl,
            equippedTitle: equippedTitleOfKey.get(key) ?? null,
            nameplateStyle: display.nameplateStyle,
            isMe: key === identity.key,
            mode: r.mode,
            label: r.label,
            challengeTitle: r.challengeTitle,
            pnl: r.pnl,
            returnPct: r.returnPct,
            avgScore: r.avgScore,
            finishedAtMs: r.finishedAtMs,
          }));
        })
        .filter((g) => g.pnl > 0)
        .sort((a, b) => b.pnl - a.pnl)
        .slice(0, 10);

      return { period: args.period, weekStartMs, entries, bestGames };
    },
  }),

  getKmoney: defineAction({
    description:
      "我的 K錢錢包：餘額、今日已獲得/每日上限、連續天數、每週任務進度、新手教學與引導關進度、流水帳（最近200筆）與獲得規則數值。首次呼叫會做存檔遷移：舊玩家補發早期玩家禮50 K錢，既有戰績/頭像框/稱號完整保留。K錢與模擬本金分離、不進排行榜。",
    request: z.object({}),
    response: kmoneyWalletSchema,
    async handler(ctx): Promise<z.infer<typeof kmoneyWalletSchema>> {
      const identity = playerOf(ctx);
      const stats = await loadPlayerStats(ctx, identity.key);
      const wallet = await loadWallet(ctx, identity, stats);
      return walletView(ctx, wallet, stats);
    },
  }),

  completeTutorial: defineAction({
    description:
      "完成或略過新手教學。走完教學領新手禮 +50 K錢（只領一次、不計入每日上限）；略過只標記已看過、不發禮，之後可從說明頁重看再領。",
    request: z.object({ skipped: z.boolean() }),
    response: kmoneyWalletSchema,
    async handler(ctx, args): Promise<z.infer<typeof kmoneyWalletSchema>> {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const identity = playerOf(ctx);
      const stats = await loadPlayerStats(ctx, identity.key);
      const wallet = await loadWallet(ctx, identity, stats);
      wallet.save.tutorialDone = true;
      if (!args.skipped && !wallet.save.tutorialGiftClaimed) {
        wallet.save.tutorialGiftClaimed = true;
        applyLedger(
          wallet,
          "tutorial_gift",
          "新手禮（完成新手教學）",
          DATA.kmoney.earn.tutorialGift,
        );
      }
      await persistWallet(ctx, wallet.playerKey, wallet.balance, wallet.save);
      return walletView(ctx, wallet, stats);
    },
  }),

  claimReviewReward: defineAction({
    description:
      "領取本局「復盤看完」K錢 +3（每日前3局、結算當日有效）：在結算頁看完買賣差價動畫與檢討內容後呼叫，計入每日150上限。",
    request: z.object({ gameId: z.number().int().positive() }),
    response: z.object({
      granted: z.number(),
      balance: z.number(),
      todayEarned: z.number(),
      dailyCap: z.number(),
      message: z.string(),
    }),
    async handler(ctx, args) {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const { row, state } = await loadGame(ctx, args.gameId);
      const detail = state.kmoneyDetail;
      if (!row.finished || !detail) throw new Error("本局還沒結算，沒有復盤獎勵可領");
      const identity = playerOf(ctx);
      const wallet = await loadWallet(ctx, identity);
      const fail = (message: string) => ({
        granted: 0,
        balance: wallet.balance,
        todayEarned: wallet.save.dailyEarned.amount,
        dailyCap: DATA.kmoney.dailyCap,
        message,
      });
      if (detail.reviewClaimed) return fail("復盤獎勵已經領過了");
      if (!detail.reviewClaimable)
        return fail("這局沒有復盤獎勵（每日前 3 局才有，或本局未通過防刷條件）");
      if (detail.settledDate !== taipeiDateKey())
        return fail("復盤獎勵要在結算當天領取，這局已經過期了");
      const room = Math.max(0, DATA.kmoney.dailyCap - wallet.save.dailyEarned.amount);
      const granted = Math.min(DATA.kmoney.earn.reviewWatched, room);
      detail.reviewClaimed = true;
      detail.reviewClaimable = false;
      if (granted > 0) {
        applyLedger(
          wallet,
          `game:${row.id}:review_watched`,
          "復盤看完（差價動畫與檢討內容）",
          granted,
        );
        wallet.save.dailyEarned.amount += granted;
        detail.total += granted;
        detail.lines.push({
          key: "review_watched",
          label: "復盤看完",
          amount: granted,
          fullAmount: DATA.kmoney.earn.reviewWatched,
          countsToCap: true,
          note: granted < DATA.kmoney.earn.reviewWatched ? "今日上限只剩這麼多" : null,
        });
      } else {
        detail.missed.push({
          key: "review_watched",
          label: "復盤看完",
          reason: `未領：今日 K錢已達上限 ${DATA.kmoney.dailyCap}，明天再來。今天的練習仍會記入你的成長統計`,
        });
      }
      detail.balanceAfter = wallet.balance;
      detail.todayEarned = wallet.save.dailyEarned.amount;
      detail.capped = wallet.save.dailyEarned.amount >= DATA.kmoney.dailyCap;
      await persistWallet(ctx, wallet.playerKey, wallet.balance, wallet.save);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.games)
        .set({ stateJson: JSON.stringify(state) })
        .where(eq(schema.games.id, row.id));
      ctx.invalidateQueries();
      return {
        granted,
        balance: wallet.balance,
        todayEarned: wallet.save.dailyEarned.amount,
        dailyCap: DATA.kmoney.dailyCap,
        message:
          granted > 0
            ? `+${granted} K錢　復盤看完，做得好`
            : `今日 K錢已達上限 ${DATA.kmoney.dailyCap}，明天再來。今天的練習仍會記入你的成長統計`,
      };
    },
  }),

  getShop: defineAction({
    description:
      "K錢商店（批次 B）：六分頁商品（頭像框/稱號/名牌特效/戰績圖樣式/便利券/行情包）固定價格、擁有與裝備狀態、限購與限定期間、餘額與今日已獲得/上限、便利券持有數。只賣外觀與便利項目，不影響交易結果與排行榜成績；神話級不販售。",
    request: z.object({}),
    response: shopResponseSchema,
    async handler(ctx): Promise<ShopView> {
      const identity = playerOf(ctx);
      const wallet = await loadWallet(ctx, identity);
      return shopView(ctx, wallet);
    },
  }),

  buyShopItem: defineAction({
    description:
      "購買 K錢商店商品：伺服器驗證餘額（不足回報還差多少）、每週/30天限購、限定期間與是否已擁有，扣款寫入流水帳。便利券進庫存，其餘進擁有清單。",
    request: z.object({ itemId: z.string().min(1).max(40) }),
    response: z.object({
      shop: shopResponseSchema,
      purchased: z.object({
        itemId: z.string(),
        name: z.string(),
        price: z.number(),
        slot: z.string(),
        equippable: z.boolean(),
      }),
      message: z.string(),
    }),
    async handler(ctx, args) {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const item = shopItemById(args.itemId);
      if (!item) throw new Error("找不到這件商品");
      const identity = playerOf(ctx);
      const wallet = await loadWallet(ctx, identity);
      const save = wallet.save;
      const season = seasonState(item);
      if (season === "upcoming") {
        throw new Error(
          `「${item.name}」是${item.seasonLabel ?? "限定"}商品，${item.seasonFrom} 才上架。`,
        );
      }
      if (season === "ended") {
        throw new Error(
          `「${item.name}」是${item.seasonLabel ?? "限定"}商品，已於 ${item.seasonTo} 下架，不再販售。`,
        );
      }
      if (!isTicketItem(item) && save.ownedItems.includes(item.id)) {
        throw new Error(`「${item.name}」已經擁有了，不用重複購買。`);
      }
      if (
        item.weeklyLimit !== null &&
        (save.purchasedThisWeek[item.id] ?? 0) >= item.weeklyLimit
      ) {
        throw new Error(
          `「${item.name}」每週限購 ${item.weeklyLimit} 張，本週已達上限，週一重置。`,
        );
      }
      if (item.limitDays !== null) {
        const last = [...save.purchaseLog]
          .reverse()
          .find((p) => p.itemId === item.id);
        if (last) {
          const nextMs =
            new Date(last.time).getTime() +
            item.limitDays * 24 * 60 * 60 * 1000;
          if (nextMs > Date.now()) {
            throw new Error(
              `「${item.name}」每 ${item.limitDays} 天限購 1 張，下次可買是 ${new Date(nextMs).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei" })}。`,
            );
          }
        }
      }
      if (wallet.balance < item.price) {
        throw new Error(
          `K錢不足：還差 ${item.price - wallet.balance} K錢（目前 ${wallet.balance}，需要 ${item.price}）。完成局數做到停損與節制就能賺 K錢。`,
        );
      }
      applyLedger(wallet, `shop:${item.id}`, `購買「${item.name}」`, -item.price);
      if (isTicketItem(item)) {
        if (item.visual === "makeup") save.streak.makeupTickets += 1;
        else if (item.visual === "streak-save") save.tickets.streakSave += 1;
        else if (item.visual === "nickname") save.tickets.nicknameCards += 1;
      } else {
        save.ownedItems.push(item.id);
      }
      save.purchasedThisWeek[item.id] =
        (save.purchasedThisWeek[item.id] ?? 0) + 1;
      save.purchaseLog = [
        ...save.purchaseLog,
        { itemId: item.id, time: new Date().toISOString() },
      ].slice(-100);
      await persistWallet(ctx, wallet.playerKey, wallet.balance, save);
      ctx.invalidateQueries();
      const equippable = ["frame", "title", "nameplate", "card", "replay"].includes(
        item.slot,
      );
      return {
        shop: await shopView(ctx, wallet),
        purchased: {
          itemId: item.id,
          name: item.name,
          price: item.price,
          slot: item.slot,
          equippable,
        },
        message: equippable
          ? `已購買「${item.name}」，要現在裝備嗎？`
          : item.slot === "pack"
            ? `已購買「${item.name}」，可以開始練習了（不計排行榜與戰績）。`
            : `已購買「${item.name}」，已放入你的券庫存。`,
      };
    },
  }),

  equipShopItem: defineAction({
    description:
      "裝備或卸下商店外觀（頭像框/稱號/名牌特效/戰績圖樣式/復盤動畫風格）：itemId 為 null 表示卸下該槽位。伺服器驗證擁有，未購買不能裝備。",
    request: z.object({
      slot: z.enum(["frame", "title", "nameplate", "card", "replay"]),
      itemId: z.string().min(1).max(40).nullable(),
    }),
    response: z.object({ shop: shopResponseSchema, message: z.string() }),
    async handler(ctx, args) {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const identity = playerOf(ctx);
      const wallet = await loadWallet(ctx, identity);
      const save = wallet.save;
      let item: ShopItem | null = null;
      if (args.itemId !== null) {
        item = shopItemById(args.itemId);
        if (!item || item.slot !== args.slot) throw new Error("找不到這件商品");
        if (!save.ownedItems.includes(item.id)) {
          throw new Error(`還沒擁有「${item.name}」，先購買才能裝備。`);
        }
      }
      const db = ctx.db<typeof schema>();
      if (args.slot === "frame" || args.slot === "title") {
        await ensurePlayer(ctx, identity);
        await db
          .update(schema.players)
          .set(
            args.slot === "frame"
              ? {
                  avatarFrame: item ? item.visual : "none",
                  updatedAt: new Date(),
                }
              : {
                  equippedTitle: item ? item.visual : null,
                  updatedAt: new Date(),
                },
          )
          .where(eq(schema.players.playerKey, identity.key));
      } else if (item) {
        save.equipped[args.slot] = item.id;
        await persistWallet(ctx, wallet.playerKey, wallet.balance, save);
      } else {
        delete save.equipped[args.slot];
        await persistWallet(ctx, wallet.playerKey, wallet.balance, save);
      }
      ctx.invalidateQueries();
      return {
        shop: await shopView(ctx, wallet),
        message: item ? `已裝備「${item.name}」。` : "已卸下，回到預設樣式。",
      };
    },
  }),

  useMakeupTicket: defineAction({
    description:
      "使用補簽券：昨天漏掉連續天數、今天還沒完成局時，補上昨天讓連續天數不斷。沒有券或不需要補簽時回報原因。",
    request: z.object({}),
    response: z.object({ shop: shopResponseSchema, message: z.string() }),
    async handler(ctx) {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const identity = playerOf(ctx);
      const wallet = await loadWallet(ctx, identity);
      const save = wallet.save;
      if (save.streak.makeupTickets <= 0) {
        throw new Error("沒有補簽券，先到 K錢商店購買（80 K錢，每週限購 2 張）。");
      }
      if (!makeupEligible(save)) {
        const today = taipeiDateKey();
        const yesterday = taipeiDateKey(
          new Date(Date.now() - 24 * 60 * 60 * 1000),
        );
        if (save.streak.lastDate === today || save.streak.lastDate === yesterday) {
          throw new Error(
            `不需要補簽：連續天數 ${save.streak.days} 天沒有中斷，券先留著。`,
          );
        }
        throw new Error(
          "補簽券只能補昨天漏掉的一天（今天還沒完成局時使用）；中斷超過一天就重新累計，券先留著。",
        );
      }
      save.streak.makeupTickets -= 1;
      save.streak.days += 1;
      save.streak.lastDate = taipeiDateKey(
        new Date(Date.now() - 24 * 60 * 60 * 1000),
      );
      await persistWallet(ctx, wallet.playerKey, wallet.balance, save);
      ctx.invalidateQueries();
      return {
        shop: await shopView(ctx, wallet),
        message: `已使用補簽券：補上昨天，連續天數 ${save.streak.days} 天。今天完成一局會再 +1。`,
      };
    },
  }),

  setTicketAutoUse: defineAction({
    description:
      "設定連勝保護券是否自動使用：開啟時 2 連勝以上輸掉一局自動消耗 1 張保留連勝顯示；關閉時不消耗。",
    request: z.object({ autoUseStreakSave: z.boolean() }),
    response: z.object({ shop: shopResponseSchema, message: z.string() }),
    async handler(ctx, args) {
      if (isGuestViewer(ctx)) throw new Error(GUEST_MESSAGE);
      const identity = playerOf(ctx);
      const wallet = await loadWallet(ctx, identity);
      wallet.save.tickets.autoUseStreakSave = args.autoUseStreakSave;
      await persistWallet(ctx, wallet.playerKey, wallet.balance, wallet.save);
      ctx.invalidateQueries();
      return {
        shop: await shopView(ctx, wallet),
        message: args.autoUseStreakSave
          ? "連勝保護券自動使用已開啟：2 連勝以上輸掉一局會自動消耗 1 張。"
          : "連勝保護券自動使用已關閉：輸局不會消耗券。",
      };
    },
  }),

  debugKmoney: defineAction({
    description:
      "除錯用（僅空間主人）：手動加減 K錢餘額、重置今日上限、重置新手教學、重置引導關進度。調整都會寫入流水帳。",
    request: z.object({
      op: z.enum(["adjust", "resetDaily", "resetTutorial", "resetGuided"]),
      amount: z.number().int().min(-100000).max(100000).optional(),
    }),
    response: kmoneyWalletSchema,
    async handler(ctx, args): Promise<z.infer<typeof kmoneyWalletSchema>> {
      const viewer = ctx.viewer;
      const isOwner = !viewer || viewer.isOwner === true || viewer.source === "local";
      if (!isOwner || isGuestViewer(ctx)) throw new Error("除錯功能只有空間主人能用");
      const identity = playerOf(ctx);
      const stats = await loadPlayerStats(ctx, identity.key);
      const wallet = await loadWallet(ctx, identity, stats);
      if (args.op === "adjust") {
        const amount = args.amount ?? 0;
        if (amount === 0) throw new Error("調整金額不能是 0");
        applyLedger(wallet, "debug_adjust", "除錯手動調整", amount);
      } else if (args.op === "resetDaily") {
        wallet.save.dailyEarned = { date: taipeiDateKey(), amount: 0, rewardedGames: 0 };
      } else if (args.op === "resetTutorial") {
        wallet.save.tutorialDone = false;
        wallet.save.tutorialGiftClaimed = false;
      } else if (args.op === "resetGuided") {
        wallet.save.guidedRoundsDone = 0;
      }
      await persistWallet(ctx, wallet.playerKey, wallet.balance, wallet.save);
      return walletView(ctx, wallet, stats);
    },
  }),
} satisfies ActionsModule;
