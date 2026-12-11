export interface DirectionsDestination {
  placeId?: string
  latLng?: string
  address?: string
  name?: string
  city?: string
}

export function buildGoogleMapsDirectionsUrl(destination: DirectionsDestination, mode?: 'driving' | 'transit' | 'walking'): string | null {
  const query = destination.placeId
    ? `place_id:${destination.placeId}`
    : destination.latLng ?? destination.address ?? [destination.name, destination.city].filter(Boolean).join(', ')

  if (!query) return null

  const params = new URLSearchParams({ api: '1', destination: query })
  if (mode) params.set('travelmode', mode)
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

export function buildPlaceSearchUrl(nameOrAddress?: string): string | null {
  if (!nameOrAddress) return null
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: nameOrAddress }).toString()}`
}
