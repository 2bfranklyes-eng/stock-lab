# env.py — 「환경」 화면의 숫자를 한 곳에서 계산 → price_daily (코드 env_* · br_*)
#
#   종합점수 = (유동성 L + (100 − 물가 I) + 실탄 F) ÷ 3     … 높을수록 주식에 유리한 배경
#   순위    = 그 점수가 '자기 자신의 지난 3년(756거래일)' 가운데 몇 % 자리인가(0~100)
#   판정    = 순위 70 이상 유리 · 30 이하 불리 · 그 사이 중간
#   쏠림    = 최근 20거래일에 오른 종목의 비율 · 가운데 종목(중앙값)의 수익률
#
# 왜 순위인가 — 점수의 절대 수준은 시대마다 옮겨 다녀 '60점 이상이면 유리' 같은 고정선은 기간을 나누면 무너졌다.
# 왜 파이썬에서 — 예전엔 브라우저가 표 다섯 개를 받아 매번 다시 계산했다. 점수가 하나로 정해졌으니(비율 조절 없앰)
#   한 번 계산해 저장하고 화면은 읽기만 한다.
# 왜 price_daily 인가 — (market, dt, code, close) 구조가 맞고 공개 읽기 권한이 이미 있다. prices.py 는 자기 코드만 바꾼다.
#
# 미래 참조 막기: 실탄은 공표일부터 쓴다(한국 월간 = 다다음 달 15일, 미국 주간 = 이틀 뒤).
#
# 실행:  python env.py              → 점수 전체 다시 계산 + 쏠림 최근 며칠
#        python env.py --breadth-all → 쏠림을 2024년 말부터 전부 다시(처음 한 번)
#        python env.py --dry         → 적재 없이 출력
import argparse
import os
import sys
from datetime import date, timedelta

import numpy as np
import pandas as pd
from dotenv import load_dotenv
from supabase import create_client

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

load_dotenv()
sb = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_KEY"])

WIN, MINP = 756, 250          # 순위를 매기는 창(3년)과 최소 표본(1년)
BR_H = 20                     # 쏠림을 재는 기간(거래일)
BR_MIN = 1000                 # 이보다 적은 종목으로 잰 날은 '시장 전체'라 부를 수 없다(2024년 말 이전)
BR_FROM = "2024-11-01"
INDEX = {"US": "us_index", "KR": "kr_index"}


def page(table, cols, order, build=lambda q: q):
    rows, off = [], 0
    while True:
        q = build(sb.table(table).select(cols))
        for o in order:
            q = q.order(o)
        d = q.range(off, off + 999).execute().data
        rows += d
        off += 1000
        if len(d) < 1000:
            return rows


def series(table, col, market, code=None):
    d = page(table, f"dt,{col}", ["dt"],
             lambda q: q.eq("market", market).eq("code", code) if code else q.eq("market", market))
    s = pd.Series({pd.Timestamp(x["dt"]): x[col] for x in d}, dtype="float64")
    return s.dropna().sort_index()


def known(market, s):
    """실탄: 데이터가 가리키는 날짜 → 실제로 알려지는 날짜(fuel_backtest.py known_dt 와 같은 규칙)."""
    if market == "KR":
        idx = [(d + pd.DateOffset(months=2)).replace(day=15) for d in s.index]
    else:
        idx = [d + pd.Timedelta(days=2) for d in s.index]
    return pd.Series(s.values, index=pd.DatetimeIndex(idx))


def rank(s):
    """그날까지의 지난 WIN 일 가운데 오늘보다 낮은 날의 비율(%)."""
    return s.rolling(WIN + 1, min_periods=MINP + 1).apply(lambda x: (x[:-1] < x[-1]).mean() * 100, raw=True)


def score(market):
    days = series("indicator_raw", "value", market, INDEX[market]).index
    ff = lambda s, n: s.reindex(days, method="ffill", tolerance=pd.Timedelta(days=n))
    L = ff(series("liquidity_daily", "l_score", market), 10)
    I = 100 - ff(series("inflation_daily", "i_score", market), 10)
    F = ff(known(market, series("fuel_index", "f_score", market)), 75 if market == "KR" else 21)
    d = pd.DataFrame({"env_l": L, "env_i": I, "env_f": F}).dropna()
    d["env_mix"] = d[["env_l", "env_i", "env_f"]].mean(axis=1)
    d["env_rank"] = rank(d["env_mix"])
    if market == "KR":
        d["env_rank_alt"] = rank(alt_mix(d))
    return d


