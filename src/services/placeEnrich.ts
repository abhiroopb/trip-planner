/**
 * Lightweight place enrichment using free, key-less, CORS-enabled APIs.
 *
 * - Wikipedia REST `summary` for description + thumbnail (CC-BY-SA 4.0).
 * - Open-Meteo for weather (separate service).
 * - All other rich sources (Google Place photos, Yelp content, TripAdvisor)
 *   are deliberately link-out only per `data/sourcePolicy.ts`.
 */

export interface PlaceEnrichment {
  title: string
  description?: string
  imageUrl?: string
  attribution?: string
  sourceUrl?: string
  license?: string
}

const cache = new Map<string, PlaceEnrichment | null>()
const TTL_MS = 24 * 60 * 60 * 1000 // 24h
const cacheTime = new Map<string, number>()

function cacheKey(name: string, city?: string) {
  return `${name.toLowerCase().trim()}|${(city ?? '').toLowerCase().trim()}`
}

async function wikipediaSearch(query: string): Promise<string | null> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=1&namespace=0&format=json&origin=*`
    const res = await fetch(url)
    if (!res.ok) return null
    const json = await res.json()
    const titles: string[] = json?.[1] ?? []
    return titles[0] ?? null
  } catch {
    return null
  }
}

async function wikipediaSummary(title: string): Promise<PlaceEnrichment | null> {
  try {
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const json = await res.json()
    if (!json?.title) return null
    return {
      title: json.title,
      description: json.extract,
      imageUrl: json.thumbnail?.source ?? json.originalimage?.source,
      attribution: 'Wikipedia',
      sourceUrl: json.content_urls?.desktop?.page,
      license: 'CC BY-SA 4.0',
    }
  } catch {
    return null
  }
}

// Words that don't count toward "this Wikipedia article is actually about the place".
// NOTE: deliberately NOT including "palazzo"/"hotel"/etc. — they're meaningful
// place-type words and stripping them breaks alt-name matches like
// "Palazzo Comunale" ↔ "Palazzo d'Accursio".
const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'in', 'at', 'on', 'to', 'for',
  'restaurant', 'cafe', 'caffe', 'bar', 'bistro',
  'lunch', 'dinner', 'breakfast', 'brunch', 'aperitivo', 'gelato',
  'di', 'da', 'del', 'della', 'dei', 'la', 'le', 'il', 'san', 'santa', 'santo', 'sant',
])

// City aliases mirrored from tripDataBuilder so geographic sanity covers
// localized name forms (Venice ↔ Venezia, Florence ↔ Firenze, etc.).
const CITY_HINTS: Record<string, string[]> = {
  venice: ['venice', 'venezia', 'veneto', 'italy', 'italian'],
  florence: ['florence', 'firenze', 'tuscany', 'toscana', 'italy', 'italian'],
  tuscany: ['tuscany', 'toscana', 'italy', 'italian', 'florence', 'firenze', 'siena', 'pisa', 'lucca'],
  rome: ['rome', 'roma', 'lazio', 'italy', 'italian'],
  athens: ['athens', 'athina', 'attica', 'greek', 'greece'],
  london: ['london', 'england', 'british', 'uk'],
  manchester: ['manchester', 'england', 'british', 'uk'],
  santorini: ['santorini', 'thira', 'greek', 'greece', 'cyclades'],
}

// Phrases in the Wikipedia extract that signal the article is NOT about a place
// we'd care about for a travel-planning detail sheet. The `[^.]{0,60}` bound
// keeps the match inside one clause — without it, an otherwise-place article
// (e.g. Santa Croce, Florence mentioning "composer Rossini" 200 chars in)
// falsely trips the guard.
const NON_PLACE_PATTERNS = [
  /\bis (the|a|an) [^.]{0,60}(song|single|album|track|ep|extended play)\b/i,
  /\bis (the|a|an) [^.]{0,60}(film|movie|tv series|television series|sitcom|web series)\b/i,
  /\bis (the|a|an) [^.]{0,60}(novel|book|short story|comic|manga|graphic novel)\b/i,
  /\bis (the|a|an) [^.]{0,60}(video game|board game|card game|tabletop)\b/i,
  /\bis (the|a|an) [^.]{0,60}(band|musician|singer|rapper|composer|artist|musical group|girl group|boy group)\b/i,
  /\bis (the|a|an) [^.]{0,60}(politician|footballer|actor|actress|writer|player)\b/i,
  /\bis a (list|disambiguation)\b/i,
  /\(disambiguation\)/i,
]

function significantTokens(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t && t.length > 2 && !STOPWORDS.has(t))
}

function stripParens(s: string): string {
  return s.replace(/\s*\([^)]*\)\s*$/g, '').trim()
}

/**
 * A Wikipedia hit is "real" if the article title contains the bare query as
 * a contiguous substring OR has high token overlap (≥ 50%) with the query.
 * Single shared token is NOT enough — that's what let "Dalla Lolla" match
 * "Dalla Dalla" (an Itzy song).
 */
function isLikelyRealMatch(query: string, wikipediaTitle: string): boolean {
  const bareQuery = stripParens(query).toLowerCase()
  const bareTitle = stripParens(wikipediaTitle).toLowerCase()
  // Substring acceptance (either direction). Handles both "Tower of London"
  // matching itself AND "Palazzo Comunale" ↔ "Palazzo d'Accursio" via tokens
  // and "Grand Canal (Venice)" ↔ "Grand Canal" via the reverse direction.
  if (bareQuery.length >= 4 && bareTitle.includes(bareQuery)) return true
  if (bareTitle.length >= 4 && bareQuery.includes(bareTitle)) return true
  const queryTokens = significantTokens(bareQuery)
  const titleTokens = new Set(significantTokens(wikipediaTitle))
  if (queryTokens.length === 0 || titleTokens.size === 0) return false
  // Single-token names need an exact title-token hit (e.g. "Uffizi").
  if (queryTokens.length === 1) return titleTokens.has(queryTokens[0])
  // Multi-token names need at least half the query tokens to appear.
  const hits = queryTokens.filter((t) => titleTokens.has(t)).length
  return hits / queryTokens.length >= 0.5
}

/**
 * Geographic sanity: at least one of the city's known aliases (or, for
 * unknown cities, the raw city/country tokens) must appear in the summary
 * extract. Without this, a query for "Farini Venice" could return an article
 * about an Australian shearing town.
 */
function isGeographicallyRelevant(extract: string, city: string | undefined): boolean {
  if (!city) return true
  const lower = extract.toLowerCase()
  const aliases = CITY_HINTS[city.toLowerCase()] ?? [city.toLowerCase()]
  return aliases.some((a) => lower.includes(a))
}

/**
 * Category-aware rejection: if the activity is a place (food/lodging) and
 * the article is about a song/band/film/etc., reject.
 */
function passesCategoryGuard(extract: string, category: string | undefined): boolean {
  if (!category) return true
  const sensitive = /^(food|sight|tour|museum|experience|lodging|stay)$/i.test(category)
  if (!sensitive) return true
  return !NON_PLACE_PATTERNS.some((re) => re.test(extract))
}

/**
 * Best-effort: search Wikipedia for "<name> <city>" then fall back to
 * the bare name. Returns `null` if no match — including when Wikipedia
 * returns a confidently-wrong global hit (e.g. a small hotel name
 * that matches a software company or a song).
 *
 * The function is deliberately conservative: it would rather return `null`
 * than attach a misleading description.
 */
export async function fetchPlaceEnrichment(
  name: string,
  city?: string,
  category?: string,
): Promise<PlaceEnrichment | null> {
  if (!name) return null
  const key = `${cacheKey(name, city)}|${category ?? ''}`
  const ts = cacheTime.get(key)
  if (ts && Date.now() - ts < TTL_MS) return cache.get(key) ?? null

  const candidates = [city ? `${name} ${city}` : null, name].filter(Boolean) as string[]
  for (const candidate of candidates) {
    const title = await wikipediaSearch(candidate)
    if (!title) continue
    if (!isLikelyRealMatch(name, title)) continue
    const summary = await wikipediaSummary(title)
    if (!summary) continue
    const extract = summary.description ?? ''
    if (!isGeographicallyRelevant(extract, city)) continue
    if (!passesCategoryGuard(extract, category)) continue
    cache.set(key, summary)
    cacheTime.set(key, Date.now())
    return summary
  }
  cache.set(key, null)
  cacheTime.set(key, Date.now())
  return null
}

/**
 * Build link-out URLs for external review sources. These are always
 * link-only per the source policy — we never cache the content.
 */
export interface ReviewLink {
  label: string
  url: string
}

export function buildReviewLinks({
  name,
  city,
  address,
  googleMapsUrl,
  yelpUrl,
  tripadvisorUrl,
}: {
  name: string
  city?: string
  address?: string
  /** Pre-resolved direct link to the place card on Google Maps */
  googleMapsUrl?: string
  /** Pre-resolved direct link to the Yelp business page */
  yelpUrl?: string
  /** Pre-resolved direct link to the TripAdvisor attraction/restaurant/hotel page */
  tripadvisorUrl?: string
}): ReviewLink[] {
  const location = address?.split('\n')[0] ?? city
  const query = location ? `${name} ${location}` : name
  const links: ReviewLink[] = []
  links.push({
    label: 'Google',
    url:
      googleMapsUrl ??
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
  })
  // Only surface Yelp/TripAdvisor when we have a resolved direct page —
  // generic search pages were the bug the user kept flagging.
  if (yelpUrl) links.push({ label: 'Yelp', url: yelpUrl })
  if (tripadvisorUrl) links.push({ label: 'TripAdvisor', url: tripadvisorUrl })
  return links
}
