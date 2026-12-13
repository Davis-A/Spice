# Spice

A shopping list app for Android, with an optional self-hosted sync server for you and the people you shop with.

* **Shop by category.** Items group by aisle-style categories you can rename, recolour and reorder. Tick things
  off into the trolley; when you finish shopping they come off the list, and Spice remembers when you last
  bought each thing for its suggestions.
* **Later, bundles and barcodes.** Swipe an item to save it for your next shop, add a whole recipe's worth of
  items at once with a bundle, or scan a barcode to add or link an item.
* **Works offline.** Everything lives on your phone. Sync is optional.
* **Sync with people you know.** Run `spice-server` (it fits in a small container), invite people with a QR
  code, and share individual lists, read-only or read-write. It speaks JMAP (RFC 8620).
* **All lists at once.** Pick "All lists" to see every list, yours and those shared with you, in one view.
  Items you can't change (on a list shared with you read-only) show a padlock.
* **Combined lists.** Make your own mix under Lists → New combined list, say your groceries and the family
  list someone shares with you, and pick it from the list menu like any other list. They sync between your
  devices. If a list stops being shared with you, you're told and it leaves your combined lists.
* Light, dark and OLED-black themes.

## Layout

| Folder | What |
|---|---|
| [`spice/`](spice/) | the Android app (Kotlin, Jetpack Compose) |
| [`spice-pwa/`](spice-pwa/) | the same app for the web, installable from Chrome (Preact, TypeScript), for phones that can't install the Android app |
| [`spice-server/`](spice-server/) | the sync server (Rust, SQLite), with a Dockerfile and compose file |
| [`SYNC.md`](SYNC.md) | how sync works: the protocol, invites, sharing and conflict rules |

## Quick start

App: open `spice/` in Android Studio, or run `./gradlew :app:installDebug` from it. See
[`spice/README.md`](spice/README.md).

Web app: `cd spice-pwa && npm install && npm run build`, then serve `dist/` from any static host over https. Or
run the manual **Web app** GitHub Action, which publishes it with GitHub Pages. See
[`spice-pwa/README.md`](spice-pwa/README.md).

Server:

```sh
cd spice-server
mkdir -p data && cp spice-server.example.toml data/spice-server.toml    # set public_url
docker compose up -d
docker compose exec spice spice-server invite                         # prints a QR code to scan in the app
```

See [`spice-server/README.md`](spice-server/README.md) for running it without containers, backups and more.

## Licence

The apps and the server are licensed separately:

* The Android app ([`spice/`](spice/)) and the web app ([`spice-pwa/`](spice-pwa/)) are licensed under the **GNU
  General Public License, version 2 or (at your option) any later version** (GPL-2.0-or-later). See [`spice/LICENSE`](spice/LICENSE) and
  [`spice-pwa/LICENSE`](spice-pwa/LICENSE).
* The server ([`spice-server/`](spice-server/)) is licensed under the **GNU Affero General Public License,
  version 3 or (at your option) any later version** (AGPL-3.0-or-later). See
  [`spice-server/LICENSE`](spice-server/LICENSE). If you run a modified server for other people, the AGPL asks
  you to offer them its source.

Copyright © 2026 the Spice contributors.

## History

Spice was inspired by "Cinnamon", a now-defunct shopping list app that has since been removed from the Play
Store; its APK can no longer be installed on modern Android. Its name is a homage to its inspiration.
