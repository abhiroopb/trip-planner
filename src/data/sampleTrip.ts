import { buildTripDataFromSheetTables, type SheetTables } from '../services/tripDataBuilder'
import type { TripData } from '../types'

/**
 * An invented sample trip: five days in Lisbon and Porto. The landmarks are
 * real public places; the stays are made up and have no booking details.
 *
 * It uses the same App_* tab layout as a real trip sheet and goes through the
 * same builder, so it doubles as a worked example of the sheet format.
 * Dates start on the day the sample is loaded, so Today always has a plan.
 */
export const SAMPLE_TRIP_ID = 'sample-trip'

interface SampleActivity {
  day: number
  start: string
  end?: string
  title: string
  place: string
  lat: number
  lon: number
  notes?: string
}

const activities: SampleActivity[] = [
  { day: 1, start: '11:00', end: '12:00', title: 'Check-in and drop the bags', place: 'Alfama', lat: 38.7118, lon: -9.1300, notes: 'Sample stay: no booking attached.' },
  { day: 1, start: '13:00', end: '14:30', title: 'Food stop near Largo do Chafariz de Dentro', place: 'Largo do Chafariz de Dentro', lat: 38.7116, lon: -9.1277 },
  { day: 1, start: '15:00', end: '17:00', title: 'São Jorge Castle', place: 'Castelo de São Jorge', lat: 38.7139, lon: -9.1335, notes: 'Go before sunset for the view over the river.' },
  { day: 1, start: '18:30', end: '19:30', title: 'Sunset at Miradouro da Senhora do Monte', place: 'Miradouro da Senhora do Monte', lat: 38.7193, lon: -9.1326 },
  { day: 2, start: '09:30', end: '11:30', title: 'Jerónimos Monastery', place: 'Jerónimos Monastery', lat: 38.6979, lon: -9.2063 },
  { day: 2, start: '12:00', end: '13:00', title: 'Belém Tower', place: 'Belém Tower', lat: 38.6916, lon: -9.2160 },
  { day: 2, start: '13:30', end: '14:30', title: 'Lunch and custard tarts in Belém', place: 'Belém', lat: 38.6975, lon: -9.2030 },
  { day: 2, start: '16:00', end: '18:00', title: 'Walk the LX Factory', place: 'LX Factory', lat: 38.7036, lon: -9.1785 },
  { day: 3, start: '09:00', end: '13:00', title: 'Day trip: Pena Palace, Sintra', place: 'Pena Palace', lat: 38.7876, lon: -9.3906, notes: 'Train from Rossio station, about 40 minutes each way.' },
  { day: 3, start: '14:00', end: '15:30', title: 'Quinta da Regaleira', place: 'Quinta da Regaleira', lat: 38.7963, lon: -9.3960 },
  { day: 3, start: '19:30', end: '21:00', title: 'Dinner in Bairro Alto', place: 'Bairro Alto', lat: 38.7134, lon: -9.1450 },
  { day: 4, start: '15:00', end: '16:00', title: 'Check-in and drop the bags', place: 'Ribeira', lat: 41.1405, lon: -8.6131, notes: 'Sample stay: no booking attached.' },
  { day: 4, start: '16:30', end: '18:00', title: 'Walk the Ribeira waterfront', place: 'Cais da Ribeira', lat: 41.1403, lon: -8.6119 },
  { day: 4, start: '18:30', end: '19:30', title: 'Cross the Dom Luís I Bridge', place: 'Dom Luís I Bridge', lat: 41.1400, lon: -8.6094 },
  { day: 5, start: '10:00', end: '11:00', title: 'Livraria Lello', place: 'Livraria Lello', lat: 41.1469, lon: -8.6149, notes: 'Timed entry; buy a ticket on the day.' },
  { day: 5, start: '11:30', end: '12:30', title: 'Clérigos Tower', place: 'Clérigos Tower', lat: 41.1458, lon: -8.6140 },
  { day: 5, start: '15:00', end: '16:30', title: 'Port cellar tour in Gaia', place: 'Vila Nova de Gaia', lat: 41.1375, lon: -8.6131 },
  { day: 5, start: '19:00', end: '20:30', title: 'Dinner by the river', place: 'Cais da Ribeira', lat: 41.1403, lon: -8.6119 },
]

function isoDate(base: Date, offsetDays: number): string {
  const date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function sampleTripTables(start = new Date()): SheetTables {
  const d = (n: number) => isoDate(start, n - 1)
  const days = [
    { day_id: 'day_1', date: d(1), location: 'Lisbon', summary: 'Arrive in Lisbon', stay_id: 'stay_lisbon' },
    { day_id: 'day_2', date: d(2), location: 'Lisbon', summary: 'Belém and the riverside', stay_id: 'stay_lisbon' },
    { day_id: 'day_3', date: d(3), location: 'Lisbon', summary: 'Day trip to Sintra', stay_id: 'stay_lisbon' },
    { day_id: 'day_4', date: d(4), location: 'Porto', summary: 'Transition: train to Porto', stay_id: 'stay_porto' },
    { day_id: 'day_5', date: d(5), location: 'Porto', summary: 'Porto old town', stay_id: 'stay_porto' },
    { day_id: 'day_6', date: d(6), location: 'Porto', summary: 'Leave Porto' },
  ].map((row) => ({ ...row, source_sheet: 'Sample trip' }))
  return {
    App_Config: [
      { key: 'trip_name', value: 'Lisbon and Porto (sample)' },
      { key: 'trip_uid', value: SAMPLE_TRIP_ID },
      { key: 'source_instance_id', value: SAMPLE_TRIP_ID },
      { key: 'schema_version', value: '1' },
    ],
    App_Days: days,
    App_Transport: [
      {
        transport_id: 'transport_lisbon_porto',
        mode: 'Train',
        depart_date: d(4),
        from: 'Lisboa Santa Apolónia',
        to: 'Porto Campanhã',
        depart_time: '11:39',
        arrival_time: '14:28',
        carrier: 'CP Alfa Pendular',
        details: 'Lisbon → Porto',
        notes: 'Sample train: no ticket attached.',
      },
    ],
    App_Stays: [
      { stay_id: 'stay_lisbon', location: 'Lisbon', address: 'Sample guesthouse\nAlfama, Lisbon', arrival_date: d(1), departure_date: d(4) },
      { stay_id: 'stay_porto', location: 'Porto', address: 'Sample apartment\nRibeira, Porto', arrival_date: d(4), departure_date: d(6) },
    ],
    App_Activities: activities.map((item, index) => ({
      activity_id: `activity_${String(index + 1).padStart(2, '0')}`,
      day_id: `day_${item.day}`,
      title: item.title,
      raw_text: [item.title, item.notes].filter(Boolean).join('\n'),
      start_time: item.start,
      end_time: item.end,
      enriched_place_name: item.place,
      latitude: String(item.lat),
      longitude: String(item.lon),
      source_sheet: 'Sample trip',
    })),
    App_Attachments: [],
    App_Issues: [],
    Food: [
      { Location: 'Lisbon', 'Things to Eat': 'Pastel de nata', 'Things to Do': 'Ride tram 28' },
      { Location: 'Porto', 'Things to Eat': 'Francesinha', 'Things to Do': 'Jardins do Palácio de Cristal' },
    ],
  }
}

export function buildSampleTrip(start = new Date()): TripData {
  return buildTripDataFromSheetTables(sampleTripTables(start), SAMPLE_TRIP_ID)
}

export function isSampleTrip(trip: TripData): boolean {
  return trip.config.spreadsheetId === SAMPLE_TRIP_ID || trip.config.tripUid === SAMPLE_TRIP_ID
}
