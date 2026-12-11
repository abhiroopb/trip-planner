import type { Activity } from '../types'

export interface NearbyPoint {
  latitude: number
  longitude: number
}

export interface NearbySearchContext {
  city?: string
  country?: string
  center?: NearbyPoint
  plannedNames?: string[]
  dayMode?: 'travel' | 'city' | 'transition' | 'unknown'
}

export type ExploreSuggestionGroup = 'Sights' | 'Museums' | 'Food' | 'Viewpoints' | 'Experiences'
export type ExploreSourceConfidence = 'Wikipedia match' | 'OSM place' | 'Search-link-only'

export interface OnlineNearbySuggestion {
  id: string
  title: string
  category: Activity['category']
  distanceMeters: number
  coordinates?: NearbyPoint
  sourceLabel: 'OpenStreetMap' | 'Wikipedia'
  sourceConfidence: ExploreSourceConfidence
  groupLabel: ExploreSuggestionGroup
  sourceUrl: string
  wikipediaTitle?: string
}

export interface NearbySuggestionDetail {
  description?: string
  imageUrl?: string
  wikipediaUrl?: string
  attribution?: string
}

export interface NearbySuggestionLink {
  label: 'Directions' | 'Google Maps' | 'TripAdvisor' | 'Wikipedia'
  url: string
  primary?: boolean
}

const OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter'
const WIKIPEDIA_ENDPOINT = 'https://en.wikipedia.org/w/api.php'

const CATEGORY_PRIORITY: Record<Activity['category'], number> = {
  sight: 1,
  museum: 2,
  experience: 3,
  tour: 4,
  food: 5,
  free_time: 6,
  lodging: 7,
  errand: 8,
  other: 9,
}

const SEARCH_RADIUS_METERS = 1800
const INFRASTRUCTURE_TAGS = new Set([
  'airport', 'bus_station', 'car_rental', 'charging_station', 'fuel', 'parking', 'parking_entrance', 'platform',
  'railway_station', 'station', 'taxi', 'tram_stop', 'train_station', 'transportation',
])
const INFRASTRUCTURE_NAME_RE = /\b(?:airport|bus station|car park|garage|parking|platform|railway station|station|taxi rank|train station|tram stop)\b/i
const GENERIC_NAME_RE = /\b(?:apartments?|bank|building|condominiums?|office|residence|supermarket)\b/i

function normalizeName(value?: string) {
  return (value ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function distanceMeters(a: NearbyPoint, b: NearbyPoint) {
  const earthRadius = 6371e3
  const lat1 = a.latitude * Math.PI / 180
  const lat2 = b.latitude * Math.PI / 180
  const deltaLat = (b.latitude - a.latitude) * Math.PI / 180
  const deltaLng = (b.longitude - a.longitude) * Math.PI / 180
  const h = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2
  return Math.round(earthRadius * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)))
}

export function distanceLabel(distance: number) {
  if (distance < 1000) return `${Math.max(50, Math.round(distance / 50) * 50)} m away`
  return `${(distance / 1000).toFixed(distance < 9500 ? 1 : 0)} km away`
}

export function buildNearbySearchLinks(context: NearbySearchContext) {
  const location = context.city ? [context.city, context.country].filter(Boolean).join(', ') : 'near me'
  const mapsCenter = context.center ? `${context.center.latitude},${context.center.longitude}` : location
  return [
    {
      label: 'Google Maps',
      description: `Live places near ${location}`,
      url: `https://www.google.com/maps/search/${encodeURIComponent(`things to do near ${mapsCenter}`)}`,
    },
    {
      label: 'TripAdvisor',
      description: `Traveler-ranked ideas for ${location}`,
      url: `https://www.tripadvisor.com/Search?q=${encodeURIComponent(`things to do ${location}`)}`,
    },
    {
      label: 'Food nearby',
      description: `Restaurants and cafés near ${location}`,
      url: `https://www.google.com/maps/search/${encodeURIComponent(`restaurants near ${mapsCenter}`)}`,
    },
  ]
}

