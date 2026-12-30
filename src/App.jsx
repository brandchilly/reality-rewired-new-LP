import { useEffect, useRef, useState } from 'react'
import Booking from './Booking'
import { useMotion } from './motion'
import { ICONS } from './icons'
import { BRAND, COACH, CTA, EMAIL, coach, credentials, deliverables, discover, faqs, fit, phases, problems, reasons, start, steps, stories } from './content'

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

// The silent clips in the moving rows are the only looping videos, and they never compete for sound.
const pauseOthers = (e) => document.querySelectorAll('video:not([loop])').forEach((v) => v !== e.target && v.pause())

const play = (v) => v.play().catch(() => {}) // refused or interrupted: the play button simply stays

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

// A click anywhere plays or pauses. `auto` starts muted on page load, because browsers block autoplay with sound.
function Video({ src, poster, label, auto = false, children }) {
  const video = useRef(null)
  const [started, setStarted] = useState(auto)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(started)
  const [unheard, setUnheard] = useState(started)
  const [[time, length], setTime] = useState([0, 0])
  useEffect(() => {
    if (!started) return
    const v = video.current
    play(v) // more dependable than the autoplay attribute
    if (!auto) return
    // Phones can refuse that (low power mode, a page opened in the background). So try again when the page is shown and at the first tap.
    const retry = (e) => { if (!v.closest('.video').contains(e.target)) play(v) } // a tap on the video itself goes to toggle
    const events = ['visibilitychange', 'touchend', 'click']
    const stop = () => events.forEach((name) => document.removeEventListener(name, retry))
    events.forEach((name) => document.addEventListener(name, retry))
    v.addEventListener('playing', stop, { once: true })
    return stop
  }, [started, auto])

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

// All client videos in two moving rows of short silent clips. A click opens the full story with sound.
// Each row holds its set twice so the loop has no gap.
function Reel() {
  const reel = useRef(null)
  const player = useRef(null)
  const [open, setOpen] = useState(null)
  useEffect(() => {
    if (open) {
      player.current.showModal()
      play(player.current.querySelector('video'))
      return
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const clips = reel.current.querySelectorAll('video')
    const io = new IntersectionObserver((entries) => entries.forEach(({ target: v, isIntersecting }) => (isIntersecting ? play(v) : v.pause())))
    clips.forEach((v) => io.observe(v))
    return () => {
      io.disconnect()
      clips.forEach((v) => v.pause())
    }
  }, [open])

  const ids = Object.keys(stories)
  const half = Math.ceil(ids.length / 2)
  return (
    <div className={open ? 'reel held' : 'reel'} ref={reel}>
      {[ids.slice(0, half), ids.slice(half)].map((row, r) => (
        <div key={r}>
          {[...row, ...row].map((id, i) => {
            const [name, role] = stories[id]
            const copy = i >= row.length
            return (
              <button type="button" key={i} onClick={() => setOpen(id)} aria-hidden={copy} tabIndex={copy ? -1 : 0} aria-label={`Play ${name}'s story with sound`}>
                <video src={`video/${id}-clip.mp4`} poster={`images/${id}-clip.jpg`} preload="none" muted loop playsInline />
                <Icon name="play" />
                <span>{name}{role && <small>{role}</small>}</span>
              </button>
            )
          })}
        </div>
      ))}
      {open && (
        <dialog ref={player} className="player" aria-label={`${stories[open][0]}'s story`} onClose={() => setOpen(null)}
          onClick={(e) => e.target === player.current && player.current.close()}>
          <video src={`video/${open}.mp4`} controls playsInline onPlay={pauseOthers} />
          <p>{stories[open][0]}</p>
          <button type="button" className="close" aria-label="Close" onClick={() => player.current.close()}>×</button>
        </dialog>
      )}
    </div>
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
    <div className="call"><img src="images/jyoti-call.jpg" alt="" loading="lazy" /><span className="live-tag">1:1 with Jyoti</span><b>×3</b></div>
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
      {Object.keys(stories).slice(0, 5).map((id, i) => <img key={id} src={`images/${id}-clip.jpg`} alt="" loading="lazy" style={n(i)} />)}
      <Tile name="users" />
    </div>
  ),
}

export default function App() {
  useMotion()
  const [booking, setBooking] = useState(false)
  const cta = () => (
    <button type="button" className="cta" onClick={() => setBooking(true)}>{CTA}<span><Icon name="arrow" /></span></button>
  )
  const disclaimer = <p className="fine">These clients shared their own experiences. Individual results vary.</p>

  return (
    <>
      <div className="topbar">
        <Logo />
        <button type="button" onClick={() => setBooking(true)}>Book Your Clarity Call</button>
      </div>

      <main>
        <section className="hero">
          <div className="aurora" aria-hidden="true"><i /><i /><i /></div>
          <div className="wrap">
            <h1>We help Business Owners, Entrepreneurs & Founders <span className="gold">2X their income</span></h1>
            <p className="by">By Breaking the Subconscious & Energetic Patterns</p>
            <div className="vsl" id="video"><Video src="video/vsl.mp4" poster="images/vsl-poster.jpg" label="Jyoti's video" auto /></div>
            <div className="find">
              <h2>What You’ll Discover on Your Clarity Call</h2>
              <ul>{discover.map(([icon, text]) => <li key={icon}><Icon name={icon} />{text}</li>)}</ul>
            </div>
            {cta()}
            <p className="refund">100% Refundable If We Don’t Solve Your Problem</p>
            <div className="start">
              <h2>How to get started</h2>
              <ul>{start.map(([title, text]) => <li key={title}><strong>{title}:</strong> {text}</li>)}</ul>
            </div>
            <Heading eyebrow="What clients say">Real people. <span className="gold">Real shifts.</span></Heading>
            <Reel />
            {disclaimer}
          </div>
        </section>

        <section className="wrap fit">
          <Heading>
            This program is <span className="gold">designed for you if</span>
          </Heading>
          <ul className="grid">
            {fit.map((text) => <li className="card reveal" key={text}><Tile name="check" /><p>{text}</p></li>)}
          </ul>
          {cta()}
        </section>

        {/* The sections marked `hidden` are switched off for now. Remove the word to show one again. */}
        <section className="wrap" hidden>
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

        <section className="wrap" hidden>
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

        <section className="wrap" hidden>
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

        <section className="daylight" hidden>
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
          <div className="wrap"><Heading>Meet our <span className="gold">Wealth Manifestation Coach</span></Heading></div>
          <article className="reveal">
            <div className="wrap">
              <figure>
                <div className="photo"><img src="images/jyoti-rani.jpg" alt="" loading="lazy" /></div>
                <figcaption>{COACH}</figcaption>
              </figure>
              <div>
                <h3>{coach.title}</h3>
                {coach.text.map((t) => <p key={t}>{t}</p>)}
                {cta()}
              </div>
            </div>
          </article>
        </section>

        <section className="wrap" hidden>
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

        <section className="wrap" hidden>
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

        <section className="wrap" hidden>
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
            <h2>Same numbers, same patterns. <span className="gold">Or you can rewire them.</span></h2>
            <p>Spend the next 90 days fixing what's underneath, so your growth finally stays.</p>
            <p className="chip">Ek decision. 90 din. Nayi identity.</p>
            {cta()}
          </div>
        </section>
      </main>

      <footer>
        <div className="wrap">
          <div className="foot-top"><Logo /><a href={`mailto:${EMAIL}`}>{EMAIL}</a></div>
          <div className="foot-end">
            <span>© 2026 Reality Rewired™ by {COACH}</span>
            <nav aria-label="Legal">
              <a href="about-us.html">About Us</a>
              <a href="privacy-policy.html">Privacy Policy</a>
              <a href="terms.html">Terms</a>
              <a href="refund-policy.html">Refund Policy</a>
            </nav>
          </div>
        </div>
      </footer>

      {booking && <Booking onClose={() => setBooking(false)} />}
    </>
  )
}
