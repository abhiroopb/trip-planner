/**
 * Dropbox OAuth 2.0 client using PKCE (no app secret).
 *
 * Web: standard browser redirect to /oauth/dropbox/callback.
 * Capacitor (native): opens auth in a Chrome Custom Tab, listens for the
 * custom-scheme deep-link app.tripplanner://oauth/dropbox/callback.
 *
 * Tokens are persisted in localStorage for the prototype. Upgrade to
 * @capacitor-community/secure-storage for production.
 */
import { Capacitor } from '@capacitor/core'

const APP_KEY = import.meta.env.VITE_DROPBOX_APP_KEY as string | undefined
const REDIRECT_URI_OVERRIDE = import.meta.env.VITE_DROPBOX_REDIRECT_URI as string | undefined
export const NATIVE_DROPBOX_REDIRECT_URI = 'app.tripplanner://oauth/dropbox/callback'

function webRedirectUri(): string {
  return `${window.location.origin}/oauth/dropbox/callback`
}

export function dropboxConfigured(): boolean {
  return Boolean(APP_KEY)
}

export interface DropboxTokens {
  accessToken: string
  refreshToken?: string
  expiresAt: number // unix ms
  accountId?: string
}

const TOKEN_KEY = 'trip-planner-dropbox-tokens'
const PKCE_KEY = 'trip-planner-dropbox-pkce-verifier'
const STATE_KEY = 'trip-planner-dropbox-oauth-state'
export const DROPBOX_AUTH_CHANGED_EVENT = 'trip-planner-dropbox-auth-changed'

function notifyAuthChanged(): void {
  globalThis.dispatchEvent?.(new CustomEvent(DROPBOX_AUTH_CHANGED_EVENT))
}

export function loadTokens(): DropboxTokens | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY)
    if (!raw) return null
    return JSON.parse(raw) as DropboxTokens
  } catch {
    return null
  }
}

export function saveTokens(tokens: DropboxTokens): void {
  localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens))
  notifyAuthChanged()
}

export function clearTokens(): void {
  localStorage.removeItem(TOKEN_KEY)
  notifyAuthChanged()
}

export function isTokenFresh(tokens: DropboxTokens | null, marginMs = 60_000): boolean {
  return Boolean(tokens && tokens.expiresAt - marginMs > Date.now())
}

// ─── PKCE helpers ──────────────────────────────────────────────────────────

function randomString(len = 64): string {
  const bytes = new Uint8Array(len)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => ('0' + b.toString(16)).slice(-2)).join('').slice(0, len)
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

// ─── OAuth flow ────────────────────────────────────────────────────────────

export function dropboxRedirectUri(): string {
  if (REDIRECT_URI_OVERRIDE?.trim()) return REDIRECT_URI_OVERRIDE.trim()
  return Capacitor.isNativePlatform() ? NATIVE_DROPBOX_REDIRECT_URI : webRedirectUri()
}

/** Kick off the OAuth dance. Returns once the browser/Custom Tab is open. */
export async function beginAuth(): Promise<void> {
  if (!APP_KEY) throw new Error('VITE_DROPBOX_APP_KEY not set — register the app at dropbox.com/developers first')
  const verifier = randomString(96)
  const challenge = await sha256Base64Url(verifier)
  const state = randomString(32)
  localStorage.setItem(PKCE_KEY, verifier)
  localStorage.setItem(STATE_KEY, state)

  const url = new URL('https://www.dropbox.com/oauth2/authorize')
  url.searchParams.set('client_id', APP_KEY)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('redirect_uri', dropboxRedirectUri())
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('token_access_type', 'offline') // gives a refresh_token
  url.searchParams.set('state', state)

  if (Capacitor.isNativePlatform()) {
    const { Browser } = await import('@capacitor/browser')
    await Browser.open({ url: url.toString() })
  } else {
    window.location.href = url.toString()
  }
}

