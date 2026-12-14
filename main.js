/* =========================================================
   クイッククエスト
   タイトル → 勇者選択 → 酒場ルーレット → 移動・宝箱 → ザコ戦 → 魔王戦 → 結果
   （＋ずかん）
   ・素の JavaScript のみ（ライブラリ不使用）
   ・座標は素材に合わせて 1080×1920 基準
   ・ゲームデータ（キャラ・敵・アイテム・パーティーボーナス）は qq-data.js の QQ_DATA を使う。
     このファイルには「データの読み方」と「手触りの調整値」だけを置く。
   ========================================================= */
'use strict';

/* ---------------------------------------------------------
   定数・素材
   --------------------------------------------------------- */
const GENDAI_NO = 57;             // 現代の勇者 ＝ 57番「東京都」そのもの（絵・数値はデータの57番。仲間としても酒場に出る）
const HERO_NOS = [1, 2];          // 男勇者・女勇者（酒場の出現プールからは除外。AP・MP は開始Lvから）
const HERO_CHOICES = [1, 2, GENDAI_NO]; // 勇者選択に出す3枠
const HERO_KANA = { 1: 'おとこゆうしゃ', 2: 'おんなゆうしゃ', [GENDAI_NO]: 'げんだいのゆうしゃ' }; // 勇者選択で漢字の下に出すひらがな
const HERO_UNLOCK = { 1: 0, 2: 10, [GENDAI_NO]: 99 }; // 勇者を選べるようになる開始Lv（現代の勇者は 魔王4体を全部たおしていることも条件）
const SLOT_COUNT = 3;             // 仲間の人数
const SLOT_SWITCH_MS = 80;        // スロットのキャラ切り替え間隔
const WALK_FRAME_MS = 260;        // 歩行アニメ（_1/_2）の切り替え間隔
const FIELD_SECONDS = 15;         // 移動フェーズの長さ

// localStorage
const LS_LEVEL = 'qq_level';            // スタートLv ＝ 魔王のクリア回数 + 1（魔王を倒すと +1）
const LS_HERO = 'qq_hero';
// 修正1までの「勇者レベル・経験値の持ち越し」用のキー（周回仕様で使わなくなったので起動時に消す）
const LS_OLD_KEYS = ['qq_playerLevel', 'qq_heroExp'];
const LS_ZUKAN = 'qq_zukan';            // ずかん登録済みのキャラ no の配列
const LS_BEST = 'qq_bestScore';
const LS_BEST_DAMAGE = 'qq_bestDamage';   // ダメージ競争モードの自己ベスト（魔王への総ダメージ）
const LS_MONSTERS = 'qq_monsters';        // モンスター図鑑：たおしたことのある敵・魔王の名前の配列

/* 画像URLにも版番号（?v=）を付ける。差し替えた画像が、ブラウザや GitHub Pages のキャッシュに残った古い絵のままにならないように。
   版番号は index.html で main.js に付けた ?v= をそのまま使う（更新のときは index.html の ?v= を上げるだけ） */
const ASSET_V = (() => {
  try { return new URL(document.currentScript.src).searchParams.get('v') || ''; } catch (e) { return ''; }
})();
const asset = (path) => (ASSET_V ? `${path}?v=${ASSET_V}` : path);

const IMG = {
  box: asset('assets/img/map_box.png'),
  reset: asset('assets/img/reset-button.png'),
  reset2: asset('assets/img/reset2.png'),
  logo: asset('assets/img/quick-quest-logo-text.png'), // 文字だけのロゴ（白い地は makeLogoTransparent で透明にする）
  mimic: asset('assets/enemy/mimic.png'),
};

/* 移動フェーズの背景ステージ（ドラクエ式：野原 → 洞窟 → 城内）。
   ファイル名は段階ごとの連番：assets/img/field1.png, field2.png …／cave1.png …／castle1.png …
   起動時に 1 番から順に読み込みを試し、置いてある分を自動で候補に入れる（番号の抜けは FIELD_MAX_GAP まで許す）。
   ランの開始Lv（クリア回数+1）が minLevel 以上のステージがすべて候補になり、候補の絵からランダムに1枚選ぶ。
   しきい値は下の定数で調整する */
const FIELD_CAVE_LEVEL = 20;    // 洞窟が候補に加わる開始Lv
const FIELD_CASTLE_LEVEL = 40;  // 城内が候補に加わる開始Lv
const FIELD_MAX_FILES = 30;     // 1段階あたり探す番号の上限
const FIELD_MAX_GAP = 2;        // 番号がこの数だけ続けて無ければ、そこで探すのをやめる
const FIELD_STAGES = [
  { name: '野原', prefix: 'field', minLevel: 1, imgs: [] },
  { name: '洞窟', prefix: 'cave', minLevel: FIELD_CAVE_LEVEL, imgs: [] },
  { name: '城内', prefix: 'castle', minLevel: FIELD_CASTLE_LEVEL, imgs: [] },
];
const fieldBgPath = (prefix, n) => `assets/img/${prefix}${n}.png`;
// 置いてある背景を探して imgs に入れる（読み込めた絵は cachedImage に入るので、そのまま使える）
async function discoverFieldBgs() {
  await Promise.all(FIELD_STAGES.map(async (st) => {
    let miss = 0;
    for (let n = 1; n <= FIELD_MAX_FILES && miss < FIELD_MAX_GAP; n += 1) {
      const url = asset(fieldBgPath(st.prefix, n));
      const img = await loadImage(url);
      if (img?.naturalWidth) { st.imgs.push(url); miss = 0; } else { miss += 1; }
    }
  }));
}
const allFieldBgs = () => FIELD_STAGES.flatMap((st) => st.imgs);
function fieldBgPool(startLevel) {
  const ok = (url) => cachedImage(url)?.naturalWidth;
  const pool = FIELD_STAGES.filter((st) => st.minLevel <= startLevel).flatMap((st) => st.imgs).filter(ok);
  if (pool.length) return pool;
  // その帯の絵がまだ無いときは、読み込めた絵のどれかで代用する
  return allFieldBgs().filter(ok);
}

const spriteUrl = (no, frame) => asset(`assets/chara/chara${String(no).padStart(2, '0')}_${frame}.png`);
const enemyUrl = (file) => asset(`assets/enemy/${file}`);

/* =========================================================
   パラメーターの調整値（データそのものは qq-data.js）
   ========================================================= */
const PARAM_KEYS = ['attack', 'magic', 'critical', 'speed', 'luck'];
const PARAM_LABEL = { attack: 'こうげき', magic: 'まほう', critical: 'かいしん', speed: 'すばやさ', luck: 'うん' };

const RULE = {
  // 解放Lv：levellock が 勇者レベル 以下のキャラがルーレットに出る
  // （仕様は「未満」だが、Lv1 で levellock 1 の職業が出ないと仲間がいなくなるため「以下」で判定）
  UNLOCK_INCLUSIVE: true,
  LEVEL_MIN: 1,
  // レベルの上限：中身は 99 をこえても上がり続ける（パラメーターも上がる）。表示は LEVEL_SHOW_MAX をこえたら「99+」
  LEVEL_MAX: 9999,
  LEVEL_SHOW_MAX: 99,
  // スタートLv（＝勇者の基本AP・MP）は クリアしても この値で止まる（Lv99 からは ダメージを競うモードなので 基本値は 99 のまま）
  START_LEVEL_MAX: 99,
  // 道中のレベルアップ 1 あたりの上昇（そのラン中のみ・勇者だけ。仲間のパラメーターは増えない）
  LEVELUP_ATTACK: 1,
  LEVELUP_MAGIC: 1,
  // 周回：ランは Lv（クリア回数+1）から始まり、勇者の AP・MP の基礎値は スタートLv × この値
  // （データの勇者は こうげき・まほう 1 ＝ Lv1 の値。Lv2 スタートなら基礎は 2）
  HERO_BASE_ATTACK_PER_LEVEL: 1,
  HERO_BASE_MAGIC_PER_LEVEL: 1,
  // 会心
  CRIT_RATE_DIV: 100,     // 会心率 ＝ 4人の会心合計 ／ この値（会心合計がそのまま ％）。運は関係しない
  CRIT_MULT: 2,           // 会心のダメージ倍率
  NUKE_MAX: 1000,         // 魔法の全体攻撃ゲージの満タン値
  NUKE_MAGIC_DIV: 10,     // 1回の攻撃ごとに 魔法合計 ÷ この値 をゲージに加算（会心合計では溜まらない）
  // 経験値：敵の levelup を経験値として足し、この点数ごとに勇者レベル +1（端数は持ち越し）
  // 1 ＝ 1ポイントで1レベル。レベルアップで上がるのは勇者の こうげき・まほう だけ（仲間は上がらない）
  EXP_PER_LEVEL: 1,
  // 運 → ミミック出現率
  MIMIC_PER_LUCK: 0.005,
  MIMIC_MAX: 0.25,
  // 大魔法の属性倍率
  // 大魔法のダメージ ＝ 勇者Lv × 係数 ＋ 魔法合計 × 係数 ÷ MAGIC_STAT_DIV − 魔王の魔法守備（最低1）
  // 係数は 弱点／通常／耐性 で変わる。魔法守備の弱い魔王ほど魔法系の編成が効く
  MAGIC_WEAK_PER_LEVEL: 100,
  MAGIC_NORMAL_PER_LEVEL: 40,
  MAGIC_RESIST_PER_LEVEL: 15,
  MAGIC_STAT_DIV: 10,
  MAGIC_NEARLY_IMMUNE_DAMAGE: 1, // 魔法守備「ほぼ無効」のときの大魔法ダメージ
  COMBO_MAGIC_BONUS: 2,          // ザコ戦の最大コンボ × この値 を、魔王戦の最初の大魔法に加算
};

// レア → ルーレットの出現重み（0→1、1以上→1/rare、1未満→そのまま）
const rareWeight = (rare) => (!rare ? 1 : rare >= 1 ? 1 / rare : rare);

// 守備値の読み方：数値以外（'無効' / 'ほぼ無効' / '-' / null）はここで分岐する
function readDef(v) {
  if (typeof v === 'number') return { value: v };
  if (v === '無効') return { value: 0, immune: true };
  if (v === 'ほぼ無効') return { value: 0, nearlyImmune: true };
  const n = Number(v);
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(n)) return { value: n };
  return { value: 0 }; // '-' や null は守備なし
}
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
// 敵の出現LV（データの appearLv。無い敵は Lv1 から）
const appearLv = (e) => (typeof e?.appearLv === 'number' ? e.appearLv : 1);

/* ---------------------------------------------------------
   効果音（8ビット風）：Web Audio API の発振器（矩形波など）で鳴らす。音源ファイル・ライブラリは使わない。
   ブラウザは最初のタップまで音を出せないので、最初の pointerdown で AudioContext を作る。ON/OFF はタイトルのボタン
   --------------------------------------------------------- */
const LS_SOUND = 'qq_sound';             // 'off' なら音を出さない
const LS_CRT = 'qq_crt';                 // 'on' なら ブラウン管モード
const LS_CRT_UNLOCK = 'qq_crtUnlocked';  // '1' なら ブラウン管モードが解放ずみ（一度コナミコマンドを入れたら ずっと）
const SE_VOLUME = 0.12;                  // 全体の音量
const sound = {
  ctx: null,
  on: localStorage.getItem(LS_SOUND) !== 'off',
  unlock() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.ctx = new AC(); } catch (e) { this.ctx = null; return; }
    // iPhone（Safari）は 操作の中で一度音を鳴らさないと出ないことがあるので、無音を1回鳴らす
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = this.ctx.createBuffer(1, 1, 22050);
      src.connect(this.ctx.destination);
      src.start(0);
    } catch (e) { /* 鳴らせなくても続ける */ }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  },
  setOn(on) {
    this.on = on;
    localStorage.setItem(LS_SOUND, on ? 'on' : 'off');
  },
  // 1音：周波数 f（to があれば to へすべらせる）、長さ dur 秒、開始 at 秒後
  tone(f, dur, { type = 'square', to = null, at = 0, vol = 1 } = {}) {
    const c = this.ctx;
    if (!c || !this.on) return;
    const t = c.currentTime + at;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(SE_VOLUME * vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  },
  // ノイズ（爆発など）
  noise(dur, { at = 0, vol = 1 } = {}) {
    const c = this.ctx;
    if (!c || !this.on) return;
    const t = c.currentTime + at;
    const len = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    let v = 0;
    for (let i = 0; i < len; i++) { if (i % 8 === 0) v = Math.random() * 2 - 1; d[i] = v; } // 8サンプルずつ同じ値＝ザラっとした音
    const src = c.createBufferSource();
    const g = c.createGain();
    src.buffer = buf;
    g.gain.setValueAtTime(SE_VOLUME * 1.6 * vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(g).connect(c.destination);
    src.start(t);
  },
  seq(notes, step, opts = {}) { notes.forEach((f, i) => { if (f) this.tone(f, step * 0.95, { ...opts, at: i * step }); }); },
  lastHit: 0,
};
// 場面ごとの音（名前 → 鳴らし方）
const SE = {
  // 剣の攻撃音：短いノイズ ＋ 下へすべる音
  hit() {
    const now = performance.now();
    if (now - sound.lastHit < 45) return;
    sound.lastHit = now;
    sound.noise(0.05, { vol: 0.5 });
    sound.tone(900, 0.09, { to: 180 });
  },
  // ザコを倒したとき：剣の攻撃音（強め）
  slash() {
    sound.noise(0.08, { vol: 0.8 });
    sound.tone(1200, 0.14, { to: 120 });
  },
  crit() { sound.seq([880, 1320, 1760], 0.045); sound.noise(0.12, { vol: 0.6 }); },
  // レベルアップ：上がっていく分散和音（短く連続で鳴りすぎないよう間引く）
  levelup(at = 0) {
    const now = performance.now();
    if (now - (sound.lastUp || 0) < 160) return;
    sound.lastUp = now;
    [587, 740, 880, 1175, 1480].forEach((f, i) => sound.tone(f, 0.07, { at: at + i * 0.05 }));
  },
  leveldown() { sound.seq([392, 311, 233], 0.08, { type: 'triangle' }); },
  box() { sound.tone(988, 0.07); sound.tone(1319, 0.18, { at: 0.07 }); },
  mimic() { sound.tone(330, 0.35, { type: 'sawtooth', to: 110, vol: 0.8 }); sound.tone(220, 0.25, { type: 'square', to: 90, at: 0.1, vol: 0.6 }); },
  mimicHit() { sound.tone(300, 0.05, { to: 180 }); },
  // 全体まほう：呪文の音 ＋ 爆発
  nuke() { SE.spell(); sound.noise(0.7, { at: 0.35 }); sound.tone(160, 0.6, { to: 40, type: 'square', at: 0.35 }); },
  // 呪文っぽい音：細かい音が一気にかけ上がるのを2回
  spell() {
    for (let r = 0; r < 2; r++) {
      for (let i = 0; i < 14; i++) sound.tone(440 * Math.pow(2, i / 6), 0.03, { at: r * 0.17 + i * 0.012, vol: 0.8 });
    }
  },
  // シーン遷移：ザザザ（ノイズを3回）
  transition() { [0, 0.07, 0.14].forEach((at) => sound.noise(0.05, { at, vol: 0.55 })); },
  // ボタンのタップ音：ピッ
  tap() { sound.tone(1568, 0.04, { vol: 0.7 }); },
  orbTick() { sound.tone(880, 0.08); },
  superCast() { SE.spell(); sound.tone(300, 0.4, { to: 2400, vol: 0.6, at: 0.34 }); sound.noise(0.35, { at: 0.6, vol: 0.8 }); },
  bossAppear() { sound.seq([196, 185, 147, 0, 110], 0.16, { type: 'square', vol: 0.9 }); },
  clear() { sound.seq([523, 523, 523, 698, 880, 0, 784, 1047], 0.11); },
  wipe() { sound.seq([392, 330, 262, 196, 131], 0.16, { type: 'triangle' }); },
  slotStop() { sound.tone(1047, 0.05); sound.tone(1568, 0.08, { at: 0.05 }); },
  slotTick() { sound.tone(1319, 0.025, { vol: 0.5 }); },
  depart() { sound.seq([659, 784, 988], 0.07); },
  // 裏技の入力が1つ合うたびに：だんだん高くなる ピッ
  konami(step) { sound.tone(523 * Math.pow(2, step / 12 * 2), 0.07); },
};
// 最初のタップで音を使えるようにする（iOS などは操作の中でしか音を出し始められない）
['pointerdown', 'touchend', 'click', 'keydown'].forEach((t) => window.addEventListener(t, () => sound.unlock(), { capture: true }));
// ふつうのボタンを押したときのタップ音（自分の音を持つボタン・攻撃の操作は除く）
const SE_TAP_SKIP = '.slot, #btn-depart, #btn-nuke, #boss-window, #orb, #btn-sound, #btn-crt';
window.addEventListener('click', (e) => {
  const b = e.target.closest('button, a.ad-banner, a.melon-link');
  if (b && !b.matches(SE_TAP_SKIP)) SE.tap();
}, { capture: true });

/* ---------------------------------------------------------
   データの索引
   --------------------------------------------------------- */
const DATA = (typeof QQ_DATA !== 'undefined') ? QQ_DATA : null;
const byNo = new Map();
const enemyByName = new Map();
if (DATA) {
  DATA.characters.forEach((c) => byNo.set(c.no, c));
  DATA.enemies.forEach((e) => enemyByName.set(e.name, e));
}
const charaName = (no) => byNo.get(no)?.name || '';

/* debugモード（裏技）：開始Lv99・魔王を全部たおした状態・現代の勇者が選べる状態で遊べる。
   セーブデータ（クリア回数・図鑑・ハイスコアなど）は書き換えない一時的な状態。ページを読み直すと元に戻る */
const DEBUG_LIMIT_MS = 10 * 60 * 1000; // 裏技（デバッグモード）が使える時間：発動から10分
const debug = { on: false, level: 99, allBosses: true, until: 0, timer: 0 };
// セーブ：debugモードのあいだは書かない
function save(key, value) {
  if (debug.on) return;
  localStorage.setItem(key, value);
}
const isPrefecture = (no) => byNo.get(no)?.meisan != null; // 名産があるキャラ＝都道府県

/* ---------------------------------------------------------
   状態
   --------------------------------------------------------- */
const state = {
  heroLevel: 1,        // 勇者レベル（ラン中に経験値で上下する。ランの始めは startLevel）
  heroExp: 0,          // 勇者レベルの経験値の端数（ランごとに 0 から）
  playerLevel: 1,      // スタートLv ＝ クリア回数 + 1（qq_level）
  heroNo: 1,
  party: [],           // [勇者, 仲間1, 仲間2, 仲間3] の no
  members: [],         // [{ no, items: [] }]
  bonuses: [],         // 成立したパーティーボーナス
  runLevelUps: 0,      // このランで上がったレベル（攻撃・魔法の加算に使う。0 未満にはしない）
  levelGain: 0,        // このランでの勇者レベルの増減（表示用）
  startLevel: 1,       // このランのスタートLv（勇者の AP・MP の基礎値にもなる）
  kills: 0,
  defeated: [],        // このランで倒したモンスター [{ name, count, score }]（結果画面の内訳用）
  maxCombo: 0,
  zakoDamage: 0,
  bossDamage: 0,
  bossName: '',
  bossCleared: false,
  bossTimeLeft: 0,
  supers: [],
  weakFinish: false,   // 弱点の大魔法でとどめを刺した
  zukanNew: 0,
  levelUpPlayer: false,
};

let walkFrame = 1;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function pickWeighted(list, weightOf) {
  const total = list.reduce((s, x) => s + weightOf(x), 0);
  let r = Math.random() * total;
  for (const x of list) { r -= weightOf(x); if (r < 0) return x; }
  return list[list.length - 1];
}

/* ---------------------------------------------------------
   パラメーター計算（パーティ4人の合計）
   --------------------------------------------------------- */
function memberStats(m) {
  const c = byNo.get(m.no) || {};
  const s = {};
  PARAM_KEYS.forEach((k) => {
    s[k] = num(c[k]) + m.items.reduce((sum, it) => sum + num(it[k]), 0);
  });
  // 勇者の基礎値：AP・MP はスタートLv と同じ数から（データの値の代わりに使う）
  if (HERO_NOS.includes(m.no)) {
    s.attack += state.startLevel * RULE.HERO_BASE_ATTACK_PER_LEVEL - num(c.attack);
    s.magic += state.startLevel * RULE.HERO_BASE_MAGIC_PER_LEVEL - num(c.magic);
  }
  return s;
}
function partyStats(members = state.members, bonuses = state.bonuses, runLevelUps = state.runLevelUps) {
  const t = { attack: 0, magic: 0, critical: 0, speed: 0, luck: 0 };
  members.forEach((m) => {
    const s = memberStats(m);
    PARAM_KEYS.forEach((k) => { t[k] += s[k]; });
  });
  const atkCoef = bonuses.reduce((s, b) => s + num(b.attack), 0);
  const magCoef = bonuses.reduce((s, b) => s + num(b.magic), 0);
  t.attack = Math.round(t.attack * (1 + atkCoef)) + runLevelUps * RULE.LEVELUP_ATTACK;
  t.magic = Math.round(t.magic * (1 + magCoef)) + runLevelUps * RULE.LEVELUP_MAGIC;
  t.luck += bonuses.reduce((s, b) => s + num(b.luck), 0);
  return t;
}
const stats = () => partyStats();

/* 経験値を足し引きして勇者レベルを動かす。実際に動いたレベル数を返す。
   EXP_PER_LEVEL 点たまるごとに +1、端数は持ち越し。
   マイナス（びっくり岩）は経験値から引き、経験値がマイナス域に入ったときだけレベルが下がる（下限 Lv1）。 */
function gainHeroExp(points) {
  const per = RULE.EXP_PER_LEVEL;
  const before = state.heroLevel;
  let lv = before;
  let exp = state.heroExp + points;
  while (exp >= per && lv < RULE.LEVEL_MAX) { exp -= per; lv += 1; }
  while (exp < 0 && lv > RULE.LEVEL_MIN) { exp += per; lv -= 1; }
  if (lv <= RULE.LEVEL_MIN) exp = Math.max(0, exp);
  if (lv >= RULE.LEVEL_MAX) exp = Math.min(per - 1, exp);
  state.heroLevel = lv;
  state.heroExp = exp;
  const moved = lv - before;
  state.levelGain += moved;
  // 攻撃・魔法への反映（runLevelUps）はザコ戦が終わってから applyLevelUps でまとめて行う
  return moved;
}

/* ザコ戦が終わったら、上がったレベルの分だけ 勇者の攻撃・魔法 をまとめて上げる（2011年版の仕様）。上がった数を返す */
function applyLevelUps() {
  const before = state.runLevelUps;
  state.runLevelUps = Math.max(0, state.heroLevel - state.startLevel);
  return state.runLevelUps - before;
}

/* ---------------------------------------------------------
   パーティーボーナス
   データの members は「代表のキャラ no（数値）」か説明文。
   数値 N は「N と N+1（男女ペア）がそろう」と読む。読み方が違うものは下の表で上書きする。
   勇者は判定に含めない（仲間3人だけで判定）。名前が null の行（勇者違いの重複行）は使わない。
   --------------------------------------------------------- */
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const PARTY_BONUS_RULES = {
  // 勇者入りの4人組（データの members は勇者の no）。仲間3人の職業の組み合わせで判定する
  'ないすぱーてぃー':   { groups: [[3, 4], [11, 12], [13, 14]] },   // 戦士・黒魔法使い・白魔法使い
  'いだてんかるてっと': { groups: [[5, 6], [7, 8], [33, 34]] },     // 武道家・盗賊・忍者/クノイチ
  'りょだんぱれーど':   { groups: [[15, 16], [17, 18], [21, 22]] }, // 遊び人・踊り子・吟遊詩人
  'ももかっぷる':       { all: [45, 53] },                          // 桃太郎＋桃姫
  'まじょれんじゃー':   { distinct: range(36, 42), count: 3 },      // ちがう色の魔女3人
  '【あん】おともとりお':       { all: [46, 47, 48] },
  '【あん】しゅやくこんび':     { all: [45, 49] },                  // 桃太郎＋金太郎
  '【あん】ときわたりこんび':   { all: [50, 51] },                  // 浦島太郎＋かぐやひめ
  '【あん】ばくまつしし':       { all: [54, 55, 56] },
  '【あん】でんせつこんび':     { all: [35, 44] },                  // 伝説の勇者＋伝説の戦士
  '【あん】りそうとげんじつのとかい': { all: [57, 58] },            // 東京都＋トウキョウ
};
function bonusRule(b) {
  if (PARTY_BONUS_RULES[b.name]) return PARTY_BONUS_RULES[b.name];
  if (Array.isArray(b.members)) return { all: b.members };
  if (typeof b.members === 'number') return { all: [b.members, b.members + 1] };
  if (typeof b.members === 'string') {
    if (b.members.includes('都道府県')) return { prefectures: 3 };
    if (b.members.includes('3人')) return { same: 3 };
    if (b.members.includes('2人')) return { same: 2 };
  }
  return null;
}
function matchBonuses(companions) {
  const counts = new Map();
  companions.forEach((no) => counts.set(no, (counts.get(no) || 0) + 1));
  const maxSame = Math.max(...counts.values());
  return DATA.partyBonuses.filter((b) => {
    if (!b.name) return false;
    const r = bonusRule(b);
    if (!r) return false;
    if (r.same) return maxSame === r.same;
    if (r.prefectures) return companions.filter(isPrefecture).length >= r.prefectures;
    if (r.all) return r.all.every((no) => companions.includes(no));
    if (r.groups) return r.groups.every((g) => companions.some((no) => g.includes(no)));
    if (r.distinct) return new Set(companions.filter((no) => r.distinct.includes(no))).size >= r.count;
    return false;
  });
}
const bonusLabel = (b) => b.name.replace(/^【あん】/, '');

/* ---------------------------------------------------------
   画像の先読み
   --------------------------------------------------------- */
const imageCache = new Map();
function loadImage(url) {
  if (imageCache.has(url)) return imageCache.get(url).promise;
  const img = new Image();
  const promise = new Promise((resolve) => {
    img.onload = () => resolve(img);
    img.onerror = () => resolve(img); // 1枚欠けても止めない
  });
  img.src = url;
  imageCache.set(url, { img, promise });
  return promise;
}
const cachedImage = (url) => (imageCache.get(url) || {}).img;
function preloadCharaSprites(nos) {
  return Promise.all(nos.flatMap((no) => [loadImage(spriteUrl(no, 1)), loadImage(spriteUrl(no, 2))]));
}

/* ---------------------------------------------------------
   localStorage
   --------------------------------------------------------- */
function readInt(key, min) {
  const v = parseInt(localStorage.getItem(key), 10);
  return Number.isFinite(v) && v >= min ? v : min;
}
function readHero() {
  const v = parseInt(localStorage.getItem(LS_HERO), 10);
  return HERO_CHOICES.includes(v) ? v : null;
}
function readZukan() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_ZUKAN) || '[]');
    return new Set(Array.isArray(arr) ? arr.filter((n) => byNo.has(n)) : []);
  } catch (e) { return new Set(); }
}
// ランの始まりの状態に戻す：勇者は Lv（クリア回数+1）から、経験値は 0 から
function loadSaved() {
  LS_OLD_KEYS.forEach((k) => localStorage.removeItem(k));
  state.playerLevel = debug.on ? debug.level : clamp(readInt(LS_LEVEL, 1), RULE.LEVEL_MIN, RULE.LEVEL_MAX);
  // クリア回数（playerLevel）は数えつづけるが、ランの開始Lv（基本AP・MP）は START_LEVEL_MAX で止める
  state.startLevel = Math.min(state.playerLevel, RULE.START_LEVEL_MAX);
  state.heroLevel = state.startLevel;
  state.heroExp = 0;
}
const clearCount = () => state.playerLevel - 1;

