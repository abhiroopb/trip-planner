import type { TripData } from '../types'

export const defaultSpreadsheetId = ''

export const emptyTrip: TripData = {
  config: {
    tripName: 'No trip loaded',
    spreadsheetId: defaultSpreadsheetId,
    schemaVersion: 1,
  },
  days: [],
  transports: [],
  stays: [],
  activities: [],
  attachments: [],
  placeGuides: [],
  recommendations: [],
  itineraryLegs: [],
  issues: [
    {
      id: 'no-trip-loaded',
      severity: 'blocking',
      title: 'No trip loaded',
      message: 'Open a spreadsheet file with your trip, or load the sample trip, in Source Manager.',
      actionLabel: 'Open Source Manager',
      actionTarget: 'source-manager',
    },
    {
      id: 'offline-pack-missing',
      severity: 'high',
      title: 'Offline PDF pack not imported',
      message: 'Add your tickets and booking PDFs in Binder so they open with no signal.',
      actionLabel: 'Open Binder',
      actionTarget: 'binder',
    },
  ],
}
