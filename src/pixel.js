// Meta Pixel, so Facebook and Instagram ads can see which visitors book. The same ID as on the old page.
// Do not load it on the application form or /admin: people's private answers are there.
export const startPixel = () => {
  if (window.fbq) return
  const fbq = (window.fbq = window._fbq = function () { fbq.callMethod ? fbq.callMethod.apply(fbq, arguments) : fbq.queue.push(arguments) })
  Object.assign(fbq, { push: fbq, loaded: true, version: '2.0', queue: [] })
  document.head.append(Object.assign(document.createElement('script'), { async: true, src: 'https://connect.facebook.net/en_US/fbevents.js' }))
  fbq('init', '1029913356183157')
  fbq('track', 'PageView')
}

export const track = (event) => window.fbq?.('track', event, { content_name: 'Clarity Call', value: 99, currency: 'INR' })
