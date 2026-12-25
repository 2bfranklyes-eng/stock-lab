// 「캡처로 보기」 — 증권사 앱의 종목 화면을 붙여넣으면 그 종목을 찾아 이 앱의 자료로 근거를 보여준다. 사라·팔라는 말은 하지 않는다.
// AI(서버 함수 supabase/functions/snap)는 두 가지만 한다: 그림의 숫자를 옮겨 적기, 계산이 끝난 사실 목록을 쉬운 말로 풀기.
// 앱 주소가 공개라서 암호가 있어야 쓸 수 있다. 암호는 이 브라우저(localStorage)에만 둔다.
import { useEffect, useRef, useState } from 'react'
import { loadCheck, num, readAll, sign, useLoad, won } from './lib'
import { facts, look, match, tidy } from './snapCalc'
import { supabase } from './supabaseClient'

const KEY = 'stocklab.snap.v1', MAX = 2576          // AI 가 보는 그림의 긴 변 한도(픽셀). 더 커도 줄여서 본다
const saved = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }
const keep = (v) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY) } catch { /* 저장 불가 */ } }

async function call(body) {
  const { data, error } = await supabase.functions.invoke('snap', { body, timeout: 150_000 })
  if (!error) return data
  const j = await error.context?.json?.().catch(() => null)
  throw Object.assign(new Error(j?.msg || '서버에 닿지 못했어요. 인터넷을 확인해 주세요. 처음 쓰는 거라면 README 의 「캡처로 보기 준비」를 먼저 해야 해요.'), { status: error.context?.status })
}

// 그림을 다시 그려 크기를 줄인다. 사진에 붙은 위치·기기 정보도 이때 빠진다
async function shrink(blob) {
  const b = await createImageBitmap(blob), k = Math.min(1, MAX / Math.max(b.width, b.height))
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(b.width * k), height: Math.round(b.height * k) }), g = c.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, c.width, c.height)
  g.drawImage(b, 0, 0, c.width, c.height)
  const png = c.toDataURL('image/png')
  return png.length < 5e6 ? png : c.toDataURL('image/jpeg', 0.9)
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
  if (s.market === 'US') return { code: s.code, k, px: [], adj: [] }
  const of = (from) => (q) => (from ? q.eq('code', s.code).gte('dt', from) : q.eq('code', s.code))
  const [px, adj, rv] = await Promise.all([
    readAll('stock_daily', 'dt,close,shares,tval', ['dt'], of(new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10))),
    readAll('stock_adj', 'dt,ratio', ['dt'], of()), readAll('review', 'fiscal_q,summary', ['fiscal_q'], of())])
  return { code: s.code, k, px, adj, rv: rv.filter((x) => x.summary).pop() }
}

