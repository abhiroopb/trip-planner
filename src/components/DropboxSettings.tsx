import { useEffect, useState } from 'react'
import {
  beginAuth,
  clearTokens,
  DROPBOX_AUTH_CHANGED_EVENT,
  dropboxConfigured,
  getCurrentAccount,
  loadTokens,
  type DropboxAccount,
} from '../services/dropboxClient'
import {
  addPinnedPath,
  clearIndex,
  friendlyDropboxFolderError,
  listFolderChildren,
  listIndexedFiles,
  listPinnedPaths,
  loadIndex,
  normalizeFolderPath,
  removePinnedPath,
  syncAllFolders,
  syncFolder,
  syncFolderAdditive,
  type DropboxIndexEntry,
} from '../services/dropboxSync'

interface DropboxFolderChild {
  name: string
  path: string
}

function parentFolderPath(path: string): string {
  const normalized = normalizeFolderPath(path)
  if (!normalized) return ''
  const parts = normalized.split('/').filter(Boolean)
  parts.pop()
  return parts.length ? `/${parts.join('/')}` : ''
}

export function DropboxSettings() {
  const [connected, setConnected] = useState<boolean>(() => Boolean(loadTokens()))
  const [account, setAccount] = useState<DropboxAccount | null>(null)
  const [folderPath, setFolderPath] = useState<string>(() => loadIndex().folderPath || '')
  const [pinnedPaths, setPinnedPaths] = useState<string[]>(() => listPinnedPaths())
  const [newPinPath, setNewPinPath] = useState<string>('')
  const [files, setFiles] = useState<DropboxIndexEntry[]>(() => listIndexedFiles())
  const [lastSyncedAt, setLastSyncedAt] = useState<string | undefined>(() => loadIndex().lastSyncedAt)
  const [browserOpen, setBrowserOpen] = useState(false)
  const [browserPath, setBrowserPath] = useState<string>(() => loadIndex().folderPath || '')
  const [folderChildren, setFolderChildren] = useState<DropboxFolderChild[]>([])
  const [loadingFolders, setLoadingFolders] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    function refreshConnectionState() {
      const hasTokens = Boolean(loadTokens())
      setConnected(hasTokens)
      if (!hasTokens) setAccount(null)
    }
    window.addEventListener(DROPBOX_AUTH_CHANGED_EVENT, refreshConnectionState)
    window.addEventListener('focus', refreshConnectionState)
    document.addEventListener('visibilitychange', refreshConnectionState)
    return () => {
      window.removeEventListener(DROPBOX_AUTH_CHANGED_EVENT, refreshConnectionState)
      window.removeEventListener('focus', refreshConnectionState)
      document.removeEventListener('visibilitychange', refreshConnectionState)
    }
  }, [])

  useEffect(() => {
    if (!connected) return
    void getCurrentAccount().then(setAccount).catch(() => setAccount(null))
  }, [connected])

  const configured = dropboxConfigured()

  async function handleConnect() {
    setError(null)
    try {
      await beginAuth()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  function handleDisconnect() {
    clearTokens()
    clearIndex()
    setConnected(false)
    setAccount(null)
    setFiles([])
    setPinnedPaths([])
    setLastSyncedAt(undefined)
  }

  async function handleSync() {
    setBusy(true)
    setError(null)
    const normalized = normalizeFolderPath(folderPath)
    try {
      // Sync the primary folder (force re-list) then any pinned folders.
      await syncFolder(normalized, true)
      const idx = await syncAllFolders()
      setFolderPath(idx.folderPath ?? normalized)
      setFiles(Object.values(idx.entries))
      setPinnedPaths(idx.pinnedPaths ?? [])
      setLastSyncedAt(idx.lastSyncedAt)
    } catch (err) {
      setError(friendlyDropboxFolderError(err, normalized))
    } finally {
      setBusy(false)
    }
  }

  async function openFolderBrowser(path = folderPath) {
    const normalized = normalizeFolderPath(path)
    setLoadingFolders(true)
    setError(null)
    try {
      const children = await listFolderChildren(normalized)
      setBrowserPath(normalized)
      setFolderPath(normalized)
      setFolderChildren(children)
      setBrowserOpen(true)
    } catch (err) {
      setError(friendlyDropboxFolderError(err, normalized))
      setBrowserOpen(true)
      setBrowserPath(normalized)
      setFolderChildren([])
    } finally {
      setLoadingFolders(false)
    }
  }

  async function handleAddPin() {
    const path = normalizeFolderPath(newPinPath)
    if (!path) return
    setBusy(true)
    setError(null)
    try {
      addPinnedPath(path)
      const idx = await syncFolderAdditive(path)
      setFiles(Object.values(idx.entries))
      setPinnedPaths(idx.pinnedPaths ?? [])
      setLastSyncedAt(idx.lastSyncedAt)
      setNewPinPath('')
    } catch (err) {
      setError(friendlyDropboxFolderError(err, path))
    } finally {
      setBusy(false)
    }
  }

  function handleRemovePin(path: string) {
    const idx = removePinnedPath(path)
    setPinnedPaths(idx.pinnedPaths ?? [])
    setFiles(Object.values(idx.entries))
  }

  return (
    <article className="rounded-2xl border border-border bg-card p-4 space-y-3">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-display font-semibold text-foreground">Dropbox sync</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Mirror a Dropbox folder of PDFs (boarding passes, hotel confirmations, etc.) into the app so the Open buttons work on Android.
          </p>
        </div>
        {connected ? (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-success/15 text-success uppercase tracking-wide">Connected</span>
        ) : (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground uppercase tracking-wide">Not connected</span>
        )}
      </header>

      {!configured && (
        <p className="text-xs text-destructive bg-destructive/10 rounded-md p-2">
          Set <code>VITE_DROPBOX_APP_KEY</code> in <code>.env.local</code> and restart the dev server. Get the key from <a className="underline" href="https://www.dropbox.com/developers/apps" target="_blank" rel="noreferrer">dropbox.com/developers/apps</a>.
        </p>
      )}

      {connected && account && (
        <p className="text-xs text-muted-foreground">
          Signed in as <strong className="text-foreground">{account.name?.display_name ?? account.account_id}</strong>
          {account.email ? ` · ${account.email}` : ''}
        </p>
      )}

      {connected && (
        <div className="space-y-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-muted-foreground">Primary folder</span>
            <div className="flex gap-2">
              <input
                type="text"
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                placeholder="Leave blank for app folder root"
                className="flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm"
              />
              <button
                type="button"
                onClick={() => void openFolderBrowser(folderPath)}
                disabled={loadingFolders}
                className="px-3 py-1.5 rounded-full bg-secondary text-secondary-foreground text-xs font-semibold hover:bg-secondary/80 disabled:opacity-40"
              >
                {loadingFolders ? 'Loading…' : 'Browse folders'}
              </button>
            </div>
          </label>
          <p className="text-xs text-muted-foreground">
            If this Dropbox app is App-folder scoped, it can only see folders inside the app folder. Top-level paths like <code>/Travel</code> are not accessible unless copied into that app folder.
          </p>
          {browserOpen && (
            <div className="rounded-md border border-border bg-background p-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Accessible folders</p>
                  <p className="text-xs font-mono text-foreground">{browserPath || '/ (app folder root)'}</p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => void openFolderBrowser('')}
                    className="px-2 py-1 rounded-full bg-secondary text-secondary-foreground text-[11px] font-semibold hover:bg-secondary/80"
                  >
                    Root
                  </button>
                  <button
                    type="button"
                    onClick={() => void openFolderBrowser(parentFolderPath(browserPath))}
                    disabled={!browserPath || loadingFolders}
                    className="px-2 py-1 rounded-full bg-secondary text-secondary-foreground text-[11px] font-semibold hover:bg-secondary/80 disabled:opacity-40"
                  >
                    Up
                  </button>
                </div>
              </div>
              {folderChildren.length === 0 ? (
                <p className="text-xs text-muted-foreground italic">No subfolders found here. You can sync this folder, choose Root, or copy files into the Dropbox app folder.</p>
              ) : (
                <ul className="max-h-44 overflow-auto divide-y divide-border rounded-md border border-border">
                  {folderChildren.map((child) => (
                    <li key={child.path}>
                      <button
                        type="button"
                        onClick={() => void openFolderBrowser(child.path)}
                        className="w-full text-left px-2 py-1.5 text-xs hover:bg-secondary/40"
                      >
                        <span className="font-semibold">📁 {child.name}</span>
                        <span className="block text-[11px] text-muted-foreground font-mono truncate">{child.path}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {connected && (
        <div className="space-y-2">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Pinned folders</p>
          <p className="text-xs text-muted-foreground">Pin additional Dropbox folders to surface their files alongside the primary folder in the Binder tab.</p>
          {pinnedPaths.length === 0 && (
            <p className="text-xs text-muted-foreground italic">No pinned folders yet.</p>
          )}
          {pinnedPaths.length > 0 && (
            <ul className="space-y-1">
              {pinnedPaths.map((p) => (
                <li key={p} className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2 py-1.5 text-xs">
                  <span className="truncate"><code>{p || '/ (root)'}</code></span>
                  <button
                    type="button"
                    onClick={() => handleRemovePin(p)}
                    className="text-[11px] font-semibold text-destructive hover:underline shrink-0"
                  >
                    Unpin
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <input
              type="text"
              value={newPinPath}
              onChange={(e) => setNewPinPath(e.target.value)}
              placeholder="/Trips/Receipts"
              className="flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm"
            />
            <button
              type="button"
              onClick={handleAddPin}
              disabled={busy || !newPinPath.trim()}
              className="px-3 py-1.5 rounded-full bg-secondary text-secondary-foreground text-xs font-semibold hover:bg-secondary/80 disabled:opacity-40"
            >
              Pin folder
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {!connected ? (
          <button
            disabled={!configured}
            onClick={handleConnect}
            className="px-3 py-1.5 rounded-full bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-40"
          >
            Connect Dropbox
          </button>
        ) : (
          <>
            <button
              onClick={handleSync}
              disabled={busy}
              className="px-3 py-1.5 rounded-full bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-40"
            >
              {busy ? 'Syncing…' : 'Sync now'}
            </button>
            <button
              onClick={handleDisconnect}
              className="px-3 py-1.5 rounded-full bg-secondary text-secondary-foreground text-xs font-semibold hover:bg-secondary/80"
            >
              Disconnect
            </button>
          </>
        )}
        {lastSyncedAt && (
          <span className="text-[11px] text-muted-foreground ml-auto">
            Last sync: {new Date(lastSyncedAt).toLocaleString()}
          </span>
        )}
      </div>

      {error && <p className="text-xs text-destructive bg-destructive/10 rounded-md p-2">{error}</p>}

      {connected && files.length > 0 && (
        <div className="mt-2">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">Indexed files ({files.length})</p>
          <ul className="text-xs text-foreground/80 max-h-48 overflow-auto divide-y divide-border rounded-md border border-border">
            {files.slice(0, 50).map((f) => (
              <li key={f.path} className="px-2 py-1.5 flex items-center justify-between gap-2">
                <span className="truncate">{f.path}</span>
                <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
                  {f.size ? `${Math.round(f.size / 1024)} KB` : ''}
                </span>
              </li>
            ))}
          </ul>
          {files.length > 50 && (
            <p className="text-[10px] text-muted-foreground mt-1">+{files.length - 50} more…</p>
          )}
        </div>
      )}
    </article>
  )
}
