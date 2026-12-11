import { useEffect, useState, type ReactNode } from 'react'
import {
  X,
  Clock,
  MapPin,
  Navigation,
  Ticket,
  FileText,
  Star,
  Plane,
  Train,
  Bus,
  Car,
  Ship,
  Hotel,
  Calendar as CalendarIcon,
  Phone,
  CreditCard,
  DoorOpen,
  Briefcase,
  ArmchairIcon,
  ExternalLink,
  StickyNote,
} from 'lucide-react'
import { useTripStore } from '../store/tripStore'
import { buildGoogleMapsDirectionsUrl } from '../services/directions'
import { openExternalLink } from '../services/externalLinks'
import { fetchPlaceEnrichment, buildReviewLinks, type PlaceEnrichment } from '../services/placeEnrich'
import { geocodePlace } from '../services/geocoding'
import { fetchDrivingRouteDetails } from '../services/routing'
import { openAttachment } from '../services/pdfOpen'
import type { Activity, Attachment, PlaceGuide, Recommendation, Stay, Transport, TripData, TripDay } from '../types'

function openExternal(url?: string | null) {
  void openExternalLink(url)
}

interface SelectedAny {
  type: 'day' | 'transport' | 'stay' | 'activity' | 'attachment' | 'placeGuide' | 'recommendation' | 'mapPlace'
  entity: unknown
}

interface MapPlaceSelection {
  activity: Activity
  label: string
  coordinates?: { latitude: number; longitude: number }
}

export function DetailSheet() {
  const { clearSelectedEntity, selectedEntityId, selectedEntityType, trip } = useTripStore()
  const selected = resolve(trip, selectedEntityType, selectedEntityId)

  useEffect(() => {
    if (!selected) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearSelectedEntity()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selected, clearSelectedEntity])

  if (!selected) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Detail"
      className="fixed inset-0 z-[2000] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm animate-fade-in-up safe-modal-backdrop"
      onClick={clearSelectedEntity}
    >
      <div
        className="relative w-full sm:max-w-lg safe-modal-card flex flex-col bg-card rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="absolute top-2.5 left-1/2 -translate-x-1/2 w-10 h-1.5 rounded-full bg-border sm:hidden" />
        <button
          type="button"
          onClick={clearSelectedEntity}
          aria-label="Close"
          className="absolute top-3 right-3 z-[2010] w-11 h-11 rounded-full bg-secondary text-foreground hover:bg-muted shadow-sm border border-border flex items-center justify-center transition-colors"
        >
          <X className="w-6 h-6" strokeWidth={2.4} />
        </button>
        <div className="overflow-y-auto px-5 pt-8 safe-modal-scroll sm:pt-7">
          <SelectedDetail selected={selected} trip={trip} />
        </div>
      </div>
    </div>
  )
}

export function resolveSelectedDetail(
  trip: TripData,
  type?: SelectedAny['type'] | null,
  id?: string | null,
): SelectedAny | null {
  return resolve(trip, type, id)
}

function resolve(trip: TripData, type?: SelectedAny['type'] | null, id?: string | null): SelectedAny | null {
  if (!type || !id) return null
  const find = <T extends { id: string }>(list: T[]) => list.find((x) => x.id === id)
  if (type === 'day') {
    const e = find(trip.days)
    return e ? { type, entity: e } : null
  }
  if (type === 'transport') {
    const e = find(trip.transports)
    return e ? { type, entity: e } : null
  }
  if (type === 'stay') {
    const e = find(trip.stays)
    return e ? { type, entity: e } : null
  }
  if (type === 'activity') {
    const e = find(trip.activities)
    return e ? { type, entity: e } : null
  }
  if (type === 'mapPlace') {
    const [activityId, encodedLabel, encodedPoint] = id.split('::')
    const activity = trip.activities.find((x) => x.id === activityId)
    if (!activity || !encodedLabel) return null
    const [latitude, longitude] = encodedPoint?.split(',').map(Number) ?? []
    return {
      type,
      entity: {
        activity,
        label: decodeURIComponent(encodedLabel),
        coordinates: Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : undefined,
      } satisfies MapPlaceSelection,
    }
  }
  if (type === 'attachment') {
    const e = find(trip.attachments)
    return e ? { type, entity: e } : null
  }
  if (type === 'placeGuide') {
    const e = find(trip.placeGuides)
    return e ? { type, entity: e } : null
  }
  if (type === 'recommendation') {
    const e = find(trip.recommendations)
    return e ? { type, entity: e } : null
  }
  return null
}

