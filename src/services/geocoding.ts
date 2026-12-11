/**
 * Open-Meteo geocoding (free, no key, CC-BY 4.0).
 * https://open-meteo.com/en/docs/geocoding-api
 */

import { Capacitor, CapacitorHttp } from '@capacitor/core'

export interface GeoPoint {
  latitude: number
  longitude: number
  name: string
  country?: string
}

const cache = new Map<string, GeoPoint | null>()

/**
 * Known-city overrides — used when a name is ambiguous (a region, an
 * unincorporated area, or a name that matches a US town first). All coords
 * are real, no invented locations.
 */
const CITY_OVERRIDES: Record<string, GeoPoint> = {
  // Core stops
  tuscany: { latitude: 43.7711, longitude: 11.2486, name: 'Florence (Tuscany region)', country: 'Italy' },
  santorini: { latitude: 36.3932, longitude: 25.4615, name: 'Thira (Santorini)', country: 'Greece' },
  venice: { latitude: 45.4408, longitude: 12.3155, name: 'Venice', country: 'Italy' },
  florence: { latitude: 43.7696, longitude: 11.2558, name: 'Florence', country: 'Italy' },
  bologna: { latitude: 44.4949, longitude: 11.3426, name: 'Bologna', country: 'Italy' },
  london: { latitude: 51.5074, longitude: -0.1278, name: 'London', country: 'United Kingdom' },
  manchester: { latitude: 53.4808, longitude: -2.2426, name: 'Manchester', country: 'United Kingdom' },
  lisbon: { latitude: 38.7223, longitude: -9.1393, name: 'Lisbon', country: 'Portugal' },
  porto: { latitude: 41.1579, longitude: -8.6291, name: 'Porto', country: 'Portugal' },
  sintra: { latitude: 38.8029, longitude: -9.3817, name: 'Sintra', country: 'Portugal' },
  paris: { latitude: 48.8566, longitude: 2.3522, name: 'Paris', country: 'France' },
  madrid: { latitude: 40.4168, longitude: -3.7038, name: 'Madrid', country: 'Spain' },
  barcelona: { latitude: 41.3874, longitude: 2.1686, name: 'Barcelona', country: 'Spain' },
  // Tuscan day-trip towns mentioned in activities (real coords)
  montepulciano: { latitude: 43.0931, longitude: 11.7806, name: 'Montepulciano', country: 'Italy' },
  pienza: { latitude: 43.0788, longitude: 11.6786, name: 'Pienza', country: 'Italy' },
  montalcino: { latitude: 43.0584, longitude: 11.4895, name: 'Montalcino', country: 'Italy' },
  siena: { latitude: 43.3187, longitude: 11.3308, name: 'Siena', country: 'Italy' },
  'san gimignano': { latitude: 43.4684, longitude: 11.0431, name: 'San Gimignano', country: 'Italy' },
  cortona: { latitude: 43.2755, longitude: 11.9856, name: 'Cortona', country: 'Italy' },
  arezzo: { latitude: 43.4633, longitude: 11.8796, name: 'Arezzo', country: 'Italy' },
  pisa: { latitude: 43.7228, longitude: 10.4017, name: 'Pisa', country: 'Italy' },
  lucca: { latitude: 43.8430, longitude: 10.5076, name: 'Lucca', country: 'Italy' },
  chianti: { latitude: 43.4734, longitude: 11.3083, name: 'Chianti', country: 'Italy' },
  volterra: { latitude: 43.4019, longitude: 10.8606, name: 'Volterra', country: 'Italy' },
}

const PLACE_OVERRIDES: Record<string, GeoPoint> = {
  // Add places that free geocoders return inconsistently here, with real
  // coordinates, so their markers stay put when network geocoding misses.
}

function knownPlaceFromQuery(query: string): GeoPoint | null {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ')
  if (PLACE_OVERRIDES[normalized]) return PLACE_OVERRIDES[normalized]
  for (const [key, point] of Object.entries(PLACE_OVERRIDES)) {
    if (normalized.includes(key)) return point
  }
  return null
}

/** Keys to scan activity titles for. Exported so the map can detect mentions. */
export const KNOWN_PLACE_KEYS = Object.keys(CITY_OVERRIDES)

/**
 * Synchronously resolve a known place by name. Returns null for unknown places.
 * Use this to avoid network calls when scanning many activity titles.
 */
export function knownPlace(name?: string): GeoPoint | null {
  if (!name) return null
  const normalized = name.trim().toLowerCase()
  return CITY_OVERRIDES[normalized] ?? PLACE_OVERRIDES[normalized] ?? null
}

