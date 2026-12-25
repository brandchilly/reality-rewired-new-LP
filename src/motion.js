import { useEffect } from 'react'

// .in   = has been seen once, plays the entrance
// .live = on screen now, runs the looping motion (off-screen loops cost nothing)
export function useMotion() {
  useEffect(() => {
    const io = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => {
      target.classList.toggle('live', isIntersecting)
      if (isIntersecting) target.classList.add('in')
    }), { rootMargin: '0px 0px -8% 0px', threshold: 0.12 })
    document.querySelectorAll('.reveal, .heading, .hero').forEach((el) => io.observe(el))

    // Cards tilt towards the mouse and light up under it. Touch screens skip this.
    const tilt = (e) => {
      const card = e.pointerType === 'mouse' && e.target.closest('.card')
      if (!card) return
      const r = card.getBoundingClientRect()
      const x = (e.clientX - r.left) / r.width
      const y = (e.clientY - r.top) / r.height
      const max = Math.min(7, 2600 / r.width) // wide cards tilt less
      card.style.setProperty('--mx', `${x * 100}%`)
      card.style.setProperty('--my', `${y * 100}%`)
      card.style.setProperty('--rx', `${(0.5 - y) * max}deg`)
      card.style.setProperty('--ry', `${(x - 0.5) * max}deg`)
    }
    document.addEventListener('pointermove', tilt, { passive: true })

    // The 01 02 03 line fills as the phases scroll past.
    const track = document.querySelector('.track')
    const fill = () => {
      const { top, height } = track.parentElement.getBoundingClientRect()
      const p = Math.min(1, Math.max(0, (innerHeight * 0.75 - top) / height))
      track.style.setProperty('--p', p)
      track.querySelectorAll('b').forEach((b, i) => b.classList.toggle('on', p > 0 && p >= i / 2))
    }
    fill()
    document.addEventListener('scroll', fill, { passive: true })
    return () => {
      io.disconnect()
      document.removeEventListener('pointermove', tilt)
      document.removeEventListener('scroll', fill)
    }
  }, [])
}