export function SelectedDetail({ selected, trip }: { selected: SelectedAny; trip: TripData }) {
  if (selected.type === 'activity') return <ActivityDetail activity={selected.entity as Activity} trip={trip} />
  if (selected.type === 'mapPlace') return <MapPlaceDetail selection={selected.entity as MapPlaceSelection} trip={trip} />
  if (selected.type === 'stay') return <StayDetail stay={selected.entity as Stay} trip={trip} />
  if (selected.type === 'transport') return <TransportDetail transport={selected.entity as Transport} trip={trip} />
  if (selected.type === 'day') return <DayDetail day={selected.entity as TripDay} trip={trip} />
  if (selected.type === 'attachment') return <AttachmentDetail attachment={selected.entity as Attachment} />
  if (selected.type === 'placeGuide') return <PlaceGuideDetail guide={selected.entity as PlaceGuide} trip={trip} />
  if (selected.type === 'recommendation') return <RecommendationDetail recommendation={selected.entity as Recommendation} trip={trip} />
  return null
}

function MapPlaceDetail({ selection, trip }: { selection: MapPlaceSelection; trip: TripData }) {
  const day = trip.days.find((d) => d.id === selection.activity.dayId)
  const placeActivity: Activity = {
    ...selection.activity,
    id: `map-place-${selection.activity.id}-${selection.label}`,
    title: selection.label,
    locationName: selection.label,
    address: undefined,
    placeId: undefined,
    costLabel: undefined,
    rating: undefined,
    imageUrl: undefined,
    description: undefined,
    descriptionSource: undefined,
    descriptionSourceUrl: undefined,
    googleMapsUrl: buildGoogleMapsDirectionsUrl({
      latLng: selection.coordinates ? `${selection.coordinates.latitude},${selection.coordinates.longitude}` : undefined,
      name: selection.label,
      city: day?.city,
    }) ?? undefined,
    yelpUrl: undefined,
    tripadvisorUrl: undefined,
    attachments: [],
    notes: `Mentioned in the itinerary${day ? ` for ${day.city} on ${day.date}` : ''}.`,
  }
  return <ActivityDetail activity={placeActivity} trip={trip} />
}

