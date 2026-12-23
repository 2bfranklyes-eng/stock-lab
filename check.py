# check.py — 「사기 전 점검」·「산 뒤 점검」의 재료를 매일 계산 → Supabase Storage web/check.json (화면이 읽는 파일 하나)
#
# 위험 신호 넷 — 걸린 수가 많을수록 과거에 6개월 뒤 20% 넘게 떨어진 비율이 높았다(check_backtest.py → web/src/checkStats.json)
#   up    급등       최근 6개월에 두 배가 됐거나 최근 한 달에 30% 넘게 올랐다
#   hot   거래 과열   한 달 변동성이 상위 20% 이거나, 시총 대비 거래대금(회전율)이 상위 10%
#   loss  영업적자    최근 4분기 영업이익 합이 적자
#   dil   주식 수     1년 새 주식 수가 10% 넘게 늘었다(분할·무상증자는 뺀 값)
#
# 무리의 돈 — 최근 1년 하루 수익률이 가장 비슷하게 움직인 10종목에 들어온 거래대금의 몫이 1년 평균의 몇 배인가.
#   표준산업분류는 못 썼다: 방산 6종목을 다섯 갈래로 흩고, 태양광을 SK하이닉스와 한 업종으로 묶는다(2026-12-24 비교).
#   '돈이 붙은 업종이 더 오른다'는 기준을 조금만 바꿔도 사라졌다. 남은 것은 반대쪽이다 — 돈이 빠진 무리는 평균이 낮고,
#   몰린 무리는 크게 잃는 비율이 높다. 네 신호를 맞춰 놓고 보면 더해 주는 것이 2%p 뿐이라 신호 수에는 넣지 않는다.
#
# 왜 표가 아니라 파일인가 — 종목당 한 줄을 매일 통째로 갈아끼우고, 화면은 늘 전부를 한 번에 읽는다. 파일이면
#   한 번의 요청으로 끝나고 새 표(SQL 실행)도 필요 없다. 담긴 것은 이미 공개된 시장 자료뿐이다. 보유 종목은 절대 넣지 않는다.
#
# 실행:  python check.py          → 신호 계산 + 올리기 (refresh.yml, 매일)
#        python check.py --peers  → 무리와 1년 평균 몫까지 다시(1년치를 읽어 1~2분, screener.yml 토요일)
#        python check.py --dry    → 올리지 않고 요약만 출력
import argparse
import json
import sys
from datetime import date, datetime, timedelta, timezone

import numpy as np
import pandas as pd

from env import page, sb

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

BUCKET, FILE = "web", "check.json"
MIN_CAP, MIN_TVAL = 5e10, 5e8              # 백분위를 매기는 모집단 — factor.py·fin_score.py 와 같은 크기 기준
UP6, UP1 = 1.0, 0.30                       # 급등
VOL_TOP, TURN_TOP = 0.80, 0.90             # 거래 과열
DIL = 0.10                                 # 주식 수
SIG = ("up", "hot", "loss", "dil")
K_PEER, PEER_CAP, PEER_WIN = 10, 3e11, 245  # 무리: 10종목, 시총 3천억↑ 가운데서, 최근 245거래일
MONEY_LO, MONEY_HI = 0.7, 1.5              # 무리의 돈: 빠짐 / 몰림
M1, M6, M12, M14 = 20, 126, 245, 290       # 한 달·반년·1년·1년 2개월(거래일)
RHO_MIN = 0.25                             # 열 종목과의 평균 상관이 이보다 낮으면 '같이 움직이는 무리'라 부를 수 없다(다섯에 하나꼴)
PEER_OLD = 14                              # 무리를 만든 지 이보다 오래되면(토요일 작업이 실패하면) 매일 작업이 스스로 다시 만든다


# ── 정의 — 라이브와 과거 검증(check_backtest.py)이 같은 함수를 쓴다 ──
def _any(a, b):
    """둘 중 하나라도 걸리면 1, 둘 다 아니면 0, 걸린 게 없고 모르는 게 있으면 빈칸."""
    m = pd.concat([a, b], axis=1)
    return m.max(axis=1).where(m.eq(1).any(axis=1) | m.notna().all(axis=1))


