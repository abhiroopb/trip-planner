import type { TripConfig } from '../types'

export const requiredSheetTabs = [
  'App_Config',
  'App_Days',
  'App_Transport',
  'App_Stays',
  'App_Activities',
  'App_Attachments',
  'App_Issues',
  'App_Sync_Log',
]

export const p1SheetTabs = ['App_Prep_Tasks']

export function parseSpreadsheetId(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)
  if (match) return match[1]
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed
  return null
}

export function buildSheetUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`
}

export interface SheetReadiness {
  ok: boolean
  missingRequiredTabs: string[]
  missingP1Tabs: string[]
  message: string
}

export function validateSheetTabs(tabs: string[]): SheetReadiness {
  const tabSet = new Set(tabs)
  const missingRequiredTabs = requiredSheetTabs.filter((tab) => !tabSet.has(tab))
  const missingP1Tabs = p1SheetTabs.filter((tab) => !tabSet.has(tab))
  return {
    ok: missingRequiredTabs.length === 0,
    missingRequiredTabs,
    missingP1Tabs,
    message: missingRequiredTabs.length === 0
      ? 'Required app tabs are present.'
      : `Missing required tabs: ${missingRequiredTabs.join(', ')}`,
  }
}

export function getOAuthSetupMessage(clientId?: string): string {
  if (clientId) return 'Google sign-in is configured for this build.'
  return 'Google Sheets sync needs a build with your own Google OAuth client. Open a spreadsheet file instead.'
}

export function withSourceIdentity(config: TripConfig): TripConfig {
  return {
    ...config,
    tripUid: config.tripUid ?? 'trip',
    sourceInstanceId: config.sourceInstanceId ?? `sheet-${config.spreadsheetId}`,
  }
}
