import { Browser } from '@capacitor/browser'
import { Capacitor } from '@capacitor/core'

export async function openExternalLink(url?: string | null) {
  if (!url) return
  if (Capacitor.isNativePlatform()) {
    await Browser.open({ url })
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

export async function closeExternalBrowser() {
  if (!Capacitor.isNativePlatform()) return
  try {
    await Browser.close()
  } catch {
    // Browser.close is best-effort; Android may already have returned focus.
  }
}
