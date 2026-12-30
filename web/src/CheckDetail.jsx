// 한 종목의 분기 재무·공시·보고서 요약 — 「종목 후보」와 「내 종목」이 같이 쓴다
import { useEffect, useState } from 'react'
import {
  XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid, ComposedChart, BarChart, Bar, LineChart, Line,
} from 'recharts'
import { FinLine, PreCheck } from './Check'
import { readAll, won, MK_KO } from './lib'

export const CK_AXES = [
  { key: 's_growth', name: '성장', hint: '매출·영업이익의 최근 4분기 합, 1년 전 대비' },
  { key: 's_profit', name: '수익성', hint: 'ROIC(영업이익 ÷ 투하자본) · 영업이익률' },
  { key: 's_cash', name: '현금 (점수 제외)', hint: 'FCF 마진((영업현금흐름 − 설비투자) ÷ 매출) · 영업현금흐름 ÷ 순이익. 참고로만 보여주고 점수에는 넣지 않습니다' },
  { key: 's_health', name: '건전성', hint: '부채비율(낮을수록) · 이자보상배율' },
]
const ckPct = (v) => (v == null ? '—' : (v * 100).toFixed(0) + '%')
const ckSign = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(0) + '%')
export const CK_COLS = [
  { key: 'rev_g', name: '매출성장', f: ckSign, hint: '매출 최근 4분기 합, 1년 전 대비' },
  { key: 'op_g', name: '영업익성장', f: ckSign, hint: '영업이익 최근 4분기 합, 1년 전 대비. 적자 축소도 +로 읽힌다' },
  { key: 'roic', name: 'ROIC', f: ckPct, hint: '영업이익 ÷ (순운전자본 + 유형자산)' },
  { key: 'op_margin', name: '영업이익률', f: ckPct, hint: '최근 4분기 영업이익 ÷ 매출' },
  { key: 'fcf_margin', name: 'FCF마진', f: ckPct, hint: '(영업현금흐름 − 설비투자) ÷ 매출' },
  { key: 'cash_conv', name: '현금전환', f: (v) => (v == null ? '—' : v.toFixed(2)),
    hint: '영업현금흐름 ÷ 순이익. 1 근처면 번 이익이 현금으로 들어온다' },
  { key: 'debt_ratio', name: '부채비율', f: (v) => (v == null ? '—' : v.toFixed(0) + '%'), hint: '총부채 ÷ 자본. 낮을수록 안전' },
  { key: 'int_cov', name: '이자보상', f: (v) => (v == null ? '—' : v >= 100 ? '100배+' : v.toFixed(1) + '배'),
    hint: '영업이익 ÷ 이자지급(현금흐름표). 이자를 안 냈으면 100배+' },
]
// 수준: bad 빨강(존립 문제) · warn 노랑(주주 희석·현금) · info 회색(확인할 것) — 점수에는 안 들어간다
export const CK_FLAG = {
  자본잠식: { lv: 'bad', d: '자본총계가 0 이하' },
  기저효과: { lv: 'info', d: '작년 영업이익이 거의 0이라 증가율이 부풀려졌다 — 성장 점수를 깎아서 볼 것' },
  계속기업: { lv: 'bad', d: '감사보고서에 계속기업 불확실성이 강조됨' },
  부실공시: { lv: 'bad', d: '최근 1년 부도·회생·해산·채권단 관리 공시' },
  영업정지: { lv: 'warn', d: '최근 1년 영업정지 공시 — 일부 품목·사업장만인 경우가 많아 비중은 원문에서 확인' },
  감자: { lv: 'warn', d: '최근 1년 감자 결정 — 결손을 메우려는 경우가 많다' },
  'CB·BW': { lv: 'warn', d: '최근 1년 전환사채·신주인수권부사채·교환사채 발행 — 주식 희석 위험' },
  유상증자: { lv: 'warn', d: '최근 1년 유상증자 결정 — 주식 희석' },
  FCF적자: { lv: 'warn', d: '최근 4분기 영업현금흐름이 설비투자보다 적다' },
  이익의질: { lv: 'warn', d: '영업현금흐름이 순이익의 절반 미만 — 이익이 현금으로 안 들어온다' },
  매출채권급증: { lv: 'info', d: '매출채권이 1년 새 매출보다 20%p 넘게 빨리 늘었다' },
  재고급증: { lv: 'info', d: '재고가 1년 새 매출보다 20%p 넘게 빨리 늘었다' },
  연결별도변경: { lv: 'info', d: '최근 2년 안에 연결↔별도 기준이 바뀌어 전년 비교가 어긋날 수 있다' },
  현금흐름확인: { lv: 'info', d: 'FCF 마진이 ±60%를 넘는다 — 고객 예치금 등이 섞였을 수 있다' },
  보고서지연: { lv: 'info', d: '다른 종목보다 2분기 넘게 뒤처진 보고서' },
}
const ckFlagLv = (f) => CK_FLAG[f.split(' ')[0]]?.lv || 'info'
// 존립이 걸린 표시(자본잠식·계속기업·부실공시)만 표와 점검에 올린다. 나머지는 상세에 참고로만 —
// 재고·매출채권·현금흐름·부채비율은 과거에 큰 손실을 거의 못 걸러냈다(2026-12-23 측정)
export const badFlags = (s) => (s.flags || []).filter((f) => ckFlagLv(f) === 'bad')
export const CK_ST = { active: '유지', watch: '관찰', drop: '제외' }
const CK_EV = {
  cb: ['CB 발행', 'warn'], bw: ['BW 발행', 'warn'], eb: ['EB 발행', 'warn'], rights: ['유상증자', 'warn'],
  reduction: ['감자', 'warn'], distress: ['부실', 'bad'], suspension: ['영업정지', 'warn'], lawsuit: ['소송', 'info'],
  buyback: ['자사주 취득', 'good'], cancel: ['주식 소각', 'good'], cb_buyback: ['CB 재매입', 'good'],
  bonus: ['무상증자', 'info'], buyback_sell: ['자사주 처분', 'info'], merger: ['합병·교환', 'info'],
  split: ['분할', 'info'], asset_buy: ['자산 양수', 'info'], asset_sell: ['자산 양도', 'info'],
}
const dartUrl = (rno) => `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${rno}`
// 억 단위 표기 — 적자(음수)도 같은 규칙으로. won()은 음수를 처리하지 않는다
const ckWon = (v) => {
  if (v == null) return '—'
  const a = Math.abs(v), s = v < 0 ? '-' : ''
  if (a >= 1e12) return s + (a / 1e12).toFixed(2) + '조'
  if (a >= 1e8) return s + Math.round(a / 1e8).toLocaleString() + '억'
  return s + Math.round(a / 1e4).toLocaleString() + '만'
}
const ckQ = (fq) => `${fq.slice(2, 4)}.${Math.ceil(Number(fq.slice(5, 7)) / 3)}Q`


