import { afterEach, describe, expect, it, vi } from 'vitest'

describe('PDF opening behavior', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
    vi.unstubAllGlobals()
  })

  it('does not send app-relative offline-doc paths to Android browser tabs', async () => {
    vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    const { openDocument } = await import('./pdfOpen')

    await expect(openDocument('/offline-docs/missing.pdf')).rejects.toThrow('not bundled in the APK')
  })

  it('keeps web behavior as a normal new-tab open', async () => {
    vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }))
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { openDocument } = await import('./pdfOpen')

    await openDocument('/offline-docs/example.pdf')

    expect(open).toHaveBeenCalledWith('/offline-docs/example.pdf', '_blank', 'noopener,noreferrer')
  })
})
