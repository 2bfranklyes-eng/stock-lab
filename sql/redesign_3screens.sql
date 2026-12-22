-- 3개 화면 개편(2026-12-23) — Supabase → SQL Editor 에 붙여넣고 1회 실행.
-- 지우는 것은 없다. 표 하나와 칸 두 개를 더할 뿐이라 여러 번 실행해도 안전하다.
-- 실행 전에도 파이썬·화면은 멈추지 않는다(이력 기록과 중소형주 PER·PBR 만 비어 있다).

-- 1) 구루 조건 통과 이력 — guru_picks 는 매주 통째로 갈아끼워 과거가 안 남는다.
--    "그때 뽑힌 종목이 그 뒤 어땠나"를 재려면 날짜별로 쌓아야 한다. guru.py 가 매주 채운다(주 ~400행).
create table if not exists public.guru_history (
  run_dt  date not null,
  guru    text not null,
  code    text not null,
  market  text,
  name    text,
  rank    int,
  score   double precision,
  close   double precision,        -- 뽑힌 날의 주가 — 뒤에 수익률을 재는 기준
  primary key (run_dt, guru, code)
);
alter table public.guru_history enable row level security;
drop policy if exists "guru_history anon read" on public.guru_history;
create policy "guru_history anon read" on public.guru_history for select to anon using (true);

-- 2) 기업 점수 표에 밸류에이션 두 칸 — 시총 상위 500 밖 종목도 PER·PBR 을 볼 수 있게. fin_score.py 가 채운다.
alter table public.fin_score
  add column if not exists per double precision,     -- 시총 ÷ 최근 4분기 순이익 (적자면 빈칸)
  add column if not exists pbr double precision;     -- 시총 ÷ 자본 (자본잠식이면 빈칸)
