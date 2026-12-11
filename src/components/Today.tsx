import { useEffect, useMemo, useState } from 'react'
import {
  Clock,
  MapPin,
  Navigation,
  Ticket,
  ChevronRight,
  Star,
  ExternalLink,
  FileText,
  Map as MapIcon,
  ListChecks,
  RefreshCw,
  Lock,
} from 'lucide-react'
import { useTripStore } from '../store/tripStore'
import { filterSuppressedIssues } from '../services/issueSuppression'
import { buildGoogleMapsDirectionsUrl } from '../services/directions'
import { openExternalLink } from '../services/externalLinks'
import { fetchWeatherForCity, type WeatherSnapshot } from '../services/weather'
import { openAttachment } from '../services/pdfOpen'
import type { Activity, Attachment, Stay, Transport, TripData, TripDay } from '../types'
import { cn } from '../lib/cn'

function openExternal(url?: string | null) {
  void openExternalLink(url)
}

function countryFlag(country?: string): string | undefined {
  if (!country) return undefined
  const map: Record<string, string> = {
    Italy: '🇮🇹', France: '🇫🇷', UK: '🇬🇧', 'United Kingdom': '🇬🇧',
    Greece: '🇬🇷', Spain: '🇪🇸', Germany: '🇩🇪', Switzerland: '🇨🇭',
    Austria: '🇦🇹', Netherlands: '🇳🇱', Belgium: '🇧🇪', Portugal: '🇵🇹',
    USA: '🇺🇸', US: '🇺🇸',
  }
  if (map[country]) return map[country]
  if (/UK\/US|US\/UK/i.test(country)) return '🇬🇧'
  for (const key of Object.keys(map)) {
    if (country.includes(key)) return map[key]
  }
  return '🌍'
}

function friendlyCategory(category: Activity['category']): string {
  if (category === 'food') return 'food'
  if (category === 'museum') return 'museum'
  if (category === 'tour') return 'tour'
  if (category === 'experience') return 'experience'
  if (category === 'lodging') return 'hotel'
  if (category === 'errand') return 'errand'
  if (category === 'free_time') return 'free time'
  if (category === 'sight') return 'attraction'
  return 'activity'
}

function activityEmoji(activity: Activity) {
  if (activity.category === 'food') return '🍽️'
  if (activity.category === 'museum') return '🏛️'
  if (activity.category === 'tour') return '🎟️'
  if (activity.category === 'experience') return '✨'
  if (activity.category === 'lodging') return '🏨'
  if (activity.category === 'errand') return '📌'
  if (activity.category === 'free_time') return '🧭'
  if (activity.category === 'sight') return '📸'
  return '📍'
}

function activityDocumentLabel(activity: Activity) {
  if (activity.category === 'lodging') return 'Booking'
  return 'Ticket'
}

function categoryBgClass(activity: Activity) {
  if (activity.category === 'food') return 'bg-fun-coral/10'
  if (activity.category === 'museum') return 'bg-fun-purple/10'
  if (activity.category === 'tour') return 'bg-fun-gold/10'
  if (activity.category === 'experience') return 'bg-accent/10'
  if (activity.category === 'lodging') return 'bg-fun-teal/10'
  return 'bg-secondary'
}

function attachmentEmoji(attachment: Attachment) {
  const text = `${attachment.category ?? ''} ${attachment.entityType ?? ''} ${attachment.displayName}`.toLowerCase()
  if (text.includes('hotel') || text.includes('stay')) return '🏨'
  if (text.includes('ticket') || text.includes('museum') || text.includes('tour')) return '🎫'
  if (text.includes('flight') || text.includes('transport')) return '✈️'
  if (text.includes('train')) return '🚆'
  return '📄'
}

function resolveStayImage(stay: Stay, trip: TripData): string | undefined {
  if (stay.imageUrl) return stay.imageUrl
  return trip.placeGuides.find((g) => g.linkedEntityType === 'stay' && g.linkedEntityId === stay.id)?.imageUrl
}

function localTodayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function getRelevantDay(trip: TripData) {
  const today = localTodayIso()
  return trip.days.find((d) => d.date >= today) ?? trip.days.at(-1)
}

