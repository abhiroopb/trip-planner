import type { CachePolicyId, SourceRef, SourceType } from '../types'

export interface SourcePolicy {
  sourceType: SourceType
  label: string
  cachePolicy: CachePolicyId
  canCacheText: boolean
  canCacheImages: boolean
  canCacheReviews: boolean
  defaultBehavior: string
}

export const sourcePolicies: SourcePolicy[] = [
  {
    sourceType: 'pdf',
    label: 'User-provided PDFs / ZIP imports',
    cachePolicy: 'user_pdf',
    canCacheText: true,
    canCacheImages: true,
    canCacheReviews: false,
    defaultBehavior: 'Persist in app-private storage because the user supplied the trip document.',
  },
  {
    sourceType: 'official_site',
    label: 'Official operator / hotel / venue / booking pages',
    cachePolicy: 'official_with_attribution',
    canCacheText: true,
    canCacheImages: false,
    canCacheReviews: false,
    defaultBehavior: 'Cache only reviewed facts and short snippets with URL/timestamp; link out for full pages/images unless terms are explicit.',
  },
  {
    sourceType: 'wikimedia',
    label: 'Wikimedia / Wikivoyage / open-license sources',
    cachePolicy: 'persistent_allowed',
    canCacheText: true,
    canCacheImages: true,
    canCacheReviews: false,
    defaultBehavior: 'Cache with license, author, source URL, and attribution when the exact place match is confirmed.',
  },
  {
    sourceType: 'google',
    label: 'Google Maps / Places',
    cachePolicy: 'link_only',
    canCacheText: false,
    canCacheImages: false,
    canCacheReviews: false,
    defaultBehavior: 'Use place IDs, directions, and external links; do not persist reviews/photos/descriptions unless a configured API policy allows it.',
  },
  {
    sourceType: 'tripadvisor',
    label: 'TripAdvisor',
    cachePolicy: 'link_only',
    canCacheText: false,
    canCacheImages: false,
    canCacheReviews: false,
    defaultBehavior: 'Link out by default; do not cache reviews/photos/rankings without an explicit licensed API allowance.',
  },
]

export function getSourcePolicy(sourceType: SourceType): SourcePolicy {
  return sourcePolicies.find((policy) => policy.sourceType === sourceType) ?? {
    sourceType,
    label: 'Unknown source',
    cachePolicy: 'blocked_by_terms',
    canCacheText: false,
    canCacheImages: false,
    canCacheReviews: false,
    defaultBehavior: 'Treat as link-only until reviewed.',
  }
}

export function canCacheSourceField(sourceRef: SourceRef, field: 'text' | 'images' | 'reviews'): boolean {
  const policy = getSourcePolicy(sourceRef.type)
  if (sourceRef.confidence !== 'confirmed') return false
  if (field === 'text') return policy.canCacheText
  if (field === 'images') return policy.canCacheImages
  return policy.canCacheReviews
}
