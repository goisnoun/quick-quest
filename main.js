/* =========================================================
   クイッククエスト 縦切り試作（第1弾）
   タイトル → 勇者選択 → 酒場ルーレット → 移動・宝箱フェーズ → 仮の結果画面
   ・素の JavaScript のみ（ライブラリ不使用）
   ・座標は素材に合わせて 1080×1920 基準
   ========================================================= */
'use strict';

/* ---------------------------------------------------------
   定数・素材
   --------------------------------------------------------- */
const HERO_NOS = [1, 2];          // 勇者（酒場の出現プールからは除外）
const SLOT_COUNT = 3;             // 仲間の人数
const SLOT_SWITCH_MS = 80;        // スロットのキャラ切り替え間隔
const WALK_FRAME_MS = 260;        // 歩行アニメ（_1/_2）の切り替え間隔
const FIELD_SECONDS = 15;         // 移動フェーズの長さ

const LS_LEVEL = 'qq_playerLevel';
const LS_HERO = 'qq_hero';

const IMG = {
  // 移動フェーズの背景候補（プレイごとにランダム）。読み込めたものだけ使う。
  // adventure2・3 は後から追加予定。無ければ adventure1 だけで動く。
  // 追加する背景も adventure1 と同じ 1080×1920 のレイアウト（上にHUD、下にメッセージ窓）を想定。
  fieldBgs: ['assets/img/adventure1.png', 'assets/img/adventure2.png', 'assets/img/adventure3.png'],
  box: 'assets/img/map_box.png',
  reset: 'assets/img/reset-button.png',
  reset2: 'assets/img/reset2.png',
  logo: 'assets/img/quick-quest-logo.png',
  mimic: 'assets/enemy/mimic.png',
};

// TODO: 本データは後で差し替え（今回は仮のアイテムテーブル）
//   kind: 'item' → 「○○を てにいれた！」 / 'learn' → 「○○を おぼえた！」
const ITEM_TABLE = [
  { name: 'どうのつるぎ',     bonus: 3,  kind: 'item' },
  { name: 'ぎんのやり',       bonus: 6,  kind: 'item' },
  { name: 'てつのおの',       bonus: 5,  kind: 'item' },
  { name: 'こんぼう',         bonus: 2,  kind: 'item' },
  { name: 'はがねのつるぎ',   bonus: 8,  kind: 'item' },
  { name: 'ブーメラン',       bonus: 4,  kind: 'item' },
  { name: 'まほうのつえ',     bonus: 4,  kind: 'item' },
  { name: 'メラメラ',         bonus: 5,  kind: 'learn' },
  { name: 'ビリビリ',         bonus: 7,  kind: 'learn' },
  { name: 'ひっさつの いちげき', bonus: 10, kind: 'learn' },
];

const spriteUrl = (no, frame) => `assets/chara/chara${String(no).padStart(2, '0')}_${frame}.png`;

/* ---------------------------------------------------------
   状態
   --------------------------------------------------------- */
const state = {
  charas: [],          // chara-data.json の中身
  byNo: new Map(),     // no → キャラ
  playerLevel: 1,
  heroNo: 1,
  party: [],           // [勇者, 仲間1, 仲間2, 仲間3] の no
  attackTotal: 0,
  items: [],           // 獲得アイテム
  // 第2弾：1プレイ分の記録（移動フェーズ開始時にリセット）
  exp: 0,              // 次のレベルまでに貯めた経験値（qq_playerExp に保存）
  runExp: 0,           // このプレイで得た経験値
  levelUps: 0,         // このプレイで上がったレベル数
  levelUpAttack: 0,    // レベルアップで上がった こうげき合計
  kills: 0,
  zakoDamage: 0,
  bossDamage: 0,
  bossName: '',
  bossCleared: false,
  bossTimeLeft: 0,
  supers: [],          // 使った超必殺技の属性
};

let walkFrame = 1;     // 全キャラ共通の歩行フレーム（1 or 2）

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];

/* ---------------------------------------------------------
   画像の先読み（キャンバス描画用にキャッシュも兼ねる）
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
function readPlayerLevel() {
  const v = parseInt(localStorage.getItem(LS_LEVEL), 10);
  return Number.isFinite(v) && v > 0 ? v : 1;
}
function readHero() {
  const v = parseInt(localStorage.getItem(LS_HERO), 10);
  return HERO_NOS.includes(v) ? v : null;
}

/* ---------------------------------------------------------
   歩行アニメ：data-no を持つ .sprite を一斉に _1/_2 切り替え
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
   各画面は enter / exit を持ち、タイマーや rAF は
   フェーズごとに登録して exit 時にまとめて片付ける。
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
  current = name;
  $(`#screen-${name}`).classList.add('active');
  screens[name].enter();
}

/* HUD（LV / こうげき / MP）の数値を更新 */
function setHud(screenId, { lv, ap, mp }) {
  const root = $(`#screen-${screenId}`);
  if (lv !== undefined) $('[data-hud="lv"]', root).textContent = lv;
  if (ap !== undefined) $('[data-hud="ap"]', root).textContent = ap;
  if (mp !== undefined) $('[data-hud="mp"]', root).textContent = mp;
}
function bumpHudAp(screenId) {
  const el = $(`#screen-${screenId} [data-hud="ap"]`);
  el.classList.remove('bump');
  void el.offsetWidth; // アニメを最初から再生させる
  el.classList.add('bump');
}

/* キャラ絵（_1/_2 の両方）の不透明部分の上端・下端を 0〜1 の割合で返す（隊列の間隔計算用） */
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

const sumStat = (nos, key) => nos.reduce((s, no) => s + (state.byNo.get(no)?.[key] || 0), 0);

/* =========================================================
   1. タイトル
   ========================================================= */
screens.title = {
  enter() {
    state.playerLevel = readPlayerLevel();
    state.exp = Math.max(0, parseInt(localStorage.getItem(LS_EXP), 10) || 0);
    $('#title-level').textContent = state.playerLevel;
  },
};

/* タイトルロゴの白い地を透明にする（第2弾でタイトル背景を黒にしたため）。
   画像の外周からつながっている真っ白（253以上）の画素だけを抜くので、
   竜の角などの薄い灰色（238前後）は残る。失敗したら元の画像のまま。 */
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
    const last = readHero();
    $$('.hero-card').forEach((card) => {
      const no = Number(card.dataset.no);
      card.classList.remove('picked');
      card.classList.toggle('last', no === last);
      setSprite($('.sprite', card), no);
      $('.hero-name', card).textContent = state.byNo.get(no)?.job || '';
      phase.on(card, 'click', () => this.choose(no, card));
    });
  },
  choose(no, card) {
    if ($('.hero-card.picked')) return; // 二度押し防止
    card.classList.add('picked');
    state.heroNo = no;
    localStorage.setItem(LS_HERO, String(no));
    phase.later(300, () => go('tavern'));
  },
};