/* モンスター図鑑：たおしたことのある敵・魔王の名前。
   この記録ができる前に遊んでいた人のために、クリア回数から たおした魔王を割り出して入れておく
   （開始Lv L のランで出る魔王は決まっているので、Lv1〜クリア回数 の魔王は たおし済み） */
function readMonsters() {
  let arr = null;
  try { arr = JSON.parse(localStorage.getItem(LS_MONSTERS) || 'null'); } catch (e) { arr = null; }
  if (!Array.isArray(arr)) {
    arr = [];
    const lv = clamp(readInt(LS_LEVEL, 1), RULE.LEVEL_MIN, RULE.LEVEL_MAX);
    for (let l = 1; l < lv; l++) {
      const b = bossForLevel(l);
      if (b && b.form && !arr.includes(b.form.data.name)) arr.push(b.form.data.name);
    }
    if (DATA) localStorage.setItem(LS_MONSTERS, JSON.stringify(arr));
  }
  return new Set(arr);
}
function addMonster(name) {
  if (debug.on || !name) return;
  const set = readMonsters();
  if (set.has(name)) return;
  set.add(name);
  localStorage.setItem(LS_MONSTERS, JSON.stringify(Array.from(set)));
}
// 魔王4系統のうち たおしたことのある系統の数（どの姿でも1回たおせば その系統は討伐済み）
function bossProgress() {
  const fams = buildBossFamilies();
  if (debug.on && debug.allBosses) return { done: fams.length, total: fams.length, fams: fams.map((f) => ({ f, done: true })) };
  const got = readMonsters();
  const list = fams.map((f) => ({ f, done: f.forms.some((fm) => got.has(fm.data.name)) }));
  return { done: list.filter((x) => x.done).length, total: fams.length, fams: list };
}
// 勇者を選べるか（開始Lv。現代の勇者は 魔王を全部たおしていることも条件）
function heroUnlocked(no) {
  if (state.playerLevel < (HERO_UNLOCK[no] || 0)) return false;
  if (no === GENDAI_NO) { const p = bossProgress(); return p.done >= p.total; }
  return true;
}
const gendaiUnlocked = () => heroUnlocked(GENDAI_NO);

/* ---------------------------------------------------------
   歩行アニメ
   --------------------------------------------------------- */
function paintSprite(img) {
  const no = img.dataset.no;
  if (!no) return;
  const url = spriteUrl(no, walkFrame);
  if (img.getAttribute('src') !== url) img.setAttribute('src', url);
}
function setSprite(img, no) {
  img.dataset.no = no;
  paintSprite(img);
}
setInterval(() => {
  walkFrame = walkFrame === 1 ? 2 : 1;
  $$('.screen.active .sprite[data-no]').forEach(paintSprite);
}, WALK_FRAME_MS);

/* ---------------------------------------------------------
   画面（フェーズ）管理
   --------------------------------------------------------- */
const phase = {
  timers: [],
  rafId: 0,
  cleanups: [],
  every(ms, fn) { this.timers.push(setInterval(fn, ms)); },
  later(ms, fn) { this.timers.push(setTimeout(fn, ms)); },
  loop(fn) {
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (fn(dt) !== false) this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  },
  on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this.cleanups.push(() => target.removeEventListener(type, fn, opts));
  },
  clear() {
    this.timers.forEach((t) => { clearInterval(t); clearTimeout(t); });
    this.timers = [];
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.cleanups.forEach((f) => f());
    this.cleanups = [];
  },
};

const screens = {};
let current = null;

function go(name) {
  if (current) {
    phase.clear();
    if (screens[current].exit) screens[current].exit();
    $(`#screen-${current}`).classList.remove('active');
  }
  if (current && current !== name) SE.transition(); // 次のシーンへ：ザザザ
  if (current === 'title' && name !== 'title') $('#title-status').textContent = '';
  current = name;
  setMelonBubble(name);
  $(`#screen-${name}`).classList.add('active');
  screens[name].enter();
}

/* HUD（LV / こうげき / MP）：全画面共通のヘッダー #hud に出す（screenId は呼び出し側の目印として残す） */
// レベルの表示：99 をこえたら「99+」
const lvText = (lv) => (lv > RULE.LEVEL_SHOW_MAX ? `${RULE.LEVEL_SHOW_MAX}+` : String(lv));
function setHud(screenId, { lv, ap, mp }) {
  const root = $('#hud');
  if (lv !== undefined) $('[data-hud="lv"]', root).textContent = lvText(lv);
  if (ap !== undefined) $('[data-hud="ap"]', root).textContent = ap;
  if (mp !== undefined) $('[data-hud="mp"]', root).textContent = mp;
}
function refreshHud(screenId) {
  const s = stats();
  setHud(screenId, { lv: state.heroLevel, ap: s.attack, mp: s.magic });
}
// パーティーが決まる前（タイトル・勇者選択・ずかん）は勇者ひとりの値を出す
function heroHud(screenId) {
  const no = readHero() || state.heroNo || HERO_NOS[0];
  const s = partyStats([{ no, items: [] }], [], 0);
  setHud(screenId, { lv: state.heroLevel, ap: s.attack, mp: s.magic });
}
function bumpHud(screenId, key = 'ap') {
  // 数字と、剣（AP）・杖（MP）のアイコンをいっしょに大小させる
  [$(`#hud [data-hud="${key}"]`), $(`#hud [data-hud-icon="${key}"]`)].forEach((el) => {
    if (!el) return;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  });
}

/* キャラ絵の不透明部分の上端・下端（隊列の間隔計算用） */
const boundsCache = new Map();
function spriteBounds(no) {
  if (boundsCache.has(no)) return boundsCache.get(no);
  let top = 1;
  let bottom = 0;
  [1, 2].forEach((frame) => {
    const img = cachedImage(spriteUrl(no, frame));
    if (!img || !img.naturalWidth) return;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const cx = c.getContext('2d');
    cx.drawImage(img, 0, 0);
    let data;
    try { data = cx.getImageData(0, 0, w, h).data; } catch (e) { return; }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 16) {
          top = Math.min(top, y / h);
          bottom = Math.max(bottom, (y + 1) / h);
          break;
        }
      }
    }
  });
  const b = bottom > top ? { top, bottom } : { top: 0, bottom: 1 };
  boundsCache.set(no, b);
  return b;
}

/* 共通の演出 */
function floatText(parent, x, y, text, cls = '') {
  const el = document.createElement('div');
  el.className = `dmg ${cls}`;
  el.textContent = text;
  el.style.left = `${(x / 1080) * 100}%`;
  el.style.top = `${y}px`;
  el.addEventListener('animationend', () => el.remove());
  parent.appendChild(el);
  return el;
}
function playOnce(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}
function showBanner(id, html) {
  const el = $(id);
  el.innerHTML = html;
  fitText(el, el);
  playOnce(el, 'on');
}
/* 画面に入りなおしたとき、前回の演出（.on のアニメーション）がもう一度流れないように消す */
function clearEffects(root) {
  $$('.on', root).forEach((el) => el.classList.remove('on'));
  root.classList.remove('screen-shake');
}
/* ひかりの玉（魔王戦）と魔法の全体攻撃ゲージ（ザコ戦）の大きさと位置：ORB 定数から */
function setOrbVars(scr) {
  scr.style.setProperty('--orb-size', `calc(${ORB.size} * var(--u))`);
  scr.style.setProperty('--orb-top', `calc(${ORB.centerY - ORB.size / 2} * var(--u))`);
  scr.style.setProperty('--orb-ring', `calc(${ORB.ring} * var(--u))`);
}
/* 白枠メッセージの改行ルール：自動では折り返さず（CSS で white-space: pre / nowrap）、
   1行が枠からはみ出すときは文字を少しずつ小さくして収める。
   改行は、意味の塊が分かれるところ（例：アイテム名 と AP＋○）にだけ文の中で \n や <br> を入れる */
const FIT_MIN_SCALE = 0.5;
function fitText(el, box = el.parentElement) {
  el.style.fontSize = '';
  const base = parseFloat(getComputedStyle(el).fontSize);
  if (!base || !box) return;
  const over = () => box.scrollHeight > box.clientHeight + 1
    || box.scrollWidth > box.clientWidth + 1
    || el.scrollWidth > el.clientWidth + 1;
  let scale = 1;
  while (over() && scale > FIT_MIN_SCALE) {
    scale = Math.max(FIT_MIN_SCALE, scale - 0.05);
    el.style.fontSize = `${base * scale}px`;
  }
}
// 画面下のメッセージ枠（.msg-box）の中は文字の大きさ固定（MSG_FONT）。縮めずに、収まらなければ折り返す
function setMsg(sel, text) {
  const el = $(sel);
  el.textContent = text;
  if (el.closest('.msg-box')) { el.style.fontSize = ''; return; }
  fitText(el);
}
/* 倒したモンスターを 名前・数・得点 で集計（結果画面の内訳に使う） */
function recordDefeat(name, score) {
  addMonster(name); // モンスター図鑑に登録
  let row = state.defeated.find((r) => r.name === name);
  if (!row) { row = { name, count: 0, score: 0 }; state.defeated.push(row); }
  row.count += 1;
  row.score += score;
}
// 会心判定
const rollCrit = () => Math.random() < Math.max(0, stats().critical) / RULE.CRIT_RATE_DIV;

/* =========================================================
   1. タイトル
   ========================================================= */
screens.title = {
  enter() {
    if (debug.on && debug.expired) { endDebug(); return; }
    loadSaved();
    $('#screen-title').classList.toggle('gendai', gendaiUnlocked());
    heroHud('title');
  },
};

/* 7. 裏技：タイトル画面で スワイプ 上・上・下・下・左・右・左・右 ＋ タップ2回（コナミコマンドのスマホ版）→ debugモード */
const KONAMI = ['U', 'U', 'D', 'D', 'L', 'R', 'L', 'R', 'T', 'T'];
const KONAMI_SWIPE_MIN = 0.04;   // スワイプとみなす最小の距離（画面幅に対する割合）。これより短い動きはタップ
const konami = { step: 0 };      // いくつ目まで合っているか（RESET ボタンでも 0 に戻す）
function setupKonami() {
  const el = $('#screen-title');
  let start = null;
  let last = null;
  el.addEventListener('pointerdown', (e) => {
    if (current !== 'title' || !e.isPrimary) return;
    start = { x: e.clientX, y: e.clientY, onButton: !!e.target.closest('button') };
    last = { x: e.clientX, y: e.clientY };
    titleTrail.add(e.clientX, e.clientY, true);
  });
  el.addEventListener('pointermove', (e) => {
    if (!start || !e.isPrimary) return;
    last = { x: e.clientX, y: e.clientY };
    titleTrail.add(e.clientX, e.clientY, false);
  });
  // ブラウザがスワイプを途中で取り上げたとき（pointercancel）も、最後に指があった位置で判定する
  const finish = (e) => {
    if (!start || current !== 'title') return;
    const endX = e.type === 'pointercancel' ? last.x : e.clientX;
    const endY = e.type === 'pointercancel' ? last.y : e.clientY;
    const dx = endX - start.x;
    const dy = endY - start.y;
    const min = el.getBoundingClientRect().width * KONAMI_SWIPE_MIN;
    let k = null;
    // 方向は 縦と横の 大きいほうに丸める
    if (Math.max(Math.abs(dx), Math.abs(dy)) >= min) k = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U');
    else if (!start.onButton) k = 'T';
    start = null;
    if (!k) return;
    if (k !== KONAMI[konami.step]) { konami.step = 0; return; } // まちがえたら 音を出さずに最初から
    SE.konami(konami.step);
    konami.step += 1;
    if (konami.step >= KONAMI.length) { konami.step = 0; localStorage.setItem(LS_CRT_UNLOCK, '1'); startDebug(99); } // ブラウン管モードは ここで ずっと解放
  };
  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', finish);
}
// level 99：開始Lv99＋魔王全討伐＋現代の勇者解放（裏技・?debug=99）／level 1：開始Lv1・未解放のまま（?debug=1）
/* タイトルのスワイプの軌跡：ザコ戦（drawTrail）と同じ、光る線が細くなって消える */
const titleTrail = {
  pts: [],
  raf: 0,
  last: 0,
  add(clientX, clientY, start) {
    const c = $('#title-trail');
    const r = c.getBoundingClientRect();
    this.pts.push({ x: ((clientX - r.left) / r.width) * 1080, y: ((clientY - r.top) / r.width) * 1080, t: 0, start });
    if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame((n) => this.tick(n)); }
  },
  tick(now) {
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    const cx = $('#title-trail').getContext('2d');
    const c = cx.canvas;
    cx.clearRect(0, 0, c.width, c.height);
    this.pts.forEach((p) => { p.t += dt; });
    this.pts = this.pts.filter((p) => p.t < SWIPE.TRAIL_SEC);
    const k = c.width / 1080;
    cx.lineCap = 'round';
    cx.lineJoin = 'round';
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1];
      const b = this.pts[i];
      if (b.start) continue;
      const life = 1 - b.t / SWIPE.TRAIL_SEC;
      cx.strokeStyle = `rgba(255, 250, 200, ${life})`;
      cx.lineWidth = 26 * k * life + 4 * k;
      cx.beginPath();
      cx.moveTo(a.x * k, a.y * k);
      cx.lineTo(b.x * k, b.y * k);
      cx.stroke();
    }
    this.raf = this.pts.length ? requestAnimationFrame((n) => this.tick(n)) : 0;
  },
};
function startDebug(level = 99) {
  debug.on = true;
  debug.level = level;
  refreshCrt();
  debug.allBosses = level >= 99;
  debug.until = Date.now() + DEBUG_LIMIT_MS;
  debug.expired = false;
  loadSaved();
  if (current === 'title') screens.title.enter();
  SE.levelup();
  clearInterval(debug.timer);
  debug.timer = setInterval(debugTick, 250);
  debugTick();
}
// のこり時間の表示（画面の左上・全画面）。時間が切れたら、遊んでいる途中ならタイトルに戻ったときに ふつうの状態へ
function debugTick() {
  const badge = $('#debug-timer');
  const left = Math.max(0, debug.until - Date.now());
  const sec = Math.ceil(left / 1000);
  const mmss = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  const label = debug.allBosses ? 'うらわざ' : `テストLv${debug.level}`;
  badge.hidden = false;
  badge.textContent = left > 0 ? `${label} のこり ${mmss}` : `${label} じかんぎれ（タイトルで おわり）`;
  if (current === 'title' && left > 0) {
    const st = $('#title-status');
    const msg = debug.allBosses ? 'うらわざ はつどう！ デバッグモード（Lv99）' : `テストモード（Lv${debug.level}・セーブしない）`;
    if (st.textContent !== msg) { st.textContent = msg; fitText(st, st); }
  }
  if (left <= 0) {
    debug.expired = true;
    // ラン（勇者選択〜結果）の途中では切らない：セーブしない状態のまま最後まで遊び、タイトルに戻ったら終わる
    if (current === 'title' || current === 'zukan') endDebug();
  }
}
function endDebug() {
  clearInterval(debug.timer);
  debug.timer = 0;
  debug.on = false;
  refreshCrt();
  debug.expired = false;
  konami.step = 0;
  $('#debug-timer').hidden = true;
  loadSaved();
  if (current === 'title') {
    screens.title.enter();
    const st = $('#title-status');
    st.textContent = 'うらわざの じかんが おわった';
    fitText(st, st);
  }
}