def alt_mix(d):
    """흔들림 확인용 — 물가를 1년이 아니라 유동성처럼 3년 창으로 재면 순위가 어디인가.
    창 길이에 정답은 없다. 두 값이 다른 판정을 내면 화면이 '판정이 약하다'고 말한다."""
    import inflation as inf
    w = pd.DataFrame(inf.fetch_codes(inf.NEEDED))
    w["dt"] = pd.to_datetime(w["dt"])
    w = w.drop_duplicates(["dt", "code"]).pivot(index="dt", columns="code", values="value").sort_index()
    old = inf.pct_rank
    inf.pct_rank = lambda s, win=WIN: s.rolling(win, min_periods=252).apply(
        lambda x: (x[:-1] < x[-1]).mean() * 100, raw=True)
    try:
        i3 = 100 - inf.compute(w, "KR")["i_score"]
    finally:
        inf.pct_rank = old
    i3 = i3.reindex(d.index, method="ffill", tolerance=pd.Timedelta(days=10))
    return (d["env_l"] + i3 + d["env_f"]) / 3


def breadth(full):
    """최근 20거래일에 오른 종목 비율과 가운데 종목의 수익률. 코스피·코스닥 보통주.
    매일 1,700종목 × 전 기간을 읽을 이유는 없어 기본은 최근 며칠만 다시 계산한다."""
    since = BR_FROM if full else (date.today() - timedelta(days=60)).isoformat()
    # 날짜를 끊어 읽는다 — 한 번에 넓게 읽으면 뒤쪽 페이지에서 statement timeout(57014)이 난다
    rows, a = [], pd.Timestamp(since)
    while a <= pd.Timestamp(date.today()):
        b = a + pd.Timedelta(days=6)
        rows += page("stock_daily", "code,dt,close", ["dt", "code"],
                     lambda q: q.gte("dt", a.date().isoformat()).lte("dt", b.date().isoformat()))
        a = b + pd.Timedelta(days=1)
    d = pd.DataFrame(rows)
    d = d[d["code"].str.fullmatch(r"\d{5}0")]                # 보통주(우선주는 끝자리가 0이 아니다), 지수 행 제외
    px = d.assign(dt=pd.to_datetime(d["dt"]), close=d["close"].astype(float)) \
          .pivot_table(index="dt", columns="code", values="close").sort_index()
    for e in page("stock_adj", "code,dt,ratio", ["code", "dt"], lambda q: q.gte("dt", since)):
        if e["code"] in px and float(e["ratio"]) > 0:        # 분할·증자 — 이전 가격을 같은 기준으로
            px.loc[px.index < pd.Timestamp(e["dt"]), e["code"]] *= float(e["ratio"])
    r = (px / px.shift(BR_H) - 1) * 100
    n = r.notna().sum(axis=1)
    out = pd.DataFrame({"br_up": (r > 0).sum(axis=1) / n.where(n > 0) * 100, "br_med": r.median(axis=1), "br_n": n})
    return out[out["br_n"] >= BR_MIN]


def save(market, df, replace):
    """replace=True 면 그 코드들을 통째로 갈아 끼운다. 아니면 겹치는 날만 덮어쓴다."""
    recs = [{"market": market, "dt": d.strftime("%Y-%m-%d"), "code": c, "close": round(float(v), 2)}
            for c in df.columns for d, v in df[c].dropna().items()]
    if not recs:
        print(f"[{market}] 저장할 값이 없음 — 기존 값을 그대로 둠")
        return
    if replace:
        sb.table("price_daily").delete().eq("market", market).in_("code", list(df.columns)).execute()
    for i in range(0, len(recs), 1000):
        sb.table("price_daily").upsert(recs[i:i + 1000], on_conflict="market,dt,code").execute()
    print(f"[{market}] {', '.join(df.columns)}: {len(recs):,}행")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--breadth-all", action="store_true")
    a = ap.parse_args()
    for m in ("KR", "US"):
        d = score(m)
        print(f"[{m}] {d.index[0].date()} ~ {d.index[-1].date()} {len(d):,}일")
        print(d.tail(3).round(1).to_string())
        if not a.dry:
            save(m, d, True)
    b = breadth(a.breadth_all)
    print(b.tail(3).round(1).to_string())
    if not a.dry:
        save("KR", b[["br_up", "br_med"]], a.breadth_all)


if __name__ == "__main__":
    main()
