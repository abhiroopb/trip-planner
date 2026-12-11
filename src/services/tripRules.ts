import type { Activity, Attachment, DataIssue, Stay, Transport, TripDay } from '../types'

export type SheetRow = Record<string, string | number | undefined | null>

const CITY_ALIASES: Record<string, string[]> = {
  venice: ['venice', 'venezia', 'veneto'],
  florence: ['florence', 'firenze', 'tuscany', 'toscana'],
  tuscany: ['tuscany', 'toscana', 'florence', 'firenze', 'siena', 'pisa', 'lucca', 'montepulciano', 'castelnuovo'],
  rome: ['rome', 'roma', 'lazio'],
  athens: ['athens', 'athina', 'attica', 'attiki'],
  santorini: ['santorini', 'thira', 'fira', 'oia', 'imerovigli'],
  london: ['london', 'greater_london', 'westminster', 'camden'],
  manchester: ['manchester', 'greater_manchester'],
  lisbon: ['lisbon', 'lisboa', 'alfama', 'belem', 'sintra'],
  porto: ['porto', 'oporto', 'ribeira', 'gaia'],
}

const IATA_TIMEZONES: Record<string, string> = {
  SFO: 'America/Los_Angeles',
  LHR: 'Europe/London',
  LGW: 'Europe/London',
  STN: 'Europe/London',
  LCY: 'Europe/London',
  MAN: 'Europe/London',
  VCE: 'Europe/Rome',
  FLR: 'Europe/Rome',
  PSA: 'Europe/Rome',
  BLQ: 'Europe/Rome',
  FCO: 'Europe/Rome',
  CIA: 'Europe/Rome',
  JTR: 'Europe/Athens',
  ATH: 'Europe/Athens',
  LIS: 'Europe/Lisbon',
  OPO: 'Europe/Lisbon',
  CDG: 'Europe/Paris',
  MAD: 'Europe/Madrid',
  BCN: 'Europe/Madrid',
  JFK: 'America/New_York',
}

const CITY_TIMEZONES: Record<string, string> = {
  venice: 'Europe/Rome',
  venezia: 'Europe/Rome',
  florence: 'Europe/Rome',
  firenze: 'Europe/Rome',
  tuscany: 'Europe/Rome',
  montepulciano: 'Europe/Rome',
  'castelnuovo berardenga': 'Europe/Rome',
  bologna: 'Europe/Rome',
  pisa: 'Europe/Rome',
  siena: 'Europe/Rome',
  london: 'Europe/London',
  manchester: 'Europe/London',
  santorini: 'Europe/Athens',
  athens: 'Europe/Athens',
  lisbon: 'Europe/Lisbon',
  lisboa: 'Europe/Lisbon',
  sintra: 'Europe/Lisbon',
  porto: 'Europe/Lisbon',
  paris: 'Europe/Paris',
  madrid: 'Europe/Madrid',
  barcelona: 'Europe/Madrid',
  rome: 'Europe/Rome',
  milan: 'Europe/Rome',
}

const CITY_COUNTRIES: Array<[RegExp, string]> = [
  [/London|Manchester|Edinburgh|LHR|LGW|STN|LTN|MAN/i, 'United Kingdom'],
  [/Santorini|Athens|Thira|JTR|ATH/i, 'Greece'],
  [/Lisbon|Lisboa|Sintra|Porto|LIS|OPO/i, 'Portugal'],
  [/Paris|CDG/i, 'France'],
  [/Madrid|Barcelona|MAD|BCN/i, 'Spain'],
  [/Venice|Venezia|Florence|Firenze|Tuscany|Rome|Roma|Milan|Bologna|Pisa|Siena|Lucca|Naples|VCE|FLR|FCO|BLQ|PSA|MXP/i, 'Italy'],
  [/SFO|JFK|New York|San Francisco/i, 'United States'],
]

const ATTACHMENT_TOKEN_STOP_WORDS = new Set([
  '2026', '2025', '2024', '2023', 'pdf', 'ticket', 'tickets', 'confirmation', 'invoice', 'wire', 'transfer',
  'airbnb', 'booking', 'booked', 'quote', 'pass', 'passes', 'boarding', 'completed', 'stato', 'city', 'red',
  'bus', 'san', 'the', 'and', 'for', 'with', 'from', 'to', 'of', 'in', 'at', 'reservation', 'voucher',
])

