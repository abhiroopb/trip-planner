/**
 * Dropbox folder sync. Lists the configured folder, caches metadata for
 * the bundled attachment matcher, and downloads files on demand (web: as
 * blob URLs; native: to the app's Documents directory for offline use).
 *
 * For App-folder scoped apps the path is relative to the app folder, so
 * "" lists the app's whole folder. The user can drill down by setting
 * folderPath to "/Trips" etc.
 */
import { Capacitor } from '@capacitor/core'
import { listFolder, listFolderContinue, downloadFile, type ListFolderResult } from './dropboxClient'

export interface DropboxIndexEntry {
  /** Lowercase filename for matching against bundled attachments. */
  name: string
  /** Dropbox path; pass to download endpoint. */
  path: string
  /** Dropbox content revision — bump triggers re-download. */
  rev?: string
  size?: number
  /** Cached local URI if downloaded (file:// on native, blob: on web). */
  cachedUri?: string
  /** Rev that produced the current cachedUri. */
  cachedRev?: string
  modified?: string
}

export interface DropboxIndex {
  folderPath: string
  /** Additional folder roots pinned by the user. Synced alongside folderPath. */
  pinnedPaths?: string[]
  cursor?: string
  entries: Record<string, DropboxIndexEntry> // keyed by path_lower
  lastSyncedAt?: string
}

const INDEX_KEY = 'trip-planner-dropbox-index'

export function loadIndex(): DropboxIndex {
  try {
    const raw = localStorage.getItem(INDEX_KEY)
    if (raw) return JSON.parse(raw) as DropboxIndex
  } catch { /* fall through */ }
  return { folderPath: '', entries: {} }
}

export function saveIndex(index: DropboxIndex): void {
  localStorage.setItem(INDEX_KEY, JSON.stringify(index))
}

export function clearIndex(): void {
  localStorage.removeItem(INDEX_KEY)
}

function applyEntries(index: DropboxIndex, result: ListFolderResult): void {
  for (const entry of result.entries) {
    if (entry['.tag'] === 'deleted' && entry.path_lower) {
      delete index.entries[entry.path_lower]
      continue
    }
    if (entry['.tag'] !== 'file' || !entry.path_lower) continue
    const existing = index.entries[entry.path_lower]
    index.entries[entry.path_lower] = {
      name: entry.name.toLowerCase(),
      path: entry.path_display ?? entry.path_lower,
      rev: entry.rev,
      size: entry.size,
      modified: entry.server_modified,
      cachedUri: existing?.cachedRev === entry.rev ? existing.cachedUri : undefined,
      cachedRev: existing?.cachedRev === entry.rev ? existing.cachedRev : undefined,
    }
  }
  index.cursor = result.cursor
}

/**
 * Full or delta sync, depending on whether we already have a cursor.
 * Use force=true to wipe the cursor and re-list from scratch.
 */
export async function syncFolder(folderPath = '', force = false): Promise<DropboxIndex> {
  const index = loadIndex()
  if (force || index.folderPath !== folderPath) {
    index.folderPath = folderPath
    index.cursor = undefined
    index.entries = {}
  }
  let result: ListFolderResult
  if (index.cursor) {
    result = await listFolderContinue(index.cursor)
  } else {
    result = await listFolder(folderPath, true)
  }
  applyEntries(index, result)
  while (result.has_more) {
    result = await listFolderContinue(result.cursor)
    applyEntries(index, result)
  }
  index.lastSyncedAt = new Date().toISOString()
  saveIndex(index)
  return index
}

/**
 * Download a Dropbox file and return a URL usable in <a href> / iframe / etc.
 * - Web: stored as a blob URL (re-issued per session).
 * - Native: written to Documents directory; returns the resolved file URI.
 *
 * The result is cached in the index keyed by rev — subsequent calls in the
 * same session return the cached URI without re-downloading.
 */
export async function getCachedFileUrl(pathLower: string): Promise<string | null> {
  const index = loadIndex()
  const entry = index.entries[pathLower]
  if (!entry) return null

  if (entry.cachedUri && entry.cachedRev === entry.rev) return entry.cachedUri

  const buf = await downloadFile(entry.path)

  let cachedUri: string
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
    void Encoding
    // Sanitize subpath so we never escape the trip-cache directory.
    const safeName = pathLower.replace(/^\/+/, '').replace(/[^a-z0-9_.\-/]/gi, '_')
    const targetPath = `dropbox-cache/${safeName}`
    // Write as base64 (Filesystem.write expects a Base64 string for binary).
    const base64 = arrayBufferToBase64(buf)
    await Filesystem.writeFile({
      path: targetPath,
      data: base64,
      directory: Directory.Data,
      recursive: true,
    })
    const stat = await Filesystem.getUri({ path: targetPath, directory: Directory.Data })
    cachedUri = stat.uri
  } else {
    const blob = new Blob([buf], { type: guessMime(entry.name) })
    cachedUri = URL.createObjectURL(blob)
  }

  entry.cachedUri = cachedUri
  entry.cachedRev = entry.rev
  index.entries[pathLower] = entry
  saveIndex(index)
  return cachedUri
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  let binary = ''
  const bytes = new Uint8Array(buf)
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function guessMime(name: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith('.pdf')) return 'application/pdf'
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.txt')) return 'text/plain'
  return 'application/octet-stream'
}