export function buildSuggestionLinks(suggestion: OnlineNearbySuggestion, context: NearbySearchContext = {}): NearbySuggestionLink[] {
  const location = [suggestion.title, context.city, context.country].filter(Boolean).join(', ')
  const destination = suggestion.coordinates
    ? `${suggestion.coordinates.latitude},${suggestion.coordinates.longitude}`
    : location
  const wikipediaUrl = suggestion.sourceLabel === 'Wikipedia' ? suggestion.sourceUrl : undefined
  return [
    {
      label: 'Directions',
      primary: true,
      url: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`,
    },
    {
      label: 'Google Maps',
      url: `https://www.google.com/maps/search/${encodeURIComponent(location)}`,
    },
    {
      label: 'TripAdvisor',
      url: `https://www.tripadvisor.com/Search?q=${encodeURIComponent(location)}`,
    },
    {
      label: 'Wikipedia',
      url: wikipediaUrl ?? `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(suggestion.title)}`,
    },
  ]
}

export async function fetchSuggestionDetail(suggestion: OnlineNearbySuggestion, signal?: AbortSignal): Promise<NearbySuggestionDetail> {
  const title = suggestion.wikipediaTitle ?? suggestion.title
  const response = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, { signal })
  if (!response.ok) return {}
  const json = await response.json() as {
    extract?: string
    thumbnail?: { source?: string }
    content_urls?: { desktop?: { page?: string } }
    type?: string
  }
  if (json.type === 'disambiguation') return {}
  return {
    description: json.extract,
    imageUrl: json.thumbnail?.source,
    wikipediaUrl: json.content_urls?.desktop?.page,
    attribution: json.extract ? 'Wikipedia' : undefined,
  }
}

export async function fetchOpenStreetMapSuggestions(context: NearbySearchContext, signal?: AbortSignal): Promise<OnlineNearbySuggestion[]> {
  if (!context.center) return []
  const center = context.center
  const query = `
    [out:json][timeout:8];
    (
      node["tourism"~"museum|attraction|gallery|viewpoint|artwork|zoo|theme_park"](around:${SEARCH_RADIUS_METERS},${center.latitude},${center.longitude});
      way["tourism"~"museum|attraction|gallery|viewpoint|artwork|zoo|theme_park"](around:${SEARCH_RADIUS_METERS},${center.latitude},${center.longitude});
      relation["tourism"~"museum|attraction|gallery|viewpoint|artwork|zoo|theme_park"](around:${SEARCH_RADIUS_METERS},${center.latitude},${center.longitude});
      node["historic"](around:${SEARCH_RADIUS_METERS},${center.latitude},${center.longitude});
      way["historic"](around:${SEARCH_RADIUS_METERS},${center.latitude},${center.longitude});
      relation["historic"](around:${SEARCH_RADIUS_METERS},${center.latitude},${center.longitude});
      node["amenity"~"restaurant|cafe|bar|ice_cream"](around:${SEARCH_RADIUS_METERS},${center.latitude},${center.longitude});
      way["amenity"~"restaurant|cafe|bar|ice_cream"](around:${SEARCH_RADIUS_METERS},${center.latitude},${center.longitude});
      relation["amenity"~"restaurant|cafe|bar|ice_cream"](around:${SEARCH_RADIUS_METERS},${center.latitude},${center.longitude});
    );
    out center tags 60;
  `
  const response = await fetch(`${OVERPASS_ENDPOINT}?data=${encodeURIComponent(query)}`, { signal })
  if (!response.ok) throw new Error(`OpenStreetMap nearby search failed (${response.status})`)
  const json = await response.json() as { elements?: OverpassElement[] }
  return rankOverpassElements(json.elements ?? [], center, context.plannedNames ?? [], 10, context.dayMode)
}

