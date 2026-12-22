// 매물대 — 이 종목을 들고 있는 사람들이 대략 얼마에 샀나. profile.py 가 계산한 volume_profile 을 그린다.
// 모델: 하루 거래를 고가~저가에 나눠 쌓고, 매일 회전율만큼 옛 물량이 빠져나간다(Grinblatt & Han 2005).
// ⚠️ 지지·저항으로 읽지 않는다. 2026-12 에 현재 상장 947종목 · 약 17만 번의 진입으로 재 보니
//    위쪽 두꺼운 구간을 뚫고 더 오를 확률은 얇은 구간과 같았고(47.4% vs 48.3%), 지나가는 데만 더 걸렸다(10.3일 vs 8.7일).
//    아래쪽 두꺼운 구간은 오히려 더 떨어지는 쪽이 많았다(54% vs 46%).
import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabaseClient'
import { DN, UP, Gate, readAll, useLoad } from './lib'

const WINS = [{ days: 730, label: '2년' }, { days: 365, label: '1년' }, { days: 182, label: '6개월' }, { days: 91, label: '3개월' }]

async function loadCost(code, win) {
  const { data, error } = await supabase.from('volume_profile').select('*')
    .eq('code', code).eq('win_days', win).order('bin_lo', { ascending: false })   // 위(비싼 값) → 아래(싼 값)
  if (error) throw error
  if (!data.length) return null
  const from = new Date(Date.parse(data[0].dt) - win * 864e5).toISOString().slice(0, 10)
  const [px, adj] = await Promise.all([
    readAll('stock_daily', 'dt,close,shares,high,low,tval,mktcap', ['dt'], (q) => q.eq('code', code).gte('dt', from)),
    readAll('stock_adj', 'dt,ratio', ['dt'], (q) => q.eq('code', code)),
  ])
  return { rows: data, series: splitAdjust(px, adj) }
}

export default function CostMap({ code }) {
  const [win, setWin] = useState(365)
  const { data, state } = useLoad(() => loadCost(code, win), [code, win])
  return (
    <>
      <h3 className="ck-h3">다른 사람들은 얼마에 샀나 <small>(매물대 · 추정)</small></h3>
      <div className="seg">
        {WINS.map((w) => <button key={w.days} className={win === w.days ? 'on' : ''} onClick={() => setWin(w.days)}>{w.label}</button>)}
      </div>
      <Gate state={state}>{() => (data ? <ProfileBody rows={data.rows} series={data.series} />
        : <p className="note">이 종목은 이 기간의 매물대가 없어요. 상장한 지 얼마 안 됐거나 거래가 적은 종목입니다.</p>)}</Gate>
    </>
  )
}

// 수량 표기: 억/만주 단위로 접어 읽기 쉽게
const qtyFmt = (v) => {
  if (v == null) return '—'
  if (v >= 1e8) return (v / 1e8).toFixed(1) + '억주'
  if (v >= 1e4) return Math.round(v / 1e4).toLocaleString() + '만주'
  return Math.round(v).toLocaleString() + '주'
}

// 수정주가 보정 — profile.py의 split_adjust와 같은 규칙이다(둘 중 하나만 고치면 안 됨).
// 1순위: stock_adj(KRX 기준가에서 나온 거래소 조정 비율 — 분할·무상증자·유상증자 권리락·감자).
// 2순위(그 종목에 사건 기록이 없을 때만): 상장주식수가 급변한 날 주가가 그 역수만큼 움직였으면 분할.
//   이 옛 판정은 무상·유상증자를 못 잡는다 — 주가가 꺾이는 권리락일과 주식수가 늘어나는 신주 상장일이
//   2~3주 떨어져 있어서다(실측 티앤엘 2026-08-06 / 08-28).
// 이걸 안 하면 분할 종목(예: LS ELECTRIC 1:5)의 주가선이 매물대와 어긋나 보인다.
//
// 보정과 함께 '매물대 평균선'(G&H 참조가격)도 계산한다: 잔존 물량의 가중평균 매입가.
//   매일  잔존총량 M ← (1-회전율)·M + 그날 수량 q
//         가중합  S ← (1-회전율)·S + q × 그날 대표가
//   평균선 R = S ÷ M   — 매물대 막대(비례 소진 모델)와 정확히 같은 가정이라 서로 들어맞는다.
// 주가가 R 위면 평균 보유자가 이익권(매물 압력 완화), 아래면 물려 있는 상태.
function splitAdjust(rows, adj = []) {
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
  let M = 0, S = 0
  return rows.map((r, i) => {
    let ref = null
    if (r.tval > 0 && r.mktcap > 0 && r.high > 0) {
      const V = Math.min(r.tval / r.mktcap, 0.5)           // 회전율 (profile.py와 같은 클립)
      const typ = ((r.high + r.low + r.close) / 3) * f[i]  // 보정된 대표가
      const q = r.tval / typ                               // 그날 손바뀐 수량(보정 단위)
      M = (1 - V) * M + q
      S = (1 - V) * S + q * typ
      ref = M > 0 ? S / M : null
    } else if (M > 0) {
      ref = S / M                                          // 거래정지일 — 평균선 유지
    }
    return { dt: r.dt, close: r.close * f[i], ref }
  })
}

