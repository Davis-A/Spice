//! HTTP endpoints: the JMAP session, the API, EventSource push, sign-up and a health check, plus the
//! connection handling that keeps one client from tying the server up (timeouts and caps).

use crate::jmap::{self, User};
use crate::types::{CORE, INVITES, LIBRARY, LISTS, PRINCIPALS};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, FromRequestParts, Query, State},
    http::{HeaderMap, StatusCode, header, request::Parts},
    response::{
        IntoResponse, Response,
        sse::{Event, Sse},
    },
    routing::{get, post},
};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap},
    convert::Infallible,
    pin::Pin,
    sync::{
        Arc, Mutex, MutexGuard, Weak,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    task::{Context, Poll},
    time::Duration,
};
use tokio::sync::{Semaphore, broadcast};
use tokio_stream::{
    StreamExt,
    wrappers::{BroadcastStream, IntervalStream, errors::BroadcastStreamRecvError},
};

/// Largest JMAP request body, also advertised in the session as maxSizeRequest.
pub const MAX_REQUEST_BYTES: usize = 4_000_000;
/// Open EventSource streams per device token.
const MAX_STREAMS_PER_TOKEN: usize = 8;
/// Concurrent connections; more wait in the listen backlog.
const MAX_CONNECTIONS: usize = 512;
/// A client must send a request's headers within this long.
const HEADER_TIMEOUT: Duration = Duration::from_secs(10);
/// A connection with no traffic either way for this long is closed. EventSource pings keep streams alive.
const IDLE_TIMEOUT: Duration = Duration::from_secs(120);

/// A committed change: who gets told, and about which types.
#[derive(Clone, Debug)]
pub struct Push {
    pub account: String,
    pub to: Vec<(String, BTreeMap<&'static str, String>)>,
}

pub struct Inner {
    pub db: Mutex<Connection>,
    pub push: broadcast::Sender<Arc<Push>>,
    /// When set, session URLs are built from it rather than from the request's Host header.
    pub public_url: Option<String>,
    /// How long people invites made in the app last (the config's invites.expire_days).
    pub invite_days: i64,
    /// Where the web app is hosted (the config's web_app_url), for the invite page.
    pub web_app_url: Option<String>,
    /// Where the Android APK can be downloaded (the config's android_apk_url), for the invite page.
    pub android_apk_url: Option<String>,
    /// Log every update request in full (the config's log_updates).
    pub log_updates: bool,
    streams: Mutex<HashMap<String, usize>>,
    joins: Semaphore,
    failed_joins: Mutex<(u64, u64)>,
    failed_auths: Mutex<(u64, u64)>,
    invite_limit: InviteLimit,
    limited_invites: Mutex<(u64, u64)>,
}

impl Inner {
    /// The database, even if an earlier panic poisoned the lock: transactions roll back when dropped, so the
    /// connection is still consistent.
    pub fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Clone)]
pub struct AppState(pub Arc<Inner>);

impl AppState {
    pub fn new(conn: Connection) -> Self {
        Self::with_public_url(conn, None)
    }

    pub fn with_public_url(conn: Connection, public_url: Option<String>) -> Self {
        Self::configured(conn, public_url, 7, None, None, true)
    }

    pub fn configured(
        conn: Connection,
        public_url: Option<String>,
        invite_days: i64,
        web_app_url: Option<String>,
        android_apk_url: Option<String>,
        log_updates: bool,
    ) -> Self {
        let (tx, _) = broadcast::channel(256);
        AppState(Arc::new(Inner {
            db: Mutex::new(conn),
            push: tx,
            public_url,
            invite_days,
            web_app_url,
            android_apk_url,
            log_updates,
            streams: Mutex::new(HashMap::new()),
            joins: Semaphore::new(4),
            failed_joins: Mutex::new((0, 0)),
            failed_auths: Mutex::new((0, 0)),
            invite_limit: InviteLimit::default(),
            limited_invites: Mutex::new((0, 0)),
        }))
    }

    /// Run blocking database work off the async threads.
    async fn blocking<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Inner) -> T + Send + 'static,
    ) -> Result<T, tokio::task::JoinError> {
        let inner = self.0.clone();
        tokio::task::spawn_blocking(move || f(&inner)).await
    }
}

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/.well-known/jmap", get(session))
        .route("/jmap", post(api))
        .route("/eventsource", get(eventsource))
        .route("/join", get(join_page).post(join).layer(DefaultBodyLimit::max(4096)))
        .route("/invite", post(self_invite).layer(DefaultBodyLimit::max(4096)))
        .route("/health", get(health))
        .layer(DefaultBodyLimit::max(MAX_REQUEST_BYTES))
        .layer(axum::middleware::from_fn(cors))
        .with_state(state)
}

