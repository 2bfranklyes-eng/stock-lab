import { useEffect, useState } from 'react'
import { hasKey } from './supabaseClient'
import Env from './Env'
import Candidates from './Candidates'
import Mine from './Mine'
import './App.css'

// 화면은 셋뿐이다 — 언제 → 무엇을 → 내 것은. 새 지표를 붙이고 싶으면 이 셋 중 하나의 질문에 답하는지부터 본다.
const TABS = [
  { key: 'env', label: '환경', q: '지금 할 때인가', el: Env },
  { key: 'pick', label: '종목 후보', q: '무엇을 볼까', el: Candidates },
  { key: 'mine', label: '내 종목', q: '내 것은 괜찮나', el: Mine },
]
const fromHash = () => TABS.find((t) => '#' + t.key === location.hash)?.key || 'env'

export default function App() {
  const [tab, setTab] = useState(fromHash)
  useEffect(() => {
    const f = () => setTab(fromHash())
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  if (!hasKey) return <Setup />
  const El = TABS.find((t) => t.key === tab).el
  return (
    <div className="wrap">
      <nav className="topnav">
        {TABS.map((t) => (
          <a key={t.key} href={'#' + t.key} className={tab === t.key ? 'on' : ''} aria-current={tab === t.key ? 'page' : undefined}>
            <b>{t.label}</b><span>{t.q}</span>
          </a>
        ))}
      </nav>
      <main><El /></main>
    </div>
  )
}

function Setup() {
  return (
    <div className="center setup">
      <h2>🔑 anon 키를 넣어주세요</h2>
      <p>
        <code>web/.env.local</code> 의 <code>VITE_SUPABASE_ANON_KEY</code> 를<br />
        Supabase → Settings → API 의 <b>anon</b> 키로 교체하고 저장하면<br />
        자동으로 화면이 켜집니다.
      </p>
    </div>
  )
}
