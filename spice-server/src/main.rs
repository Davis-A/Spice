use spice_server::{admin, config::Config, db, http, invite, util};
use std::io::{BufRead, Write};
use std::process::ExitCode;

const USAGE: &str = "\
spice-server — JMAP sync for the Spice grocery app

USAGE: spice-server [--config FILE] [--db FILE] COMMAND

Config is read from --config, else ./spice-server.toml if present (see spice-server.example.toml).

  serve [--listen ADDR]          run the server
  health                         exit 0 if the running server answers (for container health checks)
  invite [NAME]                  invite one person (asks for their name); prints a link and QR code
  invite --group [--uses N]      an invite anyone can use, each getting their own account (default 100 uses)
  invite --user USERNAME         sign another phone into an existing account
  invite --user USERNAME --revoke  a replacement phone: signs out all their devices now
         [--pwa]                 on any invite: link straight to the web app (needs web_app_url)
         [--uses N] [--days D]   on any invite: how many uses (default 1) and days until it expires
  invites                        list invites
  uninvite ID                    cancel an invite
  users                          list people
  admin USERNAME [--off]         let someone invite people from the app (Settings → Sync), or stop them
  devices USERNAME               list a person's signed-in phones
  revoke USERNAME DEVICE_ID      sign a phone out
  lists USERNAME                 a person's lists, with ids
  share OWNER LIST SHAREE [--read-only] [--yes]
  unshare OWNER LIST SHAREE
  deluser USERNAME [--yes]       delete a person: their account, lists, devices and shares (asks first)
  adduser USERNAME \"Name\"        make a user and print a token directly (scripts, tests)
  token USERNAME [LABEL]         print a new token directly
  purge [DAYS]                   drop tombstones older than DAYS (default 90; serve does this daily)
";

fn main() -> ExitCode {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let mut config_path = None;
    let mut db_override = None;
    loop {
        match args.first().map(String::as_str) {
            Some("--config") if args.len() >= 2 => config_path = Some(args.drain(..2).nth(1).unwrap()),
            Some("--db") if args.len() >= 2 => db_override = Some(args.drain(..2).nth(1).unwrap()),
            _ => break,
        }
    }
    let result = Config::load(config_path.as_deref()).and_then(|mut c| {
        if let Some(d) = db_override {
            c.database = d.into();
        }
        run(&c, &args)
    });
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e}");
            ExitCode::FAILURE
        }
    }
}

fn need(args: &[String], i: usize) -> Result<&str, String> {
    args.get(i).map(String::as_str).ok_or_else(|| USAGE.to_string())
}

/// The value after `--flag`, if present.
fn flag<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).map(String::as_str)
}

fn prompt(q: &str) -> Result<String, String> {
    print!("{q}");
    std::io::stdout().flush().ok();
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line).map_err(|e| e.to_string())?;
    Ok(line.trim().to_string())
}

fn date(ms: i64) -> String {
    util::utc_date(ms)[..16].replace('T', " ")
}

