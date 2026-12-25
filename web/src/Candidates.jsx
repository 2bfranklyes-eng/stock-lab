// 「종목 후보」 — 재무가 튼튼한 회사와 구루식 조건에 걸린 회사를 표 하나에서 본다.
// 예전엔 종목·구루·기업 점검이 세 화면이라 같은 회사를 세 번 찾아야 했다. 여기서는 종목당 한 줄이다.
import { useMemo, useRef, useState } from 'react'
import { Limits, SIGS, SigChips, isClean } from './Check'
import { CK_AXES, CK_FLAG, CheckDetail, CkFlags, badFlags } from './CheckDetail'
import Snap from './Snap'
import { GURUS } from './gurus'
import { ENV_BAD, Gate, MK_KO, SECTOR_KO, cap, loadCheck, loadStocks, num, pct, sign, useLoad } from './lib'

const AXES = CK_AXES.filter((a) => a.key !== 's_cash')      // 현금 축은 점수에 안 들어간다 — 상세에서만 보여준다
const COLS = [
  { key: 'per', name: 'PER', f: (v) => num(v), low: true, hint: '시가총액 ÷ 순이익. 낮을수록 이익에 비해 싸다. 적자면 비어 있다' },
  { key: 'pbr', name: 'PBR', f: (v) => num(v, 2), low: true, hint: '시가총액 ÷ 자본. 낮을수록 장부가에 비해 싸다' },
  { key: 'op_g', name: '영업이익 증가', f: (v) => sign(v), hint: '최근 4분기 합, 1년 전 대비' },
  { key: 'op_margin', name: '영업이익률', f: (v) => pct(v), hint: '최근 4분기 영업이익 ÷ 매출' },
  { key: 'debt_ratio', name: '부채비율', f: (v) => (v == null ? '—' : v.toFixed(0) + '%'), low: true, hint: '총부채 ÷ 자본. 낮을수록 안전' },
]
const STEP = 50

const loadAll = async () => { const [stocks, check] = await Promise.all([loadStocks(), loadCheck()]); return { stocks, env: check.env } }

export default function Candidates() {
  const { data, state } = useLoad(loadAll, [])
  return (
    <>
      <header>
        <h1>종목 후보</h1>
        <p className="lead">회사 체력(기업 점수)과 유명 투자자들이 책에 쓴 조건을 한 표에서 봅니다.
          <b> 사라는 추천이 아니라 살펴볼 순서</b>예요.</p>
      </header>
      <Gate state={state}>{() => <Body {...data} />}</Gate>
    </>
  )
}