/* =========================================================
   3. 酒場ルーレット
   ========================================================= */
screens.tavern = {
  pool: [],
  slots: [],   // { el, img, name, no, spinning }

  enter() {
    state.heroNo = readHero() || state.heroNo;
    // 出現プール：levellock <= プレイヤーレベル、勇者は除外
    this.pool = state.charas
      .filter((c) => c.levellock <= state.playerLevel && !HERO_NOS.includes(c.no))
      .map((c) => c.no);
    preloadCharaSprites(this.pool);

    setSprite($('#tavern-hero-img'), state.heroNo);
    $('#tavern-top').textContent = 'なかまを えらぼう！';

    this.slots = $$('.slot').map((el) => ({
      el,
      img: $('.sprite', el),
      name: $('.slot-name', el),
      no: 0,
      spinning: true,
    }));
    this.slots.forEach((slot) => phase.on(slot.el, 'click', () => this.stop(slot)));

    // リセット：押した瞬間 reset2.png に切り替え、離したら戻す
    const resetBtn = $('#btn-reset');
    const resetImg = $('img', resetBtn);
    const pressOn = () => { resetImg.src = IMG.reset2; };
    const pressOff = () => { resetImg.src = IMG.reset; };
    phase.on(resetBtn, 'pointerdown', pressOn);
    phase.on(resetBtn, 'pointerup', () => phase.later(120, pressOff));
    phase.on(resetBtn, 'pointerleave', pressOff);
    phase.on(resetBtn, 'pointercancel', pressOff);
    // 無料・無制限（回数表示やコストは付けない：仕様上の決定事項）
    phase.on(resetBtn, 'click', () => this.respin());
    pressOff();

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
    $('#tavern-msg').textContent = 'スロットを タップして なかまを とめよう';
    $('#tavern-msg').hidden = false;
    this.updateHud();
  },

  showRandom(slot) {
    if (!this.pool.length) return;
    let no = pick(this.pool);
    if (this.pool.length > 1 && no === slot.no) no = pick(this.pool);
    slot.no = no;
    setSprite(slot.img, no);
    slot.name.textContent = state.byNo.get(no).job;
  },

  spinTick() {
    this.slots.forEach((slot) => { if (slot.spinning) this.showRandom(slot); });
  },

  stop(slot) {
    if (!slot.spinning) return;
    slot.spinning = false;
    slot.el.classList.remove('spinning');
    slot.el.classList.add('stopped');
    this.updateHud();
    if (this.slots.every((s) => !s.spinning)) {
      $('#tavern-top').textContent = 'なかまが そろった！';
      $('#tavern-msg').hidden = true;
      $('#btn-depart').hidden = false;
    }
  },

  // HUD：勇者＋止まった仲間のステータス合計
  updateHud() {
    const nos = [state.heroNo, ...this.slots.filter((s) => !s.spinning).map((s) => s.no)];
    setHud('tavern', { lv: state.playerLevel, ap: sumStat(nos, 'attack'), mp: sumStat(nos, 'magic') });
  },

  depart() {
    if (!this.slots.every((s) => !s.spinning)) return;
    state.party = [state.heroNo, ...this.slots.map((s) => s.no)]; // 重複はそのまま許可
    analytics.event('roulette_confirm', { party: state.party.join('-') });
    go('field');
  },
};

/* =========================================================
   4. 移動・宝箱フェーズ
   adventure1.png の通路部分（HUDとメッセージ窓を除いた帯）を
   上下反転しながら交互に並べて、継ぎ目なく上方向へスクロールさせる（パーティは画面の上から下へ進む）。
   ========================================================= */
const FIELD = {
  W: 1080,
  H: 1162,          // キャンバスの高さ（HUD の下〜メッセージ窓の上）
  SRC_TOP: 118,     // 背景画像から切り出す帯の開始行
  SRC_H: 750,       // 切り出す帯の高さ
  SPEED: 340,       // スクロール速度（1080基準px/秒）
  SPRITE: 150,      // パーティの表示サイズ
  // 隊列（縦一列）：通路の中央 x=540。絨毯は x=220〜860、柱は x≒258〜350 と 688〜780 なので、
  // 幅150のキャラ（x=465〜615）は柱にも絨毯の外にもかからない。
  PARTY_X: 540,     // 隊列の中心 X
  PARTY_HEAD_Y: 700, // 先頭（勇者）の中心 Y。進行方向（下）の先頭なので一番下
  PARTY_MARGIN: 2,  // 隊列の隙間（絵の不透明部分どうしの間。重なりゼロで最小）
  BOX: 124,         // 宝箱の表示サイズ
  HIT_PAD: 36,      // タップ判定の余白
  // 第2弾：宝箱は複数同時に出す
  BOX_MIN: 2,       // 画面上の宝箱の数（下限）
  BOX_MAX: 3,       // 画面上の宝箱の数（上限）
  BOX_SPAWN_GAP: 0.4, // 宝箱を続けて出すときの最短間隔（秒）
  BOX_X_APART: 190, // 同時に出ている宝箱どうしの横の最低距離
  // ミミック（見た目は通常の宝箱。開けると敵に化ける）
  MIMIC_RATE: 0.12, // 宝箱がミミックである確率
  MIMIC_TAPS: 5,    // 倒すのに必要なタップ数（ダメージは受けない。止まっている時間が罰）
  MIMIC_SIZE: 190,  // 化けた姿の表示サイズ
};

