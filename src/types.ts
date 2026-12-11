export type SourceType =
  | 'sheet'
  | 'pdf'
  | 'official_site'
  | 'google'
  | 'tripadvisor'
  | 'wikimedia'
  | 'manual'
  | 'unknown'

export type SourceConfidence = 'confirmed' | 'needs_review' | 'stale' | 'conflict' | 'unknown'
export type OfflineStatus = 'ready_offline' | 'missing' | 'queued' | 'failed' | 'blocked_by_scope' | 'blocked_by_terms'
export type SyncStatus = 'not_configured' | 'offline_ready' | 'syncing' | 'queued' | 'conflict' | 'read_only' | 'oauth_required'
export type NavTab = 'today' | 'itinerary' | 'map' | 'calendar' | 'binder'
export type SupportView = 'explore' | 'source-manager' | 'data-quality' | 'settings' | 'sync-log' | null

export interface SourceRef {
  type: SourceType
  label: string
  url?: string
  fetchedAt?: string
  confidence: SourceConfidence
  cachePolicy?: CachePolicyId
}

export type CachePolicyId = 'persistent_allowed' | 'link_only' | 'blocked_by_terms' | 'user_pdf' | 'official_with_attribution'

export interface TripConfig {
  tripName: string
  spreadsheetId: string
  tripUid?: string
  sourceInstanceId?: string
  schemaVersion: number
  lastSyncAt?: string
}

export interface TripDay {
  id: string
  date: string
  city?: string
  country?: string
  timezone?: string
  dayMode: 'travel' | 'city' | 'transition' | 'unknown'
  sleepStayId?: string
  sourceRefs: SourceRef[]
}

export interface Transport {
  id: string
  mode: 'flight' | 'train' | 'ferry' | 'car' | 'taxi' | 'bus' | 'metro' | 'tram' | 'other'
  title: string
  dayId?: string
  operator?: string
  number?: string
  departureName?: string
  arrivalName?: string
  departureIata?: string
  arrivalIata?: string
  departureTimeLocal?: string
  arrivalTimeLocal?: string
  durationLabel?: string
  departureTerminal?: string
  arrivalTerminal?: string
  departureGate?: string
  arrivalGate?: string
  seat?: string
  /** For trains/ferries: coach / carriage / car number. */
  coach?: string
  cabin?: string
  baggageAllowance?: string
  personalItemAllowance?: string
  cabinBagAllowance?: string
  checkedBagAllowance?: string
  baggageSourceNote?: string
  confirmation?: string
  notes?: string
  attachments: string[]
  sourceRefs: SourceRef[]
  statusLinks: ExternalLink[]
}

export interface Stay {
  id: string
  name: string
  dayIds: string[]
  address?: string
  checkIn?: string
  checkOut?: string
  contact?: string
  bookingUrl?: string
  imageUrl?: string
  rating?: number
  notes?: string
  /** Resolved direct link to the place card on Google Maps */
  googleMapsUrl?: string
  /** Resolved direct link to the Yelp business page */
  yelpUrl?: string
  /** Resolved direct link to the TripAdvisor hotel/restaurant/attraction page */
  tripadvisorUrl?: string
  attachments: string[]
  sourceRefs: SourceRef[]
}

export interface Activity {
  id: string
  title: string
  dayId?: string
  startTimeLocal?: string
  endTimeLocal?: string
  category: 'sight' | 'food' | 'tour' | 'museum' | 'experience' | 'lodging' | 'errand' | 'free_time' | 'other'
  locationName?: string
  address?: string
  placeId?: string
  costLabel?: string
  paidState: 'paid' | 'unpaid' | 'included' | 'unknown'
  bookingState: 'booked' | 'needs_booking' | 'optional' | 'unknown'
  fixedCommitment: boolean
  movability: 'fixed' | 'flexible' | 'unknown'
  imageUrl?: string
  rating?: number
  notes?: string
  /** Enriched long-form description from Wikipedia / external source */
  description?: string
  /** Public URL for the description source (for attribution / "more info") */
  descriptionSourceUrl?: string
  /** Label of the source the description came from (e.g. "Wikipedia") */
  descriptionSource?: string
  /** Resolved direct link to the place card on Google Maps */
  googleMapsUrl?: string
  /** Resolved direct link to the Yelp business page */
  yelpUrl?: string
  /** Resolved direct link to the TripAdvisor attraction/restaurant/hotel page */
  tripadvisorUrl?: string
  /** Geocoded coordinates for the place — set by scripts/geocode-activities.mjs */
  coordinates?: { latitude: number; longitude: number }
  attachments: string[]
  sourceRefs: SourceRef[]
  status?: 'active' | 'cancelled' | 'needs_review'
  rawText?: string
}

