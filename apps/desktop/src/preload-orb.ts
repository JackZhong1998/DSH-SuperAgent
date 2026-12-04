/** The floating window can read visual state and request a toggle, never access the microphone. */
import { contextBridge, ipcRenderer } from 'electron'
import { FLOATING_ORB_IPC, type FloatingOrbSnapshot } from './floating-orb-ipc.ts'
if (location.protocol === 'dsh-app:' && location.hostname === 'shell' && location.pathname === '/floating-orb.html' && process.isMainFrame) {
  contextBridge.exposeInMainWorld('dshFloatingOrb', {
    read: (): Promise<FloatingOrbSnapshot> => ipcRenderer.invoke(FLOATING_ORB_IPC.snapshot) as Promise<FloatingOrbSnapshot>,
    trigger: (): Promise<void> => ipcRenderer.invoke(FLOATING_ORB_IPC.trigger) as Promise<void>,
    subscribe(listener: (snapshot: FloatingOrbSnapshot) => void): () => void {
      const handle = (_event: Electron.IpcRendererEvent, snapshot: FloatingOrbSnapshot): void => { listener(snapshot) }
      ipcRenderer.on(FLOATING_ORB_IPC.changed, handle)
      return () => { ipcRenderer.off(FLOATING_ORB_IPC.changed, handle) }
    },
  })
}
