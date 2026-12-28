import { useEffect, useRef, useState } from 'react'
import { SITE } from './content'

// Every booking is copied to the Leads CRM of learn.coachjyotirani.com, so both websites never sell the same time.
// Our own database and the calendar's open times are in worker/crm.js, shown at /admin.
// Order: ₹99 on Razorpay's page, back here with ?booking=<ticket>, details card, then the questions one by one.
// Jyoti's fixed Payment Page sends everybody back with ?booking=paid. There the email or number on the details card finds the payment.
const OLD = import.meta.env.VITE_API_URL || `${SITE}/api`

const ROLES = ['Business Owner', 'Founder', 'Entrepreneur', 'Others']
const MONTHLY = ['Below ₹3L', '₹3L–5L', '₹5L–10L', '₹10L–25L', '₹25L+']
const YEARLY = ['Below ₹12L', '₹12L–60L', '₹60L–1.2Cr', '₹1.2Cr–3Cr', '₹3Cr+']
const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid']

const digits = (v) => v.replace(/\D/g, '')

// Same questions and messages as the form on learn.coachjyotirani.com. Name, email and number come before these, on the details card.
const STEPS = [
  { key: 'slot_start', q: 'Pick a date and time for your call', hint: '45-min private call · Times in IST (India time)', ok: (v) => v, error: 'Please pick a time that suits you.' },
  { key: 'business_type', q: 'Which best describes you?', hint: 'Choose one.', ok: (v) => v, error: 'Please choose one.' },
  { key: 'revenue', q: 'Current monthly income?', options: MONTHLY, ok: (v) => v, error: 'Please pick a range.' },
  { key: 'yearly_revenue', q: 'Yearly revenue?', options: YEARLY, ok: (v) => v, error: 'Please pick a range.' },
  { key: 'challenge', q: 'Biggest money challenge right now?', ok: (v) => v.trim().length >= 3, error: 'A few words is enough.' },
]

const phoneOk = (code, v) => (code === '+91' ? digits(v).length === 10 : /^\+\d{1,4}$/.test(code) && digits(code + v).length >= 10 && digits(code + v).length <= 13)
const detailsError = (d) => {
  if (d.name.trim().length < 2) return 'Please enter your full name.'
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email.trim())) return 'Please enter a valid email.'
  return phoneOk(d.code.trim(), d.phone) ? '' : 'Please enter a valid 10-digit number.'
}

// The visitor's ticket. Kept in the browser, so somebody who paid and closed the page does not pay twice.
const TICKET = 'clarity-call'
const ticket = {
  get: () => { try { return localStorage.getItem(TICKET) } catch { return null } }, // some private windows block it
  set: (v) => { try { if (v) localStorage.setItem(TICKET, v); else localStorage.removeItem(TICKET) } catch { /* the address still has it */ } },
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ist = (iso, opts) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...opts }).format(new Date(iso))
const time = (iso) => ist(iso, { hour: 'numeric', minute: '2-digit', hour12: true })
const full = (iso) => `${ist(iso, { weekday: 'long', day: 'numeric', month: 'long' })}, ${time(iso)} IST`

const post = (url, body) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
  keepalive: true, // still arrives if the visitor closes the page
  signal: AbortSignal.timeout(20000),
}).catch(() => null)
const OFFLINE = 'Could not connect. Please check your internet and try again.'
const reason = async (res) => {
  if (!res) return OFFLINE
  const { detail } = await res.json().catch(() => ({}))
  return typeof detail === 'string' ? detail : 'Something went wrong. Please try again.'
}

function Calendar({ days, slot, onPick, onRetry }) {
  const [date, setDate] = useState(null)
  if (days === false) return <p role="alert">Times didn't load. Please check your internet. <button type="button" className="link" onClick={onRetry}>Try again</button></p>
  if (!days) return <p role="status">Loading available times…</p>
  if (!days.length) return <p>No times are open right now. Please check back soon.</p>
  const open = days.find((d) => d.date === date) ?? days.find((d) => d.slots.some((s) => s.start === slot)) ?? days[0]
  return (
    <>
      <div className="dates" role="group" aria-label="Date">
        {days.map((d) => {
          const noon = `${d.date}T12:00:00+05:30`
          return (
            <button key={d.date} type="button" aria-pressed={d === open} aria-label={ist(noon, { weekday: 'long', day: 'numeric', month: 'long' })}
              onClick={() => { setDate(d.date); onPick('') }}>
              {ist(noon, { weekday: 'short' })}<b>{ist(noon, { day: 'numeric' })}</b>{ist(noon, { month: 'short' })}
            </button>
          )
        })}
      </div>
      <div className="times" role="group" aria-label="Time">
        {open.slots.map((s) => (
          <button key={s.start} type="button" disabled={!s.available} aria-pressed={s.start === slot} onClick={() => onPick(s.start)}>{time(s.start)}</button>
        ))}
      </div>
      {slot && <p className="picked" role="status">{full(slot)}</p>}
    </>
  )
}