/* ブラウン管モード：一度コナミコマンドを入れたら ずっと使える（デバッグモードの最中も使える）。
   まだのときは ボタンを「？？？」にして 効果も出さない */
const crtUnlocked = () => debug.on || localStorage.getItem(LS_CRT_UNLOCK) === '1';
function refreshCrt() {
  const btn = $('#btn-crt');
  const open = crtUnlocked();
  const on = open && localStorage.getItem(LS_CRT) === 'on';
  $('#game').classList.toggle('crt-on', on);
  btn.disabled = !open;
  btn.textContent = open ? (on ? 'ブラウン管：ON' : 'ブラウン管：OFF') : '？？？';
  btn.classList.toggle('off', !on);
}

/* タイトルロゴの白い地を透明にする */
function makeLogoTransparent() {
  const img = cachedImage(IMG.logo);
  const el = $('.title-logo');
  if (!img || !img.naturalWidth) return;
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const cx = c.getContext('2d');
    cx.drawImage(img, 0, 0);
    const id = cx.getImageData(0, 0, w, h);
    const d = id.data;
    const isWhite = (p) => d[p * 4] >= 253 && d[p * 4 + 1] >= 253 && d[p * 4 + 2] >= 253;
    const seen = new Uint8Array(w * h);
    const stack = [];
    for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
    while (stack.length) {
      const p = stack.pop();
      if (seen[p] || !isWhite(p)) continue;
      seen[p] = 1;
      d[p * 4 + 3] = 0;
      const x = p % w;
      if (x > 0) stack.push(p - 1);
      if (x < w - 1) stack.push(p + 1);
      if (p >= w) stack.push(p - w);
      if (p < w * (h - 1)) stack.push(p + w);
    }
    cx.putImageData(id, 0, 0);
    el.src = c.toDataURL('image/png');
  } catch (err) {
    console.warn('ロゴの透過に失敗', err);
  }
}

/* =========================================================
   2. 勇者選択
   ========================================================= */
screens.hero = {
  enter() {
    loadSaved();
    const last = readHero();
    $$('.hero-card').forEach((card) => {
      const no = Number(card.dataset.no);
      const open = heroUnlocked(no);
      card.classList.remove('picked');
      card.classList.toggle('locked', !open); // 未解放：影（シルエット）＋解放の条件
      card.classList.toggle('last', open && no === last);
      setSprite($('.sprite', card), no);
      // 57番（東京都）は勇者選択では「現代の勇者」と出す
      $('.hero-name', card).textContent = open ? (no === GENDAI_NO ? '現代の勇者' : charaName(no)) : `LV${HERO_UNLOCK[no]}で解放`;
      let kana = open ? (HERO_KANA[no] || '') : '？？？';
      if (!open && no === GENDAI_NO && state.playerLevel >= HERO_UNLOCK[no]) {
        const p = bossProgress();
        kana = `まおう ${p.done}/${p.total} たいじ`;
      }
      $('.hero-kana', card).textContent = kana;
      phase.on(card, 'click', () => { if (open) this.choose(no, card); });
    });
    fitText($('.hero-head'), $('.hero-head'));
    // 9. 現代の勇者が選べるときの説明
    $('.hero-foot').textContent = gendaiUnlocked()
      ? 'げんだいの ゆうしゃを えらんだら、\nまおうの ダメージすうを\nきそう モードに なるよ'
      : 'ゆうしゃを えらんだら、\nまおうを たおす なかまを あつめよう';
    heroHud('hero');
  },
  choose(no, card) {
    if ($('.hero-card.picked')) return;
    card.classList.add('picked');
    state.heroNo = no;
    save(LS_HERO, String(no));
    phase.later(300, () => go('tavern'));
  },
};

/* =========================================================
   3. 酒場ルーレット
   ========================================================= */
screens.tavern = {
  pool: [],
  slots: [],

  enter() {
    loadSaved();
    // 勇者は勇者選択で決めた state.heroNo（debugモードはセーブしないので、ここで読み直さない）
    // 出現プール：解放Lv（levellock）が勇者レベルに届いたキャラ。勇者は除外。重みはレアから
    // 現代の勇者（東京都）で出たときは、東京都が仲間にもう1人出ないようにする
    this.pool = DATA.characters.filter((c) => !HERO_NOS.includes(c.no) && c.no !== state.heroNo
      && (RULE.UNLOCK_INCLUSIVE ? c.levellock <= state.heroLevel : c.levellock < state.heroLevel));
    preloadCharaSprites(this.pool.map((c) => c.no));

    setSprite($('#tavern-hero-img'), state.heroNo);
    $('#tavern-top').textContent = 'なかまを えらぼう！';

    this.zukan = readZukan(); // NEW 表示用（図鑑にまだいないキャラ）
    this.slots = $$('.slot').map((el) => ({
      el,
      img: $('.sprite', el),
      name: $('.slot-name', el),
      newEl: $(`.slot-new[data-i="${el.dataset.i}"]`),
      no: 0,
      spinning: true,
    }));
    this.slots.forEach((slot) => phase.on(slot.el, 'click', () => this.stop(slot)));

    // リセットボタンは全画面共通（setupResetButton）。酒場では「ルーレットのやり直し」になる

    phase.on($('#btn-depart'), 'click', () => this.depart());

    this.respin();
    phase.every(SLOT_SWITCH_MS, () => this.spinTick());
  },

  respin() {
    this.slots.forEach((slot) => {
      slot.spinning = true;
      slot.el.classList.remove('stopped');
      slot.el.classList.add('spinning');
      this.showRandom(slot);
    });
    $('#btn-depart').hidden = true;
    $('#tavern-bonus').hidden = true;
    $('#tavern-msg').hidden = false;
    setMsg('#tavern-msg', 'なかまを えらんだら、\nぶきや まほうを ゲットして つよくなろう\n（リセットで選び直しできるよ）');
    this.updateHud();
  },

  showRandom(slot) {
    if (!this.pool.length) return;
    let c = pickWeighted(this.pool, (x) => rareWeight(x.rare));
    if (this.pool.length > 1 && c.no === slot.no) c = pickWeighted(this.pool, (x) => rareWeight(x.rare));
    slot.no = c.no;
    setSprite(slot.img, c.no);
    slot.name.textContent = c.name;
    slot.newEl.hidden = this.zukan.has(c.no);
  },

  spinTick() {
    this.slots.forEach((slot) => { if (slot.spinning) this.showRandom(slot); });
  },

  stop(slot) {
    if (!slot.spinning) return;
    SE.slotStop();
    slot.spinning = false;
    slot.el.classList.remove('spinning');
    slot.el.classList.add('stopped');
    if (this.slots.every((s) => !s.spinning)) {
      $('#tavern-top').textContent = 'なかまが そろった！';
      $('#tavern-msg').hidden = true;
      // パーティーボーナス判定（仲間3人で）
      const bonuses = matchBonuses(this.slots.map((s) => s.no));
      const box = $('#tavern-bonus');
      box.hidden = !bonuses.length;
      box.innerHTML = '';
      bonuses.forEach((b) => {
        const p = document.createElement('p');
        const parts = [];
        if (num(b.attack)) parts.push(`こうげき×${(1 + b.attack).toFixed(1)}`);
        if (num(b.magic)) parts.push(`まほう×${(1 + b.magic).toFixed(1)}`);
        if (num(b.luck)) parts.push(`うん+${b.luck}`);
        p.innerHTML = `<b></b> <small>${parts.join(' ')}</small>`;
        p.firstChild.textContent = `${bonusLabel(b)}！`;
        box.appendChild(p);
      });
      $('#btn-depart').hidden = false;
    }
    this.updateHud();
  },

  // HUD：勇者＋止まった仲間のパラメーター合計（そろったらボーナス込み）
  updateHud() {
    const stopped = this.slots.filter((s) => !s.spinning).map((s) => s.no);
    const members = [state.heroNo, ...stopped].map((no) => ({ no, items: [] }));
    const bonuses = stopped.length === SLOT_COUNT ? matchBonuses(stopped) : [];
    const s = partyStats(members, bonuses, 0);
    setHud('tavern', { lv: state.heroLevel, ap: s.attack, mp: s.magic });
  },

  depart() {
    if (!this.slots.every((s) => !s.spinning)) return;
    state.party = [state.heroNo, ...this.slots.map((s) => s.no)]; // 重複はそのまま許可
    state.bonuses = matchBonuses(this.slots.map((s) => s.no));
    SE.depart();
    analytics.event('roulette_confirm', { party: state.party.join('-'), bonus: state.bonuses.map((b) => b.name).join(',') });
    go('field');
  },
};

/* =========================================================
   4. 移動・宝箱フェーズ
   ========================================================= */
const FIELD = {
  W: 1080,
  H: 1310,          // キャンバスの高さ（ヘッダー 120 とフッター 1430 のあいだ）
  SPEED: 340,
  SPRITE: 150,
  PARTY_X: 540,
  PARTY_HEAD_Y: 700,
  PARTY_MARGIN: 2,
  BOX: 180,         // 宝箱の描画サイズ（絵の見える部分は約7割＝126。キャラ 150 より小さい）
  HIT_PAD: 36,
  BOX_INTERVAL: 0.8,     // 宝箱が出る基本の間隔（秒）。実際は BOX_INTERVAL ÷（1 ＋ 運合計 ÷ BOX_LUCK_DIV）
  BOX_LUCK_DIV: 50,      // 運が高いほど間隔が短くなり、宝箱が多く出る
  BOX_MAX_ON_SCREEN: 7,  // 画面に同時に出ている宝箱の上限（重なりすぎないように）
  BOX_X_APART: 190,
  SPEED_DIV: 50,         // スクロールの速さ ＝ SPEED ×（1 ＋ 速さ合計 ÷ SPEED_DIV）
  MIMIC_BONUS_BOXES: 3,  // ミミックを倒すと、画面のまん中あたりに出る宝箱の数
  MIMIC_TAPS: 5,    // ミミック出現率は 運合計 から（RULE.MIMIC_PER_LUCK）
  MIMIC_SIZE: 190,
  EXIT_SPEED: 520,  // 移動の終わり：背景は止めたまま、勇者たちがこの速さで画面の外へ歩いて出る
};
// 背景のスクロール：絵をそのまま縦にくり返す（ラップ）。上下反転はしない（木や山が逆さまにならない）。
// ふつうは絵の全体（0〜1920）をくり返す。上の帯（〜116）とメッセージ窓（1280〜）が描かれた古い絵は、そのあいだだけを使う
const FIELD_SRC_FULL = [0, 1920];
const FIELD_SRC_RANGE = {          // ファイル名 → [切り出す上端, 下端]
  'field2.png': [116, 1272],
  'cave2.png': [116, 1272],
  'castle1.png': [116, 1272],
};
const fieldSrcRange = (url) => FIELD_SRC_RANGE[(url || '').split('/').pop().split('?')[0]] || FIELD_SRC_FULL;
const mimicRate = () => Math.min(RULE.MIMIC_MAX, stats().luck * RULE.MIMIC_PER_LUCK);

// 宝箱で増えた分を「AP＋○ MP＋○」の形に（増えたほうだけ）
function apMpText(before, after) {
  const parts = [];
  if (after.attack !== before.attack) parts.push(`AP＋${after.attack - before.attack}`);
  if (after.magic !== before.magic) parts.push(`MP＋${after.magic - before.magic}`);
  return parts.join(' ') || 'へんかなし';
}
// アイテムの効果を「こうげき+2 まほう+1」の形に（結果画面の一覧用）
function itemEffectText(item) {
  const parts = PARAM_KEYS.filter((k) => num(item[k])).map((k) => `${PARAM_LABEL[k]}${item[k] > 0 ? '+' : ''}${item[k]}`);
  return parts.join(' ');
}

screens.field = {
  enter() {
    const canvas = $('#field-canvas');
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    const bgs = fieldBgPool(state.heroLevel); // フィールドに入る時点の勇者Lv ＝ ランの開始Lv
    this.bgUrl = bgs.length ? pick(bgs) : asset(fieldBgPath('field', 1));

    this.partyY = this.layoutParty(state.party.map(() => ({ top: 0, bottom: 1 })));
    preloadCharaSprites(state.party)
      .then(() => { this.partyY = this.layoutParty(state.party.map((no) => spriteBounds(no))); });

    // 1ラン分の記録をリセット
    state.members = state.party.map((no) => ({ no, items: [] }));
    Object.assign(state, {
      runLevelUps: 0, levelGain: 0, startLevel: state.heroLevel, heroExp: 0, kills: 0, maxCombo: 0, defeated: [],
      zakoDamage: 0, bossDamage: 0, bossName: '', bossCleared: false, bossTimeLeft: 0,
      supers: [], zukanNew: 0, levelUpPlayer: false, playSec: 0, damageMode: false,
    });
    refreshHud('field');
    $('#field-popups').innerHTML = '';
    const bonusText = state.bonuses.length ? `${state.bonuses.map(bonusLabel).join('・')} はつどう！\n` : '';
    setMsg('#field-msg', `${bonusText}ゆうしゃたちは ぼうけんに でた！\nたからばこを タップしよう`);

    let scroll = 0;
    let elapsed = 0;
    let sinceSpawn = 0;
    const boxes = [];
    this.boxes = boxes;
    const st0 = stats();
    // 速さ合計でスクロールが速くなる（宝箱は取りにくくなるが、ザコ戦の敵が早く出る）
    const speed = FIELD.SPEED * (1 + Math.max(0, st0.speed) / FIELD.SPEED_DIV);
    // 運合計で宝箱の出る間隔が短くなる（＝宝箱が多く出る）
    const boxInterval = FIELD.BOX_INTERVAL / (1 + Math.max(0, st0.luck) / FIELD.BOX_LUCK_DIV);
    this.fieldSpeed = speed;
    this.mimic = null;
    this.exitY = 0;          // 終わりの歩き出し：隊列をどれだけ下へ進めたか
    let exiting = false;
    const rate = mimicRate();

    phase.on(canvas, 'pointerdown', (e) => {
      if (exiting || !e.isPrimary) return; // 2本目以降の指は無視
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left) * FIELD.W / r.width;
      const y = (e.clientY - r.top) * FIELD.H / r.height;
      if (this.mimic) {
        const reach = FIELD.MIMIC_SIZE / 2 + FIELD.HIT_PAD;
        if (Math.abs(x - this.mimic.x) <= reach && Math.abs(y - this.mimic.y) <= reach) this.hitMimic();
        return;
      }
      const reach = FIELD.BOX / 2 + FIELD.HIT_PAD;
      for (let i = boxes.length - 1; i >= 0; i--) {
        const b = boxes[i];
        if (Math.abs(x - b.x) <= reach && Math.abs(y - b.y) <= reach) {
          boxes.splice(i, 1);
          if (b.mimic) this.startMimic(b);
          else this.openBox(b);
          break;
        }
      }
    });

    phase.loop((dt) => {
      elapsed += dt;
      // 時間になったら（ミミック戦中は倒すまで待つ）背景を止め、勇者たちが画面の外まで歩いて出たら次へ
      if (!exiting && elapsed >= FIELD_SECONDS && !this.mimic) { exiting = true; state.playSec = elapsed; }
      if (exiting) {
        this.exitY += FIELD.EXIT_SPEED * dt;
        this.draw(ctx, scroll, boxes);
        $('#time-bar-fill').style.width = '0%';
        const topEdge = Math.min(...this.partyY) - FIELD.SPRITE / 2 + this.exitY;
        if (topEdge > FIELD.H) { go('zako'); return false; }
        return true;
      }
      const moving = !this.mimic;
      if (moving) {
        scroll += speed * dt;
        sinceSpawn += dt;
        if (boxes.length < FIELD.BOX_MAX_ON_SCREEN && sinceSpawn >= boxInterval && elapsed < FIELD_SECONDS - 1.5) {
          let x;
          let tries = 0;
          // 下から出たばかりの宝箱と横に重ならない位置
          const near = boxes.filter((b) => b.y > FIELD.H - FIELD.BOX * 2);
          do {
            x = 80 + Math.random() * (FIELD.W - 160);
            tries++;
          } while (tries < 20 && near.some((b) => Math.abs(b.x - x) < FIELD.BOX_X_APART));
          boxes.push({ x, y: FIELD.H + FIELD.BOX, mimic: Math.random() < rate });
          sinceSpawn = 0;
        }
        for (let i = boxes.length - 1; i >= 0; i--) {
          boxes[i].y -= speed * dt;
          if (boxes[i].y < -FIELD.BOX) boxes.splice(i, 1);
        }
      }
      if (this.mimic) this.mimic.hitT = Math.max(0, this.mimic.hitT - dt);

      this.draw(ctx, scroll, boxes);

      const left = Math.max(0, FIELD_SECONDS - elapsed);
      $('#time-bar-fill').style.width = `${(left / FIELD_SECONDS) * 100}%`;
      return true;
    });
  },

  startMimic(box) {
    this.mimic = { x: box.x, y: Math.min(Math.max(box.y, FIELD.MIMIC_SIZE / 2), FIELD.H - FIELD.MIMIC_SIZE / 2), hp: FIELD.MIMIC_TAPS, hitT: 0 };
    setMsg('#field-msg', 'ミミックだった！\nタップして たおそう！');
    SE.mimic();
  },

  hitMimic() {
    const m = this.mimic;
    m.hp -= 1;
    m.hitT = 0.12;
    if (m.hp > 0) { SE.mimicHit(); return; }
    this.mimic = null;
    recordDefeat('ミミック', SCORE.PER_KILL);
    setMsg('#field-msg', 'ミミックを やっつけた！\nぼうけんを つづけよう');
    this.showPopup(m.x, m.y, '<b>ミミックを やっつけた！</b>');
    SE.levelup();
    // ごほうび：画面のまん中あたり（隊列の左右）に宝箱が出る。ふつうの宝箱と同じく流れていく
    const cy = FIELD.H / 2;
    const spots = [[190, cy - 170], [890, cy], [190, cy + 170], [890, cy + 340], [190, cy + 510]];
    for (let i = 0; i < FIELD.MIMIC_BONUS_BOXES; i++) {
      const [x, y] = spots[i % spots.length];
      this.boxes.push({ x, y, mimic: false });
    }
  },

  draw(ctx, scroll, boxes) {
    const bg = cachedImage(this.bgUrl);
    const { W, H } = FIELD;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (bg && bg.complete && bg.naturalWidth) {
      // 絵の [top, bottom) を縦に並べてくり返す（下端の次に上端がそのままつながる）
      const [top, bottom] = fieldSrcRange(this.bgUrl);
      const k = bg.naturalWidth / W;   // 絵の大きさが 1080 幅でなくても合わせる
      const h = bottom - top;
      const start = -Math.floor(scroll % h);
      for (let y0 = start; y0 < H; y0 += h) {
        ctx.drawImage(bg, 0, top * k, W * k, h * k, 0, y0, W, h);
      }
    }
    const boxImg = cachedImage(IMG.box);
    boxes.forEach((b) => {
      if (boxImg && boxImg.naturalWidth) ctx.drawImage(boxImg, b.x - FIELD.BOX / 2, b.y - FIELD.BOX / 2, FIELD.BOX, FIELD.BOX);
    });
    if (this.mimic) {
      const mImg = cachedImage(IMG.mimic);
      const m = this.mimic;
      const jx = m.hitT > 0 ? (Math.random() - 0.5) * 24 : 0;
      if (mImg && mImg.naturalWidth) {
        const z = FIELD.MIMIC_SIZE;
        ctx.drawImage(mImg, m.x - z / 2 + jx, m.y - z / 2, z, z);
      }
    }
    const s = FIELD.SPRITE;
    for (let i = state.party.length - 1; i >= 0; i--) {
      const no = state.party[i];
      const frame = ((walkFrame + i) % 2) + 1;
      const img = cachedImage(spriteUrl(no, frame));
      if (!img || !img.naturalWidth) continue;
      ctx.drawImage(img, FIELD.PARTY_X - s / 2, this.partyY[i] + this.exitY - s / 2, s, s);
    }
  },

  layoutParty(bounds) {
    const s = FIELD.SPRITE;
    const ys = [FIELD.PARTY_HEAD_Y];
    for (let i = 1; i < bounds.length; i++) {
      const frontTop = ys[i - 1] - s / 2 + bounds[i - 1].top * s;
      const backBottomFromCenter = -s / 2 + bounds[i].bottom * s;
      ys.push(frontTop - FIELD.PARTY_MARGIN - backBottomFromCenter);
    }
    const top = Math.min(...ys) - s / 2;
    const bottom = Math.max(...ys) + s / 2;
    const shift = top < 0 ? -top : bottom > FIELD.H ? FIELD.H - bottom : 0;
    return ys.map((y) => y + shift);
  },

  // 宝箱：パーティの誰か（その職業が見つけられるアイテムがある人）がアイテムを見つける。
  // アイテムの加算分は見つけた本人の値に足す。
  openBox(box) {
    const finders = state.members
      .map((m) => ({ m, items: DATA.items.filter((it) => Array.isArray(it.jobs) && it.jobs.includes(m.no)) }))
      .filter((f) => f.items.length);
    if (!finders.length) {
      setMsg('#field-msg', 'たからばこを あけた！\nしかし からっぽだった…');
      this.showPopup(box.x, box.y, 'からっぽ…');
      return;
    }
    const f = pick(finders);
    const item = pick(f.items);
    const before = stats();
    f.m.items.push(item);
    refreshHud('field');
    const after = stats();
    if (after.attack !== before.attack) bumpHud('field', 'ap');
    if (after.magic !== before.magic) bumpHud('field', 'mp');
    const who = charaName(f.m.no);
    const eff = apMpText(before, after);
    setMsg('#field-msg', `${who}は ${item.name}${item.word || 'をみつけた'}！\n${eff}`);
    SE.box();
    const pop = this.showPopup(box.x, box.y, '<span></span><br><b></b>');
    pop.firstChild.textContent = item.name;
    pop.lastChild.textContent = eff;
    fitText(pop, pop);
  },

  showPopup(x, y, html) {
    const pop = document.createElement('div');
    pop.className = 'popup';
    const px = x < FIELD.PARTY_X ? 262 : FIELD.W - 262; // ポップアップ（最大幅 500）が画面の端からはみ出さない位置
    pop.style.left = `${(px / FIELD.W) * 100}%`;
    pop.style.top = `${(Math.min(Math.max(y, 80), FIELD.H - 80) / FIELD.H) * 100}%`;
    pop.innerHTML = html;
    pop.addEventListener('animationend', () => pop.remove());
    $('#field-popups').appendChild(pop);
    fitText(pop, pop);
    return pop;
  },
};

