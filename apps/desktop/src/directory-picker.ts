/** Window-owned workspace and Tide selection dialogs for the local Desktop renderer. */

import { app, dialog, nativeImage, ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron'
import { randomUUID } from 'node:crypto'
import { isAbsolute, join } from 'node:path'
import { access, constants, mkdir, writeFile, stat } from 'node:fs/promises'
import { DESKTOP_IPC, assertDesktopSender } from './ipc.ts'

/**
 * Install the application-lifetime directory picker IPC handler.
 * @param getWindow - Current local application window; shell pages and subframes cannot open dialogs.
 */
export function installDesktopDirectoryPicker(getWindow: () => BrowserWindow | undefined): void {
  const pending = new WeakMap<BrowserWindow, Promise<string | null>>()
  const pendingItems = new WeakMap<BrowserWindow, Promise<readonly { path: string; directory: boolean }[]>>()
  function owner(event: IpcMainInvokeEvent): BrowserWindow {
    const window = getWindow()
    if (window === undefined || window.isDestroyed() || event.sender !== window.webContents
      || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('dsh desktop: rejected directory picker from an unowned renderer')
    }
    assertDesktopSender(event, ['app'])
    return window
  }
  function show(window: BrowserWindow, properties: NonNullable<OpenDialogOptions['properties']>): Promise<Electron.OpenDialogReturnValue> {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    return dialog.showOpenDialog(window, { properties })
  }
  ipcMain.handle(DESKTOP_IPC.directoryPick, async (event) => {
    const window = owner(event)
    const existing = pending.get(window)
    if (existing !== undefined) return existing
    if (pendingItems.has(window)) return null
    const result = show(window, ['openDirectory', 'createDirectory']).then(
      ({ canceled, filePaths }) => window.isDestroyed() || canceled ? null : filePaths[0] ?? null,
    ).finally(() => { pending.delete(window) })
    pending.set(window, result)
    return result
  })
  ipcMain.handle(DESKTOP_IPC.tideMaterial, async (event, value: unknown) => {
    owner(event)
    if (typeof value === 'string' && isAbsolute(value)) {
      const info = await stat(value)
      if (!info.isDirectory() && !info.isFile()) throw new Error('Unsupported item')
      await access(value, constants.R_OK)
      let thumbnail: string | undefined
      if (process.platform === 'darwin' && info.isFile() && /\.(png|jpe?g|webp|heic|mp4|mov|m4v)$/iu.test(value)) {
        try {
          const preview = await nativeImage.createThumbnailFromPath(value, { width: 72, height: 72 })
          thumbnail = preview.toDataURL()
        } catch { /* A missing preview does not invalidate a readable file. */ }
      }
      return { path: value, directory: info.isDirectory(), thumbnail }
    }
    if (!(value instanceof Uint8Array) || value.byteLength > 24 * 1024 * 1024) throw new Error('Invalid image')
    const image = nativeImage.createFromBuffer(Buffer.from(value))
    if (image.isEmpty()) throw new Error('Unreadable image')
    const root = join(app.getPath('userData'), 'tide-images')
    await mkdir(root, { recursive: true, mode: 0o700 })
    const path = join(root, randomUUID() + '.png')
    await writeFile(path, image.toPNG(), { flag: 'wx', mode: 0o600 })
    return { path, directory: false, thumbnail: image.resize({ width: 72, height: 72 }).toDataURL() }
  })
  ipcMain.handle(DESKTOP_IPC.tideItemsPick, async (event) => {
    const window = owner(event)
    const existing = pendingItems.get(window)
    if (existing !== undefined) return existing
    if (pending.has(window)) return []
    const properties: OpenDialogOptions['properties'] = ['openFile', 'multiSelections']
    if (process.platform === 'darwin') properties.push('openDirectory')
    const result = show(window, properties).then(async ({ canceled, filePaths }) => {
      if (canceled || window.isDestroyed()) return []
      const items = await Promise.all(filePaths.map(async path => ({ path, directory: (await stat(path)).isDirectory() })))
      return window.isDestroyed() ? [] : items
    }).finally(() => { pendingItems.delete(window) })
    pendingItems.set(window, result)
    return result
  })
}
