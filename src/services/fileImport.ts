import * as XLSX from 'xlsx'
import { requiredSheetTabs } from './sheets'
import { buildTripDataFromSheetTables } from './tripDataBuilder'
import { valueRangesToTables, type TripImportPreview } from './googleSheets'
import { prepareTripSheetTablesFromRawSheets, type RawSheet } from './tripSheetPrep'

/** Trips opened from a file on the device use ids with this prefix. */
export const FILE_SOURCE_PREFIX = 'file:'

export const acceptedTripFileTypes = '.xlsx,.xls,.ods,.csv,.tsv'

const MAX_FILE_BYTES = 10 * 1024 * 1024

export function isFileSource(spreadsheetId?: string): boolean {
  return Boolean(spreadsheetId?.startsWith(FILE_SOURCE_PREFIX))
}

/**
 * Reads a spreadsheet file (Excel, OpenDocument or CSV) that the user picked
 * on the device and turns it into a trip preview. Nothing leaves the phone
 * except the optional place lookups the sheet preparation already makes.
 */
export async function previewTripImportFromFile(file: Pick<File, 'name' | 'size' | 'arrayBuffer'>): Promise<TripImportPreview> {
  if (file.size > MAX_FILE_BYTES) throw new Error('That file is larger than 10 MB. Save just the trip tabs as a new file and try again.')
  const buffer = await file.arrayBuffer()
  const sheets = readWorkbookSheets(buffer)
  if (sheets.length === 0) throw new Error('No sheets were found in that file.')
  return previewTripFromRawSheets(sheets, file.name)
}

export async function previewTripFromRawSheets(sheets: RawSheet[], fileName: string): Promise<TripImportPreview> {
  const spreadsheetId = `${FILE_SOURCE_PREFIX}${fileName}`
  const spreadsheetName = fileName.replace(/\.[a-z0-9]+$/i, '')
  const titles = sheets.map((sheet) => sheet.title)
  const missingRequiredTabs = requiredSheetTabs.filter((tab) => !titles.includes(tab))

  if (titles.includes('App_Days')) {
    const tables = valueRangesToTables(sheets.map((sheet) => ({ range: `${sheet.title}!A:Z`, values: sheet.values })))
    const trip = buildTripDataFromSheetTables(tables, spreadsheetId)
    if (!tables.App_Config?.some((row) => row.key === 'trip_name')) trip.config.tripName = spreadsheetName
    if (trip.days.length === 0) throw new Error('The App_Days tab has no rows with a date. Add a date to each day and try again.')
    return { spreadsheetId, spreadsheetName, trip, missingRequiredTabs: [], source: 'file' }
  }

  const prepared = await prepareTripSheetTablesFromRawSheets(sheets, { spreadsheetId, spreadsheetName })
  if (prepared.stats.days === 0) {
    throw new Error('No dated plans were found in that file. Add a Date column, plus City and Title columns, then try again.')
  }
  const trip = buildTripDataFromSheetTables(prepared.tables, spreadsheetId)
  if (!trip.config.tripName || trip.config.tripName === 'Imported Trip') trip.config.tripName = spreadsheetName || 'My trip'
  return { spreadsheetId, spreadsheetName, trip, prepared, missingRequiredTabs, source: 'file' }
}

// raw keeps CSV cells as the text the user typed. Without it a CSV date is
// parsed in the phone's time zone and can land on the previous day.
const ZIP_MAGIC = [0x50, 0x4b]
const OLE_MAGIC = [0xd0, 0xcf]

function looksBinary(bytes: Uint8Array): boolean {
  const starts = (magic: number[]) => magic.every((byte, index) => bytes[index] === byte)
  return starts(ZIP_MAGIC) || starts(OLE_MAGIC)
}

export function readWorkbookSheets(buffer: ArrayBuffer): RawSheet[] {
  const bytes = new Uint8Array(buffer)
  // Text files (CSV, TSV) are decoded as UTF-8 here: SheetJS would otherwise
  // read them as Windows-1252 and garble accented place names.
  const options = { cellDates: false, cellNF: true, raw: true } as const
  const workbook = looksBinary(bytes)
    ? XLSX.read(bytes, { ...options, type: 'array' })
    : XLSX.read(new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, ''), { ...options, type: 'string' })
  return workbook.SheetNames.map((title) => ({ title, values: sheetValues(workbook.Sheets[title]) }))
}

function sheetValues(sheet: XLSX.WorkSheet | undefined): string[][] {
  if (!sheet || !sheet['!ref']) return []
  const range = XLSX.utils.decode_range(sheet['!ref'])
  const rows: string[][] = []
  const lastColumn = Math.min(range.e.c, range.s.c + 51)
  const lastRow = Math.min(range.e.r, range.s.r + 4999)
  for (let r = range.s.r; r <= lastRow; r++) {
    const row: string[] = []
    for (let c = range.s.c; c <= lastColumn; c++) {
      row.push(cellText(sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined))
    }
    while (row.length > 0 && row[row.length - 1] === '') row.pop()
    rows.push(row)
  }
  while (rows.length > 0 && rows[rows.length - 1].length === 0) rows.pop()
  return rows
}

function cellText(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return ''
  if (cell.t === 'n' && typeof cell.v === 'number' && typeof cell.z === 'string' && XLSX.SSF.is_date(cell.z)) {
    const value = cell.v
    const hasTime = /h|s/i.test(cell.z.replace(/"[^"]*"/g, ''))
    if (value < 1) return XLSX.SSF.format('hh:mm', value)
    if (hasTime && value % 1 !== 0) return XLSX.SSF.format('yyyy-mm-dd hh:mm', value)
    return XLSX.SSF.format('yyyy-mm-dd', value)
  }
  if (cell.t === 'd' && cell.v instanceof Date) return cell.v.toISOString().slice(0, 10)
  if (cell.t === 'b') return cell.v ? 'TRUE' : 'FALSE'
  return String(cell.w ?? cell.v).trim()
}
