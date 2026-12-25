-- 캡처로 보기(서버 함수 snap)의 하루 사용 횟수 — Supabase → SQL Editor 에 붙여넣고 1회 실행.
-- 앱 주소가 공개라서, 암호가 새더라도 API 크레딧이 하루치 넘게 빠지지 않게 막는 표다. 날짜와 횟수만 남고 그림이나 종목은 남지 않는다.
-- 여러 번 실행해도 안전하다. 실행하기 전에는 snap 이 AI 를 부르지 않는다.
create table if not exists public.snap_use (
  dt  date primary key,      -- 한국 날짜
  n   int  not null default 0
);
alter table public.snap_use enable row level security;      -- 정책을 만들지 않는다 = 화면(anon)은 읽지도 쓰지도 못한다

-- 오늘 횟수를 하나 올리고 몇 번째인지 돌려준다. 한도를 다 썼으면 null. 한 문장이라 동시에 눌러도 한도를 넘지 않는다.
create or replace function public.snap_take(day date, cap int) returns int
language sql set search_path = '' as $$
  insert into public.snap_use as u (dt, n) values (day, 1)
  on conflict (dt) do update set n = u.n + 1 where u.n < cap
  returning u.n
$$;
revoke execute on function public.snap_take(date, int) from public, anon, authenticated;
grant execute on function public.snap_take(date, int) to service_role;
grant select, insert, update on public.snap_use to service_role;