// 매물대 막대 위에 겹쳐 그리는 주가선. 막대와 같은 영역·같은 가격 범위를 쓰므로
// 선이 지나간 높이의 막대가 곧 그 가격대의 매물이다.
// viewBox는 세로만 실제 픽셀, 가로는 100 고정 + preserveAspectRatio="none"으로 늘린다.
// (가로로 늘어나도 선 굵기는 유지되게 vector-effect="non-scaling-stroke")
function PriceLine({ series, lo, hi, height }) {
  if (!series.length || hi <= lo) return null
  const y = (p) => ((hi - p) / (hi - lo)) * height
  const n = Math.max(1, series.length - 1)
  const path = (get) => series.map((s, i) => {
    const v = get(s)
    return v == null ? '' : `${i && get(series[i - 1]) != null ? 'L' : 'M'}${(i / n) * 100},${y(v).toFixed(2)}`
  }).filter(Boolean).join(' ')
  const d = path((s) => s.close)
  const dr = path((s) => s.ref)
  // 선 굵기는 CSS로 준다 — 모바일에선 화면이 좁고 막대 색이 진해 데스크톱 굵기로는 선이 묻힌다
  // (특히 주체별 스택의 보라·청록 위에서 어두운 주가선이 안 보인다는 실사용 지적).
  return (
    <svg className="vp-overlay" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none"
      aria-label="주가 추이">
      {/* 매물대 평균선(보유자 평단 추정) — 주가선 밑에 깔아 주가가 우선 읽히게 */}
      {dr && <path className="vp-refline" d={dr} fill="none" strokeDasharray="5 3" />}
      {/* 흰 테두리를 밑에 깔아 빨간·파란 막대 위에서도 선이 끊겨 보이지 않게 */}
      <path className="vp-priceline-halo" d={d} fill="none" />
      <path className="vp-priceline" d={d} fill="none" />
    </svg>
  )
}

const ZOOM_ROWS = 20               // 확대 시 보여줄 구간 수 — 60구간이면 3배 배율

