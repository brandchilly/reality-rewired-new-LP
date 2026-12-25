import { useEffect, useRef, useState } from 'react'
import Booking from './Booking'
import { useMotion } from './motion'
import { ICONS } from './icons'
import { BRAND, COACH, EMAIL, SITE, coach, credentials, deliverables, faqs, phases, problems, reasons, steps, stories } from './content'

const Icon = ({ name }) => (
  <svg className={`icon i-${name}`} viewBox="0 0 256 256" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
)
const Tile = ({ name }) => <span className="tile"><Icon name={name} /></span>

const Logo = () => (
  <span className="logo">
    <img src="logo.svg" alt="" />
    <span>{BRAND}<small>by {COACH}</small></span>
  </span>
)

const Heading = ({ eyebrow, children }) => (
  <header className="heading">
    {eyebrow && <p className="chip">{eyebrow}</p>}
    <h2>{children}</h2>
  </header>
)

const pauseOthers = (e) => document.querySelectorAll('video').forEach((v) => v !== e.target && v.pause())

const play = (v) => v.play().catch(() => {}) // refused or interrupted: the play button simply stays

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

// A click anywhere plays or pauses. `auto` starts muted on page load, because browsers block autoplay with sound.
function Video({ src, poster, label, auto = false, children }) {
  const video = useRef(null)
  const [started, setStarted] = useState(() => auto && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(started)
  const [unheard, setUnheard] = useState(started)
  const [[time, length], setTime] = useState([0, 0])
  useEffect(() => { if (started) play(video.current) }, [started]) // more dependable than the autoplay attribute

  const toggle = () => {
    const v = video.current
    pauseOthers({ target: v })
    if (!v) setStarted(true)
    else if (v.paused) play(v)
    else v.pause()
  }
  const soundOn = () => {
    const v = video.current
    setUnheard(false)
    setMuted(false)
    v.muted = false
    v.currentTime = 0 // they have not heard the opening yet
    pauseOthers({ target: v })
    play(v)
  }
  const fullscreen = () => {
    const v = video.current
    if (v.requestFullscreen) v.requestFullscreen()
    else v.webkitEnterFullscreen() // iPhone
  }
  const onTime = ({ target: v }) => setTime([v.currentTime, v.duration || 0])

  return (
    <div className="video">
      <button type="button" className={playing ? 'screen' : 'screen paused'} onClick={toggle} aria-label={`${playing ? 'Pause' : 'Play'} ${label}`}>
        {started
          ? <video ref={video} src={src} poster={poster} muted={muted} playsInline onPlay={(e) => { pauseOthers(e); setPlaying(true) }} onPause={() => setPlaying(false)}
              onLoadedMetadata={onTime} onTimeUpdate={onTime} onSeeking={onTime} />
          : <img src={poster} alt="" loading="lazy" />}
        {!started && children}
        {!playing && <span className="play"><Icon name="play" /></span>}
      </button>
      {started && (
        <div className="controls">
          <div>
            <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}><Icon name={playing ? 'pause' : 'play'} /></button>
            <span>{clock(time)} / {clock(length)}</span>
            <button type="button" onClick={unheard ? soundOn : () => setMuted(!muted)} aria-label={muted ? 'Sound on' : 'Mute'}><Icon name={muted ? 'muted' : 'sound'} /></button>
            <button type="button" onClick={fullscreen} aria-label="Full screen"><Icon name="full" /></button>
          </div>
          <input type="range" min="0" max={length || 1} step="1" value={time} style={{ '--v': `${(time / (length || 1)) * 100}%` }}
            onChange={(e) => { video.current.currentTime = e.target.value }} aria-label={`Position in ${label}`} aria-valuetext={clock(time)} />
        </div>
      )}
      {unheard && <button type="button" className="sound" onClick={soundOn}><Icon name="muted" />Tap for sound</button>}
    </div>
  )
}

const Story = ({ id }) => {
  const [name, role] = stories[id]
  return (
    <article className="card story reveal">
      <h3 className="sr">{name}</h3>
      <Video src={`video/${id}.mp4`} poster={`images/${id}.jpg`} label={`${name}'s story`}>
        <span className="who">{name}{role && <small>{role}</small>}</span>
      </Video>
    </article>
  )
}

const n = (i) => ({ '--i': i })

