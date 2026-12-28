import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './admin.css'
import Availability from './Availability'

const UPCOMING = 'Upcoming calls'
const OPEN = 'No time picked' // paid, then stopped

async function api(path, method = 'GET', body) {
  const res = await fetch(`/api/admin${path}`, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000) })
    .catch(() => { throw new Error('No connection. Please check your internet and try again.') })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.detail || 'Something went wrong. Please try again.'), { status: res.status })
  return data
}

const when = (iso) => new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
}).format(new Date(iso))
const call = (lead) => (lead.slot_start ? when(lead.slot_start) : 'No time picked yet')
const phone = (n) => n.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3')
const source = (lead) => { // the ad or link that brought them
  try {
    const utm = Object.values(JSON.parse(lead.utm)).filter(Boolean).join(' / ')
    if (utm) return utm
  } catch { /* very long, so it was cut when saved */ }
  return lead.referrer || 'Direct'
}

const COLUMNS = [
  ['Received (IST)', (l) => when(l.created_at)], ['Call time (IST)', call], ['Name', (l) => l.name],
  ['WhatsApp', (l) => phone(l.whatsapp)], ['Email', (l) => l.email], ['Describes them', (l) => l.business_type],
  ['Monthly income', (l) => l.revenue], ['Yearly revenue', (l) => l.yearly_revenue], ['Challenge', (l) => l.challenge],
  ['Status', (l) => l.status], ['Rs 99 paid', (l) => (l.paid ? 'Yes' : l.page ? 'Check' : 'No')], ['Razorpay payment', (l) => l.payment_id ?? ''], ['Notes', (l) => l.notes], ['Came from', source],
  ['In Leads CRM', (l) => (l.synced ? 'Yes' : 'No')],
]