export interface Attachment {
  id: string
  displayName: string
  filename: string
  entityId?: string
  entityType?: 'transport' | 'stay' | 'activity' | 'day'
  localPath?: string
  sourcePath?: string
  byteSize?: number
  mimeType: string
  offlineStatus: OfflineStatus
  requiredOffline: boolean
  sourceRefs: SourceRef[]
  dateHint?: string
  category?: string
  entityHint?: string
}

export interface PlaceGuide {
  id: string
  linkedEntityId: string
  linkedEntityType: 'transport' | 'stay' | 'activity' | 'recommendation'
  title: string
  description?: string
  imageUrl?: string
  itineraryState: 'planned' | 'saved' | 'optional' | 'not_planned'
  offlineCacheStatus: 'cached' | 'partial' | 'link_only' | 'blocked_by_terms' | 'missing' | 'stale'
  sourceRefs: SourceRef[]
}

export interface Recommendation {
  id: string
  title: string
  city?: string
  category: Activity['category']
  sourceRefs: SourceRef[]
  status: 'suggested' | 'saved' | 'needs_review' | 'hidden'
  savedActivityId?: string
}

export interface ItineraryLeg {
  id: string
  fromEntityId: string
  toEntityId: string
  dayId?: string
  modes: Array<{
    mode: 'car' | 'public_transport' | 'walking'
    durationLabel?: string
    distanceLabel?: string
    routeUrl?: string
    freshness: 'fresh' | 'stale' | 'offline_cached' | 'unknown'
  }>
}

export interface DataIssue {
  id: string
  severity: 'blocking' | 'high' | 'medium' | 'low'
  title: string
  message: string
  entityId?: string
  actionLabel?: string
  actionTarget?: NavTab | Exclude<SupportView, null>
}

export interface ExternalLink {
  label: string
  url: string
  requiresOnline: boolean
}

export interface UserSession {
  accessToken: string
  expiresAt: string
  scope: string
  email?: string
}

export interface SyncEvent {
  id: string
  at: string
  level: 'info' | 'success' | 'warning' | 'error'
  title: string
  message: string
}

export interface SyncOperation {
  id: string
  entityType: 'day' | 'transport' | 'stay' | 'activity' | 'attachment' | 'recommendation'
  entityId: string
  action: 'update' | 'create' | 'delete' | 'link_attachment' | 'save_recommendation' | 'hide_recommendation'
  payload: Record<string, unknown>
  createdAt: string
  status: 'queued' | 'blocked' | 'synced' | 'failed'
  error?: string
}

export interface SyncConflict {
  id: string
  entityType: SyncOperation['entityType']
  entityId: string
  title: string
  localSummary: string
  remoteSummary: string
  severity: 'blocking' | 'high' | 'medium' | 'low'
  resolution?: 'keep_local' | 'keep_remote' | 'keep_both' | 'not_duplicate'
}

export interface TripData {
  config: TripConfig
  days: TripDay[]
  transports: Transport[]
  stays: Stay[]
  activities: Activity[]
  attachments: Attachment[]
  placeGuides: PlaceGuide[]
  recommendations: Recommendation[]
  itineraryLegs: ItineraryLeg[]
  issues: DataIssue[]
}

export interface ImportCandidate {
  id: string
  filename: string
  sourceFileName?: string
  confidence: 'exact' | 'likely' | 'ambiguous' | 'conflict' | 'unknown'
  proposedAction: 'link_existing' | 'create_transport' | 'create_stay' | 'create_activity' | 'keep_unlinked'
  extractedSummary: string
  dateHint?: string
  categoryHint?: string
  entityHint?: string
  localPath?: string
  byteSize?: number
}
