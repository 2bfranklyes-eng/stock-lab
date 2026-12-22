// 「환경」 — 지금이 주식하기 좋은 때인가. 답 하나(판정)를 맨 위에 두고, 나머지는 그 답을 의심해 보는 재료다.
// 숫자는 env.py 가 계산해 price_daily 에 둔 것을 읽기만 한다. 여기서 하는 계산은 '판정별 과거 성적'뿐이다.
import { useMemo, useState } from 'react'
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, ReferenceArea, CartesianGrid,
} from 'recharts'
import { supabase } from './supabaseClient'
import { Gate, UP, DN, readAll, signed, useLoad } from './lib'

const H = 60                       // 판정 뒤 몇 거래일을 보나(약 석 달)
const GOOD = 70, BAD = 30          // env.py 머리말과 같은 기준
const ST = {
  good: { name: '유리', mark: '▲', cls: 'good', d: '과거에 이런 때는 이후 석 달 성적이 좋은 편이었어요.' },
  mid: { name: '중간', mark: '■', cls: 'mid', d: '배경만으로는 어느 쪽이라고 말하기 어려운 때예요.' },
  bad: { name: '불리', mark: '▼', cls: 'bad', d: '과거에 이런 때는 이후 석 달 성적이 나쁜 편이었어요.' },
}
const stateOf = (r) => (r >= GOOD ? 'good' : r <= BAD ? 'bad' : 'mid')

async function loadEnv() {
  // 코드별로 나눠 한꺼번에 받는다 — 묶어서 받으면 1,000행씩 줄줄이 기다린다
  const px = async (codes) => (await Promise.all(codes.map((c) => readAll('price_daily', 'dt,code,close', ['dt'],
    (q) => q.eq('market', 'KR').eq('code', c))))).flat()
  const lastPx = async (market, codes) => {      // 마지막 날 값만
    const { data, error } = await supabase.from('price_daily').select('dt,code,close').eq('market', market).in('code', codes)
      .order('dt', { ascending: false }).limit(codes.length)
    if (error) throw error
    return Object.fromEntries(data.reverse().map((r) => [r.code, r]))   // 같은 코드가 둘이면 최근 것이 남게
  }
  const last = async (table, cols) => {
    const { data, error } = await supabase.from(table).select(cols).eq('market', 'KR')
      .order('dt', { ascending: false }).limit(1)
    if (error) throw error
    return data[0]
  }
  const [kr, parts, us, liq, inf, fuel] = await Promise.all([
    px(['kr_index', 'env_rank', 'br_up', 'br_med', 'kr_coincident', 'kr_index_m']),
    lastPx('KR', ['env_rank_alt', 'env_l', 'env_i', 'env_f']), lastPx('US', ['env_rank']),
    last('liquidity_daily', '*'), last('inflation_daily', '*'), last('fuel_index', '*'),
  ])
  const wide = (rows, main) => {
    const m = new Map()
    for (const r of rows) { let o = m.get(r.dt); if (!o) { o = { dt: r.dt }; m.set(r.dt, o) } o[r.code] = r.close }
    return [...m.values()].filter((o) => o[main] != null)
  }
  const month = (code) => Object.fromEntries(kr.filter((r) => r.code === code).map((r) => [r.dt.slice(0, 7), r.close]))
  const k = wide(kr, 'kr_index')
  if (!k.some((r) => r.env_rank != null)) throw new Error('env_rank 없음 — env.py 를 먼저 실행')
  return { kr: k, us: us.env_rank, parts, liq, inf, fuel, CO: month('kr_coincident'), KS: month('kr_index_m') }
}

// 판정별 '이후 60거래일' 성적. 붙어 있는 날들은 한 사건이라 '번'(이어진 구간 수)을 같이 센다
function history(rows, main) {
  const g = { good: [], mid: [], bad: [] }, runs = { good: 0, mid: 0, bad: 0 }
  let prev = null
  for (let i = 0; i + H < rows.length; i++) {
    if (rows[i].env_rank == null) continue
    const s = stateOf(rows[i].env_rank)
    if (s !== prev) runs[s]++
    prev = s
    g[s].push((rows[i + H][main] / rows[i][main] - 1) * 100)
  }
  return Object.fromEntries(Object.entries(g).map(([k, v]) => {
    const s = [...v].sort((a, b) => a - b), q = (p) => s[Math.floor((s.length - 1) * p)]
    return [k, v.length ? { n: v.length, runs: runs[k], avg: v.reduce((a, b) => a + b, 0) / v.length,
      win: v.filter((x) => x > 0).length / v.length * 100, lo: q(0.1), hi: q(0.9) } : null]
  }))
}

