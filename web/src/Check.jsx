// 「사기 전 점검」과 「산 뒤 점검」 — 「종목 후보」와 「내 종목」이 같이 쓴다.
// 오늘 값은 check.py 가 매일 올리는 파일(lib.loadCheck)에서, 과거 비율과 기준값은 check_backtest.py 가 만든 checkStats.json 에서만 온다.
// 여기에 손으로 적은 통계는 없다. 기준을 바꾸면 스크립트를 다시 돌려 숫자도 같이 바꾼다.
import R from './checkStats.json'
import { DN, ENV_ST, UP, envState, loadCheck, readAll, sign, signed, useLoad, won } from './lib'

const T = R.rule, TIERS = ['good', 'mid', 'bad']
const p100 = (v) => Math.round(v * 100)
const rank = (v) => (v == null ? '—' : `상위 ${Math.max(1, Math.ceil((1 - v) * 100))}%`)   // 올림 — 기준에 못 미친 값이 기준과 같은 숫자로 보이지 않게
const md = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일`

export const SIGS = [
  { key: 'up', name: '급등', rule: `6개월 새 ${p100(T.up6)}%, 또는 한 달 새 ${p100(T.up1)}% 넘게 오름`,
    val: (c) => `6개월 ${sign(c.p6, 1)} · 한 달 ${sign(c.p1, 1)}`, none: '여섯 달 전 시세가 없어요(상장 전이었거나, 그때는 모으지 않던 종목)' },
  { key: 'hot', name: '거래 과열', rule: `주가 출렁임 상위 ${100 - p100(T.vol)}%, 또는 시총 대비 거래대금 상위 ${100 - p100(T.turn)}%`,
    val: (c) => `출렁임 ${rank(c.vr)} · 거래대금 ${rank(c.tr)}`, none: '최근 한 달 시세가 모자라요' },
  { key: 'loss', name: '영업적자', rule: '최근 4분기 영업이익 합이 적자',
    val: (c) => `최근 4분기 합 ${c.op ? '흑자' : '적자'}`, none: '1년 치 재무 자료가 없어요' },
  { key: 'dil', name: '주식 수 증가', rule: `1년 새 ${p100(T.dil)}% 넘게 늘어남(분할·무상증자는 뺌)`,
    val: (c) => `1년 새 ${sign(c.dil, 1)}`, none: '1년 전 시세가 없어요(상장 전이었거나, 그때는 모으지 않던 종목)' },
]
// 모르는 신호. 금융업의 영업이익은 '모름'이 아니라 '안 보는 것'이라 뺀다
const unknown = (c) => SIGS.filter((x) => c.u.includes(x.key) && !(x.key === 'loss' && c.no === 'fin'))
export const isClean = (c) => !!c && !c.s.length && !unknown(c).length

export function SigChips({ c }) {
  if (!c) return <i className="ck-flag info" title="매일 시세를 모으지 않는 종목이에요(코스피 시총 하위 절반, 코스닥 하위 30%)">점검 자료 없음</i>
  const no = unknown(c)
  if (isClean(c)) return <span className="dim">없음</span>
  return (
    <>
      {SIGS.filter((x) => c.s.includes(x.key)).map((x) => <i key={x.key} className="ck-flag warn" title={x.rule}>{x.name}</i>)}
      {no.length > 0 && <i className="ck-flag info" title={no.map((x) => `${x.name}: ${x.none}`).join('\n')}>{no.length}개 모름</i>}
    </>
  )
}

// ── 사기 전 ──
const NO = {
  fin: '금융업은 영업이익의 뜻이 달라서 과거 통계에서 뺐어요.',
  fy: '12월 결산이 아닌 회사는 과거 통계에서 뺐어요.',
  small: '시가총액 500억 원이나 하루 거래 5억 원에 못 미치는 종목은 과거 통계에 없어요.',
}
export const MONEY = {
  lo: ['빠짐', '이런 때 산 종목은 평균 수익이 낮은 편이었어요.'],
  mid: ['보통', '과거 성적이 가장 나았던 구간이에요.'],
  hi: ['몰림', '이런 때 산 종목은 크게 잃은 비율이 높은 편이었어요.'],
}
export const moneyOf = (x) => (x == null ? null : x < T.lo ? 'lo' : x >= T.hi ? 'hi' : 'mid')
// 지금 조건(환경 단계 × 신호 수)에 맞는 과거 칸. 붙일 수 없으면 why 에 까닭을 적는다. 캡처로 보기(snapCalc.js)도 이걸 쓴다
export function past(c, k) {
  const tier = envState(k.env?.close), alt = envState(k.alt?.close), no = unknown(c), n = Math.min(c.s.length, 3)
  const why = NO[c.no] || (no.length ? `${no.map((x) => x.name).join(', ')} 신호를 확인할 자료가 모자라요.` : !tier ? '환경 점수를 읽지 못했어요.' : null)
  return { tier, alt, no, n, why, cell: why ? null : R.env[tier].count[n] }
}
// 호가 단위로 맞춘다 — 증권사 앱에 알림을 걸 때 그대로 쓸 수 있게
const tick = (p) => { const t = p < 2e3 ? 1 : p < 5e3 ? 5 : p < 2e4 ? 10 : p < 5e4 ? 50 : p < 2e5 ? 100 : p < 5e5 ? 500 : 1000; return Math.round(p / t) * t }
const krw = (v) => v.toLocaleString() + '원'
const EnvMark = ({ t }) => <i className={'st ' + ENV_ST[t].cls}>{ENV_ST[t].mark}</i>

// 환경 단계 × 신호 수 → 크게 잃은 종목 수. 지금 자리를 테두리로 짚는다
function Grid({ tier, n }) {
  return (
    <table className="stats pc-grid">
      <caption>여섯 달 뒤 20% 넘게 떨어진 종목 수 (100개 중)</caption>
      <thead><tr><th>위험 신호</th>{TIERS.map((t) => <th key={t}><EnvMark t={t} /> {ENV_ST[t].name}</th>)}</tr></thead>
      <tbody>
        {[0, 1, 2, 3].map((j) => (
          <tr key={j}><td>{j}개{j === 3 && ' 이상'}</td>
            {TIERS.map((t) => {
              const v = R.env[t].count[j], on = t === tier && j === n
              return (
                <td key={t} className={on ? 'here' : ''} aria-current={on || undefined}
                  style={{ background: `color-mix(in srgb, var(--s1) ${Math.round(v.loss * 0.7)}%, transparent)` }}
                  title={`산 달에 따라 ${v.lo}~${v.hi}개 · 평균 수익 ${signed(v.avg)} · ${v.m}달 동안 ${v.n.toLocaleString()}번`}>{v.loss}</td>
              )
            })}</tr>
        ))}
      </tbody>
    </table>
  )
}

const Row = ({ k, st, children }) => <li><b>{k}</b><div>{children}</div><span>{st}</span></li>

// held: 이미 가진 종목이면 '더 사기 전'. bad: 존립이 걸린 표시. fin: 상세 화면이 읽은 실적 한 줄
export function PreCheck({ s, held, bad = [], fin }) {
  const { data: k } = useLoad(loadCheck, [])
  if (!k) return <div className="col-msg">점검하는 중…</div>
  const c = s.chk, title = held ? '더 사기 전 점검' : '사기 전 점검'
  if (!c) {
    return (
      <div className="pc">
        <h3>{title}</h3>
        {bad.length > 0 && <p><i className="ck-flag bad">⚠ 존립 문제</i> {bad.join(', ')}</p>}
        <p className="note">{k.dt ? '이 종목은 점검할 수 없어요. 매일 시세는 코스피 시가총액 상위 절반, 코스닥 상위 70%만 모으고 있어요.'
          : '점검 자료를 읽지 못했어요. 잠시 뒤 새로고침해 주세요.'}</p>
      </div>
    )
  }
  const e = k.env, { tier, alt, no, n, why, cell } = past(c, k)
  const sp = tier && R.split[tier], m = moneyOf(c.x), late = Math.floor((Date.now() - Date.parse(k.dt)) / 864e5)
  const names = (c.pr || []).map((p) => k.names[p]).filter(Boolean)
  const month = new Date(); month.setMonth(month.getMonth() + 1)
  return (
    <div className="pc">
      <h3>{title} <small>{k.dt} 종가 기준</small></h3>
      {late > 6 && <p className="stale-warn">⚠️ <b>{late}일 전 값</b>이에요. 자동 갱신이 멈췄을 수 있어요.</p>}
      <div className="pc-top">
        <div>
          {cell ? (
            <>
              <p className="pc-lead">지금과 조건이 같던 종목은 100개 중 <b>{cell.loss}개</b>가 여섯 달 뒤 20% 넘게 떨어져 있었어요.</p>
              <p className="note">환경 '{ENV_ST[tier].name}', 위험 신호 {c.s.length}개일 때예요. 산 달에 따라 {cell.lo}개에서 {cell.hi}개까지 달랐어요. 모든 종목의 평균은 {R.all.loss}개예요.</p>
              {alt && alt !== tier && <p className="note">⚠️ 지금 환경 판정은 약해요. 물가를 3년 기준으로 재면 '{ENV_ST[alt].name}'이고, 그 칸으로 보면 {R.env[alt].count[n].loss}개예요.</p>}
              <p className="note">수익률은 평균 {signed(cell.avg)}, 한가운데 종목 {signed(cell.med)}였어요. 평균은 크게 오른 몇 종목이 끌어올린 값이에요.</p>
            </>
          ) : (
            <><p className="pc-lead">이 종목에는 과거 비율을 붙일 수 없어요.</p><p className="note">{why} 아래 항목만 참고하세요.</p></>
          )}
        </div>
        <Grid tier={cell && tier} n={n} />
      </div>
      <ul className="pc-rows">
        {tier && (
          <Row k="환경" st={<b><EnvMark t={tier} /> {ENV_ST[tier].name}</b>}>
            100점 만점에 {Math.round(e.close)}점이에요.
            <small>이런 때 산 종목 100개 중 1년 뒤 20% 넘게 잃은 것은 한 번에 샀으면 {sp.once.loss}개(평균 {signed(sp.once.avg)}), 여섯 달에 나눠 샀으면 {sp.six.loss}개(평균 {signed(sp.six.avg)})였어요.</small>
          </Row>
        )}
        {bad.length > 0 && <Row k="존립 문제" st={<i className="ck-flag bad">⚠ 걸림</i>}>{bad.join(', ')}</Row>}
        {SIGS.map((x) => {
          const na = c.u.includes(x.key)
          return (
            <Row key={x.key} k={x.name} st={na ? <i className="ck-flag info">{no.includes(x) ? '모름' : '안 봄'}</i>
              : c.s.includes(x.key) ? <i className="ck-flag warn">⚠ 걸림</i> : <i className="ck-flag info">아님</i>}>
              {na ? (no.includes(x) ? x.none : '금융업은 이 기준으로 보지 않아요') : x.val(c)}<small>기준: {x.rule}</small>
            </Row>
          )
        })}
        <Row k="업종의 돈" st={m ? <b>{MONEY[m][0]}</b> : <i className="ck-flag info">모름</i>}>
          {m ? <>같이 움직이는 {c.pr.length}종목의 거래대금 비중이 지난 1년 평균의 {c.x.toFixed(2)}배예요. {MONEY[m][1]}</>
            : '재지 못했어요. 시세가 1년 치에 모자라거나, 뚜렷하게 같이 움직이는 종목이 없는 경우예요.'}
          <small>{m && <>{names.slice(0, 6).join(', ')} 등. </>}참고용이라 신호 수에는 넣지 않았어요.</small>
        </Row>
        {fin && <Row k="실적·보고서">{fin}</Row>}
        {!held && (
          <Row k="사기로 했다면">
            -{p100(T.line)}% 선은 {krw(tick(c.px * (1 - T.line)))}이에요(지금 종가 {krw(c.px)}에 산다면). 한 달 뒤인 {month.getMonth() + 1}월 {month.getDate()}일쯤 코스피보다 {p100(T.gap)}%p 넘게 뒤처졌는지 보세요.
            <small>산 날을 <a href="#mine">내 종목</a>에 적어 두면 둘 다 자동으로 확인해요.</small>
          </Row>
        )}
      </ul>
      <details className="fold">
        <summary>이 숫자를 어떻게 냈나</summary>
        <div className="scr-wrap">
          <table className="stats">
            <thead><tr><th>신호별로 보면 (100개 중 크게 잃은 수)</th><th>걸린 종목</th><th>아닌 종목</th></tr></thead>
            <tbody>
              {SIGS.map((x) => <tr key={x.key}><td>{x.name}</td><td>{R.sig[x.key].hit.loss}개</td><td>{R.sig[x.key].no.loss}개</td></tr>)}
            </tbody>
          </table>
        </div>
        <Limits />
      </details>
    </div>
  )
}

export function Limits() {
  const steady = R.period.every((p) => p.count.every((v, j) => !j || v > p.count[j - 1]))              // 신호가 많을수록 더 잃었나, 기간마다
  const flip = R.period.filter((p) => p.env[0] != null && p.env[2] != null && p.env[0] > p.env[2])     // 유리가 불리보다 나빴던 기간
  return (
    <ul>
      <li>{R.from}부터 {R.to}까지 매달 말에 샀다고 치고 쟀어요. 상장폐지된 회사까지 {R.stocks.toLocaleString()}종목이에요. 여섯 달씩 겹쳐서, 겹치지 않는 시기로 치면 {Math.round(R.all.m / 6)}번뿐이에요.</li>
      <li><b>평균일 뿐 예측이 아니에요.</b> 신호가 하나도 없던 종목도 {R.worst.map((w) => `${w.ym}에는 ${w.loss}개`).join(', ')}가 크게 잃었어요. 시장이 무너질 때는 종목 신호로 피하지 못했어요.</li>
      <li><b>신호 수보다 환경이 덜 확실해요.</b> {steady && `${R.period.map((p) => p.y).join(', ')}년으로 나눠 봐도 신호가 많을수록 더 잃었어요. `}
        환경은 이어진 달을 한 번으로 세면 유리 {R.runs.good}번, 불리 {R.runs.bad}번뿐이에요.{flip.map((p) => ` ${p.y}년에는 거꾸로 유리할 때 더 잃었어요(신호가 없는 종목 중 유리 ${p.env[0]}개, 불리 ${p.env[2]}개).`).join('')}
        {' '}환경 점수를 2026년 12월에 지난 일을 알고 만든 것도 감안하세요.</li>
      <li><b>업종의 돈</b>은 최근 1년 주가가 가장 비슷하게 움직인 종목들의 거래대금으로 쟀어요. 크게 잃은 종목은 빠짐 {R.money.lo.loss}개, 보통 {R.money.mid.loss}개, 몰림 {R.money.hi.loss}개였어요.
        '돈이 붙은 업종이 더 오른다'는 확인되지 않았고, 신호 수가 같은 종목끼리 견주면 몰림과 보통의 차이도 {R.money.hi.same.toFixed(0)}개뿐이라 참고로만 둡니다.</li>
    </ul>
  )
}

// ── 산 뒤 ──
const today = () => new Date().toLocaleDateString('sv-SE')                 // 2026-12-24 꼴, 이 컴퓨터의 시간대
const okDate = (d) => !!d && d >= '2015-01-05' && d <= today()             // 날짜를 치는 도중의 0002-05-12 같은 값은 무시한다

async function loadSince(list) {
  if (!list.length) return null
  const from = list.map((x) => x.d).sort()[0], back = new Date(Date.parse(from) - 14 * 864e5).toISOString().slice(0, 10)
  const kr = (code) => readAll('price_daily', 'dt,close', ['dt'], (q) => q.eq('market', 'KR').eq('code', code).gte('dt', back))
  const [idx, env, ev, ...px] = await Promise.all([kr('kr_index'), kr('env_rank'),
    readAll('stock_adj', 'code,dt,ratio', ['code', 'dt'], (q) => q.in('code', list.map((x) => x.code)).gte('dt', from)),
    ...list.map((x) => readAll('stock_daily', 'dt,close', ['dt'], (q) => q.eq('code', x.code).gte('dt', x.d)))])
  return { idx, env, ev, px: Object.fromEntries(list.map((x, i) => [x.code, px[i]])) }
}

// 산 날부터 마지막 시세까지. 값은 모두 지금 주식 수 기준(분할·증자 보정)이고, 코스피는 종목과 같은 날끼리 견준다.
// 며칠째인지는 코스피가 열린 날로 센다 — 시가총액 순위가 오르내려 시세가 비는 종목이 있다(krx.watchlist)
export function track(it, D) {
  const px = D.px[it.code] || [], days = D.idx.filter((r) => r.dt >= it.d)
  if (!px.length || !days.length) return days.length > 3 ? { off: true } : { wait: true }
  const ev = D.ev.filter((x) => x.code === it.code)
  const adj = (dt, v) => ev.reduce((p, x) => (dt < x.dt ? p * x.ratio : p), v)
  const at = Object.fromEntries(px.map((r) => [r.dt, adj(r.dt, r.close)]))
  const short = Date.parse(px[0].dt) - Date.parse(days[0].dt) > 7 * 864e5     // 산 날의 시세가 없다 — 보관 기간(2~5년) 밖이거나 그 뒤에 목록에 든 종목
  if (short && !(it.px > 0)) return { none: px[0].dt }
  const day0 = at[px[0].dt], base = it.px > 0 ? adj(days[0].dt, it.px) : day0
  const k0 = (it.px > 0 ? days[0] : days.find((r) => r.dt >= px[0].dt) || days[0]).close
  const path = days.map((r, i) => ({ i, dt: r.dt, r: at[r.dt] / base - 1, gap: at[r.dt] / base - r.close / k0 })).filter((p) => at[p.dt] != null)
  if (!path.length) return { wait: true }
  const now = path[path.length - 1], n = now.i, envAt = (dt) => D.env.filter((r) => r.dt <= dt).pop()?.close
  const hit = short ? null : path.find((p) => p.r <= -T.line)
  const m1 = path.filter((p) => p.i <= T.days), end = m1[m1.length - 1]
  return {
    n, short, base, now, env0: envAt(days[0].dt),
    stop: days.length - 1 - n > 2 ? now.dt : null,                                     // 종목 시세는 하루 늦게 들어온다. 그보다 뒤처졌으면 멈춘 것
    hole: short ? 0 : n + 1 - path.length,                                             // 사이에 시세가 빈 날
    blank: short || (n >= T.days && T.days - end?.i > 3),                              // 첫 달을 볼 시세가 없다
    on: m1.find((p) => p.gap <= -T.gap),                                               // 첫 달 신호가 켜진 날
    end: n >= T.days ? end : null,                                                     // 한 달째 되는 날
    hit, hitEnv: hit && envState(envAt(hit.dt)),
    odd: it.px > 0 && !short && Math.abs(Math.log(base / day0)) > Math.log(1.5) ? day0 : null,
  }
}

const Cell = ({ k, v, c, on, children }) => <div className={on ? 'on' : ''}><span>{k}</span><b style={c && { color: c }}>{v}</b><em>{children}</em></div>
const pp = (v) => signed(v * 100, 0, '%p')

function After({ m, t, set, loading }) {
  const c = m.s.chk, mo = c && moneyOf(c.x)
  return (
    <div className="af">
      <div className="af-head">
        <b>{m.s.name}</b>
        <label>산 날 <input type="date" className="wnum" aria-label={`${m.s.name} 산 날`} min="2015-01-05" max={today()} value={m.d || ''} onChange={(e) => set(m.code, { d: e.target.value })} /></label>
        <label>1주 산 값 <input type="number" className="wnum" aria-label={`${m.s.name} 1주 산 값`} min="0" placeholder="그날 종가" value={m.px ?? ''}
          onChange={(e) => set(m.code, { px: e.target.value === '' ? null : Math.max(0, +e.target.value) })} /></label>
        {t?.env0 != null && <span>산 날 환경 <b><EnvMark t={envState(t.env0)} /> {ENV_ST[envState(t.env0)].name}</b> ({Math.round(t.env0)}점)</span>}
      </div>
      {!okDate(m.d) ? <p className="note">산 날을 넣으면 첫 달과 -{p100(T.line)}% 선을 확인해요.</p>
        : loading ? <p className="note">불러오는 중…</p>
          : !t ? <p className="note">시세를 불러오지 못했어요.</p>
            : t.off || (t.wait && !c) ? <p className="note">매일 시세를 모으지 않는 종목이라 산 뒤를 따라갈 수 없어요. 코스피 시가총액 상위 절반, 코스닥 상위 70%만 모으고 있어요.</p>
            : t.wait ? <p className="note">산 날 뒤의 시세가 아직 없어요. 시세는 보통 다음 거래일에 들어와요.</p>
              : t.none ? <p className="note">이 종목의 시세는 {t.none}부터 있어요. 1주 산 값을 넣으면 지금 수익률은 계산할 수 있어요.</p> : (
                <>
                  {t.odd && <p className="note owarn-inline">⚠️ 그날 종가({krw(Math.round(t.odd))})와 많이 달라요. 전체 금액이 아니라 1주 값인지 확인해 주세요.</p>}
                  {t.stop && <p className="note owarn-inline">⚠️ 시세가 <b>{md(t.stop)}에서 멈췄어요.</b> 시가총액이 줄어 매일 모으는 목록에서 빠졌거나 자동 갱신이 멈춘 거예요. 아래는 그날까지의 값이니 지금 값은 증권사 앱에서 확인하세요.</p>}
                  {t.hole > 3 && <p className="note">그사이 시세가 빈 날이 {t.hole}일 있어요. 그날들은 빼고 봤어요.</p>}
                  <div className="cells">
                    <Cell k={t.stop ? `산 뒤 (${md(t.stop)}까지)` : '산 뒤'} v={signed(t.now.r * 100)} c={t.now.r >= 0 ? UP : DN}>코스피보다 {pp(t.now.gap)} · {t.n}거래일째</Cell>
                    <First t={t} />
                    <Cell k={`-${p100(T.line)}% 선 ${krw(tick(t.base * (1 - T.line)))}`} v={t.short ? '모름' : t.hit ? '⚠ 닿음' : '○ 안 닿음'} on={!!t.hit && t.now.r <= -T.line}>
                      {t.short ? '그 기간 시세가 없어요' : t.hit ? <>{md(t.hit.dt)}{t.hitEnv && <> · 그날 환경 <EnvMark t={t.hitEnv} /> {ENV_ST[t.hitEnv].name}</>}{t.now.r > -T.line && ' · 지금은 선 위'}</>
                        : `지금 선보다 ${p100((1 + t.now.r) / (1 - T.line) - 1)}% 위`}</Cell>
                    {c && <Cell k="지금 위험 신호" v={`${c.s.length}개`}>{SIGS.filter((x) => c.s.includes(x.key)).map((x) => x.name).join(' · ') || '걸린 것 없음'}{unknown(c).length > 0 && ` (${unknown(c).length}개는 모름)`}</Cell>}
                    {mo && <Cell k="업종의 돈" v={MONEY[mo][0]}>1년 평균의 {c.x.toFixed(2)}배</Cell>}
                  </div>
                </>
              )}
    </div>
  )
}

function First({ t }) {
  const k = '첫 달', { on, end } = t
  if (t.blank) return <Cell k={k} v="모름">그 기간 시세가 없어요</Cell>
  if (!end) return on ? <Cell k={k} v="⚠ 켜짐" on>{md(on.dt)}에 코스피보다 {p100(T.gap)}%p 넘게 뒤처졌어요</Cell>
    : <Cell k={k} v={`${t.n}/${T.days}일째`}>아직 안 켜짐 · 지금 차이 {pp(t.now.gap)}</Cell>
  if (end.gap <= -T.gap) return <Cell k={k} v="⚠ 걸림" on>{on && `${md(on.dt)}에 켜졌고 `}한 달째 차이 {pp(end.gap)}</Cell>
  return on ? <Cell k={k} v="△ 켜졌다 돌아옴">{md(on.dt)}에 켜졌고 한 달째 차이 {pp(end.gap)}</Cell>
    : <Cell k={k} v="○ 지나감">한 달째 차이 {pp(end.gap)}</Cell>
}

export function AfterCheck({ mine, set }) {
  const dated = mine.filter((m) => okDate(m.d))
  const { data: D, state } = useLoad(() => loadSince(dated), [dated.map((m) => m.code + m.d).sort().join(',')])
  const L = R.late, S = R.stop, H = R.touch
  return (
    <section className="card">
      <h2>산 뒤 점검</h2>
      <p className="note">산 지 한 달({T.days}거래일) 안에 코스피보다 {p100(T.gap)}%p 넘게 뒤처지거나, 산 값에서 {p100(T.line)}% 빠지면 표시해요.
        한 달째에 그만큼 뒤처진 종목은 그 뒤 여섯 달에 100개 중 <b>{L.all.hit.loss}개</b>가 20% 넘게 더 잃었어요(아닌 종목은 {L.all.no.loss}개).
        팔라는 뜻이 아니라 산 이유가 아직 맞는지 다시 볼 때라는 표시예요. 나눠 샀으면 가장 많이 산 날을 넣으세요.</p>
      {mine.map((m) => <After key={m.code} m={m} set={set} loading={state === 'loading'} t={D && okDate(m.d) && D.px[m.code] ? track(m, D) : null} />)}
      <details className="fold">
        <summary>켜졌을 때 과거에는 어땠나</summary>
        <div className="scr-wrap">
          <table className="stats">
            <thead><tr><th>산 지 한 달째에</th><th>그 뒤 여섯 달에 20% 넘게 잃은 종목</th><th>평균 수익</th></tr></thead>
            <tbody>
              <tr><td>코스피보다 {p100(T.gap)}%p 넘게 뒤처짐</td><td>100개 중 {L.all.hit.loss}개</td><td>{signed(L.all.hit.avg)}</td></tr>
              <tr><td>아님</td><td>100개 중 {L.all.no.loss}개</td><td>{signed(L.all.no.avg)}</td></tr>
              <tr><td>뒤처졌고 환경도 불리</td><td>100개 중 {L.bad.hit.loss}개</td><td>{signed(L.bad.hit.avg)}</td></tr>
            </tbody>
          </table>
        </div>
        <p className="note">한꺼번에 여러 종목이 걸리는 달이 많아요. 같은 달에 산 종목끼리만 견주면 차이는 {Math.round(L.all.dloss)}개로 줄어요.
          한 달이 되기 전에 켜졌다가 돌아온 종목({H.back_share}%)은 {H.back.loss}개, 끝까지 뒤처진 종목은 {H.stay.loss}개였어요.</p>
        <div className="scr-wrap">
          <table className="stats">
            <thead><tr><th>-{p100(T.line)}% 선에 닿으면</th><th>산 지 여섯 달 뒤 20% 넘게 잃은 종목</th><th>평균 수익</th></tr></thead>
            <tbody>
              <tr><td>그냥 들고 감</td><td>100개 중 {S.hold.loss}개</td><td>{signed(S.hold.avg)}</td></tr>
              <tr><td>닿을 때마다 팖</td><td>100개 중 {S.always.loss}개</td><td>{signed(S.always.avg)}</td></tr>
              <tr><td>그날 환경이 불리일 때만 팖</td><td>100개 중 {S.onlybad.loss}개</td><td>{signed(S.onlybad.avg)}</td></tr>
            </tbody>
          </table>
        </div>
        <p className="note">100번 중 {S.touch}번은 여섯 달 안에 닿는 선이라, 닿을 때마다 팔면 평균 수익이 줄었어요. 그래서 파는 선이 아니라 환경을 다시 보는 선으로 두었어요.
          {' '}{S.from.slice(0, 7)} 이후 지금도 거래되는 종목만으로 잰 값이라, 들고 간 쪽이 실제보다 좋게 나왔을 거예요.</p>
      </details>
    </section>
  )
}

// 상세 화면이 읽은 분기 재무로 만드는 실적 한 줄. qs: fin_q3m(오래된 것부터), rv: 보고서 요약이 있나
export function FinLine({ qs, rv, q }) {
  const last = qs[qs.length - 1]
  if (!last) return '분기 재무 자료가 없어요.'
  const by = Object.fromEntries(qs.map((r) => [r.bsns_year * 4 + r.qn, r])), i = last.bsns_year * 4 + last.qn
  const four = (j) => { const v = [0, 1, 2, 3].map((d) => by[j - d]?.op_income); return v.every((x) => x != null) ? v.reduce((a, b) => a + b, 0) : null }
  // 합은 뷰가 '올해 누적 + 지난해의 남은 분기'로 낸 값을 쓴다. 칸이 아직 없으면(sql/fin_q_3m.sql 실행 전) 네 분기를 더한다
  const sum = (j) => (last.op_income_ttm === undefined ? four(j) : by[j]?.op_income_ttm ?? null)
  const now = sum(i), ago = sum(i - 4), plain = four(i)
  // 회사가 해 중간에 앞 분기를 고치면 고친 값은 누적에만 있다 — 아래 표를 더해 본 사람이 틀린 숫자로 알지 않게 까닭을 적는다
  const redo = now != null && plain != null && Math.abs(now - plain) > Math.max(1e8, Math.abs(now) * 0.01)
  return (
    <>
      {now == null ? '최근 4분기 영업이익을 다 모으지 못했어요.' : <>최근 4분기 영업이익 {won(now)}{ago != null && <>, 1년 전 {won(ago)}</>}.</>}
      {redo && <small>회사가 해 중간에 앞 분기 실적을 다시 계산했어요. 그래서 아래 네 분기를 더한 값({won(plain)})과 다르고, 1년 전과도 범위가 다를 수 있어요.</small>}
      <small>{q(last.fiscal_q)} 보고서({last.rcept_dt} 공시)까지예요. {rv ? '전 분기와 달라진 점은 아래 요약에 있어요.' : 'AI 요약은 없는 종목이에요.'}</small>
    </>
  )
}
