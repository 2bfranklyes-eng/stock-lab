// 「캡처로 보기」의 계산 — 캡처에서 읽은 값으로 종목을 찾고(match), 앱 시세 위에 놓아 보고(look), AI 에게 건넬 사실 목록을 만들고(facts),
// 돌아온 문장을 검사한다(tidy). 앱 자료의 숫자는 전부 여기서 나온다. AI 는 계산하지 않는다.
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

// ── 사진마다 읽은 것 ── 번호대로 하나씩 맞추고, 화면과 서버 한도를 넘지 않게 줄 수와 길이를 자른다
export const KIND = { now: '현재가', minute: '당일 차트', day: '일봉', week: '주봉', month: '월봉', investor: '투자자별 매매', book: '호가', finance: '재무', mixed: '여러 차트', other: '기타' }
const short = (t) => (t.length > 120 ? t.slice(0, 120).replace(/\s\S*$/, '') + '…' : t)      // 숫자 가운데가 잘려 다른 숫자가 되지 않게 띄어쓴 곳에서 자른다
export const readPics = (pics, n) => Array.from({ length: n }, (_, i) => {
  const x = pics.find((v) => v.no === i + 1), cut = (l, k) => [...new Set((x?.same ? l : []).map((t) => short(t.replace(/\s+/g, ' ').trim())).filter(Boolean))].slice(0, k)
  return { no: i + 1, kind: KIND[x?.kind] ? x.kind : 'other', same: !!x?.same, miss: !x, span: x?.span || '', nums: cut(x?.nums, 8), seen: cut(x?.seen, 5) }
})
export const hasLines = (r) => (r.pics || []).some((x) => x.nums.length + x.seen.length)

// ── 과거 비율 한 문장 ── gap 은 위험 신호 수가 같은 종목끼리만 견준 차이다. 이미 있는 신호와 겹치는 것을 새 위험처럼 말하지 않게 늘 같이 적는다
const bin = (t, x) => t.cut.filter((v) => x >= v).length
const was = (what, t, q) => `${what} 종목은 과거 100개 중 ${q.loss}개가 여섯 달 뒤 20% 넘게 떨어져 있었어요(전체는 ${t.all}개). `
  + (q.gap ? `위험 신호 수가 같은 종목끼리 ${(q.loss - t.all) * q.gap > 0 ? '견줘도' : '견주면'} ${Math.abs(q.gap)}개 ${q.gap > 0 ? '더 많았' : '더 적었'}어요.` : '위험 신호 수가 같은 종목끼리 견주면 차이가 거의 없어서, 이것만 보고 가려내기는 어려워요.')
  + (t.stocks ? ' 지금까지 남아 있는 종목만으로 잰 값이라 실제는 더 많을 수 있어요.' : '')
// 오르내린 폭: 차이가 뚜렷했던 구간일 때만 말한다
const moved = (t, x, when, tail) => {
  const i = bin(t, x), q = t.q[i], a = p100(t.cut[i - 1]), b = p100(t.cut[i])
  return q.gap ? was(when + (i === 0 ? `${-b}% 넘게 떨어진` : i === t.cut.length ? `${a}% 넘게 오른` : a < 0 && b > 0 ? `${b}% 안쪽으로 움직인` : a < 0 ? `${-b}~${-a}% 떨어진` : `${a}~${b}% 오른`) + tail, t, q) : null
}

