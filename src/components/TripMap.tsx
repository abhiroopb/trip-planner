import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Navigation, MapPin } from 'lucide-react'
import { useTripStore } from '../store/tripStore'
import { geocodeCity, geocodePlace, lookupIata, knownPlace, KNOWN_PLACE_KEYS, type GeoPoint } from '../services/geocoding'
import { buildGoogleMapsDirectionsUrl } from '../services/directions'
import { openExternalLink } from '../services/externalLinks'
import { routeLeg, styleForMode, type LegMode, type RoutedLeg } from '../services/routing'
import type { Activity, Stay, Transport, TripData, TripDay } from '../types'

function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const R = 6371
  const dLat = toRad(b.latitude - a.latitude)
  const dLon = toRad(b.longitude - a.longitude)
  const sin1 = Math.sin(dLat / 2)
  const sin2 = Math.sin(dLon / 2)
  const h = sin1 * sin1 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * sin2 * sin2
  return 2 * R * Math.asin(Math.sqrt(h))
}

interface CityStop {
  day: TripDay
  point: GeoPoint
  index: number
}

interface RoutedSegment extends RoutedLeg {
  fromIndex: number
  toIndex: number
  transportId?: string
}

interface HotelMarker {
  stay: Stay
  point: GeoPoint
}

interface ExcursionMarker {
  activity: Activity
  placeName: string
  point: GeoPoint
  hotelPoint?: GeoPoint
  hotelName?: string
}

interface ActivityMarker {
  activity: Activity
  point: GeoPoint
  label: string
  detailEntityType: 'activity' | 'mapPlace'
  detailEntityId: string
}

interface ActivityCluster<T extends ActivityMarkerForDedupe = ActivityMarker> {
  markers: T[]
  point: GeoPoint
}

export type ActivityMarkerForDedupe = Pick<ActivityMarker, 'label' | 'point'> & {
  activity: Pick<Activity, 'dayId'>
}

const NON_PLACE_LINE_RE = /(?:^|\b)(arrive|arrival|leave|reach|walk|drive|cab|bus|train|flight|airport|opening hours|tickets?|downloaded|try |known for|visitors must|same ticket|back to|rest|shower|chill|available times|cancellation|not a gondola|showing your|can't buy|worth doing|great view|views are|if we can|designed by|one of|the fountain|basically|unsurprisingly|this has resulted|you can see|standout|same day|parking|park at|transfer)\b/i

function cleanCandidatePlaceName(value: string): string | null {
  if (/^\s*source\s*:/i.test(value)) return null
  const cleaned = value
    .replace(/^\s*[-•]\s*/, '')
    .replace(/^\s*(?:\d{1,2})(?::\d{2})?\s*(?:am|pm)?\s*(?:[-–—/]\s*(?:\d{1,2})(?::\d{2})?\s*(?:am|pm)?)?\s*/i, '')
    .replace(/^\s*[-–—]\s*(?:\d{1,2})(?::\d{2})?\s*(?:am|pm)?\s*[-–—:]?\s*/i, '')
    .replace(/^\s*(?:starts? at|ends? at|eat at|coffee at|lunch at|dinner at|park at|visit|view|see|venue|alternative option is)\s*:?\s*/i, '')
    .replace(/\s*\([^)]*(?:opens?|opening hours|steps?|downloaded|ticket|cancellation|fee|walk|drive|min|same ticket)[^)]*\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.;:,]+$/, '')
  if (!cleaned || cleaned.length < 3 || cleaned.length > 72) return null
  if (/^(or|and|breakfast|lunch|dinner|shopping|parking|hotel|airbnb|vrbo|city|historic center)$/i.test(cleaned)) return null
  if (NON_PLACE_LINE_RE.test(cleaned)) return null
  return cleaned
}

function extractVisitPlaceNames(activity: Activity): string[] {
  const raw = [activity.rawText, activity.notes].filter(Boolean).join('\n')
  if (!raw) return []
  const lines: string[] = []
  let skippingAlternative = false
  for (const rawLine of raw.split(/\n|;/)) {
    const line = rawLine.trim()
    if (/^OR$/i.test(line)) {
      skippingAlternative = true
      continue
    }
    if (skippingAlternative) {
      // A standalone OR in these agenda cells denotes an alternative plan, not
      // another definite stop. Do not turn those alternatives into map pins.
      continue
    }
    lines.push(line)
  }
  const candidates = lines
    .map(cleanCandidatePlaceName)
    .filter((line): line is string => Boolean(line))
  const base = new Set([activity.title.toLowerCase(), activity.locationName?.toLowerCase()].filter(Boolean))
  const out: string[] = []
  const seen = new Set<string>()
  for (const line of candidates) {
    const key = line.toLowerCase()
    if (base.has(key) || seen.has(key)) continue
    seen.add(key)
    out.push(line)
    if (out.length >= 8) break
  }
  return out
}

