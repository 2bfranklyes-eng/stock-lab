# check_backtest.py — 「사기 전 점검」·「산 뒤 점검」에 적는 과거 통계를 다시 잰다 → web/src/checkStats.json (로컬 전용)
#
# 화면의 숫자는 전부 여기서 나온다. 기준(check.py)을 바꾸면 이걸 다시 돌려 숫자도 같이 바꾼다.
#
# 미래 참조·생존 편향을 막는 장치
#   · 종목: 그달 실제로 상장돼 있던 보통주 전부(pit_monthly, 상장폐지 포함) 가운데 시총 500억·하루 거래 5억 이상, 금융업 제외
#   · 재무: 그달 말까지 공시된(rcept_dt) 보고서만
#   · 신호·무리: check.py 의 함수를 그대로 쓴다
#   · 결과: 그달 말 종가에 사서 6개월 뒤. '크게 잃음' = 그때 20% 넘게 떨어져 있는 것
# 한계 — 화면에도 적는다
#   · 여섯 달이 겹치는 표본이라 '몇 만 건'이어도 서로 다른 시기는 훨씬 적다. t 는 달끼리 비교한 차이의 Newey-West 값
#   · 산 뒤 여섯 달 안에 사라진 종목(0.2%)은 결과가 없어 빠지고, 거래정지된 종목은 멈춘 값으로 잡힌다. 못 돌아온 것을
#     모두 -100% 로 쳐도 칸마다 0.6개↓ 만 바뀐다(2026-12-24 확인) → 그대로 둔다
#   · 무리는 월별 수익률 36개월로 만든다. 화면은 하루 수익률 1년으로 만든다 — 일별 자료가 옛날 것은 없어서다
#
# 실행:  python check_backtest.py            (처음엔 90만 행을 받아 10분쯤, 다음부터는 .cache 를 써서 1분)
#        python check_backtest.py --refresh  (받아 둔 것을 버리고 다시)
import argparse
import json
import os
import sys
from datetime import date

import numpy as np
import pandas as pd

import archive
import check
import factor
import score_backtest as SB
from env import page

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "web", "src", "checkStats.json")
CACHE = os.path.join(ROOT, ".cache", "stock_daily.pkl")
START = 2018 * 12 + 4                # 4분기 합 영업이익을 1년 전과 견줄 수 있는 첫 달
H = 6
LATE_GAP, LATE_DAYS = 0.20, 21       # 산 뒤 첫 달(21거래일) 안에 코스피보다 20%p 넘게 뒤처졌나
LINE = 0.10                          # 산 값에서 10% 빠진 선
# 화면(web/src/Check.jsx)은 기준을 따로 적지 않고 이걸 읽는다 — 숫자와 기준이 어긋나지 않게
RULE = {"up6": check.UP6, "up1": check.UP1, "vol": check.VOL_TOP, "turn": check.TURN_TOP, "dil": check.DIL,
        "lo": check.MONEY_LO, "hi": check.MONEY_HI, "gap": LATE_GAP, "days": LATE_DAYS, "line": LINE}
TIERS = (("good", "유리"), ("mid", "중간"), ("bad", "불리"))
NOFIN = ("financial", "fin_holding", "non_dec_fy")


def nw_t(x, lag):
    """겹치는 표본의 평균이 0과 다른가 — Newey-West t."""
    x = np.asarray(x, float)
    x = x[~np.isnan(x)]
    n = len(x)
    if n < 8:
        return None
    e = x - x.mean()
    v = (e @ e) / n + sum(2 * (1 - k / (lag + 1)) * (e[k:] @ e[:-k]) / n for k in range(1, lag + 1))
    return round(float(x.mean() / np.sqrt(v / n)), 1) if v > 0 else None


def tier(e):
    return np.where(e >= 70, "good", np.where(e <= 30, "bad", "mid"))