/**
 * Resolve a bundled attachment filename to a Dropbox cache URI if we have
 * a fresh copy. Lets the rest of the app stay oblivious to Dropbox.
 */
export function resolveAttachmentUri(filename: string): string | undefined {
  const index = loadIndex()
  const lower = filename.toLowerCase()
  // Try exact name match across all indexed entries.
  for (const entry of Object.values(index.entries)) {
    if (entry.name === lower && entry.cachedUri && entry.cachedRev === entry.rev) {
      return entry.cachedUri
    }
  }
  return undefined
}

/** Map of dropbox files we know about, for the settings UI. */
export function listIndexedFiles(): DropboxIndexEntry[] {
  const index = loadIndex()
  return Object.values(index.entries).sort((a, b) => a.path.localeCompare(b.path))
}

/** Return all configured folder roots (primary + pinned), deduped. */
export function listAllFolderPaths(): string[] {
  const index = loadIndex()
  const set = new Set<string>()
  if (index.folderPath !== undefined) set.add(index.folderPath)
  for (const p of index.pinnedPaths ?? []) set.add(p)
  return Array.from(set)
}

export function listPinnedPaths(): string[] {
  return Array.from(loadIndex().pinnedPaths ?? [])
}

export function addPinnedPath(path: string): DropboxIndex {
  const index = loadIndex()
  const normalized = normalizeFolderPath(path)
  const existing = new Set(index.pinnedPaths ?? [])
  existing.add(normalized)
  // Don't duplicate the primary root in the pinned list.
  existing.delete(normalizeFolderPath(index.folderPath ?? ''))
  index.pinnedPaths = Array.from(existing)
  saveIndex(index)
  return index
}

export function removePinnedPath(path: string): DropboxIndex {
  const index = loadIndex()
  const normalized = normalizeFolderPath(path)
  index.pinnedPaths = (index.pinnedPaths ?? []).filter((p) => normalizeFolderPath(p) !== normalized)
  // Drop entries living under the removed root so the binder reflects the change.
  const prefix = normalized.toLowerCase()
  for (const key of Object.keys(index.entries)) {
    if (prefix === '' || key === prefix || key.startsWith(prefix + '/')) {
      delete index.entries[key]
    }
  }
  saveIndex(index)
  return index
}

export function normalizeFolderPath(path: string): string {
  let p = (path ?? '').trim()
  if (p === '/' || p === '') return ''
  if (!p.startsWith('/')) p = '/' + p
  return p.replace(/\/+$/, '')
}

export async function listFolderChildren(folderPath = ''): Promise<Array<{ name: string; path: string }>> {
  const normalized = normalizeFolderPath(folderPath)
  const result = await listFolder(normalized, false)
  return result.entries
    .filter((entry) => entry['.tag'] === 'folder' && entry.path_display)
    .map((entry) => ({ name: entry.name, path: normalizeFolderPath(entry.path_display!) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function friendlyDropboxFolderError(error: unknown, folderPath = ''): string {
  const raw = error instanceof Error ? error.message : String(error)
  const normalized = normalizeFolderPath(folderPath)
  if (/files\/list_folder\s+409/i.test(raw) && /path\/not_found/i.test(raw)) {
    return `Dropbox could not find ${normalized || '/ (app folder root)'}. Tap “Browse folders” to choose a folder this app can access. If this Dropbox app is App-folder scoped, top-level paths like /Travel are outside its sandbox unless you copy that folder into the app folder.`
  }
  return raw
}

/**
 * Sync a single folder without wiping entries from other roots. Used when
 * pinning additional folders. The function lists this root recursively and
 * merges into the shared entries map.
 */
export async function syncFolderAdditive(folderPath: string): Promise<DropboxIndex> {
  const index = loadIndex()
  const normalized = normalizeFolderPath(folderPath)
  // Drop existing entries under this root so a re-sync reflects deletions.
  const prefix = normalized.toLowerCase()
  for (const key of Object.keys(index.entries)) {
    if (prefix === '' && key.indexOf('/', 1) === -1) continue
    if (prefix === '' || key === prefix || key.startsWith(prefix + '/')) {
      delete index.entries[key]
    }
  }
  let result = await listFolder(normalized, true)
  applyEntries(index, result)
  while (result.has_more) {
    result = await listFolderContinue(result.cursor)
    applyEntries(index, result)
  }
  index.lastSyncedAt = new Date().toISOString()
  saveIndex(index)
  return index
}

/**
 * Sync the primary folder plus every pinned folder. Use after toggling pins
 * or when the user hits "Sync all".
 */
export async function syncAllFolders(): Promise<DropboxIndex> {
  const paths = listAllFolderPaths()
  let index = loadIndex()
  // First sync the primary path through the existing cursor-aware flow.
  index = await syncFolder(index.folderPath ?? '')
  // Then additive sync any pinned paths.
  for (const p of paths) {
    if (normalizeFolderPath(p) === normalizeFolderPath(index.folderPath ?? '')) continue
    index = await syncFolderAdditive(p)
  }
  return index
}