/* =========================================================
   5. ザコ戦（調整値）
   ========================================================= */
const ZAKO_SECONDS = 15;
const ZAKO_DARK_MS = 800;       // ザコ戦の終わりの暗転の長さ
const ZAKO_ARENA_H = 957;        // 敵が動き回る範囲（1080×957。下は全体攻撃ゲージの玉とメッセージ）
const ZAKO_MAX_ON_SCREEN = 4;   // 画面に同時に出ている敵の数（最大）
// 補充：制限時間のあいだ敵は無限に出る。枠が空いてから次の敵が出るまでの秒数 ＝ BASE ÷（1 ＋ 速さ合計 ÷ SPEED_DIV）
const ZAKO_REFILL = { BASE: 0.8, SPEED_DIV: 50 };
// ザコの HP は 開始Lv で増える：HP ×（1 ＋ 開始Lv ÷ HP_LEVEL_DIV）
const ZAKO_HP_LEVEL_DIV = 20;
const ZAKO_ROCK_MAX = 1;         // びっくり岩の仲間（上位種を含む）は画面に同時にこの数まで
const LV_POPUP_MERGE_MS = 700;   // この時間内に続けてレベルが動いたら、同じ枠の数字を足す
// フラスコンの大きさは2種類：でてくるLv がこの値より低いフラスコン（フラスコン・ダイ・エコ・ギャル）は 小さく（ZAKO_SMALL_SCALE 倍）、
// 上位種（フラスコンLv20／40／60）は いまの大きさ。メタルフラスコンは対象外
const ZAKO_SMALL_BELOW_LV = 20;
const ZAKO_SMALL_SCALE = 0.7;
const ZAKO_SIZE = 220;
// ヒット反応（一撃で倒せなかったとき）：白く光る＋揺れる＋少しノックバック。被弾画像がある敵はそのあいだ切り替える
const ZAKO_HIT = {
  FLASH_MS: 140,     // 白く光る（被弾画像に切り替える）時間
  KNOCKBACK: 46,     // 当たった位置から押し返す距離（1080基準）
};
// 見た目・出やすさ・動き・滞在時間（数値データは QQ_DATA.enemies から name で引く）
//   moves：down 上→下／up 下→上／right 左→右／left 右→左（画面の端から出たら消える）、wander 自由に動き回る（端で反射）
//   life ：この秒数たっても倒せなければ消える（経験値は入らない）
//   hitImgs：被弾画像（ふだんの画像ファイル名 → 被弾画像ファイル名）。書いてある敵だけ、当たったときに切り替える
const ZAKO_LOOKS = [
  { name: 'フラスコン',       weight: 40, imgs: ['teki_normal.png', 'enemy_green.png'], moves: ['wander', 'left', 'right'], life: 5.0 },
  { name: 'フラスコンダイ',   weight: 18, imgs: ['enemy_orange.png'], moves: ['down', 'wander'], life: 6.0 },
  { name: 'フラスコンエコ',   weight: 12, imgs: ['enemy_blue.png'], moves: ['up', 'left', 'right'], life: 4.5 },
  { name: 'フラスコンギャル', weight: 7,  imgs: ['enemy_pink.png'], moves: ['wander', 'up'], life: 4.0 },
  { name: 'びっくり岩',       weight: 14, imgs: ['teki_bom.png'], moves: ['down', 'up'], life: 4.0 },
  { name: 'カタブツ',         weight: 3,  imgs: ['enemy_big.png'], size: 300, moves: ['left', 'right'], life: 7.0 },
  // 色違いの上位種（出現LV帯で出し分け。数値は qq-data.js）。rock：びっくり岩の仲間（同時に ZAKO_ROCK_MAX 体まで）
  { name: 'フラスコンLv20',   weight: 20, imgs: ['enemy_flaskon_r.png'], moves: ['wander', 'left', 'right'], life: 5.0 },
  { name: 'フラスコンLv40',  weight: 20, imgs: ['enemy_flaskon_sr.png'], moves: ['wander', 'up', 'down'], life: 5.0 },
  { name: 'フラスコンLv60', weight: 20, imgs: ['enemy_flaskon_ssr.png'], moves: ['wander', 'left', 'right'], life: 5.0 },
  { name: 'びっくり岩Lv20',   weight: 8,  imgs: ['enemy_rock_r.png'], moves: ['down', 'up'], life: 4.0, rock: true },
  { name: 'びっくり岩Lv40',  weight: 8,  imgs: ['enemy_rock_sr.png'], moves: ['down', 'up'], life: 4.0, rock: true },
  { name: 'びっくり岩Lv60', weight: 8,  imgs: ['enemy_rock_ssr.png'], moves: ['down', 'up'], life: 4.0, rock: true },
];
ZAKO_LOOKS.find((l) => l.name === 'びっくり岩').rock = true;
// 開始Lv99 から：フラスコン4体合体（カタブツ）のメタル版。速く動き、時間がたつと にげだす
ZAKO_LOOKS.push({ name: 'メタルカタブツ', weight: 3, imgs: ['enemy_big_metal.png'], size: 300, moves: ['left', 'right'], life: 6.0, metal: true });
// データ（qq-data.js）に無い敵の数値（仮の案。表に同じ名前の敵が入ったら そちらが優先）
const ZAKO_EXTRA_DATA = {
  'メタルカタブツ': { appearLv: 99, levelup: 30, hp: 1700, defAttack: 200, defMagic: 500, defCritical: 1, speed: null },
};
// ザコの数値は qq-data.js（パラメーター表）から。上位種（フラスコンLv20〜60／びっくり岩Lv20〜60）もデータにある
const zakoData = (name) => enemyByName.get(name) || (ZAKO_EXTRA_DATA[name] ? { name, ...ZAKO_EXTRA_DATA[name] } : null);
const METAL_ESCAPE_SEC = 2.0;   // メタルはこの秒数で逃げる（滞在時間は短いまま）
const METAL_LOOK = { name: 'メタルフラスコン', imgs: ['teki_metal.png', 'enemy_metal.png'], metal: true, moves: ['wander'], life: METAL_ESCAPE_SEC };
const METAL_RATE = 0.03;        // 敵が出るたびにメタルになる確率
// 動く速さ（1080基準／秒）＝ BASE ＋ データの速さ（speed）× PER_SPEED。速さ null の敵は BASE。
// メタルはさらに METAL_MULT 倍（上限 METAL_MAX）で、ほかの敵よりずっと速い
const ZAKO_MOVE = {
  BASE: 90,
  PER_SPEED: 50,
  MAX: 700,
  METAL_MULT: 1.8,
  METAL_MAX: 1300,
};
const ZAKO_DIRS = { down: [0, 1], up: [0, -1], right: [1, 0], left: [-1, 0] };
// 軌跡が消えるまでの秒数／なぞり判定の間隔（CSS px）／当たり判定の半径（敵の絵の半分 × HIT_SCALE）／
// 同じなぞりで同じ敵にもう一度当たるまでの秒数（なぞり続けると連続で当たる）
const SWIPE = { TRAIL_SEC: 0.22, STEP: 14, HIT_SCALE: 1.15, REHIT_SEC: 0.12 };