const MUSEUM_RE = /museum|gallery|duomo|tower|cathedral|basilica|palace|palazzo|church|ghetto|jewels|castle|monastery|temple|archaeolog/i
const TOUR_RE = /tour|experience|horseback|boat|gondola|walk(?:ing)? tour|train|express|day trip|excursion/i
const FOOD_RE = /lunch|dinner|breakfast|brunch|coffee|gelato|restaurant|trattoria|osteria|food|wine|tasting|winery|cafe|bar\b|cocktail/i
const ERRAND_RE = /shopping|market|errand|parking|pharmacy|laundry/i
const LODGING_NAME_RE = /hotel|airbnb|vrbo|bnb|b&b|inn|relais|suites|villa|apartment|house|resort|guesthouse|hostel/i
const LODGING_ACTION_RE = /\bcheck-?in\b|\bcheck-?out\b|arrive at hotel|hotel booking|leave luggage at hotel|luggage at hotel|hotel time|breakfast at (?:the )?(?:hotel|airbnb|villa|relais|bnb|b&b)|relax at (?:the )?(?:hotel|airbnb|villa|relais|bnb|b&b)/i
const FIXED_RE = /ticket|tour|reservation|flight|train|ferry|dinner|lunch|museum|tower|gallery|wine|theatre|theater|booked|\bcheck-?in\b|\bcheck-?out\b|wedding|ceremony|reception/i
const EXPLORE_INFRASTRUCTURE_RE = /\b(?:airport|bus station|car park|garage|parking|platform|railway station|station|taxi rank|train station|tram stop)\b/i

export function parseDate(value?: string | number | null) {
  if (value === undefined || value === null || value === '') return undefined
  const text = String(value).trim()
  if (/^\d{4,6}$/.test(text)) {
    // Excel serial date (days since 1899-12-30 in the common 1900 system).
    // This keeps both the static workbook generator and live-sheet builder
    // resilient if Sheets/XLSX round-trips dates as bare numbers.
    const serial = Number(text)
    const date = new Date(Date.UTC(1899, 11, 30 + serial))
    if (!Number.isNaN(date.valueOf())) return date.toISOString().slice(0, 10)
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10)
  const direct = new Date(`${text} UTC`)
  if (!Number.isNaN(direct.valueOf())) {
    const yr = direct.getUTCFullYear()
    if (yr >= 1900 && yr <= 2200) return direct.toISOString().slice(0, 10)
  }
  const match = text.match(/^(\d{1,2})[-/](\w{3}|\d{1,2})[-/](\d{4})$/i)
  if (!match) return text
  const [, dayOrMonth, monthRaw, year] = match
  const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  const month = Number.isNaN(Number(monthRaw)) ? monthNames.indexOf(monthRaw.toLowerCase()) + 1 : Number(monthRaw)
  const day = Number(dayOrMonth)
  if (!month || !day) return text
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function normalizeTime(value?: string | number | null) {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'number' && Number.isFinite(value)) return serialTime(value)
  const text = String(value).trim().replace(/\s+/g, ' ')
  if (!text) return undefined
  if (/^\d*\.\d+$/.test(text)) {
    const n = Number(text)
    if (Number.isFinite(n) && n >= 0 && n < 2) return serialTime(n)
  }
  const match = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i)
  if (!match) return text
  let hour = Number(match[1])
  const minute = match[2] ?? '00'
  const suffix = match[3]?.toLowerCase()
  if (suffix === 'pm' && hour < 12) hour += 12
  if (suffix === 'am' && hour === 12) hour = 0
  return `${String(hour).padStart(2, '0')}:${minute}`
}

