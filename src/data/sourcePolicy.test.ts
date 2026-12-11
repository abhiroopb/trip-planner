import { describe, expect, it } from 'vitest'
import { canCacheSourceField, getSourcePolicy } from './sourcePolicy'

describe('source policy', () => {
  it('allows user PDFs to persist offline', () => {
    expect(getSourcePolicy('pdf').cachePolicy).toBe('user_pdf')
    expect(canCacheSourceField({ type: 'pdf', label: 'Ticket PDF', confidence: 'confirmed' }, 'text')).toBe(true)
  })

  it('keeps Google and TripAdvisor reviews/photos link-only by default', () => {
    expect(canCacheSourceField({ type: 'google', label: 'Google Maps', confidence: 'confirmed' }, 'reviews')).toBe(false)
    expect(canCacheSourceField({ type: 'tripadvisor', label: 'TripAdvisor', confidence: 'confirmed' }, 'images')).toBe(false)
  })

  it('blocks caching ambiguous public matches', () => {
    expect(canCacheSourceField({ type: 'wikimedia', label: 'Wikivoyage', confidence: 'ambiguous' as never }, 'text')).toBe(false)
  })
})
