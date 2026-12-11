/**
 * Open a PDF / document attachment with the best UX for the platform:
 *
 * - Native (Capacitor):
 *     • If we have a local file URI (file://…, content://…, /data/…), launch
 *       the system PDF viewer via @capacitor-community/file-opener.
 *     • If the attachment points at a bundled app asset, copy it into app data
 *       first and then launch the system viewer. Android Custom Tabs cannot
 *       read app-relative /offline-docs paths directly.
 *     • If no real local/cached file exists yet, show a clear message instead
 *       of opening an invalid URL and making the screen appear frozen.
 * - Web:
 *     • Plain window.open in a new tab.
 */
import { Capacitor } from '@capacitor/core'
import type { Attachment } from '../types'
import { getCachedFileUrl, resolveAttachmentUri } from './dropboxSync'
import { loadTokens } from './dropboxClient'

/**
 * Open an attachment, preferring a Dropbox cache hit over the bundled
 * `/offline-docs/` path. If we know the file is in the Dropbox index but
 * not yet cached, we download it on demand.
 */
export async function openAttachment(attachment: Attachment): Promise<void> {
  try {
    // 1. Already-cached Dropbox file.
    const cached = resolveAttachmentUri(attachment.filename)
    if (cached) {
      await openDocument(cached, attachment.mimeType)
      return
    }

    // 2. Indexed by Dropbox but not yet downloaded — fetch on demand.
    if (loadTokens()) {
      const { loadIndex } = await import('./dropboxSync')
      const idx = loadIndex()
      const match = Object.entries(idx.entries).find(([, e]) => e.name === attachment.filename.toLowerCase())
      if (match) {
        const url = await getCachedFileUrl(match[0])
        if (url) {
          await openDocument(url, attachment.mimeType)
          return
        }
      }
    }

    // 3. Fall back to a bundled offline-docs path if that asset is actually
    // present. On Android this must be copied out to app storage before opening.
    if (attachment.localPath) {
      await openDocument(attachment.localPath, attachment.mimeType)
      return
    }

    throw new Error('No local document path is available for this attachment.')
  } catch (error) {
    await showOpenFailure(attachment, error)
  }
}

export async function openDocument(url: string, mimeType = 'application/pdf'): Promise<void> {
  if (!url) return

  if (!Capacitor.isNativePlatform()) {
    // Web: open in a new tab. Most desktop browsers render PDFs natively.
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }

  const isLocalFileUri = isNativeFileUri(url)
  if (isLocalFileUri) {
    await openNativeFile(url, mimeType)
    return
  }

  if (isAppRelativeAsset(url)) {
    const copiedUri = await copyBundledAssetToNativeData(url)
    if (copiedUri) {
      await openNativeFile(copiedUri, mimeType)
      return
    }
    throw new Error('This PDF is listed in the itinerary, but it is not bundled in the APK and has not been downloaded from Dropbox yet.')
  }

  if (/^https?:\/\//i.test(url)) {
    const { Browser } = await import('@capacitor/browser')
    await Browser.open({ url, presentationStyle: 'popover' })
    return
  }

  throw new Error(`Cannot open unsupported document path: ${url}`)
}

function isNativeFileUri(url: string): boolean {
  return url.startsWith('file://') || url.startsWith('/data/') || url.startsWith('content://')
}

function isAppRelativeAsset(url: string): boolean {
  return url.startsWith('/') && !url.startsWith('/data/')
}

async function openNativeFile(filePath: string, contentType: string): Promise<void> {
  const { FileOpener } = await import('@capacitor-community/file-opener')
  await FileOpener.open({ filePath, contentType, openWithDefault: true })
}

async function copyBundledAssetToNativeData(assetPath: string): Promise<string | null> {
  const response = await fetch(assetPath)
  if (!response.ok) return null
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength === 0) return null

  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const targetPath = `bundled-docs/${assetPath.replace(/^\/+/, '').replace(/[^a-z0-9_.\-/]/gi, '_')}`
  await Filesystem.writeFile({
    path: targetPath,
    data: arrayBufferToBase64(bytes),
    directory: Directory.Data,
    recursive: true,
  })
  const stat = await Filesystem.getUri({ path: targetPath, directory: Directory.Data })
  return stat.uri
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

async function showOpenFailure(attachment: Attachment, error: unknown): Promise<void> {
  const reason = error instanceof Error ? error.message : String(error)
  const message = `${attachment.displayName} is not available as a local file yet. Connect and sync Dropbox in Settings, then try again.\n\nDetails: ${reason}`
  console.warn('[pdfOpen] open failed', reason)
  window.alert(message)
}
