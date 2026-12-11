# Trip Planner

<img src="docs/images/icon.png" width="96" alt="Trip Planner icon">

An offline-first travel app for Android. Put your trip in a spreadsheet, open it on your phone, and the plan for each day, your stays, your travel legs and your booking files are there with no signal.

- **Today.** Opens on the day you're in: what's happening now, what's next, tonight's stay and the weather.
- **Itinerary, Map and Calendar.** Every day in order, every place on one map, and a month view.
- **Binder.** Add tickets and booking PDFs from your phone, and they open offline.
- **Explore nearby.** Ideas around each day's plan from Wikipedia and OpenStreetMap.
- **Phone and tablet.** A bottom bar on a phone, a side rail and a two-pane view on a tablet.

The app ships with a made-up sample trip to Lisbon and Porto, so you can try everything before loading your own.

## Download

[Download the APK](https://github.com/abhiroopb/trip-planner/releases/latest/download/trip-planner.apk) from the latest release and open it on your Android phone (Android 6 or later). Your browser or Files app may ask you to allow installs from that source.

To get updates automatically, add `https://github.com/abhiroopb/trip-planner` to [Obtainium](https://github.com/ImranR98/Obtainium).

Release signing certificate (SHA-256): `D4:5C:F0:0D:41:69:B2:FD:48:F5:1A:4E:95:CE:65:93:4F:C7:89:89:CA:90:6C:06:9D:A9:9B:0D:E9:D0:26:A3`

## Load your own trip

1. Make a spreadsheet with one row per plan. These columns are enough: **Date**, **City**, **Time**, **Title**. Add **Place**, **Notes**, **Hotel**, **From**, **To** or **Link** columns if you have them. A Google Sheet works: choose File, Download, Microsoft Excel (.xlsx).
2. Copy the file to your phone.
3. In the app, open Settings, Load your trip, then **Open a spreadsheet file**, and pick the file.
4. Check the counts in the preview and tap **Load this trip**.

The file is read on your phone and the trip is saved there. Open a new version of the file any time to replace it. **Load the sample trip** brings the sample back, and **Remove this trip** clears it.

Two examples are in [`samples/`](samples):

- [`simple-trip.csv`](samples/simple-trip.csv) uses the simple columns above.
- [`sample-trip.xlsx`](samples/sample-trip.xlsx) uses the structured tabs (`App_Config`, `App_Days`, `App_Stays`, `App_Transport`, `App_Activities`, `App_Attachments`, `App_Issues`) for full control over days, stays, travel legs and times. It is the same trip the app ships with.

## Privacy

There is no account and no server. Your trip and files stay on your phone. To show the weather, the map, travel times between stops and nearby ideas, the app sends the city and place names or coordinates in your plan to Open-Meteo, OpenStreetMap (map tiles, Nominatim and Overpass), the public OSRM routing server and Wikipedia. Links to Google Maps, Tripadvisor and FlightAware open only when you tap them. Nothing else leaves your phone.

## Build it yourself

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

Builds with your own Google client can read a Google Sheet directly, write the structured tabs back to it, and log edits there. Copy `.env.example` to `.env.local`, create an Android OAuth client in your own Google Cloud project for package `app.tripplanner` and your signing key's SHA-1, enable the Google Sheets and Google Drive APIs, and set `VITE_GOOGLE_ANDROID_CLIENT_ID`. The app asks for the Sheets scope and read-only Drive metadata (to list spreadsheets). The download above has no Google client, so it uses spreadsheet files instead.

### Optional: Dropbox folder sync

Builds with a Dropbox app key can pull booking PDFs from a Dropbox app folder. Register a "Scoped access", "App folder" app with the redirect URI `app.tripplanner://oauth/dropbox/callback` and the `files.metadata.read` and `files.content.read` permissions, and set `VITE_DROPBOX_APP_KEY`.

## How sheets are read

Any layout with dated rows works. The app:

1. finds the header row, even below a title or notes, and understands common names such as When, Where, What, From, Destination, Departure, Arrival, Hotel and PDF;
2. carries a date or city down through the rows below it;
3. sorts rows into travel legs, stays, timed plans, documents and review notes;
4. reads routes, time ranges, stay date ranges, flight and train numbers, seats and links;
5. looks up coordinates for places so they show on the map.

The rules live in `src/services/tripSheetPrep.ts` and `src/services/tripRules.ts`.

## License

MIT. Map data © OpenStreetMap contributors.
