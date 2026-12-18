import { BrowserWindow } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'

/** Render only a generated view in an isolated, scriptless window. Never capture the user's screen. */
export async function captureTideView(markup: unknown): Promise<string> {
  if (typeof markup !== 'string' || !markup.length || markup.length > 180000 || /<(?:meta|script|link|iframe|object|embed|base)\b/i.test(markup)) {
    throw new Error('invalid_tide_preview')
  }
  const preview = new BrowserWindow({
    show: false, width: 720, height: 1040, useContentSize: true, skipTaskbar: true,
    webPreferences: { javascript: false, sandbox: true, nodeIntegration: false, contextIsolation: true,
      partition: 'tide-review', backgroundThrottling: false, offscreen: true },
  })
  const timer = setTimeout(() => { if (!preview.isDestroyed()) preview.destroy() }, 15000)
  try {
    preview.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    preview.webContents.on('will-navigate', event => { event.preventDefault() })
    const page = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' + markup
    await preview.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page))
    // An offscreen window can initially provide an all-white frame before the first paint.
    for (let attempt = 0; attempt < 8; attempt++) {
      const image = await preview.webContents.capturePage()
      if (!image.isEmpty()) {
        const pixels = image.resize({ width: 160 }).toBitmap()
        let low = 255, high = 0
        for (let i = 0; i < pixels.length; i += 4) {
          const value = pixels.readUInt8(i)
          low = Math.min(low, value)
          high = Math.max(high, value)
        }
        if (high - low > 32) return image.resize({ width: 720 }).toJPEG(86).toString('base64')
      }
      await delay(80)
    }
    throw new Error('empty_tide_preview')
  } finally {
    clearTimeout(timer)
    if (!preview.isDestroyed()) preview.destroy()
  }
}
