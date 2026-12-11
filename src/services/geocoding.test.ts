import { describe, expect, it } from 'vitest'
import { geocodeCity } from './geocoding'

describe('geocodeCity', () => {
  it('resolves travel-day route labels to a concrete weather location', async () => {
    await expect(geocodeCity('JFK → LHR', 'UK/US')).resolves.toMatchObject({
      name: 'New York JFK (JFK)',
      latitude: 40.6413,
      longitude: -73.7781,
    })
  })

  it('resolves slash-separated multi-city labels to the first known city', async () => {
    await expect(geocodeCity('Manchester/London', 'UK/US')).resolves.toMatchObject({
      name: 'Manchester',
      country: 'United Kingdom',
    })
  })
})
