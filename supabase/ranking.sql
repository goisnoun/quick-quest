-- =========================================================
-- クイッククエスト：スコアランキング（Supabase / PostgreSQL）
-- Supabase の「SQL Editor」に まるごと貼って「Run」する。何度 実行しても よい（作り直しになる）。
--
-- しくみ
--   ・スコアの表（qq_scores）は 直接 読み書きできない（RLS を有効にして ポリシーを作らない）。
--   ・ゲームは 下の3つの関数だけを 呼ぶ（公開キー＝anon で 実行できるのは この3つだけ）。
--       qq_submit_score … 登録（なまえ・範囲・プレイ時間・回数を サーバーで チェック）
--       qq_top_scores   … 上位を取得（ひとり1件＝その人のいちばん良い記録。今週／全期間）
--       qq_delete_mine  … 自分の記録を ぜんぶ消す（端末に保存した 合言葉で）
--   ・なまえは「ゆうしゃ＋数字4けた」だけ（自由入力なし）。
--   ・「今週」は 日本時間の 月曜 0:00 から。
-- =========================================================

-- digest()（SHA-256）を使う。Supabase では pgcrypto は extensions スキーマに 最初から入っている
create extension if not exists pgcrypto with schema extensions;

-- ---------- スコアの表 ----------
create table if not exists public.qq_scores (
  id           bigint generated always as identity primary key,
  mode         text        not null check (mode in ('clear', 'damage')),   -- clear：クリアスコア／damage：まおうダメージ
  name         text        not null check (name ~ '^ゆうしゃ[0-9]{4}$'),
  score        integer     not null check (score > 0),
  play_sec     real        not null,
  start_level  integer     not null default 1,
  secret_hash  text        not null,                                       -- 合言葉の ハッシュ（合言葉そのものは 保存しない）
  created_at   timestamptz not null default now()
);
create index if not exists qq_scores_mode_score on public.qq_scores (mode, score desc);
create index if not exists qq_scores_mode_created on public.qq_scores (mode, created_at desc);
create index if not exists qq_scores_secret on public.qq_scores (secret_hash, created_at desc);

-- 直接の読み書きは 禁止（ポリシーを作らない＝anon からは 何も見えない・書けない）
alter table public.qq_scores enable row level security;
revoke all on public.qq_scores from anon, authenticated;

-- ---------- 調整値（ここを変えて 再実行すれば 反映される） ----------
create or replace function public.qq_limits()
returns table (max_clear integer, max_damage integer, min_play_sec real, max_play_sec real,
               cooldown_sec integer, daily_max integer)
language sql immutable as $$
  select 500000,      -- クリアスコアの上限
         2000000,     -- まおうダメージの上限
         20::real,    -- プレイ時間の下限（秒）
         600::real,   -- プレイ時間の上限（秒）
         20,          -- 同じ端末からの 連続登録の間隔（秒）
         50;          -- 同じ端末からの 1日の登録回数
$$;