export default function Env() {
  const { data, state } = useLoad(loadEnv, [])
  return (
    <>
      <header>
        <h1>지금은 주식하기 좋은 때인가</h1>
        <p className="lead">금리·환율·물가·시중 자금으로 본 <b>배경</b>이 지난 3년 가운데 어디쯤인지 봅니다.
          종목을 고르기 전에 여기부터 확인하세요.</p>
      </header>
      <Gate state={state}>{() => <Body d={data} />}</Gate>
    </>
  )
}

function Body({ d }) {
  const { kr, us } = d
  const hist = useMemo(() => history(kr, 'kr_index'), [kr])
  const scored = kr.filter((r) => r.env_rank != null)
  const now = scored[scored.length - 1]
  const s = stateOf(now.env_rank)
  let since = now.dt
  for (let i = scored.length - 1; i >= 0 && stateOf(scored[i].env_rank) === s; i--) since = scored[i].dt
  const altRank = d.parts.env_rank_alt?.close
  const alt = altRank == null ? null : stateOf(altRank)
  const late = Math.floor((Date.now() - Date.parse(now.dt)) / 864e5)

  return (
    <>
      {late > 6 && <p className="stale-warn">⚠️ <b>{late}일 전 값</b>이에요. 자동 갱신이 멈췄을 수 있으니 지금 상태로 읽지 마세요.</p>}
      <section className={'card verdict ' + ST[s].cls}>
        <div className="vd-main">
          <span className="vd-label">한국 · {now.dt} 기준</span>
          <b className="vd-word"><i>{ST[s].mark}</i> {ST[s].name}</b>
          <span className="vd-sub">{since}부터 · {ST[s].d}</span>
        </div>
        <div className="vd-meter">
          <div className="vd-scale" role="img" aria-label={`지난 3년 중 ${Math.round(now.env_rank)}번째 자리(100이 가장 유리)`}>
            <span className="z bad" /><span className="z mid" /><span className="z good" />
            <i className="pin" style={{ left: `${now.env_rank}%` }}><b>{Math.round(now.env_rank)}</b></i>
          </div>
          <div className="vd-ends"><span>불리 0</span><span>30</span><span>70</span><span>100 유리</span></div>
          <p className="note">지난 3년 날들 가운데 <b>{Math.round(now.env_rank)}%</b>가 오늘보다 배경이 나빴다는 뜻이에요.</p>
        </div>
      </section>

      {alt && alt !== s && (
        <p className="note owarn-inline">⚠️ <b>이 판정은 약합니다.</b> 물가를 최근 1년이 아니라 3년 기준으로 재면
          순위가 {Math.round(now.env_rank)} → <b>{Math.round(altRank)}</b>, 판정이 <b>'{ST[alt].name}'</b>으로 바뀌어요.
          어느 기간이 맞다는 정답은 없습니다.</p>
      )}

      <section className="card">
        <h2>판정이 이랬을 때, 이후 석 달 코스피는</h2>
        <div className="scr-wrap">
          <table className="stats">
            <thead><tr><th>판정</th><th>평균</th><th>오른 비율</th><th>10번 중 8번은 이 범위</th><th>몇 번 있었나</th></tr></thead>
            <tbody>
              {['good', 'mid', 'bad'].map((k) => hist[k] && (
                <tr key={k} className={k === s ? 'now' : ''}>
                  <td><i className={'st ' + ST[k].cls}>{ST[k].mark}</i> {ST[k].name}{k === s && ' ← 지금'}</td>
                  <td style={{ color: hist[k].avg >= 0 ? UP : DN, fontWeight: 700 }}>{signed(hist[k].avg)}</td>
                  <td>{hist[k].win.toFixed(0)}%</td>
                  <td>{signed(hist[k].lo, 0)} ~ {signed(hist[k].hi, 0)}</td>
                  <td>{hist[k].runs}번</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note">
          {scored[0].dt.slice(0, 4)}년부터 매일 판정한 뒤 {H}거래일 수익률을 모은 값이에요. 이어진 날들은 한 번으로 셌습니다.
          <b> 유리해도 넷 중 하나는 떨어졌고</b>, 과거 기록이지 약속이 아닙니다.
          2025~26년 급등락을 빼면 유리와 불리의 차이가 절반쯤으로 줄어요.
        </p>
      </section>

      <PriceByState rows={scored} />
      <Checks d={d} now={now} />
      <Parts d={d} />

      {us && (
        <section className="card">
          <h2>미국은</h2>
          <p className="body-line"><i className={'st ' + ST[stateOf(us.close)].cls}>{ST[stateOf(us.close)].mark}</i>{' '}
            <b>{ST[stateOf(us.close)].name}</b> · 지난 3년 중 {Math.round(us.close)} 자리 ({us.dt})</p>
          <p className="note">같은 방법을 미국에 쓰면 차이가 작고, 우연일 가능성을 배제하지 못했어요. 참고로만 보세요.</p>
        </section>
      )}
      <Method />
    </>
  )
}

const RANGES = [{ label: '1년', n: 252 }, { label: '3년', n: 756 }, { label: '전체', n: Infinity }]

// 코스피 위에 판정을 바탕색으로 깐다. 점수와 주가를 두 눈금으로 겹치지 않는다 — 눈금을 어떻게 잡느냐로 그럴듯해 보인다
function PriceByState({ rows }) {
  const [n, setN] = useState(252)
  const view = n === Infinity ? rows : rows.slice(-n)
  const bands = useMemo(() => {
    const out = []
    for (const r of view) {
      const s = stateOf(r.env_rank), b = out[out.length - 1]
      if (b && b.s === s) b.to = r.dt
      else { if (b) b.to = r.dt; out.push({ s, from: r.dt, to: r.dt }) }
    }
    return out.filter((b) => b.s !== 'mid')
  }, [view])
  return (
    <section className="card">
      <h2>코스피와 그때의 판정</h2>
      <div className="seg">
        {RANGES.map((r) => <button key={r.label} className={n === r.n ? 'on' : ''} onClick={() => setN(r.n)}>{r.label}</button>)}
      </div>
      <ResponsiveContainer width="100%" height={230}>
        <LineChart data={view} syncId="env" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" vertical={false} />
          {bands.map((b) => <ReferenceArea key={b.s + b.from} x1={b.from} x2={b.to} fill={`var(--st-${b.s})`} fillOpacity={0.16} strokeOpacity={0} />)}
          <XAxis dataKey="dt" tick={{ fontSize: 10 }} minTickGap={56} stroke="var(--axis)" />
          <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10 }} width={46} stroke="var(--axis)" tickFormatter={(v) => v.toLocaleString()} />
          <Tooltip content={<StateTip />} />
          <Line dataKey="kr_index" stroke="var(--ink)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <div className="legend"><span><i className="sw good" />▲ 유리</span><span><i className="sw bad" />▼ 불리</span><span><i className="sw none" />■ 중간</span></div>
      <h3 className="sub-h">배경 순위 (100이 가장 유리)</h3>
      <ResponsiveContainer width="100%" height={120}>
        <LineChart data={view} syncId="env" margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <XAxis dataKey="dt" hide />
          <YAxis domain={[0, 100]} ticks={[0, 30, 70, 100]} tick={{ fontSize: 10 }} width={46} stroke="var(--axis)" />
          <ReferenceLine y={GOOD} stroke="var(--st-good)" strokeDasharray="4 4" />
          <ReferenceLine y={BAD} stroke="var(--st-bad)" strokeDasharray="4 4" />
          <Tooltip content={() => null} />
          <Line dataKey="env_rank" stroke="var(--s1)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <p className="note">⚠️ <b>언제 꺾일지는 알려 주지 않아요.</b> 2026년 3월 9일 '불리'로 바뀐 뒤에도 코스피는 5,252에서 6월 22일 9,115까지 올랐고,
        그다음에야 내려와 11월에는 5,400 아래로 돌아왔어요. '불리'는 당장 떨어진다가 아니라 <b>새로 크게 넣기엔 위험한 때</b>로 읽으세요.</p>
    </section>
  )
}

function StateTip({ active, payload }) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload, s = ST[stateOf(r.env_rank)]
  return (
    <div className="chart-tip">
      <div className="tip-date">{r.dt}</div>
      <div className="tip-row"><span className="tip-name">코스피</span><b>{Math.round(r.kr_index).toLocaleString()}</b></div>
      <div className="tip-row"><span className="tip-name">판정</span><b>{s.mark} {s.name} ({Math.round(r.env_rank)})</b></div>
    </div>
  )
}

