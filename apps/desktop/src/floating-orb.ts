/** A nonactivating status window. The retained primary document remains the only microphone owner. */
import { BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { FLOATING_ORB_IPC, parseFloatingOrbSnapshot, type FloatingOrbSnapshot } from './floating-orb-ipc.ts'

type OrbBounds = { x: number; y: number; width: number; height: number }

export function floatingOrbBounds(workArea: OrbBounds): OrbBounds {
  return { x: workArea.x + workArea.width - 100, y: workArea.y + 16, width: 84, height: 96 }
}
export class DesktopFloatingOrb {
  private window: BrowserWindow | undefined
  private primary: BrowserWindow | undefined
  private detachPrimary: (() => void) | undefined
  private ready = false
  private disposed = false
  private background = false
  private snapshot: FloatingOrbSnapshot = { channels: {}, recording: false, config: { glass: 'soft', eye: 'pill', color: 'white', material: 'pearl', amplitude: 1.8, softness: 1.2, preset: 'clear' } }
  private readonly onDisplay = (): void => { this.position() }
  constructor(private readonly options: {
    appRoot: string
    assertPrimary(event: IpcMainInvokeEvent): void
    enabled(): boolean
    open(): void
  }) {
    ipcMain.handle(FLOATING_ORB_IPC.publish, (event, value: unknown) => {
      options.assertPrimary(event)
      this.snapshot = parseFloatingOrbSnapshot(value)
      this.sendSnapshot()
    })
    ipcMain.handle(FLOATING_ORB_IPC.snapshot, (event) => { this.assertFloating(event); return this.snapshot })
    ipcMain.handle(FLOATING_ORB_IPC.trigger, (event) => {
      this.assertFloating(event)
      const owner = this.primary
      if (this.disposed || !this.background || owner === undefined || owner.isDestroyed()) throw new Error('orb: primary unavailable')
      if (this.snapshot.channels.voice?.phase === 'wait' || this.snapshot.channels.pipeline?.phase === 'wait') { options.open(); return }
      owner.webContents.send(FLOATING_ORB_IPC.command, this.snapshot.recording ? 'stop' : 'start')
    })
    screen.on('display-added', this.onDisplay)
    screen.on('display-removed', this.onDisplay)
    screen.on('display-metrics-changed', this.onDisplay)
  }
  bind(primary: BrowserWindow): void {
    this.detachPrimary?.()
    this.primary = primary
    const sync = (): void => { this.sync() }
    const loaded = (): void => { primary.webContents.send(FLOATING_ORB_IPC.visibility, this.background); this.sync() }
    primary.on('show', sync); primary.on('hide', sync); primary.on('minimize', sync); primary.on('restore', sync); primary.on('closed', sync)
    primary.webContents.on('did-finish-load', loaded)
    this.detachPrimary = () => {
      primary.removeListener('show', sync); primary.removeListener('hide', sync); primary.removeListener('minimize', sync); primary.removeListener('restore', sync); primary.removeListener('closed', sync)
      primary.webContents.removeListener('did-finish-load', loaded)
    }
    this.sync()
  }
  sync(): void {
    if (this.disposed) return
    const owner = this.primary
    const shouldShow = this.options.enabled() && owner !== undefined && !owner.isDestroyed() && (!owner.isVisible() || owner.isMinimized())
    if (this.background !== shouldShow) {
      this.background = shouldShow
      if (owner !== undefined && !owner.isDestroyed()) owner.webContents.send(FLOATING_ORB_IPC.visibility, shouldShow)
    }
    if (!shouldShow) { this.window?.hide(); return }
    const floating = this.window ?? this.create()
    if (this.ready && !floating.isDestroyed()) { this.position(); floating.showInactive() }
  }
  private create(): BrowserWindow {
    const window = new BrowserWindow({ width: 84, height: 96, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false, alwaysOnTop: true,
      webPreferences: { preload: join(this.options.appRoot, 'lib', 'preload-orb.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true } })
    this.window = window
    window.setAlwaysOnTop(true, 'floating')
    if (process.platform === 'darwin') window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const page = 'dsh-app://shell/floating-orb.html'
    window.webContents.on('will-navigate', (event, url) => { if (url !== page) event.preventDefault() })
    window.webContents.once('did-finish-load', () => { this.ready = true; this.sendSnapshot(); this.sync() })
    window.once('closed', () => { if (this.window === window) { this.window = undefined; this.ready = false } })
    void window.loadURL(page).catch((error: unknown) => { console.error('desktop floating orb: load failed', error); if (!window.isDestroyed()) window.destroy() })
    return window
  }
  private position(): void {
    if (this.window === undefined || this.window.isDestroyed()) return
    this.window.setBounds(floatingOrbBounds(screen.getPrimaryDisplay().workArea))
  }
  private sendSnapshot(): void {
    if (this.ready && this.window !== undefined && !this.window.isDestroyed()) {
      this.window.webContents.send(FLOATING_ORB_IPC.changed, this.snapshot)
    }
  }
  private assertFloating(event: IpcMainInvokeEvent): void {
    if (this.window === undefined || this.window.isDestroyed() || event.sender !== this.window.webContents || event.senderFrame !== this.window.webContents.mainFrame || event.senderFrame.url !== 'dsh-app://shell/floating-orb.html') throw new Error('orb: rejected sender')
  }
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.detachPrimary?.()
    screen.removeListener('display-added', this.onDisplay)
    screen.removeListener('display-removed', this.onDisplay)
    screen.removeListener('display-metrics-changed', this.onDisplay)
    for (const name of [FLOATING_ORB_IPC.publish, FLOATING_ORB_IPC.snapshot, FLOATING_ORB_IPC.trigger]) ipcMain.removeHandler(name)
    if (this.window !== undefined && !this.window.isDestroyed()) this.window.destroy()
    this.window = undefined
  }
}