export function CkFlags({ flags }) {
  return (flags || []).map((f) => (
    <i key={f} className={'ck-flag ' + ckFlagLv(f)} title={CK_FLAG[f.split(' ')[0]]?.d}>{f}</i>
  ))
}

// 점검 기록 한 장 — 자동 체크(review.py) · AI 요약과 추출 숫자(report_text.py → 요약) · 판정·메모(사람)
const CK_RES = { fail: ['✕', 'bad'], warn: ['△', 'warn'], info: ['·', 'info'], pass: ['✓', 'good'] }
const CK_VD = { keep: ['유지', 'good'], watch: ['관찰', 'warn'], drop: ['제외', 'bad'] }
// 보고서 표의 단위 → 원. 단위를 모르면 숫자를 그대로 둔다(틀린 환산보다 낫다)
const ckUnit = (u) => (/백만/.test(u || '') ? 1e6 : /억/.test(u || '') ? 1e8 : /천/.test(u || '') ? 1e3 : /원/.test(u || '') ? 1 : null)
function CkReview({ r }) {
  const ck = r.checks || []
  const issues = ck.filter((c) => c.result !== 'pass')
  const passes = ck.filter((c) => c.result === 'pass')
  const e = r.extracted || {}
  const b = e.backlog
  const mul = b ? ckUnit(b.unit) : null
  const bw = (v) => (v == null ? '—' : mul ? ckWon(v * mul) : `${Number(v).toLocaleString()} ${b.unit || ''}`)
  const vd = CK_VD[r.verdict]
  return (
    <li>
      <div className="ck-rvhead">
        <b>{ckQ(r.fiscal_q)} 점검</b>
        <i className={'ck-flag ' + (vd ? vd[1] : 'info')}>{vd ? vd[0] : '판정 전'}</i>
        {r.rcept_no && <a href={dartUrl(r.rcept_no)} target="_blank" rel="noreferrer">보고서 원문</a>}
      </div>
      {issues.length > 0 && (
        <div className="ck-checks">
          {issues.map((c, i) => (
            <span key={i} className={'ck-flag ' + CK_RES[c.result][1]}>
              {CK_RES[c.result][0]} {c.rule} <b>{c.value}</b>{c.note ? ` · ${c.note}` : ''}</span>
          ))}
        </div>
      )}
      {passes.length > 0 && (
        <p className="note">✓ 통과 {passes.length}: {passes.map((c) => `${c.rule.replace(/\(.*\)/, '')} ${c.value}`).join(' · ')}</p>
      )}
      {r.summary && (
        <div className="ck-sum">
          <em>🤖 AI 요약 — 전 분기 보고서 대비 바뀐 점. 괄호 안이 근거 절이니 중요한 건 원문으로 확인하세요.</em>
          {r.summary.split('\n').filter(Boolean).map((l, i) => <p key={i}>{l}</p>)}
        </div>
      )}
      {b && (
        <p className="note">
          📦 <b>수주잔고 {bw(b.cur?.end)}</b> (직전 {bw(b.prev?.end)}
          {b.cur?.end != null && b.prev?.end ? `, ${((b.cur.end / b.prev.end - 1) * 100).toFixed(1)}%` : ''})
          {b.quarter_new_orders != null && <> · 이번 분기 신규수주 {bw(b.quarter_new_orders)}</>}
          {/* 세 갈래 — 표에 기초·신규·납품 칸이 없는 회사(삼성중공업: 총계약액/기납품/잔고)는 '불일치'가 아니라
              '검증 불가'다. 둘을 같은 ✕로 보이면 멀쩡한 숫자가 틀린 것처럼 읽힌다 */}
          {' · '}{b.identity_ok === true ? '✓ 기초+신규−납품=기말 맞음'
            : b.identity_ok === false ? '✕ 기초+신규−납품≠기말 — 원문 확인' : '표 형식상 등식 검증 불가'}
          {b.note && <> · {b.note}</>}
        </p>
      )}
      {(e.segments || []).length > 0 && (
        <p className="note">🧩 매출 비중: {e.segments.map((s) => `${s.name} ${s.cur_share_pct ?? '—'}%`
          + (s.prev_share_pct != null ? `(직전 ${s.prev_share_pct}%)` : '')).join(' · ')}</p>
      )}
      {e.kpi && <p className="note">🎯 핵심 지표 제안: {e.kpi}</p>}
      {(e.watch_points || []).length > 0 && <p className="note">🔭 다음 분기 확인: {e.watch_points.join(' · ')}</p>}
      {r.memo && <p className="note">📝 {r.memo}</p>}
    </li>
  )
}

