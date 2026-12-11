import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import { emptyTrip } from '../data/emptyTrip'
import { buildSampleTrip, isSampleTrip } from '../data/sampleTrip'
import { isFileSource } from '../services/fileImport'
import { appendSyncOperations, commitTripImportPreview, fetchOrPrepareTripFromGoogleSheets, type TripImportPreview } from '../services/googleSheets'
import { isSessionValid } from '../services/nativeGoogleIdentity'
import type { OnlineNearbySuggestion } from '../services/nearbyExplore'
import type { Attachment, ImportCandidate, NavTab, SupportView, SyncConflict, SyncEvent, SyncOperation, SyncStatus, TripData, UserSession } from '../types'

export type TextScale = 'system' | 'comfortable' | 'large' | 'extra-large'

const memoryStorage = new Map<string, string>()

function safeStorage(): StateStorage {
  const candidate = globalThis.localStorage
  if (candidate && typeof candidate.getItem === 'function' && typeof candidate.setItem === 'function' && typeof candidate.removeItem === 'function') return candidate
  return {
    getItem: (name) => memoryStorage.get(name) ?? null,
    setItem: (name, value) => { memoryStorage.set(name, value) },
    removeItem: (name) => { memoryStorage.delete(name) },
  }
}

interface TripState {
  trip: TripData
  activeTab: NavTab
  supportView: SupportView
  selectedDayId?: string
  selectedEntityId?: string
  selectedEntityType?: 'day' | 'transport' | 'stay' | 'activity' | 'attachment' | 'placeGuide' | 'recommendation' | 'mapPlace'
  syncStatus: SyncStatus
  textScale: TextScale
  importCandidates: ImportCandidate[]
  syncQueue: SyncOperation[]
  syncEvents: SyncEvent[]
  conflicts: SyncConflict[]
  exploreCache: Record<string, { fetchedAt: string; suggestions: OnlineNearbySuggestion[] }>
  hiddenExploreSuggestionIds: Record<string, true>
  savedExploreSuggestionIds: Record<string, true>
  session?: UserSession
  setActiveTab: (tab: NavTab) => void
  setSupportView: (view: SupportView) => void
  openExploreForDay: (dayId: string) => void
  setTextScale: (scale: TextScale) => void
  selectEntity: (entityType: NonNullable<TripState['selectedEntityType']>, entityId: string) => void
  clearSelectedEntity: () => void
  setTrip: (trip: TripData) => void
  setSession: (session?: UserSession) => void
  syncFromSheet: (spreadsheetId?: string, spreadsheetName?: string) => Promise<boolean>
  commitTripPreview: (preview: TripImportPreview) => Promise<boolean>
  loadSampleTrip: () => void
  disconnectSheet: () => void
  flushSyncQueue: () => Promise<void>
  /** Reschedule an activity to a specific day + time. Pass empty strings to clear time. */
  rescheduleActivity: (activityId: string, dayId: string, startTimeLocal: string, endTimeLocal?: string) => void
  saveRecommendation: (recommendationId: string) => void
  hideRecommendation: (recommendationId: string) => void
  cacheExploreSuggestions: (cacheKey: string, suggestions: OnlineNearbySuggestion[]) => void
  hideExploreSuggestion: (suggestionId: string) => void
  saveExploreSuggestion: (suggestionId: string) => void
  undoHideExploreSuggestion: (suggestionId: string) => void
  addExploreSuggestionToItinerary: (suggestion: OnlineNearbySuggestion, dayId: string) => void
  addImportCandidates: (candidates: ImportCandidate[]) => void
  acceptImportCandidate: (candidateId: string) => void
  clearImportCandidate: (candidateId: string) => void
  resolveConflict: (conflictId: string, resolution: NonNullable<SyncConflict['resolution']>) => void
}

