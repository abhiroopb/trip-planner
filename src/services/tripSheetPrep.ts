import { geocodePlace } from './geocoding'
import { fetchPlaceEnrichment } from './placeEnrich'
import { inferCategory, normalizeMode, normalizeTime, parseActivityRow, parseDate } from './tripRules'
import { requiredSheetTabs } from './sheets'

export type SheetTable = Record<string, string | undefined>[]
export type PreparedTables = Record<string, SheetTable>

export interface RawSheet {
  title: string
  values: string[][]
}

export interface PrepareTripOptions {
  spreadsheetId: string
  spreadsheetName?: string
  generatedAt?: string
  enrichLimit?: number
}

export interface PreparedTripSheet {
  tables: PreparedTables
  stats: {
    days: number
    stays: number
    transports: number
    activities: number
    attachments: number
    enriched: number
    geocoded: number
  }
  warnings: string[]
}

interface RawRow {
  sheetName: string
  rowIndex: number
  values: string[]
  object: Record<string, string | undefined>
}

interface RowContext {
  date?: string
  city?: string
}

type RowKind = 'activity' | 'transport' | 'stay' | 'attachment' | 'section' | 'unknown'

const HEADER_ALIASES: Record<string, string[]> = {
  date: ['date', 'day', 'itinerary date', 'event date', 'travel date'],
  city: ['city', 'destination', 'area', 'region', 'base'],
  place: ['place', 'venue', 'address', 'location', 'where', 'map', 'google maps', 'location name'],
  title: ['title', 'activity', 'event', 'name', 'what', 'item', 'summary', 'description'],
  details: ['details', 'notes', 'note', 'description', 'comments', 'instructions', 'memo'],
  type: ['type', 'category', 'kind', 'item type'],
  mode: ['mode', 'transport mode', 'travel mode'],
  from: ['from', 'origin', 'departure', 'depart', 'departure from', 'start location'],
  to: ['to', 'destination', 'arrival', 'arrive', 'arrival to', 'end location'],
  start: ['start', 'start time', 'time', 'when', 'begin', 'opens', 'reservation time'],
  end: ['end', 'end time', 'finish', 'closes'],
  depart_date: ['depart date', 'departure date', 'flight date', 'train date'],
  depart_time: ['depart time', 'departure time', 'departure', 'leaves'],
  arrival_date: ['arrival date', 'arrive date'],
  arrival_time: ['arrival time', 'arrive time', 'lands', 'arrives'],
  check_in: ['check in', 'check-in', 'checkin', 'arrival date', 'stay start'],
  check_out: ['check out', 'check-out', 'checkout', 'departure date', 'stay end'],
  hotel: ['hotel', 'stay', 'lodging', 'accommodation', 'airbnb', 'property'],
  link: ['link', 'url', 'pdf', 'document', 'attachment', 'booking link', 'ticket link', 'confirmation link'],
  confirmation: ['confirmation', 'confirmation no', 'confirmation number', 'booking', 'booking reference', 'reference', 'ref'],
  carrier: ['carrier', 'operator', 'airline', 'company', 'train company'],
  number: ['number', 'flight', 'train', 'service', 'flight number', 'train number'],
  seat: ['seat', 'seats'],
  coach: ['coach', 'carriage', 'car', 'wagon'],
  cabin: ['cabin'],
  contact: ['contact', 'phone', 'email', 'host'],
}
const KNOWN_HEADERS = new Set(Object.values(HEADER_ALIASES).flatMap((aliases) => aliases.map(normalizeKey)))
const GENERIC_SHEET_RE = /^(sheet\d+|notes?|todo|to do|links?|packing|budget|overview|summary|transport|transit|flights?|trains?|ferries|hotels?|stays?|lodging|documents?|tickets?)$/i
const CITY_SECTION_RE = /^(?:agenda|itinerary|travel|trip)?\s*[-–—:]?\s*([A-Z][A-Za-zÀ-ÿ' .]+)$/
const SECTION_CITY_STOP_RE = /^(?:pack|bring|book|buy|research|check|call|email|todo|to do|note|notes|things?|draft|private)\b/i
const SECTION_WORD_RE = /^(?:morning|afternoon|evening|night|today|tomorrow|travel day|activities|hotels?|stays?|transport|flights?|trains?|tickets?|documents?)$/i
const DATE_RANGE_RE = /(\d{4}-\d{2}-\d{2}|\d{1,2}[/-](?:\d{1,2}|\w{3})[/-]\d{4}|\w{3,9}\s+\d{1,2},?\s+\d{4})\s*(?:to|through|until|[-–—])\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[/-](?:\d{1,2}|\w{3})[/-]\d{4}|\w{3,9}\s+\d{1,2},?\s+\d{4})/i
const ROUTE_RE = /(.+?)\s*(?:→|->| to )\s*(.+)/i

export async function prepareTripSheetTablesFromRawSheets(
  rawSheets: RawSheet[],
  options: PrepareTripOptions,
): Promise<PreparedTripSheet> {
  const generatedAt = options.generatedAt ?? new Date().toISOString()
  const sourceSheets = rawSheets.filter((sheet) => !sheet.title.startsWith('App_'))
  const rows = sourceSheets.flatMap(rowsFromSheet)
  const warnings: string[] = []

  const dayKeys = new Map<string, { id: string; date: string; city: string; summary: string; source: string; stayId?: string }>()
  const stays: SheetTable = []
  const transports: SheetTable = []
  const activities: SheetTable = []
  const attachments: SheetTable = []
  const prepTasks: SheetTable = []

  const getDay = (date?: string, city?: string, source?: string) => {
    const parsedDate = parseDate(date)
    const resolvedCity = clean(city) || sourceCity(source) || 'Trip'
    if (!parsedDate) return undefined
    const key = `${parsedDate}|${resolvedCity}`
    const existing = dayKeys.get(key)
    if (existing) return existing.id
    const id = `day_${String(dayKeys.size + 1).padStart(3, '0')}`
    dayKeys.set(key, { id, date: parsedDate, city: resolvedCity, summary: `Generated from ${source ?? 'sheet'}`, source: source ?? 'sheet' })
    return id
  }

  let context: RowContext = {}
  let contextSheet = ''
  for (const row of rows) {
    if (row.sheetName !== contextSheet) {
      context = {}
      contextSheet = row.sheetName
    }
    const text = rowText(row)
    if (!text || text.length < 2) continue
    const section = sectionContext(row, context)
    if (section.date || section.city) context = { ...context, ...section }
    const kind = classifyRow(row)
    if (kind === 'section') continue
    const date = resolveDate(row, context)
    const city = resolveCity(row, context)
    if (date || city) context = { date: date ?? context.date, city: city ?? context.city }
    const dayId = getDay(date, city ?? (kind === 'transport' ? transportDayCity(row) : undefined), row.sheetName)
    const link = findLink(row)
    if (link && /\.pdf(?:$|[?#])/i.test(link)) {
      attachments.push({
        attachment_id: `att_${String(attachments.length + 1).padStart(4, '0')}`,
        category: categoryFromText(text),
        file_name: filenameFromUrl(link),
        url: link,
        date_hint: parseDate(date),
        entity_hint: titleFromRow(row),
      })
    }
    if (kind === 'transport') {
      transports.push(transportRow(row, transports.length + 1, dayId, date))
      continue
    }
    if (kind === 'stay') {
      const stayId = `stay_${String(stays.length + 1).padStart(3, '0')}`
      const dateRange = findDateRange(text)
      const checkIn = firstValue(row, ['check_in', 'arrival_date', 'depart_date']) ?? dateRange?.start ?? date
      const checkOut = firstValue(row, ['check_out', 'departure_date', 'end']) ?? dateRange?.end
      stays.push({
        stay_id: stayId,
        location: city,
        address: firstValue(row, ['place', 'address', 'hotel', 'title']) ?? titleFromRow(row),
        arrival_date: parseDate(checkIn),
        departure_date: parseDate(checkOut),
        contact: firstValue(row, ['contact', 'phone', 'email']),
        booking_url: link,
        google_place_url: googleSearchUrl(titleFromRow(row), city),
        source_sheet: row.sheetName,
      })
      for (const stayDate of datesInStayRange(parseDate(checkIn), parseDate(checkOut))) {
        getDay(stayDate, city, row.sheetName)
      }
      if (dayId) {
        for (const day of dayKeys.values()) {
          if (day.date === parseDate(checkIn) || (checkOut && day.date >= (parseDate(checkIn) ?? '') && day.date < (parseDate(checkOut) ?? ''))) {
            if (citiesCompatible(day.city, city)) day.stayId = stayId
          }
        }
      }
      continue
    }
    if (kind === 'attachment') {
      prepTasks.push(prepTask(prepTasks.length + 1, 'needs_review', `Document row was imported as an attachment only: ${titleFromRow(row)}`, row))
      continue
    }
    if (!dayId) {
      prepTasks.push(prepTask(prepTasks.length + 1, 'needs_review', `Could not place row on a trip day: ${titleFromRow(row)}`, row))
      continue
    }
    const preparedActivity = await activityRow(row, activities.length + 1, dayId, city, options.enrichLimit, activities.length)
    if (!preparedActivity.start_time) {
      prepTasks.push(prepTask(prepTasks.length + 1, 'needs_review', `Untimed itinerary row was left out of the timeline: ${titleFromRow(row)}`, row))
      continue
    }
    activities.push(preparedActivity)
  }

  const days = [...dayKeys.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((day) => ({
      day_id: day.id,
      date: day.date,
      location: day.city,
      summary: day.summary,
      stay_id: day.stayId,
      source_sheet: day.source,
    }))

  if (days.length === 0) warnings.push('No dated itinerary rows were found. Add a Date column or date values to the source sheet.')
  if (activities.length === 0 && transports.length === 0 && stays.length === 0) warnings.push('No activities, stays, or transport rows were recognized from the source tabs.')

  const enriched = activities.filter((row) => row.enriched_description || row.enriched_image_url).length
  const geocoded = activities.filter((row) => row.latitude && row.longitude).length
  return {
    tables: {
      App_Config: [
        { key: 'trip_uid', value: stableId('trip', options.spreadsheetId) },
        { key: 'source_instance_id', value: `sheet-${options.spreadsheetId}` },
        { key: 'schema_version', value: '1' },
        { key: 'trip_name', value: options.spreadsheetName || 'Imported Trip' },
        { key: 'last_full_sync_at', value: generatedAt },
      ],
      App_Days: days,
      App_Transport: transports,
      App_Stays: stays,
      App_Activities: activities,
      App_Attachments: attachments,
      App_Issues: warnings.map((warning, index) => ({ issue_id: `issue_prep_${index + 1}`, severity: 'medium', summary: warning, source: 'Prepare trip sheet' })),
      App_Sync_Log: [],
      App_Prep_Tasks: prepTasks,
    },
    stats: { days: days.length, stays: stays.length, transports: transports.length, activities: activities.length, attachments: attachments.length, enriched, geocoded },
    warnings,
  }
}

export function preparedTableHeaders(tab: string, rows: SheetTable): string[] {
  const preferred: Record<string, string[]> = {
    App_Config: ['key', 'value'],
    App_Days: ['day_id', 'date', 'location', 'summary', 'stay_id', 'source_sheet'],
    App_Transport: ['transport_id', 'day_id', 'depart_date', 'depart_time', 'arrival_date', 'arrival_time', 'from', 'to', 'mode', 'carrier', 'details', 'ref_no', 'seat', 'coach', 'cabin', 'notes', 'status', 'source_sheet'],
    App_Stays: ['stay_id', 'location', 'address', 'arrival_date', 'departure_date', 'contact', 'booking_url', 'image_url', 'rating', 'google_place_url', 'tripadvisor_url', 'yelp_url', 'source_sheet'],
    App_Activities: ['activity_id', 'day_id', 'title', 'raw_text', 'start_time', 'end_time', 'enriched_title', 'enriched_notes', 'enriched_description', 'enriched_image_url', 'enriched_place_name', 'wikipedia_url', 'google_place_url', 'tripadvisor_url', 'yelp_url', 'latitude', 'longitude', 'rating', 'source_sheet'],
    App_Attachments: ['attachment_id', 'category', 'file_name', 'zip_relative_path', 'url', 'date_hint', 'entity_hint'],
    App_Issues: ['issue_id', 'severity', 'summary', 'source', 'notes'],
    App_Sync_Log: ['operation_id', 'created_at', 'entity_type', 'entity_id', 'action', 'payload_json', 'status', 'error'],
    App_Prep_Tasks: ['task_id', 'status', 'summary', 'source'],
  }
  return preferred[tab] ?? [...new Set(rows.flatMap((row) => Object.keys(row)))]
}

function rowsFromSheet(sheet: RawSheet): RawRow[] {
  const values = sheet.values.filter((row) => row.some((cell) => clean(cell)))
  if (values.length === 0) return []
  const headerCandidates = values.slice(0, 25).map((row, index) => ({ index, score: headerScore(row) })).filter((candidate) => candidate.score >= 2)
  const headerIndex = headerCandidates.sort((a, b) => b.score - a.score || a.index - b.index)[0]?.index ?? -1
  const hasHeader = headerIndex >= 0
  const headers = hasHeader ? canonicalHeaders(values[headerIndex]) : []
  const indexedRows = hasHeader
    ? [
      ...values.slice(0, headerIndex).map((row, index) => ({ row, index })).filter(({ row }) => row.some((cell) => isDateLike(cell))),
      ...values.slice(headerIndex + 1).map((row, offset) => ({ row, index: headerIndex + 1 + offset })),
    ]
    : values.map((row, index) => ({ row, index }))
  return indexedRows.map(({ row, index }) => ({
    sheetName: sheet.title,
    rowIndex: index + 1,
    values: row.map((cell) => clean(cell) ?? ''),
    object: hasHeader && index > headerIndex ? Object.fromEntries(headers.map((header, cellIndex) => [header, clean(row[cellIndex])])) : {},
  }))
}

function headerScore(row: string[]) {
  return row.filter((cell) => KNOWN_HEADERS.has(normalizeKey(cell))).length
}

function canonicalHeader(value?: string) {
  const key = normalizeKey(value)
  return Object.entries(HEADER_ALIASES).find(([, aliases]) => aliases.map(normalizeKey).includes(key))?.[0]
}

function canonicalHeaders(headerRow: string[]) {
  const normalized = headerRow.map(normalizeKey)
  const hasFrom = normalized.some((key) => ['from', 'origin', 'departurefrom', 'startlocation'].includes(key))
  return headerRow.map((cell) => {
    const key = normalizeKey(cell)
    if (hasFrom && ['destination', 'arrivalto', 'endlocation'].includes(key)) return 'to'
    if (['departuretime', 'departs', 'departtime', 'leaves'].includes(key)) return 'depart_time'
    if (['arrivaltime', 'arrivetime', 'lands', 'arrives'].includes(key)) return 'arrival_time'
    if (key === 'departure' && normalized.some((candidate) => candidate === 'arrival')) return 'depart_time'
    if (key === 'arrival' && normalized.some((candidate) => candidate === 'departure')) return 'arrival_time'
    return canonicalHeader(cell) ?? key
  })
}

function sectionContext(row: RawRow, current: RowContext): RowContext {
  const values = row.values.map((value) => clean(value)).filter(Boolean) as string[]
  if (values.length > 2) return {}
  if (Object.keys(row.object).length > 0 && values.length > 1 && values.some((value) => !isDateLike(value) && !SECTION_WORD_RE.test(value) && !cityFromSection(value))) return {}
  const date = values.map(findDateInText).find(Boolean)
  const nonDate = values.find((value) => !findDateInText(value) && !SECTION_WORD_RE.test(value))
  const city = nonDate ? cityFromSection(nonDate) : undefined
  if (!date && !city) return {}
  return { date: date ?? current.date, city: city ?? current.city }
}

function classifyRow(row: RawRow): RowKind {
  const text = rowText(row)
  const values = row.values.map((value) => clean(value)).filter(Boolean)
  if (values.length <= 2 && (sectionContext(row, {}).date || sectionContext(row, {}).city || SECTION_WORD_RE.test(text))) return 'section'
  const scores: Record<Exclude<RowKind, 'section'>, number> = {
    transport: scoreTransport(row),
    stay: scoreStay(row),
    activity: scoreActivity(row),
    attachment: scoreAttachment(row),
    unknown: 0,
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]) as [Exclude<RowKind, 'section'>, number][]
  const [kind, score] = ranked[0]
  return score > 0 ? kind : 'unknown'
}

function scoreTransport(row: RawRow) {
  const text = rowText(row)
  const explicitType = firstValue(row, ['type', 'mode']) ?? ''
  let score = 0
  if (/\b(flight|train|ferry|bus|taxi|uber|lyft|metro|tram|car|transfer)\b/i.test(explicitType)) score += 4
  if (looksLikeTransport(row)) score += 1
  if (/\b(flight|train|ferry|bus|taxi|uber|lyft|metro|tram|car rental|rental car|transfer|transport)\b/i.test(text)) score += 3
  if (firstValue(row, ['from']) && firstValue(row, ['to'])) score += 4
  if (findRoute(text) && /\b(flight|train|ferry|bus|transfer|depart|arriv|leave|land)\b/i.test(text)) score += 2
  if (firstValue(row, ['mode', 'carrier', 'number'])) score += 1
  return score
}

function scoreStay(row: RawRow) {
  const text = rowText(row)
  let score = 0
  if (firstValue(row, ['hotel'])) score += 5
  if (looksLikeStay(row)) score += 1
  if (/\b(hotel|airbnb|vrbo|bnb|b&b|inn|suite|apartment|lodging|accommodation|villa|relais|resort|booking\.com)\b/i.test(text)) score += 3
  if (firstValue(row, ['check_in']) || firstValue(row, ['check_out'])) score += 4
  if (/\bcheck-?in\b|\bcheck-?out\b/i.test(text) && findDateRange(text)) score += 2
  return score
}

function scoreActivity(row: RawRow) {
  const text = rowText(row)
  const explicitType = firstValue(row, ['type', 'mode']) ?? ''
  if (/\b(flight|train|ferry|bus|taxi|uber|lyft|metro|tram|car|transfer|hotel|stay|lodging|airbnb)\b/i.test(explicitType)) return 0
  let score = 0
  if (firstValue(row, ['title', 'place'])) score += 2
  if (findTimeRange(text) || firstValue(row, ['start'])) score += 2
  if (/\b(museum|gallery|tour|ticket|reservation|wedding|ceremony|reception|restaurant|lunch|dinner|breakfast|walk|visit|see|explore|gelato|wine|tasting)\b/i.test(text)) score += 2
  if (findDate(row.values)) score += 1
  return score
}

function scoreAttachment(row: RawRow) {
  const link = findLink(row)
  if (!link) return 0
  return /\.pdf(?:$|[?#])/i.test(link) ? 1 : 0
}

function resolveDate(row: RawRow, context: RowContext) {
  return firstValue(row, ['date', 'depart_date', 'arrival_date', 'check_in']) ?? findDate(row.values) ?? context.date
}

function resolveCity(row: RawRow, context: RowContext) {
  return firstValue(row, ['city']) ?? context.city ?? sourceCity(row.sheetName)
}

function transportDayCity(row: RawRow): string | undefined {
  const route = findRoute(rowText(row))
  return firstValue(row, ['to']) ?? route?.to ?? firstValue(row, ['from']) ?? route?.from ?? 'Transit'
}

function citiesCompatible(dayCity?: string, stayCity?: string) {
  if (!dayCity || !stayCity) return true
  return normalizePlaceToken(dayCity) === normalizePlaceToken(stayCity)
}

function normalizePlaceToken(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

async function activityRow(row: RawRow, index: number, dayId: string, city?: string, enrichLimit = 20, currentActivityCount = 0): Promise<Record<string, string | undefined>> {
  const raw = rowText(row)
  const parsedRange = findTimeRange(raw)
  const startCell = firstValue(row, ['start', 'depart_time'])
  const startCellRange = findTimeRange(startCell ?? '')
  const explicitStart = startCellRange?.start ?? startCell ?? parsedRange?.start
  const parsed = parseActivityRow(raw, titleFromRow(row), explicitStart)
  const title = firstValue(row, ['title', 'activity', 'event', 'name']) ?? parsed.title
  const placeName = firstValue(row, ['place', 'location', 'venue', 'address']) ?? title
  const start = startCellRange?.start ?? normalizeTime(startCell) ?? parsed.startTime
  const end = normalizeTime(firstValue(row, ['end', 'arrival_time'])) ?? startCellRange?.end ?? parsedRange?.end ?? parsed.endTime
  const shouldEnrich = currentActivityCount < enrichLimit
  const enrichment = shouldEnrich ? await fetchPlaceEnrichment(placeName, city, inferCategory(title, placeName, parsed.notes, raw)) : null
  const geo = shouldEnrich ? await geocodePlace([placeName, city].filter(Boolean).join(', ')) : null
  return {
    activity_id: `act_${String(index).padStart(4, '0')}`,
    day_id: dayId,
    title,
    raw_text: raw,
    start_time: start,
    end_time: end,
    enriched_title: title,
    enriched_notes: parsed.notes,
    enriched_description: enrichment?.description,
    enriched_image_url: enrichment?.imageUrl,
    enriched_place_name: placeName,
    wikipedia_url: enrichment?.sourceUrl,
    google_place_url: googleSearchUrl(placeName, city),
    latitude: geo ? String(geo.latitude) : undefined,
    longitude: geo ? String(geo.longitude) : undefined,
    source_sheet: `${row.sheetName} row ${row.rowIndex}`,
  }
}

function transportRow(row: RawRow, index: number, dayId?: string, date?: string): Record<string, string | undefined> {
  const number = firstValue(row, ['number'])
  const mode = firstValue(row, ['mode', 'type', 'category']) ?? (number && /flight/i.test(row.sheetName) ? 'Flight' : modeFromText(rowText(row)))
  const route = findRoute(rowText(row))
  const from = firstValue(row, ['from', 'origin', 'departure', 'depart']) ?? route?.from
  const to = firstValue(row, ['to', 'destination', 'arrival', 'arrive']) ?? route?.to
  const times = findTimeRange(rowText(row))
  const departCell = firstValue(row, ['depart_time', 'start'])
  const departCellRange = findTimeRange(departCell ?? '')
  return {
    transport_id: `tr_${String(index).padStart(3, '0')}`,
    depart_date: parseDate(firstValue(row, ['depart_date', 'departure date']) ?? date),
    depart_time: departCellRange?.start ?? normalizeTime(departCell) ?? times?.start,
    arrival_date: parseDate(firstValue(row, ['arrival_date', 'arrival date']) ?? date),
    arrival_time: normalizeTime(firstValue(row, ['arrival_time', 'end'])) ?? departCellRange?.end ?? times?.end,
    from,
    to,
    mode: normalizeMode(mode),
    carrier: firstValue(row, ['carrier', 'operator', 'airline', 'company']) ?? mode,
    details: number ?? firstValue(row, ['details', 'confirmation']) ?? titleFromRow(row),
    ref_no: firstValue(row, ['ref', 'ref_no', 'confirmation', 'booking']),
    seat: firstValue(row, ['seat']),
    coach: firstValue(row, ['coach']),
    cabin: firstValue(row, ['cabin']),
    notes: rowText(row),
    status: 'source_imported',
    source_sheet: `${row.sheetName} row ${row.rowIndex}`,
    day_id: dayId,
  }
}

function firstValue(row: RawRow, names: string[]): string | undefined {
  for (const rawName of names) {
    for (const name of [rawName, normalizeKey(rawName)]) {
      if (clean(row.object[name])) return clean(row.object[name])
    }
  }
  return undefined
}

function titleFromRow(row: RawRow): string {
  return firstValue(row, ['title', 'activity', 'event', 'name', 'description', 'details', 'summary', 'hotel', 'stay']) ??
    row.values.find((value) => value && !parseDate(value) && !normalizeTime(value) && !/^https?:\/\//i.test(value)) ??
    `${row.sheetName} row ${row.rowIndex}`
}

function looksLikeTransport(row: RawRow): boolean {
  const text = rowText(row)
  return /\b(flight|train|ferry|bus|taxi|uber|lyft|drive|car rental|rental car|self-drive|transport)\b/i.test(text) ||
    Boolean(firstValue(row, ['from']) && firstValue(row, ['to']))
}

function looksLikeStay(row: RawRow): boolean {
  const text = rowText(row)
  return /\b(hotel|airbnb|vrbo|suite|apartment|lodging|check-?in|check-?out|booking\.com)\b/i.test(text) ||
    Boolean(firstValue(row, ['check_in', 'check in']) || firstValue(row, ['check_out', 'check out']))
}

function rowText(row: RawRow): string {
  return row.values.map((value) => clean(value)).filter(Boolean).join('\n')
}

function findDate(values: string[]): string | undefined {
  return values.map(findDateInText).find(Boolean)
}

function findDateInText(value?: string): string | undefined {
  const text = clean(value)
  if (!text || !isDateLike(text)) return undefined
  const parsed = parseDate(text)
  return parsed && parsed !== text ? parsed : (/^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : undefined)
}

function isDateLike(value?: string): boolean {
  const text = clean(value)
  if (!text) return false
  return /^\d{4}-\d{2}-\d{2}/.test(text) ||
    /^\d{4,6}$/.test(text) ||
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4}\b/i.test(text) ||
    /^\d{1,2}[/-](?:\d{1,2}|\w{3})[/-]\d{4}$/i.test(text)
}

function findDateRange(text: string): { start: string; end: string } | undefined {
  const match = text.match(DATE_RANGE_RE)
  const start = findDateInText(match?.[1])
  const end = findDateInText(match?.[2])
  return start && end ? { start, end } : undefined
}

function findTimeRange(text: string): { start: string; end: string } | undefined {
  const match = text.match(/(^|\D)(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:[-–—]|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)(?!\d)/i)
  if (!match) return undefined
  const [, , rawStart, rawEnd] = match
  if (!/[:]|\b(?:am|pm)\b/i.test(`${rawStart} ${rawEnd}`)) return undefined
  const suffix = rawEnd.match(/\b(am|pm)\b/i)?.[1]
  const start = normalizeTime(suffix && !/\b(am|pm)\b/i.test(rawStart) ? `${rawStart} ${suffix}` : rawStart)
  const end = normalizeTime(rawEnd)
  return start && end ? { start, end } : undefined
}

function findRoute(text: string): { from: string; to: string } | undefined {
  const line = text.split('\n').find((candidate) => ROUTE_RE.test(candidate))
  const match = line?.match(ROUTE_RE)
  const from = clean(match?.[1]?.replace(/^(?:flight|train|ferry|bus|transfer|route)\s*/i, ''))
  const to = clean(match?.[2]?.replace(/\s+(?:flight|train|ferry|bus|transfer)$/i, ''))
  return from && to && from.length <= 80 && to.length <= 80 ? { from, to } : undefined
}

function cityFromSection(value: string): string | undefined {
  const match = value.match(CITY_SECTION_RE)
  const city = clean(match?.[1])
  if (!city || SECTION_WORD_RE.test(city) || SECTION_CITY_STOP_RE.test(city) || isDateLike(city) || /^https?:\/\//i.test(city)) return undefined
  return city
}

function prepTask(index: number, status: string, summary: string, row: RawRow): Record<string, string | undefined> {
  return {
    task_id: `prep_${String(index).padStart(3, '0')}`,
    status,
    summary,
    source: `${row.sheetName} row ${row.rowIndex}`,
  }
}

function datesInStayRange(checkIn?: string, checkOut?: string): string[] {
  if (!checkIn || !checkOut || checkOut <= checkIn) return checkIn ? [checkIn] : []
  const dates: string[] = []
  const cursor = new Date(`${checkIn}T00:00:00Z`)
  const end = new Date(`${checkOut}T00:00:00Z`)
  while (!Number.isNaN(cursor.valueOf()) && cursor < end && dates.length < 90) {
    dates.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return dates
}

function findLink(row: RawRow): string | undefined {
  return firstValue(row, ['link', 'url', 'booking_url', 'booking url']) ?? row.values.find((value) => /^https?:\/\//i.test(value))
}

function filenameFromUrl(url: string): string {
  try {
    const parsed = new URL(url)
    return decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || 'Document.pdf')
  } catch {
    return 'Document.pdf'
  }
}

function categoryFromText(text: string): string {
  if (/hotel|airbnb|stay|booking/i.test(text)) return 'Hotels'
  if (/flight|train|ferry|boarding|transport/i.test(text)) return 'Transport'
  if (/ticket|museum|tour|admission/i.test(text)) return 'Tickets'
  return 'Documents'
}

function googleSearchUrl(name?: string, city?: string): string | undefined {
  const query = [name, city].filter(Boolean).join(' ')
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : undefined
}

function modeFromText(text: string): string {
  if (/flight|airline|airport/i.test(text)) return 'Flight'
  if (/train|rail/i.test(text)) return 'Train'
  if (/ferry|boat/i.test(text)) return 'Ferry'
  if (/bus|coach/i.test(text)) return 'Bus'
  if (/taxi|uber|lyft/i.test(text)) return 'Taxi'
  if (/car|drive|rental/i.test(text)) return 'Car'
  return 'Other'
}

function sourceCity(sheetName?: string): string | undefined {
  const cleaned = clean(sheetName)?.replace(/^agenda\s*-\s*/i, '').replace(/^travel\s*\+\s*/i, '')
  if (!cleaned || GENERIC_SHEET_RE.test(cleaned)) return undefined
  return cleaned
    .split(/[–—-]/)
    .map((part) => part.trim())
    .find((part) => part && !GENERIC_SHEET_RE.test(part) && !SECTION_WORD_RE.test(part))
}

function normalizeKey(value?: string): string {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function clean(value?: string): string | undefined {
  const trimmed = String(value ?? '').trim()
  return trimmed || undefined
}

function stableId(prefix: string, value: string): string {
  return `${prefix}_${btoa(value).replace(/[^a-z0-9]/gi, '').slice(0, 16).toLowerCase()}`
}

export function appTabsFromPreparedTables(tables: PreparedTables): string[] {
  return requiredSheetTabs.filter((tab) => tab in tables)
}
