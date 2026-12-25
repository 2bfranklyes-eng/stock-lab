// 「캡처로 보기」 — 증권사 앱의 화면(현재가, 당일·일봉·주봉·월봉 차트, 투자자별 매매)을 여러 장 붙여넣으면 그 종목을 찾아
// 사진에서 읽은 것과 이 앱의 자료를 합쳐 근거를 보여준다. 사라·팔라는 말은 하지 않는다.
// AI(서버 함수 supabase/functions/snap)는 두 가지만 한다: 사진에 적힌 값과 보이는 모양을 옮겨 적기, 사람이 확인한 사실 목록을 쉬운 말로 풀기.
// 앱 주소가 공개라서 암호가 있어야 쓸 수 있다. 암호는 이 브라우저(localStorage)에만 둔다.
import { useEffect, useRef, useState } from 'react'
import { loadCheck, num, readAll, sign, useLoad, won } from './lib'
import { KIND, facts, hasLines, look, match, readPics, tidy } from './snapCalc'
import { supabase } from './supabaseClient'

const KEY = 'stocklab.snap.v1', TOP = 6, MAX = 2576          // 한 번에 읽는 사진 수(서버 함수와 같게), AI 가 보는 그림의 긴 변 한도(픽셀. 더 커도 줄여서 본다)
const saved = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }
const keep = (v) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY) } catch { /* 저장 불가 */ } }

async function call(body) {
  const { data, error } = await supabase.functions.invoke('snap', { body, timeout: 150_000 })
  if (!error) return data
  const j = await error.context?.json?.().catch(() => null)
  throw Object.assign(new Error(j?.msg || '서버에 닿지 못했어요. 인터넷을 확인해 주세요. 처음 쓰는 거라면 README 의 「캡처로 보기 준비」를 먼저 해야 해요.'), { status: error.context?.status })
}

// 그림을 다시 그려 크기를 줄인다. 사진에 붙은 위치·기기 정보도 이때 빠진다.
// 작은 글씨가 뭉개지지 않게 되도록 PNG 로 두고, 여섯 장을 한꺼번에 보내기에 너무 클 때만 JPEG 로 바꾼다
async function shrink(blob) {
  const b = await createImageBitmap(blob), k = Math.min(1, MAX / Math.max(b.width, b.height))
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(b.width * k), height: Math.round(b.height * k) }), g = c.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, c.width, c.height)
  g.drawImage(b, 0, 0, c.width, c.height)
  let url = c.toDataURL('image/png')
  for (const q of [0.92, 0.8, 0.65]) if (url.length > 9e5) url = c.toDataURL('image/jpeg', q)
  return url
}

// 목록에는 없지만 매일 점검은 하는 종목(코스닥 작은 회사 등)도 찾을 수 있게 전자공시 회사 목록을 덧붙인다
let corpOnce = null
async function everyone(stocks) {
  corpOnce ||= readAll('dart_corp', 'code,name', ['corp_code']).catch(() => { corpOnce = null; return [] })
  const [corp, k] = await Promise.all([corpOnce, loadCheck()]), have = new Set(stocks.map((s) => s.code))
  return [...stocks, ...corp.filter((c) => c.code && !have.has(c.code)).map((c) => ({ ...c, gurus: {}, chk: k.s[c.code] || null }))]
}

async function loadOne(s) {
  if (!s) return null
  const k = await loadCheck()
  if (s.market === 'US' || s.out) return { code: s.code, k }
  const from = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10), of = (q) => q.eq('code', s.code)
  const [px, adj, rv, kospi] = await Promise.all([
    readAll('stock_daily', 'dt,close,shares,tval', ['dt'], (q) => of(q).gte('dt', from)), readAll('stock_adj', 'dt,ratio', ['dt'], of), readAll('review', 'fiscal_q,summary', ['fiscal_q'], of),
    readAll('price_daily', 'dt,close', ['dt'], (q) => q.eq('market', 'KR').eq('code', 'kr_index').gte('dt', from)).catch(() => [])])
  return { code: s.code, k, px, adj, kospi, rv: rv.filter((x) => x.summary).pop() }
}

