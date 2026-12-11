import * as XLSX from 'xlsx'
import { describe, expect, it, vi } from 'vitest'
import { buildSampleTrip, isSampleTrip, sampleTripTables } from '../data/sampleTrip'
import { isFileSource, previewTripImportFromFile, readWorkbookSheets } from './fileImport'

function fileFrom(name: string, data: ArrayBuffer | Uint8Array) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  return { name, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }
}

function workbookFile(name: string, sheets: Record<string, unknown[][]>) {
  const workbook = XLSX.utils.book_new()
  for (const [title, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), title)
  return fileFrom(name, XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
}

function tablesToWorkbook(start: Date) {
  const tables = sampleTripTables(start)
  return Object.fromEntries(Object.entries(tables).map(([tab, rows]) => {
    const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))]
    return [tab, [headers, ...rows.map((row) => headers.map((header) => row[header] ?? ''))]]
  }))
}

describe('sample trip', () => {
  it('builds a complete made-up trip that starts on the given day', () => {
    const trip = buildSampleTrip(new Date(2030, 0, 15))
    expect(isSampleTrip(trip)).toBe(true)
    expect(trip.config.tripName).toBe('Lisbon and Porto (sample)')
    expect(trip.days.map((day) => day.date)).toEqual(['2030-01-15', '2030-01-16', '2030-01-17', '2030-01-18', '2030-01-19', '2030-01-20'])
    expect(trip.days[0]).toMatchObject({ city: 'Lisbon', country: 'Portugal', timezone: 'Europe/Lisbon', sleepStayId: 'stay_lisbon' })
    expect(trip.stays.map((stay) => stay.name)).toEqual(['Sample guesthouse', 'Sample apartment'])
    expect(trip.transports).toHaveLength(1)
    expect(trip.transports[0]).toMatchObject({ mode: 'train', dayId: 'day_4', departureTimeLocal: '11:39' })
    expect(trip.activities.length).toBeGreaterThanOrEqual(15)
    expect(trip.activities.every((activity) => activity.coordinates)).toBe(true)
    expect(trip.attachments).toHaveLength(0)
    expect(trip.recommendations.length).toBeGreaterThan(0)
  })
})

describe('opening a trip from a spreadsheet file', () => {
  it('loads a workbook with structured App_* tabs without any network call', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const preview = await previewTripImportFromFile(workbookFile('Weekend.xlsx', tablesToWorkbook(new Date(2031, 5, 1))))
    vi.unstubAllGlobals()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(preview.source).toBe('file')
    expect(isFileSource(preview.spreadsheetId)).toBe(true)
    expect(preview.trip.config.tripName).toBe('Lisbon and Porto (sample)')
    expect(preview.trip.days).toHaveLength(6)
    expect(preview.trip.days[0].date).toBe('2031-06-01')
    expect(preview.trip.activities.length).toBeGreaterThanOrEqual(15)
  })

  it('sorts a simple Date, City, Title sheet into days and plans', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
    const csv = new TextEncoder().encode([
      'Date,City,Time,Title,Notes',
      '2031-03-02,Kyoto,09:00,Fushimi Inari Shrine,Go early',
      '2031-03-02,Kyoto,13:00,Lunch in Nishiki Market,',
      '2031-03-03,Osaka,10:00,Osaka Castle,',
    ].join('\n'))
    const preview = await previewTripImportFromFile(fileFrom('Japan spring.csv', csv))
    vi.unstubAllGlobals()
    expect(preview.trip.config.tripName).toBe('Japan spring')
    expect(preview.trip.days.map((day) => [day.date, day.city])).toEqual([['2031-03-02', 'Kyoto'], ['2031-03-03', 'Osaka']])
    expect(preview.trip.activities.map((activity) => activity.title)).toEqual(expect.arrayContaining(['Fushimi Inari Shrine', 'Osaka Castle']))
  })

  it('reads real date and time cells as ISO dates and 24-hour times', () => {
    // Excel stores a calendar date as whole days since 1899-12-30.
    const serial = (Date.UTC(2031, 2, 2) - Date.UTC(1899, 11, 30)) / 86400000
    const sheet = XLSX.utils.aoa_to_sheet([['Date', 'Time'], [serial, 0.375]])
    sheet.A2.z = 'm/d/yy'
    sheet.B2.t = 'n'
    sheet.B2.z = 'h:mm AM/PM'
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, sheet, 'Plan')
    const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx', cellDates: false }) as ArrayBuffer
    const [plan] = readWorkbookSheets(buffer)
    expect(plan.values[1]).toEqual(['2031-03-02', '09:00'])
  })

  it('explains what to fix when a file has no dated rows', async () => {
    const csv = new TextEncoder().encode('Name,Notes\nPassport,Check expiry\n')
    await expect(previewTripImportFromFile(fileFrom('packing.csv', csv))).rejects.toThrow(/No dated plans/)
  })

  it('refuses files over 10 MB', async () => {
    await expect(previewTripImportFromFile({ name: 'huge.xlsx', size: 11 * 1024 * 1024, arrayBuffer: async () => new ArrayBuffer(0) })).rejects.toThrow(/10 MB/)
  })
})

describe('sample files shipped in the repo', () => {
  it('open as trips', async () => {
    const fs = await import('node:fs')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
    const xlsx = fs.readFileSync('samples/sample-trip.xlsx')
    const structured = await previewTripImportFromFile(fileFrom('sample-trip.xlsx', new Uint8Array(xlsx)))
    expect(structured.trip.days).toHaveLength(6)
    expect(structured.trip.days[0].date).toBe('2027-05-10')
    const csv = fs.readFileSync('samples/simple-trip.csv')
    const simple = await previewTripImportFromFile(fileFrom('simple-trip.csv', new Uint8Array(csv)))
    vi.unstubAllGlobals()
    expect(simple.trip.days.map((day) => day.city)).toEqual(['Lisbon', 'Lisbon', 'Porto'])
    expect(simple.trip.activities.length).toBeGreaterThanOrEqual(5)
    expect(simple.trip.activities.map((activity) => activity.title)).toContain('São Jorge Castle')
  }, 60_000)
})