// Decorative mini-visuals for "What You Get". The wording is taken from the problems and phases on this page.
const ART = {
  pattern: (
    <div className="widget">
      <p>Your money patterns <b>Day 1</b></p>
      {[['Discounting', 78], ['Overthinking', 92], ['Late payments', 61]].map(([label, v], i) => (
        <div className="meter-row" key={label} style={n(i)}><span>{label}</span><i className="meter"><i style={{ '--v': `${v}%` }} /></i></div>
      ))}
    </div>
  ),
  sunrise: (
    <div className="dawn"><i className="sun" /><div className="days">{['M', 'T', 'W', 'T', 'F'].map((d, i) => <b key={i} style={n(i)}>{d}</b>)}</div></div>
  ),
  weeks: (
    <div className="weeks">
      <div className="bars">{Array.from({ length: 12 }, (_, i) => <i key={i} style={n(i)} />)}</div>
      <p><span>Reset</span><span>Rewire</span><span>Rise</span></p>
    </div>
  ),
  sessions: (
    <div className="call"><img src="images/jyoti-studio.jpg" alt="" loading="lazy" /><span className="live-tag">1:1 with Jyoti</span><b>×3</b></div>
  ),
  ninety: (
    <div className="ninety">
      <svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="88" pathLength="90" /></svg>
      <svg className="fill" viewBox="0 0 200 200"><circle cx="100" cy="100" r="88" pathLength="90" /></svg>
      <div><b /><span>days</span></div>
    </div>
  ),
  community: (
    <div className="orbit">
      <i /><i />
      {Object.keys(stories).map((id, i) => <img key={id} src={`images/${id}.jpg`} alt="" loading="lazy" style={n(i)} />)}
      <Tile name="users" />
    </div>
  ),
}

