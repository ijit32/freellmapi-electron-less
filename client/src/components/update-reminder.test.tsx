// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nProvider } from '@/i18n'
import { UpdateReminder } from './update-reminder'

let root: Root
let container: HTMLDivElement
let fetchMock: ReturnType<typeof vi.fn<(url: string) => Promise<Response>>>

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

beforeEach(() => {
  window.localStorage.clear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  fetchMock = vi.fn(async (url) => {
    if (url === '/api/settings/version') return Response.json({ version: '0.16.38' })
    if (url === '/api/update/release') {
      return Response.json({ tagName: 'v0.16.60', body: null, htmlUrl: 'https://example.test', publishedAt: null })
    }
    throw new Error(`Unexpected request to ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function flush() {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

async function render() {
  await act(async () => {
    root.render(<I18nProvider initialLocale="en"><UpdateReminder /></I18nProvider>)
  })
  await flush()
}

describe('UpdateReminder', () => {
  it('shows the pill when a newer release exists', async () => {
    await render()
    expect(fetchMock).toHaveBeenCalledWith('/api/update/release', expect.any(Object))
    expect(document.body.textContent).toContain('v0.16.60')
  })

  it('stays hidden when the server version is unavailable', async () => {
    fetchMock.mockImplementation(async (url) => {
      if (url === '/api/settings/version') return Response.json({ version: null })
      throw new Error(`Unexpected request to ${url}`)
    })
    await render()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/update/release', expect.any(Object))
    expect(document.body.textContent).not.toContain('v0.16.60')
  })
})
