// 「캡처로 보기」의 계산 — 캡처에서 읽은 값으로 종목을 찾고(match), 앱 시세 위에 놓아 보고(look), AI 에게 건넬 사실 목록을 만들고(facts),
// 돌아온 문장을 검사한다(tidy). 숫자는 전부 여기서 나온다. AI 는 계산하지 않는다.
import R from './checkStats.json'
import P from './snapStats.json'
import { MONEY, SIGS, moneyOf, past } from './Check'
import { CK_AXES, CK_FLAG, badFlags } from './CheckDetail'
import { factors } from './adjust'
import { GURUS } from './gurus'
import { ENV_ST, num, pct, sign, won } from './lib'

const DAY = 864e5, p100 = (v) => Math.round(v * 100)
const krw = (v) => Math.round(v).toLocaleString() + '원'
const near = (a, b, d = 0.002) => Math.abs(a / b - 1) < d

// ── 어느 종목인가 ──
// 이름은 띄어쓰기와 기호를 빼고 똑같을 때만 저절로 잇는다. '삼성전자우'를 '삼성전자'로 잇거나 한 자리 틀린 코드로
// 엉뚱한 회사를 보여주면 안 되므로, 조금이라도 어긋나면 list 로 돌려주고 사람이 고르게 한다
const key = (t) => (t || '').toLowerCase().replace(/[\s.,·&()㈜-]/g, '')
export function match(r, rows) {
  const n = key(r.name), c = (r.code || '').trim().toUpperCase().replace(/^A(?=\d{6}$)/, '')
  const a = c && rows.find((s) => s.code === c), same = n ? rows.filter((s) => key(s.name) === n) : []
  const live = same.filter((s) => s.chk || s.cap), b = live.length ? live : same      // 이름이 같으면 지금 거래되는 쪽
  if (a && (!n || a.market === 'US' || same.includes(a))) return { s: a, list: [] }
  if (!a && b.length === 1) return { s: b[0], list: [] }
  const like = n.length < 2 ? [] : rows.map((s) => [s, key(s.name)]).filter(([, k]) => k.length > 1 && (k.includes(n) || n.includes(k)))
    .sort((x, y) => Math.abs(x[1].length - n.length) - Math.abs(y[1].length - n.length)).map(([s]) => s)
  return { s: null, list: [...new Set([a, ...b, ...like].filter(Boolean))].slice(0, 6) }
}

// ── 앱 시세 위에 놓아 보기 ──
// r: 캡처에서 읽은 값, px: stock_daily 1년 남짓(오래된 것부터), adj: stock_adj.
// seen 읽은 가격이 앱 시세와 이어지나 · far 너무 달라서 계산하지 않음 · odd 거래량과 거래대금이 서로 안 맞음
export function look(r, px = [], adj = [], now = Date.now()) {
  const L = {}, p = r.price, last = px[px.length - 1]
  if (!(p > 0)) return L
  if (!last) {                                                    // 앱에 시세가 없으면(미국·ETF) 캡처에 적힌 52주 값이라도 쓴다
    if (r.low52 > 0 && r.high52 > r.low52) L.place = place(p, r.low52, r.high52)
    return L
  }
  const same = near(p, last.close)                                // 앱의 마지막 거래일을 캡처했다
  L.last = last
  L.seen = same || (r.change_pct != null && near(p / (1 + r.change_pct / 100), last.close))
  L.far = Math.abs(Math.log(p / last.close)) > Math.log(1.3)
  if (L.far) return L

  const f = factors(px, adj), from = new Date(Date.parse(last.dt) - 365 * DAY).toISOString().slice(0, 10)
  const year = px.map((x, i) => ({ dt: x.dt, c: x.close * f[i] })).filter((x) => x.dt >= from), v = year.map((x) => x.c)
  const young = Date.parse(year[0].dt) - Date.parse(from) > 20 * DAY       // 상장한 지 1년이 안 됐다
  L.place = place(p, Math.min(...v), Math.max(...v), young ? year[0].dt : null)
  if (!young && L.place.at != null) {
    const q = P.pos.q[P.pos.cut.filter((x) => L.place.at >= x).length], d = Math.round(Math.abs(q.same))
    L.place.past = `이 구간에서 산 종목은 과거 100개 중 ${q.loss}개가 여섯 달 뒤 20% 넘게 떨어져 있었어요(전체는 ${P.pos.all}개). `
      + `위험 신호 수가 같은 종목끼리 견주면 ${d ? `차이가 ${d}개뿐이라` : '차이가 없어서'} 자리만 보고 가려내기는 어려워요.`
  }

  // 거래: 하루 거래대금(없으면 거래량 × 가격)을 앞선 20거래일 평균과 견준다. 하루 등락은 30%까지라 둘이 그보다 더 어긋나면 잘못 읽은 것
  const days = (same ? px.slice(0, -1) : px).slice(-20).map((x) => x.tval).filter((x) => x > 0)
  const base = days.length >= 10 ? days.reduce((a, b) => a + b, 0) / days.length : null
  const val = r.value > 0 ? r.value : null, byVol = r.volume > 0 ? r.volume * p : null, day = r.volume_of === 'day'
  L.odd = !!(val && byVol && day) && !(val / byVol > 0.7 && val / byVol < 1.43)
  if (!base || L.odd) return L
  const kst = new Date(now + 9 * 36e5), week = !val && r.volume_of === 'week' && byVol, t = val ?? (day ? byVol : null)
  if (week) L.trade = { week: true, now: week, base: base * 5, x: week / base / 5 }
  else if (t) {
    L.trade = { now: t, base, x: t / base,                         // open: 장이 열려 있을 때의 값일 수 있다
      open: !same && kst.getUTCDay() % 6 > 0 && (!r.time || (r.time >= '08:00' && r.time < '15:30')) }
    if (L.trade.x >= P.trade.x) {
      L.trade.past = `평소의 ${P.trade.x}배 넘게 거래된 날 산 종목은 과거 100개 중 ${P.trade.q[1].loss}개가 여섯 달 뒤 20% 넘게 떨어져 있었어요(아닌 날은 ${P.trade.q[0].loss}개). 지금까지 남아 있는 종목만으로 잰 값이라 실제는 더 많을 수 있어요.`
    }
  }
  return L
}
function place(p, a, b, since = null) {
  const lo = Math.min(a, p), hi = Math.max(b, p)
  return { lo, hi, at: hi > lo ? (p - lo) / (hi - lo) : null, off: p / hi - 1, since }
}

