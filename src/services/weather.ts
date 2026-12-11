/**
 * Open-Meteo wrapper. No API key required.
 * Docs: https://open-meteo.com/
 */

import { geocodeCity } from './geocoding'

export interface WeatherSnapshot {
  tempC: number
  description: string
  emoji: string
  isDay: boolean
}

const weatherCache = new Map<string, { fetchedAt: number; data: WeatherSnapshot }>()
const TTL_MS = 30 * 60 * 1000 // 30 minutes

const WMO_CODES: Record<number, { label: string; emoji: string }> = {
  0: { label: 'Clear', emoji: '☀️' },
  1: { label: 'Mostly clear', emoji: '🌤️' },
  2: { label: 'Partly cloudy', emoji: '⛅' },
  3: { label: 'Overcast', emoji: '☁️' },
  45: { label: 'Foggy', emoji: '🌫️' },
  48: { label: 'Foggy', emoji: '🌫️' },
  51: { label: 'Light drizzle', emoji: '🌦️' },
  53: { label: 'Drizzle', emoji: '🌦️' },
  55: { label: 'Heavy drizzle', emoji: '🌦️' },
  61: { label: 'Light rain', emoji: '🌧️' },
  63: { label: 'Rain', emoji: '🌧️' },
  65: { label: 'Heavy rain', emoji: '🌧️' },
  71: { label: 'Light snow', emoji: '🌨️' },
  73: { label: 'Snow', emoji: '🌨️' },
  75: { label: 'Heavy snow', emoji: '❄️' },
  80: { label: 'Showers', emoji: '🌦️' },
  81: { label: 'Showers', emoji: '🌧️' },
  82: { label: 'Heavy showers', emoji: '⛈️' },
  95: { label: 'Thunderstorm', emoji: '⛈️' },
  96: { label: 'Thunderstorm', emoji: '⛈️' },
  99: { label: 'Severe thunderstorm', emoji: '⛈️' },
}

function describeCode(code: number): { label: string; emoji: string } {
  return WMO_CODES[code] ?? { label: 'Unknown', emoji: '🌡️' }
}

export async function fetchWeatherForCity(city?: string, country?: string): Promise<WeatherSnapshot | null> {
  if (!city) return null
  const cacheKey = `${city}|${country ?? ''}`
  const cached = weatherCache.get(cacheKey)
  if (cached && Date.now() - cached.fetchedAt < TTL_MS) return cached.data
  const geo = await geocodeCity(city, country)
  if (!geo) return null
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${geo.latitude}&longitude=${geo.longitude}&current=temperature_2m,weather_code,is_day&timezone=auto`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`weather ${res.status}`)
    const json = await res.json()
    const current = json.current
    if (!current) return null
    const { label, emoji } = describeCode(current.weather_code)
    const snapshot: WeatherSnapshot = {
      tempC: Math.round(current.temperature_2m),
      description: label,
      emoji,
      isDay: current.is_day === 1,
    }
    weatherCache.set(cacheKey, { fetchedAt: Date.now(), data: snapshot })
    return snapshot
  } catch {
    return null
  }
}
