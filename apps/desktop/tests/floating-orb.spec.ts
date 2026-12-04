import { EventEmitter } from 'node:events'
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FLOATING_ORB_IPC, parseFloatingOrbSnapshot } from '../src/floating-orb-ipc.ts'
import { DesktopFloatingOrb, floatingOrbBounds } from '../src/floating-orb.ts'

type Handler = (event: object, value?: unknown) => unknown
interface OrbWindow {
  options: BrowserWindowConstructorOptions
  destroyed: boolean
  webContents: { mainFrame: { url: string } }
  showInactive(): void
  hide(): void
}

const mock = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  windows: [] as OrbWindow[],
  screen: {
    on: vi.fn(),
    removeListener: vi.fn(),
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 24, width: 1440, height: 876 } }),
  },
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    ipcMain: {
      handle: (name: string, fn: Handler) => mock.handlers.set(name, fn),
      removeHandler: (name: string) => mock.handlers.delete(name),
    },
    screen: mock.screen,
    BrowserWindow: class extends EventEmitter implements OrbWindow {
      visible = false
      destroyed = false
      webContents = Object.assign(new EventEmitter(), {
        mainFrame: { url: 'dsh-app://shell/floating-orb.html' }, send: vi.fn(), setWindowOpenHandler: vi.fn(),
      })
      showInactive = vi.fn(() => { this.visible = true })
      hide = vi.fn(() => { this.visible = false })
      setAlwaysOnTop = vi.fn()
      setVisibleOnAllWorkspaces = vi.fn()
      setBounds = vi.fn()
      constructor(readonly options: BrowserWindowConstructorOptions) {
        super()
        mock.windows.push(this)
      }
      isDestroyed() { return this.destroyed }
      loadURL() {
        this.webContents.emit('did-finish-load')
        return Promise.resolve()
      }
      destroy() {
        this.destroyed = true
        this.emit('closed')
      }
    },
  }
})

class Primary extends EventEmitter {
  visible = true
  minimized = false
  webContents = Object.assign(new EventEmitter(), { send: vi.fn() })
  isDestroyed() { return false }
  isVisible() { return this.visible }
  isMinimized() { return this.minimized }
}

const valid = {
  channels: { voice: { phase: 'idle', message: '' } },
  config: { glass: 'soft', eye: 'pill', color: 'blue', material: 'satin', amplitude: 1.8, softness: 1.2, preset: 'scholar' },
  recording: false,
}

function setup() {
  const owner = new Primary()
  const open = vi.fn()
  const orb = new DesktopFloatingOrb({ appRoot: '/app', assertPrimary: () => {}, enabled: () => true, open })
  orb.bind(owner as Primary & BrowserWindow)
  return { owner, open, orb }
}

function invoke(channel: string, event: object, value?: unknown) {
  const fn = mock.handlers.get(channel)
  if (!fn) throw new Error(`Missing handler: ${channel}`)
  return fn(event, value)
}

function floating() {
  const window = mock.windows[0]
  if (!window) throw new Error('No floating window')
  return { window, event: { sender: window.webContents, senderFrame: window.webContents.mainFrame } }
}

beforeEach(() => { mock.handlers.clear(); mock.windows.length = 0 })

describe('desktop floating orb', () => {
  it('appears only when the owned primary is hidden, toggles capture without opening it, hides on show and cleans up', () => {
    const { owner, open, orb } = setup()
    expect(mock.windows).toHaveLength(0)
    owner.visible = false
    owner.emit('hide')
    const { window, event } = floating()
    orb.sync()
    expect(window.showInactive).toHaveBeenCalled()
    expect(window.options.webPreferences?.nodeIntegration).toBe(false)
    expect(window.options.focusable).toBe(false)
    invoke(FLOATING_ORB_IPC.trigger, event)
    expect(owner.webContents.send).toHaveBeenCalledWith(FLOATING_ORB_IPC.command, 'start')
    expect(open).not.toHaveBeenCalled()
    owner.visible = true
    owner.emit('show')
    expect(window.hide).toHaveBeenCalled()
    expect(() => invoke(FLOATING_ORB_IPC.trigger, event)).toThrow()
    orb.dispose()
    expect(window.destroyed).toBe(true)
    expect(mock.handlers.size).toBe(0)
  })

  it('minimized primary shows the orb; restore hides it; waiting opens the real error surface', () => {
    const { owner, open, orb } = setup()
    owner.minimized = true
    owner.emit('minimize')
    const { window, event } = floating()
    invoke(FLOATING_ORB_IPC.publish, {}, { ...valid, channels: { voice: { phase: 'wait', message: 'Retry' } } })
    invoke(FLOATING_ORB_IPC.trigger, event)
    expect(open).toHaveBeenCalledOnce()
    owner.minimized = false
    owner.emit('restore')
    expect(window.hide).toHaveBeenCalled()
    orb.dispose()
  })

  it('positions in the work area and rejects malformed state or an unrelated caller', () => {
    expect(floatingOrbBounds({ x: 100, y: 20, width: 1000, height: 700 })).toEqual({ x: 1000, y: 36, width: 84, height: 96 })
    expect(parseFloatingOrbSnapshot({ ...valid, config: { ...valid.config, color: 'white', preset: 'clear' } }).config.color).toBe('white')
    expect(parseFloatingOrbSnapshot(valid)).toEqual(valid)
    expect(() => parseFloatingOrbSnapshot({ ...valid, config: { ...valid.config, softness: 50 } })).toThrow()
    expect(() => parseFloatingOrbSnapshot({ ...valid, channels: { secret: { phase: 'idle', message: '' } } })).toThrow()
    const orb = new DesktopFloatingOrb({ appRoot: '/app', assertPrimary: () => {}, enabled: () => true, open: () => {} })
    expect(() => invoke(FLOATING_ORB_IPC.trigger, { sender: {}, senderFrame: {} })).toThrow()
    orb.dispose()
  })
})