function download(leads) {
  // Excel runs text that starts with = + - or @ as a formula, and visitors typed this text.
  const cell = (v) => `"${(/^[=+\-@\t\r]/.test(v) && !/^\+[\d ]+$/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`
  const rows = [COLUMNS.map(([title]) => title), ...leads.map((l) => COLUMNS.map(([, get]) => get(l)))]
  const url = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' }))
  Object.assign(document.createElement('a'), { href: url, download: 'bookings.csv' }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Login({ onDone }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/login', 'POST', Object.fromEntries(new FormData(e.currentTarget)))
      onDone()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  return (
    <form className="login field" onSubmit={submit}>
      <img src="logo.svg" alt="" />
      <h1>Bookings</h1>
      <label>ID<input name="id" required autoComplete="username" autoCapitalize="none" /></label>
      <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="cta" disabled={busy}>{busy ? 'Checking…' : 'Log in'}</button>
    </form>
  )
}

function Lead({ lead, statuses, onChange }) {
  const [notes, setNotes] = useState(lead.notes)
  return (
    <details className="entry">
      <summary>
        <b>{lead.name || 'No name given yet'}</b>
        <span>{call(lead)}</span>
        <span>{lead.revenue}</span>
        <span className="tags">
          {!lead.synced && lead.slot_start && <i className="warn">Not in Leads CRM</i>}
          {lead.paid ? <i>₹99 paid</i> : <i className="warn">{lead.page ? 'Payment to check' : 'Not paid'}</i>}
          <i data-status={lead.status}>{lead.status}</i>
        </span>
      </summary>
      <div className="more">
        <dl>
          <div><dt>WhatsApp</dt><dd>{lead.whatsapp ? <a href={`https://wa.me/${lead.whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">{phone(lead.whatsapp)}</a> : '–'}</dd></div>
          <div><dt>Email</dt><dd>{lead.email ? <a href={`mailto:${lead.email}`}>{lead.email}</a> : '–'}</dd></div>
          <div><dt>Describes them</dt><dd>{lead.business_type || '–'}</dd></div>
          <div><dt>Yearly revenue</dt><dd>{lead.yearly_revenue || '–'}</dd></div>
          <div><dt>Received</dt><dd>{when(lead.created_at)}</dd></div>
          <div><dt>Came from</dt><dd>{source(lead)}</dd></div>
          {lead.payment_id && <div className="wide"><dt>Razorpay payment</dt><dd>{lead.payment_id}</dd></div>}
          <div className="wide"><dt>Biggest money challenge</dt><dd>{lead.challenge || '–'}</dd></div>
        </dl>
        <form className="field" onSubmit={(e) => { e.preventDefault(); onChange(lead.id, { notes }) }}>
          <label>Status
            <select value={lead.status} onChange={(e) => onChange(lead.id, { status: e.target.value })}>
              {statuses.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={Boolean(lead.paid)} onChange={(e) => onChange(lead.id, { paid: e.target.checked })} />₹99 paid</label>
          <label>Notes<textarea rows={3} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          <button className="small" disabled={notes.trim() === lead.notes}>{notes.trim() === lead.notes ? 'Notes saved' : 'Save notes'}</button>
        </form>
      </div>
    </details>
  )
}

function Admin() {
  const [data, setData] = useState(null) // null = loading, false = logged out
  const [error, setError] = useState('')
  const [tab, setTab] = useState('All')
  const [search, setSearch] = useState('')
  const [times, setTimes] = useState(false) // which page: false = bookings, true = availability

  const failed = useCallback((e) => {
    if (e.status === 401) setData(false)
    else setError(e.message)
  }, [])
  const load = useCallback(() => api('/leads').then((d) => { setData({ ...d, now: new Date().toISOString() }); setError('') }, failed), [failed])
  useEffect(() => { load() }, [load])

  const change = async (id, body) => {
    try {
      const saved = await api(`/leads/${id}`, 'PATCH', body)
      setData((d) => ({ ...d, leads: d.leads.map((l) => (l.id === id ? { ...l, ...saved } : l)) }))
      setError('')
    } catch (e) {
      failed(e)
    }
  }
  const logout = () => api('/logout', 'POST').then(() => setData(false), failed)

  if (data === false) return <Login onDone={() => { setData(null); load() }} />
  if (!data) return <p className="note" role="status">{error || 'Loading…'} {error && <button className="small" onClick={load}>Try again</button>}</p>

  const { now } = data
  const inTab = (lead, name) => name === 'All' || (name === OPEN ? !lead.slot_start : name === UPCOMING ? lead.slot_start > now && lead.status !== 'Cancelled' : lead.status === name)
  const words = search.trim().toLowerCase()
  const leads = data.leads.filter((l) => inTab(l, tab)
    && [l.name, l.email, l.whatsapp, phone(l.whatsapp), l.challenge, l.notes].some((v) => v.toLowerCase().includes(words)))
  if (tab === UPCOMING) leads.sort((a, b) => a.slot_start.localeCompare(b.slot_start))

  return (
    <main className="admin">
      <header>
        <h1>{times ? 'Availability' : 'Bookings'}</h1>
        <button className="small" onClick={() => { setTimes(!times); setError('') }}>{times ? 'Bookings' : 'Availability'}</button>
        {!times && <button className="small" onClick={load}>Refresh</button>}
        {!times && <button className="small" onClick={() => download(leads)} disabled={!leads.length}>Download for Excel</button>}
        <button className="small" onClick={logout}>Log out</button>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {/* hidden, not removed, so changes that are not saved yet stay when switching pages */}
      <div hidden={!times}><Availability api={api} onError={failed} /></div>
      <div hidden={times}>
        <div className="field"><input type="search" aria-label="Search bookings" placeholder="Search name, number, email or notes" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        {['off', 'test'].includes(data.payments) && <p className="hint">{data.payments === 'off' ? 'Payments are off: visitors book without paying.' : 'Razorpay is in test mode: no real money is collected.'}</p>}
        <div className="tabs">
          {['All', UPCOMING, OPEN, ...data.statuses].map((name) => (
            <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name} <b>{data.leads.filter((l) => inTab(l, name)).length}</b></button>
          ))}
        </div>
        {data.full && <p className="note">Only the newest {data.leads.length} bookings are shown.</p>}
        {leads.map((l) => <Lead key={l.id} lead={l} statuses={data.statuses} onChange={change} />)}
        {!leads.length && <p className="note">{data.leads.length ? 'Nothing found here.' : 'No bookings yet. New ones from the website will show up here.'}</p>}
      </div>
    </main>
  )
}

createRoot(document.getElementById('root')).render(<StrictMode><Admin /></StrictMode>)