def signals(d):
    """d 의 열 p6 · p1 · volr · turnr(백분위 0~1) · op(4분기 영업이익) · dil → 신호 네 개(1/0/빈칸)."""
    f = lambda c, hit: hit.astype(float).where(d[c].notna())
    return pd.DataFrame({
        "up": _any(f("p6", d["p6"] >= UP6), f("p1", d["p1"] > UP1)),
        "hot": _any(f("volr", d["volr"] > VOL_TOP), f("turnr", d["turnr"] > TURN_TOP)),
        "loss": f("op", d["op"] < 0),
        "dil": f("dil", d["dil"] > DIL),
    })


def peers(R, big, k=K_PEER, clip=0.3, have=0.7):
    """R: 행=날짜(달), 열=종목의 로그수익률. 그날 가운데 종목을 뺀 뒤 상관이 높은 순서로 k개를 고른다.
    자기 자신은 빼고, big(시총 기준을 넘긴 종목) 가운데서만 고른다. → (종목들, 순번 배열, 상관 배열)"""
    X = R.loc[:, R.notna().mean() >= have].clip(-clip, clip)
    X = X.sub(X.median(axis=1), axis=0)
    X = (X - X.mean()).fillna(0)
    Z = X.values / np.sqrt((X.values ** 2).sum(axis=0)).clip(1e-9)
    C = Z.T @ Z
    np.fill_diagonal(C, -9)
    C[:, ~np.asarray(big.reindex(X.columns).fillna(False), dtype=bool)] = -9
    o = np.argsort(-C, axis=1)[:, :k]
    return list(X.columns), o, np.take_along_axis(C, o, axis=1)


# ── 읽기 ──
def daily(cols, a, b):
    """stock_daily 의 보통주. 날짜를 끊어 읽는다 — 넓게 읽으면 뒤쪽 쪽에서 statement timeout 이 난다(env.breadth 와 같은 이유)."""
    rows, x, end = [], date.fromisoformat(a), date.fromisoformat(b)
    while x <= end:
        y = min(x + timedelta(days=6), end)
        rows += page("stock_daily", cols, ["dt", "code"], lambda q: q.gte("dt", x.isoformat()).lte("dt", y.isoformat()))
        x = y + timedelta(days=1)
    d = pd.DataFrame(rows)
    d = d[d["code"].str.fullmatch(r"[0-9A-Z]{5}0")]          # 우선주(끝자리가 0이 아님)와 지수 행(kospi·kosdaq) 제외
    return d.assign(dt=pd.to_datetime(d["dt"]))


def adj_events(since):
    e = pd.DataFrame(page("stock_adj", "code,dt,ratio", ["code", "dt"], lambda q: q.gte("dt", since)), columns=["code", "dt", "ratio"])
    return e.assign(dt=pd.to_datetime(e["dt"]))[e["ratio"].astype(float) > 0]


def adjust(px, ev):
    """분할·증자 이전 가격을 지금 기준으로 맞춘다(제자리 수정)."""
    for c, d, r in ev.itertuples(index=False):
        if c in px:
            px.loc[px.index < d, c] *= float(r)
    return px


def op_ttm():
    """종목 → 최근 4분기 영업이익 합. fin_score 는 지난달 말 모집단만 담아서, 거래가 막 살아난 종목이 빠진다(2026-12-24: 40종목)."""
    q = pd.DataFrame(page("fin_q3m", "code,fiscal_q,bsns_year,qn,op_income", ["code", "fiscal_q"]))
    q = q.assign(qi=q["bsns_year"] * 4 + q["qn"], op_income=q["op_income"].astype(float))
    t = q.pivot(index="qi", columns="code", values="op_income")
    t = t.reindex(range(t.index.min(), t.index.max() + 1)).rolling(4, min_periods=4).sum()   # 한 분기라도 비면 빈칸
    last = q[q["op_income"].notna()].groupby("code")["qi"].max()
    last = last[last >= q["qi"].max() - 3]                   # 1년 가까이 보고서가 없는 회사는 모르는 것으로
    return pd.Series({c: t.at[i, c] for c, i in last.items()}, dtype="float64")


