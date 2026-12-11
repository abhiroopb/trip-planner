import { describe, expect, it } from 'vitest'
import { dropboxRedirectUri, NATIVE_DROPBOX_REDIRECT_URI } from './dropboxClient'

describe('Dropbox OAuth configuration', () => {
  it('uses the Android deep-link callback that Dropbox must register exactly', () => {
    expect(NATIVE_DROPBOX_REDIRECT_URI).toBe('app.tripplanner://oauth/dropbox/callback')
  })

  it('uses the web callback path outside native Capacitor', () => {
    expect(dropboxRedirectUri()).toBe(`${window.location.origin}/oauth/dropbox/callback`)
  })
})