export async function geocodeCity(city: string, country?: string): Promise<GeoPoint | null> {
  if (!city) return null
  const key = `${city}|${country ?? ''}`
  if (cache.has(key)) return cache.get(key) ?? null

  // Override known-ambiguous names so we don't get bumped to a US town.
  const overrideKey = city.trim().toLowerCase()
  if (CITY_OVERRIDES[overrideKey]) {
    const point = CITY_OVERRIDES[overrideKey]
    cache.set(key, point)
    return point
  }

  // Travel days use route labels like "SFO → LHR" or combined labels like
  // "Manchester/London". Open-Meteo cannot geocode those literal strings, so
  // resolve weather against the first explicit stop/airport for that day.
  const routePoint = knownCityFromRouteLabel(city)
  if (routePoint) {
    cache.set(key, routePoint)
    return routePoint
  }

  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=5&language=en&format=json`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`geocode ${res.status}`)
    const json = await res.json()
    const results: GeoPoint[] = json.results ?? []
    const match = country
      ? results.find((r) => (r.country ?? '').toLowerCase().includes(country.toLowerCase())) ?? results[0]
      : results[0]
    cache.set(key, match ?? null)
    return match ?? null
  } catch {
    cache.set(key, null)
    return null
  }
}

function knownCityFromRouteLabel(city: string): GeoPoint | null {
  const iata = city.match(/\b[A-Z]{3}\b/)?.[0]
  if (iata) return lookupIata(iata)

  for (const part of city.split(/(?:→|\/)/)) {
    const point = CITY_OVERRIDES[part.trim().toLowerCase()]
    if (point) return point
  }
  return null
}

/**
 * General-purpose geocoder via Nominatim (OpenStreetMap).
 * Free, no key, but rate-limited (~1 req/sec). Use only for non-city queries
 * like airport codes, station names, or hotel addresses.
 */
export async function geocodePlace(query: string): Promise<GeoPoint | null> {
  if (!query) return null
  const key = `nominatim|${query}`
  if (cache.has(key)) return cache.get(key) ?? null
  const known = knownPlaceFromQuery(query)
  if (known) {
    cache.set(key, known)
    return known
  }
  const pending = nominatimInFlight.get(key)
  if (pending) return pending
  const lookup = scheduleNominatim(() => nominatimSearch(query))
    .then((point) => {
      cache.set(key, point)
      return point
    })
    // A network error or rate-limit reply is not cached, so the place is
    // looked up again next time instead of staying off the map.
    .catch(() => null)
    .finally(() => nominatimInFlight.delete(key))
  nominatimInFlight.set(key, lookup)
  return lookup
}

// Nominatim's usage policy allows at most one request a second and asks apps
// to identify themselves. Burst requests get an error reply, which a WebView
// reports as a CORS failure, so every lookup goes through this queue.
const NOMINATIM_GAP_MS = 1100
const NOMINATIM_USER_AGENT = 'TripPlanner/1.0 (+https://github.com/abhiroopb/trip-planner)'
const nominatimInFlight = new Map<string, Promise<GeoPoint | null>>()
let nominatimQueue: Promise<unknown> = Promise.resolve()
let lastNominatimAt = 0

function scheduleNominatim<T>(task: () => Promise<T>): Promise<T> {
  const run = nominatimQueue.then(async () => {
    const wait = lastNominatimAt + NOMINATIM_GAP_MS - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    lastNominatimAt = Date.now()
    return task()
  })
  nominatimQueue = run.catch(() => undefined)
  return run
}

async function nominatimSearch(query: string): Promise<GeoPoint | null> {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1`
  let json: unknown
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({ url, headers: { Accept: 'application/json', 'User-Agent': NOMINATIM_USER_AGENT } })
    if (res.status < 200 || res.status >= 300) throw new Error(`nominatim ${res.status}`)
    json = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
  } else {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`nominatim ${res.status}`)
    json = await res.json()
  }
  if (!Array.isArray(json) || json.length === 0) return null
  const first = json[0] as { lat: string; lon: string; display_name?: string }
  const latitude = parseFloat(first.lat)
  const longitude = parseFloat(first.lon)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  return { latitude, longitude, name: first.display_name ?? query }
}

/**
 * Tiny IATA → coordinates dictionary for common airports.
 * Avoids one extra Nominatim call per leg and works offline once cached.
 */
const IATA_AIRPORTS: Record<string, GeoPoint> = {
  SFO: { latitude: 37.6213, longitude: -122.3790, name: 'San Francisco International (SFO)' },
  LHR: { latitude: 51.4700, longitude: -0.4543, name: 'London Heathrow (LHR)' },
  LGW: { latitude: 51.1481, longitude: -0.1903, name: 'London Gatwick (LGW)' },
  STN: { latitude: 51.8860, longitude: 0.2389, name: 'London Stansted (STN)' },
  LTN: { latitude: 51.8763, longitude: -0.3683, name: 'London Luton (LTN)' },
  MAN: { latitude: 53.3537, longitude: -2.2750, name: 'Manchester (MAN)' },
  VCE: { latitude: 45.5053, longitude: 12.3519, name: 'Venice Marco Polo (VCE)' },
  FCO: { latitude: 41.8003, longitude: 12.2389, name: 'Rome Fiumicino (FCO)' },
  CIA: { latitude: 41.7994, longitude: 12.5949, name: 'Rome Ciampino (CIA)' },
  BLQ: { latitude: 44.5354, longitude: 11.2887, name: 'Bologna Marconi (BLQ)' },
  FLR: { latitude: 43.8100, longitude: 11.2051, name: 'Florence (FLR)' },
  MXP: { latitude: 45.6306, longitude: 8.7281, name: 'Milan Malpensa (MXP)' },
  JTR: { latitude: 36.3992, longitude: 25.4793, name: 'Santorini (JTR)' },
  ATH: { latitude: 37.9364, longitude: 23.9445, name: 'Athens (ATH)' },
  LIS: { latitude: 38.7742, longitude: -9.1342, name: 'Lisbon Humberto Delgado (LIS)' },
  OPO: { latitude: 41.2481, longitude: -8.6814, name: 'Porto Francisco Sá Carneiro (OPO)' },
  CDG: { latitude: 49.0097, longitude: 2.5479, name: 'Paris Charles de Gaulle (CDG)' },
  MAD: { latitude: 40.4983, longitude: -3.5676, name: 'Madrid Barajas (MAD)' },
  BCN: { latitude: 41.2974, longitude: 2.0833, name: 'Barcelona El Prat (BCN)' },
  JFK: { latitude: 40.6413, longitude: -73.7781, name: 'New York JFK (JFK)' },
}

export function lookupIata(iata?: string): GeoPoint | null {
  if (!iata) return null
  return IATA_AIRPORTS[iata.toUpperCase()] ?? null
}
