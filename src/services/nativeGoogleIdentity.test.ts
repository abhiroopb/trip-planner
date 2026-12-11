import { describe, expect, it } from 'vitest'
import { androidPackageName, debugSigningSha1, getGoogleOAuthSetupMessage, getNativeGoogleClientId, isNativeGoogleConfigured, isSessionValid, googleDriveMetadataScope, googleSheetsScope } from './nativeGoogleIdentity'

describe('native Google identity helpers', () => {
  it('allows Android-only access-token sync and optional web client ID tokens', () => {
    expect(isNativeGoogleConfigured({})).toBe(false)
    expect(isNativeGoogleConfigured({ androidClientId: 'android-client.apps.googleusercontent.com' })).toBe(true)
    expect(isNativeGoogleConfigured({ webClientId: 'web-client.apps.googleusercontent.com' })).toBe(true)
  })

  it('prefers the web client ID for the Android native sign-in request', () => {
    expect(getNativeGoogleClientId({ androidClientId: 'android-client.apps.googleusercontent.com', webClientId: 'web-client.apps.googleusercontent.com' })).toBe('web-client.apps.googleusercontent.com')
  })

  it('surfaces repeatable OAuth setup details', () => {
    expect(androidPackageName).toBe('app.tripplanner')
    expect(debugSigningSha1).toMatch(/SHA-1/)
    expect(getGoogleOAuthSetupMessage({ androidClientId: 'android-client.apps.googleusercontent.com' })).toContain(androidPackageName)
  })

  it('keeps the Sheets and Drive metadata scopes explicit for consent review', () => {
    expect(googleSheetsScope).toBe('https://www.googleapis.com/auth/spreadsheets')
    expect(googleDriveMetadataScope).toBe('https://www.googleapis.com/auth/drive.metadata.readonly')
  })

  it('treats expired tokens as invalid', () => {
    expect(isSessionValid({ accessToken: 'token', expiresAt: new Date(Date.now() - 1_000).toISOString(), scope: googleSheetsScope })).toBe(false)
    expect(isSessionValid({ accessToken: 'token', expiresAt: new Date(Date.now() + 120_000).toISOString(), scope: googleSheetsScope })).toBe(true)
  })
})