function serialTime(value: number) {
  const frac = value - Math.floor(value)
  const totalMinutes = Math.round(frac * 24 * 60)
  const hour = Math.floor(totalMinutes / 60) % 24
  const minute = totalMinutes % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

export function parseActivityRow(rawText?: string, explicitTitle?: string, explicitStart?: string | number | null) {
  const raw = (rawText ?? '').toString().trim()
  if (!raw) return { title: explicitTitle ?? 'Untitled', notes: undefined as string | undefined, startTime: normalizeTime(explicitStart), endTime: undefined as string | undefined }
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean)
  const firstUseful = lines.find((line) => !/^~/.test(line) && !/^or$/i.test(line)) ?? lines[0]
  let startTime = normalizeTime(explicitStart)
  let endTime: string | undefined
  const rangeRegex = /(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i
  let rangeMatch: RegExpMatchArray | null = null
  for (const line of lines.slice(0, 4)) {
    rangeMatch = line.match(rangeRegex)
    if (rangeMatch) break
  }
  if (rangeMatch) {
    const ampm = rangeMatch[5]?.toLowerCase()
    let sh = Number(rangeMatch[1])
    let eh = Number(rangeMatch[3])
    if (ampm === 'pm') {
      if (eh < 12) eh += 12
      if (sh < 12) sh += 12
    } else if (ampm === 'am') {
      if (eh === 12) eh = 0
      if (sh === 12) sh = 0
    }
    const rangeStart = `${String(sh).padStart(2, '0')}:${rangeMatch[2]}`
    startTime = ampm ? rangeStart : (startTime || rangeStart)
    endTime = `${String(eh).padStart(2, '0')}:${rangeMatch[4]}`
  } else if (!startTime) {
    for (const candidate of lines.slice(0, 2)) {
      const match = candidate.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i) || candidate.match(/(\d{1,2})\s*(am|pm)\b/i)
      const normalized = match ? normalizeTime(match[0]) : undefined
      if (normalized) {
        startTime = normalized
        break
      }
    }
  }

  let titleLineIndex = lines.indexOf(firstUseful)
  const stripLeading = (line: string) => line
    .replace(/^\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}\s*(am|pm)?\s*[-–—:]?\s*/i, '')
    .replace(/^\d{1,2}:\d{2}\s*(am|pm)?\s*[-–—:]?\s*/i, '')
    .replace(/^\d{1,2}\s*(am|pm)\s*[-–—:]?\s*/i, '')
    .trim()
  let title = stripLeading(firstUseful)
  while (!title && lines.length > titleLineIndex + 1) {
    titleLineIndex += 1
    title = stripLeading(lines[titleLineIndex])
  }
  const sentenceCut = title.match(/^[^.!?]+[.!?]/)
  if (sentenceCut && sentenceCut[0].length >= 12 && sentenceCut[0].length <= 90) {
    title = sentenceCut[0].replace(/[.!?]+$/, '').trim()
  }
  if (title.length > 70) title = `${title.slice(0, 67).trimEnd()}…`
  if (!title) title = explicitTitle ?? 'Activity'
  const firstIdx = lines.indexOf(firstUseful)
  const notes = lines
    .filter((_, i) => i !== titleLineIndex && i !== firstIdx)
    .filter((line) => line.toLowerCase() !== title.toLowerCase())
    .filter((line) => !/^\d{1,2}:?\d{0,2}\s*(am|pm)?$/i.test(line))
    .filter((line) => !/^\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}\s*(am|pm)?$/i.test(line))
  return { title, notes: notes.length ? notes.join('\n') : undefined, startTime, endTime }
}

export function resolveStayName(row: SheetRow) {
  const location = stringValue(row.location)
  const address = stringValue(row.address)
  const bookingSource = firstLine(stringValue(row.booking_source) ?? '')
  const raw = (firstLine(address ?? '') ?? location ?? '').trim()
  if (!raw) return location || 'Stay'
  const looksLikeAddress = /^\d/.test(raw) || ((raw.match(/,/g) || []).length >= 2 && /\b[A-Z0-9]{2,8}\s?\d{2,5}\b|\b\d{4,6}\b/i.test(raw))
  if (looksLikeAddress) return bookingSource && bookingSource.toLowerCase() !== location?.toLowerCase() ? `${location} ${bookingSource}` : (location || 'Stay')
  let name = raw
  for (const cut of [' Medieval Apartment', ' Apartment', ' Boutique Hotel', ' Hotel & Spa', ' Under', ' - ', ' — ', ' featuring', ' overlooking', ' with View', ' (', ' near ']) {
    const idx = name.indexOf(cut)
    if (idx > 0) name = name.slice(0, idx)
  }
  if (name.length > 40) name = name.split(',')[0]
  return name.trim() || (location || 'Stay')
}

