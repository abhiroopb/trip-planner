<img src="docs/images/icon.png" width="96" alt="Trip Planner icon">

# Trip Planner

**Your whole trip on your phone, even with no signal.**

<p>
  <img src="docs/screenshots/today.png" width="30%" alt="Today: day 1 in Lisbon, the weather, and the plan happening now">
  <img src="docs/screenshots/itinerary.png" width="30%" alt="Itinerary: the first day's stay and four timed stops">
  <img src="docs/screenshots/map.png" width="30%" alt="Map: every stop from Lisbon to Porto on one map">
</p>

A long trip tends to live in three places: a spreadsheet, a folder of booking PDFs and a dozen pins on a map. That works fine at home. It falls apart on a train with one bar of signal when you need tonight's hotel address.

I built Trip Planner to pull it into one app. Plan in a spreadsheet like you already do, open the file on your phone, and each day's plan, your stays, your travel legs and your booking files are there offline.

## What you get

- **Today, front and center.** The app opens on the day you're in: what's happening now, what's next, tonight's stay and the weather.
- **The whole trip three ways.** An itinerary with every day in order, every place on one map, and a month calendar.
- **A binder for bookings.** Add tickets and booking PDFs from your phone, and they open with no signal.
- **Ideas nearby.** Suggestions around each day's plan, from Wikipedia and OpenStreetMap.
- **Phone or tablet.** A bottom bar on a phone, a side rail and two panes on a tablet.

The plan and your files work with no signal. Map tiles, weather and nearby ideas need a connection, and fill in when you have one.

## Who it's for

Anyone who plans trips in a spreadsheet and travels with a phone. It's built for multi-city trips with lots of moving parts. A weekend in one city doesn't need it.

## Try it

[Download the APK](https://github.com/abhiroopb/trip-planner/releases/latest/download/trip-planner.apk) and open it on your Android phone (Android 6 or later). Your browser or Files app may ask once to allow installs.

It opens on a made-up sample trip to Lisbon and Porto, so you can poke at everything before loading your own. For updates, add `https://github.com/abhiroopb/trip-planner` to [Obtainium](https://github.com/ImranR98/Obtainium).

## Load your own trip

1. Make a spreadsheet with one row per plan. Four columns are enough: **Date**, **City**, **Time**, **Title**. Add **Place**, **Notes**, **Hotel**, **From**, **To** or **Link** if you have them. A Google Sheet works: choose File, Download, Microsoft Excel (.xlsx).
2. Copy the file to your phone.
3. In the app, open Settings, Load your trip, then **Open a spreadsheet file**, and pick the file.
4. Check the counts in the preview and tap **Load this trip**.

Open a new version of the file any time to replace the trip. **Load the sample trip** brings the sample back, and **Remove this trip** clears it.

Two examples live in [`samples/`](samples):

- [`simple-trip.csv`](samples/simple-trip.csv) uses the simple columns above.
- [`sample-trip.xlsx`](samples/sample-trip.xlsx) uses structured tabs (`App_Config`, `App_Days`, `App_Stays`, `App_Transport`, `App_Activities`, `App_Attachments`, `App_Issues`) for full control over days, stays, travel legs and times. It's the same trip the app ships with.

## How it reads a messy sheet

Your sheet doesn't need to be tidy. Any layout with dated rows works.

1. **Headers.** It finds the header row, even below a title or notes, and knows common names such as When, Where, What, From, Destination, Departure, Arrival, Hotel and PDF.
2. **Gaps.** It carries a date or city down to the rows below it.
3. **Sorting.** It sorts rows into travel legs, stays, timed plans, documents and notes to review.
4. **Details.** It reads routes, time ranges, stay dates, flight and train numbers, seats and links.
5. **Places.** It looks up coordinates so every place shows on the map.

The rules live in `src/services/tripSheetPrep.ts` and `src/services/tripRules.ts`.

## Privacy

There's no account and no server. Your trip and files stay on your phone. To show the weather, the map, travel times and nearby ideas, the app sends the city and place names or coordinates in your plan to Open-Meteo, OpenStreetMap (map tiles, place search through Nominatim and nearby places through Overpass), the public OSRM routing server for travel times, and Wikipedia. Links to Google Maps, Tripadvisor and FlightAware open only when you tap them. Nothing else leaves your phone.

## Under the hood

React, TypeScript and Capacitor, packaged as an Android app.

### Signing certificate

The release APK's SHA-256 fingerprint:

```
D4:5C:F0:0D:41:69:B2:FD:48:F5:1A:4E:95:CE:65:93:4F:C7:89:89:CA:90:6C:06:9D:A9:9B:0D:E9:D0:26:A3
```

### Build it

You need Node.js 20 or later, JDK 21 and the Android SDK (platform 35).

```bash
npm ci
npm test
npm run build
npm run cap:sync
cd android && ./gradlew assembleDebug
```

The debug APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.

For a signed release build, set `TRIP_PLANNER_KEYSTORE` (a PKCS12 keystore path), `TRIP_PLANNER_KEYSTORE_PASSWORD` and optionally `TRIP_PLANNER_KEY_ALIAS` (default `tripplanner`), then run `./gradlew assembleRelease`.

### Optional: live Google Sheets sync

A build with your own Google client can read a Google Sheet directly, write the structured tabs back to it, and log edits there. Copy `.env.example` to `.env.local`, create an Android OAuth client in your own Google Cloud project for package `app.tripplanner` and your signing key's SHA-1, turn on the Google Sheets and Google Drive APIs, and set `VITE_GOOGLE_ANDROID_CLIENT_ID`. The app asks for the Sheets scope and read-only Drive metadata (to list spreadsheets). The download above has no Google client, so it uses spreadsheet files.

### Optional: Dropbox folder sync

A build with a Dropbox app key can pull booking PDFs from a Dropbox app folder. Register a "Scoped access", "App folder" app with the redirect URI `app.tripplanner://oauth/dropbox/callback` and the `files.metadata.read` and `files.content.read` permissions, and set `VITE_DROPBOX_APP_KEY`.

The screenshots show the made-up sample trip.

## License

MIT. Map data © OpenStreetMap contributors.