screens.field = {
  enter() {
    const canvas = $('#field-canvas');
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    // 背景をランダムに1枚選ぶ（読み込めた候補の中から）
    const bgs = IMG.fieldBgs.filter((url) => cachedImage(url)?.naturalWidth);
    this.bgUrl = bgs.length ? pick(bgs) : IMG.fieldBgs[0];
    $('#screen-field').style.backgroundImage = `url("${this.bgUrl}")`; // HUD・メッセージ窓の部分

    // 隊列の位置：まずは絵の枠どうしを重ねない並びにしておき、
    // 絵の不透明部分の範囲がわかったら、重ならないギリギリまで詰める
    this.partyY = this.layoutParty(state.party.map(() => ({ top: 0, bottom: 1 })));
    Promise.all(state.party.flatMap((no) => [loadImage(spriteUrl(no, 1)), loadImage(spriteUrl(no, 2))]))
      .then(() => { this.partyY = this.layoutParty(state.party.map((no) => spriteBounds(no))); });

    state.items = [];
    state.attackTotal = sumStat(state.party, 'attack');
    Object.assign(state, {
      runExp: 0, levelUps: 0, levelUpAttack: 0, kills: 0, zakoDamage: 0, bossDamage: 0,
      bossName: '', bossCleared: false, bossTimeLeft: 0, supers: [],
    });
    const magicTotal = sumStat(state.party, 'magic');
    setHud('field', { lv: state.playerLevel, ap: state.attackTotal, mp: magicTotal });
    $('#field-popups').innerHTML = '';
    $('#field-msg').textContent = 'ゆうしゃたちは ぼうけんに でた！\nたからばこを タップしよう';
    $('#field-msg').style.whiteSpace = '';

    let scroll = 0;
    let elapsed = 0;
    let sinceSpawn = 0;
    let boxTarget = FIELD.BOX_MIN;
    const boxes = [];
    this.mimic = null; // 化けたミミック { x, y, hp, hitT }

    // タップ判定（キャンバス座標に変換）
    phase.on(canvas, 'pointerdown', (e) => {
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left) * FIELD.W / r.width;
      const y = (e.clientY - r.top) * FIELD.H / r.height;

      // ミミックと戦闘中は、ミミックへのタップだけ受け付ける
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
      // ミミックと戦っている間は一行が足止め（背景も宝箱も止まる。時間だけが過ぎる）
      const moving = !this.mimic;
      if (moving) {
        scroll += FIELD.SPEED * dt;
        sinceSpawn += dt;

        // 宝箱の出現：画面上に常に 2〜3 個あるように補充する
        if (boxes.length < boxTarget && sinceSpawn >= FIELD.BOX_SPAWN_GAP && elapsed < FIELD_SECONDS - 1.5) {
          let x;
          let tries = 0;
          do {
            x = 80 + Math.random() * (FIELD.W - 160);
            tries++;
          } while (tries < 20 && boxes.some((b) => Math.abs(b.x - x) < FIELD.BOX_X_APART));
          boxes.push({ x, y: FIELD.H + FIELD.BOX, mimic: Math.random() < FIELD.MIMIC_RATE }); // 画面の下から現れる
          sinceSpawn = 0;
          boxTarget = FIELD.BOX_MIN + rand(FIELD.BOX_MAX - FIELD.BOX_MIN + 1);
        }
        // 宝箱を背景と一緒に流す／通り過ぎたら消す（取り逃がし）
        for (let i = boxes.length - 1; i >= 0; i--) {
          boxes[i].y -= FIELD.SPEED * dt; // 背景と一緒に上へ流れる
          if (boxes[i].y < -FIELD.BOX) boxes.splice(i, 1);
        }
      }
      if (this.mimic) this.mimic.hitT = Math.max(0, this.mimic.hitT - dt);

      this.draw(ctx, scroll, boxes);

      const left = Math.max(0, FIELD_SECONDS - elapsed);
      $('#time-bar-fill').style.width = `${(left / FIELD_SECONDS) * 100}%`;

      // 時間切れ。ただしミミックを倒すまでは先に進めない
      if (elapsed >= FIELD_SECONDS && !this.mimic) {
        go('zako');
        return false;
      }
      return true;
    });
  },

  startMimic(box) {
    this.mimic = { x: box.x, y: Math.min(Math.max(box.y, FIELD.MIMIC_SIZE / 2), FIELD.H - FIELD.MIMIC_SIZE / 2), hp: FIELD.MIMIC_TAPS, hitT: 0 };
    $('#field-msg').innerHTML = '<span class="field-mimic-note">ミミックだった！</span>\nタップして たおそう！';
    $('#field-msg').style.whiteSpace = 'pre-line';
  },

  hitMimic() {
    const m = this.mimic;
    m.hp -= 1;
    m.hitT = 0.12;
    if (m.hp > 0) return;
    this.mimic = null;
    $('#field-msg').textContent = 'ミミックを やっつけた！\nぼうけんを つづけよう';
    this.showPopup(m.x, m.y, 'ミミックを<br><b>やっつけた！</b>');
  },

  draw(ctx, scroll, boxes) {
    const bg = cachedImage(this.bgUrl);
    const { W, H, SRC_TOP, SRC_H } = FIELD;
    const period = SRC_H * 2;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    if (bg && bg.complete && bg.naturalWidth) {
      const offset = scroll % period;
      for (let y0 = -offset; y0 < H; y0 += period) { // 世界が上へ流れる
        // 通常の帯
        ctx.drawImage(bg, 0, SRC_TOP, W, SRC_H, 0, Math.floor(y0), W, SRC_H);
        // 上下反転した帯（つなぎ目が一致する）
        ctx.save();
        ctx.translate(0, Math.floor(y0) + SRC_H * 2);
        ctx.scale(1, -1);
        ctx.drawImage(bg, 0, SRC_TOP, W, SRC_H, 0, 0, W, SRC_H);
        ctx.restore();
      }
    }

    // 宝箱
    const boxImg = cachedImage(IMG.box);
    boxes.forEach((b) => {
      if (boxImg && boxImg.naturalWidth) {
        ctx.drawImage(boxImg, b.x - FIELD.BOX / 2, b.y - FIELD.BOX / 2, FIELD.BOX, FIELD.BOX);
      }
    });

    // 化けたミミック（叩かれた瞬間は小刻みに揺らす）
    if (this.mimic) {
      const mImg = cachedImage(IMG.mimic);
      const m = this.mimic;
      const jx = m.hitT > 0 ? (Math.random() - 0.5) * 24 : 0;
      if (mImg && mImg.naturalWidth) {
        const z = FIELD.MIMIC_SIZE;
        ctx.drawImage(mImg, m.x - z / 2 + jx, m.y - z / 2, z, z);
      }
    }

    // パーティ（ドラクエ方式の縦一列：先頭が勇者、後ろに仲間3人）
    // 背景・宝箱より後に描くので、柱や宝箱に隠れることはない。
    // 先頭（勇者）が一番下、仲間はその上に続く。重なったときは画面の下（手前）の
    // キャラが上に来るよう、後ろの仲間から順に描く。
    const s = FIELD.SPRITE;
    for (let i = state.party.length - 1; i >= 0; i--) {
      const no = state.party[i];
      const frame = ((walkFrame + i) % 2) + 1; // 交互に足踏み
      const img = cachedImage(spriteUrl(no, frame));
      if (!img || !img.naturalWidth) continue;
      ctx.drawImage(img, FIELD.PARTY_X - s / 2, this.partyY[i] - s / 2, s, s);
    }
  },

  // 隊列の中心 Y を求める。bounds[i] は各キャラの絵の不透明部分（0〜1 の割合、上端・下端）。
  // 前のキャラの絵の上端に、後ろのキャラの絵の下端がちょうど接する（＋わずかな隙間）位置に置く。
  layoutParty(bounds) {
    const s = FIELD.SPRITE;
    const ys = [FIELD.PARTY_HEAD_Y];
    for (let i = 1; i < bounds.length; i++) {
      const frontTop = ys[i - 1] - s / 2 + bounds[i - 1].top * s;
      const backBottomFromCenter = -s / 2 + bounds[i].bottom * s;
      ys.push(frontTop - FIELD.PARTY_MARGIN - backBottomFromCenter);
    }
    // 画面の上下で切れないよう、必要なら隊列全体をずらす（間隔は変えない）
    const top = Math.min(...ys) - s / 2;
    const bottom = Math.max(...ys) + s / 2;
    const shift = top < 0 ? -top : bottom > FIELD.H ? FIELD.H - bottom : 0;
    return ys.map((y) => y + shift);
  },

  openBox(box) {
    const item = pick(ITEM_TABLE);
    state.items.push(item);
    state.attackTotal += item.bonus;
    setHud('field', { ap: state.attackTotal });
    bumpHudAp('field');

    const label = item.kind === 'learn' ? `${item.name}を おぼえた！` : `${item.name}を てにいれた！`;
    $('#field-msg').textContent = `たからばこを あけた！\n${label}  こうげき +${item.bonus}`;

    this.showPopup(box.x, box.y, `${item.name}<br><b>こうげき +${item.bonus}</b>`);
  },

  // 宝箱の位置にポップアップ
  showPopup(x, y, html) {
    const pop = document.createElement('div');
    pop.className = 'popup';
    // 隊列（中央の縦一列）にかぶらないよう、宝箱のある側の左右どちらかに寄せて出す
    const px = x < FIELD.PARTY_X ? 232 : FIELD.W - 232;
    pop.style.left = `${(px / FIELD.W) * 100}%`;
    pop.style.top = `${(Math.min(Math.max(y, 80), FIELD.H - 80) / FIELD.H) * 100}%`;
    pop.innerHTML = html;
    pop.addEventListener('animationend', () => pop.remove());
    $('#field-popups').appendChild(pop);
  },
};

