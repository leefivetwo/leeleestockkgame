// @ts-nocheck
/* 外觀素材包 v1.0（使用者 2026-12-30 上傳 workspace/user/files/kline-assets.js，
   原樣整合）：K錢圖示、頭像框、名牌翅膀、Boss 圖示（批次 C 才用）、
   券類、稱號標籤、星星。程式繪製 SVG/CSS，無外部圖片。
   CSS 在 client/src/theme.css 的 kx- 區段（等同 injectCSS）。 */
/* =====================================================================
 * 裸K交易練習遊戲 — 外觀素材包 v1.0
 * 內容：K錢圖示、頭像框 9 款、名牌翅膀 4 款、Boss 圖示 5 隻、券類 2 款、
 *       稱號標籤樣式、星星。全部為程式繪製的 SVG／CSS，無外部圖片與字體。
 *
 * 使用方式（給開發工具）：
 *  1) 把本檔整段放進專案（或存成 kline-assets.js，用 <script src> 載入）
 *  2) 啟動時呼叫一次  KLINE_ASSETS.injectCSS()
 *  3) 取用（回傳字串，用 innerHTML 放進畫面即可）：
 *       KLINE_ASSETS.coin(24)                    K錢圖示
 *       KLINE_ASSETS.frame('FRAME_DRAGON', 96)   頭像框（覆蓋在頭像上）
 *       KLINE_ASSETS.wings('WING_LEGEND', 320)   名牌翅膀（名牌放在正中央）
 *       KLINE_ASSETS.boss('BOSS_1', 120)         Boss 圖示
 *       KLINE_ASSETS.ticket('TICKET_MAKEUP', 48) 券類圖示
 *       KLINE_ASSETS.titleChip('不追高','epic')  稱號標籤（HTML）
 *       KLINE_ASSETS.star(true, 20)              星星（true=已得）
 *       KLINE_ASSETS.render(id, size)            依 id 自動判斷類型
 *       KLINE_ASSETS.items                       商品清單（id、名稱、稀有度、價格、來源）
 *  4) 頭像框用法：外層容器 position:relative；頭像圖放在框內，大小為框的 80%
 *     （四周各留 10%），框的 SVG 蓋在最上層。
 *  5) 「減少動畫」：在 <html> 或 <body> 加上 class="reduce-motion"。
 *  6) 配色不使用紅綠作為 K錢相關色，避免與台股紅漲綠跌混淆。
 * ===================================================================== */
