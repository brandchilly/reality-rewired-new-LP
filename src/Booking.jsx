import { useEffect, useRef, useState } from 'react'
import { BRAND, COACH } from './content'
import { track } from './pixel'
import { PHONE, QUESTIONS } from './questions'

// The way through: a booking button (Booking) → Razorpay's page → back here with ?booking=… (Form, see main.jsx) → thank-you.html.
// Jyoti's fixed Payment Page sends everybody back with ?booking=paid, so the phone number in the form finds the payment.
// The server is worker/crm.js, the answers are shown at /admin.
const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid']

const saved = (store, key) => ({
  get: () => { try { return window[store].getItem(key) } catch { return null } }, // some private windows block it
  set: (v) => { try { if (v) window[store].setItem(key, v); else window[store].removeItem(key) } catch { /* only helps people who leave and come back */ } },
})
const ticket = saved('localStorage', 'clarity-call') // links this browser to its booking
const cameBack = saved('localStorage', 'clarity-call-back') // Razorpay sent them back: the buttons open the form until it is sent, so nobody pays twice
const draft = saved('sessionStorage', 'clarity-call-form') // the answers so far, because phones reload a page that was in the background

// Never throws. detail = what went wrong, in words for the visitor.
const post = async (path, body) => {
  try {
    const res = await fetch(`/api/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true, // still arrives if the visitor closes the page
      signal: AbortSignal.timeout?.(20000), // older iPhones do not have it
    })
    return { ...(await res.json()), ok: res.ok, status: res.status }
  } catch {
    return { detail: 'Could not connect. Please check your internet and try again.' }
  }
}

export default function Booking({ onClose }) {
  const dialog = useRef(null)
  const [error, setError] = useState('')

  const open = async () => {
    setError('')
    if (cameBack.get()) return location.assign('?booking=paid')
    const params = new URLSearchParams(location.search)
    const res = await post('start', {
      token: ticket.get(),
      utm: Object.fromEntries(UTM.filter((k) => params.get(k)).map((k) => [k, params.get(k)])),
      landing_url: location.href,
      referrer: document.referrer,
    })
    if (res.token) ticket.set(res.token)
    if (!dialog.current?.open) return // closed the card in the meantime, so do not take them away
    if (!res.ok) return setError(res.detail)
    location.assign(res.url ?? '?booking=paid') // null = nothing to pay any more
  }

  useEffect(() => {
    dialog.current.showModal()
    if (!cameBack.get()) track('InitiateCheckout')
    open()
    // Pressing "back" on Razorpay's page can bring this page back exactly as it was left.
    const back = (e) => e.persisted && dialog.current?.close()
    window.addEventListener('pageshow', back)
    return () => window.removeEventListener('pageshow', back)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only once, when the card opens
  }, [])

  return (
    <dialog ref={dialog} className="booking" aria-labelledby="booking-title" onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="booking-body">
        <button type="button" className="close" aria-label="Close" onClick={() => dialog.current.close()}>×</button>
        <h2 id="booking-title">Book My Clarity Call</h2>
        {error ? (
          <>
            <p className="error" role="alert">{error}</p>
            <button type="button" className="cta" onClick={open}>Try again</button>
          </>
        ) : <p role="status">{cameBack.get() ? 'Opening your form…' : 'Opening the secure payment page…'}</p>}
      </div>
    </dialog>
  )
}

const TYPING = { name: { autoComplete: 'name' }, phone: { type: 'tel', autoComplete: 'tel' } } // the right keyboard on phones

// "098765 43210" becomes +919876543210. Other countries need their code.
const international = (v) => {
  const digits = v.replace(/\D/g, '').replace(/^0+/, '')
  return digits.length === 10 && !v.trim().startsWith('+') ? `+91${digits}` : `+${digits}`
}

export function Form() {
  const returned = new URLSearchParams(location.search).get('booking')
  const token = useRef(returned.startsWith('paid') ? ticket.get() : returned)
  const [a, setA] = useState(() => {
    const answers = JSON.parse(draft.get() ?? '{}')
    for (const [key, , , kind] of QUESTIONS) if (Array.isArray(kind) && !kind.includes(answers[key])) delete answers[key] // the list changed since
    return answers
  })
  const [tried, setTried] = useState(false) // pressed Submit, so show what is missing
  const [sending, setSending] = useState(false)
  const [no, setNo] = useState(null) // the server's last refusal. lost = it found no payment
  const [paying, setPaying] = useState(false)
  useEffect(() => cameBack.set('yes'), [])
  const other = a.role === 'Other'
  const questions = QUESTIONS.flatMap((q) => (other && q[0] === 'role' ? [q, ['role_other', 'Please specify your profession']] : [q]))

  const problem = (key) => {
    if (!a[key]?.trim()) return 'This is a required question'
    return key === 'phone' && !PHONE.test(international(a.phone)) ? 'Please enter your full number, with the country code if it is not from India' : ''
  }
  const change = (e) => {
    const next = { ...a, [e.target.name]: e.target.value }
    setA(next)
    draft.set(JSON.stringify(next))
  }

  // unsure = they say they paid, but we did not find it. /admin then shows "Payment to check".
  const send = async (unsure) => {
    setSending(true)
    setNo(null)
    const res = await post('apply', { ...a, role: other ? `Other: ${a.role_other ?? ''}` : a.role, token: token.current, phone: international(a.phone), unsure })
    if (res.ok) {
      for (const item of [ticket, cameBack, draft]) item.set(null)
      return location.replace('thank-you.html#sent') // replace: "back" must not reopen a finished form
    }
    if (res.token) {
      token.current = res.token
      ticket.set(res.token)
    }
    setNo(res)
    setSending(false)
  }
  const submit = (e) => {
    e.preventDefault()
    setTried(true)
    const wrong = questions.find(([key]) => problem(key))
    if (wrong) e.currentTarget.elements[wrong[0]].focus()
    else send(false)
  }

  return (
    <main>
      <section className="hero solo">
        <div className="aurora" aria-hidden="true"><i /><i /><i /></div>
        <div className="wrap">
          <span className="logo"><img src="logo.svg" alt="" /><span>{BRAND}<small>by {COACH}</small></span></span>
          <h1>The final step is <span className="gold">to fill out this form</span></h1>
          <p>All questions are required.</p>
          {/* Enter on a phone's keyboard must not send a form that is only half filled in */}
          <form className="questions" noValidate onSubmit={submit} onKeyDown={(e) => e.key === 'Enter' && e.target.matches('input') && e.preventDefault()}>
            {questions.map(([key, question, , kind, hint]) => {
              const wrong = tried && problem(key)
              const field = { name: key, value: a[key] ?? '', onChange: change, required: true, 'aria-invalid': Boolean(wrong) }
              return (
                <label key={key}>
                  <span>{question}&nbsp;<b aria-hidden="true">*</b></span>
                  {hint && <small>{hint}</small>}
                  {Array.isArray(kind) ? (
                    <select {...field}>
                      <option value="" disabled>Choose</option>
                      {kind.map((option) => <option key={option}>{option}</option>)}
                    </select>
                  ) : kind === 'text' ? <textarea {...field} rows={3} maxLength={2000} /> : <input {...field} {...TYPING[key]} maxLength={200} />}
                  {wrong && <small className="error">{wrong}</small>}
                </label>
              )
            })}
            {no && <p className="error" role="alert">{no.detail}</p>}
            {no?.lost && <label>Which phone number or email did you use on the payment page?<input name="paid_with" value={a.paid_with ?? ''} onChange={change} maxLength={200} /></label>}
            <button className="cta" disabled={sending}>{sending ? 'Sending…' : no ? 'Submit again' : 'Submit'}</button>
            {no?.lost && <button type="button" className="outline" onClick={() => send(true)}>I have paid, send my form</button>}
            {no?.status === 402 && <p className="fine">Not paid yet? <button type="button" className="link" onClick={() => { cameBack.set(null); setPaying(true) }}>Pay ₹99/-</button></p>}
            <p className="fine">Your information is completely confidential and will never be shared with third parties.</p>
          </form>
        </div>
      </section>
      {paying && <Booking onClose={() => setPaying(false)} />}
    </main>
  )
}
