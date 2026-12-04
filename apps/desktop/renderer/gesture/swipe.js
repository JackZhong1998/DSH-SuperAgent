/** Recognize one horizontal stroke from the same camera landmarks as vertical scrolling. */
export class HandTaskSwipe {
  constructor() { this.reset() }
  reset() { this.points = []; this.last = null; this.locked = false; this.quietSince = null }
  update(hand, time, side = '') {
    const palm = [0, 5, 9, 13, 17].map(i => hand?.[i])
    if (hand?.length !== 21 || palm.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) { this.reset(); return 0 }
    const x = palm.reduce((s, p) => s + p.x, 0) / 5, y = palm.reduce((s, p) => s + p.y, 0) / 5
    const last = this.last
    if (!last || last.side !== side || time <= last.time || time - last.time > 180 || Math.hypot(x - last.x, y - last.y) > .16) this.reset()
    const point = { x, y, time, side }; this.last = point
    if (this.locked) {
      if (Math.hypot(x - last.x, y - last.y) > .013) this.quietSince = null
      else this.quietSince ??= time
      if (this.quietSince === null || time - this.quietSince < 190) return 0
      this.locked = false; this.quietSince = null
    }
    this.points = this.points.filter(p => time - p.time <= 800); this.points.push(point)
    if (this.points.length < 3) return 0
    // Test each recent start so a short reverse movement cannot hide the intended stroke.
    for (let i = 0; i < this.points.length - 2; i++) {
      const start = this.points[i], dx = x - start.x
      if (time - start.time < 85 || Math.abs(dx) < .1 - 1e-6) continue
      const ys = this.points.slice(i).map(p => p.y)
      if (Math.abs(dx) < 1.8 * (Math.max(...ys) - Math.min(...ys))) continue
      this.locked = true; this.points = []
      // Camera x increases when the user moves to their left: reveal the next task.
      return Math.sign(dx)
    }
    return 0
  }
}
