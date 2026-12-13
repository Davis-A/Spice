# spice-server

JMAP sync server for the Spice grocery app: several phones per person, and lists shared between trusted
people on the same server. See [../SYNC.md](../SYNC.md) for the protocol, the conflict rules and the design.

```sh
cargo build --release
cp spice-server.example.toml spice-server.toml            # set public_url
./target/release/spice-server serve
./target/release/spice-server invite                      # one person: prints a QR code and link
./target/release/spice-server invite --group              # anyone with it joins as themselves (100 uses)
./target/release/spice-server admin alice                 # let Alice make invites for new people in the app
./target/release/spice-server invite --pwa                # link straight to the web app (set web_app_url)
./target/release/spice-server share alice "Main List" bob [--read-only]
./target/release/spice-server help
```

Run it behind HTTPS (Caddy, nginx or `tailscale serve`).

## Container (Docker or Podman)

Everything the server keeps lives in one host folder, mounted at `/data` in the container:

| File in `data/` | What |
|---|---|
| `spice-server.toml` | config (copy `spice-server.example.toml`; set `public_url`) |
| `spice.db`, `spice.db-wal`, `spice.db-shm` | the database, created on first start |

With compose ([`compose.yaml`](compose.yaml)), from this directory:

```sh
mkdir -p data
cp spice-server.example.toml data/spice-server.toml     # edit public_url
docker compose up -d                                    # or: podman compose up -d
docker compose exec spice spice-server invite           # any admin command works this way
docker compose logs -f spice
```

To keep the data somewhere else, change the left side of the volume in `compose.yaml`, e.g.
`- /srv/spice:/data`. Without compose:

```sh
docker build -t spice-server .
docker run -d --name spice --restart unless-stopped --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:8787:8787 -v "$PWD/data:/data" spice-server
docker exec -it spice spice-server invite
```

With Podman the commands are the same with `podman` in place of `docker`, but build with
`podman build --format docker ...`: Podman's default image format drops the health check.

**Prebuilt image.** The repo's "Server image" GitHub Action (run by hand from the Actions tab) builds this
Dockerfile and pushes `ghcr.io/davis-a/spice:latest`. To use it, put that in `image:` in `compose.yaml` and delete
the `build:` line, then `docker compose pull && docker compose up -d`. While the repo is private the image is too:
run `docker login ghcr.io` first, with a GitHub token that has `read:packages`.

Notes:

* In the container, `listen` and `database` from the config file are overridden (`0.0.0.0:8787` and
  `/data/spice.db`) by the image's environment. Change the published port in `ports:` instead.
  `SPICE_PUBLIC_URL`, `SPICE_WEB_APP_URL` and `SPICE_ANDROID_APK_URL` can be set in `environment:` instead of
  the file.
* **File ownership.** The compose file runs the server as your own user (`user:`, default `1000:1000`; set
  `SPICE_UID`/`SPICE_GID` if `id -u`/`id -g` differ), so everything in `data/` belongs to you and needs no
  `sudo` to back up or edit. Create `data/` before the first start; if Docker creates it, it's owned by root.
  Without compose the image runs as uid 10001: add `--user "$(id -u):$(id -g)"` to `docker run`, or
  `sudo chown 10001 data` once. Rootless Podman on Linux: mount the folder as `./data:/data:U` instead.
* On macOS, Podman's VM only shares `/Users` (and a few system folders). A folder on another volume such as
  `/Volumes/...`, or a symlink into one, fails with `statfs ...: no such file or directory`. Keep the data in
  your home folder instead, e.g. `-v "$HOME/spice-data:/data"`.
* **Who can reach it.** The examples publish the port on `127.0.0.1` only, for use behind a TLS proxy on the
  same machine. To let phones on your home network connect straight to it (plain http, fine on a network you
  trust), publish `8787:8787` instead and set `public_url` to `http://<this machine's LAN address>:8787`.
  Release builds of the app need https.
* The image has a health check (`spice-server health`), stops cleanly on `docker stop`, and the compose file
  runs it read-only with no extra privileges and a 512 MB memory cap.
* Back up while running: `sqlite3 data/spice.db ".backup spice-backup.db"` on the host.
* Tested with Podman 5.7 and podman-compose 1.6 (invites, `/join`, a phone syncing, data surviving a restart,
  and running as a non-default user read-only). The compose file sticks to keys Docker Compose v2 supports.

Tests: `cargo test`, and `./run-android-sync-test.sh` for the end-to-end test on an emulator.

## Licence

AGPL-3.0-or-later: the GNU Affero General Public License, version 3 or (at your option) any later version. See
[`LICENSE`](LICENSE). If you run a modified version for other people, offer them its source.
