# Spice sync — JMAP for shopping lists

The server is in [`spice-server/`](spice-server/) (Rust) and the client is in
[`spice/app/src/main/java/app/spice/grocery/sync/`](spice/app/src/main/java/app/spice/grocery/sync/).

Sync is optional. Without a server the app is the same as before. Sync uses JMAP (RFC 8620) with two custom
capabilities. Each person has an account. A list can be shared with other people on the same server.

## Who it's for

* **One person, several phones:** every list, the catalogue, categories, bundles and barcodes sync.
* **Trusted friends and family on one server:** each person has their own account and library. The owner of a
  list can share it, read-only or read-write. Shared lists show up on the other person's phone as
  "Family (Alice)" next to their own lists.

## Signing in

There's no open sign-up: people join with an **invite**, made on the server or, within limits, in the app.

```sh
spice-server invite                 # asks for their name; one use
spice-server invite --group         # anyone with it can join, each as their own account; 100 uses
spice-server invite --user alice    # another phone for an existing person; one use
spice-server invite --user alice --revoke   # a replacement for a lost phone: signs out their others now
                    [--uses N] [--days D]
```

It prints a QR code and a link to send them, `https://<server>/join?code=…[&group=1]`, plus the server address and
code for typing in by hand. The link (and the QR code, from any phone camera) opens the server's invite page, which
offers **Open in the Spice app** (a `spice://join?server=…&code=…` link) and, if `web_app_url` is set in the
config, **Open in Spice for the web** (`<web_app_url>?server=…&code=…`). `invite --pwa` prints the web app link and
its QR code directly. In either app: **Settings → Sync → Sign in to sync**, then **Scan QR code** or **Enter
details**.

Every form of invite works in both apps: each one's scanner and "Enter details" box read the shared link, the
`spice://` link and the web app link, and invites made in either app (Add a device, Invite people) share the
`/join` link. An invite belongs to the server, not to the app that made it.

* **Every invite has a number of uses** (1 by default, 100 for `--group`). Each use counts down, and at zero,
  or after `expire_days`, it's done.
* **Accounts are made when an invite is used**, not when it's created, so an unused invite leaves nothing
  behind. A person's invite carries the name you typed. A group invite asks each joiner for their name.
* **Each phone gets its own token** from `POST /join {code, device, name?}`. The invite code is never the
  credential. A screenshot of a used invite is worthless, and one lost phone can be signed out on its own:
  `spice-server devices alice`, then `spice-server revoke alice <id>`.
* **Lost phone:** `invite --user alice --revoke`. Every device on their account is signed out, and their other
  unused invites cancelled, as soon as you make it, so the lost phone stops working straight away. A plain `--user`
  invite leaves their other devices signed in, because it's also how someone adds a tablet.
* The server stores only hashes of codes and tokens. `spice-server invites` shows what's outstanding and who
  used each invite. `spice-server uninvite <id>` cancels one at once (e.g. a group code that got posted
  publicly).
* Every join is logged with the same invite id and who made it, e.g.
  `user "sam2" signed up with invite "ea5310a9" (made by "alice" in the app) on device "Pixel 9"`, so accounts
  made from a leaked invite can be found later (`docker logs spice 2>&1 | grep ea5310a9`). Making an invite in
  the app is logged too, with the account and device that made it.
* `spice-server deluser <username>` deletes a person for good: their lists, catalogue, devices and shares. It
  asks you to type the username first (`--yes` skips that). Lists they shared disappear from other people's
  phones on the next sync.
