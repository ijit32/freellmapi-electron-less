// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nProvider } from '@/i18n'
import { UpdatesDialog } from './updates-dialog'

let root: Root
let container: HTMLDivElement
let updateResponse: Response
let fetchMock: ReturnType<typeof vi.fn<(url: string) => Promise<Response>>>

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  updateResponse = Response.json({ installation: 'source', status: 'available', version: '0.16.37' })
  fetchMock = vi.fn(async (url) => {
    if (url === '/api/update/check' || url === '/api/update/check?force=1') return updateResponse
    if (url === '/api/settings/version') return Response.json({ version: '0.16.37' })
    if (url === '/api/settings/update-check') return Response.json({ enabled: true })
    throw new Error(`Unexpected request to ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function render() {
  await act(async () => {
    root.render(<I18nProvider initialLocale="en"><UpdatesDialog open onOpenChange={() => {}} /></I18nProvider>)
  })
}

describe('update checks', () => {
  it('checks the server and links to releases when an update is available', async () => {
    await render()
    expect(fetchMock).toHaveBeenCalledWith('/api/update/check', expect.any(Object))
    expect(document.body.textContent).toContain('Update available')
    expect(document.querySelector('a[href="https://github.com/tashfeenahmed/freellmapi/releases/latest"]')).not.toBeNull()
    expect(document.body.textContent).not.toContain('Checking…')
  })

  it('offers a retry when the server update check fails', async () => {
    updateResponse = Response.json({ error: { message: 'GitHub unavailable' } }, { status: 502 })
    await render()
    expect(document.body.textContent).toContain('Could not check for updates.')
    const retry = [...document.querySelectorAll('button')].find(button => button.textContent === 'Try again')
    expect(retry).toBeDefined()

    updateResponse = Response.json({ installation: 'source', status: 'current', version: '0.16.37' })
    await act(async () => { retry?.click() })
    expect(fetchMock).toHaveBeenLastCalledWith('/api/update/check?force=1', expect.any(Object))
    expect(document.body.textContent).toContain('Up to date')
  })

  it('keeps the custom build message for source checkouts when status is unknown', async () => {
    updateResponse = Response.json({ installation: 'source', status: 'unknown', localSha: '1234567', version: '0.16.56' })
    await render()
    expect(document.body.textContent).toContain('This custom build cannot be compared with official main.')
  })

  it('shows the checking state while retrying', async () => {
    updateResponse = Response.json({ error: { message: 'GitHub unavailable' } }, { status: 502 })
    await render()

    let resolveRetry!: (res: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveRetry = resolve }))

    const retryBtn = [...document.querySelectorAll('button')].find(button => button.textContent === 'Try again')
    expect(retryBtn).toBeDefined()

    await act(async () => {
      retryBtn!.click()
    })

    expect(document.querySelector('svg.animate-spin')).not.toBeNull()
    expect(document.body.textContent).not.toContain('Could not check for updates.')
    expect([...document.querySelectorAll('button')].some(button => button.textContent === 'Try again')).toBe(false)

    await act(async () => {
      resolveRetry(Response.json({ installation: 'source', status: 'current', version: '0.16.56' }))
    })

    expect(document.body.textContent).toContain('Up to date')
  })
})

describe('FREELLMAPI_UPDATE_CHECK=off (#2385)', () => {
  it('says the server turned checks off and locks the automatic check switch', async () => {
    updateResponse = Response.json({ installation: 'unknown', status: 'disabled', localSha: null, version: null })
    await render()
    expect(document.body.textContent).toContain('Update checks are off')
    expect(document.body.textContent).toContain('FREELLMAPI_UPDATE_CHECK=off')
    expect(document.body.textContent).not.toContain('does not include commit information')
    const toggle = document.querySelector<HTMLElement>('[data-slot="switch"]')
    expect(toggle).not.toBeNull()
    expect(toggle!.hasAttribute('data-disabled')).toBe(true)
    expect(toggle!.getAttribute('aria-checked')).toBe('false')
    expect(document.body.textContent).toContain('Turned off by the server setting.')
  })
})