/// CORS, so the web app (spice-pwa) can be served from anywhere, GitHub Pages included. Any origin is allowed:
/// auth is a bearer token the page must already hold, never a cookie, so another site gains nothing it couldn't
/// do with curl. Preflights are answered here, before routing.
async fn cors(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let headers = [
        (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
        (header::ACCESS_CONTROL_ALLOW_HEADERS, "authorization, content-type, accept, last-event-id"),
        (header::ACCESS_CONTROL_ALLOW_METHODS, "GET, POST, OPTIONS"),
        (header::ACCESS_CONTROL_MAX_AGE, "86400"),
    ];
    if req.method() == axum::http::Method::OPTIONS {
        return (StatusCode::NO_CONTENT, headers).into_response();
    }
    let mut resp = next.run(req).await;
    for (k, v) in headers {
        resp.headers_mut().insert(k, axum::http::HeaderValue::from_static(v));
    }
    resp
}

pub struct Auth {
    pub user: User,
    pub token_hash: String,
    /// The device's label, from when it joined.
    pub device: String,
    /// May invite new people from the app.
    pub is_admin: bool,
}

impl Auth {
    /// `"alice" on "Pixel 9"`, quoted so nothing in a name can forge log text.
    fn who(&self) -> String {
        format!("{:?} on {:?}", self.user.username, self.device)
    }
}

fn unauthorized() -> Response {
    (StatusCode::UNAUTHORIZED, [(header::WWW_AUTHENTICATE, "Bearer realm=\"spice\"")], "unauthorized").into_response()
}

fn internal(e: impl std::fmt::Display) -> Response {
    let id = crate::util::log_internal(&e);
    (StatusCode::INTERNAL_SERVER_ERROR, format!("internal error {id}")).into_response()
}

/// The user, device label and admin flag behind a token.
fn token_user(db: &Connection, hash: &str) -> rusqlite::Result<Option<(User, String, bool)>> {
    db.query_row(
        "SELECT u.id, u.username, u.display_name, t.label, u.is_admin FROM tokens t JOIN users u ON u.id = t.user_id
         WHERE t.hash = ?",
        [hash],
        |r| Ok((User { id: r.get(0)?, username: r.get(1)?, display_name: r.get(2)? }, r.get(3)?, r.get(4)?)),
    )
    .optional()
}

impl FromRequestParts<AppState> for Auth {
    type Rejection = Response;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let token = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .ok_or_else(unauthorized)?;
        let hash = crate::util::sha256_hex(token.trim());
        let h = hash.clone();
        let user = state.blocking(move |i| token_user(&i.db(), &h)).await.map_err(internal)?.map_err(internal)?;
        match user {
            Some((user, device, is_admin)) => Ok(Auth { user, token_hash: hash, device, is_admin }),
            None => {
                // Usually a phone that was signed out (revoked, or replaced by a replacement-phone invite).
                every_minute(&state.0.failed_auths, "request(s) with an unknown or signed-out device token");
                Err(unauthorized())
            }
        }
    }
}

fn base_url(state: &AppState, headers: &HeaderMap) -> String {
    if let Some(u) = &state.0.public_url {
        return u.clone();
    }
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("localhost");
    let proto = match headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok()) {
        Some("https") => "https",
        _ => "http",
    };
    format!("{proto}://{host}")
}

async fn session(State(state): State<AppState>, headers: HeaderMap, Auth { user, is_admin, .. }: Auth) -> Response {
    let base = base_url(&state, &headers);
    let id = user.id.clone();
    let r = state
        .blocking(move |i| -> rusqlite::Result<_> {
            let db = i.db();
            Ok((jmap::visible_accounts(&db, &id)?, jmap::session_state(&db, &id)?))
        })
        .await;
    let (shared, session_state) = match r {
        Ok(Ok(x)) => x,
        Ok(Err(e)) => return internal(e),
        Err(e) => return internal(e),
    };
    let mut accounts = serde_json::Map::new();
    accounts.insert(
        user.id.clone(),
        json!({"name": user.display_name, "isPersonal": true, "isReadOnly": false,
               "accountCapabilities": {LISTS: {}, LIBRARY: {}, PRINCIPALS: {"currentUserPrincipalId": user.id}}}),
    );
    for (id, name, may_write) in shared {
        accounts.insert(
            id,
            json!({"name": name, "isPersonal": false, "isReadOnly": !may_write, "accountCapabilities": {LISTS: {}}}),
        );
    }
    Json(json!({
        "capabilities": {
            CORE: {
                "maxSizeUpload": 0, "maxConcurrentUpload": 1, "maxSizeRequest": MAX_REQUEST_BYTES,
                "maxConcurrentRequests": 4, "maxCallsInRequest": jmap::MAX_CALLS,
                "maxObjectsInGet": jmap::MAX_OBJECTS_IN_GET, "maxObjectsInSet": jmap::MAX_OBJECTS_IN_SET,
                "collationAlgorithms": [],
            },
            LISTS: {}, LIBRARY: {}, PRINCIPALS: {},
            INVITES: {"mayInvitePeople": is_admin},
        },
        "accounts": accounts,
        "primaryAccounts": {LISTS: user.id, LIBRARY: user.id},
        "username": user.username,
        "apiUrl": format!("{base}/jmap"),
        "downloadUrl": format!("{base}/download/{{accountId}}/{{blobId}}/{{name}}?accept={{type}}"),
        "uploadUrl": format!("{base}/upload/{{accountId}}/"),
        "eventSourceUrl": format!("{base}/eventsource?types={{types}}&closeafter={{closeafter}}&ping={{ping}}"),
        "state": session_state,
    }))
    .into_response()
}

