// 여러 화면이 같이 쓰는 것 — 자료 읽기, 숫자 표기, 종목 한 줄로 합치기
import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

// 수익률 색은 한국 관례(빨강 = 상승, 파랑 = 하락)로 모든 화면이 같다
export const UP = 'var(--up)', DN = 'var(--dn)'
export const MK_KO = { US: '미국', KOSPI: '코스피', KOSDAQ: '코스닥', KONEX: '코넥스' }
export const SECTOR_KO = {
  Technology: '기술', Industrials: '산업재', Healthcare: '헬스케어',
  'Financial Services': '금융', 'Consumer Cyclical': '경기소비재',
  'Basic Materials': '소재', 'Consumer Defensive': '필수소비재',
  'Communication Services': '커뮤니케이션', Energy: '에너지',
  'Real Estate': '부동산', Utilities: '유틸리티',
}

// 원 단위 금액 → 조·억. 적자(음수)도 같은 규칙
export const won = (v, d = 1) => {
  if (v == null) return '—'
  const a = Math.abs(v), s = v < 0 ? '-' : ''
  if (a >= 1e12) return s + (a / 1e12).toFixed(d) + '조'
  if (a >= 1e8) return s + Math.round(a / 1e8).toLocaleString() + '억'
  return s + Math.round(a / 1e4).toLocaleString() + '만'
}
export const cap = (v, cur) => (v == null ? '—' : cur === 'USD'
  ? (v >= 1e12 ? '$' + (v / 1e12).toFixed(2) + 'T' : '$' + Math.round(v / 1e9) + 'B') : won(v))
export const pct = (v, d = 0) => (v == null ? '—' : (v * 100).toFixed(d) + '%')
export const sign = (v, d = 0) => (v == null ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(d) + '%')
export const num = (v, d = 1) => (v == null ? '—' : v.toFixed(d))
export const signed = (v, d = 1, u = '%') => (v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(d) + u)

// PostgREST 는 한 번에 1,000행까지만 준다. order 는 반드시 겹치지 않는 순서로 — 안 그러면 쪽 경계에서 빠지거나 겹친다
export async function readAll(table, cols, orders, where = (q) => q) {
  let out = [], from = 0
  for (;;) {
    let q = where(supabase.from(table).select(cols))
    for (const o of orders) q = q.order(o)
    const { data, error } = await q.range(from, from + 999)
    if (error) throw error
    out = out.concat(data || [])
    if (!data || data.length < 1000) return out
    from += 1000
  }
}

// load() 를 한 번 부르고 { data, state } 로 돌려준다. deps 가 바뀌면 다시 부른다
export function useLoad(load, deps) {
  const [r, setR] = useState({ data: null, state: 'loading' })
  useEffect(() => {
    let alive = true
    setR({ data: null, state: 'loading' })
    load().then((data) => { if (alive) setR({ data, state: 'ok' }) })
      .catch((e) => { console.error(e); if (alive) setR({ data: null, state: 'error' }) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return r
}

export function Gate({ state, children }) {
  if (state === 'loading') return <div className="col-msg">불러오는 중…</div>
  if (state === 'error') return <div className="col-msg">자료를 불러오지 못했어요. 잠시 뒤 새로고침해 주세요.</div>
  return children()
}

// ── 종목 합치기 ──
// 기업 점수(fin_score, DART) · 시세와 섹터(stock_meta) · 구루식 조건(guru_picks) · 관심종목(watch)을 종목당 한 줄로.
// 「종목 후보」와 「내 종목」이 같은 줄을 쓴다 — 화면마다 따로 읽으면 같은 종목이 다른 숫자로 보인다.
let stocksOnce = null
export function loadStocks() {
  stocksOnce ||= (async () => {
    const [score, meta, picks, watch] = await Promise.all([
      readAll('fin_score', '*', ['code']),
      readAll('stock_meta', 'code,name,market,sector,close,marcap,per,pbr,roe,op_margin,div_yield,updated_at', ['code']),
      readAll('guru_picks', '*', ['guru', 'code']),
      readAll('watch', '*', ['code']),
    ])
    const m = new Map()
    const row = (code) => { let r = m.get(code); if (!r) { r = { code, gurus: {} }; m.set(code, r) } return r }
    for (const s of meta) Object.assign(row(s.code), s, { cap: s.marcap, currency: 'KRW' })
    for (const s of score) {
      const r = row(s.code), per = r.per, pbr = r.pbr, inMeta = r.cap != null
      Object.assign(r, s, { cap: r.cap ?? s.mktcap, currency: 'KRW', scored: true })
      // PER·PBR 은 시총 상위 500이면 stock_meta(지배주주 몫·우선주 보정)가 더 정확하다. 거기 없는 종목만 fin_score 값
      r.per = inMeta ? per : s.per ?? null
      r.pbr = inMeta ? pbr : s.pbr ?? null
    }
    for (const p of picks) {
      const r = row(p.code)
      r.gurus[p.guru] = p
      if (!r.name) Object.assign(r, { name: p.name, market: p.market, sector: p.sector, cap: p.marcap,
        currency: p.currency, per: p.per, pbr: p.pbr, roe: p.roe, op_margin: p.op_margin, fiscal_q: p.fiscal_q })
    }
    for (const w of watch) row(w.code).watch = w
    return [...m.values()].filter((r) => r.name).sort((a, b) => (b.cap || 0) - (a.cap || 0))
  })().catch((e) => { stocksOnce = null; throw e })
  return stocksOnce
}
