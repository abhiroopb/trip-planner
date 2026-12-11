import { GoogleAuth, type Authentication, type SignInOptions } from '@southdevs/capacitor-google-auth'
import type { UserSession } from '../types'

export const androidPackageName = 'app.tripplanner'
export const debugSigningSha1 = 'the SHA-1 of the key that signs your build'
export const googleSheetsScope = 'https://www.googleapis.com/auth/spreadsheets'
export const googleDriveMetadataScope = 'https://www.googleapis.com/auth/drive.metadata.readonly'
const defaultScopes = ['profile', 'email', googleSheetsScope, googleDriveMetadataScope]

export interface NativeGoogleConfig {
  androidClientId?: string
  webClientId?: string
}

function envValue(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

export function getNativeGoogleConfig(): NativeGoogleConfig {
  const webClientId = envValue(import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined) ?? envValue(import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID as string | undefined)
  return {
    androidClientId: envValue(import.meta.env.VITE_GOOGLE_ANDROID_CLIENT_ID as string | undefined),
    webClientId,
  }
}

export function isNativeGoogleConfigured(config = getNativeGoogleConfig()) {
  return Boolean(config.androidClientId || config.webClientId)
}

export function getNativeGoogleClientId(config = getNativeGoogleConfig()) {
  return config.webClientId
}

export function getGoogleOAuthSetupMessage(config = getNativeGoogleConfig()) {
  if (config.androidClientId && !config.webClientId) return `Native Google sign-in is configured for Android access-token sync. Confirm the Android OAuth client uses package ${androidPackageName}, SHA-1 ${debugSigningSha1}, and allows the Sheets/Drive scopes.`
  if (!config.androidClientId) return `Google sign-in has a Web client ID configured. Also create an Android OAuth client for package ${androidPackageName} and SHA-1 ${debugSigningSha1}.`
  return 'Native Google sign-in is configured for private Google Sheets sync.'
}

export async function signInWithGoogle(config = getNativeGoogleConfig()): Promise<UserSession> {
  const clientId = getNativeGoogleClientId(config)
  if (!isNativeGoogleConfigured(config)) throw new Error('Google native sign-in is not configured. Set VITE_GOOGLE_ANDROID_CLIENT_ID or VITE_GOOGLE_WEB_CLIENT_ID, and create an Android OAuth client for the app package/SHA-1.')

  const options: SignInOptions = {
    scopes: defaultScopes,
    grantOfflineAccess: false,
  }
  if (clientId) {
    options.clientId = clientId
    options.serverClientId = clientId
  } else {
    // Override the plugin's placeholder resource fallback ("Your Web Client
    // Key") so Android-only access-token sync does not request an ID token for
    // a bogus client ID.
    options.clientId = ''
  }

  await GoogleAuth.initialize(options)

  const user = await GoogleAuth.signIn(options)
  return sessionFromAuthentication(user.authentication, user.email)
}

export async function refreshGoogleSession(): Promise<UserSession | null> {
  try {
    const authentication = await GoogleAuth.refresh()
    if (!authentication.accessToken) return null
    return sessionFromAuthentication(authentication)
  } catch {
    return null
  }
}

export async function signOutGoogle() {
  await GoogleAuth.signOut()
}

export function isSessionValid(session?: UserSession | null): session is UserSession {
  if (!session) return false
  return new Date(session.expiresAt).valueOf() > Date.now() + 60_000
}

function sessionFromAuthentication(authentication: Authentication, email?: string): UserSession {
  return {
    accessToken: authentication.accessToken,
    expiresAt: new Date(Date.now() + 55 * 60 * 1000).toISOString(),
    scope: defaultScopes.join(' '),
    email,
  }
}