# ── 자료 ──
def monthly(refresh):
    """pit_monthly → 달(년*12+월) × 종목 표. 월말 종가는 수정주가가 아니라서 분할·무상증자를 되돌려야 한다.
    2021-09 부터는 거래소 기준가로 잡은 사건(stock_adj)을 그대로 쓰고, 그 전은 규칙으로 잡는다 — 주식 수가 1.8배↑ 바뀌었는데
    주가와 시총 중 시총이 덜 움직였으면 분할로 보고, 큰 하락 1~2달 뒤에 주식 수가 그만큼 늘었으면 무상증자로 본다(권리락이 먼저,
    새 주식 상장이 한 달쯤 뒤). 문턱은 사건 자료가 있는 2021-09~2026-11 에서 오류가 가장 적은 값이다(10% 넘게 틀린 달 409 → 199 / 88,000)."""
    raw = factor.load_panel(refresh)
    raw = raw.assign(i=raw["ym"].dt.year * 12 + raw["ym"].dt.month)
    raw = raw[(raw["n_days"] >= 10) & (raw["close"] > 0) & raw["market"].isin(["KOSPI", "KOSDAQ"]) & raw["code"].str.endswith("0")]
    ix = range(raw["i"].min(), raw["i"].max() + 1)
    px, sh, cap, tv, vol = (raw.pivot(index="i", columns="code", values=c).reindex(ix) for c in ("close", "shares", "mktcap", "tval_avg", "vol"))
    lp, k = np.log(px / px.shift(1)), np.log(sh / sh.shift(1))
    T = np.log(1.8)
    lr = lp.where(~((k.abs() > T) & ((lp + k).abs() < lp.abs())), lp + k)
    done = pd.DataFrame(False, index=lr.index, columns=lr.columns)
    for g in (1, 2):
        kk = k.shift(-g).where(k.shift(-g) > T)
        calm = lp.shift(-g).abs() < (lp.shift(-g) + kk).abs()             # 상장된 달에는 주가가 안 빠졌다
        hit = (lr < -.2) & calm & ((lr + kk).abs() < lr.abs()) & ((lr + kk).abs() < .5) & ~done
        lr, done = lr.where(~hit, lr + kk), done | hit
    e = check.adj_events("2021-08-01")
    e = np.log(e["ratio"].astype(float)).groupby([e["dt"].dt.year * 12 + e["dt"].dt.month, e["code"]]).sum().unstack()
    exact = lp - e.reindex(index=lr.index, columns=lr.columns).fillna(0)
    lr = exact.where(pd.Series(lr.index >= 2021 * 12 + 9, index=lr.index), lr, axis=0)
    return lr, cap, tv, vol, (tv >= check.MIN_TVAL) & (cap >= check.MIN_CAP)


def filed_op():
    """(종목, 공시일) → 그때 알 수 있던 4분기 영업이익 합."""
    a = pd.read_csv(archive._ensure_local("fin_archive.csv.gz"), dtype={"code": str, "fiscal_q": str, "reprt": str, "fs_div": str, "rcept_dt": str})
    b = pd.DataFrame(page("fin_q", ",".join(SB.COLS), ["code", "fiscal_q"]), columns=SB.COLS)
    q = pd.concat([a.reindex(columns=SB.COLS), b], ignore_index=True).drop_duplicates(["code", "fiscal_q"], keep="last")
    q = q[q["rcept_dt"].notna()].copy()
    q["qn"] = q["fiscal_q"].str[5:7].astype(int) // 3
    q["qi"] = q["bsns_year"].astype(int) * 4 + q["qn"]
    for c in SB.COLS[6:]:
        q[c] = pd.to_numeric(q[c], errors="coerce")
    q = SB.to_3m(q)
    t = q.pivot(index="qi", columns="code", values="op_income")
    t = t.reindex(range(t.index.min(), t.index.max() + 1)).rolling(4, min_periods=4).sum()
    q["op"] = [t.at[i, c] for i, c in zip(q["qi"], q["code"])]
    q["rcept_dt"] = pd.to_datetime(q["rcept_dt"]).astype("datetime64[ns]")
    q = q.sort_values(["code", "rcept_dt", "qi"])
    return q.loc[q["qi"] == q.groupby("code")["qi"].cummax(), ["code", "qi", "rcept_dt", "op"]]   # 늦게 다시 낸 옛 보고서는 무시


def series(code):
    d = page("price_daily", "dt,close", ["dt"], lambda q: q.eq("market", "KR").eq("code", code))
    return pd.Series({pd.Timestamp(x["dt"]): float(x["close"]) for x in d}).sort_index()