/** True when edits can be written back to a connected Google Sheet. */
export function isSheetBacked(trip: TripData): boolean {
  const id = trip.config.spreadsheetId
  return Boolean(id) && !isFileSource(id) && !isSampleTrip(trip)
}

function syncEvent(level: SyncEvent['level'], title: string, message: string): SyncEvent {
  return { id: `event-${crypto.randomUUID?.() ?? Date.now()}`, at: new Date().toISOString(), level, title, message }
}

function operation(input: Omit<SyncOperation, 'id' | 'createdAt' | 'status'>): SyncOperation {
  return { ...input, id: `op-${crypto.randomUUID?.() ?? Date.now()}`, createdAt: new Date().toISOString(), status: 'queued' }
}

export const useTripStore = create<TripState>()(
  persist<TripState>(
    (set) => ({
      trip: buildSampleTrip(),
      activeTab: 'today',
      supportView: null,
      syncStatus: 'offline_ready',
      textScale: 'system',
      importCandidates: [],
      syncQueue: [],
      syncEvents: [syncEvent('success', 'Sample trip loaded', 'A made-up trip to Lisbon and Porto. Open a spreadsheet file in Source Manager to load your own trip.')],
      conflicts: [],
      exploreCache: {},
      hiddenExploreSuggestionIds: {},
      savedExploreSuggestionIds: {},
      setActiveTab: (tab) =>
        set({ activeTab: tab, supportView: null, selectedDayId: undefined, selectedEntityType: undefined, selectedEntityId: undefined }),
      setSupportView: (view) =>
        set({ supportView: view, selectedDayId: undefined, selectedEntityType: undefined, selectedEntityId: undefined }),
      openExploreForDay: (dayId) =>
        set({ supportView: 'explore', selectedDayId: dayId, selectedEntityType: undefined, selectedEntityId: undefined }),
      setTextScale: (scale) => set({ textScale: scale }),
      selectEntity: (selectedEntityType, selectedEntityId) => set({ selectedEntityType, selectedEntityId }),
      clearSelectedEntity: () => set({ selectedEntityType: undefined, selectedEntityId: undefined }),
      setTrip: (trip) => set({ trip }),
      setSession: (session) => set((state) => ({
        session,
        syncStatus: isSessionValid(session)
          ? (state.syncQueue.some((item) => item.status === 'queued') ? 'queued' : 'offline_ready')
          : 'oauth_required',
        syncEvents: [syncEvent(session ? 'success' : 'info', session ? 'Google account connected' : 'Signed out', session ? 'Private Google Sheet sync can run until the token expires.' : 'Local offline data remains available.'), ...state.syncEvents],
      })),
      syncFromSheet: async (spreadsheetId, spreadsheetName) => {
        const state = useTripStore.getState()
        const id = spreadsheetId ?? state.trip.config.spreadsheetId
        if (!isSessionValid(state.session)) {
          set({ syncStatus: 'oauth_required', syncEvents: [syncEvent('warning', 'OAuth required', 'Configure and complete Google OAuth before reading a private sheet.'), ...state.syncEvents] })
          return false
        }
        set({ syncStatus: 'syncing', syncEvents: [syncEvent('info', 'Sync started', `Reading ${id}`), ...state.syncEvents] })
        try {
          const result = await fetchOrPrepareTripFromGoogleSheets(state.session, id, spreadsheetName)
          const trip = result.trip
          if (trip.days.length === 0) {
            throw new Error('The sheet was readable, but App_Days produced zero trip days. Check that the structured App_* tabs and headers are present before replacing local data.')
          }
          const prepMessage = result.prepared
            ? ` Prepared structured App tabs first (${result.prepared.stats.days} days, ${result.prepared.stats.activities} activities, ${result.prepared.stats.enriched} enriched, ${result.prepared.stats.geocoded} geocoded).`
            : ''
          set((current) => ({ trip, syncStatus: current.syncQueue.length > 0 ? 'queued' : 'offline_ready', syncEvents: [syncEvent('success', 'Sheet sync complete', `Loaded ${trip.days.length} days, ${trip.activities.length} activities, and ${trip.attachments.length} attachments.${prepMessage}`), ...current.syncEvents] }))
          return true
        } catch (error) {
          set((current) => ({ syncStatus: 'offline_ready', syncEvents: [syncEvent('error', 'Sheet sync failed', error instanceof Error ? error.message : String(error)), ...current.syncEvents] }))
          return false
        }
      },
      loadSampleTrip: () => set((state) => ({
        trip: buildSampleTrip(),
        selectedEntityId: undefined,
        selectedEntityType: undefined,
        selectedDayId: undefined,
        syncQueue: [],
        conflicts: [],
        importCandidates: [],
        exploreCache: {},
        hiddenExploreSuggestionIds: {},
        savedExploreSuggestionIds: {},
        syncStatus: 'offline_ready',
        syncEvents: [syncEvent('success', 'Sample trip loaded', 'A made-up trip to Lisbon and Porto, starting today.'), ...state.syncEvents],
      })),
      commitTripPreview: async (preview) => {
        const state = useTripStore.getState()
        if (preview.source === 'file') {
          if (preview.trip.days.length === 0) return false
          set((current) => ({
            trip: preview.trip,
            selectedEntityId: undefined,
            selectedEntityType: undefined,
            selectedDayId: undefined,
            syncQueue: [],
            conflicts: [],
            importCandidates: [],
            exploreCache: {},
            hiddenExploreSuggestionIds: {},
            savedExploreSuggestionIds: {},
            syncStatus: 'offline_ready',
            syncEvents: [syncEvent('success', 'Trip loaded from file', `Loaded ${preview.trip.days.length} days, ${preview.trip.activities.length} activities, ${preview.trip.stays.length} stays and ${preview.trip.transports.length} travel legs from ${preview.spreadsheetName ?? 'the file'}. It is saved on this device.`), ...current.syncEvents],
          }))
          return true
        }
        if (!isSessionValid(state.session)) {
          set({ syncStatus: 'oauth_required', syncEvents: [syncEvent('warning', 'OAuth required', 'Reconnect Google before loading the selected trip sheet.'), ...state.syncEvents] })
          return false
        }
        set({ syncStatus: 'syncing', syncEvents: [syncEvent('info', 'Loading selected trip', 'Preparing structured App tabs if needed, then replacing local trip data.'), ...state.syncEvents] })
        try {
          const result = await commitTripImportPreview(state.session, preview)
          const trip = result.trip
          if (trip.days.length === 0) throw new Error('The preview had no trip days, so local data was not replaced.')
          const prepMessage = result.prepared
            ? ` Prepared structured App tabs first (${result.prepared.stats.days} days, ${result.prepared.stats.activities} activities, ${result.prepared.stats.enriched} enriched, ${result.prepared.stats.geocoded} geocoded).`
            : ''
          set((current) => ({
            trip,
            exploreCache: {},
            hiddenExploreSuggestionIds: {},
            savedExploreSuggestionIds: {},
            syncStatus: current.syncQueue.length > 0 ? 'queued' : 'offline_ready',
            syncEvents: [syncEvent('success', 'Trip loaded from preview', `Loaded ${trip.days.length} days, ${trip.activities.length} activities, ${trip.stays.length} stays, ${trip.transports.length} travel legs, and ${trip.attachments.length} documents.${prepMessage}`), ...current.syncEvents],
          }))
          return true
        } catch (error) {
          set((current) => ({ syncStatus: 'offline_ready', syncEvents: [syncEvent('error', 'Trip load failed', error instanceof Error ? error.message : String(error)), ...current.syncEvents] }))
          return false
        }
      },
      disconnectSheet: () => set((state) => ({
        trip: emptyTrip,
        selectedEntityId: undefined,
        selectedEntityType: undefined,
        syncQueue: [],
        conflicts: [],
        importCandidates: [],
        exploreCache: {},
        hiddenExploreSuggestionIds: {},
        savedExploreSuggestionIds: {},
        syncStatus: 'offline_ready',
        syncEvents: [syncEvent('info', 'Trip removed', 'Cleared the trip, its documents, queued edits, conflicts and import candidates from this device.'), ...state.syncEvents.slice(0, 20)],
      })),
      flushSyncQueue: async () => {
        const state = useTripStore.getState()
        const queued = state.syncQueue.filter((item) => item.status === 'queued')
        if (queued.length === 0 || !isSheetBacked(state.trip)) return
        if (!isSessionValid(state.session)) {
          set({ syncStatus: 'oauth_required', syncEvents: [syncEvent('warning', 'Queued edits need OAuth', `${queued.length} edit(s) are local-only until Google OAuth is connected.`), ...state.syncEvents] })
          return
        }
        set({ syncStatus: 'syncing' })
        try {
          await appendSyncOperations(state.session, state.trip.config.spreadsheetId, queued)
          set((current) => ({ syncQueue: current.syncQueue.map((item) => queued.some((queuedItem) => queuedItem.id === item.id) ? { ...item, status: 'synced' } : item), syncStatus: 'offline_ready', syncEvents: [syncEvent('success', 'Queued edits logged to sheet', `${queued.length} operation(s) appended to App_Sync_Log for collaborator visibility.`), ...current.syncEvents] }))
        } catch (error) {
          set((current) => ({ syncStatus: 'queued', syncQueue: current.syncQueue.map((item) => queued.some((queuedItem) => queuedItem.id === item.id) ? { ...item, status: 'failed', error: error instanceof Error ? error.message : String(error) } : item), syncEvents: [syncEvent('error', 'Write-back failed', error instanceof Error ? error.message : String(error)), ...current.syncEvents] }))
        }
      },
      rescheduleActivity: (activityId, dayId, startTimeLocal, endTimeLocal) => set((state) => ({
        trip: {
          ...state.trip,
          activities: state.trip.activities.map((activity) => {
            if (activity.id !== activityId || activity.movability === 'fixed') return activity
            return {
              ...activity,
              dayId,
              startTimeLocal: startTimeLocal || undefined,
              endTimeLocal: endTimeLocal || undefined,
              sourceRefs: [...activity.sourceRefs, { type: 'manual', label: `Rescheduled locally to ${dayId} @ ${startTimeLocal || 'no time'}; pending sheet sync`, confidence: 'needs_review' }],
            }
          }),
          issues: state.trip.issues.some((issue) => issue.id === `local_move_${activityId}`)
            ? state.trip.issues
            : [{
              id: `local_move_${activityId}`,
              severity: 'medium',
              title: 'Local edit pending sync',
              message: 'This activity was rescheduled locally. OAuth write-back and conflict merge will sync it to the shared sheet once configured.',
              actionLabel: 'Open Sync Log',
              actionTarget: 'sync-log',
            }, ...state.trip.issues],
        },
        syncQueue: [...state.syncQueue, operation({ entityType: 'activity', entityId: activityId, action: 'update', payload: { dayId, startTimeLocal, endTimeLocal } })],
        syncStatus: 'queued',
      })),
      saveRecommendation: (recommendationId) => set((state) => ({
        trip: {
          ...state.trip,
          recommendations: state.trip.recommendations.map((recommendation) => recommendation.id === recommendationId ? { ...recommendation, status: 'saved' } : recommendation),
        },
        syncQueue: [...state.syncQueue, operation({ entityType: 'recommendation', entityId: recommendationId, action: 'save_recommendation', payload: { status: 'saved' } })],
        syncStatus: 'queued',
      })),
      hideRecommendation: (recommendationId) => set((state) => ({
        trip: {
          ...state.trip,
          recommendations: state.trip.recommendations.map((recommendation) => recommendation.id === recommendationId ? { ...recommendation, status: 'hidden' } : recommendation),
        },
        syncQueue: [...state.syncQueue, operation({ entityType: 'recommendation', entityId: recommendationId, action: 'hide_recommendation', payload: { status: 'hidden' } })],
        syncStatus: 'queued',
      })),
      cacheExploreSuggestions: (cacheKey, suggestions) => set((state) => ({
        exploreCache: {
          ...state.exploreCache,
          [cacheKey]: { fetchedAt: new Date().toISOString(), suggestions },
        },
      })),
      hideExploreSuggestion: (suggestionId) => set((state) => ({
        hiddenExploreSuggestionIds: { ...state.hiddenExploreSuggestionIds, [suggestionId]: true },
      })),
      saveExploreSuggestion: (suggestionId) => set((state) => ({
        savedExploreSuggestionIds: { ...state.savedExploreSuggestionIds, [suggestionId]: true },
      })),
      undoHideExploreSuggestion: (suggestionId) => set((state) => {
        const hiddenExploreSuggestionIds = { ...state.hiddenExploreSuggestionIds }
        delete hiddenExploreSuggestionIds[suggestionId]
        return { hiddenExploreSuggestionIds }
      }),
      addExploreSuggestionToItinerary: (suggestion, dayId) => set((state) => {
        const day = state.trip.days.find((item) => item.id === dayId)
        const activityId = `explore_${suggestion.id}`.replace(/[^a-zA-Z0-9_-]/g, '_')
        if (state.trip.activities.some((activity) => activity.id === activityId)) {
          return { savedExploreSuggestionIds: { ...state.savedExploreSuggestionIds, [suggestion.id]: true } }
        }
        const activity = {
          id: activityId,
          title: suggestion.title,
          dayId,
          category: suggestion.category,
          locationName: suggestion.title,
          paidState: 'unknown' as const,
          bookingState: 'optional' as const,
          fixedCommitment: false,
          movability: 'flexible' as const,
          coordinates: suggestion.coordinates,
          attachments: [],
          sourceRefs: [{
            type: suggestion.sourceLabel === 'Wikipedia' ? 'wikimedia' as const : 'unknown' as const,
            label: `${suggestion.sourceLabel} · ${suggestion.sourceConfidence}`,
            url: suggestion.sourceUrl,
            confidence: 'needs_review' as const,
            cachePolicy: suggestion.sourceLabel === 'Wikipedia' ? 'persistent_allowed' as const : 'link_only' as const,
          }],
          notes: `Added from Explore${day?.city ? ` near ${day.city}` : ''}. Review timing before travel day.`,
          googleMapsUrl: suggestion.coordinates
            ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${suggestion.coordinates.latitude},${suggestion.coordinates.longitude}`)}`
            : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([suggestion.title, day?.city, day?.country].filter(Boolean).join(', '))}`,
        }
        return {
          trip: {
            ...state.trip,
            activities: [...state.trip.activities, activity],
            placeGuides: [{
              id: `pg_activity_${activityId}`,
              linkedEntityId: activityId,
              linkedEntityType: 'activity',
              title: suggestion.title,
              itineraryState: 'planned',
              offlineCacheStatus: suggestion.sourceLabel === 'Wikipedia' ? 'partial' : 'link_only',
              sourceRefs: activity.sourceRefs,
            }, ...state.trip.placeGuides],
            issues: state.trip.issues.some((issue) => issue.id === `explore_added_${activityId}`)
              ? state.trip.issues
              : [{
                id: `explore_added_${activityId}`,
                severity: 'low',
                title: `Review Explore addition: ${suggestion.title}`,
                message: 'Explore addition · Pick a time and confirm details before relying on it as a planned stop.',
                entityId: activityId,
                actionLabel: 'Open itinerary',
                actionTarget: 'itinerary',
              }, ...state.trip.issues],
          },
          savedExploreSuggestionIds: { ...state.savedExploreSuggestionIds, [suggestion.id]: true },
          syncQueue: [...state.syncQueue, operation({ entityType: 'activity', entityId: activityId, action: 'create', payload: activity })],
          syncStatus: 'queued',
          syncEvents: [syncEvent('info', 'Explore place added to itinerary', `${suggestion.title} was added as an optional activity and queued for sheet write-back.`), ...state.syncEvents],
        }
      }),
      addImportCandidates: (candidates) => set((state) => ({ importCandidates: [...candidates, ...state.importCandidates] })),
      acceptImportCandidate: (candidateId) => set((state) => {
        const candidate = state.importCandidates.find((item) => item.id === candidateId)
        if (!candidate) return state
        const attachment: Attachment = {
          id: `import_${candidate.id}`,
          displayName: candidate.filename,
          filename: candidate.filename,
          sourcePath: candidate.sourceFileName,
          localPath: candidate.localPath,
          byteSize: candidate.byteSize,
          mimeType: candidate.filename.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
          offlineStatus: 'queued',
          requiredOffline: candidate.proposedAction !== 'keep_unlinked',
          sourceRefs: [{ type: 'manual', label: candidate.sourceFileName ?? candidate.filename, confidence: candidate.confidence === 'unknown' ? 'needs_review' : 'confirmed' }],
          dateHint: candidate.dateHint,
          category: candidate.categoryHint,
          entityHint: candidate.entityHint,
        }
        return {
          trip: { ...state.trip, attachments: [attachment, ...state.trip.attachments] },
          importCandidates: state.importCandidates.filter((item) => item.id !== candidateId),
          syncQueue: [...state.syncQueue, operation({ entityType: 'attachment', entityId: attachment.id, action: 'link_attachment', payload: attachment as unknown as Record<string, unknown> })],
          syncStatus: 'queued',
          syncEvents: [syncEvent('info', 'Import accepted for review', `${candidate.filename} is now in Binder and queued for sheet metadata write-back.`), ...state.syncEvents],
        }
      }),
      clearImportCandidate: (candidateId) => set((state) => ({ importCandidates: state.importCandidates.filter((candidate) => candidate.id !== candidateId) })),
      resolveConflict: (conflictId, resolution) => set((state) => ({
        conflicts: state.conflicts.map((conflict) => conflict.id === conflictId ? { ...conflict, resolution } : conflict).filter((conflict) => conflict.id !== conflictId || resolution === 'keep_both'),
        syncEvents: [syncEvent('info', 'Conflict resolved', `${conflictId} resolved as ${resolution.replaceAll('_', ' ')}.`), ...state.syncEvents],
        syncStatus: state.conflicts.length <= 1 ? (state.syncQueue.some((item) => item.status === 'queued') ? 'queued' : 'offline_ready') : 'conflict',
      })),
    }),
    {
      name: 'trip-planner-state-v1',
      version: 1,
      storage: createJSONStorage(safeStorage),
      // The trip is saved on the device, so a trip opened from a file or a
      // sheet is still there after the app restarts.
      partialize: (state) => ({
        trip: state.trip,
        activeTab: state.activeTab,
        supportView: state.supportView,
        selectedDayId: state.selectedDayId,
        textScale: state.textScale,
        session: state.session,
        selectedEntityType: state.selectedEntityType,
        selectedEntityId: state.selectedEntityId,
        syncQueue: state.syncQueue,
        syncEvents: state.syncEvents,
        importCandidates: state.importCandidates,
        conflicts: state.conflicts,
        syncStatus: state.syncStatus,
        exploreCache: state.exploreCache,
        hiddenExploreSuggestionIds: state.hiddenExploreSuggestionIds,
        savedExploreSuggestionIds: state.savedExploreSuggestionIds,
      }) as unknown as TripState,
    },
  ),
)
