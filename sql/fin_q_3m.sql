-- fin_q 에 '보고서에 적힌 3개월 값' 칸을 더하고, fin_q3m 뷰가 그 값을 먼저 쓰게 한다 (2026-12-29)
--
-- 왜: 누적끼리 빼서 3개월 값을 만들면 회사가 해 중간에 기준을 바꾼 분기가 틀린다. 한화시스템 2026년 3분기는
--     필리조선소를 뺀 9개월 누적에서 필리조선소가 든 6개월 누적을 빼서 영업이익이 991억이 아니라 1,645억으로 나왔다.
--     연결↔별도가 한 분기만 바뀌어도 빈칸이 돼 점수가 옛 분기에 멈췄다(SFA넥셀).
--     반기·3분기 보고서는 손익의 3개월 값을 따로 적으므로, 있으면 그 값을 쓰고 없을 때만 예전처럼 뺀다.
-- ▶ Supabase → SQL Editor 에 통째로 붙여넣고 1회 실행. 있던 값은 바뀌지 않는다. 새 칸은 비어 있다가 다음 fin_hist.py 가 채운다.
--   biz_check.sql 의 표·뷰 부분과 같다.
alter table public.fin_q
  add column if not exists revenue_3m    double precision,
  add column if not exists op_income_3m  double precision,
  add column if not exists net_income_3m double precision;

create or replace view public.fin_q3m with (security_invoker = on) as
with x as (
  select f.*,
         extract(month from f.fiscal_q)::int / 3 as qn,
         lag(f.fiscal_q)       over w as p_q,
         lag(f.fs_div)         over w as p_div,
         lag(f.revenue_ytd)    over w as p_rev,
         lag(f.op_income_ytd)  over w as p_op,
         lag(f.net_income_ytd) over w as p_net,
         lag(f.ocf_ytd)        over w as p_ocf,
         lag(f.capex_ytd)      over w as p_capex,
         lag(f.interest_ytd)   over w as p_int
  from public.fin_q f
  window w as (partition by f.code, f.bsns_year order by f.fiscal_q)
), y as (
  select x.*,
         (x.qn = 1) as first_q,
         (x.p_q = (date_trunc('quarter', x.fiscal_q::timestamp) - interval '1 day')::date
          and x.p_div = x.fs_div) as chain_ok
  from x
)
select code, fiscal_q, bsns_year, qn, reprt, fs_div, rcept_no, rcept_dt,
       -- 손익은 보고서에 적힌 3개월 값이 먼저다. 없을 때(4분기, 칸을 잘못 적은 보고서)만 누적을 뺀다.
       -- 매출은 음수가 될 수 없다. 뺀 값이 음수면 회사가 과거를 다시 작성한 것(중단사업 재분류 등 — 이번 보고서는
       -- 계속사업만, 직전 분기 누적은 옛 기준) → 틀린 값이라 비운다(2026-10-17 검토: 실측 16건, 최대 −7.4조)
       case when first_q then revenue_ytd    when revenue_3m    is not null then revenue_3m
            when chain_ok and revenue_ytd >= p_rev then revenue_ytd - p_rev end as revenue,
       case when first_q then op_income_ytd  when op_income_3m  is not null then op_income_3m
            when chain_ok then op_income_ytd  - p_op    end as op_income,
       case when first_q then net_income_ytd when net_income_3m is not null then net_income_3m
            when chain_ok then net_income_ytd - p_net   end as net_income,
       case when first_q then ocf_ytd        when chain_ok then ocf_ytd        - p_ocf   end as ocf,
       case when first_q then capex_ytd      when chain_ok then capex_ytd      - p_capex end as capex,
       case when first_q then interest_ytd   when chain_ok then interest_ytd   - p_int   end as interest,
       assets, liabilities, equity, cur_assets, cur_liabilities, ppe, cash, receivables, inventory
from y;
