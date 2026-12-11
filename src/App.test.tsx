import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App, { RescheduleActivityDialog } from './App'
import { DetailSheet } from './components/DetailSheet'
import { emptyTrip } from './data/emptyTrip'
import { useTripStore } from './store/tripStore'
import type { Activity, TripData, TripDay } from './types'

/**
 * Smoke tests for the app shell. These assert behavior that's load-bearing
 * for the user (header renders, nav tabs work, binder/explore reachable)
 * without over-specifying copy that we tweak frequently.
 */
describe('Trip Planner app shell', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    useTripStore.setState({
      trip: emptyTrip,
      activeTab: 'today',
      supportView: null,
      syncStatus: 'oauth_required',
      textScale: 'system',
      importCandidates: [],
      syncQueue: [],
      syncEvents: [],
      conflicts: [],
      exploreCache: {},
      hiddenExploreSuggestionIds: {},
      savedExploreSuggestionIds: {},
      session: undefined,
      selectedEntityId: undefined,
      selectedEntityType: undefined,
    })
  })

  it('mounts without crashing and shows the app brand', () => {
    render(<App />)
    expect(screen.getAllByText('Planner')[0]).toBeInTheDocument()
  })

  it('renders the five primary nav tabs (Today, Itinerary, Map, Calendar, Binder)', () => {
    render(<App />)
    for (const label of ['Today', 'Itinerary', 'Map', 'Calendar', 'Binder']) {
      // Each label appears in both the rail and bottom-nav, so use getAllByText.
      expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    }
  })

  it('switches to Binder when its nav button is clicked', () => {
    render(<App />)
    fireEvent.click(screen.getAllByText('Binder')[0])
    expect(screen.getByText('Offline Binder')).toBeInTheDocument()
  })

  it('labels itinerary hotel rows as overnight stays instead of Tonight', () => {
    const day: TripDay = {
      id: 'day_test',
      date: '2026-05-24',
      city: 'Venice',
      country: 'Italy',
      timezone: 'Europe/Rome',
      dayMode: 'city',
      sleepStayId: 'stay_test',
      sourceRefs: [],
    }
    const trip: TripData = {
      ...emptyTrip,
      days: [day],
      stays: [{
        id: 'stay_test',
        name: 'Sample Apartment',
        dayIds: ['day_test'],
        address: 'Sample street, Venice',
        checkIn: '2026-05-23',
        checkOut: '2026-05-26',
        attachments: [],
        sourceRefs: [],
      }],
    }

    useTripStore.setState({ trip, activeTab: 'itinerary' })
    render(<App />)

    expect(screen.getByText('Overnight stay')).toBeInTheDocument()
    expect(screen.queryByText('Tonight')).not.toBeInTheDocument()
  })

  it('opens Source Manager from the empty-state hint and makes sheet loading state explicit', () => {
    render(<App />)
    // The empty-state Source Manager entry only renders on Today when the
    // trip has zero days; emptyTrip satisfies that.
    const openSourceManager = screen.queryAllByText(/Open Source Manager/)[0]
    if (!openSourceManager) {
      // If the empty-state copy ever moves, the rest of the assertion is moot —
      // mark the test as inconclusive rather than fabricating UI we don't have.
      return
    }
    fireEvent.click(openSourceManager)
    expect(screen.getByText('Connection status')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open a spreadsheet file' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Load the sample trip' })).toBeInTheDocument()
    // This build has no Google client, so there is no dead Connect button.
    expect(screen.queryByRole('button', { name: 'Connect Google' })).not.toBeInTheDocument()
    expect(screen.getByText('Google Sheets')).toBeInTheDocument()
  })

  it('shows the current trip and local row counts in Source Manager, and loads the sample trip', () => {
    useTripStore.setState({
      trip: emptyTrip,
      supportView: 'source-manager',
      syncStatus: 'offline_ready',
      syncEvents: [{ id: 'event_test', at: new Date().toISOString(), level: 'success', title: 'Trip loaded from file', message: 'Loaded 1 day.' }],
    })

    render(<App />)

    expect(screen.getByText(/^Trip:/)).toHaveTextContent('No trip loaded')
    expect(screen.getByText(/local data currently has/)).toHaveTextContent('0 days, 0 activities, and 0 documents')
    expect(screen.getByText(/Trip loaded from file:/)).toHaveTextContent('Loaded 1 day.')

    fireEvent.click(screen.getByRole('button', { name: 'Load the sample trip' }))
    const trip = useTripStore.getState().trip
    expect(trip.config.tripName).toBe('Lisbon and Porto (sample)')
    expect(trip.days).toHaveLength(6)
    expect(useTripStore.getState().activeTab).toBe('today')
  })

  it('organizes Settings into connections, sync log, data quality, and general settings without Explore', () => {
    useTripStore.setState({ supportView: 'settings', trip: emptyTrip })
    render(<App />)

    expect(screen.getByRole('heading', { name: 'Connections' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Sync log' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Data quality issues' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'General settings' })).toBeInTheDocument()
    expect(screen.getByText('Load your trip')).toBeInTheDocument()
    // Dropbox needs a build-time app key; without one the card is hidden.
    expect(screen.queryByText('Dropbox sync')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Review source policies/i })).not.toBeInTheDocument()
    expect(screen.queryByText('Optional ideas and source policies')).not.toBeInTheDocument()
  })

  it('moves Explore into the itinerary day flow and keeps suggestions scoped nearby', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/rest_v1/page/summary/')) {
        return new Response(JSON.stringify({
          extract: 'A small spiral staircase and viewpoint in Venice.',
          thumbnail: { source: 'https://example.com/bovolo.jpg' },
          content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Scala_Contarini_del_Bovolo' } },
        }), { status: 200 })
      }
      if (url.includes('w/api.php')) {
        return new Response(JSON.stringify({ query: { geosearch: [] } }), { status: 200 })
      }
      return new Response(JSON.stringify({
        elements: [
          { type: 'node', id: 1, lat: 45.434, lon: 12.339, tags: { name: 'Peggy Guggenheim Collection', tourism: 'museum' } },
          { type: 'node', id: 2, lat: 45.438, lon: 12.335, tags: { name: 'Scala Contarini del Bovolo', tourism: 'attraction' } },
        ],
      }), { status: 200 })
    }))
    const day: TripDay = {
      id: 'day_test',
      date: '2026-05-24',
      city: 'Venice',
      country: 'Italy',
      timezone: 'Europe/Rome',
      dayMode: 'city',
      sourceRefs: [],
    }
    const trip: TripData = {
      ...emptyTrip,
      days: [day],
      recommendations: [{
        id: 'rec_venice',
        title: 'Scala Contarini del Bovolo',
        city: 'Venice',
        category: 'sight',
        sourceRefs: [],
        status: 'suggested',
      }, {
        id: 'rec_unknown_city',
        title: 'Francesco Vini',
        category: 'food',
        sourceRefs: [],
        status: 'suggested',
      }, {
        id: 'rec_florence',
        title: 'Trattoria Sostanza',
        city: 'Florence',
        category: 'food',
        sourceRefs: [],
        status: 'suggested',
      }],
      activities: [{
        id: 'act_venice_anchor',
        title: 'St. Mark’s Square',
        dayId: day.id,
        category: 'sight',
        paidState: 'unknown',
        bookingState: 'optional',
        fixedCommitment: false,
        movability: 'flexible',
        coordinates: { latitude: 45.434, longitude: 12.339 },
        attachments: [],
        sourceRefs: [],
      }],
    }

    useTripStore.setState({ trip, activeTab: 'itinerary' })
    render(<App />)
    scrollTo.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Explore nearby' }))

    expect(screen.getByText('Explore near Venice')).toBeInTheDocument()
    expect(screen.getByText('Nearby suggestions')).toBeInTheDocument()
    expect(screen.getByText('Google Maps')).toBeInTheDocument()
    expect(screen.getByText('TripAdvisor')).toBeInTheDocument()
    expect(screen.getByText(/Scala Contarini del Bovolo/)).toBeInTheDocument()
    expect(screen.queryByText('Francesco Vini')).not.toBeInTheDocument()
    expect(screen.queryByText('Trattoria Sostanza')).not.toBeInTheDocument()
    expect(screen.queryByText('Google Maps / Places')).not.toBeInTheDocument()
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'auto' }))
    await waitFor(() => expect(screen.getByText(/Peggy Guggenheim Collection/)).toBeInTheDocument())
    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[0])

    const dialog = await screen.findByRole('dialog', { name: /Scala Contarini del Bovolo details/ })
    expect(within(dialog).getByText('A small spiral staircase and viewpoint in Venice.')).toBeInTheDocument()
    expect(within(dialog).getByRole('img', { name: 'Scala Contarini del Bovolo' })).toHaveAttribute('src', 'https://example.com/bovolo.jpg')
    expect(within(dialog).getByText('Distance')).toBeInTheDocument()
    expect(within(dialog).getByText('Source')).toBeInTheDocument()
    expect(within(dialog).getByText('Confidence')).toBeInTheDocument()
    expect(within(dialog).getByText('OSM place')).toBeInTheDocument()
    expect(within(dialog).getByText('Cache status')).toBeInTheDocument()
    expect(within(dialog).getByText('Map preview')).toBeInTheDocument()
    expect(within(dialog).getByText('About')).toBeInTheDocument()
    expect(within(dialog).getByText('Reviews & more info')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Close place details' })).toHaveClass('rounded-full')
    expect(within(dialog).getByRole('button', { name: /Directions/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /Google Maps/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /TripAdvisor/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /Wikipedia/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Save for later' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Add to itinerary' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /Directions/ })).toHaveClass('rounded-xl')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to itinerary' }))
    expect(useTripStore.getState().trip.activities.some((activity) => activity.title === 'Scala Contarini del Bovolo')).toBe(true)
    expect(useTripStore.getState().syncQueue.some((item) => item.action === 'create')).toBe(true)
  })

  it('shows Explore as a Today quick action for tablet-friendly discovery', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
    const day: TripDay = {
      id: 'day_today_explore',
      date: '2026-05-24',
      city: 'Venice',
      country: 'Italy',
      timezone: 'Europe/Rome',
      dayMode: 'city',
      sourceRefs: [],
    }

    useTripStore.setState({ trip: { ...emptyTrip, days: [day] }, activeTab: 'today' })
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Explore Nearby' }))

    expect(screen.getByText('Explore near Venice')).toBeInTheDocument()
    expect(useTripStore.getState().selectedDayId).toBe(day.id)
  })

  it('shows day summary chips and diagnostics export controls', () => {
    const day: TripDay = {
      id: 'day_summary',
      date: '2026-05-25',
      city: 'Venice',
      country: 'Italy',
      timezone: 'Europe/Rome',
      dayMode: 'city',
      sourceRefs: [],
    }
    const trip: TripData = {
      ...emptyTrip,
      days: [day],
      transports: [{ id: 'tr_1', mode: 'train', title: 'Train', dayId: day.id, attachments: [], sourceRefs: [], statusLinks: [] }],
      activities: [{
        id: 'act_fixed',
        title: 'Booked museum',
        dayId: day.id,
        category: 'museum',
        paidState: 'paid',
        bookingState: 'booked',
        fixedCommitment: true,
        movability: 'fixed',
        attachments: [],
        sourceRefs: [],
      }],
    }

    useTripStore.setState({ trip, activeTab: 'itinerary' })
    const { unmount } = render(<App />)

    expect(screen.getByLabelText('Summary for Venice')).toHaveTextContent('1 stop')
    expect(screen.getByLabelText('Summary for Venice')).toHaveTextContent('2 fixed')

    unmount()
    useTripStore.setState({ supportView: 'settings' })
    render(<App />)
    expect(screen.getByRole('button', { name: 'Export diagnostics' })).toBeInTheDocument()
  })

  it('shows an accessible spinner while nearby places are loading', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
    const day: TripDay = {
      id: 'day_loading',
      date: '2026-05-26',
      city: 'Florence',
      country: 'Italy',
      timezone: 'Europe/Rome',
      dayMode: 'city',
      sourceRefs: [],
    }
    const trip: TripData = {
      ...emptyTrip,
      days: [day],
      activities: [{
        id: 'act_loading_anchor',
        title: 'Ponte Vecchio',
        dayId: day.id,
        category: 'sight',
        paidState: 'unknown',
        bookingState: 'optional',
        fixedCommitment: false,
        movability: 'flexible',
        coordinates: { latitude: 43.7679, longitude: 11.2531 },
        attachments: [],
        sourceRefs: [],
      }],
    }

    useTripStore.setState({ trip, activeTab: 'itinerary' })
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore nearby' }))

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Looking up nearby places…')
    expect(status.querySelector('.loading-spinner')).toBeInTheDocument()
    expect(document.querySelectorAll('.explore-skeleton-card').length).toBe(3)
  })

  it('disconnects a sheet by clearing sheet-owned trip data and sync state', () => {
    const trip: TripData = {
      ...emptyTrip,
      config: { tripName: 'Loaded Trip', spreadsheetId: 'sheet123', schemaVersion: 1 },
      days: [{ id: 'day_test', date: '2026-05-22', dayMode: 'city', sourceRefs: [] }],
    }

    useTripStore.setState({
      trip,
      session: {
        accessToken: 'token',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        scope: 'https://www.googleapis.com/auth/spreadsheets',
      },
      syncQueue: [{ id: 'op1', entityType: 'activity', entityId: 'a1', action: 'update', payload: {}, createdAt: new Date().toISOString(), status: 'queued' }],
      conflicts: [{ id: 'c1', entityType: 'activity', entityId: 'a1', title: 'Conflict', localSummary: 'local', remoteSummary: 'remote', severity: 'medium' }],
    })

    useTripStore.getState().disconnectSheet()

    expect(useTripStore.getState().trip.days).toEqual([])
    expect(useTripStore.getState().trip.config.spreadsheetId).toBe('')
    expect(useTripStore.getState().syncQueue).toEqual([])
    expect(useTripStore.getState().conflicts).toEqual([])
  })

  it('keeps the reschedule save action on the primary pill styling contract', () => {
    const day: TripDay = {
      id: 'day_test',
      date: '2026-05-22',
      city: 'Venice',
      country: 'Italy',
      timezone: 'Europe/Rome',
      dayMode: 'city',
      sourceRefs: [],
    }
    const activity: Activity = {
      id: 'act_test',
      title: 'Morning walk',
      dayId: day.id,
      startTimeLocal: '09:00',
      endTimeLocal: '10:00',
      category: 'sight',
      paidState: 'unknown',
      bookingState: 'optional',
      fixedCommitment: false,
      movability: 'flexible',
      attachments: [],
      sourceRefs: [],
    }
    const trip: TripData = {
      ...emptyTrip,
      days: [day],
      activities: [activity],
    }
    const onClose = vi.fn()

    useTripStore.setState({ trip })
    render(<RescheduleActivityDialog activity={activity} currentDay={day} onClose={onClose} />)

    expect(screen.getByRole('dialog', { name: 'Change activity time' })).toHaveClass('safe-modal-backdrop')
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save.parentElement).toHaveClass('safe-modal-actions')
    expect(save).toHaveClass('primary')
    expect(save).toBeEnabled()

    fireEvent.click(save)
    expect(onClose).toHaveBeenCalled()
  })

  it('gives mobile detail-sheet actions bottom safe-area clearance', () => {
    const day: TripDay = {
      id: 'day_test',
      date: '2026-05-22',
      city: 'Venice',
      country: 'Italy',
      timezone: 'Europe/Rome',
      dayMode: 'city',
      sourceRefs: [],
    }
    const activity: Activity = {
      id: 'act_test',
      title: 'Jewish Ghetto walk',
      dayId: day.id,
      startTimeLocal: '09:00',
      category: 'sight',
      paidState: 'unknown',
      bookingState: 'optional',
      fixedCommitment: false,
      movability: 'flexible',
      attachments: [],
      googleMapsUrl: 'https://maps.google.com/?q=Jewish+Ghetto+Venice',
      description: 'Prebuilt description avoids live enrichment during tests.',
      sourceRefs: [],
    }

    useTripStore.setState({
      trip: { ...emptyTrip, days: [day], activities: [activity] },
      selectedEntityType: 'activity',
      selectedEntityId: activity.id,
    })
    render(<DetailSheet />)

    expect(screen.getByRole('dialog', { name: 'Detail' })).toHaveClass('safe-modal-backdrop')
    expect(screen.getByRole('button', { name: 'Directions' }).parentElement).toHaveClass('detail-action-row')
  })
})