* **Invites made in the app** (`POST /invite`, with the device's own token). The session's
  `urn:x-spice:invites` capability says what this person may make:
  * **Add a device** (anyone): `{"kind": "device", "signOutOthers": bool}`. One use, for an hour, into your own
    account; making another cancels the last unused one. With `signOutOthers` (moving to a new phone), using it
    signs out every other device on the account, the one that made it included. Without, they all stay signed in.
  * **Invite people** (admins only, `mayInvitePeople`): `{"kind": "people"}` makes a group invite, 100 uses,
    lasting `expire_days`. Each joiner gives their own name. Anyone who isn't an admin gets 403, and the attempt
    is logged. `spice-server admin alice` makes Alice an admin, `--off` stops it, and `users` shows who is.
  * The app builds the `spice://join` link from its own server address and shows it as a QR code. Device codes are
    kept out of screenshots and have no Share button; people invites can be screenshotted and shared. `spice-server invites` lists app-made invites with
    "(made by alice in the app)".
  * The token and admin flag are checked again inside the write, so a revoke or `admin --off` that lands while a
    request is in flight can't leave an invite behind. At most 20 invites a person an hour (429 beyond).
  * Sign-outs cancel what a device or person made: `revoke alice <device>` cancels invites that device made;
    `invite --user alice --revoke`, a `signOutOthers` join and `admin alice --off` cancel the group invites
    Alice made.
  * New accounts remember the invite they came from and who made it, even if that person is later deleted:
    `spice-server users` shows "(invite ea5310a9, made by alice in the app)".
  * Someone holding one of your device tokens (a lost phone, say) can make a `signOutOthers` invite and sign
    every other device out. That's the price of moving phones without the server operator; the operator can
    always take the account back with `invite --user alice --revoke`, and every step is logged.
* A person's name is the label others see ("Main List (Aunty Sue)"). Their username, used by `share`, is made
  from it: `auntysue`, or `sam2` if `sam` is taken.

### Configuration

How the server runs lives in a TOML file, by default `./spice-server.toml` or set with `--config`. The database
holds only data. See [`spice-server/spice-server.example.toml`](spice-server/spice-server.example.toml):

```toml
public_url = "https://spice.example.net"   # what invites point phones at
listen     = "127.0.0.1:8787"
database   = "spice.db"                    # relative to this file
[invites]
expire_days = 7
```

## Protocol

Standard JMAP Core: session at `/.well-known/jmap`, API at `/jmap`, push at `/eventsource`. Auth is
`Authorization: Bearer <token>`. Implemented methods: `Core/echo`, and `Foo/get`, `Foo/changes`, `Foo/set`
for every type below. The apps also put `"client"` (`android` or `web`) and `"client_git_version"` (the commit they
were built from) in each request; the server logs them, and other JMAP servers ignore unknown properties. With
`log_updates` (the default) the server logs every request containing a `/set` in full, plus anything it refused.
Result references (`#ids` with `resultOf`/`path`, including `*`) and `#creationId`
references work. `/query`, blobs and upload/download are not implemented; lists are small, so clients fetch
everything.

### Capabilities and types

| Capability | Types | Shared? |
|---|---|---|
| `urn:x-spice:jmap:lists` | `ShoppingList`, `ListItem` | yes, per list |
| `urn:x-spice:jmap:library` | `Category`, `CatalogItem`, `Barcode`, `Bundle`, `BundleItem`, `CombinedList` | never |

Properties match the app's fields. Times are UTCDate with milliseconds. `ListItem.state` is one of
`next`, `buy` or `cart`. Bought items are destroyed by the end-of-trip sweep, and the person's
`CatalogItem.lastBoughtAt` records when. The full list, with defaults and validation, is in
[`spice-server/src/types.rs`](spice-server/src/types.rs). Nothing in list scope refers to library scope: an item links to
the catalogue by name. Each person's own catalogue decides an item's category, so a shared list never depends
on someone else's categories.

A `CombinedList` is one person's named view of several lists. `lists` is an array of
`{"accountId", "listId"}`, giving each list by where the server keeps it, at most 200 of them. Apps write
`"self"` as the account for the person's own lists, so the reference is the same on every device, signed in or
not. It refers to shared lists but never shares anything. When a list is deleted, or stops being shared with
the person, the apps take it out of their combined lists (and say so, for a list no longer shared).

`ShoppingList` also has the RFC 9670 sharing properties:

* `myRights {mayRead, mayWrite, mayAdmin}`, set by the server.
* `shareWith {accountId: {mayRead, mayWrite}}`. Only the owner sees or sets this, with a whole-map or
  `shareWith/<accountId>` patch.

### Ids

JMAP lets the server choose ids. **This server uses the creation id as the record id** when it's a valid JMAP
id. Spice already makes globally unique ids (UUIDv7), so the client never maps ids. The wire protocol is
unchanged: `created` still returns `{"id": ...}`.

* Starter data (categories, catalogue, "Main List") has deterministic UUIDv5 ids. A second phone's seed
  therefore matches the first phone's instead of duplicating it.
* Starter items added in a later release (`Seed.added`, by `CATALOG_VERSION`) reach existing installs once:
  each device remembers the catalogue version it last seeded and adds the newer items through the change log,
  so they sync like any edit. It skips an item whose id is already there (even deleted, so a deleted one stays
  gone) or whose name is already in the catalogue under your own id. Two devices adding the same one meet as
  `alreadyExists`.
* Creating an id that already exists returns `alreadyExists`. Re-creating a destroyed id returns
  `idDestroyed`, so the delete wins.
* Ids are unique per account, not per server. Two people's seeded "Main List"s share an id, so **on the phone,
  a list from someone else's account gets its own local id** (`ShoppingList.accountId`/`remoteId`).

### Conflicts

Edits are field patches applied in arrival order, so different fields edited on two phones both survive. The
one real conflict is a stale **state change or delete**, e.g. "I put the milk in the cart while you deleted it
from your stale copy". `ListItem/set` takes an extra argument:

```json
"expectedStates": { "<itemId>": "buy" }
```

This is the state the client saw when it acted. If the item is no longer in that state:

| Stale action | Result |
|---|---|
| move to `cart` | applied: what happened in the shop wins |
| move to `buy` / `next` | refused |
| destroy (a delete, or bought by the end-of-trip sweep) | refused |

A refusal is the SetError `itemStateConflict` with `currentState`. The client then takes the server's copy.
Going the other way, if a client tries to update an item someone destroyed while it was going into the cart,
the client re-adds it under a new id. The end-of-trip sweep is ordinary moves and destroys that expect the
items' states, so two phones running it agree, and an item someone took back out of the trolley stays on the
list.

### Sharing

* A shared list and its items stay in the owner's account. The sharee's session lists that account with only
  the lists capability, and they see only the shared lists and those lists' items.
* A sharee with `mayWrite` can create, edit, move and delete items in the list. They can also set the list's
  `sideActivityAt`, the per-list trip timer. They can't rename, delete or reshare the list.
* When sharing changes, or an item leaves a shared list, the server records a reset point for the affected
  sharee. Their next `/changes` from before it returns `cannotCalculateChanges` and they refetch. An item that
  moves out of their view is reported as destroyed.
* Share either over JMAP (`ShoppingList/set` with `shareWith`) or with the CLI:
  `spice-server share OWNER "List name" SHAREE [--read-only]`. In the app: Lists → ⋮ → Share… on one of your own
  lists, then Off / View / Edit for each person.
* The app finds people with RFC 9670 `Principal/get` (capability `urn:ietf:params:jmap:principals`): everyone on
  the server, by name and account id. Servers are invite-only, so everyone on one knows each other.

### Limits

Per request: 64 method calls, 5,000 ids in a `/get`, 10,000 objects in a `/set`, a 4 MB body, and a work budget
with a 10 s deadline (`requestTooLarge` beyond it). Result references must point at an id or a list of ids.
Per account: 200 lists, 500 categories, 1,000 bundles and 20,000 of each other type (`overQuota`). Per token: 8
open event streams.

## Server storage

One SQLite file. Every object is a JSON row in `objects`, keyed by (account, type, id), with:

* `created_modseq` and `changed_modseq`, taken from a per-account counter (each write gets its own number).
* A `destroyed` flag. Deleting leaves a tombstone.
* `parent_id`, which holds `ListItem.listId` so sharing can be checked without parsing JSON.

A type's state string is the last modseq written to that type. `/changes` is "rows with `changed_modseq` >
since", classed as created, updated or destroyed. Something created *and* destroyed since then is still listed under
`destroyed` (RFC 8620 allows either): the client may have created it itself and sent it without fetching since,
so it has it and must hear that it's gone. Tombstones older than 90 days are purged daily. Purging
raises the type's purge floor, and older states get `cannotCalculateChanges`.

`shares(account, list, sharee, may_write)` is plain SQL. Use the CLI rather than editing it by hand, because it
also bumps the reset points.

## Client

* **Outbox:** the existing field-level change log. Each push groups it by row:
  * deleted rows the server has → `destroy`
  * rows the server doesn't have → `create`
  * anything else → `update` with only the logged fields
  * an item moved into someone else's list → `destroy` there and `create` here

  `sync_rows` records which account each row is in on the server. For items it also records the last state the
  server confirmed, which is sent as `expectedStates`.
* **Pull:** each sync pulls first, pushes, then pulls again if it pushed anything. For each type it sends
  `/changes` with back-referenced `/get`s, or a full `/get` the first time or after `cannotCalculateChanges`.
  Fields still waiting in the outbox are kept over the server's copy. **On first contact the server's copy
  wins** (that's how a second phone adopts the first phone's data).
* **First connection:** everything is queued for upload. Rows the server already has are dropped by the
  first-contact rule.
* **When it syncs:** 5 s after a local change (longer than the undo snackbar, so an undone delete never leaves
  the phone), immediately on an EventSource `StateChange` while the app is open, on resume, and every 15
  minutes via WorkManager when there's a network.
* **Leaving the app with changes unsent** (switching away, locking the phone, closing it): they're sent at once
  with a send-only *flush* (one request, no fetch), since the app may be frozen or ended any moment. Android also
  queues a one-off WorkManager sync for when there's a network, so the changes go even if the process is ended.
  The web app gets a short window after the page is hidden (browsers mark it hidden ~0.75 s after switching away).
* **After a failed sync** with changes still waiting, it retries after 15 s, doubling up to 5 minutes.
* **Pending indicator:** a small spinner beside ⋮ while the outbox isn't empty (changes not sent, or sent and not
  yet answered): orange normally, red after a failed attempt until the next one starts.