export const KLINE_ASSETS = (() => {
  const INK = '#1a1a1a';
  let _n = 0;
  const uid = p => p + (++_n);
  const rad = d => d * Math.PI / 180;
  const P = (r, d) => [+(50 + r * Math.sin(rad(d))).toFixed(2), +(50 - r * Math.cos(rad(d))).toFixed(2)];
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S = (w = 3) => `stroke="${INK}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
  const ring = (r, w, stroke, extra = '') => `<circle cx="50" cy="50" r="${r}" fill="none" stroke="${stroke}" stroke-width="${w}" ${extra}/>`;
  const outline = () => ring(48.5, 2.5, INK) + ring(39.5, 2.5, INK);
  const grad = (id, stops, x2 = 1, y2 = 1) =>
    `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;
  const spark = (x, y, s, delay = 0) =>
    `<path class="kx-twinkle" style="animation-delay:${delay}s" transform="translate(${x} ${y}) scale(${s})" d="M0,-4 L1,-1 L4,0 L1,1 L0,4 L-1,1 L-4,0 L-1,-1Z" fill="#fff" stroke="${INK}" stroke-width="0.8"/>`;
  const shine = (w = 5, op = 0.75) =>
    `<g class="kx-spin">${ring(44, w, '#fff', `stroke-dasharray="14 262" stroke-linecap="round" opacity="${op}"`)}</g>`;
  const svg = (inner, size, label, cls = '') =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" class="${cls}" role="img" aria-label="${esc(label)}">${inner}</svg>`;

  /* ---------- 稀有度 ---------- */
  const RARITY = {
    common: { name: '普通', color: '#9aa0a6' },
    rare: { name: '稀有', color: '#4aa3df' },
    epic: { name: '史詩', color: '#8e5be8' },
    legend: { name: '傳說', color: '#f5b700' },
    myth: { name: '神話', color: '#ff7bd5' }
  };

  /* ---------- 商品清單（價格 null = 不販售，只能靠 source 取得） ---------- */
  const items = [
    { id: 'FRAME_BASIC_01', type: 'frame', name: '木紋框', rarity: 'common', price: 100, source: 'shop' },
    { id: 'FRAME_RARE_01', type: 'frame', name: '海藍框', rarity: 'rare', price: 300, source: 'shop' },
    { id: 'FRAME_EPIC_01', type: 'frame', name: '紫晶框', rarity: 'epic', price: 800, source: 'shop' },
    { id: 'FRAME_LEGEND_01', type: 'frame', name: '金穗框', rarity: 'legend', price: 2000, source: 'shop' },
    { id: 'FRAME_DRAGON', type: 'frame', name: '龍鱗框', rarity: 'rare', price: null, source: 'boss_1_star3' },
    { id: 'FRAME_FROST', type: 'frame', name: '冰霜框', rarity: 'rare', price: null, source: 'boss_2_star3' },
    { id: 'FRAME_WEB', type: 'frame', name: '蛛網框', rarity: 'epic', price: null, source: 'boss_3_star3' },
    { id: 'FRAME_GRAVE', type: 'frame', name: '墓碑框', rarity: 'epic', price: null, source: 'boss_4_star3' },
    { id: 'FRAME_OCTOPUS', type: 'frame', name: '章魚框', rarity: 'legend', price: null, source: 'boss_5_star3' },
    { id: 'WING_RARE', type: 'wing', name: '藍羽翼', rarity: 'rare', price: 400, source: 'shop' },
    { id: 'WING_EPIC', type: 'wing', name: '紫羽翼', rarity: 'epic', price: 900, source: 'shop' },
    { id: 'WING_LEGEND', type: 'wing', name: '金羽翼', rarity: 'legend', price: 1500, source: 'shop' },
    { id: 'WING_MYTH', type: 'wing', name: 'Boss 獵人翅膀', rarity: 'myth', price: null, source: 'all_boss_clear' },
    { id: 'TICKET_MAKEUP', type: 'ticket', name: '補簽券', rarity: 'common', price: 80, source: 'shop', weeklyLimit: 2 },
    { id: 'TICKET_STREAK_SAVE', type: 'ticket', name: '連勝保護券', rarity: 'common', price: 120, source: 'shop', weeklyLimit: 1 },
    { id: 'BOSS_1', type: 'boss', name: '崩盤龍', rarity: 'epic', price: null, source: 'boss' },
    { id: 'BOSS_2', type: 'boss', name: '升息熊', rarity: 'epic', price: null, source: 'boss' },
    { id: 'BOSS_3', type: 'boss', name: '假突破蜘蛛', rarity: 'epic', price: null, source: 'boss' },
    { id: 'BOSS_4', type: 'boss', name: '跳空殭屍', rarity: 'epic', price: null, source: 'boss' },
    { id: 'BOSS_5', type: 'boss', name: '軋空章魚', rarity: 'epic', price: null, source: 'boss' }
  ];
  const byId = Object.fromEntries(items.map(i => [i.id, i]));

  /* ---------- 稱號清單（樣式由 titleChip 決定） ---------- */
  const titles = [
    { id: 'TITLE_01', name: '初出茅廬', rarity: 'common', price: 150, source: 'shop' },
    { id: 'TITLE_02', name: '紀律新星', rarity: 'common', price: 150, source: 'shop' },
    { id: 'TITLE_03', name: '停損學徒', rarity: 'rare', price: 400, source: 'shop' },
    { id: 'TITLE_04', name: '耐心的獵人', rarity: 'rare', price: 400, source: 'shop' },
    { id: 'TITLE_05', name: '回撤克星', rarity: 'epic', price: 800, source: 'shop' },
    { id: 'TITLE_06', name: '裸K信徒', rarity: 'epic', price: 800, source: 'shop' },
    { id: 'TITLE_B1', name: '逆風求生者', rarity: 'rare', price: null, source: 'boss_1_clear' },
    { id: 'TITLE_B2', name: '冬眠不爆倉', rarity: 'rare', price: null, source: 'boss_2_clear' },
    { id: 'TITLE_B3', name: '不追高', rarity: 'epic', price: null, source: 'boss_3_clear' },
    { id: 'TITLE_B4', name: '停損不遲到', rarity: 'epic', price: null, source: 'boss_4_clear' },
    { id: 'TITLE_B5', name: '空頭獵人', rarity: 'legend', price: null, source: 'boss_5_clear' },
    { id: 'TITLE_ALL', name: '裸K大師', rarity: 'myth', price: null, source: 'all_boss_clear' }
  ];

  /* ---------- K錢圖示 ---------- */
  const coin = (size = 24) => svg(
    `<circle cx="50" cy="50" r="45" fill="#F5B700" stroke="${INK}" stroke-width="5"/>` +
    `<circle cx="50" cy="50" r="36" fill="#FFD84D" stroke="${INK}" stroke-width="2.5"/>` +
    `<path d="M27,38 Q32,26 44,22" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".8"/>` +
    `<line x1="50" y1="22" x2="50" y2="78" ${S(5)}/>` +
    `<rect x="40" y="36" width="20" height="28" rx="2" fill="#fff" ${S(4)}/>`,
    size, 'K錢', 'kx-coin');

  /* ---------- 頭像框（透明中心，圓形頭像用） ---------- */
  const FRAMES = {
    FRAME_BASIC_01: () =>
      ring(44, 8, '#c68642') + ring(44, 1.6, '#8b5a2b', 'stroke-dasharray="7 10"') +
      ring(41.8, 1, '#e3b073', 'stroke-dasharray="3 12"') + outline() +
      [45, 135, 225, 315].map(d => { const [x, y] = P(44, d); return `<circle cx="${x}" cy="${y}" r="1.8" fill="#6b4423" stroke="${INK}" stroke-width="1"/>`; }).join(''),

    FRAME_RARE_01: () => {
      const g = uid('fr');
      return `<defs>${grad(g, [[0, '#9bdcff'], [1, '#2f7fc1']])}</defs>` +
        ring(44, 8, `url(#${g})`) + ring(44, 1.4, '#fff', 'stroke-dasharray="2 7" opacity=".85"') + shine() + outline();
    },

    FRAME_EPIC_01: () => {
      const g = uid('fe');
      const gem = d => { const [x, y] = P(44, d); return `<polygon points="${x},${y - 6} ${x + 4.6},${y} ${x},${y + 6} ${x - 4.6},${y}" fill="#f3e8ff" stroke="${INK}" stroke-width="1.8"/>`; };
      return `<defs>${grad(g, [[0, '#c9a6ff'], [1, '#5b2fb8']])}</defs>` +
        ring(44, 8, `url(#${g})`) + ring(44, 1.2, '#f3e8ff', 'stroke-dasharray="1 6" opacity=".8"') + shine(4.5, 0.6) + outline() +
        [0, 90, 180, 270].map(gem).join('') +
        spark(...P(44, 45), 1.1, 0) + spark(...P(44, 225), 1, 0.9);
    },

    FRAME_LEGEND_01: () => {
      const g = uid('fl');
      let leaves = '';
      for (let i = 0; i < 12; i++) {
        const d = i * 30; const [x, y] = P(44, d);
        leaves += `<ellipse cx="${x}" cy="${y}" rx="5.2" ry="2.3" transform="rotate(${d + 28} ${x} ${y})" fill="#ffe27a" stroke="${INK}" stroke-width="1.2"/>`;
      }
      return `<defs>${grad(g, [[0, '#fff1a8'], [0.5, '#f5b700'], [1, '#b8860b']])}</defs>` +
        ring(44, 8, `url(#${g})`) + shine(5.5, 0.9) + outline() + leaves +
        spark(...P(44, 20), 1.2, 0) + spark(...P(44, 200), 1.2, 0.8);
    },

    FRAME_DRAGON: () => {
      let scales = '';
      for (let i = 0; i < 24; i++) {
        const [x, y] = P(44, i * 15);
        scales += `<circle cx="${x}" cy="${y}" r="4.6" fill="${i % 2 ? '#2bb39a' : '#1f9a84'}" stroke="${INK}" stroke-width="1.3"/>`;
      }
      return ring(44, 8, '#12695a') + scales + shine(3.5, 0.55) +
        `<polygon points="34,9 30,1.5 42,5" fill="#fff3c4" ${S(1.6)}/><polygon points="66,9 70,1.5 58,5" fill="#fff3c4" ${S(1.6)}/>` +
        ring(48.5, 2.5, INK) + ring(39.5, 2.5, INK);
    },

    FRAME_FROST: () => {
      let crystals = '';
      for (let i = 0; i < 8; i++) {
        const d = i * 45; const [x, y] = P(44, d);
        crystals += `<polygon class="${i % 2 ? 'kx-twinkle' : ''}" style="animation-delay:${i * 0.2}s" points="0,-5 3,0 0,5 -3,0" transform="translate(${x} ${y}) rotate(${d})" fill="#fff" stroke="${INK}" stroke-width="1.2"/>`;
      }
      return ring(44, 8, '#cfefff') + ring(44, 1.4, '#7cc4ee', 'stroke-dasharray="5 6"') + outline() + crystals +
        spark(...P(44, 22), 1, 0.3) + spark(...P(44, 202), 1, 1);
    },

    FRAME_WEB: () => {
      let spokes = '';
      for (let i = 0; i < 16; i++) { const a = P(40, i * 22.5), b = P(48, i * 22.5); spokes += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#d9d0e8" stroke-width=".9"/>`; }
      const spider = `<g stroke="${INK}" stroke-width="1.3" stroke-linecap="round">` +
        `<line x1="47" y1="93" x2="42" y2="90"/><line x1="47" y1="95" x2="41" y2="96"/><line x1="47" y1="97" x2="42" y2="99.5"/><line x1="48" y1="92" x2="45" y2="88.5"/>` +
        `<line x1="53" y1="93" x2="58" y2="90"/><line x1="53" y1="95" x2="59" y2="96"/><line x1="53" y1="97" x2="58" y2="99.5"/><line x1="52" y1="92" x2="55" y2="88.5"/></g>` +
        `<circle cx="50" cy="94.5" r="3.8" fill="${INK}" stroke="#d9d0e8" stroke-width="1"/><circle cx="48.7" cy="93.6" r="0.9" fill="#ffd84d"/><circle cx="51.3" cy="93.6" r="0.9" fill="#ffd84d"/>`;
      return ring(44, 8, '#4b3a63') + spokes + ring(42, .7, '#d9d0e8') + ring(44.5, .7, '#d9d0e8') + ring(47, .7, '#d9d0e8') + outline() + spider;
    },

    FRAME_GRAVE: () => {
      let blocks = '';
      for (let i = 0; i < 20; i++) { const a = P(40.5, i * 18), b = P(47.5, i * 18); blocks += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#5b6168" stroke-width="1"/>`; }
      const cracks = `<polyline points="${P(47, 60).join(',')} ${P(44, 66).join(',')} ${P(46, 72).join(',')} ${P(41.5, 76).join(',')}" fill="none" ${S(1.2)}/>` +
        `<polyline points="${P(47, 200).join(',')} ${P(43.5, 206).join(',')} ${P(46, 213).join(',')}" fill="none" ${S(1.2)}/>`;
      const stone = `<path d="M44.5,12 L44.5,5 Q44.5,0.8 50,0.8 Q55.5,0.8 55.5,5 L55.5,12Z" fill="#cfd3d8" ${S(1.6)}/>` +
        `<line x1="50" y1="3" x2="50" y2="9" stroke="${INK}" stroke-width="1.3"/><line x1="47.6" y1="5.2" x2="52.4" y2="5.2" stroke="${INK}" stroke-width="1.3"/>`;
      return ring(44, 8, '#8d939a') + blocks + outline() + cracks + stone +
        `<ellipse class="kx-twinkle" cx="50" cy="92" rx="22" ry="3.6" fill="#fff" opacity=".45"/>`;
    },

    FRAME_OCTOPUS: () => {
      const g = uid('fo');
      let suckers = '';
      for (let i = 0; i < 24; i++) { const [x, y] = P(44, i * 15 + 7.5); suckers += `<circle cx="${x}" cy="${y}" r="1.5" fill="#ffd1ec" stroke="${INK}" stroke-width=".8"/>`; }
      const eye = (x) => `<circle cx="${x}" cy="7.5" r="4.6" fill="#fff" ${S(1.6)}/><circle cx="${x + (x < 50 ? 0.9 : -0.9)}" cy="8.3" r="2" fill="${INK}"/>`;
      return `<defs>${grad(g, [[0, '#b57bff'], [1, '#f15bb5']])}</defs>` +
        ring(44, 8, `url(#${g})`) + suckers + shine(5, 0.8) + outline() + eye(41) + eye(59) +
        spark(...P(44, 150), 1.2, 0) + spark(...P(44, 330), 1.1, 0.7);
    }
  };
  const frame = (id, size = 96) => svg(FRAMES[id] ? FRAMES[id]() : '', size, byId[id] ? byId[id].name : id, 'kx-frame');

  /* ---------- 名牌翅膀（名牌放在中央空位） ---------- */
  const WING_DEF = {
    WING_RARE: { s: 0.78, c1: '#4aa3df', c2: '#cfeaff', flap: false },
    WING_EPIC: { s: 0.9, c1: '#8e5be8', c2: '#e6d6ff', flap: false },
    WING_LEGEND: { s: 1.0, c1: '#f5b700', c2: '#fff0a8', flap: true },
    WING_MYTH: { s: 1.1, c1: null, c2: '#ffffff', flap: true, myth: true }
  };
  const FE = [[-28, 0.92], [-14, 1], [0, 0.98], [14, 0.86], [28, 0.7]];
  const feather = (a, L, w, fill) => {
    const q = (L * 0.45).toFixed(1);
    return `<path d="M0,0 Q${q},${(-w).toFixed(1)} ${L.toFixed(1)},0 Q${q},${w.toFixed(1)} 0,0Z" transform="rotate(${a})" fill="${fill}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`;
  };
  const wingSide = (d, fill) => {
    const base = 88 * d.s, w = 14 * d.s;
    return FE.map(([a, k]) => feather(a, base * k, w, fill)).join('') +
      FE.map(([a, k]) => feather(a, base * k * 0.62, w * 0.6, d.c2)).join('');
  };
  const wings = (id, width = 320) => {
    const d = WING_DEF[id]; if (!d) return '';
    const gid = uid('wg');
    const fill = d.myth ? `url(#${gid})` : d.c1;
    const defs = d.myth ? `<defs>${grad(gid, [[0, '#ff9ee0'], [0.35, '#ffd84d'], [0.7, '#8ee0ff'], [1, '#b69cff']])}</defs>` : '';
    const inner = wingSide(d, fill);
    const L = `<g class="${d.flap ? 'kx-flap-l' : ''}" style="transform-origin:120px 50px"><g transform="translate(120 50) scale(-1 1)">${inner}</g></g>`;
    const R = `<g class="${d.flap ? 'kx-flap-r' : ''}" style="transform-origin:220px 50px"><g transform="translate(220 50)">${inner}</g></g>`;
    const sp = d.myth ? [[30, 30], [312, 28], [22, 72], [320, 70]].map(([x, y], i) => spark(x, y, 1.6, i * 0.4)).join('') : '';
    const name = byId[id] ? byId[id].name : id;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 100" width="${width}" height="${(width * 100 / 340).toFixed(1)}" class="kx-wings${d.myth ? ' kx-glow' : ''}" role="img" aria-label="${esc(name)}">${defs}${L}${R}${sp}</svg>`;
  };

  /* ---------- Boss 圖示（角色探出圓框） ---------- */
  const candle = (x, y, w, h, fill) =>
    `<line x1="${x + w / 2}" y1="${y - 4}" x2="${x + w / 2}" y2="${y + h + 4}" stroke="${INK}" stroke-width="2"/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" fill="${fill}" stroke="${INK}" stroke-width="2"/>`;
  const polyPts = (cx, cy, r, n) => Array.from({ length: n }, (_, i) => `${(cx + r * Math.sin(rad(i * 360 / n))).toFixed(1)},${(cy - r * Math.cos(rad(i * 360 / n))).toFixed(1)}`).join(' ');
  const twoStroke = (d, inner, wOut = 12, wIn = 8) =>
    `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${wOut}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="none" stroke="${inner}" stroke-width="${wIn}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const lgrad = (id, a, b, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  const badge2 = (c1, c2, back, art) => {
    const cc = uid('bc'), cr = uid('br'), g = uid('bg');
    let rays = '';
    for (let i = 0; i < 12; i++) {
      const a = i * 30;
      const x1 = 50 + 70 * Math.sin(rad(a - 6)), y1 = 46 - 70 * Math.cos(rad(a - 6));
      const x2 = 50 + 70 * Math.sin(rad(a + 6)), y2 = 46 - 70 * Math.cos(rad(a + 6));
      rays += `<polygon points="50,46 ${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}" fill="#fff" opacity=".12"/>`;
    }
    return `<defs><radialGradient id="${g}" cx=".5" cy=".4" r=".75"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient>` +
      `<clipPath id="${cr}"><circle cx="50" cy="52" r="44"/></clipPath>` +
      `<clipPath id="${cc}"><circle cx="50" cy="52" r="44"/><rect x="0" y="0" width="100" height="52"/></clipPath></defs>` +
      `<circle cx="50" cy="52" r="44" fill="url(#${g})"/><g clip-path="url(#${cr})">${rays}${back}</g>` +
      `<path d="M6,52 A44,44 0 0 1 94,52" fill="none" stroke="${INK}" stroke-width="3.5"/>` +
      `<g clip-path="url(#${cc})">${art}</g>` +
      `<path d="M6,52 A44,44 0 0 0 94,52" fill="none" stroke="${INK}" stroke-width="3.5"/>`;
  };
  const BOSSES = {
    /* 崩盤龍：藍夜背景、墜落的下跌 K 棒、發光眼睛的青綠巨龍 */
    BOSS_1: () => {
      const g = uid('d1'), h = uid('d2');
      return badge2('#4a6fd6', '#17264f',
        candle(10, 26, 7, 13, '#3ddc84') + candle(84, 42, 7, 15, '#3ddc84') + candle(14, 64, 7, 10, '#3ddc84') +
        `<path d="M8,48 L14,57 L20,48 M80,26 L86,35 L92,26" fill="none" stroke="#3ddc84" stroke-width="2.5" stroke-linecap="round" opacity=".8"/>`,
        `<defs>${lgrad(g, '#46d9bb', '#17806c')}${lgrad(h, '#fff8d6', '#d9b86a', 1, 1)}</defs>` +
        `<path d="M24,48 L6,38 L11,53 L3,60 L25,64Z" fill="#1f8f7a" ${S(2.5)}/><path d="M76,48 L94,38 L89,53 L97,60 L75,64Z" fill="#1f8f7a" ${S(2.5)}/>` +
        `<path d="M34,36 C25,27 23,13 30,2 C35,15 43,21 46,30Z" fill="url(#${h})" ${S(2.5)}/><path d="M66,36 C75,27 77,13 70,2 C65,15 57,21 54,30Z" fill="url(#${h})" ${S(2.5)}/>` +
        `<path d="M23,52 C23,33 35,26 50,26 C65,26 77,33 77,52 C77,63 69,71 61,73 L39,73 C31,71 23,63 23,52Z" fill="url(#${g})" ${S(3)}/>` +
        `<path d="M43,33 Q50,38 57,33 M46,38 Q50,41 54,38" fill="none" stroke="#0f5c4d" stroke-width="2" stroke-linecap="round"/>` +
        `<path d="M30,40 Q35,32 44,30" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" opacity=".55"/>` +
        `<ellipse cx="50" cy="66" rx="17" ry="10" fill="#8ff0d8" ${S(2.5)}/>` +
        `<ellipse cx="43" cy="63" rx="2.4" ry="1.4" transform="rotate(-20 43 63)" fill="${INK}"/><ellipse cx="57" cy="63" rx="2.4" ry="1.4" transform="rotate(20 57 63)" fill="${INK}"/>` +
        `<path d="M35,72 Q50,92 65,72Z" fill="#5a1230" ${S(2.5)}/><ellipse cx="50" cy="80" rx="6" ry="3" fill="#ff8fb0"/>` +
        `<polygon points="38,72 41,80 44,72" fill="#fff" ${S(1.5)}/><polygon points="56,72 59,80 62,72" fill="#fff" ${S(1.5)}/>` +
        `<path d="M29,47 Q38,38 47,50 Q38,55 29,47Z" fill="#ffe66b" ${S(2.5)}/><path d="M71,47 Q62,38 53,50 Q62,55 71,47Z" fill="#ffe66b" ${S(2.5)}/>` +
        `<ellipse cx="39" cy="47" rx="1.8" ry="4" fill="${INK}"/><ellipse cx="61" cy="47" rx="1.8" ry="4" fill="${INK}"/>` +
        `<path d="M26,41 L47,49 M74,41 L53,49" fill="none" ${S(4)}/>`);
    },

    /* 升息熊：冰藍雪景、向上的利率箭頭、咆哮的棕熊與圍巾 */
    BOSS_2: () => {
      const g = uid('b2');
      return badge2('#d8f1ff', '#4f9fe0',
        `<circle cx="14" cy="18" r="2" fill="#fff"/><circle cx="30" cy="10" r="1.6" fill="#fff"/><circle cx="6" cy="42" r="1.8" fill="#fff"/><circle cx="90" cy="64" r="2" fill="#fff"/><circle cx="76" cy="76" r="1.5" fill="#fff"/>` +
        `<polygon points="84,46 93,58 87,58 87,74 81,74 81,58 75,58" fill="#ffd84d" ${S(2.5)}/>`,
        `<defs>${lgrad(g, '#c88a4a', '#7a4a20')}</defs>` +
        `<circle cx="27" cy="32" r="10" fill="#8a5428" ${S(3)}/><circle cx="27" cy="32" r="5" fill="#e0a770"/>` +
        `<circle cx="73" cy="32" r="10" fill="#8a5428" ${S(3)}/><circle cx="73" cy="32" r="5" fill="#e0a770"/>` +
        `<ellipse cx="50" cy="53" rx="31" ry="28" fill="url(#${g})" ${S(3)}/>` +
        `<path d="M31,36 L38,54 M34.5,35 L41.5,53" fill="none" stroke="#ffd1c2" stroke-width="1.6" stroke-linecap="round"/>` +
        `<ellipse cx="50" cy="65" rx="15" ry="11" fill="#f0d3a2" ${S(2.5)}/>` +
        `<path d="M38,67 Q50,88 62,67Z" fill="#5a1230" ${S(2.5)}/><ellipse cx="50" cy="75" rx="5" ry="2.5" fill="#ff8fb0"/>` +
        `<polygon points="40,67 42.5,74 45,67" fill="#fff" ${S(1.4)}/><polygon points="55,67 57.5,74 60,67" fill="#fff" ${S(1.4)}/>` +
        `<ellipse cx="50" cy="58" rx="6" ry="4" fill="${INK}"/><ellipse cx="48.4" cy="56.8" rx="1.8" ry="1" fill="#fff" opacity=".8"/>` +
        `<circle cx="38" cy="48" r="3.6" fill="${INK}"/><circle cx="62" cy="48" r="3.6" fill="${INK}"/><circle cx="39.3" cy="46.7" r="1.1" fill="#fff"/><circle cx="63.3" cy="46.7" r="1.1" fill="#fff"/>` +
        `<path d="M28,40 L45,46 M72,40 L55,46" fill="none" ${S(4.5)}/>` +
        `<path d="M20,83 Q50,99 80,83 L84,93 Q50,109 16,93Z" fill="#eef7ff" ${S(2.5)}/>` +
        `<path d="M26,87 L24,97 M40,92 L38,102 M60,92 L62,102 M74,87 L76,97" stroke="#4aa3df" stroke-width="4" stroke-linecap="round"/>`);
    },

    /* 假突破蜘蛛：紫色蛛網、垂絲而下的黑紫蜘蛛、六隻發光眼睛 */
    BOSS_3: () => {
      const g = uid('s1'), h = uid('s2');
      const web = [16, 30, 44].map(r => `<polygon points="${polyPts(50, 52, r, 8)}" fill="none" stroke="#fff" stroke-width="1.2" opacity=".35"/>`).join('') +
        `<path d="M50,8 L50,96 M6,52 L94,52 M19,21 L81,83 M81,21 L19,83" stroke="#fff" stroke-width="1.2" opacity=".35"/>`;
      const legL = ['M42,52 L22,38 L10,52', 'M40,58 L16,56 L8,74', 'M40,64 L18,74 L16,92', 'M42,48 L26,24 L12,24'];
      const mirror = d => d.replace(/(\d+),(\d+)/g, (m, x, y) => `${100 - x},${y}`);
      const legs = legL.map(d => twoStroke(d, '#6a4ba8', 7, 3.8) + twoStroke(mirror(d), '#6a4ba8', 7, 3.8)).join('');
      return badge2('#8a5ce0', '#2a1650', web,
        `<defs>${lgrad(g, '#3b2466', '#120a26')}${lgrad(h, '#4a2f80', '#1a0f33')}</defs>` +
        `<line x1="50" y1="0" x2="50" y2="30" stroke="#fff" stroke-width="1.6"/>` + legs +
        `<ellipse cx="50" cy="68" rx="17" ry="19" fill="url(#${g})" ${S(3)}/>` +
        `<polygon points="44,58 56,58 50,68 56,78 44,78 50,68" fill="#ff4f8a" ${S(1.6)}/>` +
        `<path d="M38,62 Q40,54 48,51" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".3"/>` +
        `<circle cx="50" cy="42" r="13" fill="url(#${h})" ${S(3)}/>` +
        `<path d="M44,51 Q43,58 47,60 Q48,55 48,51Z" fill="#fff" ${S(1.5)}/><path d="M56,51 Q57,58 53,60 Q52,55 52,51Z" fill="#fff" ${S(1.5)}/>` +
        `<circle cx="44" cy="41" r="4.6" fill="#ffe66b" ${S(2)}/><circle cx="56" cy="41" r="4.6" fill="#ffe66b" ${S(2)}/>` +
        `<ellipse cx="44" cy="41" rx="1.3" ry="3.2" fill="${INK}"/><ellipse cx="56" cy="41" rx="1.3" ry="3.2" fill="${INK}"/>` +
        `<circle cx="47" cy="33" r="2.3" fill="#ffe66b" ${S(1.2)}/><circle cx="53" cy="33" r="2.3" fill="#ffe66b" ${S(1.2)}/>` +
        `<circle cx="39" cy="44" r="2" fill="#ffe66b" ${S(1.2)}/><circle cx="61" cy="44" r="2" fill="#ffe66b" ${S(1.2)}/>` +
        `<path d="M40,34 Q44,30 48,36" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity=".35"/>`);
    },

    /* 跳空殭屍：夜空與月亮、一上一下的跳空 K 棒、突眼縫合殭屍 */
    BOSS_4: () => {
      const g = uid('z1');
      return badge2('#3b4a6b', '#111827',
        `<circle cx="78" cy="22" r="9" fill="#fff3c4"/><circle cx="82" cy="19" r="8" fill="#232f4a"/>` +
        candle(10, 62, 7, 14, '#3ddc84') + candle(86, 66, 7, 12, '#3ddc84') + candle(10, 34, 7, 12, '#ff5a5a'),
        `<defs>${lgrad(g, '#b9e08f', '#6fa04b')}</defs>` +
        `<path d="M14,100 L22,80 L40,84 L50,92 L60,84 L78,80 L86,100Z" fill="#4b5568" ${S(2.5)}/><path d="M40,84 L50,98 L60,84" fill="#e9ecf1" ${S(2)}/>` +
        `<rect x="22" y="20" width="56" height="58" rx="18" fill="url(#${g})" ${S(3)}/>` +
        `<path d="M22,38 C19,24 28,15 37,20 C41,10 52,11 54,18 C61,10 73,14 70,23 C79,22 81,33 78,39 Q50,30 22,38Z" fill="#4a3220" ${S(2.5)}/>` +
        `<path d="M28,40 L42,46 M31,38 L33,44 M36,41 L38,47" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round" opacity=".7"/>` +
        `<path d="M64,56 L74,52 L74,66 L66,68Z" fill="#9cc77a" stroke="${INK}" stroke-width="1.5"/><path d="M66,58 L72,57 M66,62 L72,61" stroke="${INK}" stroke-width="1.2"/>` +
        `<ellipse cx="63" cy="55" rx="7" ry="3.4" fill="#5b4a8a" opacity=".5"/>` +
        `<circle cx="37" cy="47" r="9.5" fill="#fff" ${S(2.5)}/><path d="M30,44 L35,47 M44,52 L40,49 M33,53 L36,50" stroke="#e24a4a" stroke-width="1.2" fill="none" stroke-linecap="round"/>` +
        `<circle cx="40" cy="48" r="3.8" fill="${INK}"/><circle cx="41.3" cy="46.7" r="1.2" fill="#fff"/>` +
        `<circle cx="62" cy="48" r="5.8" fill="#fff" ${S(2.5)}/><circle cx="61" cy="49" r="2.4" fill="${INK}"/>` +
        `<path d="M28,38 L45,42 M72,41 L57,44" fill="none" ${S(3.5)}/>` +
        `<ellipse cx="49" cy="58" rx="2" ry="1.2" fill="#4a7a35"/>` +
        `<path d="M31,64 Q50,82 69,64Z" fill="#3a1020" ${S(2.5)}/>` +
        `<rect x="37" y="64" width="6" height="6" fill="#fff" stroke="${INK}" stroke-width="1.2"/><rect x="45" y="64" width="6" height="7" fill="#fff" stroke="${INK}" stroke-width="1.2"/><rect x="58" y="64" width="6" height="5" fill="#fff" stroke="${INK}" stroke-width="1.2"/>` +
        `<path d="M36,62 L36,68 M46,64 L46,70 M56,64 L56,70 M66,63 L66,67" stroke="${INK}" stroke-width="1.2" opacity=".6"/>`);
    },

    /* 軋空章魚：暖橘背景、拉升的紅 K 棒、金色豎瞳與吸盤觸手 */
    BOSS_5: () => {
      const g = uid('o1');
      const tent = ['M30,58 C18,64 10,74 14,86 C16,93 25,92 24,85', 'M39,62 C32,74 31,86 37,94', 'M24,52 C10,50 4,62 8,73',
        'M70,58 C82,64 90,74 86,86 C84,93 75,92 76,85', 'M61,62 C68,74 69,86 63,94', 'M76,52 C90,50 96,62 92,73', 'M50,62 C46,76 54,86 50,98'];
      const suck = d => `<path d="${d}" fill="none" stroke="#ffd1ec" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="0 5"/>`;
      return badge2('#ffd37a', '#e8782a',
        candle(66, 58, 7, 12, '#ff5a5a') + candle(76, 44, 7, 20, '#ff5a5a') + candle(86, 28, 7, 30, '#ff5a5a') +
        `<path d="M64,52 L92,22 M82,22 L92,22 L92,32" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" opacity=".7"/>`,
        `<defs>${lgrad(g, '#c58bff', '#7a35d0')}</defs>` +
        tent.map(d => twoStroke(d, '#9b5de5', 12, 8) + suck(d)).join('') +
        `<path d="M22,54 C20,26 36,13 50,13 C64,13 80,26 78,54 C74,63 26,63 22,54Z" fill="url(#${g})" ${S(3)}/>` +
        `<ellipse cx="36" cy="26" rx="4" ry="2.4" fill="#e3c4ff" opacity=".85"/><ellipse cx="62" cy="22" rx="3" ry="1.8" fill="#e3c4ff" opacity=".85"/><circle cx="50" cy="19" r="1.8" fill="#e3c4ff"/><circle cx="70" cy="34" r="1.8" fill="#e3c4ff"/>` +
        `<path d="M30,26 Q36,18 46,17" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" opacity=".5"/>` +
        `<ellipse cx="37" cy="46" rx="9.5" ry="8.5" fill="#fff" ${S(2.5)}/><ellipse cx="63" cy="46" rx="9.5" ry="8.5" fill="#fff" ${S(2.5)}/>` +
        `<circle cx="38" cy="47" r="5.4" fill="#ffd84d" ${S(1.6)}/><circle cx="62" cy="47" r="5.4" fill="#ffd84d" ${S(1.6)}/>` +
        `<ellipse cx="38" cy="47" rx="1.8" ry="4.6" fill="${INK}"/><ellipse cx="62" cy="47" rx="1.8" ry="4.6" fill="${INK}"/>` +
        `<path d="M25,34 L46,41 M75,34 L54,41" fill="none" ${S(4.2)}/>` +
        `<path d="M45,57 L55,57 L50,64Z" fill="#ffcf70" ${S(2)}/>`);
    }
  };
  const boss = (id, size = 120) => svg(BOSSES[id] ? BOSSES[id]() : '', size, byId[id] ? byId[id].name : id, 'kx-boss');

  /* ---------- 券類 ---------- */
  const ticketBody = `<path d="M8,28 H92 V42 a8,8 0 0 0 0,16 V72 H8 V58 a8,8 0 0 0 0,-16 Z" fill="#ffe27a" ${S(3)}/>` +
    `<line x1="20" y1="34" x2="20" y2="66" stroke="${INK}" stroke-width="1.6" stroke-dasharray="3 4"/>`;
  const TICKETS = {
    TICKET_MAKEUP: () => ticketBody +
      `<rect x="32" y="34" width="44" height="32" rx="4" fill="#fff" ${S(2.5)}/><rect x="32" y="34" width="44" height="9" rx="3" fill="#4aa3df" ${S(2.5)}/>` +
      `<path d="M44,55 L51,62 L65,47" fill="none" ${S(4)}/>`,
    TICKET_STREAK_SAVE: () => ticketBody +
      `<path d="M54,30 L73,36 V51 Q73,64 54,71 Q35,64 35,51 V36 Z" fill="#4aa3df" ${S(2.5)}/>` +
      `<line x1="54" y1="40" x2="54" y2="64" ${S(3)}/><rect x="49" y="46" width="10" height="11" rx="1.5" fill="#fff" ${S(2.2)}/>`
  };
  const ticket = (id, size = 48) => svg(TICKETS[id] ? TICKETS[id]() : '', size, byId[id] ? byId[id].name : id, 'kx-ticket');

  /* ---------- 星星、稱號 ---------- */
  const star = (on = true, size = 20) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" role="img" aria-label="${on ? '已獲得星星' : '未獲得星星'}"><path d="M12,2.5 L14.8,8.8 L21.6,9.4 L16.4,13.9 L18,20.6 L12,17 L6,20.6 L7.6,13.9 L2.4,9.4 L9.2,8.8 Z" fill="${on ? '#ffd84d' : '#e5e7eb'}" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  const titleChip = (text, rarity = 'common') => `<span class="kx-title kx-title--${rarity}"><span>${esc(text)}</span></span>`;

  /* ---------- 共用 CSS ---------- */
  const css = `
.kx-coin,.kx-frame,.kx-wings,.kx-boss,.kx-ticket{display:inline-block;vertical-align:middle;max-width:100%;height:auto}
.kx-spin{animation:kx-spin 6s linear infinite;transform-origin:50px 50px}
@keyframes kx-spin{to{transform:rotate(360deg)}}
.kx-twinkle{animation:kx-twinkle 1.8s ease-in-out infinite}
@keyframes kx-twinkle{0%,100%{opacity:.25}50%{opacity:1}}
.kx-flap-l{animation:kx-flap-l 1.4s ease-in-out infinite}
.kx-flap-r{animation:kx-flap-r 1.4s ease-in-out infinite}
@keyframes kx-flap-l{0%,100%{transform:rotate(0)}50%{transform:rotate(-7deg)}}
@keyframes kx-flap-r{0%,100%{transform:rotate(0)}50%{transform:rotate(7deg)}}
.kx-glow{filter:drop-shadow(0 0 6px rgba(255,170,240,.85))}
.kx-title{display:inline-block;padding:2px 11px;border:3px solid ${INK};border-radius:999px;font:900 13px/1.5 "Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;color:${INK};transform:skewX(-6deg);box-shadow:0 3px 0 ${INK};white-space:nowrap}
.kx-title>span{display:inline-block;transform:skewX(6deg)}
.kx-title--common{background:#e5e7eb}
.kx-title--rare{background:#9bd1f5;color:#10243a}
.kx-title--epic{background:#c8a8ff;color:#25104a}
.kx-title--legend{background:#ffd84d;color:#3a2a00}
.kx-title--myth{background:linear-gradient(100deg,#ffd84d,#ff9ee0,#8ee0ff,#ffd84d);background-size:240% 100%;animation:kx-shine 4s linear infinite}
@keyframes kx-shine{to{background-position:240% 0}}
.reduce-motion .kx-spin,.reduce-motion .kx-twinkle,.reduce-motion .kx-flap-l,.reduce-motion .kx-flap-r,.reduce-motion .kx-title--myth{animation:none!important}
.reduce-motion .kx-twinkle{opacity:1}
@media (prefers-reduced-motion:reduce){.kx-spin,.kx-twinkle,.kx-flap-l,.kx-flap-r,.kx-title--myth{animation:none!important}.kx-twinkle{opacity:1}}
`;
  const injectCSS = () => {
    if (typeof document === 'undefined' || document.getElementById('kx-css')) return;
    const el = document.createElement('style'); el.id = 'kx-css'; el.textContent = css; document.head.appendChild(el);
  };

  const render = (id, size) => {
    const it = byId[id]; if (!it) return '';
    if (it.type === 'frame') return frame(id, size || 96);
    if (it.type === 'wing') return wings(id, size || 320);
    if (it.type === 'boss') return boss(id, size || 120);
    if (it.type === 'ticket') return ticket(id, size || 48);
    return '';
  };

  return { RARITY, items, titles, byId, css, injectCSS, coin, frame, wings, boss, ticket, star, titleChip, render };
})();

