import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { withTideHome } from '../src/tide-home-document.ts'

const entry = '<html><head></head><body><div id="root"></div><script src="assets/app.js"></script></body></html>'

async function template(): Promise<string> {
  return readFile(new URL('../renderer/tide-home.html', import.meta.url), 'utf8')
}

describe('desktop tide landing', () => {
  it('starts in chat without replacing the application entry', async () => {
    const html = withTideHome(entry, await template(), 'zh')
    expect(html).toContain('<body data-tide-locale="zh">')
    expect(html).toContain('<div id="root"></div>')
    expect(html).toContain('assets/app.js')
    expect(html).toContain('切换到对话')
    expect(html).toContain('background: var(--tide-paper)')
    expect(html).not.toContain('--tide-zenith')
  })

  it.each(['en', 'fr'])('uses English landing copy for %s', async (locale) => {
    const html = withTideHome(entry, await template(), locale)
    expect(html).toContain('Switch to chat')
    expect(html).toContain('aria-label="Meeting"')
    expect(html).not.toContain('切换到对话')
  })

  it('rejects a packaged template with missing composition sections', () => {
    expect(() => withTideHome(entry, '', 'zh')).toThrow('incomplete')
  })
})