export default function Booking({ onClose }) {
  const dialog = useRef(null)
  const title = useRef(null)
  const [returned] = useState(() => new URLSearchParams(location.search).get('booking')) // just came back from Razorpay
  const fromPage = Boolean(returned?.startsWith('paid')) // the address is the same for everybody, so it proves nothing
  const [token, setToken] = useState(fromPage ? ticket.get() : returned || ticket.get())
  const [status, setStatus] = useState(returned ? 'checking' : 'leaving') // leaving | checking | unpaid | stuck | details | saving | questions | sending | done
  const [d, setD] = useState({ name: '', email: '', code: '+91', phone: '' })
  const [lead, setLead] = useState(null) // what the server has saved about this visitor
  const [days, setDays] = useState(null) // null = loading, false = failed
  const [pays, setPays] = useState(false) // is the payment step on?
  const [page, setPage] = useState(false) // paid on the fixed Payment Page?
  const [lost, setLost] = useState(false) // no payment found with these details
  const [step, setStep] = useState(0)
  const [a, setA] = useState({ slot_start: '', business_type: '', revenue: '', yearly_revenue: '', challenge: '' })
  const [error, setError] = useState('')

  const { key, q, hint, options, ok, error: message } = STEPS[step]
  const unfit = key === 'revenue' && a.revenue === MONTHLY[0]
  const last = step === STEPS.length - 1
  const done = Math.round((step / STEPS.length) * 100)
  const answer = (name, value) => {
    setA((old) => ({ ...old, [name]: value }))
    setError('')
    if (value === MONTHLY[0]) post('/api/book', { token, unfit: true, business_type: a.business_type, revenue: value }) // they have paid, so the admin must see them
  }
  const field = (name) => ({ name, value: a[name], onChange: (e) => answer(name, e.target.value), 'aria-labelledby': 'booking-question', 'aria-invalid': Boolean(error) })
  const detail = (name) => ({ name, value: d[name], onChange: (e) => { setD({ ...d, [name]: e.target.value }); setError('') } })

  const loadSlots = async () => {
    setDays(null)
    const res = await fetch('/api/slots', { signal: AbortSignal.timeout(12000) }).catch(() => null)
    if (!res?.ok) return setDays(false)
    const { days: all, payments } = await res.json()
    setDays(all.filter((day) => day.slots.some((s) => s.available)))
    setPays(payments !== 'off')
  }

  // Asks the server, which asks Razorpay, if this visitor has paid.
  const check = async (id, tries = 1) => {
    setStatus('checking')
    setError('')
    const res = await post('/api/progress', { token: id })
    if (res?.status === 404) { // finished before, or unknown
      ticket.set(null)
      setToken(null)
      setError(await reason(res))
      return setStatus('stuck')
    }
    if (!res?.ok) {
      setError(await reason(res))
      return setStatus('unpaid')
    }
    const { paid, page: fixed, lead: saved } = await res.json()
    if (paid) {
      setLead(saved)
      const [, phone = ''] = /^(?:\+?91)?(\d{10})$/.exec(saved.whatsapp) ?? [] // Razorpay asked for these already
      setD((old) => ({ ...old, email: saved.email, phone }))
      return setStatus(saved.name ? 'questions' : 'details')
    }
    if (fixed) setPage(true)
    else if (tries > 1) {
      await wait(2000)
      return check(id, tries - 1)
    }
    setStatus('unpaid')
  }

  // Straight to Razorpay. Somebody who has paid already goes on where they stopped.
  // sure = pressed "Pay" on the card that asks if they paid already.
  const pay = async (sure) => {
    const back = fromPage && !sure
    setStatus(back ? 'checking' : 'leaving')
    setError('')
    const params = new URLSearchParams(location.search)
    const res = await post('/api/start', {
      token,
      paid: back,
      utm: Object.fromEntries(UTM.filter((k) => params.get(k)).map((k) => [k, params.get(k)])),
      landing_url: location.href,
      referrer: document.referrer,
    })
    const data = res ? await res.clone().json().catch(() => ({})) : {}
    if (data.token) {
      ticket.set(data.token)
      setToken(data.token)
    }
    if (!dialog.current?.open) return // closed the card in the meantime, so do not take them away
    if (!res?.ok) {
      setError(await reason(res))
      return setStatus('stuck')
    }
    if (data.page) setPage(true)
    if (data.page && back) return setStatus('details')
    if (data.page && data.known && !sure) return setStatus('unpaid')
    if (data.url) location.href = data.url
    else check(data.token) // paid already
  }

  useEffect(() => {
    dialog.current.showModal()
    loadSlots()
    if (returned) history.replaceState(null, '', location.pathname)
    if (returned && !fromPage) {
      ticket.set(returned)
      check(returned, 3)
    } else pay()
    // Pressing "back" on Razorpay's page can bring this page back exactly as it was left.
    const back = (e) => {
      if (!e.persisted) return
      if (ticket.get()) check(ticket.get())
      else setStatus('unpaid')
    }
    window.addEventListener('pageshow', back)
    return () => window.removeEventListener('pageshow', back)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only once, when the card opens
  }, [])
  // Keyboard and screen reader users land on the new question.
  useEffect(() => {
    const target = dialog.current.querySelector('.answer :is(textarea, select), .details input') ?? title.current
    target?.focus()
  }, [step, status])

  // unsure = they say they paid, but we did not find it. /admin then shows "Payment to check".
  const saveDetails = async (e, unsure = false) => {
    e?.preventDefault()
    const wrong = detailsError(d)
    if (wrong) return setError(wrong)
    const details = { name: d.name.trim(), email: d.email.trim(), whatsapp: d.code.trim() + digits(d.phone) }
    setError('')
    setStatus('saving')
    let res = await post('/api/details', { token, ...details, unsure })
    for (let i = 0; i < 2 && page && res?.status === 402; i++) { // Razorpay's message can be a few seconds late
      await wait(2500)
      res = await post('/api/details', { token, ...details, unsure })
    }
    if (!res?.ok) {
      setLost(page && res?.status === 402)
      setError(await reason(res))
      return setStatus('details')
    }
    setLead({ ...lead, ...details })
    setStatus('questions')
  }

  const send = async () => {
    const answers = { ...a, challenge: a.challenge.trim() }
    setStatus('sending')
    let res = await post(`${OLD}/leads`, { ...lead, ...answers, website: '' })
    if (res?.status !== 409) {
      // It may also refuse a time that only our own calendar has. Then our own database decides.
      const own = await post('/api/book', { ...answers, token, synced: Boolean(res?.ok) })
      if (res?.ok || own?.ok) { // one of the two has it, so the booking is safe
        ticket.set(null)
        return setStatus('done')
      }
      res = own
    }
    const why = await reason(res)
    if (res?.status === 409) { // somebody took this time, the other answers stay filled in
      setA((old) => ({ ...old, slot_start: '' }))
      loadSlots()
      setStep(0)
    }
    setStatus('questions')
    setError(why)
  }

  const next = (e) => {
    e.preventDefault()
    if (unfit || status === 'sending') return
    if (!ok(a[key])) return setError(message)
    setError('')
    if (last) return send()
    setStep(step + 1)
  }

  return (
    <dialog ref={dialog} className="booking" aria-labelledby="booking-title" onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="booking-body">
        <button type="button" className="close" aria-label="Close" onClick={() => dialog.current.close()}>×</button>
        <p className="chip">45-min call</p>
        <h2 id="booking-title">Book My Clarity Call</h2>

        {status === 'leaving' && <p className="wait" role="status">Opening the secure payment page…</p>}
        {status === 'checking' && <p className="wait" role="status">{returned ? 'Confirming your payment…' : 'One moment…'}</p>}

        {(status === 'details' || status === 'saving') && (
          <form className="details" onSubmit={saveDetails} noValidate>
            <p className="picked">{page ? 'Thank you. Please fill in the same email and number you paid with, so we can find your payment.' : <>{pays && '₹99/- received, thank you. '}Now tell us how to reach you.</>}</p>
            <label>Full name<input {...detail('name')} maxLength={200} autoComplete="name" placeholder="Your full name" /></label>
            <label>Email<input {...detail('email')} type="email" maxLength={200} autoComplete="email" placeholder="you@business.com" /></label>
            <div className="phone">
              <label>Code<input {...detail('code')} type="tel" maxLength={5} autoComplete="tel-country-code" /></label>
              <label>WhatsApp number<input {...detail('phone')} type="tel" maxLength={20} autoComplete="tel-national" placeholder="98765 43210" /></label>
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="move">
              {lost && <button type="button" className="back" disabled={status === 'saving'} onClick={() => saveDetails(null, true)}>I have paid</button>}
              <button className="cta" disabled={status === 'saving'}>{status === 'saving' ? 'One moment…' : lost ? 'Try again →' : 'Continue →'}</button>
            </div>
            {lost && <p className="fine">Not paid yet? <button type="button" className="link" disabled={status === 'saving'} onClick={() => pay(true)}>Pay ₹99/-</button></p>}
            <p className="fine">Private. We never share your details.</p>
          </form>
        )}

        {status === 'unpaid' && page && !error && (
          <div className="wait">
            <h3 ref={title} tabIndex={-1}>Have you paid the ₹99/- already?</h3>
            <p>If you have, please do not pay again. Continue and we will find your payment.</p>
            <div className="move">
              <button type="button" className="back" onClick={() => setStatus('details')}>I have paid</button>
              <button type="button" className="cta" onClick={() => pay(true)}>Pay ₹99/- →</button>
            </div>
          </div>
        )}

        {status === 'unpaid' && (!page || error) && (
          <div className="wait">
            <h3 ref={title} tabIndex={-1}>{error ? 'We could not check your payment.' : 'We have not received your payment yet.'}</h3>
            <p>If you just paid, wait a few seconds and check again. You will not be charged twice.</p>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="move">
              <button type="button" className="back" onClick={() => check(token)}>Check again</button>
              <button type="button" className="cta" onClick={() => pay(true)}>Pay ₹99/- →</button>
            </div>
          </div>
        )}

        {status === 'stuck' && (
          <div className="wait">
            <h3 ref={title} tabIndex={-1}>Sorry, that did not work.</h3>
            <p className="error" role="alert">{error}</p>
            <div className="move"><button type="button" className="cta" onClick={() => pay()}>Start again →</button></div>
          </div>
        )}

        {status === 'done' && (
          <div className="booked" role="status">
            <p>Your Clarity Call with Jyoti is confirmed for</p>
            <h3 ref={title} tabIndex={-1}>{full(a.slot_start)}</h3>
            <p>We'll confirm the details on WhatsApp.</p>
          </div>
        )}

        {(status === 'questions' || status === 'sending') && (
          <form onSubmit={next} noValidate>
            <div className="progress"><span>Question {step + 1} of {STEPS.length}</span><span>{done}%</span><i style={{ '--done': `${Math.max(done, 4)}%` }} /></div>
            <div className="question">
              <h3 id="booking-question" ref={title} tabIndex={-1}>{q}</h3>
              {hint && <p>{hint}</p>}
            </div>
            <div className="answer" key={key}>
              {key === 'slot_start' && <Calendar days={days} slot={a.slot_start} onPick={(v) => answer('slot_start', v)} onRetry={loadSlots} />}
              {key === 'business_type' && (
                <div className="choices" role="group" aria-labelledby="booking-question">
                  {ROLES.map((r) => <button key={r} type="button" aria-pressed={a.business_type === r} onClick={() => answer('business_type', r)}>{r}</button>)}
                </div>
              )}
              {options && (
                <select {...field(key)}>
                  <option value="" disabled>Select a range</option>
                  {options.map((o) => <option key={o}>{o}</option>)}
                </select>
              )}
              {key === 'challenge' && <textarea {...field(key)} rows={4} maxLength={2000} placeholder="e.g. Clients delay payments and I keep discounting…" />}
              {unfit && (
                <div className="unfit" role="status">
                  <h4>Thank you for your time.</h4>
                  <p>Right now we are working with individuals who have a monthly income of at least ₹3 lakh.</p>
                </div>
              )}
              {error && <p className="error" role="alert">{error}</p>}
            </div>
            <div className="move">
              {step > 0 && <button type="button" className="back" disabled={status === 'sending'} onClick={() => { setError(''); setStep(step - 1) }}>← Back</button>}
              {!unfit && <button className="cta" disabled={status === 'sending'}>{status === 'sending' ? 'Booking…' : last ? 'Book My Call' : 'Next →'}</button>}
            </div>
            <p className="fine">Private. We never share your details.</p>
          </form>
        )}
      </div>
    </dialog>
  )
}