export function firstLine(value = '') { return value.split('\n').map((line) => line.trim()).find(Boolean) }
export function stringValue(value: unknown) { return value == null || value === '' ? undefined : String(value) }
export function inferCountry(location = '') { if (!location || /^transit$/i.test(location.trim())) return undefined; return CITY_COUNTRIES.find(([pattern]) => pattern.test(location))?.[1] }
export function inferDayMode(summary = ''): TripDay['dayMode'] { if (/leave|arrive|flight|transit/i.test(summary)) return 'travel'; if (/transition/i.test(summary)) return 'transition'; return 'city' }
export function inferTimezone(location = '') { const lower = location.toLowerCase(); for (const [city, timeZone] of Object.entries(CITY_TIMEZONES)) if (lower.includes(city)) return timeZone; if (location.includes('→')) return transportTimeZone(airportCode(location.split('→')[0]?.trim()), location, undefined); return undefined }
export function normalizeMode(mode = ''): Transport['mode'] { if (/flight/i.test(mode)) return 'flight'; if (/train/i.test(mode)) return 'train'; if (/ferry/i.test(mode)) return 'ferry'; if (/car|drive|rental/i.test(mode)) return 'car'; if (/taxi|cab/i.test(mode)) return 'taxi'; if (/bus|coach/i.test(mode)) return 'bus'; if (/metro|subway|tube/i.test(mode)) return 'metro'; if (/tram/i.test(mode)) return 'tram'; return 'other' }
export function normalizeAirport(value = '') { return value }
export function airportCode(value = '') { const normalized = normalizeAirport(value).trim().toUpperCase(); return /^[A-Z]{3}$/.test(normalized) ? normalized : undefined }
export function inferLocation(title = '') { return title.replace(/^\d{1,2}:\d{2}\s*(?:am|pm)?\s*-?\s*/i, '').split(/[–—-]/)[0].trim() }
export function inferCost(text = '') { return String(text).match(/(?:€|\$)\s?\d+(?:[.,]\d{1,2})?(?:\s?pp)?/)?.[0] }
export function parseRating(value?: string | number | null): number | undefined { if (value == null || value === '') return undefined; const numeric = Number(String(value).trim()); return Number.isFinite(numeric) && numeric >= 0 && numeric <= 5 ? Number(numeric.toFixed(1)) : undefined }
export function normalizeSeverity(value = ''): DataIssue['severity'] { if (/blocking/i.test(value)) return 'blocking'; if (/high/i.test(value)) return 'high'; if (/low/i.test(value)) return 'low'; return 'medium' }

export function isThirdPartyUrlRelevant(url: string | undefined, city: string | undefined): boolean {
  if (!url) return false
  if (!city || city.includes('→')) return true
  const aliases = CITY_ALIASES[city.toLowerCase()] ?? [city.toLowerCase()]
  const lower = url.toLowerCase()
  return aliases.some((alias) => lower.includes(alias))
}

export function inferCategory(title = '', locationName = '', notes = '', rawText = ''): Activity['category'] {
  const primary = `${title} ${locationName}`
  const full = `${primary} ${notes ?? ''} ${rawText ?? ''}`
  if (isLodgingActivity(primary, full)) return 'lodging'
  if (/wedding|ceremony|reception/i.test(full)) return 'experience'
  if (MUSEUM_RE.test(primary)) return 'museum'
  if (TOUR_RE.test(primary)) return 'tour'
  if (FOOD_RE.test(primary)) return 'food'
  if (ERRAND_RE.test(primary)) return 'errand'
  if (MUSEUM_RE.test(full)) return 'museum'
  if (TOUR_RE.test(full)) return 'tour'
  if (FOOD_RE.test(full)) return 'food'
  if (/luggage|parking/i.test(full) || ERRAND_RE.test(full)) return 'errand'
  return 'sight'
}

export function inferRecommendationCategory(title = '', locationName = ''): Activity['category'] {
  const category = inferCategory(title, locationName, '', '')
  return category === 'errand' || category === 'lodging' ? 'other' : category
}