function ProfileBody({ rows, series }) {
  const [hover, setHover] = useState(null)
  // 확대: 가격축의 일부만 잘라 같은 높이에 펼친다(막대가 두꺼워짐). rows 기준 인덱스 범위.
  const [zoom, setZoom] = useState(null)
  // 종목·창을 바꾸면 확대·선택을 푼다 — 다른 가격대의 인덱스를 그대로 들고 있으면 엉뚱한 구간이 열린다
  useEffect(() => { setZoom(null); setHover(null) }, [rows])
  const px = rows[0].px
  const dt = rows[0].dt
  const daily = rows[0].daily_qty          // 최근 20일 평균 거래량(주)
  const vratio = rows[0].vol_ratio
  const mid = (r) => (r.bin_lo + r.bin_hi) / 2
  const above = rows.filter((r) => mid(r) > px)
  const upShare = above.reduce((s, r) => s + r.share, 0)
  const wall = above.length ? above.reduce((a, b) => (b.share > a.share ? b : a)) : null
  const upQty = above.reduce((s, r) => s + (r.qty || 0), 0)
  const fmt = (v) => Math.round(v).toLocaleString()
  // 확대 중이면 그 구간만 그린다. off = 보이는 첫 줄의 전체 인덱스 — hover·hb·경로계산은
  // 전부 '전체 인덱스'로 다뤄야 현재가가 화면 밖에 있어도 누적 물량이 맞게 나온다.
  const canZoom = rows.length > ZOOM_ROWS + 4
  const off = zoom ? zoom.from : 0
  const shown = zoom ? rows.slice(zoom.from, zoom.to + 1) : rows
  // 막대 길이는 '보이는 범위의 최대=1' — 확대하면 그 구간 안에서 다시 정규화된다(캡션에 명시)
  const max = Math.max(...shown.map((r) => r.share))
  // 가격 라벨은 12개 안팎만 (90구간을 다 쓰면 겹쳐서 못 읽음)
  const step = Math.max(1, Math.ceil(shown.length / 12))
  // 현재가 표시선: 현재가가 속한 구간 위에 그린다 (확대로 화면 밖이면 안 그림)
  const nowIdxFull = rows.findIndex((r) => r.bin_lo <= px)
  const nowIdx = nowIdxFull - off
  const nowVisible = nowIdx >= 0 && nowIdx < shown.length
  // rows는 고가→저가 순 — 보이는 막대 영역의 위·아래 끝이 곧 주가 차트의 y 범위가 된다
  const hiEdge = shown[0].bin_hi
  const loEdge = shown[shown.length - 1].bin_lo
  const lastRef = series.length ? series[series.length - 1].ref : null

  function zoomTo(i) {
    if (!canZoom) return
    const half = Math.floor(ZOOM_ROWS / 2)
    const to = Math.min(rows.length - 1, Math.max(i + half, ZOOM_ROWS - 1))
    setZoom({ from: Math.max(0, to - ZOOM_ROWS + 1), to })
  }
  // 차트 높이는 막대 목록을 실측해 맞춘다. 막대 높이가 CSS(모바일 12px/데스크톱 9px)로
  // 달라지므로 상수로 계산하면 화면 폭에 따라 두 축이 어긋난다.
  const barsRef = useRef(null)
  const [chartH, setChartH] = useState(0)
  useEffect(() => {
    const el = barsRef.current
    if (!el) return
    const measure = () => setChartH(el.offsetHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [rows])

  // 현재가에서 그 구간까지 '지나가야 할' 물량. 위로 가면 저항, 아래로 가면 지지를 누적한다.
  // rows는 고가→저가 순이라 위쪽은 hover~nowIdx, 아래쪽은 nowIdx~hover 구간이 경로가 된다.
  // 인덱스는 항상 '전체 기준' — 확대로 화면 밖이 된 구간도 경로에 포함돼야 누적이 맞다.
  function pathQty(i) {
    const [a, b] = i < nowIdxFull ? [i, nowIdxFull] : [nowIdxFull, i]
    return rows.slice(a, b + 1).reduce((s, r) => s + (r.qty || 0), 0)
  }

  return (
    <>
      <div className="raw-figs">
        <div className="raw-fig"><span className="rf-label">현재가 ({dt})</span><span className="rf-val">{fmt(px)}</span></div>
        <div className="raw-fig"><span className="rf-label">지금 손실인 물량</span>
          <span className="rf-val" style={{ color: upShare > 60 ? '#c0392b' : undefined }}>{Math.round(upShare)}%</span></div>
        <div className="raw-fig"><span className="rf-label">위쪽에서 가장 많이 산 가격대</span>
          <span className="rf-val">{wall ? `${fmt(wall.bin_lo)}~${fmt(wall.bin_hi)} (+${(mid(wall) / px * 100 - 100).toFixed(1)}%)` : '없음 (신고가 영역)'}</span></div>
      </div>
      {daily > 0 && (
        <div className="raw-figs">
          <div className="raw-fig"><span className="rf-label">위쪽 물량을 다 지나가려면</span>
            <span className="rf-val">{above.length ? `${(upQty / daily).toFixed(1)}일치` : '—'}</span>
            <span className="rf-sub">위쪽 물량 ÷ 하루 평균 거래량</span></div>
          <div className="raw-fig"><span className="rf-label">하루 평균 거래량 (20일)</span>
            <span className="rf-val">{qtyFmt(daily)}</span>
            <span className="rf-sub">최근 20거래일</span></div>
          <div className="raw-fig"><span className="rf-label">최근일 거래량 배율</span>
            <span className="rf-val" style={{ color: vratio >= 1.5 ? '#c0392b' : undefined }}>
              {vratio == null ? '—' : `${vratio.toFixed(2)}배`}</span>
            <span className="rf-sub">마지막 거래일 ÷ 20일 평균</span></div>
        </div>
      )}
      <div className="cost-chart">
        {canZoom && (
          <div className="vp-zoombar">
            {zoom ? (
              <>
                <span className="vp-zoomtag">🔍 {fmt(loEdge)}~{fmt(hiEdge)} 확대 중
                  ({rows.length}구간 중 {shown.length})</span>
                <button onClick={() => setZoom(null)}>전체 보기</button>
              </>
            ) : (
              <span className="vp-zoomhint">막대를 누르면 그 가격대를 확대해서 봅니다</span>
            )}
          </div>
        )}
        <div className="vp-wrap">
          <div className={'vp-bars' + (zoom ? ' vp-zoom' : '')} ref={barsRef}>
            {shown.map((r, i) => {
              const fi = i + off              // 전체 인덱스 — hover·주체별 겹침층·경로계산의 기준
              return (
                // 모바일엔 커서가 없다 — 탭으로도 같은 정보가 뜨게 클릭을 함께 받는다.
                // 클릭은 그 가격대로 확대까지 한다(다시 누르면 그 자리를 중심으로 재확대).
                <div key={r.bin_lo} className={'vp-row' + (hover === fi ? ' on' : '')}
                  onMouseEnter={() => setHover(fi)} onMouseLeave={() => setHover(null)}
                  onClick={() => { setHover(fi); zoomTo(fi) }}>
                  <span className="vp-price">{i % step === 0 ? fmt(r.bin_lo) : ''}</span>
                  {/* 래퍼가 있어야 주체별 스택을 모델 막대와 같은 왼쪽 끝에서 겹칠 수 있다 */}
                  <div className="vp-barwrap">
                    <div className="vp-bar" style={{
                      width: `${Math.max(0.5, r.share / max * 100)}%`,
                      background: mid(r) > px ? UP : DN,
                    }} />
                  </div>
                </div>
              )
            })}
            {/* 주가선은 막대 위에 겹친다. 커서 판정은 막대가 받아야 하므로 pointer-events는 꺼둔다 */}
            {series.length > 1 && chartH > 0 && (
              <PriceLine series={series} lo={loEdge} hi={hiEdge} height={chartH} />
            )}
            {/* 현재가선도 절대배치 — 흐름에 끼우면 그만큼 아래 막대가 밀려 주가선과 눈금이 어긋난다 */}
            {nowVisible && (
              <div className="vp-now" style={{ top: `${(nowIdx / shown.length) * 100}%` }}>
                <span>현재가 {fmt(px)}</span>
              </div>
            )}
          </div>
          {series.length > 1 && (
            <div className="vp-chart-cap">
              {lastRef != null && (
                <span className="vp-ref-cap">
                  <i>┄</i> 평균 매입가 {fmt(lastRef)}
                  ({px >= lastRef ? '지금이 더 높음 +' : '지금이 더 낮음 '}
                  {(px / lastRef * 100 - 100).toFixed(1)}%)
                </span>
              )}
              {series.length > 1 && <>{series[0].dt} ~ {series[series.length - 1].dt}</>}
            </div>
          )}
        </div>
        {hover != null && (
          <div className="vp-tip">
            <b>{fmt(rows[hover].bin_lo)} ~ {fmt(rows[hover].bin_hi)}</b>
            <span>({(mid(rows[hover]) / px * 100 - 100).toFixed(1)}%)</span>
            {rows[hover].qty != null && <em>이 구간 {qtyFmt(rows[hover].qty)}</em>}
            {daily > 0 && (
              <em>현재가↔여기 {qtyFmt(pathQty(hover))} = <b>{(pathQty(hover) / daily).toFixed(1)}일치</b></em>
            )}
          </div>
        )}
        <p className="note">
          막대가 길수록 그 가격에 산 사람이 많이 남아 있다는 추정이에요. 굵은 선은 주가, 초록 점선은 <b>모두의 평균 매입가</b>입니다.
          <b style={{ color: UP }}> 빨강</b>은 지금 손실인 물량, <b style={{ color: DN }}>파랑</b>은 이익인 물량.
        </p>
        <p className="note owarn-inline">
          ⚠️ <b>지지선·저항선으로 쓰지 마세요.</b> 실제로 재 보니 위쪽 두꺼운 구간이 상승을 막지 않았고(더 오를 확률 47% 대 48%),
          지나가는 데 이틀쯤 더 걸릴 뿐이었어요. 아래쪽 두꺼운 구간에 들어오면 받쳐 주기보다 더 떨어진 경우가 많았습니다(54%).
        </p>
      </div>
    </>
  )
}