async fn api(State(state): State<AppState>, auth: Auth, body: Bytes) -> Response {
    let who = auth.who();
    let user = auth.user;
    let problem = |v: Value| {
        (StatusCode::BAD_REQUEST, [(header::CONTENT_TYPE, "application/problem+json")], v.to_string()).into_response()
    };
    let req: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return problem(
                json!({"type": "urn:ietf:params:jmap:error:notJSON", "status": 400, "detail": e.to_string()}),
            );
        }
    };
    let result = state
        .blocking(move |inner| -> Result<Result<Value, jmap::RequestError>, rusqlite::Error> {
            let mut db = inner.db();
            let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let (resp, fx) = match jmap::process(&tx, &user, &req) {
                Ok(x) => x,
                Err(e) => {
                    crate::util::log(format!("{who} bad request: {}", e.to_json()["detail"]));
                    return Ok(Err(e));
                }
            };
            let mut pushes = Vec::new();
            for (account, types) in &fx.changed {
                pushes.push(Push { to: jmap::deliveries(&tx, account, types, &fx)?, account: account.clone() });
            }
            tx.commit()?;
            for p in pushes {
                let _ = inner.push.send(Arc::new(p));
            }
            let client = client_of(&req);
            crate::util::log(format!("{who}{client} {}", summarise(&req, &resp)));
            if inner.log_updates {
                for line in update_lines(&req, &resp) {
                    crate::util::log(format!("{who}{client} {line}"));
                }
            }
            for line in &fx.log {
                crate::util::log(line);
            }
            Ok(Ok(resp))
        })
        .await;
    match result {
        Ok(Ok(Ok(v))) => Json(v).into_response(),
        Ok(Ok(Err(e))) => problem(e.to_json()),
        Ok(Err(e)) => internal(e),
        Err(e) => internal(e),
    }
}

/// " [android a790683]": the app and its version, as the request gives them (`client`, `client_git_version`;
/// Spice's own additions, which other JMAP servers ignore). Empty for clients that don't say.
fn client_of(req: &Value) -> String {
    let field = |k: &str| {
        req.get(k).and_then(Value::as_str).map(|s| crate::util::safe(&s.chars().take(40).collect::<String>()))
    };
    match (field("client"), field("client_git_version")) {
        (None, None) => String::new(),
        (c, v) => format!(" [{}]", [c, v].into_iter().flatten().collect::<Vec<_>>().join(" ")),
    }
}

/// The longest request body logged in full; longer ones (a first upload) are cut, saying by how much.
const MAX_LOGGED_BODY: usize = 256 * 1024;

/// With log_updates: for a request that changes anything (any `/set`), the request itself, so the log shows exactly
/// what changed, and anything the server refused, with why.
fn update_lines(req: &Value, resp: &Value) -> Vec<String> {
    let calls = req["methodCalls"].as_array().map(Vec::as_slice).unwrap_or_default();
    if !calls.iter().any(|c| c[0].as_str().is_some_and(|n| n.ends_with("/set"))) {
        return Vec::new();
    }
    let mut body = req.to_string();
    if body.len() > MAX_LOGGED_BODY {
        let mut cut = MAX_LOGGED_BODY;
        while !body.is_char_boundary(cut) {
            cut -= 1;
        }
        let more = body.len() - cut;
        body.truncate(cut);
        body.push_str(&format!("… ({more} more bytes)"));
    }
    let mut lines = vec![format!("update: {}", crate::util::safe(&body))];
    for r in resp["methodResponses"].as_array().map(Vec::as_slice).unwrap_or_default() {
        let refused: serde_json::Map<String, Value> = ["notCreated", "notUpdated", "notDestroyed"]
            .iter()
            .filter_map(|k| {
                r[1].get(*k)
                    .filter(|v| v.as_object().is_some_and(|m| !m.is_empty()))
                    .map(|v| (k.to_string(), v.clone()))
            })
            .collect();
        if !refused.is_empty() {
            lines.push(format!(
                "refused by {}: {}",
                r[0].as_str().unwrap_or("?"),
                crate::util::safe(&Value::Object(refused).to_string())
            ));
        }
    }
    lines
}

