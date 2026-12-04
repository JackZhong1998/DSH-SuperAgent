class TidePcmProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.chunks = []; this.count = 0; this.block = Math.round(sampleRate * 0.04) }
  process(inputs) {
    const channels = inputs[0]
    if (!channels?.length) return true
    const mono = new Float32Array(channels[0].length)
    for (const channel of channels) for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / channels.length
    this.chunks.push(mono); this.count += mono.length
    if (this.count >= this.block) {
      const samples = new Float32Array(this.count)
      let offset = 0
      for (const chunk of this.chunks) { samples.set(chunk, offset); offset += chunk.length }
      this.port.postMessage(samples, [samples.buffer])
      this.chunks = []; this.count = 0
    }
    return true
  }
}
registerProcessor('tide-pcm', TidePcmProcessor)