/* =========================================================
   第2弾：調整用の定数（ここだけ触れば手触りを調整できる）
   ========================================================= */

// ---- ダメージ・スコア共通 ----
const TAP_DAMAGE_RATE = 0.1;   // 1タップのダメージ ＝ こうげき合計 × この値（ザコ戦・魔王戦で共通）
const tapDamage = () => Math.max(1, Math.round(state.attackTotal * TAP_DAMAGE_RATE));

// ---- ザコ戦 ----
const ZAKO_SECONDS = 15;
const ZAKO_SLOTS = [            // 敵の立ち位置（アリーナ内の座標。アリーナは 1080×1102）
  { x: 280, y: 330 },
  { x: 800, y: 380 },
  { x: 320, y: 790 },
  { x: 770, y: 760 },
];
const ZAKO_RESPAWN_MIN = 0.35;  // 倒してから次の敵が出るまで（秒）。この間だけ 3体 になる
const ZAKO_RESPAWN_MAX = 1.0;
const ZAKO_HP_SCALE = 8;        // 原典HP × この値 ＝ リメイクのHP（比率は原典のまま）
const ZAKO_SIZE = 230;          // 敵の表示サイズ（1080基準）

// 敵データ：hp／exp は 2011年版の原典値。TODO: データは後で差し替え可能
const ZAKO_TYPES = [
  { id: 'flascon',     name: 'フラスコン',       hp: 5,   exp: 10,  weight: 40, imgs: ['teki_normal.png', 'enemy_green.png'] },
  { id: 'flascon_dai', name: 'フラスコンダイ',   hp: 10,  exp: 20,  weight: 18, imgs: ['enemy_orange.png'] },
  { id: 'flascon_eco', name: 'フラスコンエコ',   hp: 10,  exp: 50,  weight: 12, imgs: ['enemy_blue.png'] },
  { id: 'flascon_gal', name: 'フラスコンギャル', hp: 10,  exp: 100, weight: 7,  imgs: ['enemy_pink.png'] },
  { id: 'bikkuri',     name: 'びっくり岩',       hp: 10,  exp: 10,  weight: 14, imgs: ['teki_bom.png'] },
  { id: 'katabutsu',   name: 'カタブツ',         hp: 300, exp: 10,  weight: 3,  imgs: ['enemy_big.png'], size: 300 },
];
// メタル系はレア枠（上の重み抽選とは別に、この確率で出る）
const METAL_TYPE = { id: 'metal', name: 'メタルフラスコン', hp: 5, exp: 500, imgs: ['teki_metal.png', 'enemy_metal.png'], metal: true };
const METAL_RATE = 0.05;        // 敵が出るたびにメタルになる確率
const METAL_EXP_MULT = 1;       // メタルの経験値倍率（原典500にさらに掛ける）
const METAL_ESCAPE_SEC = 2.5;   // メタルはこの秒数で逃げる（倒しにくさ。ハラハラ用）

// 全体消滅ゲージ
const NUKE_KILLS_TO_FULL = 18;  // 何体倒すと満タンか（15秒で1回撃てるかどうか、の目安）

// 経験値・レベル（レベルは localStorage qq_playerLevel に保存して次のプレイに持ち越す）
const LS_EXP = 'qq_playerExp';
const EXP_BASE = 80;            // Lv1→2 に必要な経験値
const EXP_GROW = 40;           // 1レベルごとに必要経験値がこれだけ増える
const expToNext = (lv) => EXP_BASE + EXP_GROW * (lv - 1);
const LEVELUP_ATTACK_RATE = 0.05; // レベルアップで こうげき合計 がこの割合だけ上がる
const LEVELUP_ATTACK_MIN = 3;     // …ただし最低これだけは上がる