export default function Snap({ stocks, onPick }) {
  const [pic, setPic] = useState(null)
  const [pass, setPass] = useState(saved), [known, setKnown] = useState(() => !!saved())
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [left, setLeft] = useState(null)
  const [r, setR] = useState(null), [all, setAll] = useState(stocks), [hit, setHit] = useState(null), [q, setQ] = useState('')
  const [s, setS] = useState(null), [say, setSay] = useState(null)
  const working = useRef(false)                        // 읽거나 정리하는 동안 새 그림을 받으면 앞 그림의 답이 섞인다
  const { data, state } = useLoad(() => loadOne(s), [s?.code]), D = data?.code === s?.code ? data : null

  const clear = () => { setR(null); setHit(null); setS(null); setSay(null); setQ(''); setErr('') }
  const take = async (blob) => {
    if (working.current) return
    clear()
    try { setPic(await shrink(blob)) } catch { setPic(null); setErr('그림을 열지 못했어요. 캡처한 그림(PNG·JPG)인지 확인해 주세요.') }
  }
  useEffect(() => {
    const f = (e) => { const x = [...(e.clipboardData?.files || [])].find((v) => v.type.startsWith('image/')); if (x) { e.preventDefault(); take(x) } }
    addEventListener('paste', f)
    return () => removeEventListener('paste', f)
  }, [])
  const paste = async () => {
    try {
      for (const x of await navigator.clipboard.read()) { const t = x.types.find((v) => v.startsWith('image/')); if (t) return take(await x.getType(t)) }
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
  const choose = (x) => { setS(x); setSay(null); setQ(''); onPick(x) }
  const read = () => run('read', async () => {
    const [, type, data] = pic.match(/^data:(image\/\w+);base64,(.+)$/)
    const [a, rows] = await Promise.all([call({ kind: 'read', pass, type, data }), everyone(stocks)])
    setLeft(a.left)
    if (!a.out.one) throw new Error('종목 하나의 시세 화면이 아닌 것 같아요. 종목 이름과 현재가가 보이게 캡처해 주세요.')
    const m = match(a.out, rows)
    setR(a.out); setAll(rows); setHit(m)
    if (m.s) choose(m.s)
  })
  const set = (k, v) => { setR((x) => ({ ...x, [k]: v })); setSay(null) }

  const L = r && D ? look(r, D.px, D.adj) : null
  const F = L && r.price > 0 && !L.far ? facts(s, D.k, r, L, D.rv, stocks.filter((x) => x.score != null).length) : null
  const some = s && (s.chk || s.score != null || Object.keys(s.gurus).length > 0)
  const tell = () => run('tell', async () => {
    const a = await call({ kind: 'tell', pass, facts: F.map((x) => x.t) })
    setLeft(a.left); setSay({ ...tidy(a.out, F), F })
  })
  const gate = !known && <input type="password" className="scr-q" placeholder="캡처로 보기 암호" aria-label="캡처로 보기 암호" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} />
  const w = q.trim().toLowerCase(), found = w ? all.filter((x) => x.name.toLowerCase().includes(w) || x.code.toLowerCase().includes(w)).slice(0, 6) : hit?.list || []

  return (
    <section className="card snap">
      <h2>캡처로 보기</h2>
      <p className="note">증권사 앱의 종목 화면을 캡처해서 붙여넣으면(Ctrl+V) 그 종목을 찾아 이 앱의 자료로 근거를 보여줘요. 사라는 추천은 하지 않아요.</p>
      <div className="seg">
        {navigator.clipboard?.read && <button onClick={paste}>붙여넣기</button>}
        <label className="snap-file">사진 고르기<input type="file" accept="image/*" onChange={(e) => { if (e.target.files[0]) take(e.target.files[0]); e.target.value = '' }} /></label>
        {pic && <button disabled={!!busy} onClick={() => { clear(); setPic(null) }}>지우기</button>}
      </div>

      {pic && !r && (
        <form onSubmit={(e) => { e.preventDefault(); read() }}>
          <img className="snap-pic" src={pic} alt="붙여넣은 캡처" />
          <p className="note"><b>계좌번호나 잔고가 보이면 잘라 내고 다시 붙여넣어 주세요.</b> 이 앱은 그림을 저장하지 않지만, 읽어 주는 AI 회사(Anthropic)에는 30일 동안 남아요.</p>
          <div className="seg">
            {gate}
            <button className="on" disabled={!!busy || !pass}>{busy ? '읽는 중…' : '숫자 읽기'}</button>
          </div>
        </form>
      )}
      {err && <p className="note owarn-inline" role="alert">⚠️ {err}</p>}

      {r && !s && (
        <>
          <p className="note">{hit.list.length ? <>캡처의 이름은 <b>{r.name || '못 읽음'}</b>{r.code && ` (${r.code})`}이에요. 어느 종목인가요?</>
            : <><b>{r.name || '이름을 못 읽은 종목'}</b>{r.code && ` (${r.code})`} 자료가 이 앱에 없어요. ETF나 아주 작은 회사는 자료를 모으지 않아요. 이름을 잘못 읽었다면 직접 찾아 주세요.</>}</p>
          <div className="seg">
            <input className="scr-q" placeholder="종목명 · 코드로 찾기" aria-label="캡처한 종목 찾기" value={q} onChange={(e) => setQ(e.target.value)} />
            {found.map((x) => <button key={x.code} onClick={() => choose(x)}>{x.name} {x.code}</button>)}
          </div>
        </>
      )}
      {s && <Read s={s} r={r} set={set} L={L} state={state} busy={!!busy} other={() => { setS(null); setSay(null) }} />}

      {F && (some ? !say && (
        <div className="seg">{gate}<button className="on" disabled={!!busy || !pass} onClick={tell}>{busy ? '정리하는 중…' : '쉬운 말로 정리하기'}</button>
          <span className="note">위 숫자가 캡처와 맞는지 먼저 봐 주세요.</span></div>
      ) : <p className="note">이 종목은 앱에 자료가 거의 없어서 정리해 줄 근거가 없어요.</p>)}
      {say && <Say {...say} />}
      {left != null && <p className="note">오늘 {left}번 더 쓸 수 있어요.</p>}
    </section>
  )
}

const OF = { day: '하루', week: '한 주', tick: '한 번 체결', unknown: '모름' }
function Read({ s, r, set, L, state, busy, other }) {
  const us = s.market === 'US', p = L?.place, t = L?.trade
  const box = (k, name, unit = 1) => (
    <label>{name} <input type="number" className="wnum" min="0" step="any" disabled={busy} aria-label={name} value={r[k] == null ? '' : +(r[k] / unit).toFixed(2)}
      onChange={(e) => set(k, e.target.value === '' ? null : +e.target.value * unit)} /></label>
  )
  const cash = (v) => (us ? '$' + v.toLocaleString() : Math.round(v).toLocaleString() + '원')
  return (
    <div className="pc">
      <div className="af-head">
        <b>{s.name}</b>
        {box('price', us ? '가격($)' : '가격(원)')}
        {!us && box('value', '거래대금(억)', 1e8)}
        {!us && box('volume', '거래량(주)')}
        {!us && r.volume != null && <label>거래량 기간 <select className="wnum" disabled={busy} value={r.volume_of} onChange={(e) => set('volume_of', e.target.value)}>
          {Object.entries(OF).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
        <button className="wdir" disabled={busy} onClick={other}>다른 종목이에요</button>
      </div>
      {state === 'loading' ? <p className="note">앱 자료와 견주는 중…</p> : !L ? <p className="note">시세를 불러오지 못했어요.</p> : (
        <>
          {!(r.price > 0) ? <p className="note owarn-inline">⚠️ 가격을 읽지 못했어요. 직접 넣어 주세요.</p>
            : L.far ? <p className="note owarn-inline">⚠️ 앱의 최근 종가({L.last.dt}, {cash(L.last.close)})와 30% 넘게 달라요. 가격이나 종목을 잘못 읽었는지 확인해 주세요. 오늘 액면분할이 있었어도 이렇게 나와요.</p>
              : L.last && <p className="note">{L.seen ? '✓ 읽은 가격이 앱의 시세와 이어져요. ' : '앱의 시세는 하루 이상 늦어요. 가격이 맞는지 캡처와 견줘 보세요. '}앱의 최근 종가는 {L.last.dt} {cash(L.last.close)}이에요.</p>}
          {L.odd && <p className="note owarn-inline">⚠️ 거래량과 거래대금이 서로 맞지 않아요. 단위를 잘못 읽었을 수 있으니 고쳐 주세요.</p>}
          {(p?.at != null || t) && (
            <div className="cells">
              {p?.at != null && <div><span>{p.since ? `${p.since} 상장 뒤` : L.last ? '최근 1년' : '52주'} 범위에서</span><b>아래에서 {Math.round(p.at * 100)}%</b>
                <div className="snap-bar"><i style={{ left: p.at * 100 + '%' }} /></div><em>최저 {cash(p.lo)} · 최고 {cash(p.hi)}({sign(p.off, 1)})</em></div>}
              {t && <div><span>{t.week ? '한 주 거래' : '캡처한 날 거래'}</span><b>평소의 {num(t.x)}배</b><em>{won(t.now)} 원 · 평소 {t.week ? '한 주' : '하루'} {won(t.base)} 원{t.week ? ' · 한 주가 안 끝났으면 더 늘어요' : t.open && ' · 장중이면 더 늘어요'}</em></div>}
            </div>
          )}
          {p?.past && <p className="note">{p.past}</p>}
          {t && <p className="note">{t.past} 평소 값은 한국거래소 거래만 센 것이라, 증권사 앱이 넥스트레이드까지 합쳐 보여주면 배수가 크게 나와요.</p>}
          {!us && !t && !L.odd && L.last && r.price > 0 && !L.far && <p className="note">{r.volume_of === 'tick' && r.volume != null ? '한 번 체결된 수량으로는 거래가 많은지 알 수 없어요.' : '하루 거래량을 읽지 못했어요.'} 하루 거래량이나 거래대금이 보이게 캡처하면 평소와 견줘 드려요.</p>}
        </>
      )}
    </div>
  )
}

function Say({ head, good, bad, ask, cut, F }) {
  const List = ({ name, list }) => list.length > 0 && (
    <>
      <h3 className="ck-h3">{name}</h3>
      <ul className="plain">{list.map((x) => <li key={x.text}>{x.text}{[...new Set(x.from)].map((i) => <i key={i} className="gdup" title={F[i - 1].t}>{F[i - 1].k}</i>)}</li>)}</ul>
    </>
  )
  return (
    <div className="pc snap-say">
      {head && <p className="pc-lead">{head.text}</p>}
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