export function isExploreRecommendationCandidate(title = '', location = '', days: TripDay[] = []) {
  const value = title.trim()
  if (!value || /^link\s*#?\d*$/i.test(value) || /^https?:\/\//i.test(value)) return false
  const combined = `${value} ${location}`
  if (!EXPLORE_INFRASTRUCTURE_RE.test(combined)) return true
  return isTravelRecommendationContext(location, days)
}

function isTravelRecommendationContext(location = '', days: TripDay[]) {
  if (/\btransit\b|→|\b[A-Z]{3}\b/i.test(location)) return true
  const normalized = location.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  if (!normalized) return false
  return days.some((day) => {
    if (day.dayMode !== 'travel' && day.dayMode !== 'transition') return false
    const city = (day.city ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    return Boolean(city && (city.includes(normalized) || normalized.includes(city)))
  })
}

export function isLodgingActivity(primary = '', full = '') {
  if (LODGING_ACTION_RE.test(full)) return true
  return LODGING_NAME_RE.test(primary) && /breakfast|hotel time|swim|chill|relax|luggage/i.test(full)
}

export function isFixedCommitment(title = '', rawText = '', startTime?: string) {
  return Boolean(startTime && FIXED_RE.test(`${title} ${rawText}`))
}

export function travelDurationLabel({ date, departureTimeLocal, arrivalTimeLocal, departureIata, arrivalIata, departureName, arrivalName, fallbackTimeZone }: { date?: string; departureTimeLocal?: string; arrivalTimeLocal?: string; departureIata?: string; arrivalIata?: string; departureName?: string; arrivalName?: string; fallbackTimeZone?: string }) {
  if (!date || !departureTimeLocal || !arrivalTimeLocal) return undefined
  const departureZone = transportTimeZone(departureIata, departureName, fallbackTimeZone)
  const arrivalZone = transportTimeZone(arrivalIata, arrivalName, departureZone)
  if (!departureZone || !arrivalZone) return undefined
  const departureMs = zonedLocalTimeToUtcMs(date, departureTimeLocal, departureZone)
  let arrivalMs = zonedLocalTimeToUtcMs(date, arrivalTimeLocal, arrivalZone)
  while (arrivalMs <= departureMs) arrivalMs += 24 * 60 * 60 * 1000
  const minutes = Math.round((arrivalMs - departureMs) / 60000)
  if (minutes <= 0 || minutes > 36 * 60) return undefined
  return formatDurationMinutes(minutes)
}

function transportTimeZone(iata?: string, name?: string, fallback?: string) {
  const code = iata?.toUpperCase()
  if (code && IATA_TIMEZONES[code]) return IATA_TIMEZONES[code]
  const normalized = String(name ?? '').toLowerCase()
  for (const [city, timeZone] of Object.entries(CITY_TIMEZONES)) if (normalized.includes(city)) return timeZone
  return fallback
}

function zonedLocalTimeToUtcMs(date: string, time: string, timeZone: string) {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute)
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
  const parts = Object.fromEntries(formatter.formatToParts(new Date(utcGuess)).map((part) => [part.type, part.value]))
  const zonedAsUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute))
  return utcGuess - (zonedAsUtc - utcGuess)
}

function formatDurationMinutes(minutes: number) {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const mins = minutes % 60
  return mins ? `${hours}h ${mins}m` : `${hours}h`
}

export function inferAttachmentEntityType(category = ''): Attachment['entityType'] | undefined {
  if (/transport/i.test(category)) return 'transport'
  if (/hotel|stay|lodging|london|venice/i.test(category)) return 'stay'
  if (/ticket|activity|admission/i.test(category)) return 'activity'
  return undefined
}

export function isRequiredAttachment(row: Partial<Pick<Attachment, 'category' | 'sourcePath' | 'filename'>>) {
  return /transport|hotels?|stays?|lodging|tickets?|passes?|admission|booking|reservation|london|venice/i.test(`${row.category ?? ''} ${row.sourcePath ?? ''} ${row.filename ?? ''}`)
}

export function linkAttachments(attachments: Attachment[], transports: Transport[], stays: Stay[], activities: Activity[], options: { dayIdForDate: (date?: string) => string | undefined; dayCityById?: Map<string, string | undefined>; days?: TripDay[] }) {
  for (const attachment of attachments) {
    const dayId = options.dayIdForDate(attachment.dateHint)
    const stay = bestStayAttachmentMatch(attachment, stays, dayId)
    if (isLodgingAttachment(attachment)) {
      if (stay) linkAttachment(attachment, stay, 'stay')
      else linkAttachmentToDay(attachment, dayId, options.days)
      continue
    }
    if (isTicketAttachment(attachment)) {
      const activity = bestActivityAttachmentMatch(attachment, activities, dayId, true, options.dayCityById)
      if (activity) linkAttachment(attachment, activity, 'activity')
      else linkAttachmentToDay(attachment, dayId, options.days)
      continue
    }
    if (attachment.dateHint) {
      const transport = transports.find((item) => item.dayId === dayId && fuzzyAttachmentMatch(attachment, item.title))
      if (transport) {
        linkAttachment(attachment, transport, 'transport')
        continue
      }
      const activity = bestActivityAttachmentMatch(attachment, activities, dayId, false, options.dayCityById)
      if (activity) {
        linkAttachment(attachment, activity, 'activity')
        continue
      }
    }
    if (stay) linkAttachment(attachment, stay, 'stay')
    else linkAttachmentToDay(attachment, dayId, options.days)
  }
}