let made = 0
export default function Snap({ stocks, onPick }) {
  const [pics, setPics] = useState([]), box = useRef([])      // box: 잇달아 붙여넣어도 앞의 사진을 잃지 않게 최신 목록을 들고 있는다
  const [pass, setPass] = useState(saved), [known, setKnown] = useState(() => !!saved())
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [left, setLeft] = useState(null), [usd, setUsd] = useState(0)
  const [r, setR] = useState(null), [all, setAll] = useState(stocks), [hit, setHit] = useState(null), [q, setQ] = useState('')
  const [s, setS] = useState(null), [say, setSay] = useState(null), [open, setOpen] = useState(false)      // open: 사진마다 옮겨 적은 줄을 펼쳤나
  const working = useRef(false)                                // 읽거나 정리하는 동안 사진이 바뀌면 앞 사진의 답이 섞인다
  const { data, state } = useLoad(() => loadOne(s), [s?.code]), D = data?.code === s?.code ? data : null

  const put = (a) => { box.current = a; setPics(a) }
  const clear = () => { setR(null); setHit(null); setS(null); setSay(null); setQ(''); setErr(''); setOpen(false) }
  const add = async (files) => {
    if (working.current || !files.length) return
    const got = await Promise.all(files.slice(0, TOP).map((f) => shrink(f).catch(() => null)))
    if (working.current) return
    const had = box.current, next = [...had, ...[...new Set(got)].filter((src) => src && !had.some((x) => x.src === src)).map((src) => ({ id: ++made, src }))]
    if (Math.min(next.length, TOP) > had.length) { clear(); put(next.slice(0, TOP)) }
    if (got.includes(null)) setErr('그림을 열지 못했어요. 캡처한 그림(PNG·JPG)인지 확인해 주세요.')
    else if (next.length > TOP || files.length > TOP) setErr(`한 번에 ${TOP}장까지예요. 넘치는 사진은 넣지 않았어요.${had.some((x) => x.old) ? ' 다른 종목을 보려면 「모두 지우기」를 먼저 눌러 주세요.' : ''}`)
    else if (next.length === had.length) setErr('이미 넣은 사진이에요.')
  }
  const keepOnly = (f) => { clear(); const a = box.current.filter(f); put(a); if (!a.some((x) => x.old)) setUsd(0) }
  useEffect(() => {
    const f = (e) => { const x = [...(e.clipboardData?.files || [])].filter((v) => v.type.startsWith('image/')); if (x.length) { e.preventDefault(); add(x) } }
    addEventListener('paste', f)
    return () => removeEventListener('paste', f)
  }, [])
  const paste = async () => {
    try {
      const got = []
      for (const x of await navigator.clipboard.read()) { const t = x.types.find((v) => v.startsWith('image/')); if (t) got.push(await x.getType(t)) }
      if (got.length) return add(got)
      setErr('복사해 둔 그림이 없어요. 캡처를 먼저 복사해 주세요.')
    } catch { setErr('이 브라우저에서는 단추로 붙여넣을 수 없어요. Ctrl+V 를 누르거나 「사진 고르기」로 넣어 주세요.') }
  }
  const run = async (what, f) => {
    working.current = true; setBusy(what); setErr('')
    try { await f(); keep(pass); setKnown(true) } catch (e) {
      if (e.status === 401) { keep(''); setKnown(false) }
      setErr(e.message)
    }
    working.current = false; setBusy('')
  }
  const ask = async (body) => { const a = await call({ ...body, pass }); setLeft(a.left); setUsd((v) => v + (a.usd || 0)); return a.out }
  const choose = (x) => { setS(x); setSay(null); setQ(''); if (!x.out) onPick(x) }
  const read = () => run('read', async () => {
    const [one, ...more] = box.current.map((x) => { const [, type, data] = x.src.match(/^data:(image\/\w+);base64,(.+)$/); return { type, data } })
    const [out, rows] = await Promise.all([ask({ kind: 'read', ...one, more }), everyone(stocks).catch(() => stocks)])
    if (!out.one) throw new Error('종목 하나의 시세나 차트 화면이 아닌 것 같아요. 종목 이름과 현재가가 보이는 캡처를 함께 넣어 주세요.')
    const m = match(out, rows)
    put(box.current.map((x) => ({ ...x, old: true })))
    // 서버 함수가 예전 것이면 첫 사진의 시세만 돌아온다
    setR({ ...out, pics: out.pics ? readPics(out.pics, more.length + 1) : [], half: !out.pics && more.length > 0 }); setAll(rows); setHit(m)
    if (m.s) choose(m.s)
  })
  const set = (x) => { setR((o) => ({ ...o, ...x })); setSay(null) }

  const L = r && D ? look(r, D) : null
  const F = L?.p > 0 && !L.far ? facts(s, D.k, r, L, D.rv, stocks.filter((x) => x.score != null).length) : null
  const some = s && (s.chk || s.score != null || Object.keys(s.gurus).length > 0 || hasLines(r))
  const tell = () => run('tell', async () => setSay({ ...tidy(await ask({ kind: 'tell', facts: F.map((x) => x.t) }), F), F }))
  const gate = !known && <input type="password" className="scr-q" placeholder="캡처로 보기 암호" aria-label="캡처로 보기 암호" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} />
  const lines = (r?.pics || []).reduce((n, x) => n + x.nums.length + x.seen.length, 0), skip = (r?.pics || []).filter((x) => !x.same).map((x) => x.no)
  const fresh = pics.filter((x) => !x.old).length, mix = fresh > 0 && fresh < pics.length
  const w = q.trim().toLowerCase(), found = w ? all.filter((x) => x.name.toLowerCase().includes(w) || x.code.toLowerCase().includes(w)).slice(0, 6) : hit?.list || []

  return (
    <section className="card snap">
      <h2>캡처로 보기</h2>
      <p className="note">증권사 앱에서 한 종목의 화면을 캡처해서 붙여넣으면(Ctrl+V) 이 앱의 자료와 합쳐 근거를 보여줘요. <b>현재가, 당일 차트, 일봉, 주봉, 월봉</b>을 함께 넣으면 긴 흐름부터 오늘까지 같이 봐요({TOP}장까지). 사라는 추천은 하지 않아요.</p>
      <div className="seg">
        {navigator.clipboard?.read && <button disabled={!!busy} onClick={paste}>붙여넣기</button>}
        <label className="snap-file">사진 고르기<input type="file" accept="image/*" multiple disabled={!!busy} onChange={(e) => { add([...e.target.files]); e.target.value = '' }} /></label>
        {pics.length > 0 && <button disabled={!!busy} onClick={() => keepOnly(() => false)}>모두 지우기</button>}
      </div>

      {pics.length > 0 && (
        <ul className={open ? 'snap-pics read' : 'snap-pics'}>
          {pics.map((x, i) => <Pic key={x.id} n={i + 1} src={x.src} p={r?.pics[i]} open={open} busy={!!busy} out={r ? null : () => keepOnly((y) => y.id !== x.id)}
            set={(p) => set({ pics: r.pics.map((y, j) => (j === i ? p : y)) })} />)}
        </ul>
      )}
      {skip.length > 0 && !open && <p className="note">쓰지 않는 사진: {skip.join(', ')} (다른 종목이거나, 주식 화면이 아니거나, 읽지 못했어요)</p>}
      {(lines > 0 || open) && <p className="note">사진에서 {lines}줄을 옮겨 적었어요. 잘못 읽은 숫자가 있으면 분석도 틀려요. <button className="wdir" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '접기' : '읽은 내용 확인하기'}</button></p>}
      {pics.length > 0 && !r && (
        <form onSubmit={(e) => { e.preventDefault(); read() }}>
          <p className="note"><b>계좌번호나 잔고가 보이면 잘라 내고 다시 붙여넣어 주세요.</b> 이 앱은 사진을 저장하지 않지만, 읽어 주는 AI 회사(Anthropic)에는 30일 동안 남아요.</p>
          <div className="seg">
            {gate}
            {/* 한 종목을 본 뒤 다음 종목을 붙여넣으면 앞 종목의 사진과 섞이므로, 따로 읽을지 함께 읽을지 고르게 한다 */}
            {mix && <button type="button" className="on" disabled={!!busy || !pass} onClick={() => { keepOnly((x) => !x.old); read() }}>새 사진 {fresh}장만 읽기</button>}
            <button className="on" disabled={!!busy || !pass}>{busy ? '읽는 중…' : mix ? `앞 사진까지 ${pics.length}장 함께 읽기` : `사진 ${pics.length}장 읽기`}</button>
          </div>
        </form>
      )}
      {err && <p className="note owarn-inline" role="alert">⚠️ {err}</p>}
      {r?.half && <p className="note owarn-inline">⚠️ 서버 함수(snap)가 예전 것이라 첫 사진의 시세만 읽었어요. Supabase 에서 함수 코드를 새 것으로 바꿔 주세요.</p>}

      {r && !s && (
        <>
          <p className="note">{hit.list.length ? <>캡처의 이름은 <b>{r.name || '못 읽음'}</b>{r.code && ` (${r.code})`}이에요. 어느 종목인가요?</>
            : !r.name && !r.code ? '사진에서 종목 이름을 읽지 못했어요. 어느 종목인지 찾아서 골라 주세요.'
              : <><b>{r.name}</b>{r.code && ` (${r.code})`} 자료가 이 앱에 없어요. ETF, 아주 작은 회사, 투자자 조건에 걸리지 않은 미국 회사는 자료를 모으지 않아요. 이름을 잘못 읽었다면 직접 찾아 주세요.</>}</p>
          <div className="seg">
            <input className="scr-q" placeholder="종목명 · 코드로 찾기" aria-label="캡처한 종목 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
            {found.map((x) => <button key={x.code} onClick={() => choose(x)}>{x.name} {x.code}</button>)}
            {hasLines(r) && <button onClick={() => choose({ code: r.code || 'x', name: r.name || '이름을 못 읽은 종목', gurus: {}, out: true, market: r.usd || /^[A-Z]{1,5}([.-][A-Z])?$/i.test(r.code || '') ? 'US' : null })}>앱 자료 없이 사진만 보기</button>}
          </div>
        </>
      )}
      {s && <Read s={s} r={r} set={set} L={L} state={state} busy={!!busy} other={() => { setS(null); setSay(null) }} />}

      {F && (some ? !say && (
        <div className="seg">{gate}<button className="on" disabled={!!busy || !pass} onClick={tell}>{busy ? '분석하는 중…' : s.out ? '사진 내용 정리하기' : '앱 자료와 합쳐 분석하기'}</button></div>
      ) : <p className="note">이 종목은 앱에 자료가 거의 없어서 정리해 줄 근거가 없어요.</p>)}
      {busy && <p className="note" role="status">1~2분 걸릴 수 있어요. 끝날 때까지는 사진을 더하거나 뺄 수 없어요.</p>}
      {say && <Say {...say} />}
      {left != null && <p className="note">오늘 {left}번 더 쓸 수 있어요(사진 두 장에 한 번, 분석에 한 번).{usd > 0 && ` 이 사진들에 쓴 크레딧은 약 ${usd.toFixed(2)}달러예요.`}</p>}
    </section>
  )
}

