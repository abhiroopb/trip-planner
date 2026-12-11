import { useEffect, useMemo, useRef, useState } from 'react'
import { buildGoogleMapsDirectionsUrl } from './services/directions'
import { openExternalLink } from './services/externalLinks'
import { geocodeCity } from './services/geocoding'
import { classifyImportFiles } from './services/importClassifier'
import { buildNearbySearchLinks, buildSuggestionLinks, distanceLabel, fetchNearbySuggestions, fetchSuggestionDetail, type NearbyPoint, type NearbySuggestionDetail, type OnlineNearbySuggestion } from './services/nearbyExplore'
import { androidPackageName, debugSigningSha1, getGoogleOAuthSetupMessage, getNativeGoogleConfig, googleDriveMetadataScope, googleSheetsScope, isNativeGoogleConfigured, isSessionValid, refreshGoogleSession, signInWithGoogle, signOutGoogle } from './services/nativeGoogleIdentity'
import { listGoogleSpreadsheets, previewTripImportFromGoogleSheets, type GoogleSpreadsheetFile, type TripImportPreview } from './services/googleSheets'
import { buildSheetUrl, requiredSheetTabs, validateSheetTabs } from './services/sheets'
import { isSheetBacked, useTripStore, type TextScale } from './store/tripStore'
import { filterSuppressedIssues } from './services/issueSuppression'
import { openAttachment } from './services/pdfOpen'
import { DropboxSettings } from './components/DropboxSettings'
import { dropboxConfigured } from './services/dropboxClient'
import { acceptedTripFileTypes, isFileSource, previewTripImportFromFile } from './services/fileImport'
import { isSampleTrip } from './data/sampleTrip'
import { loadIndex as loadDropboxIndex, type DropboxIndexEntry } from './services/dropboxSync'
import type { Activity, Attachment, DataIssue, ImportCandidate, NavTab, Stay, SupportView, Transport, TripData, TripDay } from './types'
import { Today as TodayScreen, TripHeader } from './components/Today'
import { DetailSheet, SelectedDetail, resolveSelectedDetail } from './components/DetailSheet'
import { TripMap } from './components/TripMap'
import { TripCalendar } from './components/TripCalendar'
import { AlertTriangle, CalendarDays, ChevronRight, FolderOpen, ListChecks, Map as MapIcon, Sparkles } from 'lucide-react'

const navItems: Array<{ id: NavTab; label: string; Icon: React.ComponentType<{ className?: string; strokeWidth?: number }> }> = [
  { id: 'today', label: 'Today', Icon: Sparkles },
  { id: 'itinerary', label: 'Itinerary', Icon: ListChecks },
  { id: 'map', label: 'Map', Icon: MapIcon },
  { id: 'calendar', label: 'Calendar', Icon: CalendarDays },
  { id: 'binder', label: 'Binder', Icon: FolderOpen },
]

const supportLabels: Record<Exclude<SupportView, null>, string> = {
  explore: 'Explore',
  'source-manager': 'Source Manager',
  'data-quality': 'Data Quality',
  settings: 'Settings',
  'sync-log': 'Sync Log',
}

function App() {
  const { activeTab, setActiveTab, setSession, supportView, setSupportView, trip, textScale, selectedDayId, selectedEntityId } = useTripStore()
  const mainShellRef = useRef<HTMLElement>(null)
  // Tablet/desktop layout: render selection in the right pane, suppress the modal.
  // Mobile: render selection as a bottom-sheet modal.
  const [isWide, setIsWide] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches,
  )
  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(min-width: 768px)')
    const handler = (e: MediaQueryListEvent) => setIsWide(e.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])
  const hasSelection = Boolean(selectedEntityId) && isWide
  const tripHeader = useMemo(() => buildTripHeader(trip), [trip])
  const pageLabel = supportView ? supportLabels[supportView] : navItems.find((item) => item.id === activeTab)?.label

  useEffect(() => {
    // Builds without a Google client never sign in, so skip the native call.
    if (!isNativeGoogleConfigured(getNativeGoogleConfig())) return
    void refreshGoogleSession().then((session) => {
      if (session) setSession(session)
    })
  }, [setSession])

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      scrollElementToTop(mainShellRef.current)
      scrollElementToTop(document.scrollingElement)
      scrollElementToTop(window)
    })
    return () => cancelAnimationFrame(frame)
  }, [activeTab, selectedDayId, supportView])

  // Dropbox OAuth callback — capture ?code=&state= from either the web
  // redirect (/oauth/dropbox/callback?code=…) or the native deep-link
  // (app.tripplanner://oauth/dropbox?code=…), exchange for
  // tokens, strip the query so a refresh doesn't re-run it.
  useEffect(() => {
    async function handle(url: string) {
      const u = new URL(url)
      const code = u.searchParams.get('code')
      const state = u.searchParams.get('state')
      if (!code) return
      const { exchangeCodeForTokens } = await import('./services/dropboxClient')
      try {
        await exchangeCodeForTokens(code, state ?? '')
        window.history.replaceState({}, '', '/')
        setSupportView('settings')
      } catch (err) {
        console.error('[dropbox] token exchange failed', err)
      }
    }

    // Web redirect: handled inline on first render.
    if (window.location.pathname.startsWith('/oauth/dropbox')) {
      void handle(window.location.href)
    }

    // Native deep-link: listen for Capacitor App.appUrlOpen.
    let cleanup = () => {}
    void import('@capacitor/app')
      .then(({ App }) => App.addListener('appUrlOpen', ({ url }) => { void handle(url) }))
      .then((handle) => { cleanup = () => { void handle.remove() } })
      .catch(() => {})
    return () => cleanup()
  }, [setSupportView])

  return (
    <div className={`app text-${textScale}`}>
      <aside className="rail" aria-label="Primary navigation">
        <Brand />
        <nav>
          {navItems.map((item) => {
            const Icon = item.Icon
            return (
              <button key={item.id} className={activeTab === item.id && !supportView ? 'active' : ''} onClick={() => setActiveTab(item.id)}>
                <Icon className="rail__icon" strokeWidth={2} />
                {item.label}
              </button>
            )
          })}
        </nav>
      </aside>

      <main ref={mainShellRef} className="main-shell main-shell--reset">
        <TripHeader
          title={tripHeader.title}
          subtitle={supportView ? (pageLabel ?? tripHeader.subtitle) : tripHeader.subtitle}
          onOpenSettings={() => setSupportView('settings')}
          onBack={supportView ? () => setSupportView(null) : undefined}
        />

        <section className={`content-grid ${!supportView && (activeTab === 'today' || activeTab === 'map' || activeTab === 'calendar') ? 'content-grid--bleed' : 'content-grid--padded'} ${hasSelection ? 'content-grid--with-detail' : ''}`}>
          <div className="primary-pane">
            <SupportOrPrimary view={supportView} tab={activeTab} trip={trip} />
          </div>
          {hasSelection && (
            <aside className="detail-pane">
              <ReadingPane />
            </aside>
          )}
        </section>
      </main>

      <nav className="bottom-nav" aria-label="Primary navigation">
        {navItems.map((item) => {
          const Icon = item.Icon
          const isActive = activeTab === item.id && !supportView
          return (
            <button key={item.id} className={isActive ? 'active' : ''} onClick={() => setActiveTab(item.id)}>
              <Icon className="bottom-nav__icon" strokeWidth={isActive ? 2.4 : 2} />
              <span className="bottom-nav__label">{item.label}</span>
            </button>
          )
        })}
      </nav>
      {!isWide && <DetailSheet />}
    </div>
  )
}

function Brand() {
  return (
    <div className="brand">
      <img src="/logo.svg" alt="Trip Planner compass logo" />
      <div>
        <strong>Trip</strong>
        <span>Planner</span>
      </div>
    </div>
  )
}

function buildTripHeader(trip: TripData): { title: string; subtitle: string } {
  const sortedDays = trip.days.slice().sort((a, b) => a.date.localeCompare(b.date))
  const firstDate = sortedDays[0]?.date
  const lastDate = sortedDays[sortedDays.length - 1]?.date
  const year = firstDate ? firstDate.slice(0, 4) : ''
  const title = year ? `${trip.config.tripName} ${year}` : trip.config.tripName
  if (!firstDate || !lastDate) {
    return { title, subtitle: 'Itinerary not loaded' }
  }
  return { title, subtitle: formatTripDateRange(firstDate, lastDate) }
}

function formatTripDateRange(fromIso: string, toIso: string) {
  const from = new Date(`${fromIso}T12:00:00`)
  const to = new Date(`${toIso}T12:00:00`)
  const sameMonth = from.getMonth() === to.getMonth() && from.getFullYear() === to.getFullYear()
  const sameYear = from.getFullYear() === to.getFullYear()
  const monthShort = new Intl.DateTimeFormat(undefined, { month: 'short' })
  const year = to.getFullYear()
  if (sameMonth) {
    return `${monthShort.format(from)} ${from.getDate()}-${to.getDate()}, ${year}`
  }
  if (sameYear) {
    return `${monthShort.format(from)} ${from.getDate()} - ${monthShort.format(to)} ${to.getDate()}, ${year}`
  }
  return `${monthShort.format(from)} ${from.getDate()}, ${from.getFullYear()} - ${monthShort.format(to)} ${to.getDate()}, ${to.getFullYear()}`
}

