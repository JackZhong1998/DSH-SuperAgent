/** Microphone and opt-in camera access belong only to the primary application frame. */
import { systemPreferences, type Session, type WebContents } from 'electron'

function applicationFrame(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'dsh-app:' && parsed.hostname === 'app'
  } catch (_error) { return false /* Invalid frame URLs cannot request media access. */ }
}

/**
 * Handle microphone and camera requests from the owned application window; other permissions retain Electron's defaults.
 * @param session - Application's browser session.
 * @param primary - Current primary window contents, absent while no window is open.
 */
export function installMicrophonePermissions(session: Pick<Session, 'setPermissionCheckHandler' | 'setPermissionRequestHandler'>, primary: () => WebContents | undefined): void {
  session.setPermissionCheckHandler((contents, permission, origin, details) => {
    if (permission !== 'media') return true
    if (contents == null || contents !== primary() || !details.isMainFrame || !applicationFrame(origin)) return false
    const device = details.mediaType === 'audio' ? 'microphone' : details.mediaType === 'video' ? 'camera' : undefined
    return device !== undefined && (process.platform !== 'darwin' || systemPreferences.getMediaAccessStatus(device) === 'granted')
  })
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission !== 'media') { callback(true); return }
    const allowed = contents === primary() && details.isMainFrame && applicationFrame(details.requestingUrl)
      && 'mediaTypes' in details && details.mediaTypes.length === 1
    if (!allowed || !('mediaTypes' in details)) { callback(false); return }
    const device = details.mediaTypes[0] === 'audio' ? 'microphone' : details.mediaTypes[0] === 'video' ? 'camera' : undefined
    if (device === undefined) { callback(false); return }
    if (process.platform !== 'darwin') { callback(true); return }
    void systemPreferences.askForMediaAccess(device).then(callback, () => { callback(false) })
  })
}