// ── 판정을 의심해 보는 세 가지 ──
function Checks({ d, now }) {
  const { kr, CO, KS } = d
  const ma = useMemo(() => {
    const w = kr.slice(-200).map((r) => r.kr_index)
    return w.reduce((a, b) => a + b, 0) / w.length
  }, [kr])
  const px = kr[kr.length - 1].kr_index
  const gap = (px / ma - 1) * 100

  const bi = kr.map((r, i) => (r.br_up == null ? -1 : i)).filter((i) => i >= 0).pop()
  const b = bi == null ? null : kr[bi]
  const k20 = bi >= 20 ? (kr[bi].kr_index / kr[bi - 20].kr_index - 1) * 100 : null
  const narrow = b && k20 > 0 && b.br_up < 40
  const br = kr.filter((r) => r.br_up != null).slice(-252)

  const cyc = useMemo(() => cycle(CO, KS), [CO, KS])
  return (
    <>
      <h2 className="group-h">함께 확인할 것</h2>
      <div className="grid3">
        <section className="card">
          <h2>추세</h2>
          <p className="big">{gap >= 0 ? '200일선 위' : '200일선 아래'} <span>{signed(gap)}</span></p>
          <p className="note">코스피 {Math.round(px).toLocaleString()} · 최근 200거래일 평균 {Math.round(ma).toLocaleString()}.
            {gap < 0 && now.env_rank >= GOOD && <> <b>배경은 유리한데 주가는 아직 내려가는 흐름</b>이라, 두 신호가 엇갈려요.</>}
            {gap >= 0 && now.env_rank <= BAD && <> <b>주가는 오르는데 배경은 불리</b>해요. 두 신호가 엇갈립니다.</>}</p>
        </section>
        <section className="card">
          <h2>쏠림 — 몇 종목이나 올랐나</h2>
          {b ? (
            <>
              <p className="big">100개 중 {Math.round(b.br_up)}개 <span>상승</span></p>
              <p className="note">최근 20거래일 기준({b.dt}). 코스피 {signed(k20)}, 한가운데 종목 {signed(b.br_med)}.
                {narrow && <> <b>지수는 올랐지만 대부분 종목은 떨어졌어요.</b> 큰 몇 종목만 오르는 장입니다.</>}</p>
              <ResponsiveContainer width="100%" height={90}>
                <LineChart data={br} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
                  <XAxis dataKey="dt" hide /><YAxis domain={[0, 100]} ticks={[0, 50, 100]} tick={{ fontSize: 9 }} width={26} stroke="var(--axis)" />
                  <ReferenceLine y={50} stroke="var(--axis)" strokeDasharray="3 3" />
                  <Tooltip formatter={(v) => [Math.round(v) + '%', '오른 종목']} />
                  <Line dataKey="br_up" stroke="var(--s1)" strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
              <p className="note">2024년 말부터만 있어 '이럴 때 이후 어땠다'는 아직 말할 수 없어요. 지금 상태만 봅니다.</p>
            </>
          ) : <p className="note">아직 계산되지 않았어요.</p>}
        </section>
        <section className="card">
          <h2>경기</h2>
          {cyc ? (
            <>
              <p className="big">{cyc.level} <span>{cyc.up ? '좋아지는 중' : '나빠지는 중'}</span></p>
              <p className="note">동행지수 순환변동치 {cyc.v.toFixed(1)} ({cyc.m.replace('-', '년 ')}월, <b>두 달쯤 늦게</b> 나오고 나중에 고쳐지기도 해요).</p>
              {cyc.hist && <p className="note">1996년부터 경기가 이랬던 {cyc.hist.ep}번, 이후 1년 코스피는 평균 <b>{signed(cyc.hist.avg * 100)}</b>
                (전체 평균 {signed(cyc.base * 100)}). <b>경기가 좋을수록 이후 주가는 나빴다</b>는 게 이 지표의 특징이에요. 2011년 뒤로는 그 차이가 절반 아래로 줄었습니다.</p>}
            </>
          ) : <p className="note">자료가 없어요.</p>}
        </section>
      </div>
    </>
  )
}