// ---- 魔王戦 ----
const BOSS_SECONDS = 10;        // 制限時間（テンカウント）。超必殺技の演出中は止まる
const BOSS_INTRO_MS = 1600;     // 「まおうが あらわれた！」の時間
const BOSS_CAMERA_WAIT_MS = 8000; // カメラ許可の返事をこれ以上は待たずに開始する
const BOSS_HIT_MS = 90;         // 被弾画像を見せる時間
// ボスデータ。HP はレベル帯（Lv1-10／11-20／21-30／31以上）ごと。TODO: データは後で差し替え可能
const BOSSES = [
  { id: 'dragon', name: 'ドラゴンキング', hp: [1000, 2000, 3000, 4000], imgs: ['boss1_1.png', 'boss1_2.png', 'boss1_3.png', 'boss1_4.png'], hit: null },
  { id: 'ghost',  name: 'ゴーストキング', hp: [2000, 4000, 6000, 8000], imgs: ['boss2_1.png', 'boss2_2.png', 'boss2_3.png', 'boss2_4.png'], hit: 'boss2_hit.png' },
];
const bossBand = (lv) => (lv <= 10 ? 0 : lv <= 20 ? 1 : lv <= 30 ? 2 : 3);

// ---- 超必殺技（色認識） ----
const SUPER_TAPS_TO_FULL = 25;  // 連打何回で超必殺技ゲージが満タンか
const SUPER_DAMAGE_TAPS = 30;   // 超必殺技のダメージ ＝ 通常攻撃の何回分か
const SUPER_FALLBACK_TAPS = 30; // カメラが使えないときの固定ダメージ（通常攻撃の何回分か）
const SUPER_SHOW_MS = 1600;     // 属性名を大きく見せる時間（この間は制限時間が止まる）
// ひかりの玉（CSS px。実機で触って調整する）
const ORB = { size: 110, right: 12, bottom: 14, ring: 7 };
// 色判定のしきい値
const COLOR = {
  SAMPLE: 48,        // 判定に使う縮小画像の一辺（玉に映っている中央部分を切り出す）
  CROP: 0.6,         // 映像の短辺に対して、中央のどれだけを判定に使うか
  S_MIN: 0.30,       // これ以上の彩度を「色がある」画素とみなす
  V_MIN: 0.22,       // これ未満の明るさの画素は色相を信用しない
  COLORED_RATIO: 0.2, // 色がある画素がこの割合以上なら有彩色として判定
  WHITE_V: 0.55,     // 無彩色のとき、平均の明るさがこれ以上なら白、未満なら黒
  // 色相（度）の境界：赤 < RED_END ≦ 黄 < YELLOW_END ≦ 緑 < GREEN_END ≦ 青 < BLUE_END ≦ 紫 < PURPLE_END ≦ 赤
  RED_END: 35, YELLOW_END: 75, GREEN_END: 165, BLUE_END: 255, PURPLE_END: 330,
};
// 色 → 属性（弱点属性は今回は入れない）
const ELEMENTS = {
  blue:   { color: 'あお',   element: '水・氷', move: 'アイスストーム',   css: '#3aa0ff' },
  red:    { color: 'あか',   element: '火',     move: 'ファイアバースト', css: '#ff3a20' },
  yellow: { color: 'きいろ', element: '雷',     move: 'サンダーボルト',   css: '#ffe020' },
  green:  { color: 'みどり', element: '風・草', move: 'ウインドカッター', css: '#40e060' },
  purple: { color: 'むらさき', element: '闇・毒', move: 'ポイズンミスト', css: '#b040ff' },
  white:  { color: 'しろ',   element: '光',     move: 'ホーリーライト',   css: '#ffffff' },
  black:  { color: 'くろ',   element: '闇',     move: 'ダークネス',       css: '#6040a0' },
};
const FALLBACK_SUPER = { color: '', element: 'ひっさつ', move: 'ちょうひっさつわざ', css: '#ffd23c' };

// ---- スコア（計算式は仮） ----
const SCORE = {
  PER_KILL: 100,     // ザコ1体
  PER_SEC_LEFT: 1000, // 魔王戦の残り時間 1秒あたり（クリア時のみ）
  CLEAR_BONUS: 5000, // 魔王討伐ボーナス
  PER_DAMAGE: 1,     // 与えたダメージ 1 あたり
};
const LS_BEST = 'qq_bestScore';

// ---- GA4 ----
// 本IDが来たら、ここだけ差し替える
const GA_MEASUREMENT_ID = 'G-XXXXXXX';

/* ---------------------------------------------------------
   GA4 計測
   仮ID のあいだはタグを読み込まず、送るはずのイベントをコンソールに出すだけ。
   --------------------------------------------------------- */
const analytics = {
  enabled: false,
  init() {
    if (!/^G-[A-Z0-9]+$/.test(GA_MEASUREMENT_ID) || GA_MEASUREMENT_ID === 'G-XXXXXXX') return;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', GA_MEASUREMENT_ID);
    const tag = document.createElement('script');
    tag.async = true;
    tag.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
    document.head.appendChild(tag);
    this.enabled = true;
  },
  event(name, params = {}) {
    if (this.enabled) window.gtag('event', name, params);
    else console.info('[GA4 仮]', name, params);
  },
};

/* 敵・ボス画像のパス */
const enemyUrl = (file) => `assets/enemy/${file}`;

/* 画面上のダメージ数字など（親要素に対する 1080 基準座標で置く） */
// x は 1080 基準、y は親要素内の px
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
  playOnce(el, 'on');
}

/* 経験値を足して、レベルアップを処理する。上がったレベル数を返す */
function gainExp(amount) {
  state.runExp += amount;
  state.exp += amount;
  let ups = 0;
  while (state.exp >= expToNext(state.playerLevel)) {
    state.exp -= expToNext(state.playerLevel);
    state.playerLevel += 1;
    ups += 1;
    const plus = Math.max(LEVELUP_ATTACK_MIN, Math.round(state.attackTotal * LEVELUP_ATTACK_RATE));
    state.attackTotal += plus;
    state.levelUpAttack += plus;
  }
  state.levelUps += ups;
  localStorage.setItem(LS_LEVEL, String(state.playerLevel));
  localStorage.setItem(LS_EXP, String(state.exp));
  return ups;
}

/* =========================================================
   5. ザコ戦
   ========================================================= */