-- 今週の はじまり（日本時間の 月曜 0:00）
create or replace function public.qq_week_start()
returns timestamptz language sql stable as $$
  select date_trunc('week', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo';
$$;

-- ---------- 登録 ----------
-- 返り値：{ ok: true, id（この記録の番号。端末に保存して 自分の行を見つける）, rank_all, rank_week } ／ { ok: false, error: 'なにが だめか' }
create or replace function public.qq_submit_score(
  p_mode text, p_name text, p_score integer, p_play_sec real, p_start_level integer, p_secret text)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  lim record;
  h text;
  best integer;
  r_all integer;
  r_week integer;
  new_id bigint;
begin
  select * into lim from qq_limits();
  if p_mode not in ('clear', 'damage') then return jsonb_build_object('ok', false, 'error', 'mode'); end if;
  if p_name is null or p_name !~ '^ゆうしゃ[0-9]{4}$' then return jsonb_build_object('ok', false, 'error', 'name'); end if;
  if p_secret is null or length(p_secret) < 32 or length(p_secret) > 64 then return jsonb_build_object('ok', false, 'error', 'secret'); end if;
  if p_score is null or p_score <= 0
     or (p_mode = 'clear' and p_score > lim.max_clear)
     or (p_mode = 'damage' and p_score > lim.max_damage) then
    return jsonb_build_object('ok', false, 'error', 'score');
  end if;
  if p_play_sec is null or p_play_sec < lim.min_play_sec or p_play_sec > lim.max_play_sec then
    return jsonb_build_object('ok', false, 'error', 'time');
  end if;

  h := encode(digest(p_secret, 'sha256'), 'hex');
  if exists (select 1 from qq_scores where secret_hash = h and created_at > now() - make_interval(secs => lim.cooldown_sec)) then
    return jsonb_build_object('ok', false, 'error', 'cooldown');
  end if;
  if (select count(*) from qq_scores where secret_hash = h and created_at > now() - interval '1 day') >= lim.daily_max then
    return jsonb_build_object('ok', false, 'error', 'daily');
  end if;

  insert into qq_scores (mode, name, score, play_sec, start_level, secret_hash)
  values (p_mode, p_name, p_score, p_play_sec, greatest(1, coalesce(p_start_level, 1)), h)
  returning id into new_id;

  -- 順位：ひとり1件（その人のいちばん良い記録）で数える。自分の いちばん良い記録の 順位を返す
  select max(score) into best from qq_scores where mode = p_mode and secret_hash = h;
  select count(*) + 1 into r_all from (
    select secret_hash, max(score) s from qq_scores where mode = p_mode group by secret_hash) t
    where t.s > best;
  select max(score) into best from qq_scores where mode = p_mode and secret_hash = h and created_at >= qq_week_start();
  select count(*) + 1 into r_week from (
    select secret_hash, max(score) s from qq_scores where mode = p_mode and created_at >= qq_week_start() group by secret_hash) t
    where t.s > best;
  return jsonb_build_object('ok', true, 'id', new_id, 'rank_all', r_all, 'rank_week', r_week);
end;
$$;

-- ---------- 上位の取得 ----------
-- p_period：'all'（全期間）／'week'（今週）。p_secret を渡すと 自分の行に mine = true が付く。id は その行の記録の番号
drop function if exists public.qq_top_scores(text, text, integer, text);  -- 返す列を変えたときのため いったん消す
create or replace function public.qq_top_scores(p_mode text, p_period text default 'all', p_limit integer default 50, p_secret text default null)
returns table (id bigint, rank bigint, name text, score integer, mine boolean)
language sql stable security definer set search_path = public, extensions as $$
  with best as (
    select distinct on (secret_hash) id, secret_hash, name, score, created_at
    from qq_scores
    where mode = p_mode
      and (p_period <> 'week' or created_at >= qq_week_start())
    order by secret_hash, score desc, created_at asc
  )
  select id, rank() over (order by score desc) as rank, name, score,
         (p_secret is not null and secret_hash = encode(digest(p_secret, 'sha256'), 'hex')) as mine
  from best
  order by score desc, created_at asc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

-- ---------- 自分の記録を消す ----------
create or replace function public.qq_delete_mine(p_secret text)
returns integer
language plpgsql security definer set search_path = public, extensions as $$
declare n integer;
begin
  if p_secret is null or length(p_secret) < 32 then return 0; end if;
  delete from qq_scores where secret_hash = encode(digest(p_secret, 'sha256'), 'hex');
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------- 実行できる人 ----------
revoke all on function public.qq_submit_score(text, text, integer, real, integer, text) from public;
revoke all on function public.qq_top_scores(text, text, integer, text) from public;
revoke all on function public.qq_delete_mine(text) from public;
-- 中で使うだけの関数は 外から呼べないようにする
revoke all on function public.qq_limits() from public, anon, authenticated;
revoke all on function public.qq_week_start() from public, anon, authenticated;
grant execute on function public.qq_submit_score(text, text, integer, real, integer, text) to anon, authenticated;
grant execute on function public.qq_top_scores(text, text, integer, text) to anon, authenticated;
grant execute on function public.qq_delete_mine(text) to anon, authenticated;

-- 管理者メモ：あやしい記録の 確認と削除は Supabase の「Table Editor」で qq_scores を開いて行う。
--   例）select * from qq_scores order by score desc limit 50;
--       delete from qq_scores where id = 123;
