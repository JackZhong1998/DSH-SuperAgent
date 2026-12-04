/** Desktop-owned local wake module integration, separate from the tide visual template. */
import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Install private wake IPC using packaged offline assets; models load on the first readiness request.
 * @param assertSender - Enforces the primary application main-frame caller.
 * @param onWake - Restores the already-running application after both local checks pass.
 * @returns A disposer that joins the model worker before it resolves.
 */
export async function installLocalWake(
  assertSender: (event: IpcMainInvokeEvent) => void,
  onWake: () => void,
): Promise<{ dispose(): Promise<void> }> {
  const appRoot = app.getAppPath().endsWith('.asar') ? `${app.getAppPath()}.unpacked` : app.getAppPath()
  const numberSetting = (name: string, fallback: number, minimum: number, maximum: number): number => {
    const raw = process.env[name]
    if (raw === undefined) return fallback
    const value = Number(raw)
    if (!Number.isFinite(value) || value < minimum || value > maximum) throw new Error(`Invalid ${name}`)
    return value
  }
  const module = await import(pathToFileURL(join(appRoot, 'voice', 'service.mjs')).href) as {
    installWakeDetection(options: {
      ipcMain: typeof ipcMain
      appRoot: string
      privateDirectory: string
      config: { speakerThreshold: number; verificationDeadlineMs: number }
      assertSender: typeof assertSender
      onWake: typeof onWake
    }): { dispose(): Promise<void> }
  }
  return module.installWakeDetection({ ipcMain, appRoot,
    privateDirectory: join(app.getPath('userData'), 'voice-wake'),
    config: {
      speakerThreshold: numberSetting('DSH_WAKE_SPEAKER_THRESHOLD', 0.65, 0.4, 0.95),
      verificationDeadlineMs: numberSetting('DSH_WAKE_VERIFY_DEADLINE_MS', 500, 100, 1000),
    }, assertSender, onWake })
}
