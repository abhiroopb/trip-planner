import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchTripFromGoogleSheets, listGoogleSpreadsheets, previewTripImportFromGoogleSheets } from './googleSheets'
import { requiredSheetTabs } from './sheets'
import type { UserSession } from '../types'

const session: UserSession = {
  accessToken: 'token',
  expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  scope: 'https://www.googleapis.com/auth/spreadsheets',
}

describe('Google Sheets live import', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fails with a clear message when a connected sheet is missing required App tabs', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      sheets: [{ properties: { title: 'Planning' } }, { properties: { title: 'Hotels' } }],
    })))

    await expect(fetchTripFromGoogleSheets(session, 'sheet123')).rejects.toThrow('missing required app tabs: App_Config')
  })

  it('lists accessible spreadsheets through Drive metadata for picker-style selection', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      expect(url).toContain('drive/v3/files')
      expect(url).toContain('mimeType')
      return jsonResponse({ files: [{ id: 'sheet123', name: 'Italy Trip', modifiedTime: '2026-05-01T00:00:00Z' }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(listGoogleSpreadsheets(session)).resolves.toEqual([
      { id: 'sheet123', name: 'Italy Trip', modifiedTime: '2026-05-01T00:00:00Z' },
    ])
  })

  it('loads required tabs and skips optional Food when that tab is absent', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('values:batchGet')) {
        expect(url).not.toContain('Food!A%3AZ')
        return jsonResponse({
          valueRanges: [
            valueRange('App_Days', [['day_id', 'date', 'location', 'summary', 'stay_id'], ['day_001', '2026-05-22', 'Venice', 'Arrive', 'stay_001']]),
            valueRange('App_Stays', [['stay_id', 'location', 'address', 'arrival_date', 'departure_date'], ['stay_001', 'Venice', 'Hotel Antiche Figure', '2026-05-22', '2026-05-23']]),
            valueRange('App_Config', [['key', 'value'], ['trip_uid', 'test-trip']]),
            valueRange('App_Transport', [['transport_id']]),
            valueRange('App_Activities', [['activity_id']]),
            valueRange('App_Attachments', [['attachment_id']]),
            valueRange('App_Issues', [['issue_id']]),
            valueRange('App_Sync_Log', [['operation_id']]),
          ],
        })
      }
      return jsonResponse({ sheets: requiredSheetTabs.map((title) => ({ properties: { title } })) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const trip = await fetchTripFromGoogleSheets(session, 'sheet123')

    expect(trip.days).toHaveLength(1)
    expect(trip.config.spreadsheetId).toBe('sheet123')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('previews a structured sheet before replacing local trip data', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('values:batchGet')) {
        return jsonResponse({
          valueRanges: [
            valueRange('App_Days', [['day_id', 'date', 'location', 'summary', 'stay_id'], ['day_001', '2026-05-22', 'Venice', 'Arrive', 'stay_001']]),
            valueRange('App_Stays', [['stay_id', 'location', 'address', 'arrival_date', 'departure_date'], ['stay_001', 'Venice', 'Hotel', '2026-05-22', '2026-05-23']]),
            valueRange('App_Config', [['key', 'value'], ['trip_uid', 'preview-trip']]),
            valueRange('App_Transport', [['transport_id']]),
            valueRange('App_Activities', [['activity_id']]),
            valueRange('App_Attachments', [['attachment_id']]),
            valueRange('App_Issues', [['issue_id']]),
            valueRange('App_Sync_Log', [['operation_id']]),
          ],
        })
      }
      return jsonResponse({ sheets: requiredSheetTabs.map((title) => ({ properties: { title } })) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const preview = await previewTripImportFromGoogleSheets(session, 'sheet123', 'Italy Trip')

    expect(preview.trip.days).toHaveLength(1)
    expect(preview.prepared).toBeUndefined()
    expect(preview.missingRequiredTabs).toEqual([])
  })
})

function valueRange(tab: string, values: string[][]) {
  return { range: `${tab}!A:Z`, values }
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}
