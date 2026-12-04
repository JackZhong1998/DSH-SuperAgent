/** Renderer-independent PCM, resampling, buffering and WAV encoding. */
export class Resampler {
  constructor(rate) { this.rate = rate; this.source = []; this.position = 0 }
  push(input) {
    this.source.push(...input)
    const output = []
    const step = this.rate / 16000
    while (this.position + 1 < this.source.length) {
      const i = Math.floor(this.position), fraction = this.position - i
      output.push(this.source[i] * (1 - fraction) + this.source[i + 1] * fraction)
      this.position += step
    }
    const consumed = Math.min(Math.floor(this.position), this.source.length)
    this.source.splice(0, consumed)
    this.position -= consumed
    return output
  }
}
export function pcmWav(samples) {
  const bytes = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(bytes)
  const text = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)) }
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE')
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, v < 0 ? v * 32768 : v * 32767, true)
  }
  return bytes
}
export class CaptureRing {
  constructor() { this.buffer = new Float32Array(16000 * 12); this.total = 0 }
  append(samples) { for (const v of samples) this.buffer[this.total++ % this.buffer.length] = v }
  slice(start) {
    const begin = Math.max(start, this.total - this.buffer.length, 0)
    const samples = new Float32Array(this.total - begin)
    for (let i = begin; i < this.total; i++) samples[i - begin] = this.buffer[i % this.buffer.length]
    return samples
  }
}