function compareActivities(a: Activity, b: Activity) {
  // Pure chronological order: time-of-day ascending, untimed last.
  return (a.startTimeLocal ?? '99:99').localeCompare(b.startTimeLocal ?? '99:99')
}

function timeToMinutes(time?: string): number | undefined {
  const match = time?.match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return undefined
  return Number(match[1]) * 60 + Number(match[2])
}

function pickPrimaryActivity(day: TripDay | undefined, activities: Activity[]): Activity | undefined {
  if (activities.length === 0) return undefined
  if (day?.date !== localTodayIso()) return activities.find((a) => a.fixedCommitment) ?? activities[0]
  const now = new Date()
  const minutesNow = now.getHours() * 60 + now.getMinutes()
  const inProgress = activities.find((activity) => {
    const start = timeToMinutes(activity.startTimeLocal)
    if (start === undefined) return false
    const end = timeToMinutes(activity.endTimeLocal) ?? start + 90
    return minutesNow >= start && minutesNow <= end
  })
  if (inProgress) return inProgress
  return activities.find((activity) => {
    const start = timeToMinutes(activity.startTimeLocal)
    return start !== undefined && start > minutesNow
  }) ?? activities.at(-1)
}

function documentsForDay(trip: TripData, dayId?: string) {
  if (!dayId) return trip.attachments.filter((a) => a.requiredOffline)
  const ids = new Set<string>([dayId])
  trip.transports.filter((t) => t.dayId === dayId).forEach((t) => ids.add(t.id))
  trip.activities.filter((a) => a.dayId === dayId).forEach((a) => ids.add(a.id))
  trip.stays.filter((s) => s.dayIds.includes(dayId)).forEach((s) => ids.add(s.id))
  return trip.attachments.filter((a) => {
    if (a.entityId && ids.has(a.entityId)) return true
    if (a.dateHint && trip.days.find((d) => d.id === dayId)?.date === a.dateHint) return true
    return a.requiredOffline && (a.entityType === 'day' || !a.entityType)
  })
}

