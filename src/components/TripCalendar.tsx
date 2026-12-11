import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Plane, Hotel, MapPin } from 'lucide-react'
import { useTripStore } from '../store/tripStore'
import type { TripData, TripDay } from '../types'
import { cn } from '../lib/cn'

interface CalendarCell {
  date: Date
  iso: string
  inMonth: boolean
  isToday: boolean
  day?: TripDay
  fixedCount: number
  hasTransport: boolean
  hasStay: boolean
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function pad(n: number) {
  return String(n).padStart(2, '0')
}

function toIso(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function clampToTripRange(date: Date, first: Date, last: Date) {
  if (date < first) return first
  if (date > last) return last
  return date
}

export function TripCalendar({ trip }: { trip: TripData }) {
  const { selectEntity } = useTripStore()
  const sortedDays = useMemo(() => trip.days.slice().sort((a, b) => a.date.localeCompare(b.date)), [trip.days])
  const tripFirstDate = sortedDays[0] ? new Date(`${sortedDays[0].date}T12:00:00`) : null
  const tripLastDate = sortedDays.length ? new Date(`${sortedDays[sortedDays.length - 1].date}T12:00:00`) : null

  const [cursor, setCursor] = useState<Date>(() => {
    if (!tripFirstDate) return startOfMonth(new Date())
    const today = new Date()
    const inTrip = tripFirstDate <= today && tripLastDate && today <= tripLastDate
    return startOfMonth(inTrip ? today : tripFirstDate)
  })

  const today = new Date()

  const cells = useMemo<CalendarCell[]>(() => {
    const monthStart = startOfMonth(cursor)
    const gridStart = new Date(monthStart)
    gridStart.setDate(monthStart.getDate() - monthStart.getDay())

    const rows = 6
    const total = rows * 7
    const out: CalendarCell[] = []
    for (let i = 0; i < total; i++) {
      const date = new Date(gridStart)
      date.setDate(gridStart.getDate() + i)
      const iso = toIso(date)
      const day = trip.days.find((d) => d.date === iso)
      const activities = day ? trip.activities.filter((a) => a.dayId === day.id) : []
      const fixedCount = activities.filter((a) => a.fixedCommitment).length
      const hasTransport = day ? trip.transports.some((t) => t.dayId === day.id) : false
      const hasStay = day ? trip.stays.some((s) => s.dayIds.includes(day.id)) : false
      out.push({
        date,
        iso,
        inMonth: date.getMonth() === cursor.getMonth(),
        isToday: isSameDay(date, today),
        day,
        fixedCount,
        hasTransport,
        hasStay,
      })
    }
    return out
  }, [cursor, trip])

  const canPrev = !!tripFirstDate && startOfMonth(cursor) > startOfMonth(tripFirstDate)
  const canNext = !!tripLastDate && startOfMonth(cursor) < startOfMonth(tripLastDate)

  const goPrev = () => {
    const prev = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1)
    if (tripFirstDate && tripLastDate) {
      setCursor(startOfMonth(clampToTripRange(prev, tripFirstDate, tripLastDate)))
    } else {
      setCursor(prev)
    }
  }
  const goNext = () => {
    const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
    if (tripFirstDate && tripLastDate) {
      setCursor(startOfMonth(clampToTripRange(next, tripFirstDate, tripLastDate)))
    } else {
      setCursor(next)
    }
  }

  const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(cursor)

  return (
    <div className="p-4 lg:p-8 max-w-4xl mx-auto">
      <header className="mb-6">
        <h1 className="text-2xl lg:text-3xl font-display font-bold text-foreground">Trip calendar</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Where you are, where you sleep, and what's fixed. Tap a day to see its brief.
        </p>
      </header>

      <div className="rounded-2xl bg-card border border-border overflow-hidden shadow-sm">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <button
            type="button"
            onClick={goPrev}
            disabled={!canPrev}
            aria-label="Previous month"
            className="w-12 h-12 rounded-full bg-secondary hover:bg-secondary/80 flex items-center justify-center text-foreground disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronLeft className="w-6 h-6" strokeWidth={2.4} />
          </button>
          <h2 className="text-lg font-display font-semibold text-foreground">{monthLabel}</h2>
          <button
            type="button"
            onClick={goNext}
            disabled={!canNext}
            aria-label="Next month"
            className="w-12 h-12 rounded-full bg-secondary hover:bg-secondary/80 flex items-center justify-center text-foreground disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronRight className="w-6 h-6" strokeWidth={2.4} />
          </button>
        </div>

        <div className="grid grid-cols-7 px-2 pt-3">
          {WEEKDAYS.map((d) => (
            <div key={d} className="text-center text-[10px] sm:text-xs font-bold text-muted-foreground uppercase tracking-wide">
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1 p-2">
          {cells.map((cell) => {
            const interactive = !!cell.day
            return (
              <button
                key={cell.iso}
                type="button"
                onClick={() => cell.day && selectEntity('day', cell.day.id)}
                disabled={!interactive}
                className={cn(
                  'min-h-[68px] sm:min-h-[88px] rounded-xl p-1 sm:p-1.5 flex flex-col items-stretch text-left transition-colors overflow-hidden',
                  !cell.inMonth && 'opacity-30',
                  interactive
                    ? 'bg-primary/5 hover:bg-primary/10 border border-primary/20 cursor-pointer'
                    : 'bg-muted/40 border border-transparent cursor-default',
                  cell.isToday && 'ring-2 ring-inset ring-primary',
                )}
                aria-label={cell.day ? `${cell.day.city ?? 'Trip day'}, ${cell.iso}` : cell.iso}
              >
                <span
                  className={cn(
                    'text-[11px] sm:text-sm font-bold leading-none',
                    cell.isToday ? 'text-primary' : interactive ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {cell.date.getDate()}
                </span>
                {cell.day && (
                  <>
                    <span
                      className="text-[9px] sm:text-[11px] font-semibold text-foreground/80 mt-0.5 leading-tight line-clamp-2"
                      style={{ wordBreak: 'break-word', overflowWrap: 'anywhere', hyphens: 'auto' }}
                    >
                      {cell.day.city ?? '—'}
                    </span>
                    <div className="flex items-center gap-0.5 sm:gap-1 mt-auto pt-1 flex-wrap">
                      {cell.hasTransport && <Plane className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-fun-purple shrink-0" aria-label="Transport" />}
                      {cell.hasStay && <Hotel className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-accent shrink-0" aria-label="Stay" />}
                      {cell.fixedCount > 0 && (
                        <span className="text-[8px] sm:text-[10px] font-bold px-1 sm:px-1.5 py-px rounded-full bg-fun-gold/20 text-foreground/80 leading-none">
                          {cell.fixedCount}★
                        </span>
                      )}
                    </div>
                  </>
                )}
              </button>
            )
          })}
        </div>

        <div className="px-4 py-3 border-t border-border flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-primary/20 border border-primary/40" />
            Trip day
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Plane className="w-3.5 h-3.5 text-fun-purple" /> Travel
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Hotel className="w-3.5 h-3.5 text-accent" /> Stay
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="text-[10px] font-bold px-1.5 py-px rounded-full bg-fun-gold/20 text-foreground/80">N★</span>
            Fixed commitments
          </span>
        </div>
      </div>

      {sortedDays.length > 0 && (
        <section className="mt-6">
          <h2 className="text-lg font-display font-semibold mb-3 flex items-center gap-2">
            <MapPin className="w-5 h-5" /> Trip range
          </h2>
          <p className="text-sm text-muted-foreground">
            {sortedDays[0].date} → {sortedDays[sortedDays.length - 1].date} · {sortedDays.length} days
          </p>
        </section>
      )}
    </div>
  )
}