function CategoryPill({ children, tone = 'fun-purple' }: { children: ReactNode; tone?: string }) {
  const toneClass: Record<string, string> = {
    'fun-purple': 'bg-fun-purple/10',
    'fun-teal': 'bg-fun-teal/10',
    'fun-gold': 'bg-fun-gold/10',
    accent: 'bg-accent/10',
    primary: 'bg-primary/10',
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wide ${toneClass[tone] ?? toneClass['fun-purple']} text-foreground/80`}
    >
      {children}
    </span>
  )
}

function HeroImage({ src, alt }: { src?: string; alt: string }) {
  if (!src) return null
  return (
    <div className="relative -mx-5 -mt-8 sm:-mt-7 mb-5 h-48 overflow-hidden">
      <img src={src} alt={alt} className="w-full h-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-card/95 via-card/30 to-transparent" />
    </div>
  )
}

function InfoRow({
  icon,
  label,
  value,
}: {
  icon: ReactNode
  label: string
  value?: ReactNode
}) {
  if (!value && value !== 0) return null
  return (
    <div className="flex items-start gap-3 px-3 py-3 border-b border-border last:border-0">
      <span className="w-9 h-9 rounded-xl bg-secondary flex items-center justify-center text-muted-foreground shrink-0">
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-xs uppercase tracking-wide text-muted-foreground font-medium">{label}</p>
        <div className="text-sm font-medium text-foreground mt-0.5 break-words">{value}</div>
      </div>
    </div>
  )
}

function NotesSection({ text }: { text?: string }) {
  if (!text) return null
  return (
    <section className="mt-5">
      <div className="flex items-center gap-2 mb-2">
        <StickyNote className="w-4 h-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">Notes</h3>
      </div>
      <div className="rounded-2xl bg-muted/60 p-4 text-sm text-foreground/80 whitespace-pre-line">{text}</div>
    </section>
  )
}

function ActionRow({ children }: { children: ReactNode }) {
  return <div className="detail-action-row flex flex-wrap gap-2 mt-6">{children}</div>
}

function PrimaryAction({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: ReactNode
  label: string
  onClick?: () => void
  disabled?: boolean
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
    >
      {icon}
      {label}
    </button>
  )
}

function SecondaryAction({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: ReactNode
  label: string
  onClick?: () => void
  disabled?: boolean
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/80 transition-colors disabled:opacity-50"
    >
      {icon}
      {label}
    </button>
  )
}

function activityCategoryLabel(a: Activity) {
  return activityCategoryText(a.category)
}

function activityCategoryText(category: Activity['category']) {
  if (category === 'food') return 'Food'
  if (category === 'museum') return 'Museum'
  if (category === 'tour') return 'Tour'
  if (category === 'experience') return 'Experience'
  if (category === 'lodging') return 'Hotel'
  if (category === 'errand') return 'Errand'
  if (category === 'free_time') return 'Free time'
  if (category === 'sight') return 'Attraction'
  return 'Activity'
}

function activityCategoryEmoji(a: Activity) {
  if (a.category === 'food') return '🍽️'
  if (a.category === 'museum') return '🏛️'
  if (a.category === 'tour') return '🎟️'
  if (a.category === 'experience') return '✨'
  if (a.category === 'lodging') return '🏨'
  if (a.category === 'errand') return '📌'
  if (a.category === 'free_time') return '🧭'
  if (a.category === 'sight') return '📸'
  return '📍'
}

function activityDocumentLabel(activity: Activity) {
  if (activity.category === 'lodging') return 'Booking'
  return 'Ticket'
}

function transportDocumentLabel(transport: Transport) {
  if (transport.mode === 'flight') return 'Boarding pass'
  if (transport.mode === 'car') return 'Rental booking'
  if (transport.mode === 'train' || transport.mode === 'ferry' || transport.mode === 'bus') return 'Ticket'
  return 'Document'
}

function usePlaceEnrichment(name: string | undefined, city: string | undefined, category?: string) {
  const [enrichment, setEnrichment] = useState<PlaceEnrichment | null>(null)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    let cancelled = false
    if (!name) {
      setEnrichment(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setEnrichment(null)
    void fetchPlaceEnrichment(name, city, category)
      .then((data) => {
        if (!cancelled) setEnrichment(data)
      })
      .catch(() => {
        if (!cancelled) setEnrichment(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [name, city, category])
  return { enrichment, loading }
}

function EnrichmentSection({ enrichment, loading }: { enrichment: PlaceEnrichment | null; loading: boolean }) {
  if (loading)
    return (
      <p className="mt-4 text-sm text-muted-foreground italic">Loading public description…</p>
    )
  if (!enrichment?.description) return null
  return (
    <section className="mt-5">
      <h3 className="text-sm font-semibold text-foreground mb-2">About</h3>
      <p className="text-sm text-foreground/80 leading-relaxed">{enrichment.description}</p>
      {enrichment.sourceUrl && (
        <button
          onClick={() => openExternal(enrichment.sourceUrl)}
          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-primary transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          {enrichment.attribution ?? 'Source'} · {enrichment.license ?? 'see source'}
        </button>
      )}
    </section>
  )
}

function ReviewLinksRow({
  name,
  city,
  address,
  googleMapsUrl,
  yelpUrl,
  tripadvisorUrl,
}: {
  name: string
  city?: string
  address?: string
  googleMapsUrl?: string
  yelpUrl?: string
  tripadvisorUrl?: string
}) {
  const links = buildReviewLinks({ name, city, address, googleMapsUrl, yelpUrl, tripadvisorUrl })
  return (
    <section className="mt-5">
      <h3 className="text-sm font-semibold text-foreground mb-2">Reviews & more info</h3>
      <div className="flex flex-wrap gap-2">
        {links.map((link) => (
          <button
            key={link.label}
            onClick={() => openExternal(link.url)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-secondary text-secondary-foreground text-xs font-medium hover:bg-secondary/80 transition-colors"
          >
            <ExternalLink className="w-3 h-3" />
            {link.label}
          </button>
        ))}
      </div>
    </section>
  )
}

function formatDuration(seconds: number): string {
  const mins = Math.round(seconds / 60)
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

function formatDistanceKm(meters: number): string {
  const km = meters / 1000
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`
}

function useTravelTime(fromQuery?: string, toQuery?: string) {
  const [data, setData] = useState<{ durationSec: number; distanceMeters: number } | null>(null)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    let cancelled = false
    if (!fromQuery || !toQuery || fromQuery === toQuery) {
      setData(null)
      return
    }
    setLoading(true)
    ;(async () => {
      try {
        const [from, to] = await Promise.all([geocodePlace(fromQuery), geocodePlace(toQuery)])
        if (!from || !to) {
          if (!cancelled) setData(null)
          return
        }
        const details = await fetchDrivingRouteDetails(from, to)
        if (cancelled) return
        setData(details ? { durationSec: details.durationSec, distanceMeters: details.distanceMeters } : null)
      } catch {
        if (!cancelled) setData(null)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [fromQuery, toQuery])
  return { data, loading }
}

function ActivityDetail({ activity, trip }: { activity: Activity; trip: TripData }) {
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
  const lodgingStay = activity.category === 'lodging'
    ? trip.stays.find((stay) => stay.id === day?.sleepStayId) ??
      trip.stays.find((stay) => `${activity.locationName ?? ''} ${activity.title}`.toLowerCase().includes(stay.name.toLowerCase()))
    : undefined
  const lodgingConfirmation = lodgingStay?.attachments
    .map((id) => trip.attachments.find((a) => a.id === id))
    .find((a): a is Attachment => Boolean(a))
  const activityDocument = ticket ?? lodgingConfirmation
  const enrichName = activity.locationName ?? activity.title
  // Prefer prebuilt enrichment (LLM + Wikipedia, written into the workbook by
  // scripts/enrich-activities.mjs). Only hit the live fetcher when missing.
  const prebuilt: PlaceEnrichment | null = activity.description
    ? {
        title: enrichName,
        description: activity.description,
        imageUrl: activity.imageUrl,
        sourceUrl: activity.descriptionSourceUrl,
        attribution: activity.descriptionSource,
        license: activity.descriptionSource === 'Wikipedia' ? 'CC BY-SA 4.0' : undefined,
      }
    : null
  const live = usePlaceEnrichment(prebuilt ? undefined : enrichName, day?.city, activity.category)
  const enrichment = prebuilt ?? live.enrichment
  const loading = prebuilt ? false : live.loading
  const todayStay = day ? trip.stays.find((s) => s.id === day.sleepStayId) : undefined
  const fromQuery = todayStay?.address || todayStay?.name?.split('\n')[0]
  const toQuery = activity.address || activity.locationName
    ? `${activity.locationName ?? ''} ${activity.address ?? ''} ${day?.city ?? ''}`.trim()
    : undefined
  const { data: travel, loading: travelLoading } = useTravelTime(fromQuery, toQuery)
  const imageUrl =
    activity.imageUrl ??
    trip.placeGuides.find((g) => g.linkedEntityType === 'activity' && g.linkedEntityId === activity.id)?.imageUrl ??
    enrichment?.imageUrl
  const time = [activity.startTimeLocal, activity.endTimeLocal].filter(Boolean).join(' – ')
  const location = activity.locationName ?? activity.address?.split('\n')[0]
  return (
    <>
      <HeroImage src={imageUrl} alt={activity.title} />
      <div className="flex items-center gap-2 mb-3">
        <CategoryPill>
          <span>{activityCategoryEmoji(activity)}</span>
          {activityCategoryLabel(activity)}
        </CategoryPill>
        {typeof activity.rating === 'number' && (
          <span className="inline-flex items-center gap-1 text-fun-gold text-xs font-semibold">
            <Star className="w-3.5 h-3.5 fill-current" />
            {activity.rating.toFixed(1)}
          </span>
        )}
        {activity.fixedCommitment && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success/15 text-success text-xs font-semibold">
            Booked
          </span>
        )}
      </div>
      <h2 className="text-2xl font-display font-bold text-foreground leading-tight mb-4">{activity.title}</h2>
      <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border bg-card">
        <InfoRow icon={<Clock className="w-4 h-4" />} label="Time" value={time || 'Unscheduled'} />
        <InfoRow icon={<MapPin className="w-4 h-4" />} label="Location" value={location ?? day?.city ?? '—'} />
        <InfoRow
          icon={<Navigation className="w-4 h-4" />}
          label="Travel time"
          value={
            travelLoading
              ? 'Computing…'
              : travel
                ? `${formatDuration(travel.durationSec)} drive · ${formatDistanceKm(travel.distanceMeters)} from ${todayStay?.name?.split('\n')[0] ?? 'hotel'}`
                : fromQuery && toQuery
                  ? 'Tap Directions for live travel time'
                  : '—'
          }
        />
        <InfoRow
          icon={<CreditCard className="w-4 h-4" />}
          label="Cost"
          value={activity.costLabel ?? (activity.paidState === 'paid' ? 'Paid' : activity.paidState === 'included' ? 'Included' : '—')}
        />
        <InfoRow
          icon={<CalendarIcon className="w-4 h-4" />}
          label="Booking"
          value={activity.category === 'lodging' ? 'Hotel booking' : activity.bookingState.replaceAll('_', ' ')}
        />
      </div>
      <EnrichmentSection enrichment={enrichment} loading={loading} />
      <NotesSection text={activity.notes ?? activity.rawText} />
      {activity.category !== 'lodging' && (
        <ReviewLinksRow
          name={enrichName}
          city={day?.city}
          address={activity.address}
          googleMapsUrl={activity.googleMapsUrl}
          yelpUrl={activity.yelpUrl}
          tripadvisorUrl={activity.tripadvisorUrl}
        />
      )}
      <ActionRow>
        <PrimaryAction
          icon={<Navigation className="w-4 h-4" />}
          label="Directions"
          disabled={!directionsUrl}
          onClick={() => openExternal(directionsUrl)}
        />
        {activityDocument && (
          <SecondaryAction
            icon={activity.category === 'lodging' ? <FileText className="w-4 h-4" /> : <Ticket className="w-4 h-4" />}
            label={activityDocumentLabel(activity)}
            disabled={!activityDocument.localPath}
            onClick={() => openAttachment(activityDocument)}
          />
        )}
      </ActionRow>
    </>
  )
}

function StayDetail({ stay, trip }: { stay: Stay; trip: TripData }) {
  const directionsUrl = buildGoogleMapsDirectionsUrl({ address: stay.address, name: stay.name })
  const confirmation = stay.attachments
    .map((id) => trip.attachments.find((a) => a.id === id))
    .find((a): a is Attachment => Boolean(a))
  const cleanName = stay.name.split('\n')[0]
  const address = stay.address?.split('\n')[0]
  const dayCity = trip.days.find((d) => stay.dayIds.includes(d.id))?.city
  const { enrichment, loading } = usePlaceEnrichment(cleanName, dayCity, 'lodging')
  const imageUrl =
    stay.imageUrl ??
    trip.placeGuides.find((g) => g.linkedEntityType === 'stay' && g.linkedEntityId === stay.id)?.imageUrl ??
    enrichment?.imageUrl
  return (
    <>
      <HeroImage src={imageUrl} alt={cleanName} />
      <div className="flex items-center gap-2 mb-3">
        <CategoryPill tone="fun-teal">
          <Hotel className="w-3.5 h-3.5" />
          Hotel
        </CategoryPill>
        {typeof stay.rating === 'number' && (
          <span className="inline-flex items-center gap-1 text-fun-gold text-xs font-semibold">
            <Star className="w-3.5 h-3.5 fill-current" />
            {stay.rating.toFixed(1)}
          </span>
        )}
      </div>
      <h2 className="text-2xl font-display font-bold text-foreground leading-tight mb-4">{cleanName}</h2>
      <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border bg-card">
        <InfoRow icon={<MapPin className="w-4 h-4" />} label="Address" value={address ?? 'Address pending'} />
        <InfoRow icon={<CalendarIcon className="w-4 h-4" />} label="Check-in" value={stay.checkIn} />
        <InfoRow icon={<CalendarIcon className="w-4 h-4" />} label="Check-out" value={stay.checkOut} />
        <InfoRow icon={<Phone className="w-4 h-4" />} label="Contact" value={stay.contact} />
        <InfoRow icon={<Ticket className="w-4 h-4" />} label="Booking" value={confirmation?.displayName} />
      </div>
      <EnrichmentSection enrichment={enrichment} loading={loading} />
      <NotesSection text={stay.notes} />
      <ReviewLinksRow
        name={cleanName}
        city={dayCity}
        address={stay.address}
        googleMapsUrl={stay.googleMapsUrl}
        yelpUrl={stay.yelpUrl}
        tripadvisorUrl={stay.tripadvisorUrl}
      />
      <ActionRow>
        <PrimaryAction
          icon={<Navigation className="w-4 h-4" />}
          label="Directions"
          disabled={!directionsUrl}
          onClick={() => openExternal(directionsUrl)}
        />
        {confirmation && (
          <SecondaryAction
            icon={<FileText className="w-4 h-4" />}
            label="Booking"
            disabled={!confirmation.localPath}
            onClick={() => openAttachment(confirmation)}
          />
        )}
        {stay.bookingUrl && (
          <SecondaryAction
            icon={<ExternalLink className="w-4 h-4" />}
            label="Booking"
            onClick={() => openExternal(stay.bookingUrl)}
          />
        )}
      </ActionRow>
    </>
  )
}

function transportIcon(mode: Transport['mode']) {
  if (mode === 'flight') return <Plane className="w-3.5 h-3.5" />
  if (mode === 'train') return <Train className="w-3.5 h-3.5" />
  if (mode === 'bus') return <Bus className="w-3.5 h-3.5" />
  if (mode === 'ferry') return <Ship className="w-3.5 h-3.5" />
  return <Car className="w-3.5 h-3.5" />
}

function transportLabel(mode: Transport['mode']) {
  if (mode === 'flight') return 'Flight'
  if (mode === 'train') return 'Train'
  if (mode === 'bus') return 'Bus'
  if (mode === 'ferry') return 'Ferry'
  if (mode === 'taxi') return 'Taxi'
  if (mode === 'metro') return 'Metro'
  if (mode === 'tram') return 'Tram'
  if (mode === 'car') return 'Car'
  return 'Transport'
}

function TransportDetail({ transport, trip }: { transport: Transport; trip: TripData }) {
  const confirmation = transport.attachments
    .map((id) => trip.attachments.find((a) => a.id === id))
    .find((a): a is Attachment => Boolean(a))
  const flightLike = transport.mode === 'flight'
  const departureLine = [transport.departureName, transport.departureIata && `(${transport.departureIata})`]
    .filter(Boolean)
    .join(' ')
  const arrivalLine = [transport.arrivalName, transport.arrivalIata && `(${transport.arrivalIata})`]
    .filter(Boolean)
    .join(' ')
  return (
    <>
      <div className="flex items-center gap-2 mb-3 flex-wrap min-w-0">
        <CategoryPill tone="accent">
          <span className="whitespace-nowrap inline-flex items-center gap-1.5">
            {transportIcon(transport.mode)}
            {transportLabel(transport.mode)}
          </span>
        </CategoryPill>
        {transport.operator && (
          <span className="text-xs font-medium text-muted-foreground min-w-0 truncate max-w-[16rem]">
            {transport.operator}
          </span>
        )}
        {transport.number && (
          <span className="text-xs font-semibold text-foreground bg-muted px-2 py-0.5 rounded-md whitespace-nowrap">
            {transport.number}
          </span>
        )}
      </div>
      <h2 className="text-2xl font-display font-bold text-foreground leading-tight mb-4">{transport.title}</h2>
      <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border bg-card">
        <InfoRow
          icon={<Clock className="w-4 h-4" />}
          label="Departs"
          value={
            transport.departureTimeLocal || departureLine
              ? `${transport.departureTimeLocal ?? ''}${transport.departureTimeLocal && departureLine ? ' • ' : ''}${departureLine}`
              : undefined
          }
        />
        <InfoRow
          icon={<Clock className="w-4 h-4" />}
          label="Arrives"
          value={
            transport.arrivalTimeLocal || arrivalLine
              ? `${transport.arrivalTimeLocal ?? ''}${transport.arrivalTimeLocal && arrivalLine ? ' • ' : ''}${arrivalLine}`
              : undefined
          }
        />
        <InfoRow icon={<Clock className="w-4 h-4" />} label="Travel time" value={transport.durationLabel} />
        {flightLike && (
          <>
            <InfoRow
              icon={<MapPin className="w-4 h-4" />}
              label="Departure terminal"
              value={
                transport.departureTerminal
                  ? `${transport.departureIata ?? transport.departureName ?? ''} ${transport.departureTerminal}`.trim()
                  : undefined
              }
            />
            <InfoRow
              icon={<MapPin className="w-4 h-4" />}
              label="Arrival terminal"
              value={
                transport.arrivalTerminal
                  ? `${transport.arrivalIata ?? transport.arrivalName ?? ''} ${transport.arrivalTerminal}`.trim()
                  : undefined
              }
            />
            <InfoRow
              icon={<DoorOpen className="w-4 h-4" />}
              label="Gate"
              value={transport.departureGate ?? transport.arrivalGate}
            />
          </>
        )}
        {/* Seat / Coach / Cabin apply to flights, trains, ferries, buses — anywhere a reservation has a seat. */}
        <InfoRow icon={<ArmchairIcon className="w-4 h-4" />} label={flightLike ? 'Seat' : 'Coach / Seat'} value={
          [transport.coach ? `Coach ${transport.coach}` : null, transport.seat ? (flightLike ? transport.seat : `Seat ${transport.seat}`) : null]
            .filter(Boolean)
            .join(' · ') || undefined
        } />
        {transport.cabin && (
          <InfoRow icon={<Briefcase className="w-4 h-4" />} label="Class" value={transport.cabin} />
        )}
        {flightLike && (
          <>
            <InfoRow
              icon={<Briefcase className="w-4 h-4" />}
              label="Personal item"
              value={transport.personalItemAllowance}
            />
            <InfoRow
              icon={<Briefcase className="w-4 h-4" />}
              label="Cabin bag"
              value={transport.cabinBagAllowance}
            />
            <InfoRow
              icon={<Briefcase className="w-4 h-4" />}
              label="Checked bag"
              value={transport.checkedBagAllowance}
            />
            {!transport.personalItemAllowance &&
              !transport.cabinBagAllowance &&
              !transport.checkedBagAllowance && (
                <InfoRow
                  icon={<Briefcase className="w-4 h-4" />}
                  label="Baggage"
                  value={transport.baggageAllowance}
                />
              )}
          </>
        )}
        <InfoRow icon={<Ticket className="w-4 h-4" />} label="Confirmation" value={transport.confirmation} />
      </div>
      {transport.baggageSourceNote && (
        <p className="text-[11px] text-muted-foreground mt-2 leading-snug">{transport.baggageSourceNote}</p>
      )}
      <NotesSection text={transport.notes} />
      <ActionRow>
        {transport.statusLinks[0] && (
          <PrimaryAction
            icon={<ExternalLink className="w-4 h-4" />}
            label={transport.statusLinks[0].label}
            onClick={() => openExternal(transport.statusLinks[0].url)}
          />
        )}
        {confirmation && (
          <SecondaryAction
            icon={<FileText className="w-4 h-4" />}
            label={transportDocumentLabel(transport)}
            disabled={!confirmation.localPath}
            onClick={() => openAttachment(confirmation)}
          />
        )}
      </ActionRow>
    </>
  )
}

function PlaceGuideDetail({ guide, trip }: { guide: PlaceGuide; trip: TripData }) {
  const linkedDay = guide.linkedEntityType === 'activity'
    ? trip.days.find((day) => day.id === trip.activities.find((activity) => activity.id === guide.linkedEntityId)?.dayId)
    : undefined
  const linkedStay = guide.linkedEntityType === 'stay'
    ? trip.stays.find((stay) => stay.id === guide.linkedEntityId)
    : undefined
  return (
    <>
      <HeroImage src={guide.imageUrl} alt={guide.title} />
      <div className="flex items-center gap-2 mb-3">
        <CategoryPill tone="accent">
          <MapPin className="w-3.5 h-3.5" />
          Guide
        </CategoryPill>
        <span className="text-xs font-medium text-muted-foreground capitalize">
          {guide.itineraryState.replaceAll('_', ' ')}
        </span>
      </div>
      <h2 className="text-2xl font-display font-bold text-foreground leading-tight mb-4">{guide.title}</h2>
      {guide.description && <p className="text-sm text-foreground/80 leading-relaxed mb-5 whitespace-pre-line">{guide.description}</p>}
      <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border bg-card">
        <InfoRow icon={<MapPin className="w-4 h-4" />} label="Linked to" value={guide.linkedEntityType.replaceAll('_', ' ')} />
        <InfoRow icon={<CalendarIcon className="w-4 h-4" />} label="Trip context" value={linkedDay?.city ?? linkedStay?.address?.split('\n')[0]} />
        <InfoRow icon={<FileText className="w-4 h-4" />} label="Offline cache" value={guide.offlineCacheStatus.replaceAll('_', ' ')} />
      </div>
    </>
  )
}

function RecommendationDetail({ recommendation, trip }: { recommendation: Recommendation; trip: TripData }) {
  const { saveRecommendation, hideRecommendation, selectEntity } = useTripStore()
  const savedActivity = recommendation.savedActivityId
    ? trip.activities.find((activity) => activity.id === recommendation.savedActivityId)
    : undefined
  const { enrichment, loading } = usePlaceEnrichment(recommendation.title, recommendation.city, recommendation.category)
  const directionsUrl = buildGoogleMapsDirectionsUrl({ name: recommendation.title, city: recommendation.city })
  return (
    <>
      <HeroImage src={enrichment?.imageUrl} alt={recommendation.title} />
      <div className="flex items-center gap-2 mb-3">
        <CategoryPill tone={recommendation.category === 'food' ? 'fun-gold' : 'fun-purple'}>
          <span>{recommendation.category === 'food' ? '🍽️' : '📍'}</span>
          Recommendation
        </CategoryPill>
        <span className="text-xs font-medium text-muted-foreground capitalize">
          {recommendation.status.replaceAll('_', ' ')}
        </span>
      </div>
      <h2 className="text-2xl font-display font-bold text-foreground leading-tight mb-4">{recommendation.title}</h2>
      <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border bg-card">
        <InfoRow icon={<MapPin className="w-4 h-4" />} label="City" value={recommendation.city ?? 'Needs review'} />
        <InfoRow icon={<Star className="w-4 h-4" />} label="Category" value={activityCategoryText(recommendation.category)} />
        <InfoRow icon={<CalendarIcon className="w-4 h-4" />} label="Saved activity" value={savedActivity?.title} />
      </div>
      <EnrichmentSection enrichment={enrichment} loading={loading} />
      <ReviewLinksRow name={recommendation.title} city={recommendation.city} />
      <ActionRow>
        <PrimaryAction
          icon={<Navigation className="w-4 h-4" />}
          label="Directions"
          disabled={!directionsUrl}
          onClick={() => openExternal(directionsUrl)}
        />
        {savedActivity ? (
          <SecondaryAction
            icon={<CalendarIcon className="w-4 h-4" />}
            label="Open saved activity"
            onClick={() => selectEntity('activity', savedActivity.id)}
          />
        ) : (
          <SecondaryAction
            icon={<Star className="w-4 h-4" />}
            label="Save"
            onClick={() => saveRecommendation(recommendation.id)}
          />
        )}
        <SecondaryAction
          icon={<X className="w-4 h-4" />}
          label="Hide"
          onClick={() => hideRecommendation(recommendation.id)}
        />
      </ActionRow>
    </>
  )
}

function DayDetail({ day, trip }: { day: TripDay; trip: TripData }) {
  const { selectEntity } = useTripStore()
  const dateLabel = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${day.date}T12:00:00`))
  const stay = trip.stays.find((s) => s.id === day.sleepStayId)
  const activities = trip.activities.filter((a) => a.dayId === day.id)
  const transports = trip.transports.filter((t) => t.dayId === day.id)

  type AgendaItem = {
    id: string
    sort: string
    start?: string
    end?: string
    allDay: boolean
    kind: 'transport' | 'stay' | 'activity'
    title: string
    subtitle?: string
    onOpen: () => void
    dotClass: string
  }

  const items: AgendaItem[] = [
    ...transports.map<AgendaItem>((t) => ({
      id: `t_${t.id}`,
      sort: t.departureTimeLocal ?? '99:99',
      start: t.departureTimeLocal,
      end: t.arrivalTimeLocal,
      allDay: !t.departureTimeLocal,
      kind: 'transport',
      title: t.title,
      subtitle: [t.departureName, t.arrivalName].filter(Boolean).join(' → ') || undefined,
      onOpen: () => selectEntity('transport', t.id),
      dotClass: 'bg-fun-purple',
    })),
    ...activities.map<AgendaItem>((a) => ({
      id: `a_${a.id}`,
      sort: a.startTimeLocal ?? '99:99',
      start: a.startTimeLocal,
      end: a.endTimeLocal,
      allDay: !a.startTimeLocal,
      kind: 'activity',
      title: a.title,
      subtitle: a.locationName && a.locationName.toLowerCase() !== a.title.toLowerCase()
        ? a.locationName
        : undefined,
      onOpen: () => selectEntity('activity', a.id),
      dotClass: a.fixedCommitment ? 'bg-fun-gold' : 'bg-primary',
    })),
  ]

  if (stay) {
    items.push({
      id: `s_${stay.id}`,
      sort: '00:00',
      allDay: true,
      kind: 'stay',
      title: `Stay: ${stay.name.split('\n')[0]}`,
      subtitle: stay.address,
      onOpen: () => selectEntity('stay', stay.id),
      dotClass: 'bg-accent',
    })
  }

  // All-day items first, then by start time
  items.sort((a, b) => {
    if (a.allDay && !b.allDay) return -1
    if (!a.allDay && b.allDay) return 1
    return a.sort.localeCompare(b.sort)
  })

  const fmtTime = (item: AgendaItem) => {
    if (item.allDay) return 'All day'
    if (item.start && item.end && item.start !== item.end) return `${item.start} – ${item.end}`
    return item.start ?? ''
  }

  return (
    <>
      <div className="flex items-center gap-2 mb-3">
        <CategoryPill tone="primary">
          <CalendarIcon className="w-3.5 h-3.5" />
          Day
        </CategoryPill>
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {day.dayMode}
        </span>
      </div>
      <h2 className="text-2xl font-display font-bold text-foreground leading-tight mb-1">
        {day.city ?? 'Trip day'}
      </h2>
      <p className="text-sm text-muted-foreground mb-4">
        {dateLabel}
        {day.country ? ` · ${day.country}` : ''}
      </p>

      {/* Color legend for the dots used below */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground mb-2">
        <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-accent" />Stay</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-fun-purple" />Transport</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-fun-gold" />Booked / locked</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-primary" />Flexible activity</span>
      </div>

      {/* Google-Calendar style agenda */}
      <section className="mb-4">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground italic px-1">No items scheduled.</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border overflow-hidden bg-card">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={item.onOpen}
                  className="w-full text-left grid grid-cols-[88px_12px_1fr] sm:grid-cols-[100px_14px_1fr] items-start gap-2 px-3 py-2.5 hover:bg-secondary/50 transition-colors"
                >
                  <span className="text-xs sm:text-[13px] font-medium text-muted-foreground leading-snug pt-0.5 tabular-nums">
                    {fmtTime(item)}
                  </span>
                  <span className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${item.dotClass}`} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-foreground leading-snug">
                      {item.title}
                    </span>
                    {item.subtitle && (
                      <span className="block text-xs text-muted-foreground truncate mt-0.5">{item.subtitle}</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Metadata strip */}
      <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border bg-card">
        <InfoRow icon={<MapPin className="w-4 h-4" />} label="Country" value={day.country} />
        <InfoRow icon={<Clock className="w-4 h-4" />} label="Timezone" value={day.timezone} />
      </div>
    </>
  )
}

function AttachmentDetail({ attachment }: { attachment: Attachment }) {
  return (
    <>
      <div className="flex items-center gap-2 mb-3">
        <CategoryPill tone="fun-gold">
          <FileText className="w-3.5 h-3.5" />
          {attachment.category ?? attachment.entityType ?? 'Document'}
        </CategoryPill>
      </div>
      <h2 className="text-2xl font-display font-bold text-foreground leading-tight mb-4">{attachment.displayName}</h2>
      <div className="rounded-2xl border border-border overflow-hidden divide-y divide-border bg-card">
        <InfoRow icon={<FileText className="w-4 h-4" />} label="Filename" value={attachment.filename} />
        <InfoRow
          icon={<MapPin className="w-4 h-4" />}
          label="Status"
          value={attachment.offlineStatus.replaceAll('_', ' ')}
        />
      </div>
      <ActionRow>
        <PrimaryAction
          icon={<ExternalLink className="w-4 h-4" />}
          label="Open document"
          disabled={!attachment.localPath}
          onClick={() => openAttachment(attachment)}
        />
      </ActionRow>
    </>
  )
}