screens.zako = {
  enter() {
    analytics.event('zako_start', { player_level: state.playerLevel });
    const arena = $('#zako-arena');
    arena.innerHTML = '';
    this.arena = arena;
    this.enemies = ZAKO_SLOTS.map(() => null); // 立ち位置ごとの敵
    this.respawnT = ZAKO_SLOTS.map((_, i) => 0.15 * i); // 少しずつずらして登場
    this.gauge = 0;
    this.over = false;
    this.swipeLast = null;
    state.kills = 0;
    state.zakoDamage = 0;
    this.updateHud();
    this.updateGauge();
    this.updateStats();

    // タップ／スワイプ：押した瞬間と、押したまま敵の上を通過したときに攻撃
    const attackAt = (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const enemy = this.enemies.find((en) => en && en.el === el && !en.dead);
      if (!enemy || enemy === this.swipeLast) return;
      this.swipeLast = enemy;
      this.hit(enemy, e);
    };
    phase.on(arena, 'pointerdown', (e) => { this.swipeLast = null; attackAt(e); });
    phase.on(arena, 'pointermove', (e) => { if (e.buttons || e.pointerType === 'touch') attackAt(e); });
    phase.on(arena, 'pointerup', () => { this.swipeLast = null; });
    phase.on($('#btn-nuke'), 'click', () => this.nuke());

    let elapsed = 0;
    phase.loop((dt) => {
      elapsed += dt;
      // 補充
      this.enemies.forEach((en, i) => {
        if (en) {
          if (en.type.metal && !en.dead) {
            en.life -= dt;
            if (en.life <= 0) this.flee(en, i);
          }
          return;
        }
        this.respawnT[i] -= dt;
        if (this.respawnT[i] <= 0 && elapsed < ZAKO_SECONDS - 0.5) this.spawn(i);
      });
      $('#zako-time').style.width = `${Math.max(0, 1 - elapsed / ZAKO_SECONDS) * 100}%`;
      if (elapsed >= ZAKO_SECONDS) {
        this.over = true;
        showBanner('#zako-banner', 'そこまで！');
        phase.later(900, () => go('boss'));
        return false;
      }
      return true;
    });
  },

  pickType() {
    if (Math.random() < METAL_RATE) return METAL_TYPE;
    const total = ZAKO_TYPES.reduce((s, t) => s + t.weight, 0);
    let r = Math.random() * total;
    for (const t of ZAKO_TYPES) { r -= t.weight; if (r < 0) return t; }
    return ZAKO_TYPES[0];
  },

  spawn(i) {
    const type = this.pickType();
    const slot = ZAKO_SLOTS[i];
    const size = type.size || ZAKO_SIZE;
    const el = document.createElement('img');
    el.className = 'enemy';
    el.src = enemyUrl(pick(type.imgs));
    el.alt = type.name;
    el.draggable = false;
    const x = slot.x + (Math.random() - 0.5) * 80;
    const y = slot.y + (Math.random() - 0.5) * 60;
    el.style.left = `${(x / 1080) * 100}%`;
    el.style.top = `${(y / 1102) * 100}%`;
    el.style.width = `calc(${size} * var(--u))`;
    this.arena.appendChild(el);
    const hp = type.hp * ZAKO_HP_SCALE;
    this.enemies[i] = { type, el, x, y, hp, maxHp: hp, dead: false, life: METAL_ESCAPE_SEC, slot: i };
    if (type.metal) showBanner('#zako-banner', '<small>メタルフラスコンが あらわれた！</small>');
  },

  hit(enemy, e) {
    if (this.over || enemy.dead) return;
    const dmg = tapDamage();
    state.zakoDamage += Math.min(dmg, enemy.hp);
    enemy.hp -= dmg;
    playOnce(enemy.el, 'shake');
    enemy.el.classList.add('hit');
    setTimeout(() => enemy.el.classList.remove('hit'), 60);
    const r = this.arena.getBoundingClientRect();
    floatText(this.arena, ((e.clientX - r.left) / r.width) * 1080, e.clientY - r.top, String(dmg));
    if (enemy.hp <= 0) this.kill(enemy, false);
  },

  kill(enemy, byNuke) {
    enemy.dead = true;
    enemy.el.classList.add('dead');
    setTimeout(() => enemy.el.remove(), 450);
    this.enemies[enemy.slot] = null;
    this.respawnT[enemy.slot] = byNuke ? 0.6 : ZAKO_RESPAWN_MIN + Math.random() * (ZAKO_RESPAWN_MAX - ZAKO_RESPAWN_MIN);
    state.kills += 1;
    const exp = enemy.type.metal ? Math.round(enemy.type.exp * METAL_EXP_MULT) : enemy.type.exp;
    const r = this.arena.getBoundingClientRect();
    floatText(this.arena, enemy.x, (enemy.y / 1102) * r.height - 30, `EXP +${exp}`, 'exp');
    if (enemy.type.metal) showBanner('#zako-banner', `${enemy.type.name}を<br>たおした！<small>けいけんち +${exp}</small>`);
    const ups = gainExp(exp);
    if (ups) {
      setTimeout(() => showBanner('#zako-banner', `レベルアップ！<small>Lv ${state.playerLevel}　こうげき合計 ${state.attackTotal}</small>`), enemy.type.metal ? 900 : 0);
      bumpHudAp('zako');
    }
    if (!byNuke) {
      this.gauge = Math.min(1, this.gauge + 1 / NUKE_KILLS_TO_FULL);
      this.updateGauge();
    }
    this.updateHud();
    this.updateStats();
  },

  flee(enemy, i) {
    enemy.dead = true;
    enemy.el.classList.add('flee');
    setTimeout(() => enemy.el.remove(), 550);
    this.enemies[i] = null;
    this.respawnT[i] = ZAKO_RESPAWN_MIN;
  },

  // 全体消滅：画面上の敵を全部まとめて倒す（メタルも巻き込む。経験値は全部入る）
  nuke() {
    if (this.gauge < 1 || this.over) return;
    this.gauge = 0;
    this.updateGauge();
    playOnce($('#zako-flash'), 'on');
    playOnce($('#screen-zako'), 'screen-shake');
    showBanner('#zako-banner', 'ドカーン！');
    this.enemies.filter((en) => en && !en.dead).forEach((en) => {
      state.zakoDamage += Math.max(0, en.hp);
      this.kill(en, true);
    });
  },

  updateGauge() {
    $('#nuke-fill').style.width = `${this.gauge * 100}%`;
    $('#btn-nuke').disabled = this.gauge < 1;
  },
  updateHud() {
    setHud('zako', { lv: state.playerLevel, ap: state.attackTotal, mp: sumStat(state.party, 'magic') });
  },
  updateStats() {
    $('#zako-kills').textContent = state.kills;
    $('#zako-exp').textContent = state.runExp;
    $('#zako-next').textContent = expToNext(state.playerLevel) - state.exp;
  },
};

