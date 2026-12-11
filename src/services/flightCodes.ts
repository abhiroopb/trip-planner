/**
 * IATA → ICAO airline-code translation. FlightAware uses the 3-letter ICAO
 * code in its tracking URLs (e.g. /live/flight/VIR20) so we have to map
 * the 2-letter IATA prefix that humans use ("VS20") to the ICAO form
 * before linking out.
 *
 * Only carriers used on this trip are listed; extend as needed.
 */
const IATA_TO_ICAO: Record<string, string> = {
  VS: 'VIR', // Virgin Atlantic
  BA: 'BAW', // British Airways
  A3: 'AEE', // Aegean Airlines
  U2: 'EZY', // easyJet UK
  EJ: 'EJU', // easyJet Europe
  EZS: 'EZS', // easyJet Switzerland (some sources already ICAO)
  AF: 'AFR', // Air France
  KL: 'KLM', // KLM
  LH: 'DLH', // Lufthansa
  AZ: 'ITY', // ITA Airways (former Alitalia)
  AY: 'FIN', // Finnair
  EI: 'EIN', // Aer Lingus
  IB: 'IBE', // Iberia
  TP: 'TAP', // TAP Air Portugal
  LX: 'SWR', // Swiss
  OS: 'AUA', // Austrian
  SK: 'SAS', // Scandinavian
  SN: 'BEL', // Brussels Airlines
  UA: 'UAL', // United
  AA: 'AAL', // American
  DL: 'DAL', // Delta
  AS: 'ASA', // Alaska
  WN: 'SWA', // Southwest
}

/**
 * Convert an IATA flight number like "VS20" to the ICAO form "VIR20"
 * that FlightAware uses. Returns the input unchanged if the prefix is
 * already 3 letters (likely already ICAO) or no mapping exists.
 */
export function flightNumberToIcao(flightNumber: string): string {
  const compact = flightNumber.replace(/\s+/g, '').toUpperCase()
  const match = compact.match(/^([A-Z]{2,3})(\d{1,5})$/)
  if (!match) return compact
  const [, prefix, digits] = match
  if (prefix.length === 3) return compact // already ICAO
  const icao = IATA_TO_ICAO[prefix]
  return icao ? `${icao}${digits}` : compact
}

/** Build a deep-link to FlightAware for a specific flight, mapped to ICAO. */
export function flightAwareUrl(flightNumber: string): string {
  return `https://flightaware.com/live/flight/${flightNumberToIcao(flightNumber)}`
}
