import { describe, expect, it, vi } from 'vitest'
import { prepareTripSheetTablesFromRawSheets } from './tripSheetPrep'
import { buildTripDataFromSheetTables } from './tripDataBuilder'

vi.mock('./placeEnrich', () => ({
  fetchPlaceEnrichment: vi.fn(async (name: string) => ({
    title: name,
    description: `${name} description`,
    imageUrl: `https://example.com/${encodeURIComponent(name)}.jpg`,
    sourceUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(name)}`,
    attribution: 'Wikipedia',
    license: 'CC BY-SA 4.0',
  })),
}))

vi.mock('./geocoding', () => ({
  geocodePlace: vi.fn(async () => ({ latitude: 45.4408, longitude: 12.3155, name: 'Venice' })),
}))

describe('trip sheet preparation', () => {
  it('converts a dated freeform itinerary tab into structured App tabs with safe enrichment', async () => {
    const prepared = await prepareTripSheetTablesFromRawSheets([
      {
        title: 'Venice',
        values: [
          ['Date', 'Time', 'City', 'Type', 'Title', 'Location', 'Notes', 'Link'],
          ['2026-05-22', '09:00', 'Venice', 'Activity', 'Jewish Ghetto walk', 'Ghetto Ebraico', 'Bring camera', 'https://example.com/ticket.pdf'],
          ['2026-05-22', '15:00', 'Venice', 'Train', 'Train to Florence', 'Venezia Santa Lucia', 'Venezia → Firenze', ''],
        ],
      },
    ], { spreadsheetId: 'sheet123', spreadsheetName: 'Italy 2026', generatedAt: '2026-01-01T00:00:00Z' })

    expect(prepared.stats).toMatchObject({ days: 1, activities: 1, transports: 1, attachments: 1, enriched: 1, geocoded: 1 })
    expect(prepared.tables.App_Config).toContainEqual({ key: 'trip_name', value: 'Italy 2026' })
    expect(prepared.tables.App_Activities[0]).toMatchObject({
      day_id: 'day_001',
      title: 'Jewish Ghetto walk',
      enriched_place_name: 'Ghetto Ebraico',
      enriched_description: 'Ghetto Ebraico description',
      google_place_url: expect.stringContaining('google.com/maps/search'),
      latitude: '45.4408',
      longitude: '12.3155',
    })

    const trip = buildTripDataFromSheetTables(prepared.tables, 'sheet123', '2026-01-01T00:00:00Z')
    expect(trip.config.tripName).toBe('Italy 2026')
    expect(trip.days).toHaveLength(1)
    expect(trip.activities[0]).toMatchObject({
      title: 'Jewish Ghetto walk',
      description: 'Ghetto Ebraico description',
      imageUrl: 'https://example.com/Ghetto%20Ebraico.jpg',
      coordinates: { latitude: 45.4408, longitude: 12.3155 },
    })
  })

  it('applies deterministic rules across common future-trip sheet shapes', async () => {
    const prepared = await prepareTripSheetTablesFromRawSheets([
      {
        title: 'Venice',
        values: [
          ['Italy itinerary'],
          ['May 2, 2026'],
          ['When', 'Where', 'What', 'Notes', 'PDF'],
          ['9:00 - 11:00 am', 'Gallerie dell Accademia', 'Accademia museum tickets', 'Booked visit', 'https://example.com/accademia-ticket.pdf'],
          ['13:00', 'Gelato di Natura', 'Gelato stop', 'Optional snack', ''],
        ],
      },
      {
        title: 'Transport',
        values: [
          ['Date', 'Type', 'Route', 'Time', 'Details', 'Confirmation'],
          ['2026-05-03', 'Train', 'Venice → Florence', '10:00 - 12:15', 'Frecciarossa 9401', 'ABC123'],
        ],
      },
      {
        title: 'Hotels',
        values: [
          ['City', 'Hotel', 'Dates', 'Link'],
          ['Florence', 'Casa Campione', '2026-05-03 - 2026-05-05', 'https://example.com/sample-booking.pdf'],
        ],
      },
    ], { spreadsheetId: 'future123', spreadsheetName: 'Future Italy', generatedAt: '2026-01-01T00:00:00Z', enrichLimit: 0 })

    expect(prepared.stats).toMatchObject({ days: 3, activities: 2, transports: 1, stays: 1, attachments: 2 })
    expect(prepared.tables.App_Days).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: '2026-05-02', location: 'Venice' }),
      expect.objectContaining({ date: '2026-05-03', location: 'Florence', stay_id: 'stay_001' }),
      expect.objectContaining({ date: '2026-05-04', location: 'Florence', stay_id: 'stay_001' }),
    ]))
    expect(prepared.tables.App_Activities).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'Accademia museum tickets', start_time: '09:00', end_time: '11:00', enriched_place_name: 'Gallerie dell Accademia' }),
      expect.objectContaining({ title: 'Gelato stop', start_time: '13:00', enriched_place_name: 'Gelato di Natura' }),
    ]))
    expect(prepared.tables.App_Transport[0]).toMatchObject({
      mode: 'train',
      from: 'Venice',
      to: 'Florence',
      depart_time: '10:00',
      arrival_time: '12:15',
      ref_no: 'ABC123',
    })
    expect(prepared.tables.App_Stays[0]).toMatchObject({
      location: 'Florence',
      address: 'Casa Campione',
      arrival_date: '2026-05-03',
      departure_date: '2026-05-05',
    })
    expect(prepared.tables.App_Attachments).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: 'Tickets', entity_hint: 'Accademia museum tickets' }),
      expect.objectContaining({ category: 'Hotels', entity_hint: 'Casa Campione' }),
    ]))
  })

  it('handles long preambles, transport time headers, section dividers, and untimed notes deterministically', async () => {
    const prepared = await prepareTripSheetTablesFromRawSheets([
      {
        title: 'Master Itinerary',
        values: [
          ['Trip notes'], ['Private'], ['Draft'], ['Do not edit'], [''], [''], [''], [''], [''], [''],
          ['Date', 'City', 'Time', 'Place', 'Activity'],
          ['2026-06-01', 'London', '', '', 'Things to maybe research later'],
          ['', 'London', '14:00', 'British Museum', 'British Museum visit'],
          ['', '', '', '', 'Pack adapters'],
        ],
      },
      {
        title: 'Flights - Athens',
        values: [
          ['Date', 'Flight', 'From', 'Destination', 'Departure', 'Arrival'],
          ['2026-06-02', 'XX 123', 'LHR', 'ATH', '09:30', '15:10'],
        ],
      },
    ], { spreadsheetId: 'edge123', generatedAt: '2026-01-01T00:00:00Z', enrichLimit: 0 })

    expect(prepared.tables.App_Activities).toEqual([
      expect.objectContaining({ title: 'British Museum visit', start_time: '14:00', enriched_place_name: 'British Museum' }),
    ])
    expect(prepared.tables.App_Prep_Tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ summary: expect.stringContaining('Untimed itinerary row') }),
    ]))
    expect(prepared.tables.App_Prep_Tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ summary: expect.stringContaining('Pack adapters') }),
    ]))
    expect(prepared.tables.App_Days).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ location: 'Flights' }),
    ]))
    expect(prepared.tables.App_Transport[0]).toMatchObject({
      mode: 'flight',
      from: 'LHR',
      to: 'ATH',
      depart_time: '09:30',
      arrival_time: '15:10',
    })
  })
})