def build_peers(ds, ev):
    """무리와, 종목마다 '전체 거래대금 가운데 차지한 몫'의 1년 평균. 최근 한 달은 평균에서 뺀다 — 지금과 견줄 기준이라서."""
    a = ds[-(PEER_WIN + M1 + 1)]
    d = daily("code,dt,close,tval,mktcap", a, ds[-1])
    px = adjust(d.pivot(index="dt", columns="code", values="close").astype(float).sort_index(), ev)
    tv = d.pivot(index="dt", columns="code", values="tval").astype(float).sort_index().fillna(0)
    cap = d.sort_values("dt").groupby("code")["mktcap"].last().astype(float)
    codes, o, rho = peers(np.log(px).diff().iloc[-PEER_WIN:], cap >= PEER_CAP)
    base = tv.div(tv.sum(axis=1), axis=0).iloc[:-M1].mean()
    print(f"무리 {len(codes):,}종목 ({px.index[0].date()} ~ {px.index[-1].date()}) · 상관 가운데값 {np.median(rho.mean(axis=1)):.2f}")
    return {c: [codes[j] for j in o[i]] for i, c in enumerate(codes) if rho[i].mean() >= RHO_MIN}, base


def load_old():
    try:
        return json.loads(sb.storage.from_(BUCKET).download(FILE))
    except Exception as e:
        print(f"지난 파일 없음 — 무리부터 새로 만듭니다 ({str(e)[:80]})")
        return None