export default function App() {
  useMotion()
  const [booking, setBooking] = useState(false)
  const cta = (label = 'Book My Clarity Call') => (
    <button type="button" className="cta" onClick={() => setBooking(true)}>{label}<span><Icon name="arrow" /></span></button>
  )
  const disclaimer = <p className="fine">These clients shared their own experiences. Individual results vary.</p>

  return (
    <>
      <div className="topbar">
        <Logo />
        <button type="button" onClick={() => setBooking(true)}>Book a call</button>
      </div>

      <main>
        <section className="hero">
          <div className="aurora" aria-hidden="true"><i /><i /><i /></div>
          <div className="wrap">
            <p className="chip">For business owners, entrepreneurs & founders only</p>
            <h1>We help Business Owners, Entrepreneurs & Founders <span className="gold">2X their income</span></h1>
            <p className="lead">
              by breaking subconscious money blocks through the Reality Rewired Framework.{' '}
              <b>Watch this first: why strategy alone never breaks a money ceiling.</b>
            </p>
            <div className="vsl" id="video"><Video src="video/vsl.mp4" poster="images/vsl-poster.jpg" label="Jyoti's video" auto /></div>
            {cta()}
            <p className="fine">Free 45-min private call · Limited slots each week · No obligation<br />“2X” is the program's goal, not a guarantee of earnings.</p>
          </div>
        </section>

        <section className="wrap">
          <Heading eyebrow="Sound familiar?">
            Earning more, but <span className="gold">keeping less?</span>
          </Heading>
          <div className="grid four">
            {problems.map(([icon, text]) => (
              <article className="card problem reveal" key={icon}><Tile name={icon} /><h3>{text}</h3></article>
            ))}
          </div>
          <p className="after">It's not your strategy or your work ethic. <span className="gold">It's something deeper.</span></p>
        </section>

        <section className="wrap">
          <Heading eyebrow="The Reality Rewired™ Framework">3 phases. 90 days. <span className="gold">One new identity.</span></Heading>
          <div className="path">
            <div className="track" aria-hidden="true"><i />{phases.map(([icon], i) => <b key={icon}>0{i + 1}</b>)}</div>
            <div className="grid three">
              {phases.map(([icon, weeks, name, title, text], i) => (
                <article className="card phase reveal" key={name}>
                  <div className="phase-top"><Tile name={icon} /><span className="chip">{weeks}</span></div>
                  <h3>{name}</h3>
                  <h4>{title}</h4>
                  <p>{text}</p>
                  <i className="meter"><i style={{ '--v': `${((i + 1) / 3) * 100}%` }} /></i>
                </article>
              ))}
            </div>
          </div>
          {cta()}
        </section>

        <section className="wrap">
          <Heading>What <span className="gold">You Get</span></Heading>
          <div className="grid three">
            {deliverables.map(([art, title, text]) => (
              <article className="card feature reveal" key={art}>
                <div className="art" aria-hidden="true">{ART[art]}</div><h3>{title}</h3><p>{text}</p>
              </article>
            ))}
          </div>
          {cta()}
        </section>

        <section className="wrap">
          <Heading>What <span className="gold">Jyoti Brings</span></Heading>
          <div className="grid four brings">
            {credentials.map(([icon, title, sub, text]) => (
              <article className="card person reveal" key={title}>
                <Tile name={icon} />
                <div><p className="sub">{sub}</p><h3>{title}</h3><p>{text}</p></div>
              </article>
            ))}
          </div>
          {cta()}
        </section>

        <section className="daylight">
          <div className="wrap">
            <Heading>The <span className="gold">Real Reason</span></Heading>
            <div className="grid reasons">
              {reasons.map(([title, text]) => (
                <article className="card reason reveal" key={title}><h3>{title}</h3><p>{text}</p></article>
              ))}
            </div>
          </div>
        </section>

        <section className="stack">
          <div className="wrap"><Heading>Meet <span className="gold">Your Coach</span></Heading></div>
          {coach.map(({ image, title, text }) => (
            <article className="reveal" key={title}>
              <div className="wrap">
                <div className="photo"><img src={image} alt={COACH} loading="lazy" /></div>
                <div>
                  <h3>{title}</h3>
                  {text.map((t) => <p key={t}>{t}</p>)}
                </div>
              </div>
            </article>
          ))}
        </section>

        <section className="wrap">
          <Heading eyebrow="What clients say">Real people. <span className="gold">Real shifts.</span></Heading>
          <div className="grid three stories"><Story id="himanshu" /><Story id="preeti" /><Story id="atulya" /></div>
          {disclaimer}
          {cta()}
        </section>

        <section className="wrap">
          <Heading>Common <span className="gold">Questions</span></Heading>
          <div className="faq">
            {faqs.map(([q, a]) => <details className="reveal" key={q} name="faq"><summary>{q}</summary><p>{a}</p></details>)}
          </div>
        </section>

        <section className="wrap">
          <Heading>How to <span className="gold">Join</span></Heading>
          <div className="grid three join">
            <Story id="yogesh" />
            <ol className="steps">
              {steps.map(([title, text], i) => (
                <li className="card reveal" key={title}>
                  <span className="tile">{i + 1}</span>
                  <div><h3>{title}</h3><p>{text}</p>{i === 0 && <a href="#video">Go to the video</a>}</div>
                </li>
              ))}
            </ol>
            <Story id="yuvraj" />
          </div>
          {disclaimer}
        </section>

        <section className="wrap">
          <div className="finale reveal">
            <div className="aurora" aria-hidden="true"><i /><i /><i /></div>
            <h2>Same patterns, same numbers. <span className="gold">Or you can rewire them.</span></h2>
            <p>Spend the next 90 days fixing what's underneath, so your growth finally stays.</p>
            <p className="chip">Ek decision. 90 din. Nayi identity.</p>
            {cta("Yes, I'm Ready. Book My Call")}
          </div>
        </section>
      </main>

      <footer>
        <div className="wrap">
          <div className="foot-top"><Logo /><a href={`mailto:${EMAIL}`}>{EMAIL}</a></div>
          <p className="fine">
            Disclaimer: Reality Rewired™ is a coaching program, not financial, medical or psychological advice. “2X” is the program's goal,
            not a guarantee of earnings. This site is not affiliated with or endorsed by Meta.<br />
            Educational content. Not financial advice. Individual results vary.
          </p>
          <div className="foot-end">
            <span>© 2026 Reality Rewired™ by {COACH}</span>
            <nav aria-label="Legal">
              <a href={`${SITE}/about-us`}>About Us</a>
              <a href={`${SITE}/privacy-policy`}>Privacy Policy</a>
              <a href={`${SITE}/terms`}>Terms</a>
              <a href={`${SITE}/refund-policy`}>Refund Policy</a>
            </nav>
          </div>
        </div>
      </footer>

      {booking && <Booking onClose={() => setBooking(false)} />}
    </>
  )
}
