# (임시) DART 보고서가 주는 '3개월 값'과 지금 계산(누적 뺄셈)을 견주는 읽기 전용 점검. 확인이 끝나면 지운다.
# DB 는 공개 키로 읽기만 하고, 아무것도 적재하지 않는다. 출력은 회사가 공시한 재무 숫자뿐이다.
import json
import time

import fin_hist as H
from fin_score import load

t0, N = time.time(), [0]


def get(path, **kw):
    N[0] += 1
    return H.get(path, **kw)


rows = load("fin_q", "code,corp_code,fiscal_q,fs_div")
cc = {r["code"]: r["corp_code"] for r in rows if r["corp_code"]}
div_of = {(r["code"], r["fiscal_q"]): r["fs_div"] for r in rows}
scored = {r["code"] for r in load("fin_score", "code")}
print(f"# fin_q {len(rows)}행 {len(cc)}종목 · 점수표 {len(scored)}종목")

# 1) 문제가 된 보고서의 응답을 그대로 본다
for code in ("222080", "272210", "307870", "474650", "388720"):
    j = get("list.json", corp_code=cc[code], bgn_de="20260101", end_de="20261229", pblntf_ty="A", page_count="100")
    for x in j.get("list", []):
        print("L", code, x.get("rcept_dt"), x.get("rcept_no"), x.get("report_nm"), x.get("rm"), sep="|")
for code, y, rc in (("222080", 2026, "11012"), ("222080", 2026, "11014"), ("272210", 2026, "11012"), ("272210", 2026, "11014"),
                    ("307870", 2026, "11012"), ("474650", 2025, "11011"), ("388720", 2026, "11012"), ("094850", 2026, "11014"),
                    ("187870", 2026, "11014"), ("206650", 2026, "11014")):
    for div in ("CFS", "OFS"):
        j = get("fnlttSinglAcntAll.json", corp_code=cc[code], bsns_year=str(y), reprt_code=rc, fs_div=div)
        lst = j.get("list") or []
        print("S", code, y, rc, div, j.get("status"), j.get("message"), len(lst), lst[0].get("rcept_no") if lst else "", sep="|")
        for k, (sjs, ids, names) in H.FLOW.items():
            r = H._pick(lst, sjs, ids, names)
            if r:
                print("R", code, y, rc, div, k, r.get("sj_div"), r.get("account_id"), r.get("account_nm"), r.get("thstrm_amount"),
                      r.get("thstrm_add_amount"), r.get("frmtrm_q_amount"), r.get("frmtrm_add_amount"), sep="|")
print(f"# 1부 {N[0]}콜 {time.time() - t0:.0f}초", flush=True)

# 1-2) 연결로 받다가 별도로 바뀐 분기 — 지금 물으면 연결이 있나
seq = {}
for c, fq in sorted(div_of):
    seq.setdefault(c, []).append(fq)
RC = {"03-31": "11013", "06-30": "11012", "09-30": "11014", "12-31": "11011"}
for c, qs in sorted(seq.items()):
    for a, b in zip(qs, qs[1:]):
        if div_of[(c, a)] == "CFS" and div_of[(c, b)] == "OFS":
            j = get("fnlttSinglAcntAll.json", corp_code=cc[c], bsns_year=b[:4], reprt_code=RC[b[5:]], fs_div="CFS")
            lst = j.get("list") or []
            print("C", c, b, j.get("status"), len(lst), lst[0].get("rcept_no") if lst else "", sep="|")
print(f"# 1-2부 {N[0]}콜 {time.time() - t0:.0f}초", flush=True)

# 1-3) 앞으로 받을 때 쓰는 '전체 재무제표'의 3개월 값 — 아래 주요계정의 값과 같은지 볼 표본
for c in sorted(scored)[::22]:
    for y, rc in ((2026, "11014"), (2025, "11012")):
        if (c, H.fq_of(y, rc).isoformat()) in div_of:
            j = get("fnlttSinglAcntAll.json", corp_code=cc[c], bsns_year=str(y), reprt_code=rc, fs_div=div_of[(c, H.fq_of(y, rc).isoformat())])
            if j.get("status") == "000":
                v = H.parse(j["list"], rc)
                print("A", H.fq_of(y, rc).isoformat(), c, *(f"{H._key(str(v[m]))},{v[k]}" for k, m in H.M3.items()), sep="|")
print(f"# 1-3부 {N[0]}콜 {time.time() - t0:.0f}초", flush=True)

# 2) 여러 회사 주요계정(한 번에 100곳) — 전 종목의 3개월 값과 누적
codes, first, of = sorted(cc), True, {v: k for k, v in cc.items()}
for y, rc in [(y, rc) for y in (2026, 2025, 2024, 2023) for rc in ("11014", "11012")]:
    n, fq = 0, H.fq_of(y, rc).isoformat()
    for i in range(0, len(codes), 100):
        j = get("fnlttMultiAcnt.json", corp_code=",".join(cc[c] for c in codes[i:i + 100]), bsns_year=str(y), reprt_code=rc)
        if j.get("status") != "000":
            print("X", y, rc, i, j.get("status"), j.get("message"), sep="|")
            continue
        if first:
            print("K", json.dumps(j["list"][0], ensure_ascii=False))
            print("N", sorted({(x.get("sj_div"), x.get("account_nm")) for x in j["list"]}))
            first = False
        out = {}
        for x in j["list"]:
            if x.get("sj_div") != "BS":
                out.setdefault((of[x.get("corp_code")], x.get("fs_div")), {})[x.get("account_nm")] = x
        for (sc, div), a in out.items():
            f = []
            for nms in (("매출액",), ("영업이익",), ("당기순이익(손실)", "당기순이익")):
                x = next((a[nm] for nm in nms if nm in a), {})
                f.append(",".join(str(x.get(k) or "").replace(",", "") for k in ("thstrm_amount", "thstrm_add_amount")))
            rno = next(iter(a.values())).get("rcept_no")
            print("M", fq, sc, div, div_of.get((sc, fq), "-"), rno, *f, sep="|")
            n += 1
    print(f"# {y} {rc}: {n}줄 · {N[0]}콜 {time.time() - t0:.0f}초", flush=True)

# 3) 중간에 빠진 분기를 고친 코드로 받아 본다(적재는 하지 않는다)
lo = {}
for c, fq in div_of:
    lo[c] = min(fq, lo.get(c, fq))
gaps = [(c, y, rc) for c in sorted(scored) if c in lo for y, rc in H.targets(H.date.today())
        if H.fq_of(y, rc).isoformat() > lo[c] and (c, H.fq_of(y, rc).isoformat()) not in div_of]
print(f"# 빠진 분기 {len(gaps)}건")
for c, y, rc in gaps:
    div, v, rno = H.report(cc[c], y, rc)
    print("G", json.dumps({"code": c, "fiscal_q": H.fq_of(y, rc).isoformat(), "bsns_year": y, "reprt": rc, "corp_code": cc[c],
                           "fs_div": div, "rcept_no": rno, **(v or {})}, ensure_ascii=False))
print(f"# 끝 {N[0]}콜 {time.time() - t0:.0f}초")