export function Today({ trip }: { trip: TripData }) {
  const { openExploreForDay, selectEntity, session, setActiveTab, setSupportView, syncQueue, syncStatus } = useTripStore()
  const day = useMemo(() => getRelevantDay(trip), [trip])
  const dayIndex = day ? trip.days.findIndex((d) => d.id === day.id) + 1 : 0
  const activities = useMemo(
    () => (day ? trip.activities.filter((a) => a.dayId === day.id).sort(compareActivities) : []),
    [trip, day],
  )
  const transports = trip.transports.filter((t) => t.dayId === day?.id)
  const stay = trip.stays.find((s) => s.id === day?.sleepStayId)
  const isToday = day?.date === localTodayIso()
  const happeningNow = pickPrimaryActivity(day, activities)
  const upNext = activities.find((a) => a.id !== happeningNow?.id && (a.startTimeLocal ?? '99:99') > (happeningNow?.startTimeLocal ?? '00:00'))
    ?? activities.find((a) => a.id !== happeningNow?.id)
  const todayDocs = documentsForDay(trip, day?.id).slice(0, 4)
  const queuedEdits = syncQueue.filter((q) => q.status === 'queued').length
  const visibleIssues = filterSuppressedIssues(trip.issues)

  return (
    <div className="max-w-4xl mx-auto p-4 lg:p-8">
      {day && (
        <DayHero
          day={day}
          dayIndex={dayIndex}
          totalDays={trip.days.length}
          isToday={isToday}
        />
      )}

      {trip.days.length === 0 && (
        <Section icon="🛬" title="Set up your trip" stagger="stagger-1">
          <div className="rounded-2xl bg-card border border-border p-5">
            <h3 className="font-display font-semibold text-lg text-foreground mb-1">No sourced itinerary rows are loaded yet</h3>
            <p className="text-sm text-muted-foreground mb-4">
              The app stays blank until it syncs the private structured App_* tabs or you import reviewed PDFs. It will not invent flights, hotels, activities, or recommendations.
            </p>
            <button
              onClick={() => setSupportView('source-manager')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
            >
              Open Source Manager
            </button>
          </div>
        </Section>
      )}

      {transports.length > 0 && (
        <Section icon="✈️" title="Travel" label={`${transports.length} item${transports.length === 1 ? '' : 's'}`} stagger="stagger-1">
          <div className="space-y-3">
            {transports.map((t) => (
              <TransportInlineRow key={t.id} transport={t} onOpen={() => selectEntity('transport', t.id)} />
            ))}
          </div>
        </Section>
      )}

      {happeningNow && (
        <Section icon="✨" title={isToday ? 'Happening Now' : 'First Up'} stagger="stagger-2">
          <HappeningNowCard activity={happeningNow} trip={trip} live={isToday} />
        </Section>
      )}

      {upNext && (
        <Section icon="🎯" title="Up Next" stagger="stagger-3">
          <UpNextCard activity={upNext} trip={trip} />
        </Section>
      )}

      {stay && (
        <Section icon="🏨" title="Tonight" stagger="stagger-4">
          <TonightStayCard stay={stay} trip={trip} />
        </Section>
      )}

      {todayDocs.length > 0 && (
        <Section icon="📋" title="Today's Documents" count={todayDocs.length} stagger="stagger-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {todayDocs.map((doc) => (
              <DocumentTile key={doc.id} attachment={doc} onOpen={() => selectEntity('attachment', doc.id)} />
            ))}
          </div>
        </Section>
      )}

      <Section icon="⚡" title="Quick Actions" stagger="stagger-5">
        <div className="grid grid-cols-2 gap-3">
          {day && <QuickActionTile icon={<Star className="w-5 h-5" />} label="Explore Nearby" onClick={() => openExploreForDay(day.id)} />}
          <QuickActionTile icon={<ListChecks className="w-5 h-5" />} label="Full Itinerary" onClick={() => setActiveTab('itinerary')} />
          <QuickActionTile icon={<MapIcon className="w-5 h-5" />} label="Open Maps" onClick={() => setActiveTab('map')} />
          <QuickActionTile icon={<Ticket className="w-5 h-5" />} label="Open Binder" onClick={() => setActiveTab('binder')} />
          <QuickActionTile
            icon={session ? <RefreshCw className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            label={session ? 'Sync Sheet' : 'Your trip'}
            onClick={() => setSupportView('source-manager')}
          />
        </div>
      </Section>

      {session && queuedEdits > 0 && (
        <Section icon="🔄" title="Sync" stagger="stagger-5">
          <div className="rounded-2xl bg-card border border-border p-4 text-sm text-muted-foreground">
            {syncStatus.replaceAll('_', ' ')} · {queuedEdits} queued edit{queuedEdits === 1 ? '' : 's'}
          </div>
        </Section>
      )}

      {visibleIssues.length > 0 && (
        <Section icon="⚠️" title={`${visibleIssues.length} data note${visibleIssues.length === 1 ? '' : 's'}`} stagger="stagger-5">
          <button
            onClick={() => setSupportView('data-quality')}
            className="w-full text-left rounded-2xl bg-card border border-border p-4 hover:border-primary/40 transition-colors"
          >
            <p className="text-sm text-muted-foreground">
              Not blocking trip usage. Tap to review.
            </p>
          </button>
        </Section>
      )}
    </div>
  )
}

function Section({
  icon,
  title,
  count,
  label,
  stagger,
  children,
}: {
  icon: string
  title: string
  count?: number
  label?: string
  stagger?: string
  children: React.ReactNode
}) {
  return (
    <section className={cn('mb-8 animate-fade-in-up', stagger)}>
      <div className="flex items-center gap-2 mb-4">
        <span className="text-xl">{icon}</span>
        <h2 className="text-lg font-display font-semibold">{title}</h2>
        {typeof count === 'number' && (
          <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary text-xs font-medium">{count}</span>
        )}
        {label && <span className="text-xs text-muted-foreground font-medium">{label}</span>}
        <div className="flex-1 h-px bg-border" />
      </div>
      {children}
    </section>
  )
}

function daysUntil(date: string): number {
  const start = new Date(`${localTodayIso()}T12:00:00`).getTime()
  const end = new Date(`${date}T12:00:00`).getTime()
  return Math.round((end - start) / 86_400_000)
}