function SupportOrPrimary({ view, tab, trip }: { view: SupportView; tab: NavTab; trip: TripData }) {
  if (view === 'explore') return <Explore trip={trip} />
  if (view === 'source-manager') return <SourceManager trip={trip} />
  if (view === 'data-quality') return <DataQuality trip={trip} />
  if (view === 'settings') return <Settings />
  if (view === 'sync-log') return <SyncLog trip={trip} />

  if (tab === 'today') return <TodayScreen trip={trip} />
  if (tab === 'itinerary') return <Itinerary trip={trip} />
  if (tab === 'map') return <TripMap trip={trip} />
  if (tab === 'calendar') return <TripCalendar trip={trip} />
  return <Binder trip={trip} />
}

function Itinerary({ trip }: { trip: TripData }) {
  const groupedActivities = useMemo(() => groupActivitiesByDay(trip.activities), [trip.activities])
  const { openExploreForDay, selectEntity } = useTripStore()
  return (
    <div className="stack">
      <SectionHeader title="Day timeline" subtitle="Edit mode protects paid/booked commitments and only moves flexible items around them." />
      {trip.days.length === 0 ? (
        <EmptyOperationalCard title="No itinerary days yet" body="First sync will create day cards from App_Days. Until then, PDF imports can create reviewable candidate rows only." />
      ) : trip.days.map((day) => (
        <article key={day.id} className="card day-card">
          <div className="day-date">{formatDate(day.date)}</div>
          <div>
            <div className="inline-header">
              <div>
                <h3>{day.city ?? 'Unknown city'}</h3>
                <p>{day.dayMode} day · {day.timezone ?? 'timezone needs review'}</p>
              </div>
            </div>
            <DaySummary day={day} trip={trip} />
            {trip.transports.filter((transport) => transport.dayId === day.id).map((transport) => <TransportRow key={transport.id} transport={transport} onOpen={() => selectEntity('transport', transport.id)} />)}
            {/* Show the overnight stay AND any stay we're checking out of this morning,
                so transition days (one town in the morning, another at night)
                surface both stays. */}
            {(() => {
              const checkout = trip.stays.find((s) => s.checkOut === day.date && s.id !== day.sleepStayId)
              const overnight = trip.stays.find((s) => s.id === day.sleepStayId)
              const rows: { stay: Stay; phase: 'checkout' | 'overnight' }[] = []
              if (checkout) rows.push({ stay: checkout, phase: 'checkout' })
              if (overnight) rows.push({ stay: overnight, phase: 'overnight' })
              return rows.map(({ stay, phase }) => (
                <StayRow key={`${stay.id}-${phase}`} stay={stay} phase={phase} onOpen={() => selectEntity('stay', stay.id)} />
              ))
            })()}
            {(groupedActivities.get(day.id) ?? []).map((activity) => <ActivityRow key={activity.id} activity={activity} />)}
            <button className="day-explore-cta" onClick={() => openExploreForDay(day.id)}>Explore nearby</button>
          </div>
        </article>
      ))}
    </div>
  )
}

function DaySummary({ day, trip }: { day: TripDay; trip: TripData }) {
  const activities = trip.activities.filter((activity) => activity.dayId === day.id)
  const transports = trip.transports.filter((transport) => transport.dayId === day.id)
  const fixed = activities.filter((activity) => activity.fixedCommitment).length + transports.length
  const stay = day.sleepStayId ? trip.stays.find((item) => item.id === day.sleepStayId) : undefined
  const docs = trip.attachments.filter((attachment) => {
    if (attachment.entityType === 'day' && attachment.entityId === day.id) return true
    if (attachment.entityType === 'activity' && activities.some((activity) => activity.id === attachment.entityId)) return true
    if (attachment.entityType === 'transport' && transports.some((transport) => transport.id === attachment.entityId)) return true
    if (attachment.entityType === 'stay' && stay?.id === attachment.entityId) return true
    return false
  })
  return (
    <div className="day-summary-row" aria-label={`Summary for ${day.city ?? day.date}`}>
      <span>{activities.length} stop{activities.length === 1 ? '' : 's'}</span>
      <span>{fixed} fixed</span>
      <span>{transports.length} travel leg{transports.length === 1 ? '' : 's'}</span>
      <span>{docs.length} doc{docs.length === 1 ? '' : 's'} offline-linked</span>
    </div>
  )
}

function Binder({ trip }: { trip: TripData }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const { addImportCandidates, importCandidates, clearImportCandidate } = useTripStore()

  async function onFiles(files: FileList | null) {
    if (!files) return
    addImportCandidates(await classifyImportFiles(Array.from(files)))
  }

  return (
    <div className="stack">
      <SectionHeader title="Offline Binder" subtitle="Tickets, bookings, confirmations, and unlinked imports live here after local copy/review." />
      <div className="button-row">
        <button className="primary" onClick={() => inputRef.current?.click()}>Add PDFs/ZIP</button>
        <input ref={inputRef} hidden type="file" multiple accept=".pdf,.zip,image/*" onChange={(event) => onFiles(event.currentTarget.files)} />
      </div>
      {trip.attachments.length === 0 && <EmptyOperationalCard title="No offline documents imported" body="Use Add PDFs/ZIP. Files are classified as candidates and must be reviewed before writing itinerary facts." />}
      {trip.attachments.length > 0 && <AttachmentList attachments={trip.attachments} />}
      <ImportReview candidates={importCandidates} onResolve={clearImportCandidate} />
    </div>
  )
}

