import { describe, expect, it } from 'vitest'
import { buildGoogleMapsDirectionsUrl } from './directions'

describe('buildGoogleMapsDirectionsUrl', () => {
  it('prefers place id and encodes travel mode', () => {
    expect(buildGoogleMapsDirectionsUrl({ placeId: 'abc123', address: '1 Main St' }, 'walking')).toContain('destination=place_id%3Aabc123')
  })

  it('falls back to address', () => {
    const url = buildGoogleMapsDirectionsUrl({ address: 'Piazza Maggiore, Bologna' }, 'transit')
    expect(url).toContain('Piazza+Maggiore')
    expect(url).toContain('travelmode=transit')
  })

  it('returns null when no sourced destination exists', () => {
    expect(buildGoogleMapsDirectionsUrl({})).toBeNull()
  })
})
