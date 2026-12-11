import { describe, expect, it } from 'vitest'
import { buildTripDataFromSheetTables, type SheetTables } from './tripDataBuilder'
import { inferCategory, inferRecommendationCategory, isExploreRecommendationCandidate, normalizeTime, parseActivityRow, parseDate, travelDurationLabel } from './tripRules'

describe('trip ingestion rules', () => {
  it('prioritizes the primary title/location when classifying activities', () => {
    expect(inferCategory(
      'Crown Jewels at Tower of London',
      'Tower of London',
      'Dinner later at a restaurant',
      'Crown Jewels at Tower of London\nDinner later at a restaurant',
    )).toBe('museum')

    expect(inferCategory(
      'Breakfast at Hotel',
      'Sample Country Relais',
      'Relax at the hotel before the concert',
      'Breakfast at Hotel',
    )).toBe('lodging')
  })

  it('parses times from itinerary prose instead of requiring repeated manual cleanup', () => {
    expect(normalizeTime('1:30 pm')).toBe('13:30')
    expect(parseActivityRow('Dinner\n10:00 - 11:30 pm\nAcqua Al 2', 'Dinner', undefined)).toMatchObject({
      title: 'Dinner',
      startTime: '22:00',
      endTime: '23:30',
    })
  })

  it('parses Excel serial dates from generated sheets and live sheet rows', () => {
    expect(parseDate('46134')).toBe('2026-04-22')
    expect(parseDate(46134)).toBe('2026-04-22')
  })

  it('computes fixed journey durations across timezones', () => {
    expect(travelDurationLabel({
      date: '2026-05-22',
      departureTimeLocal: '17:25',
      arrivalTimeLocal: '11:45',
      departureIata: 'SFO',
      arrivalIata: 'LHR',
    })).toBe('10h 20m')
  })

  it('keeps Explore recommendation ingestion traveler-relevant and avoids infrastructure clutter', () => {
    expect(isExploreRecommendationCandidate('Peggy Guggenheim Collection', 'Venice', [{ id: 'day_1', date: '2026-05-01', city: 'Venice', dayMode: 'city', sourceRefs: [] }])).toBe(true)
    expect(isExploreRecommendationCandidate('Venice Parking Garage', 'Venice', [{ id: 'day_1', date: '2026-05-01', city: 'Venice', dayMode: 'city', sourceRefs: [] }])).toBe(false)
    expect(isExploreRecommendationCandidate('Central train station', 'Transit', [{ id: 'day_2', date: '2026-05-02', city: 'Transit', dayMode: 'travel', sourceRefs: [] }])).toBe(true)
    expect(inferRecommendationCategory('Natural History Museum', 'London')).toBe('museum')
  })

  it('builds future sheet data with durable stay/activity/attachment rules', () => {
    const trip = buildTripDataFromSheetTables(futureTripTables(), 'future-sheet', '2026-01-01T00:00:00Z')

    const veniceDay = trip.days.find((day) => day.id === 'day_002')
    const florenceHotel = trip.stays.find((stay) => stay.id === 'stay_florence')
    const car = trip.transports.find((transport) => transport.id === 'tr_car')
    const hotelPdf = trip.attachments.find((attachment) => attachment.id === 'att_hotel')
    const duomoPdf = trip.attachments.find((attachment) => attachment.id === 'att_duomo')
    const cityDoc = trip.attachments.find((attachment) => attachment.id === 'att_citydoc')
    const duomo = trip.activities.find((activity) => activity.id === 'act_duomo')
    const hotelBreakfast = trip.activities.find((activity) => activity.id === 'act_breakfast')

    expect(veniceDay?.sleepStayId).toBe('stay_venice')
    expect(florenceHotel?.name).toBe('Florence Rental')
    expect(car?.attachments).not.toContain('att_hotel')
    expect(hotelPdf).toMatchObject({ entityType: 'stay', entityId: 'stay_florence' })
    expect(duomoPdf).toMatchObject({ entityType: 'activity', entityId: 'act_duomo' })
    expect(cityDoc).toMatchObject({ entityType: 'day', entityId: 'day_001' })
    expect(duomo?.category).toBe('museum')
    expect(hotelBreakfast?.category).toBe('lodging')
  })
})

function futureTripTables(): SheetTables {
  return {
    App_Days: [
      { day_id: 'day_001', date: '2026-05-01', location: 'Venice', summary: 'Arrive', stay_id: 'stay_venice' },
      { day_id: 'day_002', date: '2026-05-02', location: 'Venice', summary: 'Explore', stay_id: 'stay_venice' },
      { day_id: 'day_003', date: '2026-05-03', location: 'Florence', summary: 'Transition', stay_id: 'stay_florence' },
    ],
    App_Stays: [
      { stay_id: 'stay_venice', location: 'Venice', address: 'Sample Canal Hotel\nVenice', arrival_date: '2026-05-01', departure_date: '2026-05-03' },
      { stay_id: 'stay_florence', location: 'Florence', address: '61 Example Road, Florence 50123', booking_source: 'Rental', arrival_date: '2026-05-03', departure_date: '2026-05-05' },
    ],
    App_Transport: [
      { transport_id: 'tr_car', mode: 'Car', carrier: 'Self-drive', from: 'Venice', to: 'Florence', depart_date: '2026-05-03', depart_time: '09:00', arrival_time: '12:00', details: 'Drive Venice → Florence' },
    ],
    App_Activities: [
      { activity_id: 'act_duomo', day_id: 'day_003', title: 'Duomo Tickets', raw_text: '10:00 - 11:00 am\nDuomo Tickets\nDinner later at Trattoria Mario', start_time: '10:00', enriched_place_name: 'Duomo Firenze' },
      { activity_id: 'act_breakfast', day_id: 'day_003', title: 'Breakfast at Hotel', raw_text: '8:00 am\nBreakfast at Hotel', start_time: '08:00', enriched_place_name: 'Florence Rental' },
    ],
    App_Attachments: [
      { attachment_id: 'att_hotel', category: 'Hotels', file_name: '2026-05-03 - Florence Rental Booking.pdf', zip_relative_path: 'Hotels/2026-05-03 - Florence Rental Booking.pdf', date_hint: '2026-05-03' },
      { attachment_id: 'att_duomo', category: 'Tickets', file_name: '2026-05-03 - Duomo Firenze Tickets.pdf', zip_relative_path: 'Tickets/2026-05-03 - Duomo Firenze Tickets.pdf', date_hint: '2026-05-03' },
      { attachment_id: 'att_citydoc', category: 'Venice', file_name: 'Venice entry exemption.pdf', zip_relative_path: 'Venice/Venice entry exemption.pdf' },
    ],
  }
}