function linkAttachment(attachment: Attachment, entity: Transport | Stay | Activity, entityType: Attachment['entityType']) {
  attachment.entityId = entity.id
  attachment.entityType = entityType
  if (!entity.attachments.includes(attachment.id)) entity.attachments.push(attachment.id)
}

function linkAttachmentToDay(attachment: Attachment, dayId: string | undefined, days: TripDay[] | undefined) {
  const attachmentText = normalizeAttachmentMatchText(`${attachment.category ?? ''} ${attachment.sourcePath ?? ''} ${attachment.filename ?? ''} ${attachment.entityHint ?? ''}`)
  const linkedDayId = dayId ?? days?.find((day) => day.city && attachmentText.includes(normalizeAttachmentMatchText(day.city)))?.id
  if (!linkedDayId) return
  attachment.entityId = linkedDayId
  attachment.entityType = 'day'
}

function isLodgingAttachment(attachment: Attachment) { return /hotels?|stays?|lodging|accommodation/i.test(`${attachment.category ?? ''} ${attachment.sourcePath ?? ''}`) }
function isTicketAttachment(attachment: Attachment) { return /tickets?|passes?|admission|entry/i.test(`${attachment.category ?? ''} ${attachment.sourcePath ?? ''} ${attachment.filename ?? ''}`) }

function bestActivityAttachmentMatch(attachment: Attachment, activities: Activity[], dayId: string | undefined, allowAnyDate: boolean, dayCityById?: Map<string, string | undefined>) {
  return activities
    .map((activity) => {
      if (!allowAnyDate && dayId && activity.dayId !== dayId) return null
      const matchedTokens = attachmentMatchedTokens(attachment, activityAttachmentText(activity, dayCityById))
      const score = matchedTokens.length
      if (score < 2 && !matchedTokens.some((token) => token.length >= 7)) return null
      return { activity, rank: score + (dayId && activity.dayId === dayId ? 0.5 : 0) }
    })
    .filter((candidate): candidate is { activity: Activity; rank: number } => Boolean(candidate))
    .sort((a, b) => b.rank - a.rank)[0]?.activity
}

function bestStayAttachmentMatch(attachment: Attachment, stays: Stay[], dayId: string | undefined) {
  return stays.find((item) => fuzzyAttachmentMatch(attachment, `${item.name} ${item.address ?? ''}`)) ??
    (dayId ? stays.find((item) => item.dayIds.includes(dayId)) : undefined)
}

function fuzzyAttachmentMatch(attachment: Attachment, text = '') {
  const haystack = normalizeAttachmentMatchText(text)
  return attachmentTokens(attachment).some((token) => haystack.includes(token))
}

function attachmentMatchedTokens(attachment: Attachment, text = '') {
  const haystack = normalizeAttachmentMatchText(text)
  return attachmentTokens(attachment).filter((token) => haystack.includes(token))
}

function activityAttachmentText(activity: Activity, dayCityById?: Map<string, string | undefined>) {
  return [activity.title, activity.locationName, activity.notes, activity.rawText, dayCityById?.get(activity.dayId ?? '')].filter(Boolean).join(' ')
}

function attachmentTokens(attachment: Attachment) {
  return [...new Set(normalizeAttachmentMatchText(`${attachment.entityHint ?? ''} ${attachment.filename ?? ''}`)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !ATTACHMENT_TOKEN_STOP_WORDS.has(token)))]
}

function normalizeAttachmentMatchText(value = '') {
  return String(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/firenze/g, 'florence')
    .replace(/venezia/g, 'venice')
    .replace(/lisboa/g, 'lisbon')
    .replace(/[^a-z0-9]+/g, ' ')
}
