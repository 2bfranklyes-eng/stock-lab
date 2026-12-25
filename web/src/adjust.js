// 수정주가 보정 배율 — 매물대(CostMap)와 캡처로 보기(snapCalc)가 같이 쓴다. profile.py의 split_adjust와 같은 규칙이다(둘 중 하나만 고치면 안 됨).
// 1순위: stock_adj(KRX 기준가에서 나온 거래소 조정 비율 — 분할·무상증자·유상증자 권리락·감자).
// 2순위(그 종목에 사건 기록이 없을 때만): 상장주식수가 급변한 날 주가가 그 역수만큼 움직였으면 분할.
//   이 옛 판정은 무상·유상증자를 못 잡는다 — 주가가 꺾이는 권리락일과 주식수가 늘어나는 신주 상장일이
//   2~3주 떨어져 있어서다(실측 티앤엘 2026-08-06 / 08-28).
// 이걸 안 하면 분할 종목(예: LS ELECTRIC 1:5)의 주가선이 매물대와 어긋나 보인다.
// rows: stock_daily(dt·close·shares, 오래된 것부터). 돌려주는 값: 행마다 종가에 곱할 배율
export function factors(rows, adj = []) {
  const f = rows.map(() => 1)
  // 비율이 작은 사건은 그 무렵(앞 15일~뒤 90일) 상장주식수가 실제로 바뀐 경우만 — KRX 원자료에 '전일대비 0'으로
  // 찍힌 평범한 날이 섞여 있다(profile.py adj_real 과 같은 규칙)
  const real = (e) => {
    if (e.ratio < 0.7 || e.ratio > 1.43) return true
    const t = Date.parse(e.dt), sh = rows.filter((r) => {
      const d = Date.parse(r.dt); return d >= t - 15 * 864e5 && d <= t + 90 * 864e5 && r.shares > 0
    }).map((r) => r.shares)
    return sh.length > 1 && Math.max(...sh) / Math.min(...sh) > 1.01
  }
  const inWin = adj.filter((e) => rows.length && rows[0].dt < e.dt && e.dt <= rows[rows.length - 1].dt && real(e))
  if (adj.length) {
    for (const e of inWin) rows.forEach((r, j) => { if (r.dt < e.dt) f[j] *= e.ratio })
  } else for (let i = 1; i < rows.length; i++) {
    const s0 = rows[i - 1].shares, s1 = rows[i].shares
    const p0 = rows[i - 1].close, p1 = rows[i].close
    if (!s0 || !s1 || !p0) continue
    const r = s1 / s0
    if ((r > 1.5 || r < 0.67) && Math.abs((p1 / p0) * r - 1) < 0.25) {
      for (let j = 0; j < i; j++) f[j] /= r
    }
  }
  return f
}