function Explore({ trip }: { trip: TripData }) {
  const {
    addExploreSuggestionToItinerary,
    cacheExploreSuggestions,
    exploreCache,
    hiddenExploreSuggestionIds,
    hideExploreSuggestion,
    hideRecommendation,
    saveExploreSuggestion,
    savedExploreSuggestionIds,
    saveRecommendation,
    selectEntity,
    selectedDayId,
    setSupportView,
  } = useTripStore()
  const [nearbySuggestions, setNearbySuggestions] = useState<OnlineNearbySuggestion[]>([])
  const [nearbyStatus, setNearbyStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [selectedSuggestion, setSelectedSuggestion] = useState<OnlineNearbySuggestion | null>(null)
  const [lastHiddenSuggestion, setLastHiddenSuggestion] = useState<OnlineNearbySuggestion | null>(null)
  const selectedDay = selectedDayId ? trip.days.find((day) => day.id === selectedDayId) : undefined
  const dayCity = selectedDay?.city
  const dayActivityIds = new Set(trip.activities.filter((activity) => activity.dayId === selectedDayId).map((activity) => activity.id))
  const dayStayIds = new Set(trip.stays.filter((stay) => selectedDayId && stay.dayIds.includes(selectedDayId)).map((stay) => stay.id))
  const dayActivities = trip.activities.filter((activity) => activity.dayId === selectedDayId)
  const dayStays = trip.stays.filter((stay) => selectedDayId && stay.dayIds.includes(selectedDayId))
  const plannedNames = [
    ...dayActivities.flatMap((activity) => [activity.title, activity.locationName].filter(Boolean) as string[]),
    ...dayStays.map((stay) => stay.name),
  ]
  const visibleRecommendations = trip.recommendations
    .filter((recommendation) => recommendation.status !== 'hidden')
    .filter((recommendation) => !dayCity || (recommendation.city ? samePlaceLabel(recommendation.city, dayCity) : false))
    .slice(0, 40)
  const visiblePlaceGuides = trip.placeGuides
    .filter((guide) => !selectedDayId ||
      (guide.linkedEntityType === 'activity' && dayActivityIds.has(guide.linkedEntityId)) ||
      (guide.linkedEntityType === 'stay' && dayStayIds.has(guide.linkedEntityId)) ||
      (dayCity && samePlaceLabel(guide.title, dayCity)))
    .slice(0, 24)
  const localCenter = centerForActivities(dayActivities)
  const searchLinks = buildNearbySearchLinks({ city: selectedDay?.city, country: selectedDay?.country, center: localCenter, plannedNames })
  const cacheKey = selectedDay ? exploreCacheKey(trip, selectedDay, localCenter) : undefined
  const visibleNearbySuggestions = nearbySuggestions.filter((suggestion) => !hiddenExploreSuggestionIds[suggestion.id])
  const groupedNearbySuggestions = useMemo(() => groupNearbySuggestions(visibleNearbySuggestions), [visibleNearbySuggestions])
  const addSuggestionToDay = (suggestion: OnlineNearbySuggestion) => {
    if (!selectedDay) return
    addExploreSuggestionToItinerary(suggestion, selectedDay.id)
  }

  useEffect(() => {
    if (!selectedDay || !cacheKey) {
      setNearbySuggestions([])
      setNearbyStatus('idle')
      return
    }
    const cached = exploreCache[cacheKey]
    if (cached) {
      setNearbySuggestions(cached.suggestions)
      setNearbyStatus('ready')
      return
    }
    const abort = new AbortController()
    setNearbyStatus('loading')
    setNearbySuggestions([])
    void (async () => {
      const center = localCenter ?? (selectedDay.city ? await geocodeCity(selectedDay.city, selectedDay.country) : null)
      if (!center || abort.signal.aborted) {
        setNearbyStatus('ready')
        return
      }
      try {
        const suggestions = await fetchNearbySuggestions({ city: selectedDay.city, country: selectedDay.country, center, plannedNames, dayMode: selectedDay.dayMode }, abort.signal)
        if (!abort.signal.aborted) {
          setNearbySuggestions(suggestions)
          cacheExploreSuggestions(cacheKey, suggestions)
          setNearbyStatus('ready')
        }
      } catch {
        if (!abort.signal.aborted) setNearbyStatus('error')
      }
    })()
    return () => abort.abort()
  }, [cacheExploreSuggestions, cacheKey, exploreCache, localCenter?.latitude, localCenter?.longitude, plannedNames.join('|'), selectedDay?.city, selectedDay?.country, selectedDay?.dayMode, selectedDay?.id])

  return (
    <div className="stack">
      <SectionHeader title={selectedDay ? `Explore near ${selectedDay.city ?? 'this day'}` : 'Explore nearby'} subtitle={selectedDay ? `${formatDate(selectedDay.date)} · Optional ideas near this day’s planned stops.` : 'Optional sourced ideas near your selected day or city.'} />
      <section className="card">
        <div className="section-header inline-header">
          <div>
            <h2>Nearby suggestions</h2>
            <p>Live open-data suggestions from Wikipedia and OpenStreetMap, filtered around this day and excluding places already in the itinerary.</p>
            <p className="muted text-xs">Cache policy: Wikipedia can show cache-safe summaries/images; OpenStreetMap, Google Maps, and TripAdvisor are link-only unless a licensed API is configured.</p>
          </div>
        </div>
        {nearbyStatus === 'loading' && (
          <div className="loading-row" role="status" aria-live="polite">
            <span className="loading-spinner" aria-hidden="true" />
            <span>Looking up nearby places…</span>
          </div>
        )}
        {nearbyStatus === 'loading' && <ExploreSkeletonCards />}
        {nearbyStatus === 'error' && <p className="muted">Nearby lookup is unavailable right now. Use the live search links below.</p>}
        {nearbyStatus === 'ready' && visibleNearbySuggestions.length === 0 && <p className="muted">No extra open-data suggestions found close to this day’s stops.</p>}
        {groupedNearbySuggestions.map(([group, suggestions]) => (
          <div className="explore-group" key={group}>
            <h3>{group}</h3>
            {suggestions.map((suggestion) => (
              <div className="recommendation-row" key={suggestion.id}>
                <div>
                  <strong>{categoryEmoji(suggestion.category)} {suggestion.title}</strong>
                  <p>{distanceLabel(suggestion.distanceMeters)} · {suggestion.sourceConfidence} · {suggestion.sourceLabel}</p>
                  {savedExploreSuggestionIds[suggestion.id] && <small className="ok-text">Saved for later</small>}
                </div>
                <div className="button-row compact-actions">
                  <button onClick={() => setSelectedSuggestion(suggestion)}>Open</button>
                  <button className="primary" onClick={() => saveExploreSuggestion(suggestion.id)}>{savedExploreSuggestionIds[suggestion.id] ? 'Saved' : 'Save'}</button>
                  <button onClick={() => { hideExploreSuggestion(suggestion.id); setLastHiddenSuggestion(suggestion) }}>Not interested</button>
                </div>
              </div>
            ))}
          </div>
        ))}
        {lastHiddenSuggestion && hiddenExploreSuggestionIds[lastHiddenSuggestion.id] && (
          <div className="inline-undo-row" role="status">
            <span>Hidden “{lastHiddenSuggestion.title}”.</span>
            <button onClick={() => { useTripStore.getState().undoHideExploreSuggestion(lastHiddenSuggestion.id); setLastHiddenSuggestion(null) }}>Undo</button>
          </div>
        )}
      </section>
      <section className="card explore-link-card">
        <div className="section-header">
          <h2>Search live guides</h2>
          <p>Google Maps and TripAdvisor stay as external searches so the app does not cache restricted ratings, photos, or reviews.</p>
        </div>
        <div className="explore-link-grid">
          {searchLinks.map((link) => (
            <button key={link.label} className="guide-card" onClick={() => openExternal(link.url)}>
              <span className="emoji-badge">🔎</span>
              <strong>{link.label}</strong>
              <small>{link.description}</small>
            </button>
          ))}
        </div>
      </section>
      <section className="card">
        <div className="section-header inline-header">
          <div>
            <h2>Sheet ideas for this city</h2>
            <p>Optional ideas from the connected sheet. Items without a matching city are hidden here so they do not leak into the wrong day.</p>
          </div>
          <button onClick={() => setSupportView('source-manager')}>Manage sources</button>
        </div>
        {visibleRecommendations.length === 0 && <p className="muted">No sheet ideas are tagged to this city yet.</p>}
        {visibleRecommendations.map((recommendation) => (
          <div className="recommendation-row" key={recommendation.id}>
            <div>
              <strong>{categoryEmoji(recommendation.category)} {recommendation.title}</strong>
              <p>{recommendation.city ?? 'Needs city'} · {recommendation.category} · {recommendation.status}</p>
            </div>
            <div className="button-row compact-actions">
              <button onClick={() => selectEntity('recommendation', recommendation.id)}>Preview</button>
              <button className="primary" onClick={() => saveRecommendation(recommendation.id)}>{recommendation.status === 'saved' ? 'Saved' : 'Save'}</button>
              <button onClick={() => hideRecommendation(recommendation.id)}>Hide</button>
            </div>
          </div>
        ))}
      </section>
      {trip.placeGuides.length === 0 ? <EmptyOperationalCard title="No PlaceGuides yet" body="Every sourced activity, stay, restaurant, transit hub, and recommendation gets a local shell after sync/import." action="Open Source Manager" onAction={() => setSupportView('source-manager')} /> : visiblePlaceGuides.length > 0 ? (
        <section className="card explore-link-card">
          <div className="section-header">
            <h2>Already in your plan</h2>
            <p>These are existing itinerary places for this day, not extra recommendations.</p>
          </div>
          <div className="guide-grid">
            {visiblePlaceGuides.map((guide) => (
            <button key={guide.id} className="guide-card" onClick={() => selectEntity('placeGuide', guide.id)}>
              <span className="emoji-badge">{guideEmoji(guide.linkedEntityType)}</span>
              <strong>{guide.title}</strong>
              <small>{guide.offlineCacheStatus.replaceAll('_', ' ')}</small>
            </button>
            ))}
          </div>
        </section>
      ) : null}
      {selectedSuggestion && (
        <ExploreSuggestionDialog
          suggestion={selectedSuggestion}
          context={{ city: selectedDay?.city, country: selectedDay?.country }}
          anchor={localCenter}
          saved={Boolean(savedExploreSuggestionIds[selectedSuggestion.id])}
          onSave={() => saveExploreSuggestion(selectedSuggestion.id)}
          onAddToItinerary={() => addSuggestionToDay(selectedSuggestion)}
          onClose={() => setSelectedSuggestion(null)}
        />
      )}
    </div>
  )
}

function ExploreSkeletonCards() {
  return (
    <div className="explore-skeleton-grid" aria-hidden="true">
      {[0, 1, 2].map((item) => (
        <div className="explore-skeleton-card" key={item}>
          <span />
          <strong />
          <small />
        </div>
      ))}
    </div>
  )
}

function ExploreSuggestionDialog({
  suggestion,
  context,
  anchor,
  saved,
  onSave,
  onAddToItinerary,
  onClose,
}: {
  suggestion: OnlineNearbySuggestion
  context: { city?: string; country?: string }
  anchor?: NearbyPoint
  saved: boolean
  onSave: () => void
  onAddToItinerary: () => void
  onClose: () => void
}) {
  const [detail, setDetail] = useState<NearbySuggestionDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const links = buildSuggestionLinks(suggestion, context)
  const directionsLink = links.find((link) => link.label === 'Directions')
  const sourceLinks = links.filter((link) => link.label !== 'Directions')

  useEffect(() => {
    const abort = new AbortController()
    setLoading(true)
    setDetail(null)
    void fetchSuggestionDetail(suggestion, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) setDetail(result)
      })
      .catch(() => {
        if (!abort.signal.aborted) setDetail({})
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false)
      })
    return () => abort.abort()
  }, [suggestion.id])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${suggestion.title} details`}
      className="fixed inset-0 z-[2000] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm safe-modal-backdrop"
      onClick={onClose}
    >
      <div
        className="relative w-full sm:max-w-lg safe-modal-card flex flex-col bg-card rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="absolute top-2.5 left-1/2 -translate-x-1/2 w-10 h-1.5 rounded-full bg-border sm:hidden" />
        <button
          type="button"
          aria-label="Close place details"
          className="absolute top-3 right-3 z-[2010] w-11 h-11 rounded-full bg-secondary text-foreground hover:bg-muted shadow-sm border border-border flex items-center justify-center transition-colors"
          onClick={onClose}
        >
          ×
        </button>
        <div className="overflow-y-auto px-5 pt-8 safe-modal-scroll sm:pt-7">
          {detail?.imageUrl && (
            <div className="relative -mx-5 -mt-8 sm:-mt-7 mb-5 h-48 overflow-hidden">
              <img src={detail.imageUrl} alt={suggestion.title} className="w-full h-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-card/95 via-card/30 to-transparent" />
            </div>
          )}
          <div className="flex items-center gap-2 mb-3">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wide bg-primary/10 text-foreground/80">
              {categoryEmoji(suggestion.category)} {suggestion.category.replaceAll('_', ' ')}
            </span>
          </div>
          <h2 className="text-2xl font-display font-bold text-foreground leading-tight mb-4">{suggestion.title}</h2>
          <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border bg-card">
            <ExploreDetailInfoRow label="Distance" value={distanceLabel(suggestion.distanceMeters)} />
            <ExploreDetailInfoRow label="Source" value={suggestion.sourceLabel} />
            <ExploreDetailInfoRow label="Confidence" value={suggestion.sourceConfidence} />
            <ExploreDetailInfoRow label="Cache status" value={suggestion.sourceLabel === 'Wikipedia' ? 'Cache-safe summary when available' : 'Link-only open data'} />
            <ExploreDetailInfoRow label="Category" value={suggestion.category.replaceAll('_', ' ')} />
          </div>
          {suggestion.coordinates && (
            <section className="mt-5">
              <h3 className="text-sm font-semibold text-foreground mb-2">Map preview</h3>
              <MiniMapPreview anchor={anchor} suggestion={suggestion} />
            </section>
          )}
          <section className="mt-5">
            <h3 className="text-sm font-semibold text-foreground mb-2">About</h3>
            {loading && <p className="muted">Loading place details…</p>}
            {!loading && detail?.description && <p className="text-sm text-foreground/80 leading-relaxed mb-3">{detail.description}</p>}
            {!loading && !detail?.description && <p className="text-sm text-foreground/80 leading-relaxed mb-3">No cached description is available yet. Use the source links below for live details.</p>}
            {detail?.attribution && <p className="muted text-xs">↗ {detail.attribution}</p>}
          </section>
          <section className="mt-5">
            <h3 className="text-sm font-semibold text-foreground mb-2">Reviews & more info</h3>
            <div className="flex flex-wrap gap-2">
              {sourceLinks.map((link) => (
                <button
                  key={link.label}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-secondary text-secondary-foreground text-xs font-medium hover:bg-secondary/80 transition-colors"
                  onClick={() => openExternal(link.label === 'Wikipedia' && detail?.wikipediaUrl ? detail.wikipediaUrl : link.url)}
                >
                  ↗ {link.label}
                </button>
              ))}
            </div>
          </section>
          {directionsLink && (
            <div className="detail-action-row flex flex-wrap gap-2 mt-6">
              <button
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/80 transition-colors"
                onClick={onSave}
              >
                {saved ? '✓ Saved for later' : 'Save for later'}
              </button>
              <button
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/80 transition-colors"
                onClick={onAddToItinerary}
              >
                Add to itinerary
              </button>
              <button
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
                onClick={() => openExternal(directionsLink.url)}
              >
                ↗ Directions
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function MiniMapPreview({ anchor, suggestion }: { anchor?: NearbyPoint; suggestion: OnlineNearbySuggestion }) {
  const place = suggestion.coordinates
  if (!place) return null
  const bounds = anchor ? [anchor, place] : [place]
  const minLat = Math.min(...bounds.map((point) => point.latitude))
  const maxLat = Math.max(...bounds.map((point) => point.latitude))
  const minLng = Math.min(...bounds.map((point) => point.longitude))
  const maxLng = Math.max(...bounds.map((point) => point.longitude))
  const position = (point: NearbyPoint) => ({
    left: `${bounds.length === 1 ? 50 : 12 + ((point.longitude - minLng) / Math.max(0.0001, maxLng - minLng)) * 76}%`,
    top: `${bounds.length === 1 ? 50 : 88 - ((point.latitude - minLat) / Math.max(0.0001, maxLat - minLat)) * 76}%`,
  })
  return (
    <button className="mini-map-preview" onClick={() => openExternal(buildSuggestionLinks(suggestion)[0]?.url)}>
      {anchor && <span className="mini-map-anchor" style={position(anchor)}>Today</span>}
      <span className="mini-map-place" style={position(place)}>{categoryEmoji(suggestion.category)}</span>
      <small>{distanceLabel(suggestion.distanceMeters)} from the day anchor · tap for directions</small>
    </button>
  )
}

function ExploreDetailInfoRow({ label, value }: { label: string; value?: string }) {
  if (!value) return null
  return (
    <div className="flex items-start gap-3 px-3 py-3 border-b border-border last:border-0">
      <span className="w-9 h-9 rounded-xl bg-secondary flex items-center justify-center text-muted-foreground shrink-0">{label === 'Distance' ? '↗' : label === 'Source' ? '🔗' : '📍'}</span>
      <div className="flex-1 min-w-0">
        <p className="text-xs uppercase tracking-wide text-muted-foreground font-medium">{label}</p>
        <div className="text-sm font-medium text-foreground mt-0.5 break-words capitalize">{value}</div>
      </div>
    </div>
  )
}

function SourceManager({ trip }: { trip: TripData }) {
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const [sheetFiles, setSheetFiles] = useState<GoogleSpreadsheetFile[]>([])
  const [importPreview, setImportPreview] = useState<TripImportPreview | null>(null)
  const [loadingSheets, setLoadingSheets] = useState(false)
  const [loadingSheetId, setLoadingSheetId] = useState<string | null>(null)
  const [readingFile, setReadingFile] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { commitTripPreview, loadSampleTrip, disconnectSheet, flushSyncQueue, session, setActiveTab, setSession, setSupportView, syncEvents, syncQueue, syncStatus } = useTripStore()
  const expectedReadiness = validateSheetTabs(requiredSheetTabs)
  const queuedEdits = syncQueue.filter((item) => item.status === 'queued').length
  const latestEvent = syncEvents[0]
  const isSyncing = syncStatus === 'syncing'
  const googleConfig = getNativeGoogleConfig()
  const nativeGoogleReady = isNativeGoogleConfigured(googleConfig)
  const oauthMessage = getGoogleOAuthSetupMessage(googleConfig)

  const sampleLoaded = isSampleTrip(trip)
  const tripSource = sampleLoaded ? 'Sample trip' : isFileSource(trip.config.spreadsheetId) ? 'Opened from a file on this device' : trip.config.spreadsheetId ? 'Google Sheet' : 'No trip loaded'

  async function openTripFile(files: FileList | null) {
    const file = files?.[0]
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (!file) return
    setConnectionError(null)
    setImportPreview(null)
    setReadingFile(true)
    try {
      setImportPreview(await previewTripImportFromFile(file))
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : 'That file could not be read as a trip.')
    } finally {
      setReadingFile(false)
    }
  }

  function useSampleTrip() {
    setConnectionError(null)
    setImportPreview(null)
    loadSampleTrip()
    setActiveTab('today')
    setSupportView(null)
  }

  async function loadSheetList(nextSession = session) {
    if (!isSessionValid(nextSession)) return
    setLoadingSheets(true)
    setConnectionError(null)
    try {
      setSheetFiles(await listGoogleSpreadsheets(nextSession))
    } catch (error) {
      setConnectionError(friendlyGoogleError(error, 'Google connected, but the app could not list your spreadsheets. Make sure the Drive API is enabled and the OAuth client allows Drive metadata read-only scope.'))
    } finally {
      setLoadingSheets(false)
    }
  }

  async function connectGoogle() {
    setConnectionError(null)
    try {
      const nextSession = isSessionValid(session) ? session : await signInWithGoogle(googleConfig)
      setSession(nextSession)
      await loadSheetList(nextSession)
    } catch (error) {
      setConnectionError(friendlyGoogleError(error, `Google sign-in failed. Create an Android OAuth client for package ${androidPackageName} with SHA-1 ${debugSigningSha1}, keep its client ID in VITE_GOOGLE_ANDROID_CLIENT_ID, and make sure the OAuth consent screen allows the Sheets/Drive scopes.`))
    }
  }

  async function selectSheet(file: GoogleSpreadsheetFile) {
    setConnectionError(null)
    setImportPreview(null)
    setLoadingSheetId(file.id)
    try {
      if (!isSessionValid(session)) throw new Error('Reconnect Google before previewing a trip sheet.')
      setImportPreview(await previewTripImportFromGoogleSheets(session, file.id, file.name))
    } catch (error) {
      setConnectionError(friendlyGoogleError(error, 'The app could not preview this sheet. Check that it is readable and has itinerary-like rows.'))
    } finally {
      setLoadingSheetId(null)
    }
  }

  async function loadPreviewedTrip() {
    if (!importPreview) return
    const ok = await commitTripPreview(importPreview)
    if (ok) {
      setImportPreview(null)
      setActiveTab('itinerary')
      setSupportView(null)
    }
  }

  async function disconnectGoogle() {
    setConnectionError(null)
    setSheetFiles([])
    setImportPreview(null)
    await signOutGoogle()
    setSession(undefined)
  }

  function disconnectCurrentSheet() {
    setConnectionError(null)
    setSheetFiles([])
    setImportPreview(null)
    disconnectSheet()
  }

  return (
    <div className="stack">
      <SectionHeader title="Source Manager" subtitle="Load your trip from a spreadsheet file, try the sample trip, or connect a Google Sheet." />
      <article className="card form-card">
        <h3>Your trip</h3>
        <p><strong>{trip.config.tripName}</strong> · {tripSource}</p>
        <p className="muted">Open an Excel, OpenDocument or CSV file. Give each plan a row with a Date, a City and a Title, plus times, places and stays if you have them. The file is read on this phone and the trip is saved here, so it works with no signal.</p>
        <input ref={fileInputRef} hidden type="file" accept={acceptedTripFileTypes} aria-label="Trip spreadsheet file" onChange={(event) => void openTripFile(event.currentTarget.files)} />
        <div className="button-row">
          <button className="primary" disabled={readingFile || isSyncing} onClick={() => fileInputRef.current?.click()}>{readingFile ? 'Reading the file and finding places…' : 'Open a spreadsheet file'}</button>
          <button disabled={readingFile || isSyncing} onClick={useSampleTrip}>{sampleLoaded ? 'Restart the sample trip' : 'Load the sample trip'}</button>
          <button disabled={!trip.config.spreadsheetId || isSyncing} onClick={disconnectCurrentSheet}>Remove this trip</button>
        </div>
        {connectionError && <p className="danger-text">{connectionError}</p>}
      </article>
      {nativeGoogleReady ? (
        <article className="card form-card">
          <h3>Google account</h3>
          <p>{oauthMessage}</p>
          <div className="button-row">
            <button className="primary" disabled={loadingSheets || isSyncing} onClick={() => void connectGoogle()} title="Sign in with Google and choose a spreadsheet">{loadingSheets ? 'Loading sheets…' : session ? 'Choose trip sheet' : 'Connect Google'}</button>
            <button disabled={!session || loadingSheets || isSyncing} onClick={() => void loadSheetList()}>Refresh list</button>
            <button disabled={!session || isSyncing} onClick={() => void disconnectGoogle()}>Sign out Google</button>
            <button disabled={queuedEdits === 0 || !session || isSyncing} onClick={() => void flushSyncQueue()}>Sync queued edits ({queuedEdits})</button>
          </div>
        </article>
      ) : (
        <article className="card">
          <h3>Google Sheets</h3>
          <p className="muted">Live Google Sheets sync needs a build with your own Google sign-in client, which this download does not include. To use a Google Sheet here, choose File, Download, Microsoft Excel in Google Sheets, then open that file above.</p>
        </article>
      )}
      {session && (
        <article className="card">
          <h3>Select trip sheet</h3>
          {loadingSheets ? <p className="muted">Loading spreadsheets from Google Drive…</p> : null}
          {!loadingSheets && sheetFiles.length === 0 ? <p className="muted">No spreadsheets loaded yet. Tap “Choose trip sheet” or “Refresh list”.</p> : null}
          {sheetFiles.map((file) => (
            <div className="sync-row" key={file.id}>
              <div>
                <strong>{file.name}</strong>
                <p>{file.modifiedTime ? `Modified ${formatDateTime(file.modifiedTime)}` : 'Google Sheet'}</p>
              </div>
              <button className="primary" disabled={isSyncing || loadingSheetId === file.id} onClick={() => void selectSheet(file)}>{loadingSheetId === file.id ? 'Previewing…' : 'Preview trip'}</button>
            </div>
          ))}
        </article>
      )}
      {importPreview && (
        <ImportPreviewCard preview={importPreview} isSyncing={isSyncing} onCancel={() => setImportPreview(null)} onLoad={() => void loadPreviewedTrip()} />
      )}
      <article className="card">
        <h3>Connection status</h3>
        {nativeGoogleReady && <p><strong>{session ? 'Google connected' : 'Google not connected'}</strong>{session?.email ? ` · ${session.email}` : ''}</p>}
        <p className="muted">Trip: {tripSource}</p>
        <p className="muted">Sync status: {syncStatus.replaceAll('_', ' ')} · local data currently has {trip.days.length} days, {trip.activities.length} activities, and {trip.attachments.length} documents.</p>
        {latestEvent && <p className={latestEvent.level === 'error' ? 'danger-text' : latestEvent.level === 'success' ? 'ok-text' : 'muted'}>{latestEvent.title}: {latestEvent.message}</p>}
      </article>
      {nativeGoogleReady && <article className="card">
        <h3>Private-sheet access model</h3>
        <p>The app uses native Google Sign-In and your delegated Sheets OAuth scope. There are no service-account keys or embedded secrets in the APK.</p>
        <p className="muted">For a private/hidden sheet, create an Android OAuth client for package <code>{androidPackageName}</code> and SHA-1 <code>{debugSigningSha1}</code>, set <code>VITE_GOOGLE_ANDROID_CLIENT_ID</code> for diagnostics, rebuild, and share the sheet only with collaborators' Google accounts. <code>VITE_GOOGLE_WEB_CLIENT_ID</code> is optional unless you need Google ID tokens/server auth codes.</p>
        <p className="muted">Requested scopes: <code>{googleSheetsScope}</code> and <code>{googleDriveMetadataScope}</code>.</p>
      </article>}
      <article className="card">
        <h3>Sheet format</h3>
        <p className="muted">Any layout with dated rows works: the app sorts rows into days, stays, travel and plans. For full control, use the structured tabs {requiredSheetTabs.join(', ')}; the sample trip on GitHub shows each one. {nativeGoogleReady ? `${expectedReadiness.message} For a Google Sheet, missing tabs are created and written back before loading.` : ''}</p>
      </article>
    </div>
  )
}

function friendlyGoogleError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : String(error)
  if (!message || /something went wrong/i.test(message)) return fallback
  return message
}

function ImportPreviewCard({ preview, isSyncing, onCancel, onLoad }: { preview: TripImportPreview; isSyncing: boolean; onCancel: () => void; onLoad: () => void }) {
  const fixedCount = preview.trip.activities.filter((activity) => activity.fixedCommitment).length
  const documentCount = preview.trip.attachments.filter((attachment) => attachment.requiredOffline).length
  const cardRef = useRef<HTMLElement>(null)
  // The preview appears below the fold on a phone, so bring it into view.
  useEffect(() => {
    cardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [preview])
  return (
    <article ref={cardRef} className="card import-preview-card">
      <div className="section-header inline-header">
        <div>
          <h3>Preview trip import</h3>
          <p>{preview.spreadsheetName ? `${preview.spreadsheetName}: ` : ''}nothing has replaced your current trip yet. Review the counts, then load it.</p>
        </div>
        <span className="chip">{preview.source === 'file' ? 'From a file' : preview.prepared ? 'Needs App_* prep' : 'Structured App_* tabs found'}</span>
      </div>
      <div className="status-grid compact-status-grid">
        <div className="metric"><strong>{preview.trip.days.length}</strong><span>days</span></div>
        <div className="metric"><strong>{preview.trip.activities.length}</strong><span>activities</span></div>
        <div className="metric"><strong>{preview.trip.stays.length}</strong><span>stays</span></div>
        <div className="metric"><strong>{preview.trip.transports.length}</strong><span>travel legs</span></div>
        <div className="metric"><strong>{documentCount}</strong><span>offline docs</span></div>
        <div className="metric"><strong>{fixedCount}</strong><span>fixed plans</span></div>
      </div>
      {preview.prepared && preview.source === 'file' && (
        <p className="muted">Rows were sorted into days, stays, travel and plans: {preview.prepared.stats.geocoded} places found on the map, {preview.prepared.warnings.length} rows to check.</p>
      )}
      {preview.prepared && preview.source !== 'file' && (
        <p className="muted">The app will create/update structured App_* tabs first: {preview.prepared.stats.enriched} enriched, {preview.prepared.stats.geocoded} geocoded, {preview.prepared.warnings.length} warnings.</p>
      )}
      {preview.source !== 'file' && preview.missingRequiredTabs.length > 0 && <p className="muted">Missing tabs to prepare: {preview.missingRequiredTabs.join(', ')}</p>}
      <div className="button-row">
        <button className="primary" disabled={isSyncing} onClick={onLoad}>{isSyncing ? 'Loading…' : 'Load this trip'}</button>
        <button disabled={isSyncing} onClick={onCancel}>{preview.source === 'file' ? 'Cancel' : 'Choose another sheet'}</button>
      </div>
    </article>
  )
}

function DataQuality({ trip }: { trip: TripData }) {
  return (
    <div className="stack">
      <SectionHeader title="Data Quality" subtitle="Blocking issues are visible instead of hidden behind false confidence." />
      <IssueShelf trip={trip} />
    </div>
  )
}

function Settings() {
  const { exploreCache, hiddenExploreSuggestionIds, savedExploreSuggestionIds, textScale, setTextScale, setSupportView, session, syncEvents, syncStatus, syncQueue, trip } = useTripStore()
  const queuedEdits = syncQueue.filter((item) => item.status === 'queued').length
  const visibleIssueCount = filterSuppressedIssues(trip.issues).length
  return (
    <div className="stack">
      <SectionHeader title="Settings" subtitle="Connections, sync health, data quality, and app preferences." />
      <SettingsSection title="Connections" description="Connect trip data and offline document sources.">
        <button className="settings-link" onClick={() => setSupportView('source-manager')}>
          <span className="settings-link-icon">🔗</span>
          <span className="settings-link-text">
            <strong>{session ? 'Google Drive trip sheet' : 'Load your trip'}</strong>
            <small>{session ? 'Choose, prepare, sync, or disconnect the active trip sheet' : 'Open a spreadsheet file or the sample trip'}</small>
          </span>
          <span className="settings-link-chevron" aria-hidden="true">›</span>
        </button>
        {dropboxConfigured() && <DropboxSettings />}
      </SettingsSection>
      <SettingsSection title="Sync log" description="Review queued edits, conflicts, and recent source activity.">
        <button className="settings-link" onClick={() => setSupportView('sync-log')}>
          <span className="settings-link-icon">🔄</span>
          <span className="settings-link-text">
            <strong>Open sync log</strong>
            <small>{queuedEdits ? `${queuedEdits} queued edit${queuedEdits === 1 ? '' : 's'} · ${syncStatus.replaceAll('_', ' ')}` : `Status: ${syncStatus.replaceAll('_', ' ')}`}</small>
          </span>
          <span className="settings-link-chevron" aria-hidden="true">›</span>
        </button>
      </SettingsSection>
      <SettingsSection title="Data quality issues" description="Fix missing, stale, or ambiguous trip facts before they become travel-day surprises.">
        <button className="settings-link" onClick={() => setSupportView('data-quality')}>
          <span className="settings-link-icon">⚠️</span>
          <span className="settings-link-text">
            <strong>Open data quality</strong>
            <small>{visibleIssueCount} open issue{visibleIssueCount === 1 ? '' : 's'}</small>
          </span>
          <span className="settings-link-chevron" aria-hidden="true">›</span>
        </button>
      </SettingsSection>
      <SettingsSection title="General settings" description="Everything else that changes app behavior on this device.">
        <article className="card form-card">
          <h3>Reading text size</h3>
          <p>Use Android system scaling by default, with optional in-app reading controls for long activity/stay notes.</p>
          <div className="text-scale-grid" role="group" aria-label="Reading text size">
            {([
              { id: 'system', label: 'System' },
              { id: 'comfortable', label: 'Comfortable' },
              { id: 'large', label: 'Large' },
              { id: 'extra-large', label: 'Extra large' },
            ] satisfies { id: TextScale; label: string }[]).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`text-scale-option${textScale === opt.id ? ' active' : ''}`}
                onClick={() => setTextScale(opt.id)}
                aria-pressed={textScale === opt.id}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </article>
        <article className="card">
          <h3>Public-source caching proposal</h3>
          <p>User PDFs and open-license sources can be cached with attribution. Official sites cache reviewed facts only. Google and TripAdvisor default to link-only unless a configured API/cache policy allows storage. Explore now lives in the itinerary day flow instead of Settings.</p>
        </article>
        <article className="card">
          <h3>Diagnostics</h3>
          <p>Export local import/sync/cache metadata for troubleshooting without opening developer tools.</p>
          <button onClick={() => exportDiagnostics({ trip, syncStatus, syncQueue, syncEvents, exploreCache, hiddenExploreSuggestionIds, savedExploreSuggestionIds })}>Export diagnostics</button>
        </article>
      </SettingsSection>
    </div>
  )
}

function exportDiagnostics(input: Pick<ReturnType<typeof useTripStore.getState>, 'trip' | 'syncStatus' | 'syncQueue' | 'syncEvents' | 'exploreCache' | 'hiddenExploreSuggestionIds' | 'savedExploreSuggestionIds'>) {
  const payload = {
    generatedAt: new Date().toISOString(),
    trip: {
      name: input.trip.config.tripName,
      spreadsheetConnected: Boolean(input.trip.config.spreadsheetId),
      days: input.trip.days.length,
      activities: input.trip.activities.length,
      stays: input.trip.stays.length,
      transports: input.trip.transports.length,
      attachments: input.trip.attachments.length,
      issues: input.trip.issues.map((issue) => ({ id: issue.id, severity: issue.severity, title: issue.title })),
    },
    syncStatus: input.syncStatus,
    syncQueue: input.syncQueue.map((item) => ({ id: item.id, entityType: item.entityType, action: item.action, status: item.status, error: item.error })),
    syncEvents: input.syncEvents.slice(0, 25),
    explore: {
      cacheKeys: Object.keys(input.exploreCache),
      hiddenCount: Object.keys(input.hiddenExploreSuggestionIds).length,
      savedCount: Object.keys(input.savedExploreSuggestionIds).length,
    },
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `travel-planner-diagnostics-${new Date().toISOString().slice(0, 10)}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