* **Settings → Sync:** sign in with an invite (see "Signing in"), status, sync now, add a device, invite people
  (admins), disconnect. Disconnecting
  keeps your own data and removes lists other people shared with you. Typing a raw token (from
  `spice-server token`) into the code box still works, for admins and tests.

## Running it

```sh
cd spice-server
cargo build --release
cp spice-server.example.toml spice-server.toml       # set public_url
./target/release/spice-server serve
./target/release/spice-server invite                 # for each person; or --group once
./target/release/spice-server share alice "Main List" bob
```

Or run it in a container: see [`spice-server/README.md`](spice-server/README.md#container-docker-or-podman) and
[`spice-server/compose.yaml`](spice-server/compose.yaml). Put it behind HTTPS (Caddy, or `tailscale serve`). Release builds of the app refuse plain http; debug builds
allow it for testing.

## Tests

* `cd spice-server && cargo test`: 22 tests. They cover invites and devices, the protocol, paging, back-references, the conflict rules,
  sharing and permissions, purging, and validation.
* `spice-server/run-android-sync-test.sh`: starts a throwaway server and runs `SyncEndToEndTest` on the emulator,
  with three phones (two belonging to Alice, one to Bob). It checks:
  * the first upload, and a second phone merging into it
  * edits to different fields on each phone both surviving
  * the cart beating a stale delete
  * sharing, and Bob adding and ticking items
  * unsharing

## Not done yet

* Concurrent duplicate adds ("Milk" added on two phones offline) arrive as two rows. The add-time merge could
  run again after a pull.
* No purchase history beyond each catalogue item's `lastBoughtAt`.
* Tokens live in app-private DataStore, not the Android Keystore.
* EventSource only runs while the app is open. Background updates come from the 15-minute job, not UnifiedPush.
