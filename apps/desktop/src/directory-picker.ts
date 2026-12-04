/** Window-owned workspace and Tide selection dialogs for the local Desktop renderer. */

import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron'
import { stat } from 'node:fs/promises'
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
