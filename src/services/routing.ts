// Real transit routing for the trip map.
// - Flights → great-circle arc (curved geodesic) between origin/destination.
// - Drives → OSRM driving route polyline.
// - Trains / buses / ferries → straight modal line. We intentionally do not
//   ask OSRM for these; its public endpoint returns car routes, which makes
//   non-car legs look like road trips.
// - Falls back to a straight line if the routing service is unreachable.
//
// OSRM public demo endpoint (https://router.project-osrm.org) is free and unauthenticated.
// It is rate-limited; results are cached in-memory for the session.

import type { GeoPoint } from './geocoding'

export type LegMode = 'flight' | 'drive' | 'train' | 'bus' | 'ferry' | 'unknown'

export interface RoutedLeg {
  mode: LegMode
  points: Array<[number, number]> // [lat, lng]
  source: 'great-circle' | 'osrm' | 'straight'
}

const osrmCache = new Map<string, Array<[number, number]>>()

function toRad(deg: number) {
  return (deg * Math.PI) / 180
}
function toDeg(rad: number) {
  return (rad * 180) / Math.PI
}

/**
 * Interpolated great-circle path. Produces an arc that matches how planes
 * actually fly — not a straight line on a Mercator map.
 */
export function greatCircle(a: GeoPoint, b: GeoPoint, segments = 64): Array<[number, number]> {
  const lat1 = toRad(a.latitude)
  const lon1 = toRad(a.longitude)
  const lat2 = toRad(b.latitude)
  const lon2 = toRad(b.longitude)
  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((lat2 - lat1) / 2) ** 2 +
          Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2,
      ),
    )
  if (d === 0) return [[a.latitude, a.longitude]]
  const out: Array<[number, number]> = []
  for (let i = 0; i <= segments; i++) {
    const f = i / segments
    const A = Math.sin((1 - f) * d) / Math.sin(d)
    const B = Math.sin(f * d) / Math.sin(d)
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2)
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2)
    const z = A * Math.sin(lat1) + B * Math.sin(lat2)
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y))
    const lon = Math.atan2(y, x)
    out.push([toDeg(lat), toDeg(lon)])
  }
  return out
}

export interface DrivingRouteDetails {
  points: Array<[number, number]>
  /** seconds */
  durationSec: number
  /** meters */
  distanceMeters: number
}

const osrmDetailsCache = new Map<string, DrivingRouteDetails>()

export async function fetchDrivingRouteDetails(a: GeoPoint, b: GeoPoint): Promise<DrivingRouteDetails | null> {
  const key = `${a.latitude.toFixed(4)},${a.longitude.toFixed(4)}|${b.latitude.toFixed(4)},${b.longitude.toFixed(4)}`
  if (osrmDetailsCache.has(key)) return osrmDetailsCache.get(key)!
  const url = `https://router.project-osrm.org/route/v1/driving/${a.longitude},${a.latitude};${b.longitude},${b.latitude}?overview=full&geometries=geojson`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const json: unknown = await res.json()
    if (
      typeof json === 'object' &&
      json !== null &&
      'routes' in json &&
      Array.isArray((json as { routes: unknown[] }).routes) &&
      (json as { routes: unknown[] }).routes.length > 0
    ) {
      const route = (json as {
        routes: Array<{
          geometry: { coordinates: Array<[number, number]> }
          duration: number
          distance: number
        }>
      }).routes[0]
      const coords = route?.geometry?.coordinates
      if (Array.isArray(coords)) {
        const details: DrivingRouteDetails = {
          points: coords.map(([lon, lat]) => [lat, lon] as [number, number]),
          durationSec: route.duration,
          distanceMeters: route.distance,
        }
        osrmDetailsCache.set(key, details)
        return details
      }
    }
  } catch {
    // ignore
  }
  return null
}

export async function fetchDrivingRoute(a: GeoPoint, b: GeoPoint): Promise<Array<[number, number]> | null> {
  const key = `${a.latitude.toFixed(4)},${a.longitude.toFixed(4)}|${b.latitude.toFixed(4)},${b.longitude.toFixed(4)}`
  if (osrmCache.has(key)) return osrmCache.get(key)!
  const url = `https://router.project-osrm.org/route/v1/driving/${a.longitude},${a.latitude};${b.longitude},${b.latitude}?overview=full&geometries=geojson`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const json: unknown = await res.json()
    if (
      typeof json === 'object' &&
      json !== null &&
      'routes' in json &&
      Array.isArray((json as { routes: unknown[] }).routes) &&
      (json as { routes: unknown[] }).routes.length > 0
    ) {
      const route = (json as { routes: Array<{ geometry: { coordinates: Array<[number, number]> } }> })
        .routes[0]
      const coords = route?.geometry?.coordinates
      if (Array.isArray(coords)) {
        const points = coords.map(([lon, lat]) => [lat, lon] as [number, number])
        osrmCache.set(key, points)
        return points
      }
    }
  } catch {
    // ignore — fall back to straight line
  }
  return null
}

export async function routeLeg(mode: LegMode, a: GeoPoint, b: GeoPoint): Promise<RoutedLeg> {
  if (mode === 'flight') {
    return { mode, points: greatCircle(a, b), source: 'great-circle' }
  }
  if (mode !== 'drive') {
    return { mode, points: [[a.latitude, a.longitude], [b.latitude, b.longitude]], source: 'straight' }
  }
  const osrm = await fetchDrivingRoute(a, b)
  if (osrm) return { mode, points: osrm, source: 'osrm' }
  return { mode, points: [[a.latitude, a.longitude], [b.latitude, b.longitude]], source: 'straight' }
}

export function styleForMode(mode: LegMode): { color: string; dashArray?: string; weight: number } {
  switch (mode) {
    case 'flight':
      return { color: 'hsl(359 67% 53%)', dashArray: '8 6', weight: 3 }
    case 'train':
      return { color: 'hsl(213 80% 45%)', weight: 4 }
    case 'drive':
      return { color: 'hsl(28 85% 50%)', weight: 4 }
    case 'bus':
      return { color: 'hsl(140 55% 40%)', weight: 4 }
    case 'ferry':
      return { color: 'hsl(195 75% 45%)', dashArray: '4 6', weight: 3 }
    default:
      return { color: 'hsl(0 0% 50%)', dashArray: '4 6', weight: 2 }
  }
}