/// One line about a JMAP request for the log: what the device sent and what it was given.
/// "synced: sent 2 (1 new, 1 changed), received 3" or "synced, nothing new".
fn summarise(req: &Value, resp: &Value) -> String {
    let len = |v: &Value| match v {
        Value::Object(m) => m.len(),
        Value::Array(a) => a.len(),
        _ => 0,
    };
    let (mut new, mut changed, mut deleted, mut rejected) = (0, 0, 0, 0);
    let (mut received, mut fetched, mut errors) = (0, 0, 0);
    let mut people = false;
    let calls = req["methodCalls"].as_array().map(Vec::as_slice).unwrap_or_default();
    for r in resp["methodResponses"].as_array().map(Vec::as_slice).unwrap_or_default() {
        let (name, v) = (r[0].as_str().unwrap_or_default(), &r[1]);
        let asked = calls.iter().find(|c| c[2] == r[2]).map(|c| &c[1]);
        match name.rsplit_once('/').map(|(_, m)| m) {
            _ if name == "error" => errors += 1,
            _ if name == "Principal/get" => people = true,
            Some("set") => {
                new += len(&v["created"]);
                changed += len(&v["updated"]);
                deleted += len(&v["destroyed"]);
                rejected += len(&v["notCreated"]) + len(&v["notUpdated"]) + len(&v["notDestroyed"]);
            }
            Some("changes") => received += len(&v["created"]) + len(&v["updated"]) + len(&v["destroyed"]),
            // A /get without ids (and not taking them from an earlier /changes) is a full download: a first sync, or
            // catching up after a reset.
            Some("get")
                if asked.is_some_and(|a| a.get("ids").is_none_or(Value::is_null) && a.get("#ids").is_none()) =>
            {
                fetched += len(&v["list"])
            }
            _ => {}
        }
    }
    let mut parts = Vec::new();
    let sent = new + changed + deleted;
    if sent > 0 {
        let kinds: Vec<String> = [(new, "new"), (changed, "changed"), (deleted, "deleted")]
            .iter()
            .filter(|(n, _)| *n > 0)
            .map(|(n, k)| format!("{n} {k}"))
            .collect();
        parts.push(format!("sent {sent} ({})", kinds.join(", ")));
    }
    if rejected > 0 {
        parts.push(format!("{rejected} rejected"));
    }
    if received > 0 {
        parts.push(format!("received {received}"));
    }
    if fetched > 0 {
        parts.push(format!("downloaded {fetched}"));
    }
    if errors > 0 {
        parts.push(format!("{errors} error(s)"));
    }
    if people {
        parts.push("looked up who to share with".into());
    }
    if parts.is_empty() { "synced, nothing new".into() } else { format!("synced: {}", parts.join(", ")) }
}

/// Counts a token's open streams; the count drops when the stream does.
struct StreamSlot {
    state: AppState,
    token: String,
    who: String,
    opened: std::time::Instant,
}

impl Drop for StreamSlot {
    fn drop(&mut self) {
        let mins = self.opened.elapsed().as_secs() / 60;
        let took = if mins < 1 {
            "under a minute".to_string()
        } else if mins < 120 {
            format!("{mins} min")
        } else {
            format!("{} h", mins / 60)
        };
        crate::util::log(format!("{} stopped live updates after {took}", self.who));
        let mut m = self.state.0.streams.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(n) = m.get_mut(&self.token) {
            *n -= 1;
            if *n == 0 {
                m.remove(&self.token);
            }
        }
    }
}