/* =========================================================
   色判定：画素データ（RGBA の配列）から代表色を分類して ELEMENTS のキーを返す
   有彩色の画素が十分あれば、彩度で重み付けした色相ヒストグラムの最頻値で判定。
   少なければ無彩色として、平均の明るさで白／黒に分ける。
   ========================================================= */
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
    // となりの区間も足してならした上で最頻の色相を取る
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
   6. 魔王戦
   ========================================================= */
screens.boss = {
  enter() {
    const band = bossBand(state.playerLevel);
    this.boss = pick(BOSSES);
    this.maxHp = this.boss.hp[band];
    this.hp = this.maxHp;
    this.imgUrl = enemyUrl(this.boss.imgs[band]);
    this.hitUrl = this.boss.hit ? enemyUrl(this.boss.hit) : null;
    this.timeLeft = BOSS_SECONDS;
    this.running = false;
    this.superBusy = false;
    this.done = false;
    this.superGauge = 0;
    this.camera = null;
    state.bossDamage = 0;
    state.bossName = this.boss.name;
    state.bossCleared = false;
    state.bossTimeLeft = 0;
    state.supers = [];

    $$('#screen-boss .element-banner').forEach((el) => el.remove());
    const img = $('#boss-img');
    img.className = '';
    img.src = this.imgUrl;
    if (this.hitUrl) loadImage(this.hitUrl);
    $('#boss-name').textContent = this.boss.name;
    $('#boss-popups').innerHTML = '';
    $('#boss-count').classList.remove('danger');
    $('#boss-msg').textContent = `${this.boss.name}が\nあらわれた！`;
    this.updateHp();
    this.updateCount();
    setHud('boss', { lv: state.playerLevel, ap: state.attackTotal, mp: sumStat(state.party, 'magic') });

    // ひかりの玉（サイズ・位置は ORB 定数）
    const orb = $('#orb');
    const game = $('#game');
    game.style.setProperty('--orb-size', `${ORB.size}px`);
    game.style.setProperty('--orb-right', `${ORB.right}px`);
    game.style.setProperty('--orb-bottom', `${ORB.bottom}px`);
    game.style.setProperty('--orb-ring', `${ORB.ring}px`);
    orb.classList.remove('full', 'no-camera');
    this.updateSuperGauge();

    phase.on($('#boss-window'), 'pointerdown', (e) => this.attack(e));
    phase.on(orb, 'click', () => this.fireSuper());

    // カメラは魔王戦のあいだ起動しっぱなし（許可はここで取る）
    const cameraReady = this.startCamera();
    phase.cleanups.push(() => this.stopCamera());

    // 登場演出のあと、カメラの返事（または待ち時間切れ）を待ってからテンカウント開始
    const introDone = new Promise((r) => phase.later(BOSS_INTRO_MS, r));
    const cameraSettled = Promise.race([cameraReady, new Promise((r) => phase.later(BOSS_CAMERA_WAIT_MS, r))]);
    const myPhase = this.token = {};
    Promise.all([introDone, cameraSettled]).then(() => {
      if (this.token !== myPhase || current !== 'boss') return;
      this.running = true;
      if (!this.camera) $('#orb').classList.add('no-camera'); // まだ許可待ちなら、ひとまず通常ボタンを出す
      $('#boss-msg').textContent = 'れんだで こうげき！\nゲージが たまったら\nひかりの玉を タップ！';
      phase.loop((dt) => {
        if (this.done) return false;
        if (!this.superBusy) this.timeLeft = Math.max(0, this.timeLeft - dt);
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
      video.play().catch(() => {}); // 再生開始は待たない（許可が取れた時点でテンカウントへ進める）
    } catch (err) {
      console.warn('カメラが使えません', err);
      orb.classList.add('no-camera');
    }
  },

  stopCamera() {
    if (this.camera) this.camera.getTracks().forEach((t) => t.stop());
    this.camera = null;
    const video = $('#orb-video');
    video.srcObject = null;
  },

  attack(e) {
    if (!this.running || this.done || this.superBusy) return;
    const dmg = tapDamage();
    this.damage(dmg);
    const r = $('#screen-boss').getBoundingClientRect();
    floatText($('#boss-popups'), ((e.clientX - r.left) / r.width) * 1080, e.clientY - r.top, String(dmg));
    this.superGauge = Math.min(1, this.superGauge + 1 / SUPER_TAPS_TO_FULL);
    this.updateSuperGauge();
  },

  damage(dmg) {
    const dealt = Math.min(dmg, this.hp);
    this.hp -= dealt;
    state.bossDamage += dealt;
    this.updateHp();
    // 被弾：*_hit.png があれば一瞬差し替え、無ければ白く光らせる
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
    if (this.hp <= 0) this.finish(true);
  },

  // ひかりの玉をタップ：その瞬間の映像で色判定して属性攻撃（カメラが無ければ固定の大ダメージ）
  fireSuper() {
    if (!this.running || this.done || this.superBusy || this.superGauge < 1) return;
    let info = FALLBACK_SUPER;
    let taps = SUPER_FALLBACK_TAPS;
    const video = $('#orb-video');
    if (this.camera && video.videoWidth) {
      const key = classifyColor(this.grabFrame(video));
      info = ELEMENTS[key];
      taps = SUPER_DAMAGE_TAPS;
    }
    this.superGauge = 0;
    this.updateSuperGauge();
    this.superBusy = true; // 演出中は制限時間を止める
    state.supers.push(info.element);
    analytics.event('super_attack', { element: info.element, color: info.color || 'none' });

    const banner = document.createElement('div');
    banner.className = 'element-banner';
    banner.style.setProperty('--el-color', info.css);
    banner.innerHTML = `<div class="el-name">${info.element}</div><div class="el-move">${info.move}！</div>`;
    $('#screen-boss').appendChild(banner);
    playOnce($('#boss-flash'), 'on');
    $('#boss-msg').textContent = info.color ? `${info.color}の ひかり！\n${info.move}！` : `${info.move}！`;

    phase.later(SUPER_SHOW_MS * 0.6, () => {
      const dmg = tapDamage() * taps;
      playOnce($('#screen-boss'), 'screen-shake');
      floatText($('#boss-popups'), 540, $('#screen-boss').clientHeight * 0.38, String(dmg), 'big');
      this.damage(dmg);
    });
    phase.later(SUPER_SHOW_MS, () => {
      banner.remove();
      this.superBusy = false;
      if (!this.done) $('#boss-msg').textContent = 'れんだで こうげき！';
    });
  },

  // 玉に映っている中央部分を縮小して取り出す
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
    analytics.event(cleared ? 'boss_clear' : 'boss_fail', {
      boss: this.boss.id, player_level: state.playerLevel, time_left: Math.round(this.timeLeft * 10) / 10,
    });
    this.stopCamera();
    const img = $('#boss-img');
    if (cleared) {
      img.src = this.imgUrl;
      img.classList.add('defeated');
      showBanner('#boss-banner', `${this.boss.name}を<br>たおした！`);
      $('#boss-msg').textContent = `${this.boss.name}を やっつけた！`;
    } else {
      showBanner('#boss-banner', 'じかんぎれ…');
      $('#boss-msg').textContent = `${this.boss.name}は\nわらいながら さっていった…`;
    }
    phase.later(2200, () => go('result'));
  },

  updateHp() {
    $('#boss-hp-lost').style.width = `${(1 - this.hp / this.maxHp) * 100}%`;
    $('#boss-hp-text').textContent = `${Math.max(0, Math.ceil(this.hp))} / ${this.maxHp}`;
  },
  updateCount() {
    $('#boss-count').textContent = this.timeLeft.toFixed(1);
    $('#boss-count').classList.toggle('danger', this.timeLeft <= 3);
  },
  updateSuperGauge() {
    const orb = $('#orb');
    orb.style.setProperty('--gauge', this.superGauge);
    orb.classList.toggle('full', this.superGauge >= 1);
  },
};

/* =========================================================
   7. 結果画面（スコアの計算式は仮）
   ========================================================= */
function calcScore() {
  const parts = [
    { label: `ザコを たおした × ${state.kills}`, value: state.kills * SCORE.PER_KILL },
    { label: '与えたダメージ', value: Math.round((state.zakoDamage + state.bossDamage) * SCORE.PER_DAMAGE) },
  ];
  if (state.bossCleared) {
    parts.push({ label: 'まおう討伐ボーナス', value: SCORE.CLEAR_BONUS });
    parts.push({ label: `のこり時間 ${state.bossTimeLeft.toFixed(1)}びょう`, value: Math.round(state.bossTimeLeft * SCORE.PER_SEC_LEFT) });
  }
  return { parts, total: parts.reduce((s, p) => s + p.value, 0) };
}

screens.result = {
  enter() {
    const head = $('#result-head');
    head.className = `fc-window result-head ${state.bossCleared ? 'clear' : 'fail'}`;
    head.textContent = state.bossCleared ? `${state.bossName}を たおした！` : `${state.bossName}に にげられた…`;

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
      name.textContent = state.byNo.get(no)?.job || '';
      wrap.append(img, name);
      party.appendChild(wrap);
    });

    const { parts, total } = calcScore();
    const best = parseInt(localStorage.getItem(LS_BEST), 10) || 0;
    const isBest = total > best;
    if (isBest) localStorage.setItem(LS_BEST, String(total));
    $('#result-score').textContent = total.toLocaleString();
    $('#result-best-flag').textContent = isBest ? 'ハイスコア こうしん！' : `ハイスコア ${best.toLocaleString()}`;
    const bd = $('#result-breakdown');
    bd.innerHTML = '';
    parts.forEach((p) => {
      const li = document.createElement('li');
      li.innerHTML = `<span></span><span>${p.value.toLocaleString()}</span>`;
      li.firstChild.textContent = p.label;
      bd.appendChild(li);
    });

    const list = $('#result-items');
    list.innerHTML = '';
    if (!state.items.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'なにも みつからなかった…';
      list.appendChild(li);
    }
    state.items.forEach((item) => {
      const li = document.createElement('li');
      li.textContent = `${item.kind === 'learn' ? item.name + 'を おぼえた' : item.name}  +${item.bonus}`;
      list.appendChild(li);
    });
    $('#result-total').textContent = state.attackTotal;

    const lvText = state.levelUps ? `レベルが ${state.levelUps} あがった！（Lv ${state.playerLevel}）` : `プレイヤーレベル ${state.playerLevel}`;
    const superText = state.supers.length ? `　ちょうひっさつ：${state.supers.join('・')}` : '';
    $('#result-level').textContent = lvText + superText;

    phase.on($('#btn-retry'), 'click', () => go('tavern'));
    phase.on($('#btn-to-title'), 'click', () => go('title'));
  },
};

