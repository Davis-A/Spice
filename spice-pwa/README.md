# Spice for the web

Spice as an installable web app (a PWA): the same screens and behaviour as the [Android app](../spice/), for phones
that can't install it. Open it in Chrome on your phone, then **⋮ → Add to home screen / Install app**. It works
offline once it has loaded, and syncs with a [Spice server](../spice-server/) the same way the app does.

## Build and run

Needs Node 20 or newer.

```sh
npm install
npm run dev          # development server on http://localhost:5173
npm run build        # type-check and build the static site into dist/
npm run preview      # serve dist/ on http://localhost:4173
npm test             # unit tests (and the sync end-to-end test when SPICE_SERVER_BIN is set)
```

`dist/` is plain static files with relative paths, so it can be served from anywhere, including a sub-path such as
GitHub Pages' `https://<user>.github.io/<repo>/`. Browsers only allow installing and offline use over `https` (or on
`localhost`).

## Signing in

Same as the app: **Settings → Sync → Sign in to sync**, then scan the invite's QR code with the camera or enter the
server address and code. An invite can also be opened as a link to the web app:
`https://<where-it's-hosted>/?server=https%3A%2F%2Fspice.example.net&code=XXXX-XXXX-XXXX-XXXX-XXXX`.

The server must be reachable over `https` from the page (a page served over `https` can't call an `http` server).
`spice-server` sends the CORS headers that let a page on another origin talk to it.

## How it maps to the Android app

| Android | Web |
|---|---|
| Room | IndexedDB (`idb`) |
| DataStore | `localStorage` |
| WorkManager (15-minute sync, end-of-trip sweep) | timers while open, plus a sync on start, on return to the app and when back online |
| CameraX + ZXing | `getUserMedia` + the browser's `BarcodeDetector`, or ZXing (`@zxing/library`) where there isn't one |
| Speech recogniser | the Web Speech API (`webkitSpeechRecognition`) |
| Share intent | `navigator.share` |
| `spice://join` links | `?server=…&code=…` on the web app's address |

The code mirrors the app's: `src/data` (entities, repository, HLC, seed data with the same deterministic ids, so a
phone and the web app on one account share starter data), `src/sync` (JMAP client and sync engine), `src/work`
(sweep) and `src/ui` (screens, one folder per Android package).

## Licence

GPL-2.0-or-later, like the Android app. See [`LICENSE`](LICENSE). Material icons are from
`@material-design-icons/svg` (Apache-2.0).