export async function fetchWikipediaNearbySuggestions(context: NearbySearchContext, signal?: AbortSignal): Promise<OnlineNearbySuggestion[]> {
  if (!context.center) return []
  const params = new URLSearchParams({
    action: 'query',
    list: 'geosearch',
    gscoord: `${context.center.latitude}|${context.center.longitude}`,
    gsradius: '5000',
    gslimit: '14',
    format: 'json',
    origin: '*',
  })
  const response = await fetch(`${WIKIPEDIA_ENDPOINT}?${params}`, { signal })
  if (!response.ok) throw new Error(`Wikipedia nearby search failed (${response.status})`)
  const json = await response.json() as { query?: { geosearch?: WikipediaGeoPage[] } }
  return rankWikipediaPages(json.query?.geosearch ?? [], context.plannedNames ?? [], 10, context.dayMode)
}

export async function fetchNearbySuggestions(context: NearbySearchContext, signal?: AbortSignal): Promise<OnlineNearbySuggestion[]> {
  if (!context.center) return []
  const [osm, wikipedia] = await Promise.allSettled([
    fetchOpenStreetMapSuggestions(context, signal),
    fetchWikipediaNearbySuggestions(context, signal),
  ])
  if (signal?.aborted) return []
  const suggestions = [
    ...(osm.status === 'fulfilled' ? osm.value : []),
    ...(wikipedia.status === 'fulfilled' ? wikipedia.value : []),
  ]
  if (suggestions.length === 0 && osm.status === 'rejected' && wikipedia.status === 'rejected') {
    throw osm.reason instanceof Error ? osm.reason : new Error('Nearby search failed')
  }
  return dedupeSuggestions(suggestions)
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation'
  id: number
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
  tags?: Record<string, string | undefined>
}

interface WikipediaGeoPage {
  pageid: number
  title: string
  dist?: number
  lat?: number
  lon?: number
}

export function rankOverpassElements(elements: OverpassElement[], center: NearbyPoint, plannedNames: string[], limit = 10, dayMode: NearbySearchContext['dayMode'] = 'city'): OnlineNearbySuggestion[] {
  const planned = new Set(plannedNames.map(normalizeName).filter(Boolean))
  const byName = new Map<string, OnlineNearbySuggestion>()
  for (const element of elements) {
    const title = element.tags?.name?.trim()
    const point = typeof element.lat === 'number' && typeof element.lon === 'number'
      ? { latitude: element.lat, longitude: element.lon }
      : element.center
        ? { latitude: element.center.lat, longitude: element.center.lon }
        : undefined
    if (!title || !point) continue
    const normalized = normalizeName(title)
    if (!normalized || planned.has(normalized)) continue
    if (shouldRejectInfrastructure(title, element.tags ?? {}, dayMode)) continue
    const category = categoryForTags(element.tags ?? {})
    if (!category) continue
    const candidate: OnlineNearbySuggestion = {
      id: `osm-${element.type}-${element.id}`,
      title,
      category,
      distanceMeters: distanceMeters(center, point),
      coordinates: point,
      sourceLabel: 'OpenStreetMap',
      sourceConfidence: 'OSM place',
      groupLabel: groupForSuggestion(category, element.tags),
      sourceUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
    }
    const existing = byName.get(normalized)
    if (!existing || candidate.distanceMeters < existing.distanceMeters) byName.set(normalized, candidate)
  }
  return Array.from(byName.values())
    .sort(compareSuggestions)
    .slice(0, limit)
}

