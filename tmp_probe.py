# (임시) 다음 해 보고서가 옆 칸에 적는 '작년 같은 분기' 값 — 3개월 값과 뺄셈 가운데 어느 쪽이 맞는지 가리는 읽기 전용 점검.
# DB 는 공개 키로 읽기만 하고, 아무것도 적재하지 않는다. 확인이 끝나면 지운다.
import time

import fin_hist as H
from fin_score import load

t0, n = time.time(), 0
rows = load("fin_q", "code,corp_code")
cc = {r["code"]: r["corp_code"] for r in rows if r["corp_code"]}
codes, of = sorted(cc), {v: k for k, v in cc.items()}
for y, rc in [(y, rc) for y in (2026, 2025, 2024) for rc in ("11014", "11012")]:
    fq = H.fq_of(y - 1, rc).isoformat()
    for i in range(0, len(codes), 100):
        j = H.get("fnlttMultiAcnt.json", corp_code=",".join(cc[c] for c in codes[i:i + 100]), bsns_year=str(y), reprt_code=rc)
        n += 1
        out = {}
        for x in j.get("list") or []:
            if x.get("sj_div") != "BS" and x.get("account_nm") in H.MULTI:
                out.setdefault((of[x["corp_code"]], x["fs_div"]), {})[H.MULTI[x["account_nm"]]] = x
        for (c, div), a in out.items():
            f = [",".join(str((a.get(k) or {}).get(z) or "").replace(",", "") for z in ("frmtrm_amount", "frmtrm_add_amount")) for k in H.M3]
            print("P", fq, c, div, *f, sep="|")
    print(f"# {y} {rc} {n}콜 {time.time() - t0:.0f}초", flush=True)