// ── 앱 시세 위에 놓아 보기 ──
// r: 캡처에서 읽은 값, px: stock_daily 1년 남짓(오래된 것부터), adj: stock_adj, kospi: 코스피 종가.
// p 견줄 가격 · auto 사진에 현재가가 없어 앱의 종가를 썼나 · seen 읽은 가격이 앱 시세와 이어지나 · far 너무 달라서 계산하지 않음 · odd 거래량과 거래대금이 서로 안 맞음
export function look(r, { px = [], adj = [], kospi = [] } = {}, now = Date.now()) {
  const last = px[px.length - 1], own = r.price > 0, p = own ? r.price : last?.close
  if (!(p > 0)) return {}
  const L = { p, auto: !own }, chg = r.change_pct == null ? null : r.change_pct / 100
  if (!last) {                                                    // 앱에 시세가 없으면(미국·ETF) 캡처에 적힌 값이라도 쓴다
    if (r.low52 > 0 && r.high52 > r.low52) L.place = place(p, r.low52, r.high52)
    if (chg != null) L.day = { chg }
    return L
  }
  const same = near(p, last.close)                                // 앱의 마지막 거래일을 캡처했다
  L.last = last
  L.seen = same || (chg != null && near(p / (1 + chg), last.close))
  L.far = Math.abs(Math.log(p / last.close)) > Math.log(1.3)
  if (L.far) return L

  const f = factors(px, adj), c = px.map((x, i) => x.close * f[i]), n = c.length
  const from = new Date(Date.parse(last.dt) - 365 * DAY).toISOString().slice(0, 10)
  const at = px.findIndex((x) => x.dt >= from), v = c.slice(at)
  const young = Date.parse(px[at].dt) - Date.parse(from) > 20 * DAY       // 상장한 지 1년이 안 됐다
  L.place = place(p, Math.min(...v), Math.max(...v), young ? px[at].dt : null)
  if (!young && L.place.at != null) L.place.past = was('이 구간에서 산', P.pos, P.pos.q[bin(P.pos, L.place.at)])

  // 흐름: 앱의 종가로 1·3·6·12개월. 코스피는 종목과 같은 날부터 같은 날까지 잰다(Mine.jsx 의 loadMoves 와 같은 이유)
  const ix = Object.fromEntries(kospi.map((x) => [x.dt, x.close])), back = (d) => c[n - 1] / c[n - 1 - d] - 1
  L.flow = [[1, 20], [3, 63], [6, 126], [12, 245]].filter(([, d]) => n > d).map(([m, d]) => {
    const k = ix[last.dt] / ix[px[n - 1 - d].dt] - 1
    return { m, r: back(d), k: Number.isFinite(k) ? k : null }
  })
  L.was = [n > 63 && moved(P.r3, back(63), '최근 석 달에 ', ''), n > 245 && moved(P.r12, back(245), '최근 1년에 ', '')].filter(Boolean)

  // 평균선: 앱의 마지막 종가 기준(캡처한 가격이 아니다). 정배열·역배열은 그 종가, 20일, 60일, 120일 평균이 차례로 놓인 것
  if (n >= 120) {
    const av = (d, e = n) => c.slice(e - d, e).reduce((a, b) => a + b, 0) / d, up = (e) => av(20, e) > av(60, e)
    const w = [c[n - 1], av(20), av(60), av(120)], down = (a) => a.every((x, i) => !i || a[i - 1] > x)
    const turn = Array.from({ length: 20 }, (_, i) => n - i).filter((e) => up(e) !== up(e - 1))
    L.line = { v: w.slice(1), row: down(w) ? 'up' : down([...w].reverse()) ? 'down' : null, turn: turn.length === 1 ? (up(n) ? 'gold' : 'dead') : null }
  }

  // 그날 등락: 앱 시세로 맞춰 본 것(sure)에만 과거 비율을 붙인다 — 등락률 한 자리를 잘못 읽으면 엉뚱한 구간이 된다
  const d = same && n > 1 ? c[n - 1] / c[n - 2] - 1 : chg
  if (d != null) L.day = { chg: d, sure: L.seen, past: L.seen ? moved(P.day, d, '하루에 ', ' 날 산') : null }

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
    if (L.trade.x >= P.trade.x) L.trade.past = was(`평소의 ${P.trade.x}배 넘게 거래된 날 산`, P.trade, P.trade.q[1])
  }
  return L
}
function place(p, a, b, since = null) {
  const lo = Math.min(a, p), hi = Math.max(b, p)
  return { lo, hi, at: hi > lo ? (p - lo) / (hi - lo) : null, off: p / hi - 1, since }
}

