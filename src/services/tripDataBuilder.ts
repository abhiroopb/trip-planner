import type { Activity, Attachment, DataIssue, Recommendation, SourceRef, Stay, Transport, TripData, TripDay } from '../types'
import { flightAwareUrl } from './flightCodes'
import {
  airportCode,
  firstLine,
  inferAttachmentEntityType,
  inferCategory,
  inferCost,
  inferCountry,
  inferDayMode,
  inferLocation,
  inferRecommendationCategory,
  inferTimezone,
  isExploreRecommendationCandidate,
  isFixedCommitment,
  isRequiredAttachment,
  isThirdPartyUrlRelevant,
  linkAttachments,
  normalizeAirport,
  normalizeMode,
  normalizeSeverity,
  normalizeTime,
  parseActivityRow,
  parseDate,
  parseRating,
  resolveStayName,
  travelDurationLabel,
} from './tripRules'

export type SheetTable = Record<string, string | undefined>[]
export type SheetTables = Record<string, SheetTable>

export function buildTripDataFromSheetTables(tables: SheetTables, spreadsheetId: string, generatedAt = new Date().toISOString()): TripData {
  const configRows = Object.fromEntries((tables.App_Config ?? []).map((row) => [String(row.key ?? '').trim(), row.value]))
  const days: TripDay[] = (tables.App_Days ?? []).map((row) => ({
    id: row.day_id ?? stableId('day', row.date, row.location),
    date: parseDate(row.date) ?? '',
    city: row.location,
    country: inferCountry(row.location),
    timezone: inferTimezone(row.location ?? '') ?? inferTimezone(row.summary ?? ''),
    dayMode: inferDayMode(row.summary),
    sleepStayId: row.stay_id,
    sourceRefs: sourceRef(`App_Days · ${row.source_sheet ?? 'live sheet'}`),
  })).filter((day) => day.id && day.date)

  const dayIdForDate = (date?: string) => days.find((day) => day.date === date)?.id

  const transports: Transport[] = (tables.App_Transport ?? []).map((row) => {
    const mode = normalizeMode(row.mode)
    const dayId = dayIdForDate(parseDate(row.depart_date))
    const departureName = normalizeAirport(row.from ?? '')
    const arrivalName = normalizeAirport(row.to ?? '')
    const departureIata = airportCode(row.from)
    const arrivalIata = airportCode(row.to)
    const departureTimeLocal = normalizeTime(row.depart_time)
    const arrivalTimeLocal = normalizeTime(row.arrival_time)
    const parsed = extractSeatCoach(row.notes)
    const terminal = extractTerminalFromNotes(row.notes)
    const detailsLooksLikeNumber = row.details && row.details.length <= 18 && !/\s→\s/.test(row.details)
    const number = detailsLooksLikeNumber ? row.details : undefined
    const longDescription = detailsLooksLikeNumber ? undefined : row.details
    const shortPlace = (name?: string) => (name || '').replace(/\s*\(.*$/, '').trim()
    const title = [
      (row.carrier || '').replace(/\s*\(.*$/, '').trim(),
      number,
      `${shortPlace(row.from)} → ${shortPlace(row.to)}`,
    ].filter(Boolean).join(' · ')
    return {
      id: row.transport_id ?? stableId('transport', row.depart_date, row.carrier, row.details),
      mode,
      title,
      dayId,
      operator: row.carrier,
      number,
      departureName,
      arrivalName,
      departureIata,
      arrivalIata,
      departureTimeLocal,
      arrivalTimeLocal,
      durationLabel: travelDurationLabel({
        date: parseDate(row.depart_date),
        departureTimeLocal,
        arrivalTimeLocal,
        departureIata,
        arrivalIata,
        departureName,
        arrivalName,
        fallbackTimeZone: days.find((day) => day.id === dayId)?.timezone,
      }),
      confirmation: row.ref_no,
      seat: row.seat ?? parsed.seat,
      coach: row.coach ?? parsed.coach,
      cabin: row.cabin,
      departureTerminal: terminal,
      notes: [longDescription, row.notes].filter(Boolean).join('\n') || undefined,
      attachments: [],
      sourceRefs: sourceRef('App_Transport'),
      statusLinks: flightLinks(row),
    }
  }).filter((transport) => transport.id)

  for (const day of days) {
    if (!day.city || !/^transit$/i.test(day.city.trim())) continue
    const transport = transports.find((item) => item.dayId === day.id)
    const from = transport?.departureIata ?? transport?.departureName
    const to = transport?.arrivalIata ?? transport?.arrivalName
    if (from && to) day.city = `${from} → ${to}`
  }

  const stays: Stay[] = (tables.App_Stays ?? []).map((row) => {
    const name = resolveStayName(row)
    const originalName = firstLine(row.address ?? '')
    return {
      id: row.stay_id ?? stableId('stay', row.location, row.arrival_date, row.departure_date),
      name,
      dayIds: days.filter((day) => day.date >= (parseDate(row.arrival_date) ?? '') && day.date < (parseDate(row.departure_date) ?? '')).map((day) => day.id),
      address: row.address,
      checkIn: parseDate(row.arrival_date),
      checkOut: parseDate(row.departure_date),
      contact: row.contact,
      bookingUrl: row.booking_url,
      imageUrl: row.image_url,
      rating: parseRating(row.rating),
      notes: originalName && originalName !== name ? `Full name / address: ${originalName}` : undefined,
      googleMapsUrl: row.google_place_url || undefined,
      yelpUrl: row.yelp_url || undefined,
      tripadvisorUrl: row.tripadvisor_url || undefined,
      attachments: [],
      sourceRefs: sourceRef('App_Stays'),
    }
  }).filter((stay) => stay.id)

  for (const day of days) {
    const overlapping = stays.find((stay) => stay.dayIds.includes(day.id))
    if (overlapping && !day.sleepStayId) day.sleepStayId = overlapping.id
  }

  const dayCityById = new Map(days.map((day) => [day.id, day.city]))
  const activities: Activity[] = (tables.App_Activities ?? [])
    .filter((row) => String(row.start_time ?? '').trim() !== '')
    .map((row) => {
      const parsed = parseActivityRow(row.raw_text, row.title, row.start_time)
      const title = row.enriched_title || parsed.title
      const notes = row.enriched_notes ?? parsed.notes
      const description = row.enriched_description || undefined
      const wikipediaUrl = row.wikipedia_url || undefined
      const imageUrl = row.enriched_image_url || row.image_url
      const locationName = row.enriched_place_name || inferLocation(title)
      const enrichedStart = normalizeTime(row.enriched_start_time)
      const enrichedEnd = normalizeTime(row.enriched_end_time)
      const parsedRangeBad = Boolean(parsed.startTime && parsed.endTime && parsed.startTime > parsed.endTime)
      const start = parsedRangeBad ? (enrichedStart ?? parsed.startTime) : (parsed.startTime || enrichedStart)
      let end = parsedRangeBad
        ? (enrichedEnd ?? parsed.endTime)
        : (normalizeTime(row.end_time) || parsed.endTime || enrichedEnd)
      if (start && end && end < start) end = undefined
      const fixedCommitment = isFixedCommitment(title, row.raw_text ?? '', start)
      return {
        id: row.activity_id ?? stableId('activity', row.day_id, title, start),
        title,
        dayId: row.day_id,
        startTimeLocal: start,
        endTimeLocal: end,
        notes,
        description,
        descriptionSource: wikipediaUrl ? 'Wikipedia' : undefined,
        descriptionSourceUrl: wikipediaUrl,
        category: inferCategory(title, locationName, notes, row.raw_text),
        locationName,
        costLabel: inferCost(row.raw_text),
        paidState: 'unknown' as const,
        bookingState: fixedCommitment ? 'booked' as const : 'optional' as const,
        fixedCommitment,
        movability: fixedCommitment ? 'fixed' as const : 'flexible' as const,
        imageUrl,
        rating: parseRating(row.rating),
        googleMapsUrl: row.google_place_url || undefined,
        yelpUrl: isThirdPartyUrlRelevant(row.yelp_url, dayCityById.get(row.day_id ?? '')) ? row.yelp_url : undefined,
        tripadvisorUrl: isThirdPartyUrlRelevant(row.tripadvisor_url, dayCityById.get(row.day_id ?? '')) ? row.tripadvisor_url : undefined,
        coordinates: parseCoordinates(row.latitude, row.longitude),
        attachments: [],
        sourceRefs: sourceRef(`App_Activities · ${row.source_sheet ?? 'live sheet'}`),
        status: 'active' as const,
        rawText: row.raw_text,
      }
    }).filter((activity) => activity.id)

  const activityTimeIssues: DataIssue[] = []
  for (const activity of activities) {
    if (!activity.startTimeLocal || !activity.endTimeLocal || activity.endTimeLocal >= activity.startTimeLocal) continue
    activityTimeIssues.push({
      id: `issue_invalid_time_${activity.id}`,
      severity: 'medium',
      title: `Invalid time range for ${activity.title}`,
      message: `${activity.startTimeLocal} ends before ${activity.endTimeLocal}; hiding the end time until the source row is corrected.`,
      entityId: activity.id,
      actionLabel: 'Review source row',
      actionTarget: 'data-quality',
    })
    activity.endTimeLocal = undefined
  }

  const attachments: Attachment[] = (tables.App_Attachments ?? []).map((row) => ({
    id: row.attachment_id ?? stableId('attachment', row.zip_relative_path, row.file_name),
    displayName: row.file_name ?? row.zip_relative_path ?? 'Attachment',
    filename: row.file_name ?? row.zip_relative_path ?? 'Attachment',
    sourcePath: row.zip_relative_path,
    localPath: row.url || row.link || (row.zip_relative_path ? `/offline-docs/${row.zip_relative_path.split('/').map(encodeURIComponent).join('/')}` : undefined),
    byteSize: Number(row.file_size_bytes) || undefined,
    mimeType: 'application/pdf',
    offlineStatus: row.zip_relative_path ? 'ready_offline' as const : 'missing' as const,
    requiredOffline: isRequiredAttachment({ category: row.category, sourcePath: row.zip_relative_path, filename: row.file_name }),
    sourceRefs: sourceRef(row.zip_relative_path ?? row.file_name ?? 'App_Attachments', 'pdf'),
    dateHint: parseDate(row.date_hint),
    category: row.category,
    entityHint: row.entity_hint,
    entityType: inferAttachmentEntityType(row.category),
  })).filter((attachment) => attachment.id)

  linkAttachments(attachments, transports, stays, activities, { dayIdForDate, dayCityById, days })

  const recommendations: Recommendation[] = (tables.Food ?? []).flatMap((row, index) => [row['Things to Eat'], row['Things to Do']]
    .filter(Boolean)
    .filter((title) => isExploreRecommendationCandidate(title, row.Location, days))
    .map((title, offset) => ({
      id: `rec_${String(index + 1).padStart(3, '0')}_${offset}`,
      title: title ?? '',
      city: recommendationCity(row.Location, title, days),
      category: offset === 0 ? 'food' : inferRecommendationCategory(title ?? '', row.Location ?? ''),
      sourceRefs: sourceRef('Food'),
      status: 'suggested',
    })))

  const issues: DataIssue[] = (tables.App_Issues ?? [])
    .map<DataIssue>((row) => ({
      id: row.issue_id ?? stableId('issue', row.summary),
      severity: normalizeSeverity(row.severity),
      title: row.summary ?? 'Issue',
      message: [row.source, row.notes].filter(Boolean).join(' · '),
      actionLabel: 'Review',
      actionTarget: 'data-quality',
    }))
    .filter((issue) => !SUPPRESSED_ISSUE_PATTERNS.some((re) => re.test(issue.title ?? '')))
    .concat(activityTimeIssues)

  return {
    config: {
      tripName: configRows.trip_name ?? 'Imported Trip',
      spreadsheetId,
      tripUid: configRows.trip_uid ?? `trip-${spreadsheetId}`,
      sourceInstanceId: configRows.source_instance_id ?? `sheet-${spreadsheetId}`,
      schemaVersion: Number(configRows.schema_version) || 1,
      lastSyncAt: generatedAt,
    },
    days,
    transports,
    stays,
    activities,
    attachments,
    placeGuides: [
      ...stays.map((stay) => placeGuideFor('stay', stay.id, stay.name, stay.address, stay.imageUrl, stay.sourceRefs)),
      ...activities.slice(0, 80).map((activity) => placeGuideFor('activity', activity.id, activity.locationName ?? activity.title, undefined, activity.imageUrl, activity.sourceRefs)),
    ],
    recommendations,
    itineraryLegs: buildItineraryLegs(days, transports, activities),
    issues,
  }
}

const SUPPRESSED_ISSUE_PATTERNS = [
  /Google\/TripAdvisor.*API/i,
  /Existing agenda tabs are freeform/i,
]

function sourceRef(label: string, type: SourceRef['type'] = 'sheet'): SourceRef[] { return [{ type, label, confidence: 'confirmed' }] }
function stableId(prefix: string, ...parts: Array<string | undefined>) { return `${prefix}_${btoa(parts.filter(Boolean).join('|')).replace(/[^a-z0-9]/gi, '').slice(0, 16).toLowerCase()}` }

function recommendationCity(location: string | undefined, title: string | undefined, days: TripDay[]) {
  const knownCities = Array.from(new Set(days
    .flatMap((day) => (day.city ?? '').split(/→|\//g))
    .map((city) => city.trim())
    .filter((city) => city && !/^[A-Z]{3}$/.test(city))))
  const normalizedLocation = normalizeRecommendationCityLabel(location)
  if (normalizedLocation) {
    const city = knownCities.find((candidate) => sameCity(candidate, normalizedLocation))
    if (city) return city
  }
  const normalizedTitle = normalizeRecommendationCityLabel(title)
  if (normalizedTitle) return knownCities.find((candidate) => normalizedTitle.toLowerCase().includes(candidate.toLowerCase()))
  return undefined
}

function normalizeRecommendationCityLabel(value: string | undefined) {
  const normalized = (value ?? '').trim()
  if (!normalized || /^link\s*#?\d*$/i.test(normalized) || /^https?:\/\//i.test(normalized)) return undefined
  return normalized
}

function sameCity(left: string, right: string) {
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const a = normalize(left)
  const b = normalize(right)
  return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)))
}

function extractSeatCoach(notes?: string) {
  const seatMatch = notes?.match(/\b(?:seat|place)\s*([A-Za-z0-9]+)/i)
  const coachMatch = notes?.match(/\b(?:coach|carriage|car|wagon|voiture)\s*([A-Za-z0-9]+)/i)
  return { seat: seatMatch?.[1], coach: coachMatch?.[1] }
}

function extractTerminalFromNotes(notes?: string) {
  const match = notes?.match(/\bTerminal\s+([A-Za-z0-9]+)\b/i) || notes?.match(/\bT(\d{1,2})\b/i)
  if (!match || /^(?:details?|unavailable|info|tba|tbc|tbd)$/i.test(match[1])) return undefined
  return `Terminal ${match[1]}`
}

function parseCoordinates(latitude?: string, longitude?: string) {
  if (!String(latitude ?? '').trim() || !String(longitude ?? '').trim()) return undefined
  const lat = Number(latitude)
  const lon = Number(longitude)
  return Number.isFinite(lat) && Number.isFinite(lon) ? { latitude: lat, longitude: lon } : undefined
}

function flightLinks(row: Record<string, string | undefined>) {
  if (!/flight/i.test(row.mode ?? '')) return []
  const compactNumber = (row.details ?? '').trim().replace(/\s+/g, '').toUpperCase()
  const looksLikeFlightNumber = /^[A-Z0-9]{2,3}\d{1,5}$/.test(compactNumber)
  const fromIata = airportCode(row.from)
  const toIata = airportCode(row.to)
  const depDate = parseDate(row.depart_date)
  const links: { label: string; url: string; requiresOnline: boolean }[] = []
  if (looksLikeFlightNumber) {
    links.push({ label: 'Track flight', url: flightAwareUrl(compactNumber), requiresOnline: true })
    links.push({ label: 'Google flight status', url: `https://www.google.com/search?q=${encodeURIComponent(`${compactNumber} flight status${depDate ? ` ${depDate}` : ''}`)}`, requiresOnline: true })
  } else if (fromIata && toIata) {
    links.push({ label: 'Route on FlightAware', url: `https://flightaware.com/live/findflight?origin=${fromIata}&destination=${toIata}`, requiresOnline: true })
  }
  return links
}

function placeGuideFor(type: 'stay' | 'activity', id: string, title: string, description: string | undefined, imageUrl: string | undefined, sourceRefs: SourceRef[]) {
  return {
    id: `pg_${type}_${id}`,
    linkedEntityId: id,
    linkedEntityType: type,
    title,
    description,
    imageUrl,
    itineraryState: 'planned' as const,
    offlineCacheStatus: 'link_only' as const,
    sourceRefs,
  }
}

function buildItineraryLegs(days: TripDay[], transports: Transport[], activities: Activity[]) {
  return days.flatMap((day) => {
    const items = [
      ...transports.filter((transport) => transport.dayId === day.id).map((item) => ({ id: item.id, time: item.departureTimeLocal })),
      ...activities.filter((activity) => activity.dayId === day.id).map((item) => ({ id: item.id, time: item.startTimeLocal })),
    ].sort((a, b) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99'))
    return items.slice(0, -1).map((item, index) => ({
      id: `leg_${day.id}_${index + 1}`,
      fromEntityId: item.id,
      toEntityId: items[index + 1].id,
      dayId: day.id,
      modes: [
        { mode: 'walking' as const, freshness: 'unknown' as const },
        { mode: 'public_transport' as const, freshness: 'unknown' as const },
        { mode: 'car' as const, freshness: 'unknown' as const },
      ],
    }))
  })
}