function Body({ stocks, env }) {
  const [market, setMarket] = useState('KR')
  const [guru, setGuru] = useState(null)
  const [clean, setClean] = useState(false)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState(null)          // null = 기본 순서(점수 순위, 구루를 고르면 그 구루의 순위)
  const [n, setN] = useState(STEP)
  const [sel, setSel] = useState(null)
  const [extra, setExtra] = useState(null)        // 캡처로 찾았지만 아래 목록에는 없는 종목
  const top = useRef(null)

  const g = GURUS.find((x) => x.key === guru)
  const us = market === 'US'
  const inMarket = useMemo(() => stocks.filter((s) => (s.market === 'US') === us), [stocks, us])
  const rows = useMemo(() => {
    const k = q.trim().toLowerCase()
    const list = inMarket.filter((s) => {
      if (k) return s.name.toLowerCase().includes(k) || s.code.toLowerCase().includes(k)   // 찾을 땐 다른 거르기를 무시한다
      if (guru && !s.gurus[guru]) return false
      if (!guru && s.rank == null && !Object.keys(s.gurus).length) return false
      if (clean && !(isClean(s.chk) && !badFlags(s).length)) return false
      return true
    })
    const val = (s) => (sort ? s[sort.key] : guru && s.gurus[guru] ? s.gurus[guru].rank
      : us ? -Object.keys(s.gurus).length : s.rank)
    const asc = sort ? sort.asc : true
    return list.sort((a, b) => {
      const x = val(a), y = val(b)
      if (x == null) return y == null ? 0 : 1     // 값이 없으면 방향과 무관하게 뒤로
      if (y == null) return -1
      return asc ? x - y : y - x
    })
  }, [inMarket, guru, clean, q, sort, us])
  const counts = useMemo(() => Object.fromEntries(GURUS.map((x) => [x.key, inMarket.filter((s) => s.gurus[x.key]).length])), [inMarket])

  const change = (f) => (v) => { f(v); setSort(null); setN(STEP) }
  const click = (c) => setSort((s) => (s?.key === c.key ? { key: c.key, asc: !s.asc } : { key: c.key, asc: !!c.low }))
  const head = (c) => (
    <th key={c.key} title={c.hint} aria-sort={sort?.key === c.key ? (sort.asc ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => click(c)}>{c.name}{sort?.key === c.key ? (sort.asc ? ' ▲' : ' ▼') : ''}</button></th>
  )
  const pick = (code) => {
    setSel(code)
    setTimeout(() => top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }
  const s = sel && (stocks.find((x) => x.code === sel) || (extra?.code === sel && extra))

  return (
    <>
      {env && env.close <= ENV_BAD && (
        <p className="note owarn-inline">⚠️ <b>지금 환경은 '불리'예요.</b> 좋은 회사도 이런 때는 같이 떨어진 적이 많습니다. <a href="#env">환경 보기</a></p>
      )}
      <Snap stocks={stocks} onPick={(x) => { setExtra(x); setSel(x.code) }} />
      <div ref={top} className="anchor" />
      {s && (s.market === 'US' ? <UsDetail s={s} onClose={() => setSel(null)} />
        : <CheckDetail key={s.code} s={s} w={s.watch} onClose={() => setSel(null)}><GuruLines s={s} /></CheckDetail>)}

      <section className="card">
        <div className="filters">
          <div className="seg">
            {[['KR', '한국'], ['US', '미국 S&P500']].map(([k, v]) => (
              <button key={k} className={market === k ? 'on' : ''} onClick={() => change(setMarket)(k)}>{v}</button>
            ))}
          </div>
          <input className="scr-q" placeholder="종목명 · 코드로 찾기" aria-label="종목 찾기" value={q}
            onChange={(e) => { setQ(e.target.value); setN(STEP) }} />
        </div>
        <div className="seg">
          <button className={!guru ? 'on' : ''} onClick={() => change(setGuru)(null)}>{us ? '전체' : '기업 점수순'}</button>
          {GURUS.map((x) => (
            <button key={x.key} className={guru === x.key ? 'on' : ''} title={x.tagline} onClick={() => change(setGuru)(x.key)}>
              {x.name} {counts[x.key]}</button>
          ))}
          {!us && <label className="check"><input type="checkbox" checked={clean} onChange={(e) => { setClean(e.target.checked); setN(STEP) }} /> 위험 신호 없는 종목만</label>}
        </div>

        {g ? (
          <div className="guru-box">
            <p><b>{g.name} — {g.tagline}.</b> {g.idea}</p>
            <p className="guru-rules">{g.rules.map((r) => <span key={r}>{r}</span>)}</p>
            {g.caveat && <p className="note">{g.caveat}</p>}
            <p className="note">이 사람이 실제로 산 종목이 아니라, 책에 쓴 조건을 숫자로 옮겨 걸러 본 결과예요. 코스피·코스닥·미국마다 따로 순위를 매겨 상위 40개까지 담습니다.</p>
          </div>
        ) : us && <p className="note">미국은 기업 점수가 없어 구루식 조건에 걸린 종목만 보여요. 여러 조건에 겹칠수록 위에 있습니다.</p>}

        <div className="scr-wrap">
          <table className="stats scr ck-tbl">
            <thead>
              <tr>
                <th>#</th><th className="l">종목</th>
                {g && <th title={g.scoreDesc}>{g.scoreLabel}</th>}
                {!us && head({ key: 'score', name: '점수', hint: '성장·수익성·건전성 백분위의 평균(0~100)' })}
                {!us && AXES.map(head)}
                {COLS.filter((c) => !us || (c.key !== 'op_g' && c.key !== 'debt_ratio')).map(head)}
                <th className="l">걸린 조건</th>
                {!us && <th className="l">위험 신호</th>}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, n).map((r) => (
                <tr key={r.code} className={sel === r.code ? 'ck-sel' : ''} onClick={() => pick(r.code)}>
                  <td className="gr">{(g ? r.gurus[g.key]?.rank : r.rank) ?? '—'}</td>
                  <td className="scr-name"><button className="nm">{r.name}</button>
                    <span>{us ? r.code : MK_KO[r.market] || r.market} · {cap(r.cap, r.currency)}{r.sector && ` · ${SECTOR_KO[r.sector] || r.sector}`}</span></td>
                  {g && <td className="gscore">{r.gurus[g.key]?.score == null ? '—' : g.scoreFmt(r.gurus[g.key].score)}</td>}
                  {!us && <td className="gscore">{num(r.score)}</td>}
                  {!us && AXES.map((a) => <td key={a.key}>{num(r[a.key], 0)}</td>)}
                  {COLS.filter((c) => !us || (c.key !== 'op_g' && c.key !== 'debt_ratio')).map((c) => <td key={c.key}>{c.f(r[c.key])}</td>)}
                  <td className="l">{GURUS.filter((x) => r.gurus[x.key]).map((x) => <i key={x.key} className="gdup">{x.short}</i>)}</td>
                  {!us && <td className="ck-flags"><SigChips c={r.chk} /><CkFlags flags={badFlags(r)} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p className="note">조건에 맞는 종목이 없어요.{q && ' 시가총액 500억 아래이거나 거래가 적은 종목은 자료가 없습니다.'}</p>}
        {rows.length > n && <button className="more" onClick={() => setN(n + STEP)}>{rows.length - n}개 더 있어요 · 더 보기</button>}
      </section>

      <details className="card fold">
        <summary>점수와 표시를 읽는 법</summary>
        <ul>
          <li><b>기업 점수</b> — 성장·수익성·건전성을 전체 상장사 안에서 0~100으로 매겨 평균했어요. 시가총액 500억·하루 거래 5억 이상, 금융업 제외.</li>
          <li><b>가격은 점수에 없어요.</b> 좋은 회사인지만 봅니다. 비싼지는 PER·PBR로 따로 보세요.</li>
          <li><b>과거 성적</b> — 2017~2026년에 점수 상위 180종목은 시장보다 연 5.3% 나았어요. 같은 자료로 고른 방법이라 앞으로는 더 작을 수 있습니다.</li>
          <li><b>업종 차이</b> — 원래 이익률이 낮은 유통이나 부채가 많은 건설·조선은 점수가 낮게 나와요.</li>
          <li><b>자료 시점</b> — 재무는 분기가 끝나고 45~90일 뒤에 나오고, 이 표는 매주 토요일에 바뀝니다.</li>
        </ul>
      </details>
      {!us && (
        <details className="card fold">
          <summary>위험 신호를 읽는 법</summary>
          <p className="note">걸린 수가 많을수록 여섯 달 뒤 크게 잃은 종목이 많았던 네 가지예요. 종목을 누르면 지금 조건에서의 과거 비율이 나옵니다.</p>
          <p className="note">{SIGS.map((x) => <span key={x.key} className="ck-legend"><i className="ck-flag warn">{x.name}</i>{x.rule}</span>)}
            {Object.entries(CK_FLAG).filter(([, v]) => v.lv === 'bad').map(([k, v]) => <span key={k} className="ck-legend"><i className="ck-flag bad">{k}</i>{v.d}</span>)}</p>
          <Limits />
        </details>
      )}
    </>
  )
}

function GuruLines({ s }) {
  const hit = GURUS.filter((g) => s.gurus[g.key])
  if (!hit.length) return null
  return (
    <>
      <h3 className="ck-h3">걸린 구루식 조건</h3>
      <ul className="plain">{hit.map((g) => (
        <li key={g.key}><b>{g.name}</b> {s.gurus[g.key].rank}위 · {g.tagline} · {g.scoreLabel} {g.scoreFmt(s.gurus[g.key].score)}</li>
      ))}</ul>
    </>
  )
}

function UsDetail({ s, onClose }) {
  const p = Object.values(s.gurus)[0] || {}
  const cells = [['PER', num(p.per)], ['PBR', num(p.pbr, 2)], ['ROE', pct(p.roe)], ['영업이익률', pct(p.op_margin)],
    ['매출 증가', sign(p.rev_growth)], ['이익 증가', sign(p.earn_growth)], ['12개월 주가', sign(p.mom_12m)], ['최고가 대비', p.off_high == null ? '—' : sign(p.off_high - 1)]]
  return (
    <section className="card ck-detail">
      <div className="ck-head"><h2>{s.name}</h2><span className="note">{s.code} · {cap(s.cap, 'USD')} · {SECTOR_KO[s.sector] || s.sector}</span>
        <button className="ck-close" onClick={onClose} aria-label="닫기">✕</button></div>
      <div className="cells">{cells.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>
      <GuruLines s={s} />
      <p className="note">미국 종목은 분기 추이와 보고서 요약이 없어요. 숫자는 야후 파이낸스 값입니다.</p>
    </section>
  )
}