// ── AI 에게 건넬 사실 ── { k: 화면에 붙일 이름표, t: 문장 }. 여기 없는 것은 AI 도 말하지 못한다
const ROW = { up: "그날은 종가, 20일, 60일, 120일 평균이 위에서부터 차례로 놓인 '정배열'이었어요.", down: "그날은 120일, 60일, 20일 평균, 종가가 위에서부터 차례로 놓인 '역배열'이었어요." }
const TURN = { gold: "최근 20거래일 안에 20일 평균선이 60일 평균선을 위로 지났어요('골든크로스').", dead: "최근 20거래일 안에 20일 평균선이 60일 평균선을 아래로 지났어요('데드크로스')." }
export function facts(s, k, r, L, rv, total) {
  const F = [], add = (tag, ...t) => { const x = t.filter(Boolean).join(' '); if (x) F.push({ k: tag, t: x }) }
  const c = s.chk, us = s.market === 'US', g = us ? Object.values(s.gurus)[0] || {} : s
  const usd = us && (r.usd ?? true), money = usd ? (v) => '$' + v.toLocaleString() : krw      // 미국 종목도 원으로 보여주는 앱이 있다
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
  const biz = us ? list(grow && `1년 전과 견준 ${grow}`, g.op_margin != null && `영업이익률 ${pct(g.op_margin, 1)}`, g.roe != null && `ROE ${pct(g.roe, 1)}`)
    : list(g.op_g != null && `최근 4분기 영업이익 ${sign(g.op_g)}(1년 전 대비)`, g.op_margin != null && `영업이익률 ${pct(g.op_margin, 1)}`, g.debt_ratio != null && `부채비율 ${num(g.debt_ratio, 0)}%`)
  add('실적', biz && `${biz}.`)
  add('가격 수준', g.per != null && `PER ${num(g.per)}배(시가총액 ÷ 순이익, 낮을수록 이익에 비해 싸요).`, g.pbr != null && `PBR ${num(g.pbr, 2)}배(시가총액 ÷ 자본, 낮을수록 장부가에 비해 싸요).`)
  const hit = GURUS.filter((x) => s.gurus[x.key])
  if (hit.length) add('투자자 조건', `유명 투자자가 책에 쓴 조건에 걸려요: ${hit.map((x) => `${x.name} ${s.gurus[x.key].rank}위(${x.tagline})`).join(', ')}. 그 사람이 실제로 샀다는 뜻은 아니에요.`)

  if (L.flow?.length) add('흐름', `앱의 종가로 ${L.last.dt}까지 잰 오르내림은 ${L.flow.map((x) => `${x.m === 12 ? '12개월(1년)' : `${x.m}개월`} ${sign(x.r, 1)}${x.k == null ? '' : `(코스피 ${sign(x.k, 1)})`}`).join(', ')}예요.`, ...L.was)
  if (L.line) add('평균선', `앱의 마지막 날(${L.last.dt}) 종가는 ${krw(L.last.close)}, 그날까지의 20일 평균은 ${krw(L.line.v[0])}, 60일 평균은 ${krw(L.line.v[1])}, 120일 평균은 ${krw(L.line.v[2])}이에요.`, ROW[L.line.row], TURN[L.line.turn])
  const it = L.auto ? '사진에 현재가가 없어서 앱의 최근 종가로 봤어요. 그 값은' : '지금 가격은'
  if (L.place?.at != null) {
    const { lo, hi, at, off, since, past: was } = L.place
    add('자리', `${it} ${money(L.p)}이고, ${since ? `${since}부터의 종가` : L.last ? '최근 1년 종가' : '52주'} 최저 ${money(lo)}, 최고 ${money(hi)} 사이에서 아래로부터 ${p100(at)}% 자리예요. 최고보다 ${sign(off, 1)}.`, was)
  } else add('자리', `${it} ${money(L.p)}${usd ? '예요' : '이에요'}.`)
  if (L.day) add('그날 등락', L.day.sure ? `${L.auto ? '앱의 마지막 거래일' : '캡처한 날'} 주가는 그 전날보다 ${sign(L.day.chg, 1)} 움직였어요.` : `캡처에 적힌 등락률은 ${sign(L.day.chg, 1)}예요. 앱의 시세로 확인하지는 못했어요.`, L.day.past)
  if (L.trade) {
    const { week, now, base, x, open, past: was } = L.trade
    add('거래', week ? `캡처에 보이는 한 주 거래는 약 ${won(now)} 원으로 평소 한 주(${won(base)} 원)의 ${num(x)}배예요. 한 주가 끝나지 않았다면 더 늘어요.`
      : `캡처한 날 거래대금은 ${won(now)} 원으로 평소 하루(${won(base)} 원)의 ${num(x)}배예요.`, open && '장이 열려 있을 때의 값이라면 하루가 끝날 때 더 늘어요.', was)
  }
  const pics = (r.pics || []).filter((x) => x.nums.length + x.seen.length)
  for (const x of pics) {
    add(`사진 ${x.no}`, `사진 ${x.no}(${KIND[x.kind]}${x.span && `, ${x.span}`})에서 옮긴 것이에요.`, x.nums.length > 0 && `적힌 값: ${x.nums.join(' / ')}.`, x.seen.length > 0 && `눈으로 본 모양: ${x.seen.join(' / ')}.`)
  }
  if ((L.line || pics.some((x) => x.seen.length || ['minute', 'day', 'week', 'month', 'mixed'].includes(x.kind))) && P.none.length) {
    add('차트 모양', `한국 주식의 과거 자료로 재 보니 ${P.none.map((x) => x.name).join(', ')}는 여섯 달 뒤 크게 잃은 비율을 거의 바꾸지 못했어요. 위험 신호 수가 같은 종목끼리 견주면 차이가 100개 중 ${Math.ceil(Math.max(...P.none.map((x) => x.max)))}개 안쪽이었어요. 이런 모양만으로는 좋다 나쁘다를 말할 수 없어요.`,
      pics.some((x) => x.kind === 'minute') && '하루 안의 움직임은 앱에 분 단위 자료가 없어서 재 보지 못했어요.')
  }
  if (pics.some((x) => x.kind === 'investor')) add('누가 샀나', '기관, 외국인, 개인 가운데 누가 샀는지는 이 앱이 한국의 큰 회사들로 재 봤을 때 그 뒤 주가와 뚜렷한 관계가 없었어요. 작은 회사는 재 보지 못했어요.')
  if (etc.length) add('눈에 띈 점', `보고서와 공시에서 눈에 띈 점(참고): ${etc.map(say).join(', ')}.`)
  if (rv) add('보고서', `최근 분기보고서(${rv.fiscal_q})에서 바뀐 점: ${rv.summary.replace(/\s*\n\s*/g, ' ')}`)
  add('자료 날짜', L.last && `앱의 시세는 ${L.last.dt}까지예요.`, s.fiscal_q && `재무는 ${s.fiscal_q}까지의 보고서예요.`, `${L.last || s.fiscal_q ? '그 뒤에 나온 ' : ''}공시와 뉴스는 이 자료에 없어요.`)
  return F
}

