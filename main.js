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
    $('#title-level').textContent = state.playerLevel;
  },
};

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
    const magicTotal = sumStat(state.party, 'magic');
    setHud('field', { lv: state.playerLevel, ap: state.attackTotal, mp: magicTotal });
    $('#field-popups').innerHTML = '';
    $('#field-msg').textContent = 'ゆうしゃたちは ぼうけんに でた！\nたからばこを タップしよう';

    let scroll = 0;
    let elapsed = 0;
    let nextSpawn = 0.8;
    let lastX = -999;
    const boxes = [];

    // タップ判定（キャンバス座標に変換）
    phase.on(canvas, 'pointerdown', (e) => {
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left) * FIELD.W / r.width;
      const y = (e.clientY - r.top) * FIELD.H / r.height;
      const reach = FIELD.BOX / 2 + FIELD.HIT_PAD;
      for (let i = boxes.length - 1; i >= 0; i--) {
        const b = boxes[i];
        if (Math.abs(x - b.x) <= reach && Math.abs(y - b.y) <= reach) {
          boxes.splice(i, 1);
          this.openBox(b);
          break;
        }
      }
    });

    phase.loop((dt) => {
      elapsed += dt;
      scroll += FIELD.SPEED * dt;

      // 宝箱の出現
      nextSpawn -= dt;
      if (nextSpawn <= 0 && elapsed < FIELD_SECONDS - 1.5) {
        let x;
        do { x = 80 + Math.random() * (FIELD.W - 160); } while (Math.abs(x - lastX) < 200);
        lastX = x;
        boxes.push({ x, y: FIELD.H + FIELD.BOX }); // 画面の下から現れる
        nextSpawn = 1.0 + Math.random() * 1.2;
      }
      // 宝箱を背景と一緒に流す／通り過ぎたら消す
      for (let i = boxes.length - 1; i >= 0; i--) {
        boxes[i].y -= FIELD.SPEED * dt; // 背景と一緒に上へ流れる
        if (boxes[i].y < -FIELD.BOX) boxes.splice(i, 1);
      }

      this.draw(ctx, scroll, boxes);

      const left = Math.max(0, FIELD_SECONDS - elapsed);
      $('#time-bar-fill').style.width = `${(left / FIELD_SECONDS) * 100}%`;

      if (elapsed >= FIELD_SECONDS) {
        go('result');
        return false;
      }
      return true;
    });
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

    // 宝箱の位置にポップアップ
    const pop = document.createElement('div');
    pop.className = 'popup';
    // 隊列（中央の縦一列）にかぶらないよう、宝箱のある側の左右どちらかに寄せて出す
    const px = box.x < FIELD.PARTY_X ? 232 : FIELD.W - 232;
    pop.style.left = `${(px / FIELD.W) * 100}%`;
    pop.style.top = `${(Math.min(Math.max(box.y, 80), FIELD.H - 80) / FIELD.H) * 100}%`;
    pop.innerHTML = `${item.name}<br><b>こうげき +${item.bonus}</b>`;
    pop.addEventListener('animationend', () => pop.remove());
    $('#field-popups').appendChild(pop);
  },
};

/* =========================================================
   5. 仮の結果画面
   ※ 次回「ザコ戦・魔王戦」に差し替える前提の仮画面。
     ここではパーティ・獲得アイテム・こうげき合計を並べるだけ。
   ========================================================= */
screens.result = {
  enter() {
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
    phase.on($('#btn-to-title'), 'click', () => go('title'));
  },
};

/* =========================================================
   起動
   ========================================================= */
async function boot() {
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
  await Promise.all([...IMG.fieldBgs.map(loadImage), loadImage(IMG.box), loadImage(IMG.reset2), preloadCharaSprites(HERO_NOS)]);
  status.textContent = '';
  startBtn.disabled = false;
  startBtn.addEventListener('click', () => go('hero'));
}

boot();