/// RFC 8620 §7.3 push over EventSource.
async fn eventsource(State(state): State<AppState>, auth: Auth, Query(q): Query<HashMap<String, String>>) -> Response {
    let who = auth.who();
    let Auth { user, token_hash, .. } = auth;
    {
        let mut m = state.0.streams.lock().unwrap_or_else(|e| e.into_inner());
        let n = m.entry(token_hash.clone()).or_default();
        if *n >= MAX_STREAMS_PER_TOKEN {
            return (StatusCode::TOO_MANY_REQUESTS, "too many open streams").into_response();
        }
        *n += 1;
    }
    crate::util::log(format!("{who} started live updates"));
    let slot = StreamSlot { state: state.clone(), token: token_hash.clone(), who, opened: std::time::Instant::now() };

    let types: Option<Vec<String>> =
        q.get("types").filter(|t| t.as_str() != "*").map(|t| t.split(',').map(str::to_string).collect());
    let close_after_state = q.get("closeafter").is_some_and(|c| c == "state");
    // Always ping, at least once a minute: it keeps idle connections from being cut and lets a revoked
    // token's stream notice and close.
    let ping: u64 = match q.get("ping").and_then(|p| p.parse::<u64>().ok()) {
        Some(p) if p > 0 => p.clamp(10, 60),
        _ => 60,
    };

    // Revoked tokens: re-check every 30 s and end the stream once the token is gone.
    let alive = Arc::new(AtomicBool::new(true));
    let watch: Weak<AtomicBool> = Arc::downgrade(&alive);
    let st = state.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            let Some(flag) = watch.upgrade() else { break };
            let h = token_hash.clone();
            let still = st.blocking(move |i| token_user(&i.db(), &h).map(|u| u.is_some())).await;
            if !matches!(still, Ok(Ok(true))) {
                flag.store(false, Ordering::Relaxed);
                break;
            }
        }
    });

    let user_id = user.id.clone();
    let states = BroadcastStream::new(state.0.push.subscribe()).filter_map(move |msg| {
        let p = match msg {
            Ok(p) => p,
            // Fell behind and missed some: tell the client to sync, which catches it up.
            Err(BroadcastStreamRecvError::Lagged(_)) => {
                let body = json!({"@type": "StateChange", "changed": {}});
                return Some((true, Event::default().event("state").data(body.to_string())));
            }
        };
        let (_, mine) = p.to.iter().find(|(who, _)| *who == user_id)?;
        let changed: serde_json::Map<String, Value> = mine
            .iter()
            .filter(|(t, _)| types.as_ref().is_none_or(|ts| ts.iter().any(|x| x == *t)))
            .map(|(t, s)| (t.to_string(), Value::String(s.clone())))
            .collect();
        if changed.is_empty() {
            return None;
        }
        let body = json!({"@type": "StateChange", "changed": {p.account.clone(): changed}});
        Some((true, Event::default().event("state").data(body.to_string())))
    });
    let mut iv = tokio::time::interval(Duration::from_secs(ping));
    iv.reset(); // first tick after one interval, not immediately
    let pings = IntervalStream::new(iv)
        .map(move |_| (false, Event::default().event("ping").data(format!("{{\"interval\":{ping}}}"))));
    let mut done = false;
    let stream = states.merge(pings).map_while(move |(is_state, ev)| {
        let _slot = &slot;
        if done || !alive.load(Ordering::Relaxed) {
            return None;
        }
        if is_state && close_after_state {
            done = true;
        }
        Some(Ok::<_, Infallible>(ev))
    });
    Sse::new(stream).into_response()
}

async fn health(State(state): State<AppState>) -> Response {
    let check = state.blocking(|i| i.db().query_row("SELECT 1", [], |r| r.get::<_, i64>(0)));
    match tokio::time::timeout(Duration::from_secs(3), check).await {
        Ok(Ok(Ok(1))) => "ok".into_response(),
        _ => (StatusCode::SERVICE_UNAVAILABLE, "database not responding").into_response(),
    }
}

/// Swap an invite code for a device token (SYNC.md, "Signing in"). The only endpoint that needs no token.
/// Body: `{"code": "...", "device": "Pixel 9", "name": "Sam"}` (`name` only for group invites).
async fn join(State(state): State<AppState>, body: Bytes) -> Response {
    let Ok(_permit) = state.0.joins.try_acquire() else {
        return (StatusCode::TOO_MANY_REQUESTS, Json(json!({"type": "busy", "detail": "try again shortly"})))
            .into_response();
    };
    let req: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    let field = |k: &str| req.get(k).and_then(Value::as_str).map(str::to_string);
    let Some(code) = field("code") else {
        return (StatusCode::BAD_REQUEST, Json(json!({"type": "invalidRequest", "detail": "code is required"})))
            .into_response();
    };
    let (device, name) = (field("device").unwrap_or_default(), field("name"));
    let result = state.blocking(move |i| crate::invite::redeem(&mut i.db(), &code, &device, name.as_deref())).await;
    match result {
        Ok(Ok(Ok(j))) => {
            // One line per join, matching the ids `invites` shows, so accounts can be traced to an invite later.
            // Names are quoted with {:?} so nothing in them can forge log text.
            let now = crate::util::utc_date(crate::util::now_ms());
            let (user, invite, device) = (&j.username, &j.invite_id, &j.device);
            let by = match &j.made_by {
                Some((name, id)) => format!(" (made by {name:?} [{id}] in the app)"),
                None => " (made on the server)".to_string(),
            };
            let uid = &j.user_id;
            if j.new_account {
                eprintln!("{now} user {user:?} [{uid}] signed up with invite {invite:?}{by} on device {device:?}");
            } else {
                eprintln!("{now} user {user:?} [{uid}] added device {device:?} with invite {invite:?}{by}");
            }
            if j.revoked > 0 {
                eprintln!("{now} user {user:?}: signed out {} other device(s) (replacement-phone invite)", j.revoked);
            }
            Json(json!({
                "token": j.token, "username": j.username, "name": j.display_name, "accountId": j.user_id,
            }))
            .into_response()
        }
        Ok(Ok(Err(crate::invite::JoinError::NameRequired))) => {
            (StatusCode::BAD_REQUEST, Json(json!({"type": "nameRequired", "detail": "this invite needs your name"})))
                .into_response()
        }
        Ok(Ok(Err(crate::invite::JoinError::Invalid))) => {
            note_failed_join(&state);
            // Codes are 100 random bits; the pause just makes guessing pointless as well as hopeless.
            tokio::time::sleep(Duration::from_millis(750)).await;
            (
                StatusCode::FORBIDDEN,
                Json(json!({"type": "invalidInvite", "detail": "this invite has expired or been used up"})),
            )
                .into_response()
        }
        Ok(Err(e)) => internal(e),
        Err(e) => internal(e),
    }
}