screens.zako = {
  enter() {
    analytics.event('zako_start', { player_level: state.heroLevel });
    const arena = $('#zako-arena');
    $$('.enemy', arena).forEach((el) => el.remove());
    this.arena = arena;
    this.enemies = Array.from({ length: ZAKO_MAX_ON_SCREEN }, () => null);
    clearEffects($('#screen-zako'));
    setOrbVars($('#screen-zako'));
    this.gauge = 0;
    this.over = false;
    this.combo = 0;
    const st = stats();
    // 補充の間隔：速さ合計が高いほど次の敵が早く出る（敵の数は時間内なら無限）
    this.refillSec = ZAKO_REFILL.BASE / (1 + Math.max(0, st.speed) / ZAKO_REFILL.SPEED_DIV);
    this.spawned = 0;
    this.freeT = Array.from({ length: ZAKO_MAX_ON_SCREEN }, () => this.refillSec); // 空いた枠ごとの経過秒数（最初はすぐ出る）
    state.kills = 0;
    state.zakoDamage = 0;
    state.maxCombo = 0;
    $('#zako-combo').classList.remove('on');
    $('#zako-event').classList.remove('on');
    $('#zako-dark').classList.remove('on');
    refreshHud('zako');
    this.updateGauge();
    this.updateStats();

    // 軌跡
    const trail = $('#zako-trail');
    this.trailCtx = trail.getContext('2d');
    this.trail = [];
    this.stroke = null; // 今のなぞりで当たった敵

    const toArena = (e) => {
      const r = arena.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * 1080, y: ((e.clientY - r.top) / r.height) * ZAKO_ARENA_H };
    };
    // 指の軌跡が敵（絵の中心から 半分 × HIT_SCALE の円）に触れたら当たり。同じ敵には REHIT_SEC ごとに当たる
    const hitAt = (cx, cy) => {
      const p = toArena({ clientX: cx, clientY: cy });
      const now = performance.now() / 1000;
      this.enemies.forEach((en) => {
        if (!en || en.dead) return;
        const r = (en.size / 2) * SWIPE.HIT_SCALE;
        if (Math.hypot(en.x - p.x, en.y - p.y) > r) return;
        const last = this.stroke.get(en);
        if (last !== undefined && now - last < SWIPE.REHIT_SEC) return;
        this.stroke.set(en, now);
        this.hit(en, cx, cy);
      });
    };
    let lastPt = null;
    // タッチは最初の1本の指だけ有効（2本指で軌跡が結ばれる「レーザー」裏技の対策）。2本目以降の指は無視する
    let activeId = null;
    phase.on(arena, 'pointerdown', (e) => {
      if (activeId !== null || !e.isPrimary) return;
      activeId = e.pointerId;
      this.stroke = new Map(); // 当たった敵 → 最後に当たった時刻
      lastPt = { x: e.clientX, y: e.clientY };
      this.trail.push({ ...toArena(e), t: 0, start: true });
      hitAt(e.clientX, e.clientY);
    });
    phase.on(arena, 'pointermove', (e) => {
      if (e.pointerId !== activeId) return;
      if (!this.stroke || !(e.buttons || e.pointerType === 'touch')) return;
      // 速いスワイプでも敵を飛ばさないよう、前の点からの間を細かくたどる
      const dx = e.clientX - lastPt.x;
      const dy = e.clientY - lastPt.y;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / SWIPE.STEP));
      for (let i = 1; i <= steps; i++) hitAt(lastPt.x + (dx * i) / steps, lastPt.y + (dy * i) / steps);
      lastPt = { x: e.clientX, y: e.clientY };
      this.trail.push({ ...toArena(e), t: 0 });
    });
    const end = (e) => {
      if (e.pointerId !== activeId) return;
      activeId = null;
      this.stroke = null;
    };
    phase.on(arena, 'pointerup', end);
    phase.on(arena, 'pointercancel', end);
    phase.on(window, 'pointerup', end); // 枠の外で指を離したとき
    phase.on($('#btn-nuke'), 'click', () => this.nuke());

    let elapsed = 0;
    phase.loop((dt) => {
      elapsed += dt;
      // 出現：画面には最大 ZAKO_MAX_ON_SCREEN 体。倒したり消えたりして枠が空いたら、refillSec 待って次の敵が出る（時間内は無限）
      this.enemies.forEach((en, i) => {
        if (en) { this.freeT[i] = 0; return; }
        this.freeT[i] += dt;
        if (this.freeT[i] >= this.refillSec && elapsed < ZAKO_SECONDS - 0.5) this.spawn(i);
      });
      // 動き・滞在時間（倒せなかった敵は消える。メタルは「にげだした」）
      this.enemies.forEach((en, i) => {
        if (!en || en.dead) return;
        en.life -= dt;
        if (en.life <= 0) { if (en.metal) this.flee(en, i); else this.vanish(en, i); return; }
        if (this.move(en, dt)) this.vanish(en, i);
      });
      this.drawTrail(dt);
      $('#zako-time').style.width = `${Math.max(0, 1 - elapsed / ZAKO_SECONDS) * 100}%`;
      if (elapsed >= ZAKO_SECONDS) {
        this.over = true;
        state.playSec += ZAKO_SECONDS;
        this.trail = [];
        this.drawTrail(0);
        // 上がったレベルの分、攻撃・魔法がここでまとめて上がる
        // （表示は出さず、HUD の AP・MP だけ上がる）
        if (applyLevelUps() > 0) {
          refreshHud('zako');
          bumpHud('zako', 'ap');
          bumpHud('zako', 'mp');
        }
        $('#zako-dark').classList.add('on'); // 暗転してから魔王戦へ
        phase.later(ZAKO_DARK_MS, () => go('boss'));
        return false;
      }
      return true;
    });
  },

  drawTrail(dt) {
    const cx = this.trailCtx;
    const c = cx.canvas;
    cx.clearRect(0, 0, c.width, c.height);
    this.trail.forEach((p) => { p.t += dt; });
    this.trail = this.trail.filter((p) => p.t < SWIPE.TRAIL_SEC);
    const k = c.width / 1080;
    cx.lineCap = 'round';
    cx.lineJoin = 'round';
    for (let i = 1; i < this.trail.length; i++) {
      const a = this.trail[i - 1];
      const b = this.trail[i];
      if (b.start) continue;
      const life = 1 - b.t / SWIPE.TRAIL_SEC;
      cx.strokeStyle = `rgba(255, 250, 200, ${life})`;
      cx.lineWidth = 26 * k * life + 4 * k;
      cx.beginPath();
      cx.moveTo(a.x * k, a.y * k);
      cx.lineTo(b.x * k, b.y * k);
      cx.stroke();
    }
  },

  // 出てくる敵：データの appearLv（出現LV）が ランの開始Lv（クリア回数+1）以下のものだけ。道中のレベルでは変わらない
  // びっくり岩の仲間は画面に ZAKO_ROCK_MAX 体まで
  pickLook() {
    const canAppear = (l) => zakoData(l.name) && appearLv(zakoData(l.name)) <= state.startLevel;
    if (Math.random() < METAL_RATE && canAppear(METAL_LOOK)) return METAL_LOOK;
    const rocks = this.enemies.filter((en) => en && !en.dead && en.rock).length;
    let looks = ZAKO_LOOKS.filter((l) => canAppear(l) && !(l.rock && rocks >= ZAKO_ROCK_MAX));
    if (!looks.length) looks = ZAKO_LOOKS.filter((l) => zakoData(l.name) && !l.rock);
    return pickWeighted(looks, (l) => l.weight);
  },

  spawn(i) {
    const look = this.pickLook();
    const data = zakoData(look.name);
    // フラスコン（メタル以外）の 下位種は小さい
    const small = /^フラスコン/.test(look.name) && appearLv(data) < ZAKO_SMALL_BELOW_LV;
    const size = (look.size || ZAKO_SIZE) * (small ? ZAKO_SMALL_SCALE : 1);
    const half = size / 2;
    const W = 1080;
    const H = ZAKO_ARENA_H;
    const move = pick(look.moves || ['wander']);
    const base = ZAKO_MOVE.BASE + num(data.speed) * ZAKO_MOVE.PER_SPEED;
    const speed = look.metal ? Math.min(ZAKO_MOVE.METAL_MAX, base * ZAKO_MOVE.METAL_MULT) : Math.min(ZAKO_MOVE.MAX, base);
    const rx = () => half + Math.random() * (W - size);
    const ry = () => half + Math.random() * (H - size);
    // 出てくる位置：直線の敵は出発する側の端（画面の内側）、自由な敵はどこでも
    let x;
    let y;
    let vx;
    let vy;
    if (ZAKO_DIRS[move]) {
      const [dx, dy] = ZAKO_DIRS[move];
      x = dx > 0 ? half : dx < 0 ? W - half : rx();
      y = dy > 0 ? half : dy < 0 ? H - half : ry();
      vx = dx * speed;
      vy = dy * speed;
    } else {
      x = rx();
      y = ry();
      const a = Math.random() * Math.PI * 2;
      vx = Math.cos(a) * speed;
      vy = Math.sin(a) * speed;
    }
    const el = document.createElement('img');
    el.className = 'enemy';
    const file = pick(look.imgs);
    el.src = enemyUrl(file);
    el.alt = data.name;
    el.draggable = false;
    el.style.width = `calc(${size} * var(--u))`;
    this.arena.appendChild(el);
    const enemy = {
      data, el, x, y, size, slot: i, move, vx, vy,
      hp: Math.round(num(data.hp) * (1 + state.startLevel / ZAKO_HP_LEVEL_DIV)), hits: 0, dead: false, // HP は開始Lvで増える
      metal: !!look.metal, rock: !!look.rock, life: look.life,
      imgUrl: enemyUrl(file),
      hitUrl: look.hitImgs?.[file] ? enemyUrl(look.hitImgs[file]) : null,
    };
    this.place(enemy);
    this.enemies[i] = enemy;
    this.spawned += 1;
    if (look.metal) showBanner('#zako-event', `<small>${data.name}が あらわれた！</small>`);
  },

  place(en) {
    en.el.style.left = `${(en.x / 1080) * 100}%`;
    en.el.style.top = `${(en.y / ZAKO_ARENA_H) * 100}%`;
  },

  // 1フレーム動かす。直線の敵が画面の外へ出きったら true（消す）。自由な敵は端で反射する
  move(en, dt) {
    const half = en.size / 2;
    en.x += en.vx * dt;
    en.y += en.vy * dt;
    let out = false;
    if (en.move === 'wander') {
      if (en.x < half) { en.x = half; en.vx = Math.abs(en.vx); }
      if (en.x > 1080 - half) { en.x = 1080 - half; en.vx = -Math.abs(en.vx); }
      if (en.y < half) { en.y = half; en.vy = Math.abs(en.vy); }
      if (en.y > ZAKO_ARENA_H - half) { en.y = ZAKO_ARENA_H - half; en.vy = -Math.abs(en.vy); }
    } else {
      out = en.x < -half || en.x > 1080 + half || en.y < -half || en.y > ZAKO_ARENA_H + half;
    }
    this.place(en);
    return out;
  },

  // 1回の攻撃：ダメージ ＝ 攻撃合計 − 敵の守備（最低1）。会心なら2倍（メタル系は 会心で 一撃）
  hit(enemy, clientX, clientY) {
    if (this.over || enemy.dead) return;
    const st = stats();
    const def = readDef(enemy.data.defAttack);
    const crit = rollCrit();
    let dmg;
    if (def.immune) dmg = 0;
    else if (def.nearlyImmune) dmg = 1;
    else dmg = Math.max(1, st.attack - def.value);
    if (crit && dmg > 0) dmg *= RULE.CRIT_MULT;
    // メタル系（メタルフラスコン・メタルカタブツ）は 会心が出たら 一撃で たおせる
    if (crit && enemy.metal) dmg = Math.max(dmg, enemy.hp);
    enemy.hits += 1;
    state.zakoDamage += Math.min(dmg, enemy.hp);
    enemy.hp -= dmg;
    const r = this.arena.getBoundingClientRect();
    const ax = ((clientX - r.left) / r.width) * 1080;
    const ay = clientY - r.top;
    if (enemy.hp > 0) this.hitReaction(enemy, ax, (ay / r.height) * ZAKO_ARENA_H);
    floatText(this.arena, ax, ay, dmg ? String(dmg) : 'きかない！', crit ? 'crit' : '');
    if (crit) {
      floatText(this.arena, ax, ay - r.height * 0.07, 'かいしん！', 'crit-label');
      playOnce($('#screen-zako'), 'screen-shake'); // 会心で画面がゆれる
      SE.crit();
    } else {
      SE.hit();
    }
    // 魔法の全体攻撃ゲージ：1回の攻撃ごとに 魔法合計 ÷ NUKE_MAGIC_DIV を加算（剣は単体、魔法は全体）
    this.gauge = Math.min(RULE.NUKE_MAX, this.gauge + Math.max(0, st.magic) / RULE.NUKE_MAGIC_DIV);
    this.updateGauge();
    if (enemy.hp <= 0) {
      this.kill(enemy, false);
    } else {
      this.setCombo(0);
    }
  },

  // 当たった手応え：白く光る（被弾画像があれば切り替え）＋揺れる＋当たった位置から少し押し返す
  hitReaction(enemy, hx, hy) {
    const el = enemy.el;
    playOnce(el, 'shake');
    clearTimeout(enemy.hitTimer);
    if (enemy.hitUrl && cachedImage(enemy.hitUrl)?.naturalWidth) {
      el.src = enemy.hitUrl;
      enemy.hitTimer = setTimeout(() => { el.src = enemy.imgUrl; }, ZAKO_HIT.FLASH_MS);
    } else {
      el.classList.add('hit');
      enemy.hitTimer = setTimeout(() => el.classList.remove('hit'), ZAKO_HIT.FLASH_MS);
    }
    const dx = enemy.x - hx;
    const dy = enemy.y - hy;
    const d = Math.hypot(dx, dy) || 1;
    const half = enemy.size / 2;
    enemy.x = clamp(enemy.x + (dx / d) * ZAKO_HIT.KNOCKBACK, half, 1080 - half);
    enemy.y = clamp(enemy.y + (dy / d) * ZAKO_HIT.KNOCKBACK, half, ZAKO_ARENA_H - half);
    this.place(enemy);
  },

  setCombo(n) {
    this.combo = n;
    state.maxCombo = Math.max(state.maxCombo, n);
    const el = $('#zako-combo');
    if (n >= 2) {
      el.innerHTML = `<b>${n}</b> コンボ！`;
      playOnce(el, 'on');
    } else {
      el.classList.remove('on');
    }
    this.updateStats();
  },

  kill(enemy, byNuke) {
    enemy.dead = true;
    enemy.el.classList.add('dead');
    setTimeout(() => enemy.el.remove(), 450);
    this.enemies[enemy.slot] = null;
    state.kills += 1;
    recordDefeat(enemy.data.name, enemy.metal ? SCORE.METAL_KILL : SCORE.PER_KILL);
    if (!byNuke) this.setCombo(enemy.hits === 1 ? this.combo + 1 : 0); // 一撃で倒し続けるとコンボ
    // 倒した敵の levelup を経験値として加算（EXP_PER_LEVEL 点で1レベル。マイナスは経験値から引く）
    const pts = num(enemy.data.levelup);
    const moved = gainHeroExp(pts);
    // レベルの増減は 宝箱と同じ枠（.popup）で出す。続けて倒したときは 同じ枠の数字を足していく
    if (moved > 0) this.levelPopup(enemy, enemy.metal ? `${enemy.data.name}を たおした！` : 'レベルアップ！', moved);
    else if (moved < 0) this.levelPopup(enemy, 'じばくした！', moved);
    // 倒したとき：剣の攻撃音 ＋ レベルアップ音（全体まほうで倒したときは まほうの音だけ）
    if (!byNuke) SE.slash();
    if (moved > 0) SE.levelup(byNuke ? 0.5 : 0.12);
    else if (pts < 0) SE.leveldown();
    if (pts < 0 && moved === 0) showBanner('#zako-event', `じばくした！<small>けいけんちが ${-pts} へった…</small>`);
    if (moved) {
      refreshHud('zako'); // LV だけ変わる（攻撃・魔法はザコ戦のあと）
      bumpHud('zako', 'lv');
    }
    this.updateStats();
  },

  // 「レベルアップ！／LV+●」の枠：宝箱フェーズの showPopup と同じ（左右 262 の位置、敵の高さ、同じ文字の大きさ）
  levelPopup(enemy, title, moved) {
    const now = performance.now();
    const last = this.lvPop;
    const side = enemy.x < 540 ? 'L' : 'R';
    // 0.7秒以内に同じ見出しなら、前の枠の数字を足して出し直す（連続で倒したときに枠が重ならないように）
    if (last && last.el.isConnected && last.title === title && now - last.t < LV_POPUP_MERGE_MS) {
      last.moved += moved;
      last.t = now;
      last.el.lastChild.textContent = `LV${last.moved > 0 ? '+' : ''}${last.moved}`;
      last.el.style.animation = 'none';
      void last.el.offsetWidth;
      last.el.style.animation = '';
      return;
    }
    if (last && last.el.isConnected) last.el.remove(); // 枠は1つだけ（見出しがちがうときは 前の枠を消して出し直す）
    const pop = document.createElement('div');
    pop.className = 'popup zako-popup';
    const px = side === 'L' ? 262 : 1080 - 262;
    pop.style.left = `${(px / 1080) * 100}%`;
    pop.style.top = `${(Math.min(Math.max(enemy.y, 80), ZAKO_ARENA_H - 80) / ZAKO_ARENA_H) * 100}%`;
    pop.innerHTML = '<span></span><br><b></b>';
    pop.firstChild.textContent = title;
    pop.lastChild.textContent = `LV${moved > 0 ? '+' : ''}${moved}`;
    pop.addEventListener('animationend', () => pop.remove());
    this.arena.appendChild(pop);
    fitText(pop, pop);
    this.lvPop = { el: pop, title, moved, t: now };
  },

  // 倒せなかった敵が消える（経験値は入らない）
  vanish(enemy, i) {
    enemy.dead = true;
    enemy.el.classList.add('vanish');
    setTimeout(() => enemy.el.remove(), 500);
    this.enemies[i] = null;
  },

  flee(enemy, i) {
    enemy.dead = true;
    enemy.el.classList.add('flee');
    setTimeout(() => enemy.el.remove(), 550);
    this.enemies[i] = null;
    showBanner('#zako-event', `<small>${enemy.data.name}は にげだした！</small>`);
  },

  // 魔法の全体攻撃：画面上の敵を全部まとめて倒す（レベルアップ量は全部入る）
  nuke() {
    if (this.gauge < RULE.NUKE_MAX || this.over) return;
    this.gauge = 0;
    this.updateGauge();
    playOnce($('#zako-flash'), 'on');
    playOnce($('#screen-zako'), 'screen-shake');
    showBanner('#zako-banner', 'ぜんたいまほう！');
    SE.nuke();
    this.enemies.filter((en) => en && !en.dead).forEach((en) => {
      state.zakoDamage += Math.max(0, en.hp);
      this.kill(en, true);
    });
  },

  updateGauge() {
    const btn = $('#btn-nuke');
    btn.style.setProperty('--gauge', this.gauge / RULE.NUKE_MAX);
    btn.disabled = this.gauge < RULE.NUKE_MAX;
    btn.classList.toggle('full', !btn.disabled);
  },
  updateStats() {
    $('#zako-kills').textContent = state.kills;
    $('#zako-lvup').textContent = `${state.levelGain >= 0 ? '+' : ''}${state.levelGain}`;
    $('#zako-exp').textContent = `${state.heroExp}/${RULE.EXP_PER_LEVEL}`;
    $('#zako-exp-wrap').hidden = RULE.EXP_PER_LEVEL <= 1; // 1ポイント＝1レベルのときは端数が無いので出さない
    $('#zako-combo-now').textContent = this.combo || 0;
    $('#zako-combo-max').textContent = state.maxCombo;
  },
};

/* =========================================================
   色判定
   ========================================================= */
const COLOR = {
  SAMPLE: 48,
  CROP: 0.6,
  S_MIN: 0.30,
  V_MIN: 0.22,
  COLORED_RATIO: 0.2,
  WHITE_V: 0.55,
  RED_END: 35, YELLOW_END: 75, GREEN_END: 165, BLUE_END: 255, PURPLE_END: 330,
};
// 色 → 属性
// icon：魔王戦で玉の横に出す属性のアイコン（端末の絵文字）
const ELEMENTS = {
  blue:   { color: 'あお',   element: '水・氷', move: 'アイスストーム',   css: '#3aa0ff', attr: 'water' },
  red:    { color: 'あか',   element: '火',     move: 'ファイアバースト', css: '#ff3a20', attr: 'fire' },
  yellow: { color: 'きいろ', element: '雷',     move: 'サンダーボルト',   css: '#ffe020', attr: 'thunder' },
  green:  { color: 'みどり', element: '風・草', move: 'ウインドカッター', css: '#40e060', attr: 'wind' },
  purple: { color: 'むらさき', element: '闇・毒', move: 'ポイズンミスト', css: '#b040ff', attr: 'poison' },
  white:  { color: 'しろ',   element: '光',     move: 'ホーリーライト',   css: '#ffffff', attr: 'light' },
  black:  { color: 'くろ',   element: '闇',     move: 'ダークネス',       css: '#6040a0', attr: 'dark' },
};
const FALLBACK_SUPER = { color: '', element: 'ひっさつ', move: 'だいまほう', css: '#ffd23c' };
// データの色名（weakness / resistance / band）→ 判定色のキー
const DATA_COLORS = {
  '赤': { keys: ['red'], css: '#ff3a20' },
  '青': { keys: ['blue'], css: '#3aa0ff' },
  '黄': { keys: ['yellow'], css: '#ffe020' },
  '緑': { keys: ['green'], css: '#40e060' },
  '紫': { keys: ['purple'], css: '#b040ff' },
  '白': { keys: ['white'], css: '#ffffff' },
  '黒': { keys: ['black'], css: '#5a2a9a' },
  '青緑': { keys: ['blue', 'green'], css: '#20d0c0' },
};
const colorKeys = (jp) => (DATA_COLORS[jp] ? DATA_COLORS[jp].keys : []);

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}
function hueToColorKey(h) {
  if (h < COLOR.RED_END || h >= COLOR.PURPLE_END) return 'red';
  if (h < COLOR.YELLOW_END) return 'yellow';
  if (h < COLOR.GREEN_END) return 'green';
  if (h < COLOR.BLUE_END) return 'blue';
  return 'purple';
}
function classifyColor(data) {
  const bins = new Array(36).fill(0);
  let colored = 0;
  let vSum = 0;
  const n = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const { h, s, v } = rgbToHsv(data[i], data[i + 1], data[i + 2]);
    vSum += v;
    if (s >= COLOR.S_MIN && v >= COLOR.V_MIN) {
      colored += 1;
      bins[Math.floor(h / 10) % 36] += s * v;
    }
  }
  if (colored / n >= COLOR.COLORED_RATIO) {
    let best = 0;
    let bestScore = -1;
    for (let b = 0; b < 36; b++) {
      const sc = bins[(b + 35) % 36] + bins[b] * 2 + bins[(b + 1) % 36];
      if (sc > bestScore) { bestScore = sc; best = b; }
    }
    return hueToColorKey(best * 10 + 5);
  }
  return vSum / n >= COLOR.WHITE_V ? 'white' : 'black';
}

/* =========================================================
   6. 魔王戦（調整値）
   ========================================================= */
const BOSS_SECONDS = 10;
const BOSS_INTRO_MS = 2800;      // 登場演出（暗転→魔王が現れる→「魔王○○が あらわれた！」）の長さ
const BOSS_REVEAL_DELAY_MS = 150; // 暗転が明けはじめるまで
const BOSS_APPEAR_MSG_MS = 900;   // 「あらわれた！」の窓を出すまで
const BOSS_CAMERA_WAIT_MS = 8000;
const BOSS_HIT_MS = 90;
// ダメージ競争モード：現代の勇者を選んだとき。魔王のメタル版が出て倒れず、1回のゲームで魔王に与えた総ダメージを競う
const isDamageMode = () => state.heroNo === GENDAI_NO;
const METAL_BOSS_COLORS = ['赤', '青', '黄', '緑', '白', '黒', '紫']; // メタル版の弱点・耐性はこの中から毎回ランダム（銀色で色のヒントが読めないため）
// メタル版の魔王：系統ごとに いちばん強い姿の数値（守備など）を使い、名前・絵・弱点・耐性を差し替える
const METAL_BOSS_FAMILY = 1;  // 体力無限のメタル魔王は いつも ドラゴンキング（系統1）
function metalBoss() {
  const fams = buildBossFamilies();
  const fam = fams.find((f) => f.family === METAL_BOSS_FAMILY) || fams[0]; // 体力無限の魔王は いつも ドラゴン
  const top = fam.forms[fam.forms.length - 1];
  const base = String(fam.forms[0].data.name).replace(/Lv\d+$/, '');
  const weak = pick(METAL_BOSS_COLORS);
  const resist = pick(METAL_BOSS_COLORS.filter((c) => c !== weak));
  const data = { ...top.data, name: `メタル${base}`, weakness: weak, resistance: resist, move: `boss${fam.family}_metal` };
  return { fam, form: { ...top, data, colorName: '' } };
}   // 開始Lvがこの値以下のあいだ、魔王戦で玉の左に弱点（◎）、右に耐性（×）を色と属性のアイコンで出す
// 弱点・耐性の表示：データの色名 → アイコン（色の丸に属性の絵）と「色（属性）」の名前
function setElemHint(sel, jp, show, keysOverride = null) {
  const box = $(sel);
  const keys = keysOverride || colorKeys(jp);
  box.hidden = !show || !keys.length;
  if (box.hidden) return;
  const icons = $('.elem-icons', box);
  icons.innerHTML = '';
  icons.classList.toggle('two', keys.length > 1);
  keys.forEach((k) => {
    const el = document.createElement('span');
    el.className = 'elem-icon';
    el.style.setProperty('--c', ELEMENTS[k].css);
    const im = document.createElement('img');
    im.src = asset(`assets/img/attr-${ELEMENTS[k].attr}.png`);
    im.alt = ELEMENTS[k].element;
    el.appendChild(im);
    icons.appendChild(el);
  });
  const name = $('.elem-name', box);
  name.textContent = keys.map((k) => `${ELEMENTS[k].color}（${ELEMENTS[k].element}）`).join('\n');
  fitText(name, name);
}
const RESIST_CYCLE_MS = 900;    // オニキングの耐性アイコンを切りかえる間隔
const DMG_COUNT_RATE = 3;       // ダメージ競争の そうダメージのカウントアップの速さ（大きいほど 早く追いつく）
const BOSS_BAND_STEP = 10;      // band に Lv が書かれていない姿は、ひとつ前の姿の開始Lv＋この値から
const bossHitUrl = (family) => enemyUrl(`boss${family}_hit.png`); // 被弾画像（無い系統は白く光らせる）
// 画像がまだ無い系統は、ほかの系統の同じ段階の絵で代用する（素材が来たら自動で本物に切り替わる）
const BOSS_IMG_FALLBACK = { 3: 2, 4: 1 };
const BOSS_DEFEAT_MS = 3400;    // 時間切れ（全滅）演出の長さ
// ひかりの玉のゲージ：最大 SUPER_GAUGE_MAX ポイント。魔王戦の開始時は 0。
// 連打1回で SUPER_PER_TAP ＋ 魔法合計 ÷ SUPER_MAGIC_DIV ポイント（魔法系の編成ほど早く溜まる）。発射したら0に戻る。発射回数の上限なし
const SUPER_GAUGE_MAX = 100;
const SUPER_PER_TAP = 4;
const SUPER_MAGIC_DIV = 50;
const SUPER_SHOW_MS = 1600;
const SUPER_HIT_AT = 0.6;          // 大魔法の演出のうち、ダメージが入る時点（SUPER_SHOW_MS に対する割合）
const SUPER_DMG_TEXT_MS = 1200;    // ダメージ数字・「じゃくてんだ！」の表示の長さ（style.css の .dmg.weak / .dmg.verdict と同じ）
const SUPER_RESUME_PAD_MS = 500;   // 表示が消えてから 制限時間が動き出すまでの すきま
const SUPER_COUNTDOWN_SEC = 3;
// カメラが使えないときは、カウントダウンのあいだ玉の色がスロットのように変わり、0 で止まった色の大魔法になる（色はランダム）
const SUPER_SLOT_FIRST_MS = 70;    // スロットの最初の切り替え間隔（だんだん遅くなる）
const SUPER_SLOT_SLOWDOWN = 1.12;  // 1回ごとに間隔をこの倍率でのばす  // 玉をタップしてから色を判定するまでの秒数（0 になった瞬間の映像で判定）
// ひかりの玉（1080基準）。魔王戦は3段：上段＝魔王（〜1075）／中段＝ひかりの玉／下段＝メッセージ（1480〜）。
// 玉は中段の中央。直径は画面幅の約1/3
const ORB = { size: 360, centerY: 1250, ring: 20 };