function DayHero({ day, dayIndex, totalDays, isToday }: { day: TripDay; dayIndex: number; totalDays: number; isToday: boolean }) {
  const flag = countryFlag(day.country)
  const dateLabel = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date(`${day.date}T12:00:00`))
  const away = daysUntil(day.date)
  const ordinal = dayIndex <= 0
    ? `${totalDays}-day trip`
    : away > 0
      ? dayIndex === 1
        ? `Your ${totalDays}-day trip starts ${away === 1 ? 'tomorrow' : `in ${away} days`}`
        : `Day ${dayIndex}, ${away === 1 ? 'tomorrow' : `in ${away} days`}`
      : away < 0
        ? `Day ${dayIndex} of ${totalDays} · trip finished`
        : `Day ${dayIndex} of your adventure`

  const [weather, setWeather] = useState<WeatherSnapshot | null>(null)
  const [weatherLoading, setWeatherLoading] = useState(false)
  useEffect(() => {
    let cancelled = false
    // The weather is current conditions, so it only shows on the day itself.
    if (!day.city || !isToday) {
      setWeather(null)
      setWeatherLoading(false)
      return
    }
    setWeatherLoading(true)
    void fetchWeatherForCity(day.city, day.country)
      .then((snap) => {
        if (!cancelled) setWeather(snap)
      })
      .catch(() => {
        if (!cancelled) setWeather(null)
      })
      .finally(() => {
        if (!cancelled) setWeatherLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [day.city, day.country, isToday])

  const weatherLabel = weather
    ? `${weather.tempC}°C • ${weather.description}`
    : weatherLoading
      ? 'Loading weather…'
      : 'Weather unavailable'
  const weatherEmoji = weather?.emoji ?? '🌡️'

  return (
    <header className="mb-8 animate-fade-in-up">
      <div className="flex items-center gap-3 mb-2">
        {flag && <span className="text-4xl emoji-shadow" aria-hidden="true">{flag}</span>}
        <div>
          <p className="text-sm font-medium text-muted-foreground">{ordinal}</p>
          <h1 className="text-3xl lg:text-4xl font-display font-bold text-foreground">{day.city ?? 'Trip day'}</h1>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 mt-4">
        {isToday && (
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-fun-gold/20 to-fun-coral/20 border border-fun-gold/30">
            <span className="text-lg">{weatherEmoji}</span>
            <span className="text-sm font-medium">{weatherLabel}</span>
          </div>
        )}
        <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-muted">
          <span className="text-lg">📅</span>
          <span className="text-sm font-medium">{dateLabel}</span>
        </div>
      </div>
    </header>
  )
}

function HappeningNowCard({ activity, trip, live }: { activity: Activity; trip: TripData; live: boolean }) {
  const { selectEntity } = useTripStore()
  const day = trip.days.find((d) => d.id === activity.dayId)
  const directionsUrl = buildGoogleMapsDirectionsUrl({
    placeId: activity.placeId,
    address: activity.address,
    name: activity.locationName ?? activity.title,
    city: day?.city,
  })
  const ticket = activity.attachments
    .map((id) => trip.attachments.find((a) => a.id === id))
    .find((a): a is Attachment => Boolean(a))
  const timeRange = [activity.startTimeLocal, activity.endTimeLocal].filter(Boolean).join(' - ') || 'Unscheduled'
  const locationLine =
    activity.locationName ?? activity.address?.split('\n')[0] ?? day?.city ?? 'Location pending'
  const categoryLabel = friendlyCategory(activity.category)
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => selectEntity('activity', activity.id)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && selectEntity('activity', activity.id)}
      className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary/5 via-card to-accent/5 border-2 border-primary/20 p-6 cursor-pointer card-interactive group"
      aria-label={`Open ${activity.title} details`}
    >
      <div className="absolute top-4 right-4 opacity-20 pattern-dots w-20 h-20" />
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          {live && (
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-success/20 text-success text-sm font-medium mb-3">
              <span className="w-2 h-2 rounded-full bg-success animate-pulse" />
              Now
            </div>
          )}
          <h3 className="text-2xl font-display font-bold text-foreground mb-2 group-hover:text-primary transition-colors">
            {activity.title}
          </h3>
          <div className="flex flex-wrap items-center gap-4 text-muted-foreground mb-4">
            <div className="flex items-center gap-1.5">
              <Clock className="w-4 h-4" />
              <span className="text-sm">{timeRange}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4" />
              <span className="text-sm">{locationLine}</span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium bg-fun-purple/10">
              <span>{activityEmoji(activity)}</span>
              <span className="capitalize">{categoryLabel}</span>
            </span>
            {typeof activity.rating === 'number' && (
              <div className="flex items-center gap-1 text-fun-gold">
                <Star className="w-4 h-4 fill-current" />
                <span className="text-sm font-medium">{activity.rating.toFixed(1)}</span>
              </div>
            )}
          </div>
        </div>
        <div className="p-3 rounded-full bg-primary/10 group-hover:bg-primary/20 transition-colors">
          <ChevronRight className="w-5 h-5 text-primary" />
        </div>
      </div>
      <div className="flex gap-2 mt-6" onClick={(e) => e.stopPropagation()}>
        <button
          disabled={!directionsUrl}
          onClick={() => openExternal(directionsUrl)}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
        >
          <Navigation className="w-4 h-4" />
          Directions
        </button>
        {ticket && (
          <button
            disabled={!ticket.localPath}
            onClick={() => openAttachment(ticket)}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/80 transition-colors disabled:opacity-50"
          >
            {activity.category === 'lodging' ? <FileText className="w-4 h-4" /> : <Ticket className="w-4 h-4" />}
            {activityDocumentLabel(activity)}
          </button>
        )}
      </div>
    </div>
  )
}