function SettingsSection({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="card settings-section">
      <div className="settings-section-header">
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      <div className="settings-section-body">{children}</div>
    </section>
  )
}

function SyncLog({ trip }: { trip: TripData }) {
  const { conflicts, flushSyncQueue, resolveConflict, syncEvents, syncQueue } = useTripStore()
  return (
    <div className="stack">
      <SectionHeader title="Sync Log" subtitle="Actor, operation, result, and recovery history for offline edits and Google Sheets sync." />
      <article className="card">
        <h3>Current source</h3>
        {isSheetBacked(trip) ? (
          <>
            <p>{buildSheetUrl(trip.config.spreadsheetId)}</p>
            <p className="muted">Queued operations: {syncQueue.filter((item) => item.status === 'queued').length} · conflicts: {conflicts.length}</p>
            <button disabled={syncQueue.filter((item) => item.status === 'queued').length === 0} onClick={() => void flushSyncQueue()}>Flush queued edits</button>
          </>
        ) : (
          <p>{isSampleTrip(trip) ? 'Sample trip' : trip.config.spreadsheetId ? 'Opened from a file. Changes stay on this device.' : 'No trip loaded'}</p>
        )}
      </article>
      {conflicts.length > 0 && <article className="card">
        <h3>Conflicts</h3>
        {conflicts.map((conflict) => <div className="sync-row" key={conflict.id}>
          <div><strong>{conflict.title}</strong><p>{conflict.localSummary} · {conflict.remoteSummary}</p></div>
          <div className="button-row compact-actions">
            <button onClick={() => resolveConflict(conflict.id, 'keep_local')}>Keep local</button>
            <button onClick={() => resolveConflict(conflict.id, 'keep_remote')}>Keep sheet</button>
            <button onClick={() => resolveConflict(conflict.id, 'keep_both')}>Keep both</button>
          </div>
        </div>)}
      </article>}
      <article className="card">
        <h3>Queued edits</h3>
        {syncQueue.length === 0 ? <p className="muted">No local edits queued.</p> : syncQueue.slice().reverse().map((item) => <div className="sync-row" key={item.id}><div><strong>{item.action.replaceAll('_', ' ')}</strong><p>{item.entityType} · {item.entityId} · {item.status}{item.error ? ` · ${item.error}` : ''}</p></div><span className="chip">{item.status}</span></div>)}
      </article>
      <article className="card">
        <h3>Events</h3>
        {syncEvents.map((event) => <div className="sync-row" key={event.id}><div><strong>{event.title}</strong><p>{formatDateTime(event.at)} · {event.message}</p></div><span className={`chip event-${event.level}`}>{event.level}</span></div>)}
      </article>
    </div>
  )
}

