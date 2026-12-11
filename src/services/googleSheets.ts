import { requiredSheetTabs } from './sheets'
import { buildTripDataFromSheetTables, type SheetTables } from './tripDataBuilder'
import { prepareTripSheetTablesFromRawSheets, preparedTableHeaders, type PreparedTripSheet, type PreparedTables, type RawSheet } from './tripSheetPrep'
import type { SyncOperation, TripData, UserSession } from '../types'

const sheetsApi = 'https://sheets.googleapis.com/v4/spreadsheets'
const driveFilesApi = 'https://www.googleapis.com/drive/v3/files'
const readableRanges = [...requiredSheetTabs, 'Food']

export interface GoogleSpreadsheetFile {
  id: string
  name: string
  modifiedTime?: string
  owners?: Array<{ displayName?: string; emailAddress?: string }>
}

export async function listGoogleSpreadsheets(session: UserSession): Promise<GoogleSpreadsheetFile[]> {
  const params = new URLSearchParams({
    q: "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
    fields: 'files(id,name,modifiedTime,owners(displayName,emailAddress))',
    orderBy: 'modifiedTime desc',
    pageSize: '25',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  })
  const response = await fetch(`${driveFilesApi}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  })
  if (!response.ok) throw new Error(await errorMessage(response, 'Unable to list Google Sheets'))
  const payload = await response.json() as { files?: GoogleSpreadsheetFile[] }
  return payload.files ?? []
}

export async function fetchTripFromGoogleSheets(session: UserSession, spreadsheetId: string): Promise<TripData> {
  const tabTitles = await fetchSheetTabTitles(session, spreadsheetId)
  const missingRequired = requiredSheetTabs.filter((tab) => !tabTitles.includes(tab))
  if (missingRequired.length > 0) {
    throw new Error(`The sheet is connected, but it is missing required app tabs: ${missingRequired.join(', ')}. Add the structured App_* tabs before loading this trip.`)
  }
  const params = new URLSearchParams()
  for (const range of readableRanges.filter((range) => tabTitles.includes(range))) params.append('ranges', `${range}!A:Z`)
  params.set('majorDimension', 'ROWS')
  const response = await fetch(`${sheetsApi}/${spreadsheetId}/values:batchGet?${params.toString()}`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  })
  if (!response.ok) throw new Error(await errorMessage(response, 'Unable to read Google Sheet'))
  const payload = await response.json() as { valueRanges?: Array<{ range: string; values?: string[][] }> }
  return buildTripDataFromSheetTables(valueRangesToTables(payload.valueRanges ?? []), spreadsheetId)
}

export interface FetchOrPrepareResult {
  trip: TripData
  prepared?: PreparedTripSheet
}

export interface TripImportPreview {
  spreadsheetId: string
  spreadsheetName?: string
  trip: TripData
  prepared?: PreparedTripSheet
  missingRequiredTabs: string[]
  /** Where the preview came from. Google previews write prepared tabs back to the sheet; file previews load as they are. */
  source?: 'google' | 'file'
}

export async function previewTripImportFromGoogleSheets(
  session: UserSession,
  spreadsheetId: string,
  spreadsheetName?: string,
): Promise<TripImportPreview> {
  const tabTitles = await fetchSheetTabTitles(session, spreadsheetId)
  const missingRequiredTabs = requiredSheetTabs.filter((tab) => !tabTitles.includes(tab))
  if (missingRequiredTabs.length === 0) {
    return { spreadsheetId, spreadsheetName, trip: await fetchTripFromGoogleSheets(session, spreadsheetId), missingRequiredTabs }
  }

  const rawSheets = await fetchRawSheets(session, spreadsheetId, tabTitles.filter((title) => !title.startsWith('App_')))
  const prepared = await prepareTripSheetTablesFromRawSheets(rawSheets, { spreadsheetId, spreadsheetName })
  if (prepared.stats.days === 0) {
    throw new Error(`The sheet is missing structured App_* tabs and automatic preparation found zero dated trip days. Add Date/City/Title-style columns, then try again. Missing tabs: ${missingRequiredTabs.join(', ')}`)
  }
  return {
    spreadsheetId,
    spreadsheetName,
    trip: buildTripDataFromSheetTables(prepared.tables, spreadsheetId),
    prepared,
    missingRequiredTabs,
  }
}

export async function commitTripImportPreview(session: UserSession, preview: TripImportPreview): Promise<FetchOrPrepareResult> {
  if (preview.prepared) {
    const existingTabs = await fetchSheetTabTitles(session, preview.spreadsheetId)
    await writePreparedTripTabs(session, preview.spreadsheetId, preview.prepared.tables, existingTabs)
    return { trip: await fetchTripFromGoogleSheets(session, preview.spreadsheetId), prepared: preview.prepared }
  }
  return { trip: preview.trip }
}

export async function fetchOrPrepareTripFromGoogleSheets(
  session: UserSession,
  spreadsheetId: string,
  spreadsheetName?: string,
): Promise<FetchOrPrepareResult> {
  const tabTitles = await fetchSheetTabTitles(session, spreadsheetId)
  const missingRequired = requiredSheetTabs.filter((tab) => !tabTitles.includes(tab))
  if (missingRequired.length === 0) return { trip: await fetchTripFromGoogleSheets(session, spreadsheetId) }

  const rawSheets = await fetchRawSheets(session, spreadsheetId, tabTitles.filter((title) => !title.startsWith('App_')))
  const prepared = await prepareTripSheetTablesFromRawSheets(rawSheets, { spreadsheetId, spreadsheetName })
  if (prepared.stats.days === 0) {
    throw new Error(`The sheet is missing structured App_* tabs and automatic preparation found zero dated trip days. Add Date/City/Title-style columns, then try again. Missing tabs: ${missingRequired.join(', ')}`)
  }
  await writePreparedTripTabs(session, spreadsheetId, prepared.tables, tabTitles)
  return { trip: await fetchTripFromGoogleSheets(session, spreadsheetId), prepared }
}

export async function fetchSheetTabTitles(session: UserSession, spreadsheetId: string): Promise<string[]> {
  const response = await fetch(`${sheetsApi}/${spreadsheetId}?${new URLSearchParams({ fields: 'sheets.properties.title' })}`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  })
  if (!response.ok) throw new Error(await errorMessage(response, 'Unable to inspect Google Sheet tabs'))
  const payload = await response.json() as { sheets?: Array<{ properties?: { title?: string } }> }
  return (payload.sheets ?? []).map((sheet) => sheet.properties?.title).filter((title): title is string => Boolean(title))
}

async function fetchRawSheets(session: UserSession, spreadsheetId: string, tabTitles: string[]): Promise<RawSheet[]> {
  if (tabTitles.length === 0) return []
  const params = new URLSearchParams()
  for (const title of tabTitles) params.append('ranges', `${quoteSheetName(title)}!A:Z`)
  params.set('majorDimension', 'ROWS')
  const response = await fetch(`${sheetsApi}/${spreadsheetId}/values:batchGet?${params.toString()}`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  })
  if (!response.ok) throw new Error(await errorMessage(response, 'Unable to read source Google Sheet tabs'))
  const payload = await response.json() as { valueRanges?: Array<{ range: string; values?: string[][] }> }
  return (payload.valueRanges ?? []).map((valueRange, index) => ({
    title: tabNameFromRange(valueRange.range) ?? tabTitles[index] ?? `Sheet ${index + 1}`,
    values: valueRange.values ?? [],
  }))
}

async function writePreparedTripTabs(session: UserSession, spreadsheetId: string, tables: PreparedTables, existingTabs: string[]) {
  const appTabs = Object.keys(tables)
  const missingTabs = appTabs.filter((tab) => !existingTabs.includes(tab))
  if (missingTabs.length > 0) {
    const response = await fetch(`${sheetsApi}/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: missingTabs.map((title) => ({ addSheet: { properties: { title } } })) }),
    })
    if (!response.ok) throw new Error(await errorMessage(response, 'Unable to create structured App tabs'))
  }

  const clearResponse = await fetch(`${sheetsApi}/${spreadsheetId}/values:batchClear`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ranges: appTabs.map((tab) => `${quoteSheetName(tab)}!A:Z`) }),
  })
  if (!clearResponse.ok) throw new Error(await errorMessage(clearResponse, 'Unable to clear existing App tab values'))

  const data = appTabs.map((tab) => {
    const rows = tables[tab] ?? []
    const headers = preparedTableHeaders(tab, rows)
    return {
      range: `${quoteSheetName(tab)}!A1`,
      majorDimension: 'ROWS',
      values: [headers, ...rows.map((row) => headers.map((header) => row[header] ?? ''))],
    }
  })
  const writeResponse = await fetch(`${sheetsApi}/${spreadsheetId}/values:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ valueInputOption: 'RAW', data }),
  })
  if (!writeResponse.ok) throw new Error(await errorMessage(writeResponse, 'Unable to write structured App tab values'))
}

export async function appendSyncOperations(session: UserSession, spreadsheetId: string, operations: SyncOperation[]) {
  if (operations.length === 0) return
  const values = operations.map((operation) => [
    operation.id,
    operation.createdAt,
    operation.entityType,
    operation.entityId,
    operation.action,
    JSON.stringify(operation.payload),
    operation.status,
    operation.error ?? '',
  ])
  const response = await fetch(`${sheetsApi}/${spreadsheetId}/values/App_Sync_Log!A:H:append?${new URLSearchParams({ valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' })}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ values }),
  })
  if (!response.ok) throw new Error(await errorMessage(response, 'Unable to append sync log rows'))
}

export function valueRangesToTables(valueRanges: Array<{ range: string; values?: string[][] }>): SheetTables {
  return Object.fromEntries(valueRanges.map((valueRange) => {
    const tab = tabNameFromRange(valueRange.range) ?? valueRange.range.split('!')[0].replace(/^'/, '').replace(/'$/, '')
    return [tab, rowsToObjects(valueRange.values ?? [])]
  }))
}

function quoteSheetName(title: string): string {
  return `'${title.replace(/'/g, "''")}'`
}

function tabNameFromRange(range: string): string | undefined {
  const tab = range.split('!')[0]
  if (!tab) return undefined
  return tab.replace(/^'/, '').replace(/'$/, '').replace(/''/g, "'")
}

function rowsToObjects(values: string[][]) {
  const [headers = [], ...rows] = values
  return rows
    .filter((row) => row.some((cell) => String(cell).trim()))
    .map((row) => Object.fromEntries(headers.map((header, index) => [String(header).trim(), normalize(row[index])])))
}

function normalize(value?: string) {
  const trimmed = String(value ?? '').trim()
  return trimmed || undefined
}

async function errorMessage(response: Response, fallback: string) {
  try {
    const json = await response.json() as { error?: { message?: string } }
    return json.error?.message ?? `${fallback}: ${response.status}`
  } catch {
    return `${fallback}: ${response.status}`
  }
}