function UpNextCard({ activity, trip }: { activity: Activity; trip: TripData }) {
  const { selectEntity } = useTripStore()
  const day = trip.days.find((d) => d.id === activity.dayId)
  const location =
    activity.locationName ?? day?.city ?? activity.address?.split('\n')[0] ?? 'Location needs review'
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => selectEntity('activity', activity.id)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && selectEntity('activity', activity.id)}
      className="flex items-center gap-4 p-4 rounded-2xl bg-card border border-border cursor-pointer card-interactive group"
    >
      <div className={cn('w-14 h-14 rounded-2xl flex items-center justify-center text-2xl shrink-0', categoryBgClass(activity))}>
        {activityEmoji(activity)}
      </div>
      <div className="flex-1 min-w-0">
        <h3 className="font-semibold text-foreground group-hover:text-primary transition-colors truncate">
          {activity.title}
        </h3>
        <div className="flex items-center gap-3 text-sm text-muted-foreground mt-1">
          {activity.startTimeLocal && (
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              {activity.startTimeLocal}
            </span>
          )}
          <span className="flex items-center gap-1 truncate">
            <MapPin className="w-3.5 h-3.5 shrink-0" />
            {location}
          </span>
        </div>
      </div>
      <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
    </div>
  )
}

function TonightStayCard({ stay, trip }: { stay: Stay; trip: TripData }) {
  const { selectEntity } = useTripStore()
  const directionsUrl = buildGoogleMapsDirectionsUrl({ address: stay.address, name: stay.name })
  const confirmation = stay.attachments
    .map((id) => trip.attachments.find((a) => a.id === id))
    .find((a): a is Attachment => Boolean(a))
  const cleanAddress = stay.address?.split('\n')[0]
  const imageUrl = resolveStayImage(stay, trip)
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => selectEntity('stay', stay.id)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && selectEntity('stay', stay.id)}
      className="overflow-hidden rounded-2xl bg-card border border-border cursor-pointer card-interactive group"
    >
      <div className="relative h-40 bg-muted overflow-hidden">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={stay.name}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-5xl bg-gradient-to-br from-fun-purple/20 to-accent/20">
            🏨
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
        <div className="absolute bottom-3 left-3 right-3">
          <h3 className="font-display font-bold text-white text-lg">{stay.name.split('\n')[0]}</h3>
        </div>
      </div>
      <div className="p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-muted-foreground min-w-0">
            <MapPin className="w-4 h-4 shrink-0" />
            <span className="truncate">{cleanAddress ?? 'Address pending'}</span>
          </div>
          {typeof stay.rating === 'number' && (
            <div className="flex items-center gap-1 text-fun-gold shrink-0">
              <Star className="w-4 h-4 fill-current" />
              <span className="text-sm font-medium">{stay.rating.toFixed(1)}</span>
            </div>
          )}
        </div>
        <div className="flex gap-2 mt-4" onClick={(e) => e.stopPropagation()}>
          <button
            disabled={!directionsUrl}
            onClick={() => openExternal(directionsUrl)}
            className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/80 transition-colors disabled:opacity-50"
          >
            <Navigation className="w-4 h-4" />
            Directions
          </button>
          <button
            disabled={!confirmation?.localPath}
            onClick={() => confirmation && openAttachment(confirmation)}
            className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/80 transition-colors disabled:opacity-50"
          >
            <FileText className="w-4 h-4" />
            Booking
          </button>
        </div>
      </div>
    </div>
  )
}