/* 勇者Lv帯ごとに出てくる魔王（ランダムにはしない）。[この Lv から, 魔王の名前（qq-data.js の enemies.name）]。
   データの band（Lv1〜10 / 11〜20 …）に合わせ、解放順 ドラゴンキング→ゴーストキング→ウィッチクィーン→オニキング に並べた初期割り当て。
   同じ帯に2系統あるところは、前半と後半で分けている。調整はこの表だけ直せばよい */
const BOSS_BY_LEVEL = [
  [1, 'ドラゴンキング'],
  [6, 'ゴーストキング'],
  [11, 'ドラゴンキングLv10'],
  [16, 'ゴーストキングLv10'],
  [21, 'ドラゴンキングLv20'],
  [26, 'ゴーストキングLv20'],
  [31, 'ドラゴンキングLv30'],
  [36, 'ゴーストキングLv30'],
  [40, 'ウィッチクィーン'],
  [50, 'オニキング'],
  [55, 'ウィッチクィーンLv50'],
  [60, 'オニキングLv60'],
  [65, 'ウィッチクィーンLv60'],
  [70, 'オニキングLv70'],
  [75, 'ウィッチクィーンLv70'],
  [80, 'オニキングLv80'],
];
// 出てくる魔王：系統（ドラゴン／ゴースト／ウィッチ／オニ）は BOSS_BY_LEVEL の帯で決め、
// 形態は その系統のうち 出現LV（appearLv）が開始Lv以下の いちばん上の形態（開始Lvで固定。道中のレベルでは変わらない）
function bossForLevel(level) {
  const families = buildBossFamilies();
  const forms = families.flatMap((f) => f.forms.map((fm) => ({ fam: f, form: fm })));
  const byName = new Map(forms.map((x) => [x.form.data.name, x]));
  const rows = BOSS_BY_LEVEL.filter(([lv, name]) => lv <= level && byName.has(name));
  const row = rows.length ? rows[rows.length - 1] : BOSS_BY_LEVEL.find(([, name]) => byName.has(name));
  if (!row) return forms[0];
  const fam = byName.get(row[1]).fam;
  const reached = fam.forms.filter((fm) => appearLv(fm.data) <= level);
  const form = reached.length ? reached.reduce((a, b) => (appearLv(b.data) >= appearLv(a.data) ? b : a)) : fam.forms[0];
  return { fam, form };
}

// 魔王の系統と姿を QQ_DATA.enemies（move が bossN_M のもの）から組み立てる
function buildBossFamilies() {
  const fam = new Map();
  DATA.enemies.forEach((e) => {
    const m = /^boss(\d+)_(\d+)$/.exec(e.move || '');
    if (!m) return;
    const f = Number(m[1]);
    if (!fam.has(f)) fam.set(f, []);
    fam.get(f).push({ data: e, family: f, form: Number(m[2]) });
  });
  return Array.from(fam.entries()).map(([f, forms]) => {
    forms.sort((a, b) => a.form - b.form);
    let prev = null;
    forms.forEach((fm) => {
      const band = String(fm.data.band || '');
      const lv = /Lv\s*(\d+)/.exec(band);
      fm.start = lv ? Number(lv[1]) : (prev === null ? 1 : prev + BOSS_BAND_STEP);
      fm.colorName = band.split(/\s+/)[0] || fm.data.resistance || '';
      prev = fm.start;
    });
    return { family: f, forms, unlock: forms[0].start };
  });
}

screens.boss = {
  enter() {
    // 出る魔王はランの開始Lv（クリア回数+1）で決まる。道中のレベルでは変わらない。現代の勇者なら メタル版（ランダム）
    this.endless = isDamageMode(); // ダメージ競争モード：HP は無限（倒れない）
    // ダメージ競争：そうダメージを 大きく カウントアップで見せる。自己ベストを こえたら「ハイスコア更新中！」
    this.shownDamage = 0;
    this.bestDamageBefore = parseInt(localStorage.getItem(LS_BEST_DAMAGE), 10) || 0;
    $('#screen-boss').classList.toggle('endless', this.endless);
    $('#boss-best').hidden = true;
    const { fam, form } = this.endless ? metalBoss() : bossForLevel(state.startLevel);
    this.form = form;
    this.data = form.data;
    this.maxHp = this.endless ? Infinity : num(form.data.hp);
    this.hp = this.maxHp;
    state.damageMode = this.endless;
    this.imgUrl = enemyUrl(`${form.data.move}.png`);
    this.imgFilter = '';
    this.hitUrl = this.endless ? null : bossHitUrl(fam.family);
    this.timeLeft = BOSS_SECONDS;
    this.running = false;
    this.superBusy = false;
    this.waitTap = false;
    this.done = false;
    this.superGauge = 0;
    this.comboBonus = state.maxCombo * RULE.COMBO_MAGIC_BONUS;
    this.camera = null;
    state.bossDamage = 0;
    state.bossName = form.data.name;
    state.bossCleared = false;
    state.bossTimeLeft = 0;
    state.supers = [];
    state.weakFinish = false;

    // 前回の演出（まおうの こうげき！・ぜんめつ…・赤いフラッシュ）が開始時にもう一度流れないよう消す
    $$('#screen-boss .element-banner').forEach((el) => el.remove());
    clearEffects($('#screen-boss'));
    $('#orb-countdown').textContent = '';
    // 登場演出：真っ暗な状態から明けて、魔王が現れる
    const intro = $('#boss-intro');
    intro.classList.add('on', 'instant');
    void intro.offsetWidth;
    intro.classList.remove('instant');
    phase.later(BOSS_REVEAL_DELAY_MS, () => intro.classList.remove('on'));
    const appear = $('#boss-appear');
    appear.classList.remove('on');
    appear.textContent = `まおう${form.data.name}が あらわれた！`;
    fitText(appear, appear);
    phase.later(BOSS_APPEAR_MSG_MS, () => { appear.classList.add('on'); SE.bossAppear(); });
    const img = $('#boss-img');
    img.className = 'appear';
    img.style.filter = '';
    img.src = this.imgUrl;
    // 画像が無い系統は代用の絵にする
    loadImage(this.imgUrl).then((im) => {
      if (im.naturalWidth || current !== 'boss' || this.endless) return;
      const alt = BOSS_IMG_FALLBACK[fam.family];
      if (alt) {
        this.imgUrl = enemyUrl(`boss${alt}_${form.form}.png`);
        img.src = this.imgUrl;
      }
    });
    if (this.hitUrl) loadImage(this.hitUrl);
    // 魔王の色（band の色）をオーラと名前で大きく見せる
    const css = this.endless ? '#d8e4f0' : (DATA_COLORS[form.colorName]?.css || '#ff6a80');
    $('#screen-boss').style.setProperty('--boss-color', css);
    $('#boss-name').textContent = form.data.name;
    $('#boss-color').textContent = this.endless ? 'ダメージを きそえ！' : form.colorName ? `${form.colorName}の まおう` : '';
    // 玉の左に弱点、右に耐性（どの開始Lvでも出す。メタル版は弱点が毎回ちがうので ここで見る）
    setElemHint('#boss-weak', form.data.weakness, true);
    if (readDef(form.data.defMagic).nearlyImmune && !this.endless) {
      // オニキング（魔法ほぼ無効）：弱点いがいの色は ぜんぶ耐性。耐性アイコンを1つずつ 切りかえて くりかえし見せる
      const weak = colorKeys(form.data.weakness);
      const resist = Object.keys(ELEMENTS).filter((k) => !weak.includes(k));
      let i = 0;
      setElemHint('#boss-resist', '', true, [resist[0]]);
      phase.every(RESIST_CYCLE_MS, () => { i = (i + 1) % resist.length; setElemHint('#boss-resist', '', true, [resist[i]]); });
    } else {
      setElemHint('#boss-resist', form.data.resistance, true);
    }
    $('#boss-popups').innerHTML = '';
    $('#boss-count').classList.remove('danger');
    setMsg('#boss-msg', `まおう${form.data.name}が あらわれた！`);
    this.updateHp();
    this.updateCount();
    refreshHud('boss');

    // ひかりの玉（サイズ・位置は ORB 定数）
    const orb = $('#orb');
    setOrbVars($('#screen-boss'));
    orb.classList.remove('full', 'no-camera');
    this.resetSlot();
    this.updateSuperGauge();

    phase.on($('#boss-window'), 'pointerdown', (e) => { if (e.isPrimary) this.attack(e); }); // 2本目以降の指は無視
    phase.on(orb, 'click', () => this.fireSuper());

    const cameraReady = this.startCamera();
    phase.cleanups.push(() => this.stopCamera());

    const introDone = new Promise((r) => phase.later(BOSS_INTRO_MS, r));
    const cameraSettled = Promise.race([cameraReady, new Promise((r) => phase.later(BOSS_CAMERA_WAIT_MS, r))]);
    const myPhase = this.token = {};
    Promise.all([introDone, cameraSettled]).then(() => {
      if (this.token !== myPhase || current !== 'boss') return;
      this.running = true;
      $('#boss-appear').classList.remove('on');
      if (!this.camera) $('#orb').classList.add('no-camera');
      // 魔王戦の制限時間は 自動で動きだす（大魔法のあとの再開だけ タップで）
      setMsg('#boss-msg', 'れんだで こうげき！\nゲージが たまったら ひかりの玉を タップ！');
      if (this.endless) phase.loop((dt) => { this.tickDamageCount(dt); return true; }); // カウントアップは 決着のあとも 続ける
      phase.loop((dt) => {
        if (this.done) return false;
        if (!this.superBusy && !this.waitTap) this.timeLeft = Math.max(0, this.timeLeft - dt);
        this.updateCount();
        if (this.timeLeft <= 0) { this.finish(false); return false; }
        return true;
      });
    });
  },

  exit() {
    this.token = null;
    this.stopCamera();
  },

  async startCamera() {
    const orb = $('#orb');
    const video = $('#orb-video');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      orb.classList.add('no-camera');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (current !== 'boss') { stream.getTracks().forEach((t) => t.stop()); return; }
      this.camera = stream;
      orb.classList.remove('no-camera');
      video.srcObject = stream;
      video.play().catch(() => {});
    } catch (err) {
      console.warn('カメラが使えません', err);
      orb.classList.add('no-camera');
    }
  },

  stopCamera() {
    if (this.camera) this.camera.getTracks().forEach((t) => t.stop());
    this.camera = null;
    $('#orb-video').srcObject = null;
  },

  // 連打：ダメージ ＝ 攻撃合計 − 魔王の攻撃守備（最低1）。'無効' なら「きかない！」で0
  attack(e) {
    if (!this.running || this.done || this.superBusy) return;
    // 大魔法のあと止まっている制限時間は、この タップで 動きだす
    if (this.waitTap) {
      this.waitTap = false;
      $('.boss-count').classList.remove('paused');
      setMsg('#boss-msg', 'れんだで こうげき！\nゲージが たまったら ひかりの玉を タップ！');
    }
    const def = readDef(this.data.defAttack);
    const r = $('#screen-boss').getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 1080;
    const y = e.clientY - r.top;
    this.superGauge = Math.min(SUPER_GAUGE_MAX, this.superGauge + SUPER_PER_TAP + Math.max(0, stats().magic) / SUPER_MAGIC_DIV);
    this.updateSuperGauge();
    if (def.immune) {
      floatText($('#boss-popups'), x, y, 'きかない！', 'nohit');
      playOnce($('#boss-window'), 'shake');
      return;
    }
    const crit = rollCrit();
    let dmg = def.nearlyImmune ? 1 : Math.max(1, stats().attack - def.value);
    if (crit) dmg *= RULE.CRIT_MULT;
    floatText($('#boss-popups'), x, y, String(dmg), crit ? 'crit' : '');
    if (crit) {
      floatText($('#boss-popups'), x, y - r.height * 0.05, 'かいしん！', 'crit-label');
      playOnce($('#screen-boss'), 'screen-shake'); // 会心で画面がゆれる
      SE.crit();
    } else {
      SE.hit();
    }
    this.damage(dmg);
  },

  damage(dmg, weak = false) {
    const dealt = this.endless ? dmg : Math.min(dmg, this.hp);
    this.hp -= dealt;
    state.bossDamage += dealt;
    this.updateHp();
    const img = $('#boss-img');
    playOnce($('#boss-window'), 'shake');
    if (this.hitUrl && cachedImage(this.hitUrl)?.naturalWidth) {
      img.src = this.hitUrl;
      clearTimeout(this.hitTimer);
      this.hitTimer = setTimeout(() => { if (!this.done) img.src = this.imgUrl; }, BOSS_HIT_MS);
    } else {
      img.classList.add('hitflash');
      clearTimeout(this.hitTimer);
      this.hitTimer = setTimeout(() => img.classList.remove('hitflash'), BOSS_HIT_MS);
    }
    if (!this.endless && this.hp <= 0) {
      state.weakFinish = weak; // 弱点の大魔法でとどめ → スコアに大きく加点
      this.finish(true);
    }
  },

  // 大魔法：ダメージ ＝（魔法合計 × 属性倍率）− 魔王の魔法守備（最低0）。倍率は 弱点10／普通5／耐性2
  magicDamage(colorKey) {
    const def = readDef(this.data.defMagic);
    // mult：勇者Lv に掛ける係数（表示の「×○」にも使う）
    let mult = RULE.MAGIC_NORMAL_PER_LEVEL;
    let tag = 'normal';
    if (colorKey && colorKeys(this.data.weakness).includes(colorKey)) { mult = RULE.MAGIC_WEAK_PER_LEVEL; tag = 'weak'; }
    else if (colorKey && colorKeys(this.data.resistance).includes(colorKey)) { mult = RULE.MAGIC_RESIST_PER_LEVEL; tag = 'resist'; }
    const combo = this.comboBonus;
    this.comboBonus = 0; // コンボ加算は最初の1発だけ
    if (def.immune) return { dmg: 0, mult, tag, combo: 0 };
    // 魔法守備「ほぼ無効」（オニキング）：弱点のときだけ 勇者Lv × MAGIC_WEAK_PER_LEVEL が効く。弱点以外は 1
    if (def.nearlyImmune && tag !== 'weak') return { dmg: RULE.MAGIC_NEARLY_IMMUNE_DAMAGE, mult, tag: 'nearly', combo: 0 };
    const dmg = Math.max(1, Math.floor(state.heroLevel * mult + (Math.max(0, stats().magic) * mult) / RULE.MAGIC_STAT_DIV - def.value));
    return { dmg: dmg + combo, mult, tag, combo };
  },

  // 玉をタップ：3秒カウントダウン（制限時間は止まる）→ 0 の瞬間の映像で色を判定して大魔法
  fireSuper() {
    if (!this.running || this.done || this.superBusy || this.superGauge < SUPER_GAUGE_MAX) return;
    this.superBusy = true;
    $('.boss-count').classList.add('paused'); // 制限時間が止まっていることを見せる
    this.superGauge = 0;
    this.updateSuperGauge();
    const cd = $('#orb-countdown');
    const useCamera = !!(this.camera && $('#orb-video').videoWidth);
    setMsg('#boss-msg', useCamera ? 'ひかりの玉に いろを うつして ねらえ！' : 'ひかりの玉の いろが まわる…\nじゃくてんの いろで とまれ！');
    if (!useCamera) this.spinSlot();
    for (let n = SUPER_COUNTDOWN_SEC; n >= 1; n--) {
      phase.later((SUPER_COUNTDOWN_SEC - n) * 1000, () => {
        SE.orbTick();
        cd.textContent = String(n);
        playOnce(cd, 'on');
      });
    }
    phase.later(SUPER_COUNTDOWN_SEC * 1000, () => {
      cd.classList.remove('on');
      cd.textContent = '';
      this.castSuper();
    });
  },

  // カメラなしのスロット：ELEMENTS の色を順に見せ、カウントダウンの終わりで止める。止まる色は 最初にランダムで決めておく
  spinSlot() {
    const keys = Object.keys(ELEMENTS);
    this.slotKey = pick(keys);
    const fb = $('#orb-fallback');
    fb.classList.add('slot');
    const show = (k) => {
      fb.style.background = `radial-gradient(circle at 35% 30%, #fff8, ${ELEMENTS[k].css} 70%)`;
      fb.textContent = ELEMENTS[k].color;
    };
    const end = SUPER_COUNTDOWN_SEC * 1000 - 150;
    let t = 0;
    let gap = SUPER_SLOT_FIRST_MS;
    let i = rand(keys.length);
    while (t + gap < end) {
      const k = keys[i % keys.length];
      phase.later(t, () => { show(k); SE.slotTick(); });
      t += gap;
      gap *= SUPER_SLOT_SLOWDOWN;
      i += 1;
    }
    phase.later(end, () => { show(this.slotKey); SE.slotStop(); });
  },
  resetSlot() {
    const fb = $('#orb-fallback');
    fb.classList.remove('slot');
    fb.style.background = '';
    fb.innerHTML = 'だい<br>まほう';
    this.slotKey = null;
  },

  castSuper() {
    let info = FALLBACK_SUPER;
    let key = null;
    const video = $('#orb-video');
    if (this.camera && video.videoWidth) {
      key = classifyColor(this.grabFrame(video));
      info = ELEMENTS[key];
    } else if (this.slotKey) {
      key = this.slotKey; // カメラなし：スロットで止まった色
      info = ELEMENTS[key];
    }
    const result = this.magicDamage(key);
    state.supers.push(info.element);
    analytics.event('super_attack', { element: info.element, color: info.color || 'none', mult: result.mult });

    const banner = document.createElement('div');
    banner.className = 'element-banner';
    banner.style.setProperty('--el-color', info.css);
    banner.innerHTML = `<div class="el-box"><div class="el-name">${info.element}</div><div class="el-move">${info.move}！</div></div>`;
    $('#screen-boss').appendChild(banner);
    playOnce($('#boss-flash'), 'on');
    SE.superCast();
    setMsg('#boss-msg', info.color ? `${info.color}の ひかり！\n${info.move}！` : `${info.move}！`);

    const verdict = {
      weak: `じゃくてんだ！ ×${result.mult}`,
      resist: `いまひとつ… ×${result.mult}`,
      normal: `×${result.mult}`,
      nearly: 'まほうが ほとんど きかない！',
    }[result.tag];
    phase.later(SUPER_SHOW_MS * SUPER_HIT_AT, () => {
      playOnce($('#screen-boss'), 'screen-shake');
      const h = $('#screen-boss').clientHeight;
      floatText($('#boss-popups'), 540, h * 0.38, String(result.dmg), 'big');
      floatText($('#boss-popups'), 540, h * 0.30, verdict, result.tag === 'weak' ? 'weak' : 'verdict');
      if (result.combo) floatText($('#boss-popups'), 540, h * 0.45, `コンボ +${result.combo}`, 'exp');
      setMsg('#boss-msg', `${verdict}\n${result.dmg} の ダメージ！`);
      if (result.dmg > 0) this.damage(result.dmg, result.tag === 'weak');
    });
    phase.later(SUPER_SHOW_MS, () => { banner.remove(); this.resetSlot(); });
    // 制限時間の再開は、大魔法の演出とダメージ表示が全部終わってから（それまでタイマーは止まったまま）
    phase.later(Math.max(SUPER_SHOW_MS, SUPER_SHOW_MS * SUPER_HIT_AT + SUPER_DMG_TEXT_MS) + SUPER_RESUME_PAD_MS, () => {
      this.superBusy = false;
      this.waitTap = true; // 制限時間は 止めたまま。魔王をタップしたら動きだす
      if (!this.done) setMsg('#boss-msg', 'まおうを タップして\nこうげき さいかい！');
    });
  },

  grabFrame(video) {
    const N = COLOR.SAMPLE;
    const c = document.createElement('canvas');
    c.width = N;
    c.height = N;
    const cx = c.getContext('2d', { willReadFrequently: true });
    const side = Math.min(video.videoWidth, video.videoHeight) * COLOR.CROP;
    cx.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, N, N);
    return cx.getImageData(0, 0, N, N).data;
  },

  finish(cleared) {
    if (this.done) return;
    this.done = true;
    this.running = false;
    state.bossCleared = cleared;
    state.bossTimeLeft = cleared ? this.timeLeft : 0;
    state.playSec += BOSS_SECONDS - this.timeLeft; // 魔王戦でかかった秒数（玉の演出中は数えない）
    analytics.event(cleared ? 'boss_clear' : 'boss_fail', {
      boss: this.data.name, player_level: state.heroLevel, time_left: Math.round(this.timeLeft * 10) / 10,
    });
    this.stopCamera();
    const img = $('#boss-img');
    if (this.endless) {
      // 最大ダメージモードの終わり：時間切れで総ダメージを確定。仲間はずかんに登録する
      const zukan = readZukan();
      const before = zukan.size;
      state.party.forEach((no) => zukan.add(no));
      state.zukanNew = debug.on ? 0 : zukan.size - before; // debugモードは登録しない
      save(LS_ZUKAN, JSON.stringify(Array.from(zukan).sort((a, b) => a - b)));
      $('#orb').classList.remove('full');
      $('#boss-appear').classList.remove('on');
      showBanner('#boss-banner', `じかんぎれ！<small>そうダメージ ${state.bossDamage.toLocaleString()}</small>`);
      setMsg('#boss-msg', `${this.data.name}に ${state.bossDamage.toLocaleString()} の ダメージを あたえた！`);
      SE.clear();
      phase.later(2400, () => go('result'));
      return;
    }
    if (cleared) {
      // クリア回数 +1（次のランは Lv クリア回数+1 から）／仲間をずかんに登録
      state.playerLevel = Math.min(RULE.LEVEL_MAX, state.playerLevel + 1);
      state.levelUpPlayer = true;
      save(LS_LEVEL, String(state.playerLevel));
      const zukan = readZukan();
      const before = zukan.size;
      state.party.forEach((no) => zukan.add(no));
      state.zukanNew = debug.on ? 0 : zukan.size - before; // debugモードは登録しない
      save(LS_ZUKAN, JSON.stringify(Array.from(zukan).sort((a, b) => a - b)));

      img.src = this.imgUrl;
      img.classList.add('defeated');
      SE.clear();
      showBanner('#boss-banner', `${this.data.name}を たおした！`);
      $('#boss-appear').classList.remove('on');
      recordDefeat(this.data.name, SCORE.CLEAR_BONUS);
      setMsg('#boss-msg', `${this.data.name}を やっつけた！`);
      phase.later(2200, () => go('result'));
    } else {
      // 時間切れ：魔王の攻撃で全滅
      $('#boss-dark').classList.add('on');
      $('#orb').classList.remove('full');
      showBanner('#boss-banner', 'まおうの こうげき！');
      $('#boss-appear').classList.remove('on');
      setMsg('#boss-msg', `${this.data.name}の こうげき！`);
      phase.later(700, () => {
        playOnce($('#boss-flash-red'), 'on');
        playOnce($('#screen-boss'), 'screen-shake');
      });
      phase.later(1500, () => {
        SE.wipe();
        $('#boss-wipe').classList.add('on');
        setMsg('#boss-msg', 'ゆうしゃたちは ぜんめつした…');
      });
      phase.later(BOSS_DEFEAT_MS, () => go('result'));
    }
  },

  updateHp() {
    if (this.endless) {
      // 最大ダメージモード：HP は ∞。バーは減らさず、与えた総ダメージを出す
      $('#boss-hp-lost').style.width = '0%';
      this.drawDamageCount();
      return;
    }
    $('#boss-hp-lost').style.width = `${(1 - this.hp / this.maxHp) * 100}%`;
    $('#boss-hp-text').textContent = `${Math.max(0, Math.ceil(this.hp))} / ${this.maxHp}`;
  },
  // ダメージ競争：表示中の数字（shownDamage）を そうダメージまで カウントアップして出す
  drawDamageCount() {
    $('#boss-hp-text').innerHTML = '<small>そうダメージ</small><b></b>';
    $('#boss-hp-text b').textContent = Math.round(this.shownDamage).toLocaleString();
    const best = this.bestDamageBefore > 0 && this.shownDamage > this.bestDamageBefore;
    $('#boss-best').hidden = !best;
  },
  tickDamageCount(dt) {
    const target = state.bossDamage;
    if (this.shownDamage >= target) return;
    // のこりの差の 分だけ すばやく（最低でも 1秒に 600 ずつ）ふやす
    this.shownDamage = Math.min(target, this.shownDamage + Math.max((target - this.shownDamage) * dt * DMG_COUNT_RATE, 600 * dt));
    this.drawDamageCount();
  },
  updateCount() {
    $('#boss-count').textContent = this.timeLeft.toFixed(1);
    $('#boss-count').classList.toggle('danger', this.timeLeft <= 3);
  },
  updateSuperGauge() {
    const orb = $('#orb');
    orb.style.setProperty('--gauge', this.superGauge / SUPER_GAUGE_MAX);
    orb.classList.toggle('full', this.superGauge >= SUPER_GAUGE_MAX);
  },
};

