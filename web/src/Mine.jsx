// 「내 종목」 — 들고 있는 것만 본다. 산 뒤 어긋났나 · 쏠려 있나 · 보고서에서 나빠진 게 있나 · 남들은 얼마에 샀나.
// 구성은 이 브라우저(localStorage)에만 저장한다 — 서버의 표는 누구나 읽을 수 있어 보유 내역을 올리지 않는다.
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AfterCheck, SigChips } from './Check'
import { CheckDetail, CkFlags, badFlags } from './CheckDetail'
import { DN, Gate, MK_KO, SECTOR_KO, UP, loadStocks, readAll, signed, useLoad } from './lib'

const CostMap = lazy(() => import('./CostMap'))
const KEY = 'stocklab.pf.v1'
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || [] } catch { return [] } }

export default function Mine() {
  const { data, state } = useLoad(loadStocks, [])
  return (
    <>
      <header>
        <h1>내 종목</h1>
        <p className="lead">가진 종목과 산 날을 넣어 두면 산 뒤에 어긋나고 있지 않은지, 한쪽에 쏠리지 않았는지 봅니다.
          <b> 이 브라우저에만 저장</b>되고 어디에도 올라가지 않아요.</p>
      </header>
      <Gate state={state}>{() => <Body stocks={data} />}</Gate>
    </>
  )
}

// 최근 20거래일 수익률 — 분할·증자는 stock_adj 로 맞춘다
async function loadMoves(codes) {
  if (!codes.length) return {}
  const from = new Date(Date.now() - 50 * 864e5).toISOString().slice(0, 10)
  const [px, adj, idx] = await Promise.all([
    readAll('stock_daily', 'code,dt,close', ['code', 'dt'], (q) => q.in('code', codes).gte('dt', from)),
    readAll('stock_adj', 'code,dt,ratio', ['code', 'dt'], (q) => q.in('code', codes).gte('dt', from)),
    readAll('price_daily', 'dt,code,close', ['dt', 'code'], (q) => q.eq('market', 'KR').in('code', ['kr_index', 'br_med']).gte('dt', from)),
  ])
  const ret = (rows) => {
    if (rows.length < 21) return null
    const a = rows[rows.length - 21], b = rows[rows.length - 1]
    return { r: (b.close / a.close - 1) * 100, dt: b.dt, from: a.dt }
  }
  // 코스피는 종목 시세와 '같은 날부터 같은 날까지' 잰다 — 종목 시세가 하루 늦게 들어와, 각자 최근 20일을 쓰면
  // 급등락한 하루가 한쪽에만 들어간다(실측 2026-12-22: 하루 차이로 코스피가 +12.4% ↔ +3.2%)
  const ix = Object.fromEntries(idx.filter((r) => r.code === 'kr_index').map((r) => [r.dt, r.close]))
  const kospi = (r) => (r && ix[r.from] && ix[r.dt] ? (ix[r.dt] / ix[r.from] - 1) * 100 : null)
  const med = Object.fromEntries(idx.filter((r) => r.code === 'br_med').map((r) => [r.dt, r.close]))
  const out = {}
  for (const c of codes) {
    const ev = adj.filter((e) => e.code === c)
    out[c] = ret(px.filter((r) => r.code === c).map((r) => ({ dt: r.dt,
      close: ev.reduce((p, e) => (r.dt < e.dt ? p * e.ratio : p), r.close) })))
    // 시세가 멈춘 종목(매일 모으는 목록에서 빠짐)의 옛 값을 '최근'으로 보이지 않게
    if (out[c] && Object.keys(ix).filter((d) => d > out[c].dt).length > 2) out[c] = null
    if (out[c]) out[c].idx = kospi(out[c])
  }
  const last = codes.map((c) => out[c]).filter((r) => r?.idx != null).sort((a, b) => (a.dt < b.dt ? 1 : -1))[0]
  if (last) out._ref = { ...last, med: med[last.dt] }
  return out
}