export function rankWikipediaPages(pages: WikipediaGeoPage[], plannedNames: string[], limit = 10, dayMode: NearbySearchContext['dayMode'] = 'city'): OnlineNearbySuggestion[] {
  const planned = new Set(plannedNames.map(normalizeName).filter(Boolean))
  return pages
    .map<OnlineNearbySuggestion | null>((page) => {
      const title = page.title?.trim()
      const normalized = normalizeName(title)
      if (!title || !normalized || planned.has(normalized) || /\b(disambiguation|list of)\b/i.test(title)) return null
      if (shouldRejectInfrastructure(title, {}, dayMode)) return null
      const category = wikipediaCategory(title)
      return {
        id: `wiki-${page.pageid}`,
        title,
        category,
        distanceMeters: Math.round(page.dist ?? 0),
        coordinates: typeof page.lat === 'number' && typeof page.lon === 'number'
          ? { latitude: page.lat, longitude: page.lon }
          : undefined,
        sourceLabel: 'Wikipedia',
        sourceConfidence: 'Wikipedia match',
        groupLabel: groupForSuggestion(category),
        sourceUrl: `https://en.wikipedia.org/?curid=${page.pageid}`,
        wikipediaTitle: title,
      }
    })
    .filter((item): item is OnlineNearbySuggestion => Boolean(item))
    .sort(compareSuggestions)
    .slice(0, limit)
}

function dedupeSuggestions(suggestions: OnlineNearbySuggestion[], limit = 12) {
  const byName = new Map<string, OnlineNearbySuggestion>()
  for (const suggestion of suggestions) {
    const key = normalizeName(suggestion.title)
    const existing = byName.get(key)
    if (!existing || sourcePriority(suggestion) < sourcePriority(existing) || suggestion.distanceMeters < existing.distanceMeters) {
      byName.set(key, suggestion)
    }
  }
  return Array.from(byName.values())
    .sort(compareSuggestions)
    .slice(0, limit)
}

function sourcePriority(suggestion: OnlineNearbySuggestion) {
  return suggestion.sourceLabel === 'OpenStreetMap' ? 0 : 1
}

function compareSuggestions(a: OnlineNearbySuggestion, b: OnlineNearbySuggestion) {
  return CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category]
    || sourcePriority(a) - sourcePriority(b)
    || a.distanceMeters - b.distanceMeters
    || a.title.localeCompare(b.title)
}

function categoryForTags(tags: Record<string, string | undefined>): Activity['category'] | undefined {
  const tourism = tags.tourism
  const amenity = tags.amenity
  if (amenity === 'restaurant' || amenity === 'cafe' || amenity === 'bar' || amenity === 'ice_cream') return 'food'
  if (tourism === 'museum' || tourism === 'gallery') return 'museum'
  if (tourism === 'attraction' || tourism === 'viewpoint' || tourism === 'artwork' || tags.historic) return 'sight'
  return undefined
}

function wikipediaCategory(title: string): Activity['category'] {
  if (/museum|gallery|palace|basilica|church|cathedral|tower|theatre|theater/i.test(title)) return 'museum'
  if (/restaurant|cafe|café|bar|gelato|market/i.test(title)) return 'food'
  return 'sight'
}

function groupForSuggestion(category: Activity['category'], tags?: Record<string, string | undefined>): ExploreSuggestionGroup {
  if (tags?.tourism === 'viewpoint') return 'Viewpoints'
  if (category === 'museum') return 'Museums'
  if (category === 'food') return 'Food'
  if (category === 'tour' || category === 'experience') return 'Experiences'
  return 'Sights'
}

function shouldRejectInfrastructure(title: string, tags: Record<string, string | undefined>, dayMode: NearbySearchContext['dayMode']) {
  const isTravelDay = dayMode === 'travel' || dayMode === 'transition'
  const joinedTagValues = Object.values(tags).filter(Boolean).join(' ').toLowerCase()
  const isInfrastructure = INFRASTRUCTURE_NAME_RE.test(title)
    || GENERIC_NAME_RE.test(title)
    || Array.from(INFRASTRUCTURE_TAGS).some((tag) => joinedTagValues.includes(tag))
    || Boolean(tags.railway || tags.public_transport || tags.highway)
  if (!isInfrastructure) return false
  if (isTravelDay && /\b(?:airport|bus station|railway station|station|train station)\b/i.test(title)) return false
  return true
}