/** Scan an activity title for a mention of any known Italian/UK/etc place. */
function findMentionedPlace(title: string): { name: string; point: GeoPoint } | null {
  const lower = title.toLowerCase()
  for (const key of KNOWN_PLACE_KEYS) {
    // Match whole-word occurrence so "Pisa" doesn't fire on "Pisarro".
    const re = new RegExp(`(^|[^a-z])${key.replace(/\s+/g, '\\s+')}([^a-z]|$)`, 'i')
    if (re.test(lower)) {
      const point = knownPlace(key)
      if (point) return { name: point.name, point }
    }
  }
  return null
}

function transportToLegMode(mode: Transport['mode']): LegMode {
  switch (mode) {
    case 'flight':
      return 'flight'
    case 'train':
    case 'metro':
    case 'tram':
      return 'train'
    case 'ferry':
      return 'ferry'
    case 'car':
    case 'taxi':
      return 'drive'
    case 'bus':
      return 'bus'
    default:
      return 'unknown'
  }
}

function openExternal(url?: string | null) {
  void openExternalLink(url)
}

function mapPlaceId(activityId: string, label: string, point: GeoPoint): string {
  return `${activityId}::${encodeURIComponent(label)}::${point.latitude.toFixed(7)},${point.longitude.toFixed(7)}`
}

function hasNearbyMarker(markers: ActivityMarker[], point: GeoPoint, maxMeters = 300): boolean {
  return markers.some((marker) => haversineKm(marker.point, point) * 1000 <= maxMeters)
}

export function activityMarkerDedupeKey(marker: ActivityMarkerForDedupe): string {
  return `${marker.activity.dayId ?? 'no-day'}:${marker.label.toLowerCase()}:${marker.point.latitude.toFixed(5)},${marker.point.longitude.toFixed(5)}`
}

export function dedupeActivityMarkers<T extends ActivityMarkerForDedupe>(markers: T[]): T[] {
  const seen = new Set<string>()
  return markers.filter((marker) => {
    // Collapse repeated same-day/same-place pins across activities. This keeps
    // alternatives or duplicate source rows from stacking identical markers
    // while still allowing the same place to appear on different days.
    const key = activityMarkerDedupeKey(marker)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function localTodayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function buildNumberedIcon(index: number) {
  const html = `
    <div style="
      width: 32px; height: 32px; border-radius: 50%;
      background: hsl(359 67% 53%); color: white;
      display: flex; align-items: center; justify-content: center;
      font-weight: 800; font-size: 14px; font-family: -apple-system,BlinkMacSystemFont,sans-serif;
      box-shadow: 0 4px 12px rgba(0,0,0,0.25); border: 2px solid white;
    ">${index}</div>
  `
  return L.divIcon({
    html,
    className: 'trip-map-marker',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
  })
}

const activityMarkerStyles: Record<Activity['category'], { color: string; icon: string; label: string }> = {
  food: { color: 'hsl(28 85% 50%)', icon: '🍽️', label: 'Restaurant / food' },
  sight: { color: 'hsl(199 79% 41%)', icon: '📍', label: 'Sight / landmark' },
  museum: { color: 'hsl(280 60% 50%)', icon: '🏛️', label: 'Museum / historic site' },
  tour: { color: 'hsl(212 84% 48%)', icon: '🧭', label: 'Tour / day trip' },
  experience: { color: 'hsl(150 60% 36%)', icon: '✨', label: 'Experience' },
  lodging: { color: 'hsl(359 67% 53%)', icon: '🏨', label: 'Hotel / lodging' },
  errand: { color: 'hsl(220 9% 42%)', icon: '✓', label: 'Logistics / errand' },
  free_time: { color: 'hsl(220 9% 42%)', icon: '☕', label: 'Free time' },
  other: { color: 'hsl(220 9% 42%)', icon: '•', label: 'Other' },
}

function buildExcursionIcon() {
  const style = activityMarkerStyles.tour
  const html = `
    <div style="
      width: 32px; height: 32px; border-radius: 999px;
      background: ${style.color}; color: white;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 5px 14px rgba(0,0,0,0.28); border: 3px solid white;
      font-size: 16px; line-height: 1; font-weight: 900;
    ">${style.icon}</div>
  `
  return L.divIcon({
    html,
    className: 'trip-excursion-marker',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
  })
}

function buildActivityIcon(category: Activity['category']) {
  const style = activityMarkerStyles[category] ?? activityMarkerStyles.other
  const html = `
    <div style="
      width: 30px; height: 30px; border-radius: 999px;
      background: ${style.color}; color: white;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 4px 12px rgba(0,0,0,0.28); border: 3px solid white;
      font-size: 14px; line-height: 1; font-weight: 900;
    ">${style.icon}</div>
  `
  return L.divIcon({
    html,
    className: 'trip-activity-marker',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -15],
  })
}

function buildActivityClusterIcon(count: number) {
  const html = `
    <div style="
      width: 34px; height: 34px; border-radius: 999px;
      background: hsl(11 86% 58%); color: white;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 5px 14px rgba(0,0,0,0.28); border: 3px solid white;
      font-size: 13px; line-height: 1; font-weight: 900;
    ">+${count}</div>
  `
  return L.divIcon({
    html,
    className: 'trip-activity-cluster-marker',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -17],
  })
}

export function clusterActivityMarkers<T extends ActivityMarkerForDedupe>(markers: T[], maxMeters = 95): ActivityCluster<T>[] {
  const clusters: ActivityCluster<T>[] = []
  for (const marker of markers) {
    const existing = clusters.find((cluster) => haversineKm(cluster.point, marker.point) * 1000 <= maxMeters)
    if (!existing) {
      clusters.push({ markers: [marker], point: marker.point })
      continue
    }
    existing.markers.push(marker)
    existing.point = {
      latitude: existing.markers.reduce((sum, item) => sum + item.point.latitude, 0) / existing.markers.length,
      longitude: existing.markers.reduce((sum, item) => sum + item.point.longitude, 0) / existing.markers.length,
      name: `${existing.markers.length} nearby stops`,
    }
  }
  return clusters
}

function buildHotelIcon() {
  const html = `
    <div style="
      width: 34px; height: 34px; border-radius: 10px;
      background: hsl(359 67% 53%); color: white;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 5px 14px rgba(0,0,0,0.3); border: 3px solid white;
      font-size: 17px; line-height: 1;
    ">🏨</div>
  `
  return L.divIcon({
    html,
    className: 'trip-hotel-marker',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -17],
  })
}