/// `POST /invite {kind, signOutOthers}`: make an invite from the app.
///
/// * `"kind": "device"` (the default): sign another device into your own account, once, within the hour. With
///   `signOutOthers` (moving to a new phone), using it signs out every other device, this one included.
/// * `"kind": "people"`: a group invite for new people, 100 uses. Admins only (`spice-server admin`); anyone else
///   gets 403.
async fn self_invite(State(state): State<AppState>, auth: Auth, body: Bytes) -> Response {
    use crate::invite::{AppInvite, AppInviteError};
    let bad = |detail: &str| {
        (StatusCode::BAD_REQUEST, Json(json!({"type": "invalidArguments", "detail": detail}))).into_response()
    };
    let Ok(Value::Object(req)) = serde_json::from_slice::<Value>(&body) else {
        return bad("the body must be a JSON object");
    };
    let sign_out = match req.get("signOutOthers") {
        None => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return bad("signOutOthers must be true or false"),
    };
    let kind = match req.get("kind") {
        None => AppInvite::Device { revoke_others: sign_out },
        Some(Value::String(k)) if k == "device" => AppInvite::Device { revoke_others: sign_out },
        Some(Value::String(k)) if k == "people" => AppInvite::People { expire_days: state.0.invite_days },
        Some(_) => return bad("kind must be \"device\" or \"people\""),
    };
    let who = format!("{} [{}]", auth.who(), auth.user.id);
    // A few a person can need; more is someone hammering it (and filling the log).
    if !state.0.invite_limit.allow(&auth.user.id) {
        every_minute(&state.0.limited_invites, "invite request(s) refused: over the hourly limit");
        return (StatusCode::TOO_MANY_REQUESTS, Json(json!({"type": "rateLimited", "detail": "try again later"})))
            .into_response();
    }
    let token = auth.token_hash.clone();
    let forbidden = || {
        (StatusCode::FORBIDDEN, Json(json!({"type": "forbidden", "detail": "only admins can invite new people"})))
            .into_response()
    };
    if matches!(kind, AppInvite::People { .. }) && !auth.is_admin {
        crate::util::log(format!("{who} tried to make an invite for new people, but isn't an admin"));
        return forbidden();
    }
    match state.blocking(move |i| crate::invite::create_in_app(&mut i.db(), &token, kind)).await {
        Ok(Ok(Ok((code, expires)))) => {
            let what = match kind {
                AppInvite::Device { revoke_others: true } => {
                    "an invite for a new phone (signs out their other devices when used)".to_string()
                }
                AppInvite::Device { revoke_others: false } => "an invite for another device".to_string(),
                AppInvite::People { .. } => {
                    format!("a group invite for new people ({} uses)", crate::invite::PEOPLE_INVITE_USES)
                }
            };
            let id = crate::invite::id_of_code(&code);
            crate::util::log(format!("{who} made {what}, invite {id:?}"));
            Json(json!({"code": code, "expiresAt": crate::util::utc_date(expires)})).into_response()
        }
        Ok(Ok(Err(AppInviteError::SignedOut))) => unauthorized(),
        Ok(Ok(Err(AppInviteError::NotAdmin))) => {
            crate::util::log(format!("{who} tried to make an invite for new people, but isn't an admin"));
            forbidden()
        }
        Ok(Err(e)) => internal(e),
        Err(e) => internal(e),
    }
}

/// At most [`InviteLimit::PER_HOUR`] invites per person per hour from `POST /invite`.
#[derive(Default)]
pub struct InviteLimit(Mutex<HashMap<String, (u64, u32)>>);