function TransportInlineRow({ transport, onOpen }: { transport: Transport; onOpen: () => void }) {
  const icon = transport.mode === 'flight' ? '✈️' : transport.mode === 'train' ? '🚆' : transport.mode === 'ferry' ? '⛴️' : transport.mode === 'bus' ? '🚌' : transport.mode === 'taxi' ? '🚕' : '🚗'
  const time = transport.departureTimeLocal ?? 'Time TBD'
  // Compose a short title (operator + number) and keep the route in the subtitle —
  // avoids the long "Operator · Number · A → B" string overflowing on mobile.
  const shortTitle = [transport.operator, transport.number].filter(Boolean).join(' · ') || transport.title
  const route =
    transport.departureName && transport.arrivalName
      ? `${transport.departureName} → ${transport.arrivalName}`
      : transport.title
  const timeSummary = [time, transport.durationLabel].filter(Boolean).join(' · ')
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen()}
      className="flex items-center gap-3 p-3 rounded-2xl bg-card border border-border cursor-pointer card-interactive group"
    >
      <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-xl shrink-0 bg-accent/10">
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <h3 className="font-semibold text-foreground group-hover:text-primary transition-colors leading-snug line-clamp-2">
          {shortTitle}
        </h3>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground mt-1">
          <span className="flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {timeSummary}
          </span>
          <span className="truncate">{route}</span>
        </div>
      </div>
      <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
    </div>
  )
}

function DocumentTile({ attachment, onOpen }: { attachment: Attachment; onOpen: () => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen()}
      className="flex items-center gap-3 p-4 rounded-xl bg-card border border-border cursor-pointer card-interactive group"
    >
      <span className="text-2xl">{attachmentEmoji(attachment)}</span>
      <div className="flex-1 min-w-0">
        <p className="font-medium text-foreground truncate group-hover:text-primary transition-colors">{attachment.displayName}</p>
        <p className="text-xs text-muted-foreground capitalize">{attachment.category ?? attachment.entityType ?? 'document'}</p>
      </div>
      <ExternalLink className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
    </div>
  )
}

function QuickActionTile({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl bg-card border border-border hover:border-primary/40 hover:bg-primary/5 transition-colors"
    >
      <span className="text-primary">{icon}</span>
      <span className="text-sm font-medium text-foreground">{label}</span>
    </button>
  )
}

export function TripHeader({
  title,
  subtitle,
  onOpenSettings,
  onBack,
}: {
  title: string
  subtitle: string
  onOpenSettings: () => void
  onBack?: () => void
}) {
  return (
    <header className="flex-shrink-0 bg-primary text-primary-foreground safe-area-top">
      <div className="flex items-center gap-2 px-3 py-3">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="w-12 h-12 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-primary-foreground transition-colors shrink-0"
          >
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-semibold leading-tight truncate">{title}</h1>
          <p className="text-xs opacity-80 truncate">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open settings"
          className="w-12 h-12 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center text-primary-foreground transition-colors shrink-0"
        >
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
      </div>
    </header>
  )
}