export function TripMap({ trip }: { trip: TripData }) {
  const { selectEntity } = useTripStore()
  const mapContainerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const [mapMode, setMapMode] = useState<'trip' | 'today' | 'all'>('trip')
  const [stops, setStops] = useState<CityStop[]>([])
  const [segments, setSegments] = useState<RoutedSegment[]>([])
  const [hotels, setHotels] = useState<HotelMarker[]>([])
  const [activityMarkers, setActivityMarkers] = useState<ActivityMarker[]>([])
  const [excursions, setExcursions] = useState<ExcursionMarker[]>([])
  const [mapFilters, setMapFilters] = useState({ travel: true, hotels: true, food: true, activities: true })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const regionalCities = useMemo(
    () => new Set(['tuscany', 'umbria', 'cotswolds', 'lake district', 'highlands']),
    [],
  )

  // Unique ordered city visits. Skip travel-day rows (Transit / "X → Y" routes)
  // since they aren't real city stops — the route is drawn by the flight/drive leg.
  //
  // For regional labels like "Tuscany" the day's city is not specific enough to
  // place a pin (and a chain of towns in one region ends up
  // collapsed into a single "Tuscany" stop with no drive between towns). We
  // dedupe regional labels by (city + sleepStayId) so each distinct hotel within
  // a region surfaces as its own stop. Normal cities are deduped by city only;
  // otherwise transition-day stay changes can show duplicate stops.
  const cityDays = useMemo(() => {
    const seen = new Set<string>()
    return trip.days
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .filter((day) => {
        if (!day.city) return false
        if (/^transit$/i.test(day.city.trim())) return false
        if (day.city.includes('→')) return false
        if (day.dayMode === 'travel') return false
        const cityKey = day.city.trim().toLowerCase()
        const isRegional = regionalCities.has(cityKey)
        const key = isRegional ? `${cityKey}::${day.sleepStayId ?? ''}` : cityKey
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
  }, [trip.days, regionalCities])
  const todayTripDay = trip.days.find((day) => day.date >= localTodayIso()) ?? trip.days.at(-1)

  // Geocode each city. For days whose city is a region (e.g. "Tuscany") we
  // prefer the actual stay address so the pin lands on the specific town the
  // user is sleeping in.
  useEffect(() => {
    let cancelled = false
    if (cityDays.length === 0) {
      setStops([])
      return
    }
    setLoading(true)
    setError(null)
    Promise.all(
      cityDays.map(async (day, index) => {
        const isRegional = regionalCities.has((day.city ?? '').trim().toLowerCase())
        const stay = day.sleepStayId ? trip.stays.find((s) => s.id === day.sleepStayId) : undefined
        let point: GeoPoint | null = null
        let cityPoint: GeoPoint | null = null
        if (day.city) cityPoint = await geocodeCity(day.city, day.country)
        if (isRegional && stay) {
          // Try the complete stay address first. Using only the first address
          // line can turn a short property name into an unrelated match far
          // away from the actual itinerary.
          const fullAddress = stay.address?.split('\n').map((line) => line.trim()).filter(Boolean).join(', ')
          const name = stay.name.split('\n')[0]?.trim()
          const locationContext = [day.city, day.country].filter(Boolean).join(', ')
          const queries = [
            fullAddress,
            [name, fullAddress].filter(Boolean).join(', '),
            [name, locationContext].filter(Boolean).join(', '),
          ].filter((query): query is string => Boolean(query))
          for (const query of queries) {
            const candidate = await geocodePlace(query)
            if (!candidate) continue
            if (cityPoint && haversineKm(candidate, cityPoint) > 500) continue
            point = candidate
            break
          }
        }
        if (!point) point = cityPoint ?? await geocodeCity(day.city!, day.country)
        return point ? { day, point, index: index + 1 } : null
      }),
    )
      .then((results) => {
        if (cancelled) return
        const valid = results.filter((r): r is CityStop => Boolean(r))
        setStops(valid)
        if (valid.length === 0) setError('Could not geocode any trip cities.')
      })
      .catch(() => {
        if (!cancelled) setError('Map data could not load. Check connectivity.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [cityDays, regionalCities, trip.stays])

  // Build real per-transport legs (airport→airport for flights, station→station otherwise).
  // Falls back to city centroid pairs only if no transport row exists between cities.
  useEffect(() => {
    let cancelled = false
    if (stops.length === 0) {
      setSegments([])
      return
    }

    async function resolvePoint(iata: string | undefined, rawName: string | undefined): Promise<GeoPoint | null> {
      const direct = lookupIata(iata)
      if (direct) return direct
      if (!rawName) return null
      // 1) Try full name as-is.
      const full = await geocodePlace(rawName)
      if (full) return full
      // 2) Strip parenthesised qualifiers like "(Parcheggio del …)" or trailing notes.
      const cleaned = rawName.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim()
      if (cleaned && cleaned !== rawName) {
        const clean = await geocodePlace(cleaned)
        if (clean) return clean
      }
      // 3) Last resort: keep only the first comma- or dash-separated token (usually the city).
      const firstToken = rawName.split(/[,\-–—]/)[0].trim()
      if (firstToken && firstToken !== rawName && firstToken !== cleaned) {
        const token = await geocodePlace(firstToken)
        if (token) return token
      }
      return null
    }

    async function resolveTransportEndpoints(t: Transport): Promise<{ from: GeoPoint | null; to: GeoPoint | null }> {
      const from = await resolvePoint(t.departureIata, t.departureName)
      const to = await resolvePoint(t.arrivalIata, t.arrivalName)
      return { from, to }
    }

    async function buildSegments(): Promise<RoutedSegment[]> {
      const orderedTransports = trip.transports
        .slice()
        .filter((t) => t.dayId)
        .sort((a, b) => {
          const da = trip.days.find((d) => d.id === a.dayId)?.date ?? ''
          const db = trip.days.find((d) => d.id === b.dayId)?.date ?? ''
          if (da !== db) return da.localeCompare(db)
          return (a.departureTimeLocal ?? '').localeCompare(b.departureTimeLocal ?? '')
        })

      const built: RoutedSegment[] = []
      for (const t of orderedTransports) {
        const { from, to } = await resolveTransportEndpoints(t)
        if (!from || !to) continue
        const mode = transportToLegMode(t.mode)
        const routed = await routeLeg(mode, from, to)
        built.push({ ...routed, fromIndex: 0, toIndex: 0, transportId: t.id })
      }

      // Implied drive legs: for every consecutive city stop pair with no
      // transport row covering that date range, assume the user drove —
      // but only when it's plausibly driveable:
      //  - skip pairs < 3 km apart (same neighborhood, two hotels next door)
      //  - skip pairs > 500 km apart (long-haul almost always = flight/train
      //    and an OSRM road route across an entire continent is misleading)
      // We intentionally do NOT skip same-city-name pairs because regional
      // labels like "Tuscany" cover multiple drive-able towns and the user
      // wants lines between them.
      for (let i = 0; i < stops.length - 1; i++) {
        const from = stops[i]
        const to = stops[i + 1]
        const km = haversineKm(from.point, to.point)
        if (km < 3) continue
        if (km > 500) continue
        const fromDate = from.day.date
        const toDate = to.day.date
        const dayIdsInRange = new Set(
          trip.days.filter((d) => d.date >= fromDate && d.date <= toDate).map((d) => d.id),
        )
        const hasTransport = orderedTransports.some((t) => t.dayId && dayIdsInRange.has(t.dayId))
        if (hasTransport) continue
        const routed = await routeLeg('drive', from.point, to.point)
        built.push({
          ...routed,
          fromIndex: from.index,
          toIndex: to.index,
        })
      }
      return built
    }

    buildSegments().then((results) => {
      if (!cancelled) setSegments(results)
    })
    return () => {
      cancelled = true
    }
  }, [stops, trip.transports, trip.days])

  // Geocode hotels (stays) for waypoint markers.
  useEffect(() => {
    let cancelled = false
    if (trip.stays.length === 0) {
      setHotels([])
      return
    }
    Promise.all(
      trip.stays.map(async (stay) => {
        // Build a clean, single-line Nominatim query. Falls back to city
        // geocoding if the hotel address can't be resolved — without that
        // safety net Nominatim happily returns a global one-word match in
        // another continent for a short hotel name.
        const linkedDays = trip.days.filter((d) => stay.dayIds.includes(d.id))
        const stayText = [stay.name, stay.address, stay.notes].filter(Boolean).join(' ').toLowerCase()
        const fallbackDay = linkedDays.find((d) => d.city && stayText.includes(d.city.toLowerCase())) ?? linkedDays[0]
        const firstLineAddr = stay.address?.split('\n').map((l) => l.trim()).filter(Boolean).join(', ')
        const namePart = stay.name.split('\n')[0]?.trim()
        const locationPart = [fallbackDay?.city, fallbackDay?.country].filter(Boolean).join(', ')
        const query = firstLineAddr || [namePart, locationPart].filter(Boolean).join(', ')
        if (!query) return null
        let point = await geocodePlace(query)
        // If the exact address resolves near any linked itinerary city, keep
        // it. Some stays are linked to an early booking/check-in day before the
        // traveler is physically in that city (a booking that starts while the
        // itinerary is still elsewhere), so validating only against the
        // first linked day can incorrectly move the hotel to the wrong island.
        const cityPoints = (await Promise.all(linkedDays.map((d) => d.city ? geocodeCity(d.city, d.country) : null)))
          .filter((cityPoint): cityPoint is GeoPoint => Boolean(cityPoint))
        if (point && cityPoints.length > 0) {
          const resolvedPoint = point
          if (!cityPoints.some((cityPoint) => haversineKm(resolvedPoint, cityPoint) <= 500)) {
            point = null
          }
        }
        if (!point && fallbackDay?.city) point = await geocodeCity(fallbackDay.city, fallbackDay.country)
        return point ? { stay, point } : null
      }),
    ).then((results) => {
      if (!cancelled) setHotels(results.filter((r): r is HotelMarker => Boolean(r)))
    })
    return () => {
      cancelled = true
    }
  }, [trip.stays, trip.days])

  // Activity markers: every itinerary activity should appear on the map, even
  // when the generated data does not yet have baked coordinates. Prefer saved
  // coordinates, then geocode the explicit location/address in the context of
  // that activity's city. Reject wildly off-city matches so ambiguous names do
  // not land in the wrong country.
  useEffect(() => {
    let cancelled = false
    if (trip.activities.length === 0) {
      setActivityMarkers([])
      return
    }

    async function resolveActivityMarkers(activity: Activity): Promise<ActivityMarker[]> {
      const markers: ActivityMarker[] = []
      if (activity.coordinates) {
        markers.push({
          activity,
          label: activity.locationName ?? activity.title,
          point: { latitude: activity.coordinates.latitude, longitude: activity.coordinates.longitude, name: activity.locationName ?? activity.title },
          detailEntityType: 'activity',
          detailEntityId: activity.id,
        })
      }
      const day = trip.days.find((d) => d.id === activity.dayId)
      const cityContext = [day?.city, day?.country].filter(Boolean).join(', ')
      const baseCandidates = [activity.address, activity.locationName, activity.title]
      const subPlaceCandidates = extractVisitPlaceNames(activity)
      const candidates = [...baseCandidates, ...subPlaceCandidates]
        .filter((value): value is string => Boolean(value?.trim()))
      const baseCandidateKeys = new Set(baseCandidates.filter((value): value is string => Boolean(value?.trim())).map((value) => value.toLowerCase()))
      let cityPoint: GeoPoint | null = null
      if (day?.city) cityPoint = await geocodeCity(day.city, day.country)
      for (const label of candidates) {
        if (markers.some((marker) => marker.label.toLowerCase() === label.toLowerCase())) continue
        const query = cityContext ? `${label}, ${cityContext}` : label
        const point = await geocodePlace(query)
        if (!point) continue
        if (cityPoint && haversineKm(point, cityPoint) > 120) continue
        const isBasePlace = baseCandidateKeys.has(label.toLowerCase())
        if (!isBasePlace && hasNearbyMarker(markers, point)) continue
        markers.push({
          activity,
          label,
          point: { ...point, name: label },
          detailEntityType: isBasePlace ? 'activity' : 'mapPlace',
          detailEntityId: isBasePlace ? activity.id : mapPlaceId(activity.id, label, point),
        })
      }
      return markers
    }

    Promise.all(trip.activities.map(resolveActivityMarkers)).then((results) => {
      if (cancelled) return
      setActivityMarkers(dedupeActivityMarkers(results.flat()))
    })
    return () => {
      cancelled = true
    }
  }, [trip.activities, trip.days])

  // Excursions: activities whose title mentions a known town/place. Each becomes
  // a small ★ marker and (if we know the hotel for that day) a drive route from hotel.
  useEffect(() => {
    if (hotels.length === 0 && trip.activities.length === 0) {
      setExcursions([])
      return
    }
    const stayPointById = new Map(hotels.map((h) => [h.stay.id, h] as const))
    const seen = new Set<string>()
    const out: ExcursionMarker[] = []
    for (const activity of trip.activities) {
      if (/\b(flight|fly|airport|train|ferry|bus)\b/i.test(activity.title)) continue
      const hit = findMentionedPlace(activity.title)
      if (!hit) continue
      const day = trip.days.find((d) => d.id === activity.dayId)
      // Skip places that match the day's home city — we already have a city marker there.
      if (day?.city && hit.name.toLowerCase().includes(day.city.toLowerCase())) continue
      const key = `${hit.name}|${activity.id}`
      if (seen.has(key)) continue
      seen.add(key)
      const hotel = day?.sleepStayId ? stayPointById.get(day.sleepStayId) : undefined
      out.push({
        activity,
        placeName: hit.name,
        point: hit.point,
        hotelPoint: hotel?.point,
        hotelName: hotel?.stay.name.split('\n')[0],
      })
    }
    setExcursions(out)
  }, [trip.activities, trip.days, hotels])

  // Init / update Leaflet map.
  useEffect(() => {
    const container = mapContainerRef.current
    if (!container) return
    if (!mapRef.current) {
      mapRef.current = L.map(container, {
        scrollWheelZoom: false,
        zoomControl: true,
        attributionControl: true,
      }).setView([41.9, 12.5], 4)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(mapRef.current)
    }
    const map = mapRef.current

    // Clear previous markers/lines.
    map.eachLayer((layer) => {
      if (layer instanceof L.Marker || layer instanceof L.Polyline) {
        map.removeLayer(layer)
      }
    })

    if (stops.length === 0) return

    const relevantDayIds = mapMode === 'today' && todayTripDay ? new Set([todayTripDay.id]) : null
    // The Trip view fits the places you stay and visit, so long-haul flight
    // origins (a home airport) do not zoom the map out to a whole ocean.
    const destinationPoints: [number, number][] = [
      ...hotels.map((hotel) => [hotel.point.latitude, hotel.point.longitude] as [number, number]),
      ...activityMarkers.map((marker) => [marker.point.latitude, marker.point.longitude] as [number, number]),
    ]
    const destinationBounds = destinationPoints.length > 0 ? L.latLngBounds(destinationPoints).pad(0.5) : null
    const inTripArea = (lat: number, lng: number) => !destinationBounds || destinationBounds.contains([lat, lng])
    const inCurrentBounds = (point: Pick<GeoPoint, 'latitude' | 'longitude'>) => mapMode === 'all' || inTripArea(point.latitude, point.longitude)
    const isRelevantDay = (dayId?: string) => !relevantDayIds || (dayId && relevantDayIds.has(dayId))
    const todayFallbackStop = mapMode === 'today' && todayTripDay
      ? stops.find((stop) => {
        if ((stop.day.city ?? '').trim().toLowerCase() !== (todayTripDay.city ?? '').trim().toLowerCase()) return false
        const cityKey = (todayTripDay.city ?? '').trim().toLowerCase()
        return regionalCities.has(cityKey) ? stop.day.sleepStayId === todayTripDay.sleepStayId : true
      })
      : undefined
    const displayStops = mapFilters.travel && stops.some((stop) => isRelevantDay(stop.day.id))
      ? stops.filter((stop) => isRelevantDay(stop.day.id) && inCurrentBounds(stop.point))
      : mapFilters.travel && todayFallbackStop && inCurrentBounds(todayFallbackStop.point)
        ? [{ ...todayFallbackStop, day: todayTripDay!, index: todayFallbackStop.index }]
        : []
    const displayHotels = hotels.filter((hotel) => {
      if (!mapFilters.hotels) return false
      if (!inCurrentBounds(hotel.point)) return false
      if (mapMode !== 'today') return true
      return Boolean(todayTripDay?.sleepStayId && hotel.stay.id === todayTripDay.sleepStayId)
    })
    const displayExcursions = excursions.filter(
      (excursion) => mapFilters.activities && isRelevantDay(excursion.activity.dayId) && inCurrentBounds(excursion.point),
    )
    const displayActivities = activityMarkers.filter(
      (marker) => isRelevantDay(marker.activity.dayId) &&
        !displayExcursions.some((excursion) => excursion.activity.id === marker.activity.id && haversineKm(excursion.point, marker.point) < 0.3) &&
        (marker.activity.category === 'food' ? mapFilters.food : mapFilters.activities) &&
        inCurrentBounds(marker.point),
    )
    const activityClusterRadiusMeters = mapMode === 'today' ? 95 : 5_000
    const displayActivityClusters = clusterActivityMarkers(displayActivities, activityClusterRadiusMeters)
    const displaySegments = segments.filter((segment) => {
      if (!mapFilters.travel) return false
      if (mapMode === 'today') {
        const transport = segment.transportId ? trip.transports.find((t) => t.id === segment.transportId) : undefined
        return transport ? isRelevantDay(transport.dayId) : false
      }
      return mapMode === 'all' || segment.points.some(([lat, lng]) => inTripArea(lat, lng))
    })

    const latlngs = displayStops.map((s) => [s.point.latitude, s.point.longitude] as [number, number])

    // Draw real per-leg routes (great-circle for flights, OSRM drive routes otherwise).
    if (displaySegments.length > 0) {
      displaySegments.forEach((seg) => {
        const s = styleForMode(seg.mode)
        L.polyline(seg.points, {
          color: s.color,
          weight: s.weight,
          opacity: 0.85,
          dashArray: s.dashArray,
        }).addTo(map)
      })
    } else if (latlngs.length > 1) {
      // While routes load, show a faint straight placeholder so the map isn't empty.
      L.polyline(latlngs, {
        color: 'hsl(0 0% 70%)',
        weight: 2,
        opacity: 0.4,
        dashArray: '4 6',
      }).addTo(map)
    }

    displayStops.forEach((stop) => {
      const marker = L.marker([stop.point.latitude, stop.point.longitude], {
        icon: buildNumberedIcon(stop.index),
      }).addTo(map)
      const dateLabel = new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }).format(new Date(`${stop.day.date}T12:00:00`))
      const directionsUrl =
        buildGoogleMapsDirectionsUrl({ name: stop.day.city, city: stop.day.country }) ?? ''
      marker.bindPopup(`
        <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;min-width:160px">
          <div style="font-weight:800;font-size:15px;margin-bottom:2px">${escapeHtml(stop.day.city)}</div>
          <div style="color:#5d646f;font-size:12px;margin-bottom:8px">${dateLabel}</div>
          <a href="${escapeHtml(directionsUrl)}" target="_blank" rel="noopener" style="color:hsl(359 67% 53%);font-size:12px;font-weight:600;text-decoration:none">Open in Maps →</a>
        </div>
      `)
      marker.on('click', () => selectEntity('day', stop.day.id))
    })

    // Excursion markers. Do not infer or draw car routes for these; only the
    // transport table should create route lines.
    displayExcursions.forEach((ex) => {
      const marker = L.marker([ex.point.latitude, ex.point.longitude], {
        icon: buildExcursionIcon(),
      }).addTo(map)
      marker.bindPopup(`
        <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;min-width:160px">
          <div style="font-weight:800;font-size:13px;margin-bottom:2px">★ ${escapeHtml(ex.placeName)}</div>
          <div style="color:#5d646f;font-size:11px;margin-bottom:6px">${escapeHtml(ex.activity.title)}</div>
          ${ex.hotelName ? `<div style="color:#888;font-size:11px">From ${escapeHtml(ex.hotelName)}</div>` : ''}
        </div>
      `)
      marker.on('click', () => selectEntity('mapPlace', mapPlaceId(ex.activity.id, ex.placeName, ex.point)))
    })

    // Activity markers — every itinerary activity with a resolved point gets a
    // larger category-specific marker. Skip duplicates that coincide with an
    // excursion marker (excursions use the same visual language as tours).
    displayActivityClusters.forEach((cluster) => {
      if (cluster.markers.length > 1) {
        const marker = L.marker([cluster.point.latitude, cluster.point.longitude], {
          icon: buildActivityClusterIcon(cluster.markers.length),
          zIndexOffset: 1500,
        }).addTo(map)
        marker.bindPopup(`
          <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;min-width:180px">
            <div style="font-weight:800;font-size:13px;margin-bottom:6px">${cluster.markers.length} nearby stops</div>
            <ul style="margin:0;padding-left:16px;color:#5d646f;font-size:12px">
              ${cluster.markers.slice(0, 8).map((item) => `<li>${escapeHtml(item.label)}</li>`).join('')}
            </ul>
          </div>
        `)
        marker.on('click', () => selectEntity(cluster.markers[0].detailEntityType, cluster.markers[0].detailEntityId))
        return
      }
      const { activity, point, label, detailEntityType, detailEntityId } = cluster.markers[0]
      const marker = L.marker([point.latitude, point.longitude], {
        icon: buildActivityIcon(activity.category),
        zIndexOffset: 1400,
      }).addTo(map)
      const day = trip.days.find((d) => d.id === activity.dayId)
      const categoryLabel = activityMarkerStyles[activity.category]?.label ?? activityMarkerStyles.other.label
      marker.bindPopup(`
        <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;min-width:160px">
          <div style="font-weight:800;font-size:13px;margin-bottom:2px">${escapeHtml(label)}</div>
          ${detailEntityType === 'activity' && label !== activity.title ? `<div style="color:#5d646f;font-size:11px;margin-bottom:2px">${escapeHtml(activity.title)}</div>` : ''}
          <div style="color:#5d646f;font-size:11px;margin-bottom:2px">${escapeHtml(categoryLabel)}</div>
          ${day ? `<div style="color:#888;font-size:11px">${escapeHtml(day.city ?? '')} · ${escapeHtml(day.date)}</div>` : ''}
        </div>
      `)
      marker.on('click', () => selectEntity(detailEntityType, detailEntityId))
    })

    // Hotel waypoint markers.
    displayHotels.forEach((h) => {
      const marker = L.marker([h.point.latitude, h.point.longitude], {
        icon: buildHotelIcon(),
      }).addTo(map)
      const name = h.stay.name.split('\n')[0]
      marker.bindPopup(`
        <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;min-width:160px">
          <div style="font-weight:800;font-size:14px;margin-bottom:2px">🏨 ${escapeHtml(name)}</div>
          ${h.stay.address ? `<div style="color:#5d646f;font-size:12px;margin-bottom:6px">${escapeHtml(h.stay.address)}</div>` : ''}
        </div>
      `)
      marker.on('click', () => selectEntity('stay', h.stay.id))
    })

    const allLatLngs: Array<[number, number]> = [
      ...latlngs,
      ...displayHotels.map((h) => [h.point.latitude, h.point.longitude] as [number, number]),
      ...displayExcursions.map((e) => [e.point.latitude, e.point.longitude] as [number, number]),
      ...displayActivities.map((marker) => [marker.point.latitude, marker.point.longitude] as [number, number]),
      ...(mapMode === 'all' ? displaySegments.flatMap((s) => s.points) : []),
    ]
    if (allLatLngs.length > 0) {
      map.fitBounds(L.latLngBounds(allLatLngs), { padding: [40, 40], maxZoom: mapMode === 'today' ? 12 : 7 })
    }
  }, [stops, segments, hotels, activityMarkers, excursions, selectEntity, trip.days, trip.transports, mapMode, todayTripDay, regionalCities, mapFilters])

  // Leaflet measures its container once. Recalculate after responsive layout or
  // orientation changes so tiles/controls do not clip on phones and tablets.
  useEffect(() => {
    const invalidate = () => mapRef.current?.invalidateSize()
    invalidate()
    window.addEventListener('resize', invalidate)
    window.addEventListener('orientationchange', invalidate)
    return () => {
      window.removeEventListener('resize', invalidate)
      window.removeEventListener('orientationchange', invalidate)
    }
  }, [mapMode])

  // Tear down on unmount.
  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
    }
  }, [])

  return (
    <div className="trip-map-screen p-4 lg:p-8 max-w-4xl mx-auto">
      <header className="mb-6">
        <h1 className="text-2xl lg:text-3xl font-display font-bold text-foreground">Trip map</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Live OpenStreetMap. Tap a marker for the day, or "Open in Maps" for directions.
        </p>
      </header>
      <div className="trip-map-mode-tabs" role="group" aria-label="Map view">
        {([
          ['trip', 'Trip'],
          ['today', 'Today'],
          ['all', 'All trip'],
        ] as const).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            className={mapMode === mode ? 'active' : ''}
            aria-pressed={mapMode === mode}
            onClick={() => setMapMode(mode)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="trip-map-filter-tabs" role="group" aria-label="Map layers">
        {([
          ['travel', 'Travel'],
          ['hotels', 'Hotels'],
          ['food', 'Food'],
          ['activities', 'Activities'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={mapFilters[key] ? 'active' : ''}
            aria-pressed={mapFilters[key]}
            onClick={() => setMapFilters((current) => ({ ...current, [key]: !current[key] }))}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        ref={mapContainerRef}
        role="application"
        aria-label="Trip route map"
        className="trip-map-container relative h-[60vh] min-h-[400px] rounded-2xl overflow-hidden border border-border bg-card shadow-sm"
      />
      {loading && (
        <p className="mt-3 text-sm text-muted-foreground italic">Geocoding trip cities…</p>
      )}
      {error && (
        <p className="mt-3 text-sm text-destructive">{error}</p>
      )}

      {segments.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {Array.from(new Set(segments.map((s) => s.mode))).map((mode) => {
            const s = styleForMode(mode)
            const label =
              mode === 'flight' ? 'Flight (great-circle)' :
              mode === 'train' ? 'Train' :
              mode === 'drive' ? 'Drive (OSRM)' :
              mode === 'bus' ? 'Bus' :
              mode === 'ferry' ? 'Ferry' : 'Other'
            return (
              <span
                key={mode}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary text-secondary-foreground"
              >
                <span
                  className="inline-block w-4 h-0.5"
                  style={{
                    background: s.color,
                    borderTop: s.dashArray ? `2px dashed ${s.color}` : undefined,
                    height: s.dashArray ? 0 : undefined,
                  }}
                />
                {label}
              </span>
            )
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2 text-xs" aria-label="Map marker legend">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary text-secondary-foreground">
          <span aria-hidden="true">🔴</span>
          Stop
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary text-secondary-foreground">
          <span aria-hidden="true">🏨</span>
          Hotel
        </span>
        {(['food', 'museum', 'sight', 'tour', 'experience', 'errand'] as const).map((category) => {
          const style = activityMarkerStyles[category]
          return (
            <span
              key={category}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary text-secondary-foreground"
            >
              <span aria-hidden="true">{style.icon}</span>
              {style.label}
            </span>
          )
        })}
      </div>

      <section className="mt-6">
        <h2 className="text-lg font-display font-semibold mb-3 flex items-center gap-2">
          <MapPin className="w-5 h-5" /> Stops
        </h2>
        <div className="space-y-2">
          {stops.length === 0 && !loading && (
            <p className="text-sm text-muted-foreground">No mappable cities yet.</p>
          )}
          {stops.map((stop) => {
            const directionsUrl = buildGoogleMapsDirectionsUrl({
              name: stop.day.city,
              city: stop.day.country,
            })
            const focusStop = () => {
              if (mapRef.current) {
                mapRef.current.flyTo([stop.point.latitude, stop.point.longitude], 11, {
                  duration: 0.8,
                })
              }
              mapContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
            return (
              <div
                key={stop.day.id}
                role="button"
                tabIndex={0}
                onClick={focusStop}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    focusStop()
                  }
                }}
                className="flex items-center gap-3 p-3 rounded-xl bg-card border border-border cursor-pointer hover:bg-secondary/40 transition-colors"
              >
                <div className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-sm shrink-0">
                  {stop.index}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-foreground truncate">{stop.day.city}</p>
                  <p className="text-xs text-muted-foreground">
                    {new Intl.DateTimeFormat(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    }).format(new Date(`${stop.day.date}T12:00:00`))}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!directionsUrl}
                  onClick={(e) => {
                    e.stopPropagation()
                    openExternal(directionsUrl)
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-secondary text-secondary-foreground text-xs font-medium hover:bg-secondary/80 transition-colors disabled:opacity-50"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Directions
                </button>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