// ── 돌아온 문장 검사 ── 근거로 든 사실에 없는 숫자가 있거나, 근거가 없거나, 사라·팔라는 말이나 예상이 섞인 문장은 뺀다
const MON = { 한: 1, 두: 2, 석: 3, 세: 3, 넉: 4, 네: 4, 여섯: 6 }              // '여섯 달'을 '6개월'로 바꿔 쓴 것은 틀린 숫자가 아니다
const nums = (t) => (t.match(/\d[\d,]*(\.\d+)?/g) || []).map((x) => +x.replace(/,/g, ''))
const BAN = /(^|[^가-힣])(사|파)(세요|는 게 좋|는 것이 좋|도 (돼|되|괜찮|좋))|살 만(해|하)|기다리세요|매수|매도|목표 ?(주가|가)|지지선|저항선|(오를|내릴|상승할|하락할|반등할) (것|가능성|전망)/
const FACT = /공매도|순매[수도]|매[수도] ?(잔량|호가|물량|금액|수량)/g                 // 누가 얼마나 샀는지는 사실이다. 매수·매도라는 말을 막을 때 같이 걸리지 않게 먼저 지운다
export function tidy(out, F) {
  let cut = 0
  const ok = (x) => {
    const src = x.from.map((i) => F[i - 1]), have = new Set(src.flatMap((f) => (f ? [...nums(f.t), ...[...f.t.matchAll(/(한|두|석|세|넉|네|여섯) ?달/g)].map((m) => MON[m[1]])] : [])))
    const good = src.length > 0 && src.every(Boolean) && !BAN.test(x.text.replace(FACT, '')) && nums(x.text).every((v) => have.has(v))
    if (!good) cut++
    return good
  }
  // 예전 서버 함수는 flow 와 cross 를 주지 않는다
  const [flow, cross, good, bad, ask] = [out.flow, out.cross, out.good, out.bad, out.ask].map((l) => (l || []).filter(ok).slice(0, 4))
  return { head: ok(out.head) ? out.head : null, flow, cross, good, bad, ask, cut }
}