def fwd(lr, a, b):
    """a개월 뒤부터 b개월 뒤까지의 수익률. 한 달이라도 비면 빈칸."""
    return np.expm1(lr[::-1].rolling(b - a, min_periods=b - a).sum()[::-1].shift(-1 - a))


def past(lr, n):
    return np.expm1(lr.rolling(n, min_periods=n).sum())


def panel(lr, cap, tv, vol, ok, env, kospi):
    """종목-달 한 줄: 신호의 재료 + 그 뒤 결과."""
    grow = lambda n: np.expm1(np.log(cap / cap.shift(n)) - lr.rolling(n, min_periods=n).sum())     # 시총이 주가보다 더 는 만큼 = 새로 찍은 주식
    dil = grow(12)
    dil = dil.where(~(grow(14) < dil), grow(14))                 # 1년 전이 무상증자의 권리락과 상장 사이였던 경우 — check.compute 와 같은 이유
    k1 = np.expm1(kospi.shift(-1))
    w = {"cap": cap, "p6": past(lr, 6), "p1": past(lr, 1), "vol": vol, "turn": tv / cap, "dil": dil, "f6": fwd(lr, 0, H), "f12": fwd(lr, 0, 12),
         "m1": fwd(lr, 0, 1).sub(k1, axis=0), "rest": fwd(lr, 1, 1 + H)}
    # 여섯 달에 나눠 사기: 매달 같은 돈, 첫 달부터 1년 뒤 값
    c = lr.fillna(0).cumsum().where(lr.notna())
    w["split"] = sum(np.exp(c.shift(-12) - c.shift(-k)) for k in range(6)) / 6 - 1
    w["split"] = w["split"].where(w["f12"].notna())
    P = pd.concat({n: x.where(ok).stack(future_stack=True) for n, x in w.items()}, axis=1).dropna(subset=["cap"]).reset_index()
    P.columns = ["i", "code", *w]
    P["end"] = (pd.to_datetime(dict(year=(P["i"] - 1) // 12, month=(P["i"] - 1) % 12 + 1, day=1)) + pd.offsets.MonthEnd(0)).astype("datetime64[ns]")
    P = pd.merge_asof(P.sort_values("end"), filed_op().sort_values("rcept_dt"), left_on="end", right_on="rcept_dt", by="code")
    P.loc[(P["i"] - 1) // 12 * 4 + (P["i"] - 1) % 12 // 3 + 1 - P["qi"] > 3, "op"] = np.nan        # 1년 가까이 묵은 보고서
    kind = {x["code"]: x["fin_kind"] for x in page("dart_corp", "code,fin_kind", ["corp_code"])}
    P = P[~P["code"].map(kind).isin(NOFIN) & (P["i"] >= START)].copy()
    P["env"] = P["i"].map(env)
    P["t"] = np.where(P["env"].notna(), tier(P["env"].fillna(50)), None)
    for k in ("vol", "turn"):
        P[k + "r"] = P.groupby("i")[k].rank(pct=True)
    s = check.signals(P)
    P[list(check.SIG)] = s
    P["n"] = s.sum(axis=1).where(s.notna().all(axis=1))
    return P.reset_index(drop=True)


def money(lr, cap, tv, ok):
    """종목-달마다 무리(월별 수익률 36개월로 고른 10종목)의 거래대금 몫 ÷ 직전 12개월 평균."""
    T = tv.fillna(0)
    T = T.div(T.sum(axis=1), axis=0)
    out = []
    for i in lr.index[36:]:
        U = lr.columns[ok.loc[i]]
        codes, o, _ = check.peers(lr.loc[i - 35:i, U], cap.loc[i] >= check.PEER_CAP, clip=0.5, have=24 / 36)
        S = T.loc[i - 12:i, codes].values
        b = S[:-1][:, o].sum(axis=2).mean(axis=0)
        out.append(pd.DataFrame({"i": i, "code": codes, "x": S[-1][o].sum(axis=1) / np.where(b > 0, b, np.nan)}))
    return pd.concat(out)


# ── 통계 ──
def stat(x, col="f6"):
    """한 무리의 결과: 건수 · 달 수 · 크게 잃은 비율 · 평균 · 가운데 · 오른 비율(%).
    lo·hi 는 크게 잃은 비율이 산 달마다 얼마나 달랐나(10번 중 8번이 드는 범위) — 평균 하나만 보면 어느 달이나 그런 줄 안다."""
    y = x[x[col].notna()]
    v = y[col] * 100
    if not len(v):
        return None
    g = (v < -20).groupby(y["i"]).agg(["mean", "size"])
    g = g.loc[g["size"] >= 15, "mean"] * 100
    r = {"n": int(len(v)), "m": int(y["i"].nunique()), "loss": round(float((v < -20).mean() * 100)), "avg": round(float(v.mean()), 1),
         "med": round(float(v.median()), 1), "up": round(float((v > 0).mean() * 100))}
    return {**r, "lo": round(float(g.quantile(.1))), "hi": round(float(g.quantile(.9)))} if len(g) >= 10 else r


def diff(x, hit, col="f6", lag=H):
    """같은 달끼리 '걸림 − 아님'. 크게 잃은 비율과 평균의 차이와 t."""
    y = x[x[col].notna()]
    h = hit.reindex(y.index)
    g = lambda z: pd.DataFrame({"l": (z[col] < -.2).groupby(z["i"]).mean() * 100, "r": z.groupby("i")[col].mean() * 100, "n": z.groupby("i").size()})
    j = g(y[h == 1]).join(g(y[h == 0]), lsuffix="1", rsuffix="0", how="inner")
    j = j[(j["n1"] >= 5) & (j["n0"] >= 5)]
    a, b = j["l1"] - j["l0"], j["r1"] - j["r0"]
    return {"m": int(len(j)), "dloss": round(float(a.mean()), 1), "tloss": nw_t(a, lag), "davg": round(float(b.mean()), 1), "tavg": nw_t(b, lag)}


def buys(refresh, hold):
    """일별 자료(2021-08~)로 매달 마지막 날에 사 본다 → (날짜들, [(산 날 순번, 종목들의 '산 값 = 1' 경로)]).
    ⚠️ stock_daily 는 지금 시총 기준에 든 종목만 갖고 있어서, 그사이 망하거나 쪼그라든 종목이 빠졌다 — 그냥 들고 간 성적이 실제보다 좋게 나온다."""
    if refresh or not os.path.exists(CACHE):
        os.makedirs(os.path.dirname(CACHE), exist_ok=True)
        check.daily("code,dt,close,tval,mktcap", "2021-08-01", date.today().isoformat()).to_pickle(CACHE)
    d = pd.read_pickle(CACHE)
    pv = lambda c: d.pivot(index="dt", columns="code", values=c).astype(float).sort_index()
    C, K, T = check.adjust(pv("close"), check.adj_events("2021-08-01")), pv("mktcap").values, pv("tval").rolling(20, min_periods=10).mean().values
    V, ym, out = C.values, C.index.to_period("M"), []
    for s in [np.where(ym == m)[0][-1] for m in ym.unique()]:
        if s + hold >= len(ym):
            break
        U = np.where((K[s] >= check.MIN_CAP) & (T[s] >= check.MIN_TVAL) & ~np.isnan(V[s]))[0]
        W = V[s:s + hold + 1, U] / V[s, U]
        with np.errstate(all="ignore"):              # 하루 57% 넘게 움직인 값은 보정이 빠진 분할로 보고 뺀다
            good = ((~np.isnan(W)).mean(axis=0) > .97) & (np.nanmax(np.abs(np.diff(np.log(W), axis=0)), axis=0) < .45)
        out.append((s, pd.DataFrame(W[:, good]).ffill().values))
    return C.index, out


def stop_rule(env, refresh):
    """−10% 선: 산 값에서 10% 빠진 다음 날 종가에 판다. 늘 팔기 / 그날 환경이 불리일 때만 팔기 / 그냥 들고 가기를 6개월 뒤에 견준다."""
    N, rows = check.M6, []
    idx, B = buys(refresh, N)
    e = env.reindex(idx, method="ffill").values
    for s, W in B:
        hit = W <= 1 - LINE
        an, j = hit.any(axis=0), np.arange(W.shape[1])
        f = np.where(an, hit.argmax(axis=0), N)
        rows.append(pd.DataFrame({"i": s, "hit": an, "bad": an & (e[np.minimum(s + f, len(e) - 1)] <= 30),
                                  "hold": W[-1] - 1, "sell": W[np.minimum(f + 1, N), j] - 1}))
    R = pd.concat(rows, ignore_index=True)
    R["always"], R["onlybad"] = R["sell"].where(R["hit"], R["hold"]), R["sell"].where(R["bad"], R["hold"])
    return {"from": str(idx[0].date()), "touch": round(float(R["hit"].mean() * 100)), "sold_bad": round(float(R["bad"].mean() * 100)),
            **{k: stat(R, k) for k in ("hold", "always", "onlybad")}}


def first_month(kospi):
    """산 뒤 21거래일 안에 하루라도 코스피보다 20%p 넘게 뒤처지면 그날 켜진다(화면과 같은 방식). 켜진 날부터 6개월을 본다 —
    안 켜진 종목은 21거래일째부터. 한 시기에 몰려 켜지므로 단순 비율보다 같은 달끼리의 차이(dloss)를 믿을 것."""
    N, rows = check.M6, []
    idx, B = buys(False, LATE_DAYS + N)
    k = kospi.reindex(idx).ffill().values
    for s, W in B:
        gap = W - (k[s:s + LATE_DAYS + N + 1] / k[s])[:, None]
        t = gap[1:LATE_DAYS + 1] <= -LATE_GAP
        an, j = t.any(axis=0), np.arange(W.shape[1])
        f = np.where(an, t.argmax(axis=0) + 1, LATE_DAYS)
        rows.append(pd.DataFrame({"i": s, "hit": an.astype(float), "day": f, "at": W[f, j] - 1, "back": an & (gap[LATE_DAYS] > -LATE_GAP),
                                  "f6": W[f + N, j] / W[f, j] - 1}))
    R = pd.concat(rows, ignore_index=True)
    h = R["hit"] == 1
    return {"from": str(idx[0].date()), "share": round(float(h.mean() * 100)), "day": int(R.loc[h, "day"].median()), "at": round(float(R.loc[h, "at"].median() * 100), 1),
            "hit": stat(R[h]), "no": stat(R[~h]), "back_share": round(float(R.loc[h, "back"].mean() * 100)),
            "back": stat(R[h & R["back"]]), "stay": stat(R[h & ~R["back"]]), **diff(R, R["hit"])}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    a = ap.parse_args()
    lr, cap, tv, vol, ok = monthly(a.refresh)
    e = series("env_rank")
    env = e.groupby(e.index.year * 12 + e.index.month).last()
    k = series("kr_index")
    kospi = np.log(k.groupby(k.index.year * 12 + k.index.month).last()).diff().reindex(lr.index)
    P = panel(lr, cap, tv, vol, ok, env, kospi)
    P = P.merge(money(lr, cap, tv, ok), on=["i", "code"], how="left")
    D = P[P["n"].notna() & P["f6"].notna()]
    ym = lambda i: f"{(i - 1) // 12}-{(i - 1) % 12 + 1:02d}"
    R = {"made": date.today().isoformat(), "rule": RULE, "from": ym(D["i"].min()), "to": ym(D["i"].max()), "stocks": int(D["code"].nunique()), "all": stat(D)}
    c = D["n"].clip(upper=3).astype(int)
    R["count"] = [stat(D[c == j]) for j in range(4)]
    R["count_t"] = diff(D, (D["n"] >= 2).astype(float).where(D["n"] != 1))          # 2개↑ − 0개
    R["sig"] = {s: {"share": round(float(D[s].mean() * 100)), "hit": stat(D[D[s] == 1]), "no": stat(D[D[s] == 0]), **diff(D, D[s])} for s in check.SIG}
    R["env"] = {t: {"all": stat(D[D["t"] == t]), "count": [stat(D[(D["t"] == t) & (c == j)]) for j in range(4)]} for t, _ in TIERS}
    z0 = D[c == 0]                                                       # 신호가 하나도 없던 종목이 가장 많이 잃은 두 달 — 평균이 빗나간 예
    w = z0.groupby("i")["f6"].agg(lambda v: (v < -.2).mean()).nlargest(2)
    R["worst"] = [{"ym": ym(i), "env": round(float(env[i])), "loss": round(float(v * 100))} for i, v in w.items()]
    # 기간을 나눠도 같은 방향인가. env 는 신호 0개인 종목의 유리·중간·불리, count 는 신호 0·1·2·3개↑ (100개 중 크게 잃은 수)
    R["period"] = []
    for a0, b0 in ((2018, 2019), (2020, 2022), (2023, 2024), (2025, 2026)):
        in_ = ((D["i"] - 1) // 12).between(a0, b0)
        g = lambda m: (lambda v: v if v and v["m"] >= 3 else None)(stat(D[in_ & m]))
        R["period"].append({"y": f"{a0}~{b0 % 100}", "env": [(g((D["t"] == t) & (c == 0)) or {}).get("loss") for t, _ in TIERS],
                            "count": [g(c == j)["loss"] for j in range(4)]})
    m = D.drop_duplicates("i").sort_values("i")["t"]                      # 이어진 달은 한 번 — 환경 단계가 실제로 몇 번 있었나
    R["runs"] = {t: int(((m == t) & (m.shift() != t)).sum()) for t, _ in TIERS}
    x = D[D["x"].notna()]
    lo, hi = x["x"] < check.MONEY_LO, x["x"] >= check.MONEY_HI
    R["money"] = {"lo": {**stat(x[lo]), **diff(x, lo.astype(float).where(~hi))}, "mid": stat(x[~lo & ~hi]), "hi": {**stat(x[hi]), **diff(x, hi.astype(float).where(~lo))}}
    # 달과 신호 수가 같은 종목끼리만 견주면 얼마나 남나 — 이게 작아서 '업종의 돈'은 신호 수에 안 넣는다
    l = (x["f6"] < -.2).astype(float) * 100
    l -= l.groupby([x["i"], x["n"].clip(upper=3)]).transform("mean")
    same = lambda m: round(float((l[m].groupby(x["i"]).mean() - l[~lo & ~hi].groupby(x["i"]).mean()).mean()), 1)
    R["money"]["lo"]["same"], R["money"]["hi"]["same"] = same(lo), same(hi)
    z = P[P["m1"].notna() & P["rest"].notna()]
    late = (z["m1"] <= -LATE_GAP).astype(float)
    up = z["p6"] >= .3
    one = lambda m: {"share": round(float(late[m].mean() * 100)), "hit": stat(z[m & (late == 1)], "rest"), "no": stat(z[m & (late == 0)], "rest"), **diff(z[m], late, "rest")}
    R["late"] = {"all": one(late.notna()), "risen": one(up), **{t: one(z["t"] == t) for t, _ in TIERS}}
    y = P[P["f12"].notna() & P["t"].notna()]
    R["split"] = {t: {"once": stat(y[y["t"] == t], "f12"), "six": stat(y[y["t"] == t], "split")} for t, _ in TIERS}
    R["stop"] = stop_rule(e, a.refresh)
    R["touch"] = first_month(k)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(R, f, ensure_ascii=False, indent=1)
    show(R)
    says(R)


def says(R):
    """화면(Check.jsx)에 글로 적은 말이 새 숫자와도 맞나. 어긋나면 글을 고쳐야 한다 — 숫자만 바뀌고 말은 옛날 그대로인 일을 막는다."""
    m, s, L = R["money"], R["stop"], R["late"]["all"]
    for ok, what in (
        (all(a["loss"] < b["loss"] for a, b in zip(R["count"], R["count"][1:])), "신호가 많을수록 크게 잃은 종목이 많았다"),
        (all(x["avg"] > x["med"] for t in R["env"].values() for x in t["count"]), "평균은 크게 오른 몇 종목이 끌어올린 값이다"),
        (m["lo"]["avg"] < m["mid"]["avg"], "업종의 돈: 빠짐은 평균 수익이 낮은 편이었다"),
        (m["hi"]["loss"] > m["mid"]["loss"], "업종의 돈: 몰림은 크게 잃은 비율이 높은 편이었다"),
        (m["mid"]["avg"] >= m["hi"]["avg"] and m["mid"]["loss"] <= m["lo"]["loss"], "업종의 돈: 보통이 가장 나았고, 돈이 붙은 쪽이 더 오르지 않았다"),
        (abs(m["hi"]["same"]) < 5, "업종의 돈: 신호 수가 같으면 차이가 작다"),
        (L["hit"]["loss"] > L["no"]["loss"], "첫 달에 크게 뒤처진 종목이 그 뒤에도 더 잃었다"),
        (0 < L["dloss"] < L["hit"]["loss"] - L["no"]["loss"], "같은 달끼리 견주면 차이가 줄어든다"),
        (s["always"]["avg"] < s["hold"]["avg"], "-10% 에 닿을 때마다 팔면 평균 수익이 줄었다"),
    ):
        if not ok:
            print("⚠️ 화면의 글과 숫자가 어긋납니다. web/src/Check.jsx 를 고치세요 →", what)


def show(R):
    f = lambda s: "—" if not s else f"{s['n']:>6,}건 {s['m']:>3}달 | 크게 잃음 {s['loss']:>2}%{f" (달마다 {s['lo']}~{s['hi']})" if 'lo' in s else ''} | 평균 {s['avg']:+5.1f} 가운데 {s['med']:+5.1f} | 오름 {s['up']}%"
    d = lambda s: f"같은 달 차이: 크게 잃음 {s['dloss']:+.1f}%p (t {s['tloss']}) · 평균 {s['davg']:+.1f}%p (t {s['tavg']}) · {s['m']}달"
    print(f"\n{R['from']} ~ {R['to']} · {R['stocks']:,}종목\n전체   {f(R['all'])}")
    for j, s in enumerate(R["count"]):
        print(f"신호 {j}{'↑' if j == 3 else ' '} {f(s)}")
    print(f"  2개↑ − 0개 {d(R['count_t'])}")
    for k, s in R["sig"].items():
        print(f"{k:<5} 걸림 {s['share']}% | {f(s['hit'])}\n      아님     | {f(s['no'])}\n      {d(s)}")
    for t, n in TIERS:
        print(f"환경 {n} {f(R['env'][t]['all'])}")
        for j, s in enumerate(R["env"][t]["count"]):
            print(f"   신호 {j} {f(s)}")
    print("신호 0개가 가장 크게 잃은 달", R["worst"], "\n기간별", R["period"], "\n이어진 구간", R["runs"])
    for k, n in (("lo", "빠짐"), ("mid", "보통"), ("hi", "몰림")):
        print(f"무리의 돈 {n} {f(R['money'][k])}" + ("" if k == "mid" else f"\n      보통과 {d(R['money'][k])} · 신호 수까지 같으면 {R['money'][k]['same']:+.1f}%p"))
    for k, s in R["late"].items():
        print(f"첫 달 −20%p [{k}] 걸림 {s['share']}% {f(s['hit'])}\n      아님 {f(s['no'])}\n      {d(s)}")
    for t, n in TIERS:
        print(f"나눠 사기 {n}: 한 번에 {f(R['split'][t]['once'])}\n               여섯 달 {f(R['split'][t]['six'])}")
    s = R["stop"]
    print(f"−10% 선 ({s['from']}~, 닿은 비율 {s['touch']}%)\n   들고 감     {f(s['hold'])}\n   늘 판다     {f(s['always'])}\n   불리일 때만 {f(s['onlybad'])} (판 비율 {s['sold_bad']}%)")
    s = R["touch"]
    print(f"첫 달에 하루라도 −20%p ({s['from']}~) 켜짐 {s['share']}% · 가운데 {s['day']}일째 · 그때 {s['at']:+.1f}%\n   켜짐 {f(s['hit'])}\n   아님 {f(s['no'])}\n   {d(s)}"
          f"\n   켜졌다가 한 달째에 선 위로 {s['back_share']}% {f(s['back'])}\n   한 달째에도 아래     {f(s['stay'])}")


if __name__ == "__main__":
    main()
