# snap_backtest.py — 「캡처로 보기」에 적는 과거 통계 → web/src/snapStats.json (로컬 전용)
#
# 표본과 '크게 잃음'의 뜻은 check_backtest.py 와 같다(그때 산 뒤 6개월에 20% 넘게 떨어져 있는 것).
# same 은 같은 때·같은 신호 수인 종목끼리만 견준 차이다. 이게 작으면 그 칸은 이미 있는 위험 신호와 겹친다는 뜻이라 신호로 올리지 않는다.
# gap 은 화면에 적는 값이다. same 이 2 넘게 벌어졌고 그 차이가 때마다 고르면(|t| ≥ 2) 반올림한 값, 아니면 0(뚜렷한 차이 없음).
#   · pos 1년 범위의 자리, r3·r12 최근 석 달·1년 수익률: 상장폐지까지 든 월별 자료, 월말 종가로
#   · trade 하루 거래대금 ÷ 앞선 20거래일 평균, day 그날 등락: 일별 자료는 지금 남아 있는 종목뿐이라 잃은 비율이 실제보다 낮게 나온다
#   · none 차트 모양: 재 봤더니 위험을 가려내지 못한 것(2026-12-25). 화면은 '이 모양만으로는 알 수 없다'고 말할 때만 쓴다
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
POS = [.25, .5, .75]                 # 자리를 넷으로 나누는 선
R3, R12 = [-.2, 0, .2, .5], [-.4, -.2, 0, .5, 1]      # 석 달·1년 수익률을 나누는 선
DAY = [-.1, -.05, .05, .1]           # 그날 등락을 나누는 선
BUSY = 3                             # 평소의 몇 배부터 '몰린 날'로 보나


def cut(x, at):
    return pd.Series(np.searchsorted(at, x, side="right"), x.index)


def part(D, when, group, **more):
    """무리마다 크게 잃은 비율(loss)과, 같은 때·같은 신호 수끼리 견준 차이(same·gap). 여섯 달이 겹치는 표본이라 t 는 그만큼 늦춰서 잰다."""
    y = (D["f6"] < -.2) * 100.
    rest = y - y.groupby([D[when], D["n"].clip(upper=3)]).transform("mean")
    day = (lambda i: f"{(i - 1) // 12}-{(i - 1) % 12 + 1:02d}") if when == "i" else (lambda t: str(t.date())[:7])
    q = []
    for g in range(int(group.max()) + 1):
        m = group == g
        r = rest[m].groupby(D[when]).mean()
        s, t = float(r.mean()), B.nw_t(r, B.H if when == "i" else 26) or 0
        q.append({"n": int(m.sum()), "loss": round(float(y[m].mean())), "same": round(s, 1), "gap": round(s) if min(abs(s), abs(t)) >= 2 else 0})
    return {"from": day(D[when].min()), "to": day(D[when].max()), **more, "all": round(float(y.mean())), "q": q}


def main():
    lr, cap, tv, vol, ok = B.monthly(False)
    by = lambda s: s.groupby(s.index.year * 12 + s.index.month).last()
    P = B.panel(lr, cap, tv, vol, ok, by(B.series("env_rank")), np.log(by(B.series("kr_index"))).diff().reindex(lr.index))
    P = P[P["n"].notna()]
    R, shape = {"made": date.today().isoformat()}, []

    # ── 월별 ──
    c = np.exp(lr.fillna(0).cumsum().where(lr.notna()))
    at = lambda n: (lambda lo, hi: (c - lo) / (hi - lo).where(hi > lo))(c.rolling(n + 1, min_periods=n + 1).min(), c.rolling(n + 1, min_periods=n + 1).max())
    ma = c.rolling(12, min_periods=12).mean()
    for k, x, line in (("pos", at(12), POS), ("r3", B.past(lr, 3), R3), ("r12", B.past(lr, 12), R12),
                       ("월봉이 12개월 평균선 위인지 아래인지", c / ma - 1, [0]), ("3년 범위의 어디쯤인지", at(36), POS)):
        D = P.merge(x.stack(future_stack=True).rename("x").rename_axis(["i", "code"]).reset_index(), on=["i", "code"]).dropna(subset=["x", "f6"])
        r = part(D, "i", cut(D["x"], line), cut=line)
        if k in ("pos", "r3", "r12"):
            R[k] = r
        else:
            shape.append((k, r))

    # ── 일별 ──
    d = pd.read_pickle(B.CACHE)
    pv = lambda k: d.pivot(index="dt", columns="code", values=k).astype(float).sort_index()
    C, T, H = check.adjust(pv("close"), check.adj_events("2021-08-01")), pv("tval"), check.M6
    f6 = (C.shift(-H) / C - 1).where((np.log(C / C.shift(1)).abs() > .45)[::-1].rolling(H, min_periods=1).max()[::-1].shift(-1) == 0)      # 보정이 빠진 분할로 보이는 구간은 뺀다
    can = (pv("mktcap") >= check.MIN_CAP) & (T.rolling(20, min_periods=10).mean() >= check.MIN_TVAL)
    a, b, z = (C.rolling(n, min_periods=n).mean() for n in (20, 60, 120))
    row = (1. + ((C > a) & (a > b) & (b > z)) - ((C < a) & (a < b) & (b < z))).where(z.notna())
    turn = (a > b).astype(float).where(b.notna()).diff()
    turn = (lambda up, dn: (1. + up - dn).where(z.notna()))(turn.eq(1).rolling(20).max(), turn.eq(-1).rolling(20).max())
    for k, x, line, more in (("trade", T / T.shift(1).rolling(20, min_periods=10).mean(), [BUSY], {"x": BUSY}), ("day", C / C.shift(1) - 1, DAY, {"cut": DAY}),
                             ("20·60·120일 평균선이 정배열인지 역배열인지", row, [.5, 1.5], {}), ("최근 한 달 안에 골든크로스나 데드크로스가 있었는지", turn, [.5, 1.5], {})):
        X = pd.concat({n: v.where(can).iloc[np.arange(21, len(C) - H, 5)].stack(future_stack=True) for n, v in (("f6", f6), ("x", x))}, axis=1).dropna().reset_index()      # 닷새에 한 번씩
        X["i"] = X["dt"].dt.year * 12 + X["dt"].dt.month - 1              # 신호 수는 전달 말 것 — 그날 알 수 있던 값
        X = X.merge(P[["i", "code", "n"]], on=["i", "code"])
        r = part(X, "dt", cut(X["x"], line), stocks=int(X["code"].nunique()), **more)
        if k in ("trade", "day"):
            R[k] = r
        else:
            shape.append((k, r))

    R["none"] = [{"name": k, "max": max(abs(x["same"]) for x in r["q"])} for k, r in shape if not any(x["gap"] for x in r["q"])]
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(R, f, ensure_ascii=False, indent=1)
    print(json.dumps(R, ensure_ascii=False, indent=1))
    for k, r in shape:
        print(k, r["q"])
        if any(x["gap"] for x in r["q"]):
            print("⚠️ 이 모양은 이제 차이가 있다 — '가려내지 못한 것'에서 뺐다. 화면에 과거 비율을 붙일지 볼 것")


if __name__ == "__main__":
    main()
