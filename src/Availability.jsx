import { useEffect, useState } from 'react'

const WEEK = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']]
const HOURS = Array.from({ length: 15 }, (_, i) => `${String(i + 7).padStart(2, '0')}:00`) // 7 am to 9 pm
const NOTICE = [[0, 'Any time'], [2, '2 hours before'], [12, '12 hours before'], [24, '1 day before'], [48, '2 days before'], [72, '3 days before']]
const AHEAD = [7, 14, 21, 30, 60]

const label = (t) => `${Number(t.slice(0, 2)) % 12 || 12}${t.endsWith(':00') ? '' : t.slice(2)} ${t < '12' ? 'am' : 'pm'}`
const dates = (count) => Array.from({ length: count }, (_, i) => new Date(Date.now() + (5.5 + i * 24) * 3600000).toISOString().slice(0, 10)) // India dates
const show = (date, opts) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...opts }).format(new Date(date))

const Times = ({ name, value, onChange }) => (
  <div className="times" role="group" aria-label={name}>
    {HOURS.map((t) => (
      <button key={t} type="button" aria-pressed={value.includes(t)}
        onClick={() => onChange(value.includes(t) ? value.filter((v) => v !== t) : [...value, t].sort())}>{label(t)}</button>
    ))}
  </div>
)

export default function Availability({ api, onError }) {
  const [data, setData] = useState(null)
  const [days, setDays] = useState([])
  const [date, setDate] = useState('')
  const [state, setState] = useState('') // '' | changed | saving | saved

  useEffect(() => {
    api('/availability').then((d) => {
      setData(d)
      setDays(dates(60))
    }, onError)
  }, [api, onError])
  if (!data) return <p className="note" role="status">Loading…</p>

  const change = (part) => {
    setData({ ...data, ...part })
    setState('changed')
  }
  const save = async () => {
    setState('saving')
    try {
      setData(await api('/availability', 'PUT', data))
      setState('saved')
    } catch (e) {
      setState('changed')
      onError(e)
    }
  }
  const onDate = (d) => data.dates[d] ?? data.weekly[new Date(d).getUTCDay()]
  const setOne = (value) => {
    const rest = { ...data.dates }
    delete rest[date]
    change({ dates: value ? { ...rest, [date]: value } : rest })
  }

  return (
    <div className="availability">
      {!data.saved && <p className="hint">You have not saved your times yet, so every time is open for booking. Close the times you don't want and press Save.</p>}

      <section>
        <h2>Weekly times</h2>
        <p>Gold times are open for booking, every week. All times are India time.</p>
        {WEEK.map(([day, name]) => (
          <div className="weekday" key={day}>
            <h3>{name}{!data.weekly[day].length && <small>Off</small>}</h3>
            <Times name={name} value={data.weekly[day]} onChange={(v) => change({ weekly: data.weekly.map((old, i) => (i === day ? v : old)) })} />
          </div>
        ))}
      </section>

      <section>
        <h2>Change one date</h2>
        <p>For a holiday or a day with different times. Pick a date.</p>
        <div className="month">
          {days.slice(0, data.ahead).map((d) => (
            <button key={d} type="button" aria-pressed={d === date} data-changed={d in data.dates} onClick={() => setDate(d)}>
              {show(d, { weekday: 'short' })}<b>{show(d, { day: 'numeric', month: 'short' })}</b>{onDate(d).length ? `${onDate(d).length} ${onDate(d).length === 1 ? 'time' : 'times'}` : 'Off'}
            </button>
          ))}
        </div>
        {date && (
          <div className="weekday">
            <h3>{show(date, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
            <Times name="Times on this date" value={onDate(date)} onChange={setOne} />
            <p className="row">
              <button type="button" className="small" disabled={!onDate(date).length} onClick={() => setOne([])}>Day off</button>
              <button type="button" className="small" disabled={!(date in data.dates)} onClick={() => setOne(null)}>Use weekly times</button>
            </p>
          </div>
        )}
      </section>

      <section className="field rules">
        <label>Latest a visitor can book
          <select value={data.notice} onChange={(e) => change({ notice: Number(e.target.value) })}>
            {NOTICE.map(([hours, text]) => <option key={hours} value={hours}>{text}</option>)}
          </select>
        </label>
        <label>Days shown in the calendar
          <select value={data.ahead} onChange={(e) => { setDate(''); change({ ahead: Number(e.target.value) }) }}>
            {AHEAD.map((n) => <option key={n} value={n}>Next {n} days</option>)}
          </select>
        </label>
      </section>

      <div className="savebar">
        <span role="status">{state === 'changed' ? 'You have changes that are not saved.' : state === 'saved' ? 'Saved. The website calendar is updated.' : ''}</span>
        <button type="button" className="cta" disabled={state === 'saving' || (data.saved && state !== 'changed')} onClick={save}>{state === 'saving' ? 'Saving…' : 'Save times'}</button>
      </div>
    </div>
  )
}