/* =========================================================
   7. 結果画面（スコアの計算式は仮）
   ========================================================= */
const SCORE = {
  PER_KILL: 100,
  METAL_KILL: 5000,          // メタルフラスコンを倒したときの得点（魔王並み）
  PER_SEC_LEFT: 1000,
  CLEAR_BONUS: 5000,
  WEAK_FINISH_BONUS: 10000,  // 弱点の大魔法で魔王を倒したときの加点
  PER_DAMAGE: 1,
  PER_CLEAR_SEC: 10,         // クリアにかかった秒数 × この値
  // 成立したパーティーボーナスごとの加点（何人で成立するボーナスか → 点）
  PARTY_BONUS: { 2: 2000, 3: 5000, 4: 10000 },
};

// パーティーボーナスが何人で成立するものか（勇者入りの4人組は 4）
function bonusSize(b) {
  const r = bonusRule(b) || {};
  if (r.groups) return r.groups.length + 1;
  if (r.all) return r.all.length;
  if (r.same) return r.same;
  if (r.prefectures) return r.prefectures;
  if (r.distinct) return r.count;
  return 2;
}
const bonusScore = (b) => SCORE.PARTY_BONUS[bonusSize(b)] || 0;

// SNSへ公開（テキストのみ）
/* フッターのメロン課長の吹き出し：画面ごとに 文字と飛び先（note 記事）を変える。飛び先は ここで管理する */
const NOTE_URL = {
  TOP: 'https://note.com/melonmask/n/nd081ad6c72b8',      // あそびかた（タイトル画面）
  STORY: 'https://note.com/melonmask/n/n350497b1b38c',    // 復活記 前編（あそびかた画面）
  ZUKAN: 'https://note.com/melonmask/n/nc509067b6415',    // 復活記 後編（ずかん）
  BOSS: 'https://note.com/melonmask/n/nc509067b6415',     // 復活記 後編（魔王戦）
  SUPPORT: 'https://note.com/melonmask/n/n175b930c92d4',  // 応援記事（リザルト）
};
const MELON_BUBBLE = {
  title:  { text: '詳しくはこの記事っす', url: NOTE_URL.TOP },
  howto:  { text: '開発実話はこちらっす', url: NOTE_URL.STORY },
  zukan:  { text: '図鑑の作り方はこの記事っす', url: NOTE_URL.ZUKAN },
  boss:   { text: 'ここ大変だったっす', url: NOTE_URL.BOSS },
  result: { text: '応援よろしくっす！', url: NOTE_URL.SUPPORT },
};
// リストにない画面（勇者選択・酒場・フィールド・ザコ戦）は タイトルと同じ
function setMelonBubble(screenName) {
  const b = MELON_BUBBLE[screenName] || MELON_BUBBLE.title;
  const a = $('#ad-banner');
  a.href = b.url;
  a.setAttribute('aria-label', b.text);
  const t = $('#melon-bubble-text');
  t.textContent = b.text;
  fitText(t, a);
}
function setupFooterBanner() { setMelonBubble(current || 'title'); }

/* =========================================================
   スコアランキング（Supabase）。データベースの設定は supabase/ranking.sql
   ・URL と KEY（Supabase の Project URL と anon public キー）が空のあいだは、ランキングのボタンを出さない
   ・通信は fetch だけ。TIMEOUT_MS で打ち切り、失敗しても ゲームは そのまま進む
   ・なまえは「ゆうしゃ＋数字4けた」を じどうで決める（自由入力なし）。デバッグモードでは 登録しない
   ========================================================= */
const RANKING = {
  ENABLED: true,                 // false にすると ランキングを まるごと止める
  URL: 'https://oaqqcspuxbdjemegawqv.supabase.co',   // Supabase の Project URL（空にすると ランキングを出さない）
  KEY: 'sb_publishable_K0wM7SnlTpA0mijz7zb1lg_c2RVDtuq',   // Publishable key（sb_publishable_…。公開してよいキー）。Secret key／service_role key は ぜったいに入れない
  TIMEOUT_MS: 5000,
  LIMIT: 50,                     // 1ページに出す人数
  RETRY_MAX: 3,                  // 送れなかった記録を 送り直す回数
  PRIVACY_URL: 'privacy.html',
};
const LS_RANK_NAME = 'qq_rankName';       // ゆうしゃ＋数字4けた
const LS_RANK_SECRET = 'qq_rankSecret';   // 自分の記録を消すための 合言葉（この端末だけ）
const LS_RANK_PENDING = 'qq_rankPending'; // 送れなかった記録（あとで送り直す）
const LS_RANK_IDS = 'qq_rankIds';         // この端末で のせた 記録の番号（自分の行を見つける用）と、さいごに のせた番号
const rankingReady = () => RANKING.ENABLED && !!RANKING.URL && !!RANKING.KEY;

const ranking = {
  // なまえは 端末ごとに 1回だけ決めて ずっと同じ（えらび直しは なし。きろくを けしても かわらない）
  name() {
    let n = localStorage.getItem(LS_RANK_NAME);
    if (!/^ゆうしゃ[0-9]{4}$/.test(n || '')) {
      n = `ゆうしゃ${String(rand(10000)).padStart(4, '0')}`;
      localStorage.setItem(LS_RANK_NAME, n);
    }
    return n;
  },
  secret() {
    let s = localStorage.getItem(LS_RANK_SECRET);
    if (!/^[0-9a-f]{32}$/.test(s || '')) {
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      s = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(LS_RANK_SECRET, s);
    }
    return s;
  },
  // Supabase の関数（RPC）を呼ぶ。つながらない・おそい・サーバーのエラーは 例外にする
  async rpc(fn, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), RANKING.TIMEOUT_MS);
    try {
      const res = await fetch(`${RANKING.URL}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        // 公開用キー（sb_publishable_…）は apikey ヘッダーだけに入れる（Authorization には入れない）
        headers: { apikey: RANKING.KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  },
  // 記録を送る。返り値：{ ok, rank_all, rank_week } ／ { ok:false, error }（サーバーが ことわった）。つながらないときは 例外
  submit(entry) {
    return this.rpc('qq_submit_score', {
      p_mode: entry.mode, p_name: this.name(), p_score: entry.score,
      p_play_sec: entry.playSec, p_start_level: entry.startLevel, p_secret: this.secret(),
    });
  },
  top(mode, period) {
    return this.rpc('qq_top_scores', { p_mode: mode, p_period: period, p_limit: RANKING.LIMIT, p_secret: this.secret() });
  },
  deleteMine() {
    return this.rpc('qq_delete_mine', { p_secret: this.secret() });
  },
  // のせた 記録の番号を おぼえる（部門ごとに 最近の 30件 ＋ さいごに のせた番号）
  readIds() {
    try { const o = JSON.parse(localStorage.getItem(LS_RANK_IDS) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
  },
  rememberId(mode, id) {
    if (!id) return;
    const o = this.readIds();
    o[mode] = [...(o[mode] || []).filter((x) => x !== id), id].slice(-30);
    o.last = { mode, id };
    localStorage.setItem(LS_RANK_IDS, JSON.stringify(o));
  },
  isMyId(mode, id) { return (this.readIds()[mode] || []).includes(id); },
  isLastId(mode, id) { const l = this.readIds().last; return !!l && l.mode === mode && l.id === id; },
  // 送れなかった記録：端末に ためておき、次に リザルト／ランキングを開いたとき 送り直す（RETRY_MAX 回まで）
  readPending() {
    try { const a = JSON.parse(localStorage.getItem(LS_RANK_PENDING) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  },
  writePending(list) { localStorage.setItem(LS_RANK_PENDING, JSON.stringify(list.slice(-5))); },
  queue(entry) { this.writePending([...this.readPending(), { ...entry, tries: 0 }]); },
  async flushPending() {
    if (!rankingReady() || debug.on) return;
    const rest = [];
    for (const e of this.readPending()) {
      try { const r = await this.submit(e); if (r && r.ok) this.rememberId(e.mode, r.id); } catch (err) { if (e.tries + 1 < RANKING.RETRY_MAX) rest.push({ ...e, tries: e.tries + 1 }); }
    }
    this.writePending(rest);
  },
};
// 今週の期間（日本時間の 月曜〜日曜）を「12/14（げつ）〜12/20（にち）」の形に
function rankWeekRange(now = Date.now()) {
  const JST = 9 * 3600 * 1000;
  const d = new Date(now + JST);                       // UTC の値として 日本時間の日付を扱う
  const dow = (d.getUTCDay() + 6) % 7;                 // 月曜 0 … 日曜 6
  const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow));
  const sun = new Date(mon.getTime() + 6 * 86400000);
  const f = (x) => `${x.getUTCMonth() + 1}/${x.getUTCDate()}`;
  return `${f(mon)}（げつ）〜${f(sun)}（にち）`;
}
const RANK_MODE_LABEL = { clear: 'クリアスコア', damage: 'まおうダメージ' };
const RANK_ERROR_TEXT = {
  cooldown: 'すこし まってから おくってね',
  daily: 'きょうは もう おくれません',
  score: 'この きろくは のせられません',
  time: 'この きろくは のせられません',
};

const SHARE = {
  GAME_URL: 'https://goisnoun.github.io/quick-quest/',
  X_URL: 'https://twitter.com/intent/tweet',
};
// 投稿文（改行入り）：
//   クイッククエストで魔王を ○○ ダメージで倒した！   ← ダメージ競争・負けたときは「魔王に ○○ ダメージを与えた！」
//   クリアスコア：○○                                  ← 負けたときは「スコア：○○」
//   パーティ：勇者・戦士・僧侶・魔法使い
//   （空行）
//   1分で楽しむ王道RPG
//   URL
//   #クイッククエスト
function shareText({ score, damage, cleared, damageMode, party }) {
  const dmg = Math.round(damage).toLocaleString();
  const head = cleared && !damageMode
    ? `クイッククエストで魔王を ${dmg} ダメージで倒した！`
    : `クイッククエストで魔王に ${dmg} ダメージを与えた！`;
  return [
    head,
    `${cleared || damageMode ? 'クリアスコア' : 'スコア'}：${score.toLocaleString()}`,
    `パーティ：${party.map((no) => (no === GENDAI_NO ? '現代の勇者' : charaName(no))).join('・')}`,
    '',
    '1分で楽しむ王道RPG',
    SHARE.GAME_URL,
    '#クイッククエスト',
  ].join('\n');
}

// ---- 計測（Google タグ マネージャー GTM-NG2BD37Z。タグ本体は index.html の <head>）----
// GTM のコンテナに GA4 の Google タグ（G-Q750S8MMFQ）が入っている。ゲームのできごとは gtag('event', 名前, パラメーター) で
// その Google タグへ送る（GTM 側の設定はいらない。GTM で GA4 イベントタグを足すと 二重に数えるので 足さないこと）。
// あわせて dataLayer にも { event: 名前, ...パラメーター } を積んでおく（GTM のトリガー用。GA4 には送られない）。
// 裏技・テストモード（debug）の遊びは集計を汚さないよう送らない
const analytics = {
  enabled: false,
  init() {
    window.dataLayer = window.dataLayer || [];
    if (typeof window.gtag !== 'function') window.gtag = function gtag() { window.dataLayer.push(arguments); };
    this.enabled = true;
  },
  event(name, params = {}) {
    if (!this.enabled || debug.on) { console.info('[計測 送らない]', name, params); return; }
    window.gtag('event', name, params);
    window.dataLayer.push({ event: name, ...params });
  },
};

// 内訳：倒したモンスター（名前 × 数）ごとの得点 → 与えたダメージ → のこり時間。
// ザコとミミックは 1体 PER_KILL、魔王は CLEAR_BONUS（もとの「まおう討伐ボーナス」）
function calcScore() {
  const parts = state.defeated.map((r) => ({ label: `${r.name} ×${r.count}`, value: r.score }));
  parts.push({ label: '与えたダメージ', value: Math.round((state.zakoDamage + state.bossDamage) * SCORE.PER_DAMAGE) });
  if (state.bossCleared) {
    const sec = Math.round(state.playSec * 10) / 10;
    parts.push({ label: `クリアにかかった秒数 ${sec.toFixed(1)}びょう`, value: Math.round(sec * SCORE.PER_CLEAR_SEC) });
    if (state.weakFinish) parts.push({ label: 'じゃくてんで とどめ！', value: SCORE.WEAK_FINISH_BONUS });
    parts.push({ label: `のこり時間 ${state.bossTimeLeft.toFixed(1)}びょう`, value: Math.round(state.bossTimeLeft * SCORE.PER_SEC_LEFT) });
  }
  // パーティーボーナス（結果画面ではパーティーボーナスの欄に点数つきで出す）
  const bonusTotal = state.bonuses.reduce((s, b) => s + bonusScore(b), 0);
  return { parts, total: parts.reduce((s, p) => s + p.value, 0) + bonusTotal };
}

screens.result = {
  enter() {
    const head = $('#result-head');
    head.className = `fc-window result-head ${state.bossCleared ? 'clear' : 'fail'}`;
    head.textContent = state.damageMode ? `${state.bossName}に ${state.bossDamage.toLocaleString()} ダメージ！`
      : state.bossCleared ? `${state.bossName}を たおした！` : `${state.bossName}に やられた…`;
    fitText(head, head);

    const party = $('#result-party');
    party.innerHTML = '';
    state.party.forEach((no) => {
      const wrap = document.createElement('div');
      wrap.className = 'result-member';
      const img = document.createElement('img');
      img.className = 'sprite';
      img.alt = '';
      setSprite(img, no);
      const name = document.createElement('span');
      name.textContent = charaName(no);
      wrap.append(img, name);
      party.appendChild(wrap);
    });

    const { parts, total } = calcScore();
    const best = parseInt(localStorage.getItem(LS_BEST), 10) || 0;
    const isBest = total > best;
    if (isBest) save(LS_BEST, String(total));
    $('#result-score').textContent = total.toLocaleString();
    $('#result-best-flag').textContent = isBest ? 'ハイスコア こうしん！' : `ハイスコア ${best.toLocaleString()}`;
    const bd = $('#result-breakdown');
    bd.innerHTML = '';
    bd.scrollTop = 0;
    parts.forEach((p) => {
      const li = document.createElement('li');
      li.innerHTML = `<span></span><span>${p.value.toLocaleString()}</span>`;
      li.firstChild.textContent = p.label;
      bd.appendChild(li);
    });

    const list = $('#result-items');
    list.innerHTML = '';
    const found = state.members.flatMap((m) => m.items.map((it) => ({ who: charaName(m.no), it })));
    if (!found.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'なにも みつからなかった…';
      list.appendChild(li);
    }
    found.forEach(({ who, it }) => {
      const li = document.createElement('li');
      li.textContent = `${who}：${it.name}  ${itemEffectText(it)}`;
      list.appendChild(li);
    });
    const st = stats();
    $('#result-total').textContent = `こうげき ${st.attack}／まほう ${st.magic}`;

    // 発動したパーティーボーナス（スコアと同じ窓）
    const bonusList = $('#result-bonus');
    bonusList.innerHTML = '';
    $('#result-bonus-box').hidden = !state.bonuses.length;
    state.bonuses.forEach((b) => {
      const li = document.createElement('li');
      li.innerHTML = `<span></span><span>${bonusScore(b).toLocaleString()}</span>`;
      li.firstChild.textContent = `${bonusLabel(b)}（${bonusSize(b)}にん）`;
      bonusList.appendChild(li);
    });
    $('.result-scroll').scrollTop = 0;

    const lines = [];
    // 最大ダメージモード：魔王への総ダメージと自己ベスト
    this.damage = state.damageMode ? state.bossDamage : null;
    if (state.damageMode) {
      const bestDmg = parseInt(localStorage.getItem(LS_BEST_DAMAGE), 10) || 0;
      if (state.bossDamage > bestDmg) save(LS_BEST_DAMAGE, String(state.bossDamage));
      this.bestDamage = Math.max(bestDmg, state.bossDamage);
      lines.push(`そうダメージ ${state.bossDamage.toLocaleString()}\n（${state.bossDamage > bestDmg ? 'じこベスト こうしん！' : `じこベスト ${this.bestDamage.toLocaleString()}`}）`);
    }
    const g = state.levelGain;
    lines.push(`ゆうしゃLv ${lvText(state.startLevel)} → ${lvText(state.heroLevel)}（${g >= 0 ? '+' : ''}${g}）`);
    if (state.levelUpPlayer) lines.push(`クリア ${clearCount()}かい！`);
    if (state.zukanNew) lines.push(`ずかんに ${state.zukanNew}人 とうろく！`);
    if (!state.damageMode) lines.push(`つぎは ゆうしゃLv${lvText(Math.min(state.playerLevel, RULE.START_LEVEL_MAX))} から スタート`);
    if (debug.on) lines.push('デバッグモード：きろくは のこりません'); // 最大ダメージモードは ずっと Lv99
    $('#result-level').textContent = lines.join('\n');
    refreshHud('result');

    this.total = total;
    this.best = Math.max(best, total);
    phase.on($('#btn-to-title'), 'click', () => go('title'));
    phase.on($('#btn-share'), 'click', () => this.share());
    this.setupRanking();
  },

  // ランキングに のせる：ふつうのモードは クリアしたときの スコア、ダメージ競争は 総ダメージ
  setupRanking() {
    const row = $('#result-rank');
    const entry = state.damageMode ? { mode: 'damage', score: state.bossDamage }
      : state.bossCleared ? { mode: 'clear', score: this.total } : null;
    row.hidden = !rankingReady() || debug.on || !entry || !(entry.score > 0);
    if (row.hidden) return;
    ranking.flushPending();
    Object.assign(entry, { playSec: Math.round(state.playSec * 10) / 10, startLevel: state.startLevel });
    const btn = $('#btn-rank-send');
    const msg = $('#result-rank-msg');
    btn.disabled = false;
    btn.textContent = 'ランキングに のせる';
    msg.textContent = `なまえは「${ranking.name()}」（じどうで きまるよ）`;
    let sent = false;
    phase.on(btn, 'click', async () => {
      if (sent) { screens.ranking.mode = entry.mode; screens.ranking.period = 'week'; go('ranking'); return; }
      btn.disabled = true;
      btn.textContent = 'おくっています…';
      try {
        const r = await ranking.submit(entry);
        if (current !== 'result') return;
        if (r && r.ok) {
          sent = true;
          ranking.rememberId(entry.mode, r.id);
          msg.textContent = `${ranking.name()}：${RANK_MODE_LABEL[entry.mode]} ぜんたい ${r.rank_all}い／こんしゅう ${r.rank_week}い！`;
          btn.textContent = 'ランキングを みる';
          analytics.event('ranking_submit', { mode: entry.mode, result: 'ok', rank_all: r.rank_all });
        } else {
          msg.textContent = RANK_ERROR_TEXT[r && r.error] || 'この きろくは のせられません';
          btn.textContent = 'ランキングに のせる';
          analytics.event('ranking_submit', { mode: entry.mode, result: (r && r.error) || 'rejected' });
          return; // ことわられたら ボタンは おせないまま
        }
      } catch (err) {
        ranking.queue(entry);
        if (current !== 'result') return;
        msg.textContent = 'いまは つながりません。あとで じどうで おくるね';
        btn.textContent = 'ランキングに のせる';
        analytics.event('ranking_submit', { mode: entry.mode, result: 'offline' });
        return;
      }
      btn.disabled = false;
      fitText(msg, msg);
    });
    fitText(msg, msg);
  },

  // SNSへ公開：テキストだけ（URL は文の最後に入っている）。Web Share API が使えればそれで、
  // 無ければ文をクリップボードにコピーしてから X の投稿画面を開く
  share() {
    const text = shareText({ score: this.total, damage: state.bossDamage, cleared: state.bossCleared, damageMode: state.damageMode, party: state.party });
    this.lastShareText = text;
    analytics.event('share', { cleared: state.bossCleared, score: this.total });
    if (navigator.share) {
      navigator.share({ text }).catch(() => {});
      return;
    }
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).catch(() => {});
    window.open(`${SHARE.X_URL}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  },
};

