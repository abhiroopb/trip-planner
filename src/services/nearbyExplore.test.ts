import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildNearbySearchLinks, buildSuggestionLinks, distanceLabel, fetchNearbySuggestions, fetchSuggestionDetail, rankOverpassElements, rankWikipediaPages } from './nearbyExplore'

describe('nearby explore recommendations', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('ranks open-data places by useful category and excludes planned stops', () => {
    const center = { latitude: 45.434, longitude: 12.339 }
    const ranked = rankOverpassElements([
      { type: 'node', id: 1, lat: 45.434, lon: 12.339, tags: { name: 'St. Mark’s Square', tourism: 'attraction' } },
      { type: 'node', id: 2, lat: 45.438, lon: 12.335, tags: { name: 'Peggy Guggenheim Collection', tourism: 'museum' } },
      { type: 'node', id: 3, lat: 45.436, lon: 12.336, tags: { name: 'Gelateria Nico', amenity: 'ice_cream' } },
      { type: 'node', id: 4, lat: 45.450, lon: 12.340, tags: { name: 'Random Café', amenity: 'cafe' } },
      { type: 'node', id: 5, lat: 45.452, lon: 12.341, tags: { name: 'Venice Parking Garage', amenity: 'parking' } },
    ], center, ['St. Mark’s Square'])

    expect(ranked.map((item) => item.title)).toEqual([
      'Peggy Guggenheim Collection',
      'Gelateria Nico',
      'Random Café',
    ])
    expect(ranked[0]).toMatchObject({ category: 'museum', sourceLabel: 'OpenStreetMap', groupLabel: 'Museums', sourceConfidence: 'OSM place' })
    expect(ranked.map((item) => item.title)).not.toContain('Venice Parking Garage')
  })

  it('builds link-only Google and TripAdvisor searches for restricted review/photo sources', () => {
    const links = buildNearbySearchLinks({ city: 'Venice', country: 'Italy', center: { latitude: 45.434, longitude: 12.339 } })

    expect(links.map((link) => link.label)).toEqual(['Google Maps', 'TripAdvisor', 'Food nearby'])
    expect(links[0].url).toContain('google.com/maps/search')
    expect(links[1].url).toContain('tripadvisor.com/Search')
  })

  it('formats distances for quick scanning', () => {
    expect(distanceLabel(230)).toBe('250 m away')
    expect(distanceLabel(1350)).toBe('1.4 km away')
  })

  it('builds place-detail links for directions, reviews, and public sources', () => {
    const links = buildSuggestionLinks({
      id: 'wiki-10',
      title: 'Rialto Bridge',
      category: 'sight',
      distanceMeters: 500,
      coordinates: { latitude: 45.438, longitude: 12.336 },
      sourceLabel: 'Wikipedia',
      sourceConfidence: 'Wikipedia match',
      groupLabel: 'Sights',
      sourceUrl: 'https://en.wikipedia.org/?curid=10',
      wikipediaTitle: 'Rialto Bridge',
    }, { city: 'Venice', country: 'Italy' })

    expect(links.map((link) => link.label)).toEqual(['Directions', 'Google Maps', 'TripAdvisor', 'Wikipedia'])
    expect(links[0].url).toContain('google.com/maps/dir')
    expect(links[1].url).toContain('google.com/maps/search')
    expect(links[2].url).toContain('tripadvisor.com/Search')
    expect(links[3].url).toContain('curid=10')
  })

  it('turns Wikipedia geosearch pages into nearby place cards', () => {
    const ranked = rankWikipediaPages([
      { pageid: 1, title: 'St. Mark’s Square', dist: 0 },
      { pageid: 2, title: 'Doge’s Palace', dist: 120 },
      { pageid: 3, title: 'List of buildings in Venice', dist: 200 },
      { pageid: 4, title: 'Rialto Bridge', dist: 620 },
      { pageid: 5, title: 'Florence railway station', dist: 60 },
    ], ['St. Mark’s Square'])

    expect(ranked.map((item) => item.title)).toEqual(['Rialto Bridge', 'Doge’s Palace'])
    expect(ranked[1]).toMatchObject({ category: 'museum', sourceLabel: 'Wikipedia', sourceConfidence: 'Wikipedia match' })
  })

  it('falls back to Wikipedia when OpenStreetMap returns no nearby items', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('overpass-api')) return new Response(JSON.stringify({ elements: [] }), { status: 200 })
      return new Response(JSON.stringify({
        query: { geosearch: [{ pageid: 10, title: 'Rialto Bridge', dist: 500 }] },
      }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const suggestions = await fetchNearbySuggestions({ center: { latitude: 45.434, longitude: 12.339 }, plannedNames: [] })

    expect(suggestions).toEqual([expect.objectContaining({ title: 'Rialto Bridge', sourceLabel: 'Wikipedia' })])
  })

  it('loads image and description details from Wikipedia summaries', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      extract: 'A famous bridge in Venice.',
      thumbnail: { source: 'https://example.com/rialto.jpg' },
      content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Rialto_Bridge' } },
    }), { status: 200 })))

    await expect(fetchSuggestionDetail({
      id: 'wiki-10',
      title: 'Rialto Bridge',
      category: 'sight',
      distanceMeters: 500,
      sourceLabel: 'Wikipedia',
      sourceConfidence: 'Wikipedia match',
      groupLabel: 'Sights',
      sourceUrl: 'https://en.wikipedia.org/?curid=10',
    })).resolves.toEqual({
      description: 'A famous bridge in Venice.',
      imageUrl: 'https://example.com/rialto.jpg',
      wikipediaUrl: 'https://en.wikipedia.org/wiki/Rialto_Bridge',
      attribution: 'Wikipedia',
    })
  })
})
