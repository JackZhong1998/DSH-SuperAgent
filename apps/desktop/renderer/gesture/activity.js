/** Pace local inference; acquiring a hand never counts as an action. */
export class HandActivity {
  constructor() { this.reset() }
  reset() { this.mode = 'standby'; this.lastInference = -Infinity; this.appearedAt = null; this.missingAt = null; this.frames = 0 }
  shouldInfer(time) {
    const interval = this.mode === 'standby' ? 333 : 42
    if (time - this.lastInference < interval) return false
    this.lastInference = time
    return true
  }
  observe(present, time) {
    if (!present) {
      if (this.mode !== 'active') { this.frames = 0; this.appearedAt = null }
      this.missingAt ??= time
      if (time - this.missingAt >= 600) { this.mode = 'standby'; this.appearedAt = null; this.frames = 0 }
      return false
    }
    const continuous = this.mode === 'active' && (this.missingAt === null || time - this.missingAt < 180)
    this.missingAt = null
    if (continuous) return true
    if (this.mode === 'active' || this.appearedAt === null) { this.appearedAt = time; this.mode = 'arming'; this.frames = 0 }
    this.frames++
    if (time - this.appearedAt < 300 || this.frames < 5) return false
    this.mode = 'active'
    return true
  }
}

/** Local preference only; denied storage never prevents turning the camera off. */
export class GesturePreference {
  constructor(window) { this.window = window; this.key = 'tide.hand-detection.enabled.v1' }
  read() {
    try { return this.window.localStorage.getItem(this.key) === 'true' }
    catch (_error) { return false /* An unavailable preference store defaults to opt-out. */ }
  }
  write(enabled) {
    try { this.window.localStorage.setItem(this.key, String(enabled)); return true }
    catch (_error) { return false /* Camera state still changes; the UI reports that it cannot be remembered. */ }
  }
}