function Body({ stocks }) {
  const [items, setItems] = useState(load)          // [{code, w, name, d: 산 날, px: 1주 산 값}]
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(null)
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(items)) } catch { /* 저장 불가 */ } }, [items])

  const kr = useMemo(() => stocks.filter((s) => s.market !== 'US'), [stocks])
  const by = useMemo(() => Object.fromEntries(kr.map((s) => [s.code, s])), [kr])
  const total = items.reduce((a, i) => a + (i.w || 0), 0)
  const mine = items.map((i) => ({ ...i, s: by[i.code] || { code: i.code, name: i.name || i.code, none: true }, p: total ? i.w / total : 0 }))
  const codes = items.map((i) => i.code).sort().join(',')
  const mv = useLoad(() => loadMoves(codes ? codes.split(',') : []), [codes])

  const k = q.trim().toLowerCase()
  const hits = k ? kr.filter((s) => (s.name.toLowerCase().includes(k) || s.code.includes(k)) && !items.some((i) => i.code === s.code)).slice(0, 6) : []
  const add = (s) => { setItems([...items, { code: s.code, w: 10, name: s.name }]); setQ('') }
  const set = (code, v) => setItems(items.map((x) => (x.code === code ? { ...x, ...v } : x)))
  const drop = (code) => { setItems(items.filter((x) => x.code !== code)); if (sel === code) setSel(null) }
  const s = sel && mine.find((m) => m.code === sel)

  return (
    <>
      <section className="card">
        <h2>가진 종목</h2>
        <div className="pf-add">
          <input placeholder="종목명 또는 코드로 찾아 추가" aria-label="종목 추가" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) add(hits[0]) }} />
          {k && (
            <div className="pf-hits">
              {hits.map((h) => <button key={h.code} onClick={() => add(h)}>{h.name} <span>{h.code} · {MK_KO[h.market]}</span></button>)}
              {!hits.length && <p className="note">찾는 종목이 없어요. ETF와 거래가 적은 종목은 자료가 없습니다.</p>}
            </div>
          )}
        </div>
        {!items.length ? <p className="note">아직 담은 종목이 없어요. 위에서 찾아 추가해 보세요.</p> : (
          <>
            <div className="scr-wrap">
              <table className="stats scr mine-tbl">
                <thead><tr><th>종목</th><th>금액 또는 비중</th><th>비율</th><th>최근 20거래일</th><th>코스피와 차이</th><th className="l">위험 신호</th><th /></tr></thead>
                <tbody>
                  {mine.map((m) => {
                    const r = mv.data?.[m.code], gap = r?.idx != null ? r.r - r.idx : null
                    return (
                      <tr key={m.code} className={sel === m.code ? 'ck-sel' : ''}>
                        <td className="scr-name"><button className="nm" onClick={() => setSel(sel === m.code ? null : m.code)}>{m.s.name}</button>
                          <span>{m.s.none ? '재무 자료 없음' : SECTOR_KO[m.s.sector] || MK_KO[m.s.market]}{m.s.score != null && ` · 점수 ${m.s.score.toFixed(0)}`}</span></td>
                        <td><input type="number" className="wnum" min="0" value={m.w} aria-label={`${m.s.name} 금액 또는 비중`} onChange={(e) => set(m.code, { w: Math.max(0, +e.target.value || 0) })} /></td>
                        <td>{(m.p * 100).toFixed(0)}%</td>
                        <td style={{ color: r ? (r.r >= 0 ? UP : DN) : undefined }}>{r ? signed(r.r) : '—'}</td>
                        <td style={{ color: gap == null ? undefined : gap >= 0 ? UP : DN }}>{gap == null ? '—' : signed(gap, 1, '%p')}</td>
                        <td className="ck-flags"><SigChips c={m.s.chk} /><CkFlags flags={badFlags(m.s)} /></td>
                        <td><button className="wdir" onClick={() => drop(m.code)}>빼기</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="note">종목 이름을 누르면 점검과 분기보고서, 매물대가 열려요. 비중은 원이든 %든 같은 단위로만 넣으면 비율을 계산합니다.
              {mv.data?._ref && <> 같은 기간({mv.data._ref.from} ~ {mv.data._ref.dt}) 코스피 {signed(mv.data._ref.idx)}{mv.data._ref.med != null && <>, 한가운데 종목 {signed(mv.data._ref.med)}</>}.</>}</p>
          </>
        )}
      </section>

      {s && (
        <CheckDetail key={s.code} s={s.s} w={s.s.watch} held onClose={() => setSel(null)}>
          <Suspense fallback={<div className="col-msg">불러오는 중…</div>}><CostMap code={s.code} /></Suspense>
        </CheckDetail>
      )}
      {items.length > 0 && <AfterCheck mine={mine} set={set} />}
      {items.length > 0 && <Spread mine={mine} />}
      {items.length > 1 && <Past mine={mine} codes={codes} />}
    </>
  )
}

// ── 쏠림 ──
function Spread({ mine }) {
  const sec = {}
  for (const m of mine) { const k = SECTOR_KO[m.s.sector] || m.s.sector || '업종 모름'; sec[k] = (sec[k] || 0) + m.p * 100 }
  const list = Object.entries(sec).sort((a, b) => b[1] - a[1])
  const eff = 1 / mine.reduce((a, m) => a + m.p ** 2, 0)
  const big = [...mine].sort((a, b) => b.p - a.p)[0]
  const known = list.find(([k]) => k !== '업종 모름')
  return (
    <section className="card">
      <h2>쏠려 있나</h2>
      <div className="cells">
        <div><span>종목 수</span><b>{mine.length}개</b><em>비중까지 따지면 {Number.isFinite(eff) ? eff.toFixed(1) : '—'}개 효과</em></div>
        <div><span>가장 큰 종목</span><b>{(big.p * 100).toFixed(0)}%</b><em>{big.s.name}</em></div>
        <div><span>가장 큰 업종</span><b>{known ? known[1].toFixed(0) + '%' : '—'}</b><em>{known?.[0] || '업종 자료 없음'}</em></div>
      </div>
      <ul className="bars">
        {list.map(([k, v]) => <li key={k}><span>{k}</span><div><i style={{ width: v + '%' }} /></div><b>{v.toFixed(0)}%</b></li>)}
      </ul>
      <p className="note">한 업종에 몰리면 그 업종만 오르내릴 때 결과가 통째로 갈려요. 2026년 5월에는 코스피가 28% 오르는 동안
        <b> 1,732종목 가운데 85%가 떨어졌습니다.</b></p>
    </section>
  )
}

// ── 되짚기 ── 예측이 아니다. 지금 살아남은 종목만으로 계산해 실제보다 좋게 나온다
function Past({ mine, codes }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="card fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>이 비중을 과거에 들고 있었다면</summary>
      {open && <PastBody mine={mine} codes={codes} />}
    </details>
  )
}

function PastBody({ mine, codes }) {
  const [years, setYears] = useState(3)
  const { data, state } = useLoad(() => readAll('stock_monthly', 'code,dt,close', ['dt', 'code'], (q) => q.in('code', [...codes.split(','), 'KOSPI'])), [codes])
  const sim = useMemo(() => {
    if (!data) return null
    const at = {}
    for (const r of data) (at[r.code] ||= {})[r.dt] = r.close
    const none = mine.filter((m) => !at[m.code]), use = mine.filter((m) => at[m.code])
    const w = use.reduce((a, m) => a + m.p, 0)
    // 모든 종목에 값이 있는 달만 — 상장 전 구간을 0으로 치면 안 된다
    const dts = Object.keys(at.KOSPI || {}).sort().filter((d) => use.every((m) => at[m.code][d] != null)).slice(-(years * 12 + 1))
    if (!use.length || !(w > 0) || dts.length < 13) return { none, n: dts.length }
    let pf = 100, bm = 100, peak = 100, mdd = 0
    const series = [{ dt: dts[0], pf, bm }]
    for (let i = 1; i < dts.length; i++) {
      pf *= 1 + use.reduce((a, m) => a + (m.p / w) * (at[m.code][dts[i]] / at[m.code][dts[i - 1]] - 1), 0)
      bm *= at.KOSPI[dts[i]] / at.KOSPI[dts[i - 1]]
      peak = Math.max(peak, pf); mdd = Math.min(mdd, pf / peak - 1)
      series.push({ dt: dts[i], pf: +pf.toFixed(1), bm: +bm.toFixed(1) })
    }
    return { series, none, pf: pf - 100, bm: bm - 100, mdd: mdd * 100, n: dts.length - 1 }
  }, [data, mine, years])
  return (
    <Gate state={state}>{() => (
      <>
        <div className="seg">{[1, 3, 5].map((y) => <button key={y} className={years === y ? 'on' : ''} onClick={() => setYears(y)}>{y}년</button>)}</div>
        {sim.none.length > 0 && <p className="note">⚠️ {sim.none.map((m) => m.s.name).join(', ')}: 월별 시세가 없어 뺐어요(시가총액 500위 밖).</p>}
        {!sim.series ? <p className="note">모든 종목에 시세가 함께 있는 달이 {sim.n}개월뿐이라 계산할 수 없어요.</p> : (
          <>
            <div className="cells">
              <div><span>내 비중대로</span><b>{signed(sim.pf, 0)}</b></div>
              <div><span>코스피</span><b>{signed(sim.bm, 0)}</b></div>
              <div><span>가장 많이 빠졌을 때</span><b>{sim.mdd.toFixed(0)}%</b></div>
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={sim.series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="dt" tick={{ fontSize: 10 }} minTickGap={44} stroke="var(--axis)" tickFormatter={(d) => d.slice(0, 7)} />
                <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10 }} width={40} stroke="var(--axis)" />
                <Tooltip labelFormatter={(d) => d.slice(0, 7)} />
                <ReferenceLine y={100} stroke="var(--axis)" strokeDasharray="3 3" />
                <Line dataKey="bm" name="코스피" stroke="var(--muted)" dot={false} strokeWidth={2} isAnimationActive={false} />
                <Line dataKey="pf" name="내 비중" stroke="var(--s1)" dot={false} strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
            <div className="legend"><span><i className="sw" style={{ background: 'var(--s1)' }} />내 비중</span><span><i className="sw" style={{ background: 'var(--muted)' }} />코스피</span></div>
            <p className="note"><b>예측이 아니에요.</b> 지금까지 살아남은 종목으로만 계산해 실제보다 좋게 나오고, 매달 비중을 다시 맞췄다고 봤어요({sim.n}개월). 세금·수수료는 뺐습니다.</p>
          </>
        )}
      </>
    )}</Gate>
  )
}
