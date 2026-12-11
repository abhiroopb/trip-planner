import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DropboxSettings } from './DropboxSettings'
import { listFolderChildren, syncFolder } from '../services/dropboxSync'

const dropboxMockState = vi.hoisted(() => ({
  eventName: 'trip-planner-dropbox-auth-changed',
  tokens: null as { accessToken: string; expiresAt: number } | null,
  account: {
    account_id: 'dbid:test',
    name: { display_name: 'Test Traveler' },
    email: 'traveler@example.com',
  },
}))

vi.mock('../services/dropboxClient', () => ({
  beginAuth: vi.fn(),
  clearTokens: vi.fn(() => {
    dropboxMockState.tokens = null
    window.dispatchEvent(new CustomEvent(dropboxMockState.eventName))
  }),
  DROPBOX_AUTH_CHANGED_EVENT: dropboxMockState.eventName,
  dropboxConfigured: vi.fn(() => true),
  getCurrentAccount: vi.fn(async () => dropboxMockState.account),
  loadTokens: vi.fn(() => dropboxMockState.tokens),
}))

vi.mock('../services/dropboxSync', () => ({
  addPinnedPath: vi.fn(),
  clearIndex: vi.fn(),
  friendlyDropboxFolderError: vi.fn((err: unknown, path = '') => `${path}: ${err instanceof Error ? err.message : String(err)}`),
  listFolderChildren: vi.fn(async () => []),
  listIndexedFiles: vi.fn(() => []),
  listPinnedPaths: vi.fn(() => []),
  loadIndex: vi.fn(() => ({ entries: {}, folderPath: '', pinnedPaths: [] })),
  normalizeFolderPath: vi.fn((path: string) => {
    const p = (path ?? '').trim()
    if (!p || p === '/') return ''
    return `/${p.replace(/^\/+|\/+$/g, '')}`
  }),
  removePinnedPath: vi.fn(() => ({ entries: {}, pinnedPaths: [] })),
  syncAllFolders: vi.fn(async () => ({ entries: {}, pinnedPaths: [], lastSyncedAt: new Date().toISOString() })),
  syncFolder: vi.fn(async () => ({ entries: {}, pinnedPaths: [], lastSyncedAt: new Date().toISOString() })),
  syncFolderAdditive: vi.fn(async () => ({ entries: {}, pinnedPaths: [], lastSyncedAt: new Date().toISOString() })),
}))

describe('DropboxSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    dropboxMockState.tokens = null
    vi.mocked(listFolderChildren).mockResolvedValue([])
    vi.mocked(syncFolder).mockResolvedValue({ entries: {}, folderPath: '', pinnedPaths: [], lastSyncedAt: new Date().toISOString() })
  })

  it('keeps Dropbox redirect URI setup details out of the user-facing settings card', () => {
    render(<DropboxSettings />)

    expect(screen.getByText('Not connected')).toBeInTheDocument()
    expect(screen.queryByText(/redirect URI/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/app console/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/app\.tripplanner/i)).not.toBeInTheDocument()
  })

  it('updates the visible connection state when OAuth stores tokens while the card is mounted', async () => {
    render(<DropboxSettings />)
    expect(screen.getByText('Not connected')).toBeInTheDocument()

    dropboxMockState.tokens = { accessToken: 'token', expiresAt: Date.now() + 60_000 }
    window.dispatchEvent(new CustomEvent(dropboxMockState.eventName))

    await waitFor(() => expect(screen.getByText('Connected')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByText(/Signed in as/)).toHaveTextContent('Test Traveler'))
  })

  it('lets connected users browse accessible Dropbox folders instead of guessing paths', async () => {
    dropboxMockState.tokens = { accessToken: 'token', expiresAt: Date.now() + 60_000 }
    vi.mocked(listFolderChildren).mockResolvedValueOnce([
      { name: 'Travel', path: '/Travel' },
      { name: 'Receipts', path: '/Receipts' },
    ])

    render(<DropboxSettings />)
    fireEvent.click(screen.getByRole('button', { name: 'Browse folders' }))

    await waitFor(() => expect(screen.getByText('Accessible folders')).toBeInTheDocument())
    expect(screen.getAllByText('/Travel').length).toBeGreaterThan(0)
    expect(screen.getByText('/Receipts')).toBeInTheDocument()
  })

  it('normalizes typed folder paths before syncing', async () => {
    dropboxMockState.tokens = { accessToken: 'token', expiresAt: Date.now() + 60_000 }

    render(<DropboxSettings />)
    fireEvent.change(screen.getByPlaceholderText('Leave blank for app folder root'), { target: { value: 'Trips/Sample trip/' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }))

    await waitFor(() => expect(syncFolder).toHaveBeenCalledWith('/Trips/Sample trip', true))
  })
})