// ── AI 에게 건넬 사실 ── { k: 화면에 붙일 이름표, t: 문장 }. 여기 없는 것은 AI 도 말하지 못한다
export function facts(s, k, r, L, rv, total) {
  const F = [], add = (tag, ...t) => { const x = t.filter(Boolean).join(' '); if (x) F.push({ k: tag, t: x }) }
  const c = s.chk, us = s.market === 'US', g = us ? Object.values(s.gurus)[0] || {} : s, money = us ? (v) => '$' + v.toLocaleString() : krw
  if (c) {
    const { tier, alt, no, n, why, cell } = past(c, k), weak = tier && alt && alt !== tier
    if (tier) add('환경', `시장 환경 판정은 '${ENV_ST[tier].name}', 100점 만점에 ${Math.round(k.env.close)}점이에요(${k.env.dt}).`,
      weak && `물가를 3년 기준으로 재면 '${ENV_ST[alt].name}'으로 바뀌어서 이 판정은 약해요.`)
    add('과거 비율', cell ? `지금과 조건이 같던 종목(환경 '${ENV_ST[tier].name}', 위험 신호 ${c.s.length}개)은 100개 중 ${cell.loss}개가 여섯 달 뒤 20% 넘게 떨어져 있었어요. 산 달에 따라 ${cell.lo}개에서 ${cell.hi}개까지 달랐고, 모든 종목의 평균은 ${R.all.loss}개예요.`
      : `이 종목에는 과거 비율을 붙일 수 없어요. ${why}`, cell && weak && `환경을 '${ENV_ST[alt].name}'으로 보면 ${R.env[alt].count[n].loss}개예요.`)
    for (const x of SIGS) {
      if (!c.u.includes(x.key)) add(x.name, `위험 신호 '${x.name}': ${c.s.includes(x.key) ? '걸렸어요' : '걸리지 않았어요'}. 지금 값은 ${x.val(c)}. 기준은 ${x.rule}.`)
      else if (no.includes(x)) add(x.name, `위험 신호 '${x.name}': 알 수 없어요. ${x.none}.`)
    }
    const m = moneyOf(c.x)
    if (m) add('업종의 돈', `같이 움직이는 ${c.pr.length}종목의 거래대금 비중은 지난 1년 평균의 ${c.x.toFixed(2)}배로 '${MONEY[m][0]}'이에요. ${MONEY[m][1]}`)
  } else add('점검', us ? '미국 종목은 위험 신호와 과거 비율이 이 앱에 없어요.' : '매일 시세를 모으지 않는 종목이라 위험 신호와 과거 비율이 없어요.')
  const bad = badFlags(s), etc = (s.flags || []).filter((x) => !bad.includes(x)), say = (x) => `${x}(${CK_FLAG[x.split(' ')[0]]?.d || '설명 없음'})`
  if (bad.length) add('존립 문제', `회사의 존립이 걸린 표시가 있어요: ${bad.map(say).join(', ')}.`)
  else if (s.score != null) add('존립 문제', '자본잠식, 계속기업 불확실성, 부도·회생 공시 같은 존립 문제 표시는 없어요.')
  if (s.score != null) {
    add('회사 체력', `기업 점수는 100점 만점에 ${num(s.score)}점, ${total}개 중 ${s.rank}위예요(${CK_AXES.filter((a) => a.key !== 's_cash' && s[a.key] != null).map((a) => `${a.name} ${num(s[a.key], 0)}점`).join(', ')}).`,
      '이 점수는 가격이 싼지는 보지 않아요.')
  }
  const list = (...t) => t.filter(Boolean).join(', '), grow = list(g.rev_growth != null && `매출 ${sign(g.rev_growth)}`, g.earn_growth != null && `이익 ${sign(g.earn_growth)}`)
  const biz = us ? list(grow && `1년 전과 견준 ${grow}`, g.op_margin != null && `영업이익률 ${pct(g.op_margin)}`, g.roe != null && `ROE ${pct(g.roe)}`)
    : list(g.op_g != null && `최근 4분기 영업이익 ${sign(g.op_g)}(1년 전 대비)`, g.op_margin != null && `영업이익률 ${pct(g.op_margin)}`, g.debt_ratio != null && `부채비율 ${num(g.debt_ratio, 0)}%`)
  add('실적', biz && `${biz}.`)
  add('가격 수준', g.per != null && `PER ${num(g.per)}배(시가총액 ÷ 순이익, 낮을수록 이익에 비해 싸요).`, g.pbr != null && `PBR ${num(g.pbr, 2)}배(시가총액 ÷ 자본, 낮을수록 장부가에 비해 싸요).`)
  const hit = GURUS.filter((x) => s.gurus[x.key])
  if (hit.length) add('투자자 조건', `유명 투자자가 책에 쓴 조건에 걸려요: ${hit.map((x) => `${x.name} ${s.gurus[x.key].rank}위(${x.tagline})`).join(', ')}. 그 사람이 실제로 샀다는 뜻은 아니에요.`)
  if (L.place?.at != null) {
    const { lo, hi, at, off, since, past: was } = L.place
    add('자리', `지금 가격은 ${money(r.price)}이고, ${since ? `${since}부터의 종가` : L.last ? '최근 1년 종가' : '52주'} 최저 ${money(lo)}, 최고 ${money(hi)} 사이에서 아래로부터 ${p100(at)}% 자리예요. 최고보다 ${sign(off, 1)}.`, was)
  }
  if (L.trade) {
    const { week, now, base, x, open, past: was } = L.trade
    add('거래', week ? `캡처에 보이는 한 주 거래는 약 ${won(now)} 원으로 평소 한 주(${won(base)} 원)의 ${num(x)}배예요. 한 주가 끝나지 않았다면 더 늘어요.`
      : `캡처한 날 거래대금은 ${won(now)} 원으로 평소 하루(${won(base)} 원)의 ${num(x)}배예요.`, open && '장이 열려 있을 때의 값이라면 하루가 끝날 때 더 늘어요.', was)
  }
  if (etc.length) add('눈에 띈 점', `보고서와 공시에서 눈에 띈 점(참고): ${etc.map(say).join(', ')}.`)
  if (rv) add('보고서', `최근 분기보고서(${rv.fiscal_q})에서 바뀐 점: ${rv.summary.replace(/\s*\n\s*/g, ' ')}`)
  add('자료 날짜', !us && k.dt && `앱의 시세는 ${k.dt}까지예요.`, s.fiscal_q && `재무는 ${s.fiscal_q}까지의 보고서예요.`, '그 뒤에 나온 공시와 뉴스는 이 자료에 없어요.')
  return F
}

// ── 돌아온 문장 검사 ── 근거로 든 사실에 없는 숫자가 있거나, 근거가 없거나, 사라·팔라는 말이 섞인 문장은 뺀다
const nums = (t) => (t.match(/\d[\d,]*(\.\d+)?/g) || []).map((x) => +x.replace(/,/g, ''))
const BAN = /(사|파)(세요|는 게 좋|는 것이 좋|도 (돼|되|괜찮|좋))|살 만(해|하)|기다리세요|매수|매도|목표 ?(주가|가)|지지선|저항선/
export function tidy(out, F) {
  let cut = 0
  const ok = (x) => {
    const src = x.from.map((i) => F[i - 1]), have = new Set(src.flatMap((f) => (f ? nums(f.t) : [])))
    const good = src.length > 0 && src.every(Boolean) && !BAN.test(x.text) && nums(x.text).every((v) => have.has(v))
    if (!good) cut++
    return good
  }
  const [good, bad, ask] = [out.good, out.bad, out.ask].map((l) => l.filter(ok).slice(0, 4))
  return { head: ok(out.head) ? out.head : null, good, bad, ask, cut }
}