function ReadingPane() {
  const { clearSelectedEntity, selectedEntityId, selectedEntityType, trip } = useTripStore()
  const selected = resolveSelectedDetail(trip, selectedEntityType, selectedEntityId)
  if (!selected) return null
  return (
    <div className="reading-pane-card reading-pane-card--rich">
      <button
        type="button"
        onClick={clearSelectedEntity}
        aria-label="Close detail pane"
        className="reading-pane-close"
      >
        ×
      </button>
      <div className="reading-pane-body">
        <SelectedDetail selected={selected} trip={trip} />
      </div>
    </div>
  )
}

function ImportReview({ candidates, onResolve }: { candidates: ImportCandidate[]; onResolve: (id: string) => void }) {
  const { acceptImportCandidate } = useTripStore()
  if (candidates.length === 0) return null
  return (
    <section className="stack">
      <SectionHeader title="Import Review" subtitle="Suggestions are assistive only. Nothing writes to Sheets until accepted." />
      {candidates.map((candidate) => (
        <article className="card import-card" key={candidate.id}>
          <span className={`chip confidence-${candidate.confidence}`}>{candidate.confidence}</span>
          <h3>{candidate.filename}</h3>
          <p>{candidate.extractedSummary}</p>
          <p className="muted">Proposed action: {candidate.proposedAction.replaceAll('_', ' ')}</p>
          <p className="muted">Hints: {candidate.dateHint ?? 'no date'} · {candidate.categoryHint ?? 'no category'} · {candidate.entityHint ?? 'no entity'}</p>
          <div className="button-row">
            <button className="primary" onClick={() => acceptImportCandidate(candidate.id)}>Accept after review</button>
            <button onClick={() => onResolve(candidate.id)}>Keep unlinked</button>
            <button onClick={() => onResolve(candidate.id)}>Ignore</button>
          </div>
        </article>
      ))}
    </section>
  )
}

