/** Private, bounded appearance/status relay. Audio and credentials never enter the floating window. */
export const FLOATING_ORB_IPC = {
  publish: 'dsh-desktop:orb-publish', snapshot: 'dsh-desktop:orb-snapshot',
  changed: 'dsh-desktop:orb-changed', trigger: 'dsh-desktop:orb-trigger',
  command: 'dsh-desktop:orb-command', visibility: 'dsh-desktop:orb-visibility',
} as const
export interface FloatingOrbSnapshot {
  readonly channels: Readonly<Record<string, { readonly phase: string; readonly message: string }>>
  readonly config: {
    readonly glass: string
    readonly eye: string
    readonly color: string
    readonly material: string
    readonly amplitude: number
    readonly softness: number
    readonly preset: string
  }
  readonly recording: boolean
}
/** Validate the renderer wire without forwarding arbitrary fields or recording content. */
export function parseFloatingOrbSnapshot(value: unknown): FloatingOrbSnapshot {
  if (typeof value !== 'object' || value === null || !('config' in value) || !('channels' in value) || !('recording' in value)) throw new Error('orb: invalid snapshot')
  const c = value.config
  if (typeof c !== 'object' || c === null) throw new Error('orb: invalid appearance')
  const field = (key: string, accepted: readonly string[]): string => {
    if (!(key in c)) throw new Error('orb: missing appearance')
    const v: unknown = Reflect.get(c, key)
    if (typeof v !== 'string' || !accepted.includes(v)) throw new Error('orb: invalid appearance')
    return v
  }
  const number = (key: string, min: number, max: number): number => {
    const v: unknown = Reflect.get(c, key)
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new Error('orb: invalid appearance')
    return v
  }
  const config = { glass: field('glass', ['soft', 'round', 'rimless', 'none']), eye: field('eye', ['pill', 'dot', 'smile', 'pupil']), color: field('color', ['blue', 'lilac', 'aqua', 'mist', 'white']), material: field('material', ['matte', 'satin', 'pearl']), amplitude: number('amplitude', .8, 2.8), softness: number('softness', .3, 2.8), preset: field('preset', ['scholar', 'observer', 'friend', 'curious', 'clear', 'custom']) }
  if (typeof value.channels !== 'object' || value.channels === null || Array.isArray(value.channels) || typeof value.recording !== 'boolean') throw new Error('orb: invalid status')
  const channels: Record<string, { phase: string; message: string }> = {}
  for (const [key, channel] of Object.entries(value.channels)) {
    if (!['voice', 'pipeline', 'composer'].includes(key) || typeof channel !== 'object' || channel === null || !('phase' in channel) || !('message' in channel)
      || typeof channel.phase !== 'string' || !['idle', 'listen', 'asr', 'summary', 'prepare', 'wait'].includes(channel.phase) || typeof channel.message !== 'string' || channel.message.length > 1000) throw new Error('orb: invalid status')
    channels[key] = { phase: channel.phase, message: channel.message }
  }
  return { channels, config, recording: value.recording }
}