fn run(cfg: &Config, args: &[String]) -> Result<(), String> {
    let e = |x: rusqlite::Error| x.to_string();
    let cmd = args.first().map(String::as_str).unwrap_or("help");
    if matches!(cmd, "help" | "--help" | "-h") {
        print!("{USAGE}");
        return Ok(());
    }
    if cmd == "health" {
        return health(&cfg.listen);
    }
    let mut conn = db::open(&cfg.database.to_string_lossy()).map_err(e)?;
    let user = |conn: &rusqlite::Connection, name: &str| -> Result<String, String> {
        admin::user_id(conn, name).map_err(e)?.ok_or_else(|| format!("no user {name} (see `spice-server users`)"))
    };
    match cmd {
        "serve" => {
            let listen = flag(args, "--listen").unwrap_or(&cfg.listen).to_string();
            if let Some(u) = &cfg.public_url
                && u.starts_with("http://")
            {
                eprintln!(
                    "warning: public_url is plain http, so tokens cross the network unencrypted. Fine on a home \
                     network you trust; otherwise put HTTPS in front (see README)."
                );
            }
            let rt = tokio::runtime::Runtime::new().map_err(|x| x.to_string())?;
            rt.block_on(async move {
                let state = http::AppState::configured(
                    conn,
                    cfg.public_url.clone(),
                    cfg.invite_expire_days,
                    cfg.web_app_url.clone(),
                    cfg.android_apk_url.clone(),
                    cfg.log_updates,
                );
                // Purge 90-day-old tombstones once a day.
                let st = state.clone();
                tokio::spawn(async move {
                    let mut iv = tokio::time::interval(std::time::Duration::from_secs(86_400));
                    loop {
                        iv.tick().await;
                        let st = st.clone();
                        let n = tokio::task::spawn_blocking(move || admin::purge(&mut st.0.db(), 90)).await;
                        if let Ok(Ok(n)) = n
                            && n > 0
                        {
                            eprintln!("purged {n} tombstones");
                        }
                    }
                });
                let listener = tokio::net::TcpListener::bind(&listen).await.map_err(|x| x.to_string())?;
                eprintln!("spice-server listening on http://{listen} (database {})", cfg.database.display());
                http::serve(listener, http::router(state), shutdown_signal()).await.map_err(|x| x.to_string())?;
                eprintln!("spice-server stopped");
                Ok(())
            })
        }
        "invite" => {
            let url = cfg.public_url.clone().ok_or_else(|| {
                "set public_url in spice-server.toml first: it's the address phones use to reach this server"
                    .to_string()
            })?;
            let days = flag(args, "--days")
                .map(|d| {
                    d.parse::<i64>().ok().filter(|d| (1..=365).contains(d)).ok_or("--days needs a number from 1 to 365")
                })
                .transpose()?;
            let uses =
                flag(args, "--uses").map(|d| d.parse::<i64>().map_err(|_| "--uses needs a number")).transpose()?;
            let group = args.iter().any(|a| a == "--group");
            let revoke = args.iter().any(|a| a == "--revoke");
            let existing = match flag(args, "--user") {
                Some(u) => Some((user(&conn, u)?, u.to_string())),
                None => None,
            };
            if revoke && (existing.is_none() || group) {
                return Err("--revoke goes with --user: it replaces that person's phones".into());
            }
            if revoke && uses.is_some_and(|u| u > 1) {
                return Err("--revoke is for one replacement phone; leave out --uses".into());
            }
            let name = if group || existing.is_some() {
                None
            } else {
                let given = args.get(1).filter(|a| !a.starts_with("--")).cloned();
                let n = match given {
                    Some(n) => n,
                    None => prompt("Their name (shown when you share lists with them): ")?,
                };
                if n.is_empty() {
                    return Err("a name is needed (or use --group)".into());
                }
                Some(n)
            };
            let inv = invite::NewInvite {
                user_id: existing.as_ref().map(|(id, _)| id.as_str()),
                name: name.as_deref(),
                uses: uses.unwrap_or(if group { 100 } else { 1 }),
                expire_days: days.unwrap_or(cfg.invite_expire_days),
                revoke_others: revoke,
            };
            let signed_out = match (&existing, revoke) {
                (Some((id, _)), true) => invite::sign_out_all(&conn, id).map_err(e)?,
                _ => 0,
            };
            let pwa = args.iter().any(|a| a == "--pwa");
            let web = cfg.web_app_url.clone();
            if pwa && web.is_none() {
                return Err("--pwa needs web_app_url in spice-server.toml: where the web app is hosted".into());
            }
            let code = invite::create(&conn, &inv).map_err(e)?;
            let link = match (&web, pwa) {
                (Some(w), true) => invite::web_link(w, &url, &code, inv.is_group()),
                _ => invite::share_link(&url, &code, inv.is_group()),
            };
            let who = match (&existing, &name) {
                (Some((_, u)), _) if revoke => format!("a replacement phone for {u}"),
                (Some((_, u)), _) => format!("another phone for {u}"),
                (None, Some(n)) => n.clone(),
                (None, None) => format!("a group ({} uses)", inv.uses),
            };
            println!("\nInvite for {who}, valid for {} days.", inv.expire_days);
            if let (true, Some((_, u))) = (revoke, &existing) {
                println!("Signed out {signed_out} device(s) of {u}'s and cancelled their other unused invites.");
            }
            println!();
            print!("{}", invite::terminal_qr(&link));
            if pwa {
                println!(
                    "\nScan it with the phone's camera to open Spice for the web, or send them this link:\n\n  {link}\n"
                );
            } else {
                println!("\nScan it with the phone's camera or in Spice, or send them this link:\n\n  {link}\n");
                println!(
                    "It opens a page offering the Spice app{}.",
                    if web.is_some() { " or Spice for the web" } else { "" }
                );
            }
            println!("Or enter by hand:\n  Server: {url}\n  Code:   {code}\n");
            Ok(())
        }
        "invites" => {
            for i in admin::invites(&conn).map_err(e)? {
                let state = if i.remaining <= 0 {
                    "used up".to_string()
                } else if i.expires_at <= util::now_ms() {
                    "expired".to_string()
                } else {
                    format!("{} left, until {}", i.remaining, date(i.expires_at))
                };
                let used = if i.used_by.is_empty() { String::new() } else { format!("; used by {}", i.used_by) };
                println!("{}  {}  ({state}{used})", i.id, util::safe(&i.kind));
            }
            Ok(())
        }
        "uninvite" => match admin::uninvite(&conn, need(args, 1)?).map_err(e)? {
            0 => Err("no such invite".into()),
            _ => {
                println!("cancelled");
                Ok(())
            }
        },
        "devices" => {
            let id = user(&conn, need(args, 1)?)?;
            for (dev, label, created) in admin::devices(&conn, &id).map_err(e)? {
                println!("{dev}  {}  (since {})", util::safe(&label), date(created));
            }
            Ok(())
        }
        "revoke" => {
            let id = user(&conn, need(args, 1)?)?;
            match admin::revoke(&conn, &id, need(args, 2)?).map_err(e)? {
                0 => Err("no such device (see `spice-server devices USER`)".into()),
                n => {
                    println!("signed out {n} device{}", if n == 1 { "" } else { "s" });
                    let open: Vec<_> = admin::invites(&conn)
                        .map_err(e)?
                        .into_iter()
                        .filter(|i| {
                            i.is_live()
                                && (i.user_id.as_deref() == Some(id.as_str())
                                    || i.made_by.as_deref() == Some(id.as_str()))
                        })
                        .collect();
                    if !open.is_empty() {
                        println!("\nInvites that device made in the app were cancelled. These are still open:");
                        for i in &open {
                            println!("  {}  {}", i.id, util::safe(&i.kind));
                        }
                        println!(
                            "If one might have been on the lost phone, cancel it with `spice-server uninvite ID`. \
                             Also check `spice-server devices` for devices someone may have added with an invite."
                        );
                    }
                    Ok(())
                }
            }
        }
        "adduser" => {
            let (id, token) = admin::add_user(&conn, need(args, 1)?, need(args, 2)?).map_err(e)?;
            println!("user {} created, account id {id}\ntoken: {token}", need(args, 1)?);
            Ok(())
        }
        "deluser" => {
            let username = need(args, 1)?;
            let id = user(&conn, username)?;
            if !args.iter().any(|a| a == "--yes") {
                let lists = admin::lists(&conn, &id).map_err(e)?;
                let devices = admin::devices(&conn, &id).map_err(e)?;
                println!(
                    "This deletes {username} for good: {} list(s), their catalogue, and {} signed-in device(s).",
                    lists.len(),
                    devices.len()
                );
                if prompt(&format!("Type {username} to confirm: "))? != username {
                    return Err("not deleted".into());
                }
            }
            let d = admin::delete_user(&mut conn, &id).map_err(e)?;
            println!(
                "deleted {username}: {} object(s), {} device(s) signed out, unshared from {} of other people's lists",
                d.objects, d.devices, d.unshared
            );
            Ok(())
        }
        "token" => {
            let id = user(&conn, need(args, 1)?)?;
            let token = admin::new_token(&conn, &id, args.get(2).map(String::as_str).unwrap_or("cli")).map_err(e)?;
            println!("{token}");
            Ok(())
        }
        "users" => {
            for u in admin::list_users(&conn).map_err(e)? {
                let tag = if u.is_admin { "  admin" } else { "" };
                let how = match (&u.invite_id, &u.invited_by) {
                    (Some(i), Some(by)) => format!("  (invite {i}, made by {by} in the app)"),
                    (Some(i), None) => format!("  (invite {i})"),
                    _ => String::new(),
                };
                println!("{}  {}  ({}){tag}{how}", u.id, u.username, util::safe(&u.display_name));
            }
            Ok(())
        }
        "admin" => {
            let username = need(args, 1)?;
            let id = user(&conn, username)?;
            let on = !args.iter().any(|a| a == "--off");
            admin::set_admin(&conn, &id, on).map_err(e)?;
            if on {
                println!("{username} is an admin: Settings → Sync in their app can now make invites for new people.");
            } else {
                let n = admin::cancel_group_invites_by(&conn, &id).map_err(e)?;
                println!("{username} is no longer an admin. Cancelled {n} unused group invite(s) they made.");
            }
            Ok(())
        }
        "lists" => {
            let id = user(&conn, need(args, 1)?)?;
            for (lid, name, who) in admin::lists(&conn, &id).map_err(e)? {
                let shared = if who.is_empty() { String::new() } else { format!("  shared with {}", who.join(", ")) };
                println!("{lid}  {}{}", util::safe(&name), util::safe(&shared));
            }
            Ok(())
        }
        "share" | "unshare" => {
            let owner = user(&conn, need(args, 1)?)?;
            let which = need(args, 2)?;
            let sharee = user(&conn, need(args, 3)?)?;
            let lists = admin::lists(&conn, &owner).map_err(e)?;
            let list = lists
                .iter()
                .find(|(id, name, _)| id == which || name.eq_ignore_ascii_case(which))
                .ok_or_else(|| format!("{} has no list {which}", need(args, 1).unwrap_or("")))?;
            let rights = if cmd == "unshare" { None } else { Some(!args.iter().any(|a| a == "--read-only")) };
            if cmd == "share" && !args.iter().any(|a| a == "--yes") {
                // Usernames are first come, first served: show exactly who this is before granting access.
                let (display, devices) = admin::describe_user(&conn, &sharee).map_err(e)?;
                println!(
                    "Share \"{}\" with {} \"{}\" (account {sharee}, {devices} device(s)){}?",
                    util::safe(&list.1),
                    need(args, 3)?,
                    util::safe(&display),
                    if rights == Some(false) { ", read-only" } else { "" }
                );
                if !prompt("Type y to confirm: ")?.eq_ignore_ascii_case("y") {
                    return Err("not shared".into());
                }
            }
            admin::share(&mut conn, &owner, &list.0, &sharee, rights).map_err(e)?;
            println!("{} {}", if cmd == "share" { "shared" } else { "unshared" }, util::safe(&list.1));
            Ok(())
        }
        "purge" => {
            let days = args.get(1).and_then(|d| d.parse().ok()).unwrap_or(90);
            println!("purged {}", admin::purge(&mut conn, days).map_err(e)?);
            Ok(())
        }
        _ => Err(USAGE.to_string()),
    }
}

/// Ctrl-C or SIGTERM (what `docker stop` / `podman stop` send).
async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {}
        _ = term => {}
    }
}

/// `spice-server health`: ask the running server's /health over loopback.
fn health(listen: &str) -> Result<(), String> {
    use std::io::{Read, Write as _};
    use std::net::{SocketAddr, TcpStream};
    let addr: SocketAddr = listen.parse().map_err(|_| format!("can't parse listen address {listen}"))?;
    let addr = if addr.ip().is_unspecified() { SocketAddr::from(([127, 0, 0, 1], addr.port())) } else { addr };
    let t = std::time::Duration::from_secs(5);
    let mut s = TcpStream::connect_timeout(&addr, t).map_err(|x| x.to_string())?;
    s.set_read_timeout(Some(t)).ok();
    s.write_all(b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n").map_err(|x| x.to_string())?;
    let mut buf = String::new();
    s.read_to_string(&mut buf).map_err(|x| x.to_string())?;
    if buf.starts_with("HTTP/1.1 200") { Ok(()) } else { Err(buf.lines().next().unwrap_or("no answer").to_string()) }
}