def compute(ds, ev, pr, base):
    """마지막 거래일 기준 한 종목 한 줄."""
    D = pd.Timestamp(ds[-1])
    d = daily("code,dt,close,tval,mktcap", ds[-(M1 + 1)], ds[-1])
    px = adjust(d.pivot(index="dt", columns="code", values="close").astype(float).sort_index(), ev)
    tv = d.pivot(index="dt", columns="code", values="tval").astype(float).sort_index().iloc[-M1:]
    px = px.loc[:, px.loc[D].notna()]
    cap = d[d["dt"] == D].set_index("code")["mktcap"].astype(float).reindex(px.columns)
    # 시세가 있는 날만 평균낸다 — 빈 날을 0으로 치면 막 상장해 거래가 몰린 종목이 한산해 보인다
    avg = tv.mean().reindex(px.columns)
    turn = (avg / cap).where(tv.notna().sum().reindex(px.columns) >= 10)
    tv = tv.fillna(0)

    def past(n):          # n 거래일 전 종가·시총 — 그날 거래정지였으면 앞 며칠에서 찾는다
        w = daily("code,dt,close,mktcap", ds[-(n + 5)], ds[-(n + 1)]).sort_values("dt").groupby("code").last()
        r = pd.Series(1.0, index=w.index)
        for c, e, k in ev.itertuples(index=False):
            if c in r and w.at[c, "dt"] < e <= D:
                r[c] *= float(k)
        return (w["close"].astype(float) * r).reindex(px.columns), w["mktcap"].astype(float).reindex(px.columns)

    p6, _ = past(M6)
    grow = lambda q: (cap / q[1]) / (last / q[0]) - 1        # 시총이 주가보다 더 는 만큼 = 새로 찍은 주식
    last = px.loc[D]
    # 무상증자는 권리락(주가 하락)이 먼저고 새 주식 상장이 한 달쯤 뒤다. 딱 1년 전이 그 사이였으면 주식 수만 몇 배 는 것처럼
    # 보인다(실측 디앤디파마텍 +300%) → 두 달 더 앞에서도 재서 작은 쪽을 쓴다
    dil, dil2 = grow(past(M12)), grow(past(M14))
    dil = dil.where(~(dil2 < dil), dil2)
    ret = px.pct_change(fill_method=None).iloc[1:]
    ret = ret.where(ret.abs() <= 0.31)                       # 가격제한폭(±30%)을 넘으면 보정이 빠진 날 — krx.pit_aggregate 와 같은 규칙
    r = pd.DataFrame({"px": last, "cap": cap, "p6": last / p6 - 1, "p1": last / px.iloc[0] - 1,
                      "vol": ret.std(ddof=0).where(ret.notna().sum() >= 10), "turn": turn,
                      "dil": dil})
    r["op"] = op_ttm().reindex(r.index)
    # 백분위는 과거 검증과 같은 모집단(금융업·12월 결산이 아닌 회사 제외, 시총 500억·하루 거래 5억 이상)에서 매긴 문턱으로.
    # 모집단 밖이면 과거 비율을 붙일 수 없다 → 이유를 no 로 남긴다: fin 금융업 · fy 결산월이 다름 · small 작거나 거래가 적음
    kind = {x["code"]: x["fin_kind"] for x in page("dart_corp", "code,fin_kind", ["corp_code"])}
    small = ~((r["cap"] >= MIN_CAP) & (avg >= MIN_TVAL))
    no = {c: "fy" if kind[c] == "non_dec_fy" else "fin" for c in r.index if kind.get(c)} | {c: "small" for c in r.index[small] if not kind.get(c)}
    U = r[~r.index.isin(list(no))]
    for k in ("vol", "turn"):
        s = np.sort(U[k].dropna().values)
        r[k + "r"] = np.where(r[k].notna(), np.searchsorted(s, r[k].fillna(0).values, side="right") / len(s), np.nan)
    s = signals(r)
    cur = tv.sum() / tv.values.sum()                         # 최근 20거래일 거래대금에서 차지한 몫
    out = {}
    f = lambda v, n=3: None if v is None or pd.isna(v) else round(float(v), n)
    for c in r.index:
        x, g = r.loc[c], pr.get(c)
        o = {"px": int(x["px"]), "p6": f(x["p6"]), "p1": f(x["p1"]), "vr": f(x["volr"]), "tr": f(x["turnr"]),
             "dil": f(x["dil"]), "op": None if pd.isna(x["op"]) else int(x["op"] >= 0),
             "s": [k for k in SIG if s.at[c, k] == 1], "u": [k for k in SIG if pd.isna(s.at[c, k])]}
        if c in no:
            o["no"] = no[c]
        if c in base and base[c] > 0:
            o["b"] = float(f"{base[c]:.3g}")
        if g:
            b = sum(base.get(p, 0) for p in g)
            o["pr"], o["x"] = g, f(sum(cur.get(p, 0) for p in g) / b, 2) if b > 0 else None
        out[c] = o
    return r, s, U, out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--peers", action="store_true")
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args()
    since = (date.today() - timedelta(days=460)).isoformat()
    ds = [x["dt"] for x in page("stock_daily", "dt", ["dt"], lambda q: q.eq("code", "kospi").gte("dt", since))]
    ev = adj_events(since)
    old = None if a.peers else load_old()
    if old and (date.today() - date.fromisoformat(old["pdt"])).days <= PEER_OLD:
        pr = {c: v["pr"] for c, v in old["s"].items() if v.get("pr")}
        base, pdt = pd.Series({c: v["b"] for c, v in old["s"].items() if v.get("b")}), old["pdt"]
    else:
        pr, base = build_peers(ds, ev)
        pdt = date.today().isoformat()
    r, s, U, out = compute(ds, ev, pr, base)
    used = {p for v in out.values() for p in v.get("pr", [])}
    nm = {x["code"]: x["name"] for x in page("dart_corp", "code,name", ["corp_code"])}        # vp_stocks 에 없는 종목이 있다(거래정지 등)
    nm |= {x["code"]: x["name"] for x in page("vp_stocks", "code,name", ["code"])}
    names = {c: nm[c] for c in sorted(used) if nm.get(c)}
    n = s.reindex(U.index).sum(axis=1).where(s.reindex(U.index).notna().all(axis=1))
    print(f"[점검] {ds[-1]} · {len(out):,}종목 · 모집단 {len(U):,} · 신호 수 {n.value_counts(normalize=True).sort_index().mul(100).round().to_dict()}% "
          f"· 다 확인된 종목 {n.notna().sum():,}")
    print("  걸린 비율", {k: f"{s.loc[U.index, k].mean() * 100:.0f}%" for k in SIG},
          "· 모르는 종목", {k: int(s.loc[U.index, k].isna().sum()) for k in SIG})
    x = pd.Series({c: v["x"] for c, v in out.items() if v.get("x") is not None}).reindex(U.index).dropna()
    print(f"  무리의 돈 빠짐 {(x < MONEY_LO).mean() * 100:.0f}% · 보통 {((x >= MONEY_LO) & (x < MONEY_HI)).mean() * 100:.0f}% · 몰림 {(x >= MONEY_HI).mean() * 100:.0f}%")
    obj = {"dt": ds[-1], "pdt": pdt, "made": datetime.now(timezone.utc).isoformat(timespec="seconds"), "names": names, "s": out}
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    print(f"  파일 {len(raw) / 1e3:,.0f}KB")
    if a.dry:
        return obj
    if BUCKET not in {b.name for b in sb.storage.list_buckets()}:
        sb.storage.create_bucket(BUCKET, options={"public": True})
    sb.storage.from_(BUCKET).upload(FILE, raw, {"content-type": "application/json", "cache-control": "300", "upsert": "true"})
    print(f"  Storage {BUCKET}/{FILE} 에 올림")


if __name__ == "__main__":
    main()
