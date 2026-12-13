# Spice for Android

The Android app. It works fully offline; syncing with a [Spice server](../spice-server/) is optional.

## Build and run

You need Android Studio's bundled JDK and the Android SDK (platform `android-37.2`).

```sh
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"   # macOS; adjust elsewhere
./gradlew :app:assembleDebug                 # build
./gradlew :app:installDebug                  # install on the connected device or emulator
./gradlew :app:testDebugUnitTest             # JVM unit tests
./gradlew :app:connectedDebugAndroidTest     # Room and repository tests on a device
./gradlew :app:lintDebug
```

Open this folder in Android Studio to work on it there. The end-to-end sync test needs a server:
`../spice-server/run-android-sync-test.sh`.

### Debug helpers

* Simulate a barcode scan in debug builds without a camera:
  `adb shell am start -n app.spice.grocery/.MainActivity --es debug_barcode 9300633000123`
  An unknown code opens the add box with a barcode chip so you can link it to an item. A known code adds its item.
* Debug builds allow plain `http` sync servers (handy on a home network); release builds need `https`.

## Stack

Kotlin, Jetpack Compose (Material 3), Room, DataStore, WorkManager, CameraX with ZXing for barcodes,
OkHttp for sync, and `sh.calvin.reorderable` for drag-to-reorder. AGP 9 (built-in Kotlin), Kotlin 2.4, minSdk 26,
targetSdk 37.

## Code map

```
app/src/main/java/app/spice/grocery/
  SpiceApp.kt              app container: database, repository, settings, sync
  MainActivity.kt          edge-to-edge, theme, navigation, invite links, end-of-trip check on resume
  data/
    Entities.kt            Room entities, ItemState, Units
    Daos.kt, SpiceDatabase.kt
    Repository.kt          the only write path: HLC stamps and a field-level change log
    Seed.kt                starter categories, colour palette and catalogue, with deterministic ids
    FractionalIndex.kt     string sort keys (reordering rewrites one row)
    Hlc.kt                 hybrid logical clock, UUIDv7/v5 ids, name normalisation
    Settings.kt            DataStore preferences (per device, never synced)
  sync/                    JMAP client, sync engine, invites (see ../SYNC.md)
  work/Sweep.kt            end-of-trip sweep: trolley items bought (off the list), later → to buy
  ui/
    theme/Theme.kt         colours, light/dark/OLED themes, larger text
    common/                swipe row, item row, headers, empty states, dialogs, top bar, snackbar, sorting
    main/                  main screen (tabs, add box and suggestions, add button, drawer, selection mode)
    edit/                  item edit (a full-screen dialog over the list, with a circular reveal)
    bundles/ lists/ categories/ settings/ scanner/
icon-source/               the launcher icon's SVG sources and the scripts that generate its drawables
```

## Design rules worth keeping

* **All writes go through `Repository`**, so every change gets an HLC timestamp and a change-log entry. The sync
  engine pushes from that log.
* **An item's category comes from its name** via the person's own catalogue. Never store a category on an item.
  Names match ignoring case and spacing.
* **Names are unique by app logic, not database constraints**, so sync can bring in clashes and resolve them.
* Soft deletes only (`deleted = 1`).

## Licence

GPL-2.0-or-later: the GNU General Public License, version 2 or (at your option) any later version. See
[`LICENSE`](LICENSE).
