/** Translate a stable single palm's vertical displacement into bounded page scroll deltas. */
export class HandScrollMotion {
  constructor() { this.reset() }
  reset() { this.last = null; this.anchor = null; this.filtered = null; this.stable = 0 }
  update(landmarks, time, handedness = '') {
    if (!landmarks || landmarks.length !== 21) { this.reset(); return 0 }
    const palm = [0, 5, 9, 13, 17].map(i => landmarks[i])
    if (palm.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) { this.reset(); return 0 }
    const x = palm.reduce((sum, p) => sum + p.x, 0) / palm.length
    const y = palm.reduce((sum, p) => sum + p.y, 0) / palm.length
    const scale = Math.hypot(landmarks[5].x - landmarks[17].x, landmarks[5].y - landmarks[17].y)
    const previous = this.last
    this.last = { x, y, scale, time, handedness }
    if (!previous || time <= previous.time || time - previous.time > 180
      || handedness !== previous.handedness || Math.hypot(x - previous.x, y - previous.y) > .12
      || Math.abs(scale - previous.scale) > .05) {
      this.anchor = y; this.filtered = y; this.stable = 0; return 0
    }
    this.filtered += .55 * (y - this.filtered)
    if (++this.stable < 4) { this.anchor = this.filtered; return 0 }
    const delta = this.filtered - this.anchor
    if (Math.abs(delta) < Math.max(.004,scale*.035)) return 0
    this.anchor = this.filtered
    if (Math.abs(x - previous.x) > Math.abs(y - previous.y) * 1.5) return 0
    return Math.max(-70, Math.min(70, delta * 2200))
  }
}

/** Find the visible primary content scroller, never a sidebar, editor or settings popup. */
export function findPageScroller(document) {
  const window = document.defaultView
  const home = document.getElementById('tide-home')
  const area = home && !home.hidden ? home : document.getElementById('root') || document.body
  if (area===home) {
    // The active report wins over a scrollable canvas behind it.
    for (const target of home.querySelectorAll('#meeting-presentation:not([hidden]) .reply, #meeting-panel:not([hidden]), #tide-board section:focus-within')) {
      if (target.clientHeight>0 && target.scrollHeight>target.clientHeight+2) return target
    }
  }
  const excluded = 'aside, nav, textarea, input, [role="navigation"], [role="dialog"], [contenteditable="true"], #tide-gesture-settings'
  const candidates = [area, ...area.querySelectorAll('*')].filter(element => {
    if (!(element instanceof window.HTMLElement) || element.closest(excluded) || element.inert) return false
    const style = window.getComputedStyle(element), rect = element.getBoundingClientRect()
    return style.display !== 'none' && style.visibility !== 'hidden' && /auto|scroll/.test(style.overflowY)
      && element.scrollHeight > element.clientHeight + 2 && rect.width > window.innerWidth * .3
      && rect.height > 80 && rect.bottom > 0 && rect.top < window.innerHeight
  })
  candidates.sort((a, b) => {
    const score = element => {
      const r = element.getBoundingClientRect()
      const width = Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(0, r.left))
      const height = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(0, r.top))
      return width * height
    }
    return score(b) - score(a)
  })
  return candidates[0] || document.scrollingElement || document.documentElement
}

/** Scroll actual content; static, short pages remain unchanged. */
export function scrollPage(document, delta) {
  if (!Number.isFinite(delta) || delta === 0) return false
  const window = document.defaultView
  if ([...document.querySelectorAll('[role="dialog"], dialog[open]')].some(element => {
    const style = window.getComputedStyle(element)
    return !element.hidden && style.display !== 'none' && style.visibility !== 'hidden'
  })) return false
  const target = findPageScroller(document)
  const before = target.scrollTop
  target.scrollTop = Math.max(0, Math.min(target.scrollHeight - target.clientHeight, before + delta))
  return target.scrollTop !== before
}