// 사진 한 장. 읽기 전에는 작은 그림과 빼기 단추, 읽은 뒤 펼치면 옮겨 적은 줄 — 틀린 줄은 사람이 뺀다
function Pic({ n, src, p, open, busy, out, set }) {
  const [big, setBig] = useState(false), no = `사진 ${n}`
  const lines = (k) => p[k].map((t) => <li key={t}>{t}<button className="snap-x" disabled={busy} aria-label={`빼기: ${t}`} title="틀렸으면 빼기" onClick={() => set({ ...p, [k]: p[k].filter((v) => v !== t) })}>✕</button></li>)
  return (
    <li className={big ? 'big' : undefined}>
      <button className="snap-th" aria-expanded={big} aria-label={`${no} ${big ? '작게' : '크게'} 보기`} onClick={() => setBig(!big)}><img src={src} alt="" /></button>
      <div>
        <p className="snap-no"><b>{no}{p?.same && ` · ${KIND[p.kind]}`}</b>{open && p?.span && <span>{p.span}</span>}{out && <button className="snap-x" disabled={busy} aria-label={`${no} 빼기`} title="빼기" onClick={out}>✕</button>}</p>
        {open && p && (!p.same ? <p className="note">{p.miss ? '이 사진은 읽지 못했어요.' : '다른 종목이거나 주식 화면이 아닌 것 같아서 쓰지 않아요.'}</p>
          : p.nums.length + p.seen.length === 0 ? <p className="note">따로 옮겨 적은 내용이 없어요.</p>
            : <>{p.nums.length > 0 && <ul className="plain">{lines('nums')}</ul>}{p.seen.length > 0 && <><p className="note">눈으로 본 모양(어림)</p><ul className="plain">{lines('seen')}</ul></>}</>)}
      </div>
    </li>
  )
}