impl InviteLimit {
    const PER_HOUR: u32 = 20;

    fn allow(&self, user_id: &str) -> bool {
        let now = crate::util::now_ms() as u64;
        let mut m = self.0.lock().unwrap_or_else(|e| e.into_inner());
        m.retain(|_, (start, _)| now.saturating_sub(*start) < 3_600_000);
        let (_, n) = m.entry(user_id.to_string()).or_insert((now, 0));
        *n += 1;
        *n <= Self::PER_HOUR
    }
}

/// `GET /join?code=…[&group=1]`: the page a shared invite link opens. It offers the Android app (a spice:// link)
/// and, when set, where to download it (android_apk_url) and the web app with the invite filled in (web_app_url),
/// plus the details for typing in by hand.
/// Nothing is redeemed here: the app does that with POST /join.
async fn join_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let code = q.get("code").map(String::as_str).unwrap_or_default();
    if !crate::invite::looks_like_code(code) {
        return (StatusCode::BAD_REQUEST, "This invite link is incomplete. Ask for a new one.").into_response();
    }
    let group = q.get("group").is_some_and(|g| g == "1");
    let base = base_url(&state, &headers);
    let app = crate::invite::link(&base, code, group);
    let web = state.0.web_app_url.as_deref().map(|w| crate::invite::web_link(w, &base, code, group));
    // Everything put into the page is a URL built from checked parts or the code (letters, digits, dashes);
    // escape anyway.
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;");
    let web_button = web.map(|w| format!(r##"<a class="btn alt" href="{}">Open in Spice for the web</a>
<p class="small">For phones that can't install the app: it opens in the browser, and you can add it to your home screen from there.</p>"##, esc(&w))).unwrap_or_default();
    let apk_button = state.0.android_apk_url.as_deref().map(|u| format!(r##"<a class="btn alt" href="{}">Get Spice for Android</a>
<p class="small">Don't have the app yet? Download and install it, then come back to this page and tap Open in the Spice app.</p>"##, esc(u))).unwrap_or_default();
    let html = format!(
        r##"<!doctype html>
<html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="theme-color" content="#0D5D56"><title>Join Spice</title>
<style>
body {{ margin: 0; font-family: Roboto, system-ui, sans-serif; background: #F4F6F6; color: #1E2324; }}
header {{ background: #117C73; color: #fff; padding: 28px 24px 22px; }}
h1 {{ margin: 0; font-size: 26px; font-weight: 500; }}
header p {{ margin: 6px 0 0; opacity: .85; }}
main {{ max-width: 480px; margin: 0 auto; padding: 24px; }}
.btn {{ display: block; text-align: center; text-decoration: none; background: #117C73; color: #fff; padding: 14px; border-radius: 12px; font-weight: 500; font-size: 16px; margin: 16px 0 6px; }}
.btn.alt {{ background: #fff; color: #117C73; border: 1px solid #117C73; }}
.small {{ font-size: 13px; color: #5F6A6C; margin: 0 0 8px; }}
.card {{ background: #fff; border-radius: 12px; padding: 16px; margin-top: 24px; }}
code {{ font-size: 15px; word-break: break-all; }}
@media (prefers-color-scheme: dark) {{
  body {{ background: #3F535C; color: #EEF0F0; }} header {{ background: #1E5C57; }}
  .card, .btn.alt {{ background: #34434A; }} .btn.alt {{ color: #56B8AD; border-color: #56B8AD; }} .small {{ color: #B7C0C0; }}
}}
</style></head><body>
<header><h1>You're invited to Spice</h1><p>A shared shopping list, synced with {host}.</p></header>
<main>
<a class="btn" href="{app}">Open in the Spice app</a>
<p class="small">If you have the Android app installed.</p>
{apk_button}
{web_button}
<div class="card"><p class="small">Or in Spice: Settings → Sync → Sign in to sync → Enter details</p>
<p>Server<br><code>{base}</code></p><p>Code<br><code>{code}</code></p></div>
</main></body></html>"##,
        host = esc(base.trim_start_matches("https://").trim_start_matches("http://")),
        app = esc(&app),
        base = esc(&base),
        code = esc(code)
    );
    (
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
            (header::HeaderName::from_static("referrer-policy"), "no-referrer"),
        ],
        html,
    )
        .into_response()
}

/// At most one log line a minute about wrong invite codes, with a count.
fn note_failed_join(state: &AppState) {
    every_minute(&state.0.failed_joins, "failed join attempt(s) with a wrong or used-up invite code");
}

/// Count something noisy and log it at most once a minute, with the count. `counter` is (count, last logged ms).
fn every_minute(counter: &Mutex<(u64, u64)>, what: &str) {
    let now = crate::util::now_ms() as u64;
    let mut f = counter.lock().unwrap_or_else(|e| e.into_inner());
    f.0 += 1;
    if now.saturating_sub(f.1) >= 60_000 {
        crate::util::log(format!("{} {what}", f.0));
        *f = (0, now);
    }
}

// ------------------------------------------------------------------ connections

/// A socket that records when it last moved data, for the idle timeout.
struct Tracked<S> {
    inner: S,
    last: Arc<AtomicU64>,
    start: tokio::time::Instant,
}

impl<S> Tracked<S> {
    fn touch(&self) {
        self.last.store(self.start.elapsed().as_millis() as u64, Ordering::Relaxed);
    }
}

impl<S: tokio::io::AsyncRead + Unpin> tokio::io::AsyncRead for Tracked<S> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut tokio::io::ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let r = Pin::new(&mut self.inner).poll_read(cx, buf);
        if matches!(r, Poll::Ready(Ok(()))) && buf.filled().len() > before {
            self.touch();
        }
        r
    }
}

impl<S: tokio::io::AsyncWrite + Unpin> tokio::io::AsyncWrite for Tracked<S> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<std::io::Result<usize>> {
        let r = Pin::new(&mut self.inner).poll_write(cx, buf);
        if matches!(r, Poll::Ready(Ok(n)) if n > 0) {
            self.touch();
        }
        r
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

/// Serve HTTP/1.1 with a header timeout, an idle timeout and a connection cap, until `shutdown` resolves.
pub async fn serve(
    listener: tokio::net::TcpListener,
    app: Router,
    shutdown: impl std::future::Future<Output = ()>,
) -> std::io::Result<()> {
    use hyper_util::rt::{TokioIo, TokioTimer};
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    tokio::pin!(shutdown);
    loop {
        let permit = tokio::select! {
            p = slots.clone().acquire_owned() => p.expect("semaphore is never closed"),
            _ = &mut shutdown => return Ok(()),
        };
        let (sock, _) = tokio::select! {
            a = listener.accept() => match a {
                Ok(a) => a,
                Err(e) => {
                    // Out of file descriptors and the like: back off rather than spin.
                    eprintln!("accept failed: {e}");
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    continue;
                }
            },
            _ = &mut shutdown => return Ok(()),
        };
        let last = Arc::new(AtomicU64::new(0));
        let io = Tracked { inner: sock, last: last.clone(), start: tokio::time::Instant::now() };
        let start = io.start;
        let svc = hyper_util::service::TowerToHyperService::new(app.clone());
        tokio::spawn(async move {
            let _permit = permit;
            let conn = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(HEADER_TIMEOUT)
                .serve_connection(TokioIo::new(io), svc);
            let idle = async {
                loop {
                    tokio::time::sleep(Duration::from_secs(15)).await;
                    let quiet = start.elapsed().as_millis() as u64 - last.load(Ordering::Relaxed);
                    if quiet > IDLE_TIMEOUT.as_millis() as u64 {
                        break;
                    }
                }
            };
            tokio::select! {
                _ = conn => {}
                _ = idle => {}
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_and_update_lines() {
        let req = json!({"using": [], "client": "web", "client_git_version": "a790683",
            "methodCalls": [["ListItem/set", {"accountId": "u1", "update": {"i1": {"state": "cart"}}}, "0"],
                            ["ListItem/changes", {"accountId": "u1", "sinceState": "3"}, "1"]]});
        assert_eq!(client_of(&req), " [web a790683]");
        assert_eq!(client_of(&json!({"client_git_version": "x\u{202E}y"})), " [x\\u{202e}y]");
        assert_eq!(client_of(&json!({})), "");
        let resp = json!({"methodResponses": [["ListItem/set", {"updated": {}, "notUpdated": {"i9": {"type": "notFound"}}}, "0"]]});
        let lines = update_lines(&req, &resp);
        assert_eq!(lines.len(), 2);
        assert!(lines[0].starts_with("update: {") && lines[0].contains(r#""state":"cart""#), "{}", lines[0]);
        assert_eq!(lines[1], r#"refused by ListItem/set: {"notUpdated":{"i9":{"type":"notFound"}}}"#);
        // Reads alone aren't updates.
        let read = json!({"methodCalls": [["ListItem/get", {"accountId": "u1"}, "0"]]});
        assert!(update_lines(&read, &json!({})).is_empty());
        // Huge bodies are cut, saying by how much.
        let big = json!({"methodCalls": [["ListItem/set", {"x": "é".repeat(MAX_LOGGED_BODY)}, "0"]]});
        let l = &update_lines(&big, &json!({}))[0];
        assert!(l.len() < MAX_LOGGED_BODY + 100 && l.ends_with("more bytes)"));
    }
}
