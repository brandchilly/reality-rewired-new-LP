import { useEffect, useRef, useState } from 'react'
import { SITE } from './content'

// Same backend as learn.coachjyotirani.com, so bookings land in the existing Leads CRM.
// Every booking is also saved in our own database (worker/crm.js), shown at /admin.
const API = import.meta.env.VITE_API_URL || `${SITE}/api`

const MONTHLY = ['Below ₹3L', '₹3L–5L', '₹5L–10L', '₹10L–25L', '₹25L+']
const YEARLY = ['Below ₹12L', '₹12L–60L', '₹60L–1.2Cr', '₹1.2Cr–3Cr', '₹3Cr+']
const ROLES = ['Business Owner', 'Founder', 'Entrepreneur', 'Others']
const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid']

const REFUSED = [400, 409, 422] // wrong details or the time was taken
const post = (url, lead) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(lead),
  keepalive: true, // still arrives if the visitor closes the page
  signal: AbortSignal.timeout(15000),
}).catch(() => null)

const ist = (iso, opts) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...opts }).format(new Date(iso))
const day = (iso) => ist(iso, { weekday: 'short', day: 'numeric', month: 'short' })
const time = (iso) => ist(iso, { hour: 'numeric', minute: '2-digit', hour12: true })

const Select = ({ label, options, ...props }) => (
  <label>
    {label}
    <select required defaultValue="" {...props}>
      <option value="" disabled>Select one</option>
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  </label>
)

export default function Booking({ onClose }) {
  const dialog = useRef(null)
  const [days, setDays] = useState(null) // null = loading, false = failed
  const [status, setStatus] = useState('form') // form | sending | done | unfit
  const [error, setError] = useState('')
  const [slot, setSlot] = useState('')

  const loadSlots = async () => {
    try {
      const res = await fetch(`${API}/slots`, { signal: AbortSignal.timeout(15000) })
      if (!res.ok) throw new Error(res.status)
      setDays((await res.json()).days.filter((d) => d.slots.some((s) => s.available)))
    } catch {
      setDays(false)
    }
  }

  const reloadSlots = () => {
    setDays(null)
    setSlot('')
    loadSlots()
  }

  useEffect(() => {
    dialog.current.showModal()
    loadSlots()
  }, [])

  const submit = async (e) => {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget))
    if (f.revenue === MONTHLY[0]) return setStatus('unfit')
    const digits = f.phone.replace(/\D/g, '')
    if (digits.length < 10) return setError('Please enter a valid WhatsApp number.')

    setError('')
    setStatus('sending')
    const params = new URLSearchParams(location.search)
    const lead = {
      name: f.name.trim(),
      slot_start: f.slot_start,
      whatsapp: f.code + digits,
      email: f.email.trim(),
      business_type: f.business_type,
      revenue: f.revenue,
      yearly_revenue: f.yearly_revenue,
      challenge: f.challenge.trim(),
      website: f.website,
      utm: Object.fromEntries(UTM.filter((k) => params.get(k)).map((k) => [k, params.get(k)])),
      landing_url: location.href,
      referrer: document.referrer,
    }
    let res = await post(`${API}/leads`, lead)
    if (!REFUSED.includes(res?.status)) {
      const own = await post('/api/leads', { ...lead, synced: Boolean(res?.ok) })
      if (res?.ok || own?.ok) return setStatus('done') // one of the two has it, so the booking is safe
      res = own
    }
    if (!res) {
      setError('Could not save. Please check your internet and try again.')
    } else {
      const { detail } = await res.json().catch(() => ({}))
      setError(typeof detail === 'string' ? detail : 'Could not save. Please check your details and try again.')
      if (res.status === 400 || res.status === 409) reloadSlots() // the slot was taken or has expired
    }
    setStatus('form')
  }

  return (
    <dialog ref={dialog} className="booking" aria-labelledby="booking-title" onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="booking-body">
        <button type="button" className="close" aria-label="Close" onClick={() => dialog.current.close()}>×</button>
        <p className="chip">45-min call</p>
        <h2 id="booking-title">Book My Clarity Call</h2>

        {status === 'done' && (
          <div role="status">
            <p>Your call is booked for <b>{day(slot)}, {time(slot)} IST</b>.</p>
            <p>We'll confirm the details on WhatsApp.</p>
          </div>
        )}
        {status === 'unfit' && (
          <div role="status">
            <p>Thank you for your time.</p>
            <p>Right now we are working with individuals who have a monthly income of at least ₹3 lakh.</p>
            <button type="button" className="link" onClick={() => setStatus('form')}>Go back</button>
          </div>
        )}

        <form onSubmit={submit} hidden={status === 'done' || status === 'unfit'}>
          {days === false ? (
            <p role="alert">Times didn't load. Please check your internet. <button type="button" className="link" onClick={reloadSlots}>Try again</button></p>
          ) : (
            <label>
              Date and time (IST)
              <select name="slot_start" required value={slot} onChange={(e) => setSlot(e.target.value)}>
                <option value="" disabled>
                  {!days ? 'Loading available times…' : days.length ? 'Pick a time' : 'No times open right now'}
                </option>
                {days?.map((d) => (
                  <optgroup key={d.date} label={day(`${d.date}T12:00:00+05:30`)}>
                    {d.slots.filter((s) => s.available).map((s) => (
                      <option key={s.start} value={s.start}>{day(s.start)}, {time(s.start)}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          )}
          <label>Full name<input name="name" required minLength={2} autoComplete="name" /></label>
          <div className="phone">
            <label>Code<input name="code" required defaultValue="+91" pattern="\+[0-9]{1,4}" autoComplete="tel-country-code" /></label>
            <label>WhatsApp number<input name="phone" type="tel" required autoComplete="tel-national" /></label>
          </div>
          <label>Email<input name="email" type="email" required autoComplete="email" /></label>
          <Select label="Which best describes you?" name="business_type" options={ROLES} />
          <div className="pair">
            <Select label="Current monthly income" name="revenue" options={MONTHLY} />
            <Select label="Yearly revenue" name="yearly_revenue" options={YEARLY} />
          </div>
          <label>Biggest money challenge right now?<textarea name="challenge" required minLength={3} rows={2} /></label>
          {/* honeypot: people never see this, bots fill it */}
          <input name="website" className="trap" tabIndex={-1} autoComplete="off" aria-hidden="true" />
          {error && <p className="error" role="alert">{error}</p>}
          <button className="cta" disabled={status === 'sending' || !days}>
            {status === 'sending' ? 'Confirming…' : 'Confirm My Call'}
          </button>
          <p className="fine">Private. We never share your details.</p>
        </form>
      </div>
    </dialog>
  )
}