const OF = { day: '하루', week: '한 주', tick: '한 번 체결', unknown: '모름' }
function Read({ s, r, set, L, state, busy, other }) {
  const us = s.market === 'US', usd = us && (r.usd ?? true), p = L?.place, t = L?.trade, m = L?.flow?.find((x) => x.m === 3) || L?.flow?.[0]
  const box = (k, name, unit = 1) => (
    <label>{name} <input type="number" className="wnum" min="0" step="any" disabled={busy} aria-label={name} value={r[k] == null ? '' : +(r[k] / unit).toFixed(2)}
      onChange={(e) => set({ [k]: e.target.value === '' ? null : +e.target.value * unit })} /></label>
  )
  const cash = (v) => (usd ? '$' + v.toLocaleString() : Math.round(v).toLocaleString() + '원')
  const was = [p?.past, ...(L?.was || []), L?.day?.past, t?.past].filter(Boolean)
  return (
    <div className="pc">
      <div className="af-head">
        <b>{s.name}</b>
        {box('price', usd ? '가격($)' : '가격(원)')}
        {!us && box('value', '거래대금(억)', 1e8)}
        {!us && box('volume', '거래량(주)')}
        {!us && r.volume != null && <label>거래량 기간 <select className="wnum" disabled={busy} value={r.volume_of} onChange={(e) => set({ volume_of: e.target.value })}>
          {Object.entries(OF).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
        <button className="wdir" disabled={busy} onClick={other}>다른 종목이에요</button>
      </div>
      {state === 'loading' ? <p className="note">앱 자료와 견주는 중…</p> : !L ? <p className="note">시세를 불러오지 못했어요.</p> : (
        <>
          {!(L.p > 0) ? <p className="note owarn-inline">⚠️ 가격을 읽지 못했어요. 직접 넣어 주세요.</p>
            : L.auto ? <p className="note">사진에 현재가가 없어서 앱의 최근 종가({L.last.dt} {cash(L.last.close)})로 봤어요. 지금 가격을 알면 위에 넣어 주세요.</p>
              : L.far ? <p className="note owarn-inline">⚠️ 앱의 최근 종가({L.last.dt}, {cash(L.last.close)})와 30% 넘게 달라요. 가격이나 종목을 잘못 읽었는지 확인해 주세요. 오늘 액면분할이 있었어도 이렇게 나와요.</p>
                : L.last && <p className="note">{L.seen ? '✓ 읽은 가격이 앱의 시세와 이어져요. ' : '앱의 시세는 하루 이상 늦어요. 가격이 맞는지 캡처와 견줘 보세요. '}앱의 최근 종가는 {L.last.dt} {cash(L.last.close)}이에요.</p>}
          {L.odd && <p className="note owarn-inline">⚠️ 거래량과 거래대금이 서로 맞지 않아요. 단위를 잘못 읽었을 수 있으니 고쳐 주세요.</p>}
          {(p?.at != null || t || m) && (
            <div className="cells">
              {p?.at != null && <div><span>{p.since ? `${p.since} 상장 뒤` : L.last ? '최근 1년' : '52주'} 범위에서</span><b>아래에서 {Math.round(p.at * 100)}%</b>
                <div className="snap-bar"><i style={{ left: p.at * 100 + '%' }} /></div><em>최저 {cash(p.lo)} · 최고 {cash(p.hi)}({sign(p.off, 1)})</em></div>}
              {m && <div><span>{m.m}개월 동안({L.last.dt.slice(5)}까지)</span><b>{sign(m.r, 1)}</b>{m.k != null && <em>같은 때 코스피 {sign(m.k, 1)}</em>}
                <em>{L.flow.filter((x) => x !== m).map((x) => `${x.m}개월 ${sign(x.r)}`).join(' · ')}</em></div>}
              {t && <div><span>{t.week ? '한 주 거래' : '캡처한 날 거래'}</span><b>평소의 {num(t.x)}배</b><em>{won(t.now)} 원 · 평소 {t.week ? '한 주' : '하루'} {won(t.base)} 원{t.week ? ' · 한 주가 안 끝났으면 더 늘어요' : t.open && ' · 장중이면 더 늘어요'}</em></div>}
            </div>
          )}
          {was.length > 0 && <ul className="plain snap-was">{was.map((x) => <li key={x}>{x}</li>)}</ul>}
          {t && <p className="note">평소 거래는 한국거래소 것만 센 값이라, 증권사 앱이 넥스트레이드까지 합쳐 보여주면 배수가 크게 나와요.</p>}
          {!us && !t && !L.odd && L.last && !L.far && <p className="note">{r.volume_of === 'tick' && r.volume != null ? '한 번 체결된 수량으로는 거래가 많은지 알 수 없어요.' : '하루 거래량을 읽지 못했어요.'} 하루 거래량이나 거래대금이 보이게 캡처하면 평소와 견줘 드려요.</p>}
        </>
      )}
    </div>
  )
}

function Say({ head, flow, cross, good, bad, ask, cut, F }) {
  const List = ({ name, list }) => list.length > 0 && (
    <>
      <h3 className="ck-h3">{name}</h3>
      <ul className="plain">{list.map((x) => <li key={x.text}>{x.text}{[...new Set(x.from)].map((i) => <i key={i} className="gdup" title={F[i - 1].t}>{F[i - 1].k}</i>)}</li>)}</ul>
    </>
  )
  return (
    <div className="pc snap-say">
      {head && <p className="pc-lead">{head.text}</p>}
      <List name="주가가 걸어온 길" list={flow} />
      <List name="사진과 앱 자료를 함께 보면" list={cross} />
      <List name="좋게 볼 점" list={good} />
      <List name="조심할 점" list={bad} />
      <List name="사기 전에 직접 확인할 것" list={ask} />
      <p className="note">문장은 AI가 썼고, 근거로 든 자료에 있는 숫자만 남겼어요.{cut > 0 && ` 맞지 않는 문장 ${cut}개는 뺐어요.`} 뜻까지 맞는지는 아래 자료와 견줘 보세요. 매수 추천이 아니에요.</p>
      <details className="fold">
        <summary>AI에게 준 자료 {F.length}개</summary>
        <ol>{F.map((x) => <li key={x.k}><b>{x.k}</b> {x.t}</li>)}</ol>
      </details>
    </div>
  )
}