/* =========================================================
   8. ずかん
   ========================================================= */
/* あそびかた：1枚絵を見せるだけ。もどるでタイトルへ */
screens.howto = {
  enter() {
    heroHud('howto');
    phase.on($('#btn-howto-back'), 'click', () => go('title'));
  },
};

screens.ranking = {
  mode: 'clear',
  period: 'week',
  enter() {
    heroHud('ranking');
    $$('.rank-mode').forEach((b) => phase.on(b, 'click', () => { this.mode = b.dataset.mode; this.load(); }));
    $$('.rank-period').forEach((b) => phase.on(b, 'click', () => { this.period = b.dataset.period; this.load(); }));
    phase.on($('#btn-ranking-back'), 'click', () => go('title'));
    const del = $('#btn-rank-delete');
    del.textContent = 'じぶんの きろくを けす';
    del.disabled = false;
    let armed = 0;
    phase.on(del, 'click', async () => {
      // 2回おして けす（まちがって 消さないように）
      if (performance.now() - armed > 3000) { armed = performance.now(); del.textContent = 'もういちど おすと けします'; return; }
      armed = 0;
      del.disabled = true;
      try {
        const n = await ranking.deleteMine();
        localStorage.removeItem(LS_RANK_PENDING);
        localStorage.removeItem(LS_RANK_IDS);   // なまえは そのまま（えらび直しは なし）
        del.textContent = n > 0 ? `${n}けん けしました` : 'けす きろくは ありません';
        if (current === 'ranking') this.load();
      } catch (err) {
        del.textContent = 'いまは つながりません';
        del.disabled = false;
      }
    });
    $('#rank-me').textContent = `あなたの なまえ：${ranking.name()}`;
    ranking.flushPending();
    this.load();
  },
  async load() {
    $$('.rank-mode').forEach((b) => b.classList.toggle('on', b.dataset.mode === this.mode));
    $$('.rank-period').forEach((b) => b.classList.toggle('on', b.dataset.period === this.period));
    $('#rank-range').textContent = this.period === 'week' ? `きかん：${rankWeekRange()}` : 'きかん：ぜんぶ';
    const list = $('#rank-list');
    const ticket = this.ticket = {};
    list.innerHTML = '<p class="rank-note">よみこみちゅう…</p>';
    let rows;
    try {
      rows = await ranking.top(this.mode, this.period);
    } catch (err) {
      if (this.ticket === ticket && current === 'ranking') list.innerHTML = '<p class="rank-note">いまは ランキングに つながりません<br>じかんを おいて また みてね</p>';
      return;
    }
    if (this.ticket !== ticket || current !== 'ranking') return;
    list.innerHTML = '';
    if (!Array.isArray(rows) || !rows.length) {
      list.innerHTML = `<p class="rank-note">${this.period === 'week' ? 'こんしゅうの きろくは まだ ありません' : 'きろくは まだ ありません'}</p>`;
      return;
    }
    rows.forEach((r) => {
      const li = document.createElement('div');
      // 自分の行：端末に おぼえた 記録の番号（または 合言葉）で 見つける。さいごに のせた記録は「NEW」
      const mine = r.mine || ranking.isMyId(this.mode, r.id);
      const isNew = mine && ranking.isLastId(this.mode, r.id);
      li.className = `rank-row${mine ? ' mine' : ''}${isNew ? ' new' : ''}${r.rank <= 3 ? ` top${r.rank}` : ''}`;
      li.innerHTML = '<span class="rank-no"></span><span class="rank-name"></span><span class="rank-score"></span>';
      li.children[0].textContent = `${r.rank}`;
      li.children[1].textContent = mine ? `${r.name}（あなた）` : r.name;
      li.children[2].textContent = Number(r.score).toLocaleString();
      list.appendChild(li);
    });
    // 自分の行が 見えるところまで スクロール
    const me = $('.rank-row.mine', list);
    if (me) list.scrollTop = Math.max(0, me.offsetTop - list.clientHeight / 2);
  },
};

screens.zukan = {
  tab: 'chara',
  enter() {
    heroHud('zukan');
    $$('#screen-zukan .zukan-tab').forEach((b) => phase.on(b, 'click', () => this.show(b.dataset.tab)));
    phase.on($('#btn-zukan-back'), 'click', () => go('title'));
    phase.on($('#zukan-detail'), 'click', () => { $('#zukan-detail').hidden = true; });
    this.show(this.tab);
  },

  show(tab) {
    this.tab = tab;
    $$('#screen-zukan .zukan-tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    $('#zukan-detail').hidden = true;
    $('#zukan-grid').classList.toggle('monster', tab === 'monster');
    if (tab === 'monster') this.showMonsters();
    else this.showCharas();
    $('#zukan-grid').scrollTop = 0;
  },

  showCharas() {
    const zukan = readZukan();
    const total = DATA.characters.length;
    $('#zukan-progress').textContent = `${zukan.size} / ${total}`;
    const grid = $('#zukan-grid');
    grid.innerHTML = '';
    DATA.characters.forEach((c) => {
      const got = zukan.has(c.no);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `zukan-cell ${got ? 'got' : 'unknown'}`;
      const img = document.createElement('img');
      img.className = 'sprite';
      img.alt = '';
      img.loading = 'lazy';
      img.src = spriteUrl(c.no, 1);
      const no = document.createElement('span');
      no.className = 'zukan-no';
      no.textContent = String(c.no).padStart(3, '0');
      const name = document.createElement('span');
      name.className = 'zukan-name';
      name.textContent = got ? c.name : '？？？';
      cell.append(no, img, name);
      cell.addEventListener('click', () => this.showDetail(c, got));
      grid.appendChild(cell);
    });
  },

  // モンスター図鑑：ザコ（ミミック・メタルカタブツを含む）→ 魔王（4系統×4つの姿）。たおすと登録、まだなら影＋？？？
  monsterList() {
    const lookImg = (name) => {
      const l = [...ZAKO_LOOKS, METAL_LOOK].find((x) => x.name === name);
      return l ? l.imgs[0] : null;
    };
    const zako = DATA.enemies.filter((e) => !/^boss/.test(e.move || ''))
      .map((e) => ({ name: e.name, data: e, img: lookImg(e.name) || 'teki_normal.png' }));
    zako.push({ name: 'ミミック', data: { name: 'ミミック', appearLv: 1, levelup: 0, desc: 'たからばこに ばけた モンスター。タップで たおそう。' }, img: 'mimic.png' });
    Object.keys(ZAKO_EXTRA_DATA).forEach((n) => { if (!enemyByName.has(n)) zako.push({ name: n, data: zakoData(n), img: lookImg(n) }); });
    const bosses = buildBossFamilies().flatMap((f) => f.forms.map((fm) => ({
      name: fm.data.name, data: fm.data, img: `${fm.data.move}.png`, boss: true,
      alt: BOSS_IMG_FALLBACK[f.family] ? `boss${BOSS_IMG_FALLBACK[f.family]}_${fm.form}.png` : null,
    })));
    return [...zako, ...bosses];
  },

  showMonsters() {
    const got = readMonsters();
    const list = this.monsterList();
    const n = list.filter((m) => got.has(m.name)).length;
    $('#zukan-progress').textContent = `${n} / ${list.length}`;
    const grid = $('#zukan-grid');
    grid.innerHTML = '';
    let zn = 0;
    let bn = 0;
    list.forEach((m) => {
      const ok = got.has(m.name); // デバッグモードでも ふつうの記録のまま
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `zukan-cell ${ok ? 'got' : 'unknown'}${m.boss ? ' boss' : ''}`;
      const img = document.createElement('img');
      img.className = 'sprite';
      img.alt = '';
      img.loading = 'lazy';
      img.src = enemyUrl(m.img);
      if (m.alt) img.onerror = () => { img.onerror = null; img.src = enemyUrl(m.alt); };
      const no = document.createElement('span');
      no.className = 'zukan-no';
      no.textContent = m.boss ? `B${String(++bn).padStart(2, '0')}` : `M${String(++zn).padStart(2, '0')}`;
      const name = document.createElement('span');
      name.className = 'zukan-name';
      name.textContent = ok ? m.name : '？？？';
      cell.append(no, img, name);
      cell.addEventListener('click', () => this.showMonsterDetail(m, ok, no.textContent, img.src));
      grid.appendChild(cell);
    });
  },

  showMonsterDetail(m, ok, label, src) {
    const box = $('#zukan-detail');
    const img = $('#zukan-detail-img');
    delete img.dataset.no;
    img.src = src;
    img.classList.toggle('unknown', !ok);
    $('#zukan-detail-no').textContent = label;
    $('#zukan-detail-name').textContent = ok ? m.name : '？？？';
    $('#zukan-detail-kana').textContent = ok ? (m.boss ? 'まおう' : 'モンスター') : '';
    const params = $('#zukan-detail-params');
    params.innerHTML = '';
    if (ok) {
      const d = m.data;
      // HP・守備の数値は出さない（開始Lvで変わるうえ、攻略の楽しみを残すため）。出すのは でてくるLv と ヒントだけ
      const rows = [['でてくるLv', appearLv(d)]];
      // オニキング（魔法ほぼ無効）は 弱点いがいの色が ぜんぶ耐性
      const resistAll = readDef(d.defMagic).nearlyImmune;
      if (m.boss) rows.push(['じゃくてん', d.weakness || '－'], ['たいせい', resistAll ? 'じゃくてん いがい ぜんぶ' : (d.resistance || '－')]);
      else rows.push(['レベル', `${num(d.levelup) > 0 ? '+' : ''}${num(d.levelup)}`]);
      rows.filter(([, v]) => v !== undefined && v !== null && v !== '').forEach(([label2, v]) => {
        const li = document.createElement('li');
        li.innerHTML = '<span></span><span></span>';
        li.firstChild.textContent = label2;
        li.lastChild.textContent = typeof v === 'number' ? v.toLocaleString() : v;
        if (String(v).length > 8) li.classList.add('wide');
        params.appendChild(li);
      });
    }
    $('#zukan-detail-desc').textContent = ok ? (m.data.desc || '') : 'たおすと とうろくされる。';
    $('#zukan-detail-meisan').hidden = true;
    box.hidden = false;
  },

  showDetail(c, got) {
    const box = $('#zukan-detail');
    const img = $('#zukan-detail-img');
    $('#zukan-detail-name').textContent = '';
    img.classList.toggle('unknown', !got);
    if (got) setSprite(img, c.no);
    else { delete img.dataset.no; img.src = spriteUrl(c.no, 1); }
    $('#zukan-detail-no').textContent = `No.${String(c.no).padStart(3, '0')}`;
    $('#zukan-detail-name').textContent = got ? c.name : '？？？';
    $('#zukan-detail-kana').textContent = got ? c.kana : '';
    const params = $('#zukan-detail-params');
    params.innerHTML = '';
    if (got) {
      [...PARAM_KEYS.map((k) => [PARAM_LABEL[k], num(c[k])]), ['かいほうLv', c.levellock]].forEach(([label, v]) => {
        const li = document.createElement('li');
        li.innerHTML = '<span></span><span></span>';
        li.firstChild.textContent = label;
        li.lastChild.textContent = v;
        params.appendChild(li);
      });
    }
    $('#zukan-detail-desc').textContent = got ? (c.desc || '') : 'なかまにして まおうを たおすと とうろくされる。';
    const meisan = $('#zukan-detail-meisan');
    meisan.hidden = !(got && c.meisan);
    meisan.textContent = got && c.meisan ? `めいさん：${c.meisan}` : '';
    box.hidden = false;
  },
};

/* =========================================================
   起動
   ========================================================= */
/* リセットボタン：全画面の右下に常時表示（最前面）。ファミコンのリセットボタンの位置づけ。
   酒場では従来どおり「ルーレットのやり直し」（無料・無制限）、それ以外の画面ではタイトルに戻る。
   押した瞬間 reset2.png に切り替え、離したら戻す。 */
function setupResetButton() {
  const btn = $('#btn-reset');
  const img = $('img', btn);
  let t = 0;
  const pressOn = () => { clearTimeout(t); img.src = IMG.reset2; };
  const pressOff = () => { img.src = IMG.reset; };
  btn.addEventListener('pointerdown', pressOn);
  btn.addEventListener('pointerup', () => { t = setTimeout(pressOff, 120); });
  btn.addEventListener('pointerleave', pressOff);
  btn.addEventListener('pointercancel', pressOff);
  btn.addEventListener('click', () => {
    konami.step = 0; // 裏技の入力も 最初から受け付け直す
    if (current === 'tavern') screens.tavern.respin();
    else if (current && current !== 'title') go('title');
  });
}

async function boot() {
  setupResetButton();
  analytics.init();
  const startBtn = $('#btn-title-start');
  const zukanBtn = $('#btn-title-zukan');
  const status = $('#title-status');
  startBtn.disabled = true;
  zukanBtn.disabled = true;
  if (!DATA) {
    $('#screen-title').classList.add('active');
    status.textContent = 'ゲームデータ（qq-data.js）が よめませんでした';
    return;
  }
  go('title');
  status.textContent = 'よみこみちゅう…';
  fitText(status, status);

  await Promise.all([
    discoverFieldBgs(), loadImage(IMG.box), loadImage(IMG.reset2), loadImage(IMG.mimic),
    loadImage(IMG.logo).then(makeLogoTransparent), preloadCharaSprites(HERO_CHOICES), loadImage(asset('assets/img/gendai-yusha.png')),
  ]);
  [...ZAKO_LOOKS, METAL_LOOK].forEach((t) => [...t.imgs, ...Object.values(t.hitImgs || {})].forEach((f) => loadImage(enemyUrl(f))));
  buildBossFamilies().forEach((f) => f.forms.forEach((fm) => loadImage(enemyUrl(`${fm.data.move}.png`))));
  buildBossFamilies().forEach((f) => loadImage(bossHitUrl(f.family)));
  ['assets/img/zako_background.png', 'assets/img/boss_background.png'].map(asset).forEach(loadImage);

  status.textContent = '';
  startBtn.disabled = false;
  zukanBtn.disabled = false;
  startBtn.addEventListener('click', () => {
    analytics.event('game_start', { player_level: state.heroLevel });
    go('hero');
  });
  zukanBtn.addEventListener('click', () => go('zukan'));
  // ランキング：設定（URL・KEY）があるときだけ ボタンを出す
  $('#screen-title').classList.toggle('has-ranking', rankingReady());
  $('#btn-title-ranking').addEventListener('click', () => go('ranking'));
  $('#btn-title-howto').addEventListener('click', () => go('howto'));
  setupFooterBanner();
  setupKonami();
  // テスト用：URL に ?debug=99（Lv99・全部解放）／?debug=1（Lv1・未解放）を付けても debugモード
  const dbg = new URLSearchParams(location.search).get('debug');
  if (dbg === '99') startDebug(99);
  else if (dbg === '1') startDebug(1);
  else screens.title.enter();
  // 効果音の ON/OFF
  const soundBtn = $('#btn-sound');
  const showSound = () => {
    soundBtn.textContent = sound.on ? 'おと：ON' : 'おと：OFF';
    soundBtn.classList.toggle('off', !sound.on);
  };
  showSound();
  soundBtn.addEventListener('click', () => {
    sound.unlock();
    sound.setOn(!sound.on);
    showSound();
    SE.box();
  });
  // ブラウン管モードの ON/OFF（デバッグモードのときだけ。設定は保存する。はじめは OFF）
  refreshCrt();
  $('#btn-crt').addEventListener('click', () => {
    if (!crtUnlocked()) return;
    sound.unlock();
    localStorage.setItem(LS_CRT, localStorage.getItem(LS_CRT) === 'on' ? 'off' : 'on');
    refreshCrt();
    SE.box();
  });
}

boot();