// 경기 순환변동치를 상·중·하(위 40%·아래 40%)와 방향(석 달 전 대비)으로 나눠 '공표 뒤 1년' 코스피를 본다
function cycle(CO, KS) {
  const all = Object.keys(CO).filter((m) => m >= '1996-12').sort()
  const ms = all.filter((m) => KS[m])
  if (ms.length < 60) return null
  const lv = ms.map((m) => CO[m]).sort((a, b) => a - b)
  const hi = lv[Math.floor(lv.length * 0.6)], lo = lv[Math.floor(lv.length * 0.4)]
  const key = (i) => (CO[ms[i]] >= hi ? '높은 편' : CO[ms[i]] <= lo ? '낮은 편' : '보통')
  const up = (i) => CO[ms[i]] >= CO[ms[i - 3]]
  const n = ms.length - 1, by = [], every = []
  let prev = -9, ep = 0
  const px = Object.keys(KS).sort(), at = Object.fromEntries(px.map((m, i) => [m, i]))
  for (let i = 3; i <= n; i++) {
    const j = at[ms[i]]
    if (j + 14 >= px.length) break
    const r = KS[px[j + 14]] / KS[px[j + 2]] - 1          // 두 달 뒤에야 알려지므로 그때부터 1년
    every.push(r)
    if (key(i) === key(n) && up(i) === up(n)) { by.push(r); if (i !== prev + 1) ep++; prev = i }
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
  return { m: ms[n], v: CO[ms[n]], level: key(n), up: up(n), base: mean(every), hist: by.length >= 8 ? { ep, avg: mean(by) } : null }
}

// ── 재료 ── 판정이 왜 그런지. 점수는 모두 '높을수록 주식에 유리'로 방향을 맞췄다
function Parts({ d }) {
  const v = (code) => d.parts[code]?.close ?? 0
  const { liq, inf, fuel } = d
  const rows = [
    { name: '돈의 값', sub: '금리 · 환율 · 회사채', v: v('env_l'), up: '금리가 낮고 원화가 강할수록 높아요',
      raw: [['국고채 10년', liq.raw_us10y, '%', 2], ['원/달러', liq.raw_usdkrw, '원', 0], ['회사채−국채', liq.raw_credit, '%p', 2]] },
    { name: '물가', sub: '유가 · 곡물 · 구리 · 기대인플레', v: v('env_i'), up: '물가 압력이 낮을수록 높아요',
      raw: [['유가', inf.raw_wti, '달러', 1], ['구리', inf.raw_copper, '달러', 2]] },
    { name: '들어오는 돈', sub: '시중 통화량 · 외국인', v: v('env_f'), up: '통화량이 늘고 외국인이 살수록 높아요',
      raw: [['통화량 증가율', fuel.raw1, '%', 1], ['외국인 순매수(월)', fuel.raw2, '조원', 1]], when: fuel.dt.slice(0, 7) },
  ]
  return (
    <section className="card">
      <h2>판정에 들어간 세 가지</h2>
      <div className="parts">
        {rows.map((r) => (
          <div key={r.name} className="part">
            <div className="pt-head"><b>{r.name}</b><span>{r.sub}</span></div>
            <div className="pt-bar"><div><i style={{ width: `${r.v}%` }} /></div><b>{Math.round(r.v)}</b></div>
            <p>{r.raw.filter((x) => x[1] != null).map(([n, v, u, dg]) => `${n} ${v.toLocaleString(undefined, { maximumFractionDigits: dg, minimumFractionDigits: dg })}${u}`).join(' · ')}</p>
            <p className="dim">{r.up}{r.when && <> · <b>{r.when.replace('-', '년 ')}월</b> 자료(두 달쯤 늦게 나와요)</>}</p>
          </div>
        ))}
      </div>
      <p className="note">각각 자기 과거와 견준 0~100이고, 셋의 평균이 지난 3년 중 몇 번째인지가 위의 판정이에요.
        하나씩 따로 보면 앞날을 거의 못 맞혔습니다. <b>셋을 합쳤을 때만 의미가 있었어요.</b></p>
    </section>
  )
}

function Method() {
  return (
    <details className="card fold">
      <summary>어떻게 계산하고, 어디까지 믿을 수 있나</summary>
      <ul>
        <li><b>자료</b> — 금리·회사채·통화량·외국인 매매·경기지수는 한국은행, 기대인플레는 미국 연준, 유가·곡물·구리·환율·코스피는 야후, 종목 시세는 한국거래소.</li>
        <li><b>늦게 나오는 자료는 나온 날부터</b> 썼어요. 통화량과 외국인 매매는 두 달 뒤, 미국 시세는 하루 뒤로 밀어 계산합니다.</li>
        <li><b>한계</b> — 약 10년치뿐이고, 이 조합 자체를 같은 자료로 골랐습니다. 실제 성적은 표보다 못할 수 있어요.</li>
        <li><b>2026-12-23에 고친 것</b> — 외국인 순매수가 금액이 아니라 주식 수로 들어가 있던 오류를 바로잡았고, 기대인플레를 어림값에서 실제 값으로 바꿨습니다.</li>
      </ul>
    </details>
  )
}
