import type { CapacitorConfig } from '@capacitor/cli'

const googleWebClientId = process.env.VITE_GOOGLE_WEB_CLIENT_ID?.trim() || undefined

const config: CapacitorConfig = {
  appId: 'app.tripplanner',
  appName: 'Trip Planner',
  webDir: 'dist',
  plugins: {
    SplashScreen: {
      launchShowDuration: 700,
      backgroundColor: '#d73337',
    },
    GoogleAuth: {
      scopes: ['profile', 'email', 'https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive.metadata.readonly'],
      clientId: googleWebClientId,
      serverClientId: googleWebClientId,
    },
  },
}

export default config
