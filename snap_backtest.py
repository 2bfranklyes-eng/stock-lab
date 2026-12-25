# snap_backtest.py — 「캡처로 보기」의 두 칸(1년 범위의 자리 · 오늘 거래)에 적는 과거 통계 → web/src/snapStats.json (로컬 전용)
#
# 표본과 '크게 잃음'의 뜻은 check_backtest.py 와 같다(그때 산 뒤 6개월에 20% 넘게 떨어져 있는 것).
# same 은 같은 때·같은 신호 수인 종목끼리만 견준 차이다. 이게 작으면 그 칸은 이미 있는 위험 신호와 겹친다는 뜻이라 신호로 올리지 않는다.
#   · 자리: 상장폐지까지 든 월별 자료. 열두 달 전 말부터 그달 말까지 종가의 최저~최고 사이
#   · 거래: 하루 거래대금 ÷ 앞선 20거래일 평균. 일별 자료는 지금 남아 있는 종목뿐이라 잃은 비율이 실제보다 낮게 나온다
#
# 실행:  python snap_backtest.py      (check_backtest.py 를 한 번 돌려 .cache 가 있어야 한다. 1분)
import json
import os
from datetime import date

import numpy as np
import pandas as pd

import check
import check_backtest as B

OUT = os.path.join(B.ROOT, "web", "src", "snapStats.json")
CUT = [.25, .5, .75]                 # 자리를 넷으로 나누는 선
BUSY = 3                             # 평소의 몇 배부터 '몰린 날'로 보나


def summary(D, when, group):
    """무리마다 크게 잃은 비율(loss)과, 같은 때·같은 신호 수끼리 견준 차이(same)."""
    y = (D["f6"] < -.2) * 100.
    rest = y - y.groupby([D[when], D["n"].clip(upper=3)]).transform("mean")
    f = lambda m: {"n": int(m.sum()), "loss": round(float(y[m].mean())), "same": round(float(rest[m].groupby(D[when]).mean().mean()), 1)}
    return [f(group == g) for g in range(int(group.max()) + 1)]


def main():
    lr, cap, tv, vol, ok = B.monthly(False)
    by = lambda s: s.groupby(s.index.year * 12 + s.index.month).last()
    P = B.panel(lr, cap, tv, vol, ok, by(B.series("env_rank")), np.log(by(B.series("kr_index"))).diff().reindex(lr.index))
    P = P[P["n"].notna()]

    c = np.exp(lr.fillna(0).cumsum().where(lr.notna()))
    lo, hi = c.rolling(13, min_periods=13).min(), c.rolling(13, min_periods=13).max()
    pos = ((c - lo) / (hi - lo).where(hi > lo)).stack(future_stack=True).rename("pos").rename_axis(["i", "code"]).reset_index()
    D = P.merge(pos, on=["i", "code"]).dropna(subset=["pos", "f6"])
    ym = lambda i: f"{(i - 1) // 12}-{(i - 1) % 12 + 1:02d}"
    R = {"made": date.today().isoformat(), "pos": {"from": ym(D["i"].min()), "to": ym(D["i"].max()), "all": round(float((D["f6"] < -.2).mean() * 100)),
                                                 "cut": CUT, "q": summary(D, "i", pd.Series(np.searchsorted(CUT, D["pos"], side="right"), D.index))}}

    d = pd.read_pickle(B.CACHE)
    pv = lambda k: d.pivot(index="dt", columns="code", values=k).astype(float).sort_index()
    C, T, H = check.adjust(pv("close"), check.adj_events("2021-08-01")), pv("tval"), check.M6
    f6 = (C.shift(-H) / C - 1).where((np.log(C / C.shift(1)).abs() > .45)[::-1].rolling(H, min_periods=1).max()[::-1].shift(-1) == 0)      # 보정이 빠진 분할로 보이는 구간은 뺀다
    can = (pv("mktcap") >= check.MIN_CAP) & (T.rolling(20, min_periods=10).mean() >= check.MIN_TVAL)
    mult = T / T.shift(1).rolling(20, min_periods=10).mean()
    at = np.arange(21, len(C) - H, 5)                                     # 닷새에 한 번씩
    X = pd.concat({k: v.where(can).iloc[at].stack(future_stack=True) for k, v in (("f6", f6), ("mult", mult))}, axis=1).dropna().reset_index()
    X["i"] = X["dt"].dt.year * 12 + X["dt"].dt.month - 1                  # 신호 수는 전달 말 것 — 그날 알 수 있던 값
    X = X.merge(P[["i", "code", "n"]], on=["i", "code"])
    day = lambda t: str(t.date())[:7]
    R["trade"] = {"from": day(X["dt"].min()), "to": day(X["dt"].max()), "stocks": int(X["code"].nunique()), "x": BUSY,
                  "q": summary(X, "dt", (X["mult"] >= BUSY).astype(int))}
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(R, f, ensure_ascii=False, indent=1)
    print(json.dumps(R, ensure_ascii=False, indent=1))
    if max(abs(x["same"]) for x in R["pos"]["q"]) >= 5:
        print("⚠️ 자리에 따른 차이가 커졌다 — 화면 글 '자리만 보고 가려내기는 어려워요'(web/src/snapCalc.js)를 고칠 것")


if __name__ == "__main__":
    main()