function IssueShelf({ trip }: { trip: TripData }) {
  const { setActiveTab, setSupportView } = useTripStore()
  const visibleIssues = filterSuppressedIssues(trip.issues)
  function openIssueTarget(target?: DataIssue['actionTarget']) {
    if (!target) return
    if (['today', 'itinerary', 'map', 'calendar', 'binder'].includes(target)) {
      setActiveTab(target as NavTab)
    } else {
      setSupportView(target as Exclude<SupportView, null>)
    }
  }

  if (visibleIssues.length === 0) {
    return (
      <section className="px-4 lg:px-8 max-w-3xl mx-auto">
        <SectionHeader title="Issues" subtitle="Data gaps and readiness blockers." />
        <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground text-center">
          No open issues. ✨
        </div>
      </section>
    )
  }

  return (
    <section className="px-4 lg:px-8 max-w-3xl mx-auto space-y-4">
      <SectionHeader title="Issues" subtitle="Data gaps and readiness blockers." />
      <div className="space-y-3">
        {visibleIssues.map((issue) => {
          const sevStyles: Record<string, { pill: string; bar: string; icon: string }> = {
            high: { pill: 'bg-destructive/15 text-destructive', bar: 'bg-destructive', icon: 'text-destructive' },
            medium: { pill: 'bg-fun-gold/20 text-foreground', bar: 'bg-fun-gold', icon: 'text-fun-gold' },
            low: { pill: 'bg-secondary text-muted-foreground', bar: 'bg-border', icon: 'text-muted-foreground' },
          }
          const s = sevStyles[issue.severity] ?? sevStyles.medium
          const [source, ...rest] = issue.message.split(' · ')
          const advice = rest.join(' · ')
          return (
            <article
              key={issue.id}
              className="relative overflow-hidden rounded-2xl border border-border bg-card shadow-sm"
            >
              <span className={`absolute left-0 top-0 h-full w-1 ${s.bar}`} aria-hidden="true" />
              <div className="p-4 pl-5 space-y-3">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${s.pill}`}
                  >
                    <AlertTriangle className={`w-3 h-3 ${s.icon}`} />
                    {issue.severity}
                  </span>
                  {source && (
                    <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
                      {source}
                    </span>
                  )}
                </div>
                <h3 className="text-base font-display font-semibold text-foreground leading-snug">
                  {issue.title}
                </h3>
                {advice && (
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {advice}
                  </p>
                )}
                {issue.actionLabel && (
                  <button
                    onClick={() => openIssueTarget(issue.actionTarget)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 transition-colors"
                  >
                    {issue.actionLabel}
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

function TransportRow({ transport, onOpen }: { transport: Transport; onOpen: () => void }) {
  const statusUrl = transport.statusLinks[0]?.url
  return (
    <div className="timeline-row transport-row clickable-row" onClick={onOpen} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } }}>
      <span className="marker transport" />
      <div>
        <strong>{modeIcon(transport.mode)} {transport.title}</strong>
        <p>{[transport.departureTimeLocal, transport.departureName, transport.arrivalTimeLocal, transport.arrivalName].filter(Boolean).join(' → ')}{transport.durationLabel ? ` · ${transport.durationLabel}` : ''}</p>
      </div>
      <div className="button-row compact-actions" onClick={(e) => e.stopPropagation()}>
        <button onClick={onOpen}>Details</button>
        <button disabled={!statusUrl} onClick={() => openExternal(statusUrl)}>Status</button>
      </div>
    </div>
  )
}

function StayRow({ stay, onOpen, phase }: { stay: Stay; onOpen: () => void; phase?: 'overnight' | 'checkout' }) {
  const directionsUrl = buildGoogleMapsDirectionsUrl({ address: stay.address, name: stay.name })
  const phaseBadge = phase === 'checkout' ? 'Check-out' : phase === 'overnight' ? 'Overnight stay' : null
  return (
    <div className="timeline-row stay-row clickable-row" onClick={onOpen} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() } }}>
      <span className="marker stay" />
      <div>
        <strong>🏨 {stay.name}{phaseBadge ? <span className="chip" style={{ marginLeft: '0.5rem', fontSize: '0.7rem' }}>{phaseBadge}</span> : null}</strong>
        <p>{stay.checkIn} → {stay.checkOut} · {stay.address ?? 'Address missing'}</p>
      </div>
      <div className="button-row compact-actions" onClick={(e) => e.stopPropagation()}>
        <button onClick={onOpen}>Details</button>
        <button disabled={!directionsUrl} onClick={() => openExternal(directionsUrl)}>Directions</button>
      </div>
    </div>
  )
}

function ActivityRow({ activity, compact = false }: { activity: Activity; compact?: boolean }) {
  const { selectEntity, trip } = useTripStore()
  const [showReschedule, setShowReschedule] = useState(false)
  const day = trip.days.find((candidate) => candidate.id === activity.dayId)
  const directionsUrl = buildGoogleMapsDirectionsUrl({ placeId: activity.placeId, address: activity.address, name: activity.locationName ?? activity.title, city: day?.city })
  const isFixed = activity.movability === 'fixed' || activity.fixedCommitment
  return (
    <article className="border-b border-border last:border-b-0">
      <button
        type="button"
        onClick={() => selectEntity('activity', activity.id)}
        className="w-full text-left flex items-start gap-3 py-3 px-1 hover:bg-secondary/30 transition-colors"
      >
        <span
          className={`mt-2 w-2 h-2 rounded-full shrink-0 ${isFixed ? 'bg-fun-gold' : 'bg-fun-purple'}`}
          aria-hidden="true"
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2">
            <h4 className="text-sm font-semibold text-foreground leading-snug flex-1 min-w-0">
              {activity.fixedCommitment ? '⭐ ' : ''}{activity.title}
            </h4>
            {activity.fixedCommitment && (
              <span className="text-[10px] font-medium text-fun-gold-foreground/70 uppercase tracking-wide shrink-0">Booked</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground mt-0.5">
            {activity.startTimeLocal && (
              <span className="font-medium text-foreground/70 tabular-nums">
                {activity.endTimeLocal && activity.endTimeLocal !== activity.startTimeLocal
                  ? `${activity.startTimeLocal}–${activity.endTimeLocal}`
                  : activity.startTimeLocal}
              </span>
            )}
            {activity.locationName && activity.locationName.toLowerCase() !== activity.title.toLowerCase() && (
              <span className="truncate">{activity.locationName}</span>
            )}
            {activity.costLabel && <span>{activity.costLabel}</span>}
            {directionsUrl && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); openExternal(directionsUrl) }}
                className="text-xs font-medium text-primary hover:underline"
              >
                Directions
              </button>
            )}
            {!compact && !isFixed && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setShowReschedule(true) }}
                className="text-xs font-medium text-primary hover:underline"
              >
                Change time
              </button>
            )}
          </div>
        </div>
      </button>
      {showReschedule && (
        <RescheduleActivityDialog
          activity={activity}
          currentDay={day}
          onClose={() => setShowReschedule(false)}
        />
      )}
    </article>
  )
}

/**
 * Modal dialog for rescheduling an activity. Shows a native date picker
 * (which renders as a calendar) and start/end time fields. The activity's
 * dayId is derived from the chosen date by matching against trip.days[].date.
 */
export function RescheduleActivityDialog({
  activity,
  currentDay,
  onClose,
}: {
  activity: Activity
  currentDay?: TripDay
  onClose: () => void
}) {
  const { rescheduleActivity, trip } = useTripStore()
  const [date, setDate] = useState<string>(currentDay?.date ?? trip.days[0]?.date ?? '')
  const [startTime, setStartTime] = useState<string>(activity.startTimeLocal ?? '')
  const [endTime, setEndTime] = useState<string>(activity.endTimeLocal ?? '')

  const minDate = trip.days[0]?.date
  const maxDate = trip.days[trip.days.length - 1]?.date
  const targetDay = trip.days.find((d) => d.date === date)
  const canSave = Boolean(targetDay)

  function handleSave() {
    if (!targetDay) return
    rescheduleActivity(activity.id, targetDay.id, startTime, endTime || undefined)
    onClose()
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Change activity time"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm safe-modal-backdrop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-card rounded-2xl shadow-2xl p-5 flex flex-col gap-4 safe-modal-card overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <p className="eyebrow" style={{ margin: 0 }}>Reschedule</p>
          <h3 className="text-lg font-semibold mt-1">{activity.title}</h3>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Date</span>
          <input
            type="date"
            value={date}
            min={minDate}
            max={maxDate}
            onChange={(e) => setDate(e.target.value)}
            className="border border-border rounded-lg px-3 py-2 bg-background"
          />
          {!targetDay && date && (
            <span className="text-xs text-danger">No trip day matches {date}.</span>
          )}
          {targetDay && (
            <span className="text-xs text-muted-foreground">{formatDate(targetDay.date)} · {targetDay.city ?? '—'}</span>
          )}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Start time</span>
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="border border-border rounded-lg px-3 py-2 bg-background"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">End time</span>
            <input
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="border border-border rounded-lg px-3 py-2 bg-background"
            />
          </label>
        </div>
        <div className="safe-modal-actions flex gap-2 justify-end mt-2">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={handleSave} disabled={!canSave}>Save</button>
        </div>
      </div>
    </div>
  )
}

function AttachmentList({ attachments }: { attachments: Attachment[] }) {
  const dbx = loadDropboxIndex()
  const dbxEntries = Object.values(dbx.entries)
  const hasDropbox = dbxEntries.length > 0
  const roots = [dbx.folderPath ?? '', ...(dbx.pinnedPaths ?? [])]
    .map((p) => (p ?? '').trim())
    .filter((p, i, arr) => arr.indexOf(p) === i)

  return (
    <section className="stack">
      {hasDropbox ? (
        <DropboxFolderTree attachments={attachments} entries={dbxEntries} roots={roots} />
      ) : (
        <CategorizedAttachments attachments={attachments} />
      )}
    </section>
  )
}

function CategorizedAttachments({ attachments }: { attachments: Attachment[] }) {
  const required = attachments.filter((a) => a.requiredOffline)
  const optional = attachments.filter((a) => !a.requiredOffline)
  const groups: { label: string; items: Attachment[] }[] = [
    { label: 'Required', items: required },
    { label: 'Optional / review', items: optional },
  ]
  return (
    <>
      {groups.map(({ label, items }) =>
        items.length === 0 ? null : (
          <article className="card" key={label}>
            <h3>{label}</h3>
            {items.map((attachment) => (
              <AttachmentRow key={attachment.id} attachment={attachment} />
            ))}
          </article>
        ),
      )}
    </>
  )
}

function AttachmentRow({ attachment, indent = 0 }: { attachment: Attachment; indent?: number }) {
  return (
    <div className="attachment-row" style={indent ? { paddingLeft: `${indent * 1.1}rem` } : undefined}>
      <div>
        <strong>📄 {attachment.displayName}</strong>
        <p>{attachment.category ?? attachment.entityType ?? 'uncategorized'} · {attachment.offlineStatus.replaceAll('_', ' ')} · {formatBytes(attachment.byteSize ?? 0)}</p>
      </div>
      <div className="button-row compact-actions">
        <button disabled={!attachment.localPath} onClick={() => openAttachment(attachment)}>Open</button>
      </div>
    </div>
  )
}

/**
 * Render a nested folder tree that mirrors the user's Dropbox layout under
 * each pinned root. Bundled attachments matched by filename appear at the
 * leaf they live at; unmatched ones bucket into "Other (not in Dropbox)".
 */
function DropboxFolderTree({
  attachments,
  entries,
  roots,
}: {
  attachments: Attachment[]
  entries: DropboxIndexEntry[]
  roots: string[]
}) {
  type TreeNode = {
    name: string
    children: Map<string, TreeNode>
    files: Attachment[]
  }
  const make = (name: string): TreeNode => ({ name, children: new Map(), files: [] })

  const byName = new Map<string, DropboxIndexEntry>()
  for (const e of entries) byName.set(e.name.toLowerCase(), e)

  const normalizeRoot = (p: string) => (p && !p.startsWith('/') ? '/' + p : p).replace(/\/+$/, '')
  const rootSet = roots.map(normalizeRoot)

  // Pre-build a root node per configured root, plus an unmatched bucket.
  const rootNodes = new Map<string, TreeNode>()
  for (const r of rootSet) rootNodes.set(r, make(r === '' ? 'Dropbox' : r.split('/').filter(Boolean).pop()!))
  const unmatched = make('Other (not in Dropbox)')

  for (const a of attachments) {
    const hit = byName.get((a.filename ?? '').toLowerCase()) || byName.get((a.displayName ?? '').toLowerCase())
    if (!hit) {
      unmatched.files.push(a)
      continue
    }
    // Pick the deepest configured root the file lives under.
    const lowerPath = hit.path.toLowerCase()
    let chosenRoot = ''
    for (const r of rootSet) {
      const rLower = r.toLowerCase()
      if (rLower === '' || lowerPath === rLower || lowerPath.startsWith(rLower + '/')) {
        if (rLower.length > chosenRoot.length) chosenRoot = rLower
        if (rLower === '' && chosenRoot === '') chosenRoot = ''
      }
    }
    const root = rootNodes.get(chosenRoot)
    if (!root) {
      unmatched.files.push(a)
      continue
    }
    const relative = chosenRoot ? hit.path.slice(chosenRoot.length).replace(/^\/+/, '') : hit.path.replace(/^\/+/, '')
    const parts = relative.split('/')
    const filename = parts.pop()!
    let cursor = root
    for (const seg of parts) {
      const key = seg.toLowerCase()
      if (!cursor.children.has(key)) cursor.children.set(key, make(seg))
      cursor = cursor.children.get(key)!
    }
    cursor.files.push({ ...a, displayName: filename || a.displayName })
  }

  function countFilesDeep(node: TreeNode): number {
    let n = node.files.length
    for (const c of node.children.values()) n += countFilesDeep(c)
    return n
  }

  /**
   * Render the children of a node (folders + files), with a depth-based
   * indent. `depth` 0 means we're at the root card and shouldn't draw the
   * left-border indent rail.
   */
  function renderChildren(node: TreeNode, depth: number): React.ReactNode {
    const folderEntries = Array.from(node.children.values()).sort((a, b) => a.name.localeCompare(b.name))
    const fileEntries = node.files.slice().sort((a, b) => a.displayName.localeCompare(b.displayName))
    return (
      <>
        {folderEntries.map((child) => (
          <div
            key={`folder-${child.name}`}
            className="folder-node"
            style={depth > 0 ? { paddingLeft: '0.85rem', borderLeft: '1px solid var(--line)', marginLeft: '0.35rem' } : undefined}
          >
            <div className="folder-label" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, padding: '0.45rem 0' }}>
              <span aria-hidden>📁</span>
              <span>{child.name}</span>
              <span className="muted small" style={{ marginLeft: 'auto', fontWeight: 500 }}>
                {child.children.size} folder{child.children.size === 1 ? '' : 's'} · {countFilesDeep(child)} file{countFilesDeep(child) === 1 ? '' : 's'}
              </span>
            </div>
            {renderChildren(child, depth + 1)}
          </div>
        ))}
        {fileEntries.map((a) => (
          <AttachmentRow key={a.id} attachment={a} indent={depth} />
        ))}
      </>
    )
  }

  const renderedRoots = Array.from(rootNodes.entries())
    .filter(([, node]) => node.children.size > 0 || node.files.length > 0)
  return (
    <>
      {renderedRoots.map(([rootPath, node]) => (
        <article className="card" key={`root-${rootPath || 'app-root'}`}>
          <div className="section-header" style={{ marginBottom: '0.5rem' }}>
            <h3 style={{ margin: 0 }}>📁 {node.name}</h3>
            <p className="muted small" style={{ margin: 0 }}>{rootPath || '/ (Dropbox app folder root)'}</p>
          </div>
          {renderChildren(node, 0)}
        </article>
      ))}
      {unmatched.files.length > 0 && (
        <article className="card" key="root-other">
          <h3 style={{ margin: '0 0 0.5rem' }}>Other (not in Dropbox)</h3>
          {unmatched.files.map((a) => (
            <AttachmentRow key={a.id} attachment={a} />
          ))}
        </article>
      )}
    </>
  )
}

function EmptyOperationalCard({ title, body, action, onAction }: { title: string; body: string; action?: string; onAction?: () => void }) {
  return (
    <article className="card empty-card">
      <h3>{title}</h3>
      <p>{body}</p>
      {action && <button className="primary" onClick={onAction}>{action}</button>}
    </article>
  )
}

function SectionHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return <div className="section-header"><h2>{title}</h2><p>{subtitle}</p></div>
}

function groupActivitiesByDay(activities: Activity[]) {
  const map = new Map<string, Activity[]>()
  activities.forEach((activity) => {
    if (!activity.dayId) return
    map.set(activity.dayId, [...(map.get(activity.dayId) ?? []), activity])
  })
  for (const [dayId, dayActivities] of map) {
    map.set(dayId, dayActivities.sort(compareActivities))
  }
  return map
}

function compareActivities(a: Activity, b: Activity) {
  // Pure chronological order: time-of-day ascending, untimed last.
  return (a.startTimeLocal ?? '99:99').localeCompare(b.startTimeLocal ?? '99:99')
}

function formatDate(date: string) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00`))
}

function formatDateTime(date: string) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(date))
}

function formatBytes(bytes: number) {
  if (!bytes) return '0 MB'
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function modeIcon(mode: Transport['mode']) {
  if (mode === 'flight') return '✈️'
  if (mode === 'train') return '🚆'
  if (mode === 'car') return '🚗'
  if (mode === 'taxi') return '🚕'
  if (mode === 'ferry') return '⛴️'
  if (mode === 'bus') return '🚌'
  return '➡️'
}

function guideEmoji(type: 'transport' | 'stay' | 'activity' | 'recommendation') {
  if (type === 'transport') return '🚆'
  if (type === 'stay') return '🏨'
  if (type === 'recommendation') return '✨'
  return '📍'
}

function categoryEmoji(category: Activity['category']) {
  if (category === 'food') return '🍽️'
  if (category === 'museum') return '🏛️'
  if (category === 'tour' || category === 'experience') return '🎟️'
  if (category === 'lodging') return '🏨'
  if (category === 'errand') return '✅'
  return '📍'
}

function groupNearbySuggestions(suggestions: OnlineNearbySuggestion[]) {
  const order = ['Sights', 'Museums', 'Food', 'Viewpoints', 'Experiences']
  const groups = new Map<string, OnlineNearbySuggestion[]>()
  for (const suggestion of suggestions) {
    groups.set(suggestion.groupLabel, [...(groups.get(suggestion.groupLabel) ?? []), suggestion])
  }
  return Array.from(groups.entries()).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
}

function exploreCacheKey(trip: TripData, day: TripDay, center?: NearbyPoint) {
  const roundedCenter = center ? `${center.latitude.toFixed(4)},${center.longitude.toFixed(4)}` : 'city'
  return [trip.config.tripUid || trip.config.spreadsheetId || 'local-trip', day.id, day.city ?? 'unknown-city', day.date, roundedCenter].join('|')
}

function samePlaceLabel(left: string, right: string) {
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const a = normalize(left)
  const b = normalize(right)
  return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)))
}

function centerForActivities(activities: Activity[]): NearbyPoint | undefined {
  const points = activities.map((activity) => activity.coordinates).filter((point): point is NearbyPoint => Boolean(point))
  if (points.length === 0) return undefined
  return {
    latitude: points.reduce((sum, point) => sum + point.latitude, 0) / points.length,
    longitude: points.reduce((sum, point) => sum + point.longitude, 0) / points.length,
  }
}

function openExternal(url?: string | null) {
  void openExternalLink(url)
}

function scrollElementToTop(target?: { scrollTo?: (options: ScrollToOptions) => void } | null) {
  try {
    target?.scrollTo?.({ top: 0, left: 0, behavior: 'auto' })
  } catch {
    // jsdom and some embedded webviews expose scrollTo before implementing it.
    // Navigation should still proceed if the scroll reset is unavailable.
  }
}

export default App