/* =========================================================
   起動
   ========================================================= */
async function boot() {
  analytics.init();
  const startBtn = $('#btn-title-start');
  const status = $('#title-status');
  startBtn.disabled = true;
  go('title');
  status.textContent = 'よみこみちゅう…';

  try {
    const res = await fetch('assets/chara-data.json');
    if (!res.ok) throw new Error(res.status);
    state.charas = await res.json();
    state.charas.forEach((c) => state.byNo.set(c.no, c));
  } catch (err) {
    console.error(err);
    status.textContent = 'データが よめませんでした（ローカルサーバーで ひらいてね）';
    return;
  }

  // 背景・宝箱・勇者は待ってから開始、仲間の絵は裏で読み込む
  await Promise.all([
    ...IMG.fieldBgs.map(loadImage), loadImage(IMG.box), loadImage(IMG.reset2), loadImage(IMG.mimic),
    loadImage(IMG.logo).then(makeLogoTransparent), preloadCharaSprites(HERO_NOS),
  ]);
  // 敵・ボス・戦闘背景は裏で読み込む
  [...ZAKO_TYPES, METAL_TYPE].forEach((t) => t.imgs.forEach((f) => loadImage(enemyUrl(f))));
  BOSSES.forEach((b) => b.imgs.concat(b.hit ? [b.hit] : []).forEach((f) => loadImage(enemyUrl(f))));
  ['assets/img/zako_background.png', 'assets/img/boss_background.png'].forEach(loadImage);

  status.textContent = '';
  startBtn.disabled = false;
  startBtn.addEventListener('click', () => {
    analytics.event('game_start', { player_level: state.playerLevel });
    go('hero');
  });
}

boot();