// 종목 상세 — 사기 전 점검, 분기 추이(3개월 값), 공시 사건, 감사의견, 점검 기록. 열릴 때 그 종목 것만 읽는다.
export function CheckDetail({ s, w, held, onClose, children }) {
  const [x, setX] = useState(null)
  useEffect(() => {
    let alive = true
    ;(async () => {
      const one = (t, cols, ...o) => readAll(t, cols, o, (q) => q.eq('code', s.code))
      try {
        const [qs, ev, rv] = await Promise.all([
          one('fin_q3m', '*', 'fiscal_q'),
          one('dart_event', 'rcept_no,rcept_dt,kind,report_nm,detail', 'rcept_dt', 'rcept_no'),
          one('review', '*', 'fiscal_q'),
        ])
        if (alive) setX({ qs, ev: ev.reverse(), rv: rv.reverse() })
      } catch {
        if (alive) setX({ err: true })
      }
    })()
    return () => { alive = false }
  }, [s.code])

  const chart = (x?.qs || []).map((r) => ({
    q: ckQ(r.fiscal_q),
    rev: r.revenue == null ? null : r.revenue / 1e8,
    op: r.op_income == null ? null : r.op_income / 1e8,
    margin: r.revenue && r.op_income != null ? (r.op_income / r.revenue) * 100 : null,
    ocf: r.ocf == null ? null : r.ocf / 1e8,
    fcf: r.ocf == null || r.capex == null ? null : (r.ocf - r.capex) / 1e8,
  }))
  const eok = (v) => (Math.abs(v) >= 1e4 ? (v / 1e4).toFixed(1) + '조' : Math.round(v).toLocaleString() + '억')
  const audit = (x?.ev || []).find((e) => e.kind === 'audit')
  const events = (x?.ev || []).filter((e) => e.kind !== 'audit' && !(e.report_nm || '').startsWith('['))
  const last = x?.qs?.length ? x.qs[x.qs.length - 1] : null

  return (
    <section className="card ck-detail">
      <div className="ck-head">
        <h2>{s.name}</h2>
        <span className="note">{s.code} · {MK_KO[s.market] || s.market || '—'} · 시총 {won(s.cap ?? s.mktcap)}
          {s.rank != null && <> · <b>{s.rank}위</b> 점수 <b>{s.score?.toFixed(1)}</b></>}
          {w && <> · 관심종목 <b>{CK_ST[w.status]}</b>{w.added_at && ` (${w.added_at}부터)`}</>}</span>
        <button className="ck-close" onClick={onClose} aria-label="닫기">✕</button>
      </div>
      <PreCheck s={s} held={held} bad={badFlags(s)} fin={!x ? '불러오는 중…' : x.err ? '불러오지 못했어요' : <FinLine qs={x.qs} rv={x.rv.length > 0} q={ckQ} />} />
      {s.score != null && (
        <div className="ck-axes">
          {CK_AXES.map((a) => (
            <div key={a.key} className="ck-axbox">
              <b>{s[a.key] == null ? '—' : s[a.key].toFixed(0)}</b><em>{a.name}</em>
              <div className="bar"><i style={{ width: (s[a.key] || 0) + '%' }} /></div>
            </div>
          ))}
        </div>
      )}
      {(s.flags || []).length > 0 && (
        <details className="fold">
          <summary>보고서에서 눈에 띈 점 {s.flags.length}개 (참고)</summary>
          <p className="note">{s.flags.map((f) => (
            <span key={f} className="ck-legend"><i className={'ck-flag ' + ckFlagLv(f)}>{f}</i>{CK_FLAG[f.split(' ')[0]]?.d}</span>
          ))}</p>
          <p className="note">재고, 매출채권, 현금흐름 표시는 과거에 크게 잃을 종목을 거의 걸러내지 못했어요. 그래서 위험 신호에 넣지 않았어요.</p>
        </details>
      )}

      {!x ? <div className="col-msg">불러오는 중…</div> : x.err ? <div className="col-msg">불러오지 못했어요</div> : (
        <>
          <h3 className="ck-h3">최근 분기보고서에서 바뀐 것</h3>
          {(w?.thesis || w?.kpi || w?.kill || w?.memo) && (
            <dl className="ck-thesis">
              {w.thesis && <><dt>보는 이유</dt><dd>{w.thesis}</dd></>}
              {w.kpi && <><dt>핵심 지표</dt><dd>{w.kpi}</dd></>}
              {w.kill && <><dt>깨지는 조건</dt><dd>{w.kill}</dd></>}
              {w.memo && <><dt>메모</dt><dd>{w.memo}</dd></>}
            </dl>
          )}
          {(x.rv || []).length === 0 ? (
            <p className="note">아직 보고서 요약이 없어요. 요약은 관심종목만 만듭니다.
              {last && <> 최신 보고서는 <b>{ckQ(last.fiscal_q)}</b>({last.rcept_dt} 공시)예요.</>}</p>
          ) : (
            <>
              <ul className="ck-rv"><CkReview r={x.rv[0]} /></ul>
              {x.rv.length > 1 && (
                <details className="fold"><summary>지난 분기 요약 {x.rv.length - 1}개</summary>
                  <ul className="ck-rv">{x.rv.slice(1).map((r) => <CkReview key={r.fiscal_q} r={r} />)}</ul></details>
              )}
            </>
          )}
          <h3 className="ck-h3">분기 매출·영업이익 <small>(3개월 값)</small></h3>
          <ResponsiveContainer width="100%" height={190}>
            <BarChart data={chart} syncId="ck" margin={{ top: 6, right: 4, left: 0, bottom: 0 }} barGap={2}>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis dataKey="q" tick={{ fontSize: 10 }} stroke="var(--axis)" />
              <YAxis tick={{ fontSize: 10 }} tickFormatter={eok} width={52} stroke="var(--axis)" />
              <Tooltip formatter={(v) => (v == null ? '—' : eok(v))} cursor={{ fill: 'var(--track)' }} />
              <ReferenceLine y={0} stroke="var(--axis)" />
              <Bar dataKey="rev" name="매출" fill="var(--muted)" radius={[4, 4, 0, 0]} />
              <Bar dataKey="op" name="영업이익" fill="var(--s1)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
          <div className="legend"><span><i className="sw" style={{ background: 'var(--muted)' }} />매출</span><span><i className="sw" style={{ background: 'var(--s1)' }} />영업이익</span></div>
          <h3 className="ck-h3">영업이익률</h3>
          <ResponsiveContainer width="100%" height={100}>
            <LineChart data={chart} syncId="ck" margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis dataKey="q" hide />
              <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => v.toFixed(0) + '%'} width={52} stroke="var(--axis)" />
              <Tooltip formatter={(v) => (v == null ? '—' : v.toFixed(1) + '%')} />
              <ReferenceLine y={0} stroke="var(--axis)" />
              <Line dataKey="margin" name="영업이익률" stroke="var(--s1)" dot={{ r: 3 }} strokeWidth={2} connectNulls isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
          <h3 className="ck-h3">분기 현금흐름 <small>(억원 · FCF = 영업현금흐름 − 설비투자)</small></h3>
          <div className="ck-chart">
            <ResponsiveContainer width="100%" height={170}>
              <ComposedChart data={chart} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
                <XAxis dataKey="q" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} tickFormatter={eok} width={52} />
                <Tooltip formatter={(v) => (v == null ? '—' : eok(v))} />
                <ReferenceLine y={0} stroke="var(--axis)" />
                <Bar dataKey="ocf" name="영업현금흐름" fill="var(--muted)" />
                <Bar dataKey="fcf" name="FCF" fill="var(--s1)" />
              </ComposedChart>
            </ResponsiveContainer>
            <div className="legend"><span><i className="sw" style={{ background: 'var(--muted)' }} />영업현금흐름</span><span><i className="sw" style={{ background: 'var(--s1)' }} />FCF(설비투자를 뺀 것)</span></div>
          </div>
          <p className="note">
            손익은 보고서에 적힌 <b>3개월 값</b>이에요. 4분기와 현금흐름은 보고서에 <b>누적만</b> 있어서 직전 분기 누적을 빼고,
            뺄 수 없으면 빈칸으로 둬요. 회사가 해 중간에 기준을 바꾸면(팔 사업을 떼어 놓는 등) 앞뒤 분기의 범위가 달라
            1년 전 비교가 어긋날 수 있어요.
          </p>

          <div className="scr-wrap">
            <table className="stats scr ck-qt">
              <thead>
                <tr><th>분기</th><th>매출</th><th>영업이익</th><th>이익률</th><th>영업CF</th><th>FCF</th>
                  <th>부채비율</th><th>현금</th><th>기준</th><th>원문</th></tr>
              </thead>
              <tbody>
                {[...(x.qs || [])].reverse().map((r) => (
                  <tr key={r.fiscal_q}>
                    <td>{ckQ(r.fiscal_q)}</td>
                    <td>{ckWon(r.revenue)}</td>
                    <td>{ckWon(r.op_income)}</td>
                    <td>{r.revenue && r.op_income != null ? ((r.op_income / r.revenue) * 100).toFixed(1) + '%' : '—'}</td>
                    <td>{ckWon(r.ocf)}</td>
                    <td>{r.ocf == null || r.capex == null ? '—' : ckWon(r.ocf - r.capex)}</td>
                    <td>{r.liabilities != null && r.equity > 0 ? ((r.liabilities / r.equity) * 100).toFixed(0) + '%' : '—'}</td>
                    <td>{ckWon(r.cash)}</td>
                    <td>{r.fs_div === 'CFS' ? '연결' : r.fs_div === 'OFS' ? '별도' : '—'}</td>
                    <td>{r.rcept_no ? <a href={dartUrl(r.rcept_no)} target="_blank" rel="noreferrer">{r.rcept_dt}</a> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="ck-h3">공시 사건 <small>(주요사항보고 · 정정공시는 뺌)</small></h3>
          {events.length === 0 ? <p className="note">최근 1년 주요사항보고가 없어요.</p> : (
            <ul className="ck-ev">
              {events.slice(0, 30).map((e) => (
                <li key={e.rcept_no}>
                  <time>{e.rcept_dt}</time>
                  <i className={'ck-flag ' + (CK_EV[e.kind]?.[1] || 'info')}>{CK_EV[e.kind]?.[0] || e.kind}</i>
                  <a href={dartUrl(e.rcept_no)} target="_blank" rel="noreferrer">{e.report_nm}</a>
                </li>
              ))}
            </ul>
          )}
          {audit && (
            <p className="note">
              🧾 <b>감사의견 {audit.detail?.year}</b>: {audit.detail?.opinion || '응답에 의견 칸이 비어 있음'}
              {' · '}감사인 {audit.detail?.auditor || '—'}
              {audit.detail?.auditor_changed && <> (전기 {audit.detail.prev_auditor}에서 교체 — 지정제로 흔한 일)</>}
              {audit.detail?.going_concern && <> · <i className="ck-flag bad">계속기업 불확실성</i></>}
            </p>
          )}

          {children}
        </>
      )}
    </section>
  )
}