/**
 * Exchange an authorization code for an access + refresh token.
 * Call this from the OAuth callback page (web) or the deep-link handler
 * (native). Verifies the returned state matches what we stored.
 */
export async function exchangeCodeForTokens(code: string, returnedState: string): Promise<DropboxTokens> {
  if (!APP_KEY) throw new Error('VITE_DROPBOX_APP_KEY not set')
  const expectedState = localStorage.getItem(STATE_KEY)
  const verifier = localStorage.getItem(PKCE_KEY)
  if (!verifier) throw new Error('Missing PKCE verifier in storage')
  if (expectedState && returnedState && expectedState !== returnedState) {
    throw new Error('OAuth state mismatch — possible CSRF, aborting')
  }

  const body = new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    client_id: APP_KEY,
    code_verifier: verifier,
    redirect_uri: dropboxRedirectUri(),
  })
  const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!resp.ok) throw new Error(`Token exchange failed ${resp.status}: ${await resp.text()}`)
  const json = (await resp.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
    account_id?: string
  }
  const tokens: DropboxTokens = {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + json.expires_in * 1000,
    accountId: json.account_id,
  }
  saveTokens(tokens)
  localStorage.removeItem(PKCE_KEY)
  localStorage.removeItem(STATE_KEY)
  return tokens
}

/** Refresh an expired access token using the stored refresh token. */
export async function refreshAccessToken(): Promise<DropboxTokens | null> {
  if (!APP_KEY) return null
  const current = loadTokens()
  if (!current?.refreshToken) return null
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: current.refreshToken,
    client_id: APP_KEY,
  })
  const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!resp.ok) return null
  const json = (await resp.json()) as { access_token: string; expires_in: number }
  const next: DropboxTokens = {
    ...current,
    accessToken: json.access_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  }
  saveTokens(next)
  return next
}

/** Get a valid access token, refreshing if needed. Returns null if not signed in. */
export async function getAccessToken(): Promise<string | null> {
  let tokens = loadTokens()
  if (!tokens) return null
  if (!isTokenFresh(tokens)) tokens = await refreshAccessToken()
  return tokens?.accessToken ?? null
}

// ─── Dropbox REST wrappers ────────────────────────────────────────────────

async function rpc<T>(endpoint: string, body: unknown): Promise<T> {
  const token = await getAccessToken()
  if (!token) throw new Error('Not signed in to Dropbox')
  const resp = await fetch(`https://api.dropboxapi.com/2/${endpoint}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!resp.ok) throw new Error(`Dropbox ${endpoint} ${resp.status}: ${await resp.text()}`)
  return (await resp.json()) as T
}

export interface DropboxFile {
  '.tag': 'file' | 'folder' | 'deleted'
  id?: string
  name: string
  path_lower?: string
  path_display?: string
  rev?: string
  size?: number
  server_modified?: string
}

export interface ListFolderResult {
  entries: DropboxFile[]
  cursor: string
  has_more: boolean
}

export async function listFolder(path: string, recursive = true): Promise<ListFolderResult> {
  // Empty string = app folder root for App-folder-scoped apps.
  return rpc('files/list_folder', { path, recursive, include_deleted: false })
}

export async function listFolderContinue(cursor: string): Promise<ListFolderResult> {
  return rpc('files/list_folder/continue', { cursor })
}

/** Download a file. Returns the raw bytes. */
export async function downloadFile(path: string): Promise<ArrayBuffer> {
  const token = await getAccessToken()
  if (!token) throw new Error('Not signed in to Dropbox')
  const resp = await fetch('https://content.dropboxapi.com/2/files/download', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'Dropbox-API-Arg': JSON.stringify({ path }),
    },
  })
  if (!resp.ok) throw new Error(`Dropbox download ${resp.status}: ${await resp.text()}`)
  return await resp.arrayBuffer()
}

export interface DropboxAccount {
  account_id: string
  name?: { display_name?: string }
  email?: string
}

export async function getCurrentAccount(): Promise<DropboxAccount> {
  return rpc('users/get_current_account', null)
}
