//! JMAP request processing (RFC 8620): method dispatch, result references and the generic
//! `/get`, `/changes` and `/set` methods, plus the Spice rules for shared lists (SYNC.md).

use crate::types::{self, CORE, Kind, LIBRARY, LISTS, PRINCIPALS, TypeDef};
use crate::util;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub struct User {
    pub id: String,
    pub username: String,
    pub display_name: String,
}

#[derive(Debug)]
pub struct MethodError {
    pub kind: &'static str,
    pub description: Option<String>,
}

impl MethodError {
    fn new(kind: &'static str) -> Self {
        MethodError { kind, description: None }
    }
    fn with(kind: &'static str, d: impl Into<String>) -> Self {
        MethodError { kind, description: Some(d.into()) }
    }
    fn to_json(&self) -> Value {
        let mut m = Map::new();
        m.insert("type".into(), self.kind.into());
        if let Some(d) = &self.description {
            m.insert("description".into(), d.clone().into());
        }
        Value::Object(m)
    }
}

impl From<rusqlite::Error> for MethodError {
    fn from(e: rusqlite::Error) -> Self {
        // Details go to the server log, not the client.
        MethodError::with("serverFail", format!("internal error {}", util::log_internal(&e)))
    }
}

type MResult = Result<Value, MethodError>;
/// A created object's id and the properties the server filled in.
type Created = (String, Map<String, Value>);

/// Request-level problems (RFC 8620 §3.6.1), answered with an HTTP 400 problem document.
#[derive(Debug)]
pub enum RequestError {
    NotRequest(String),
    UnknownCapability(String),
    Limit(String),
}

impl RequestError {
    pub fn to_json(&self) -> Value {
        let (t, d) = match self {
            RequestError::NotRequest(d) => ("urn:ietf:params:jmap:error:notRequest", d),
            RequestError::UnknownCapability(d) => ("urn:ietf:params:jmap:error:unknownCapability", d),
            RequestError::Limit(d) => ("urn:ietf:params:jmap:error:limit", d),
        };
        json!({"type": t, "status": 400, "detail": d})
    }
}

/// New states per account and type, for push notifications.
pub type Changed = BTreeMap<String, BTreeMap<&'static str, String>>;

/// What a request changed, so push notifications go only to people who can see it.
#[derive(Default, Debug, Clone)]
pub struct Effects {
    pub changed: Changed,
    /// Lists whose contents or sharing changed, per account.
    pub touched: BTreeMap<String, BTreeSet<String>>,
    /// Sharees removed from a list, per account: they need to hear about it although they no longer see it.
    pub dropped: BTreeMap<String, BTreeSet<String>>,
    /// Lines for the server log (sharing changes), written once the request commits.
    pub log: Vec<String>,
}

pub const MAX_CALLS: usize = 64;
pub const MAX_OBJECTS_IN_GET: usize = 5_000;
pub const MAX_OBJECTS_IN_SET: usize = 10_000;
/// References per method call.
const MAX_REFS_PER_CALL: usize = 4;
/// Work units per request: objects read or written, ids resolved, properties listed, changes scanned.
pub const REQUEST_BUDGET: usize = 250_000;
/// Wall-clock limit per request (all of it runs while holding the database).
pub const REQUEST_DEADLINE: Duration = Duration::from_secs(10);

/// Per-account storage limits (live objects per type, and all rows including tombstones).
fn quota(type_name: &str) -> i64 {
    match type_name {
        "ShoppingList" => 200,
        "Category" => 500,
        "Bundle" => 1_000,
        "CombinedList" => 200,
        _ => 20_000,
    }
}
pub const ACCOUNT_ROW_QUOTA: i64 = 250_000;

/// What the caller may do in an account.
enum Access {
    Owner,
    /// Shared lists only: list id → may write.
    Sharee(HashMap<String, bool>),
}

impl Access {
    fn can_see(&self, td: &TypeDef, id: &str, parent: Option<&str>) -> bool {
        match self {
            Access::Owner => true,
            Access::Sharee(lists) => match td.name {
                "ShoppingList" => lists.contains_key(id),
                "ListItem" => parent.is_some_and(|l| lists.contains_key(l)),
                _ => false,
            },
        }
    }
    fn can_write_list(&self, list_id: &str) -> bool {
        match self {
            Access::Owner => true,
            Access::Sharee(lists) => lists.get(list_id).copied().unwrap_or(false),
        }
    }
}

struct Row {
    parent: Option<String>,
    data: Option<Map<String, Value>>,
    destroyed: bool,
}

fn load(conn: &Connection, account: &str, ty: &str, id: &str) -> rusqlite::Result<Option<Row>> {
    conn.prepare_cached(
        "SELECT parent_id, data, destroyed FROM objects
         WHERE account_id = ? AND type = ? AND id = ?",
    )?
    .query_row(params![account, ty, id], |r| {
        let data: Option<String> = r.get(1)?;
        Ok(Row {
            parent: r.get(0)?,
            data: data.and_then(|d| serde_json::from_str(&d).ok()),
            destroyed: r.get::<_, i64>(2)? != 0,
        })
    })
    .optional()
}

fn type_state(conn: &Connection, account: &str, ty: &str) -> rusqlite::Result<(i64, i64)> {
    Ok(conn
        .query_row(
            "SELECT modseq, purged_modseq FROM type_state WHERE account_id = ? AND type = ?",
            params![account, ty],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .unwrap_or((0, 0)))
}

/// Everyone who can see an account: its owner and anyone a list is shared with.
pub fn viewers(conn: &Connection, account: &str) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT DISTINCT sharee_id FROM shares WHERE account_id = ?")?;
    let mut v = vec![account.to_string()];
    for s in stmt.query_map([account], |r| r.get::<_, String>(0))? {
        v.push(s?);
    }
    Ok(v)
}

/// Who hears about a committed change, and which types each of them is told about:
/// the owner hears everything; a sharee hears only about list types, and only when a list shared with them (or
/// one they were just removed from) was touched.
pub fn deliveries(
    conn: &Connection,
    account: &str,
    types: &BTreeMap<&'static str, String>,
    fx: &Effects,
) -> rusqlite::Result<Vec<(String, BTreeMap<&'static str, String>)>> {
    let mut out = vec![(account.to_string(), types.clone())];
    let list_types: BTreeMap<&'static str, String> = types
        .iter()
        .filter(|(t, _)| matches!(**t, "ShoppingList" | "ListItem"))
        .map(|(t, s)| (*t, s.clone()))
        .collect();
    if list_types.is_empty() {
        return Ok(out);
    }
    let empty = BTreeSet::new();
    let touched = fx.touched.get(account).unwrap_or(&empty);
    let mut told = BTreeSet::new();
    let mut stmt = conn.prepare_cached("SELECT sharee_id, list_id FROM shares WHERE account_id = ?")?;
    for row in stmt.query_map([account], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (sharee, list) = row?;
        if touched.contains(&list) && told.insert(sharee.clone()) {
            out.push((sharee, list_types.clone()));
        }
    }
    for sharee in fx.dropped.get(account).into_iter().flatten() {
        if told.insert(sharee.clone()) {
            out.push((sharee.clone(), list_types.clone()));
        }
    }
    Ok(out)
}

pub struct Processor<'a> {
    conn: &'a Connection,
    user: &'a User,
    using: HashSet<String>,
    created_ids: HashMap<String, String>,
    pub fx: Effects,
    budget: usize,
    deadline: Instant,
}

/// Process one JMAP request object; the caller runs this inside a transaction.
pub fn process(conn: &Connection, user: &User, req: &Value) -> Result<(Value, Effects), RequestError> {
    let obj = req.as_object().ok_or_else(|| RequestError::NotRequest("request must be an object".into()))?;
    let using: HashSet<String> = obj
        .get("using")
        .and_then(Value::as_array)
        .ok_or_else(|| RequestError::NotRequest("missing using".into()))?
        .iter()
        .map(|v| v.as_str().map(String::from).ok_or_else(|| RequestError::NotRequest("using must be strings".into())))
        .collect::<Result<_, _>>()?;
    for cap in &using {
        if ![CORE, LISTS, LIBRARY, PRINCIPALS].contains(&cap.as_str()) {
            return Err(RequestError::UnknownCapability(format!("unknown capability {cap}")));
        }
    }
    let calls = obj
        .get("methodCalls")
        .and_then(Value::as_array)
        .ok_or_else(|| RequestError::NotRequest("missing methodCalls".into()))?;
    if calls.len() > MAX_CALLS {
        return Err(RequestError::Limit("maxCallsInRequest".into()));
    }
    let mut p = Processor {
        conn,
        user,
        using,
        created_ids: HashMap::new(),
        fx: Effects::default(),
        budget: REQUEST_BUDGET,
        deadline: Instant::now() + REQUEST_DEADLINE,
    };
    if let Some(ids) = obj.get("createdIds").and_then(Value::as_object) {
        for (k, v) in ids {
            if let Some(v) = v.as_str() {
                p.created_ids.insert(k.clone(), v.into());
            }
        }
    }

    let mut responses: Vec<Value> = Vec::new();
    for call in calls {
        let c = call.as_array().filter(|c| c.len() == 3);
        let (name, args, call_id) = match c {
            Some(c) => match (c[0].as_str(), c[1].as_object(), c[2].as_str()) {
                (Some(n), Some(a), Some(i)) => (n, a.clone(), i),
                _ => return Err(RequestError::NotRequest("bad invocation".into())),
            },
            None => return Err(RequestError::NotRequest("bad invocation".into())),
        };
        if name == "Core/echo" && args.keys().any(|k| k.starts_with('#')) {
            responses.push(
                json!(["error", {"type": "invalidArguments", "description": "Core/echo takes no references"}, call_id]),
            );
            continue;
        }
        let result = resolve_refs(args, &responses, &mut p.budget).and_then(|args| p.call(name, args));
        match result {
            Ok(v) => responses.push(json!([name, v, call_id])),
            Err(e) => responses.push(json!(["error", e.to_json(), call_id])),
        }
    }
    let mut out = json!({
        "methodResponses": responses,
        "sessionState": session_state(conn, &user.id).unwrap_or_default(),
    });
    if obj.contains_key("createdIds") {
        out["createdIds"] = json!(p.created_ids);
    }
    Ok((out, p.fx))
}

/// The accounts a user can see, for the session object and its state string.
pub fn visible_accounts(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<(String, String, bool)>> {
    let mut stmt = conn.prepare(
        "SELECT u.id, u.display_name, MAX(s.may_write) FROM shares s JOIN users u ON u.id = s.account_id
         WHERE s.sharee_id = ? GROUP BY u.id ORDER BY u.id",
    )?;
    let rows = stmt.query_map([user_id], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0)))?;
    rows.collect()
}

pub fn session_state(conn: &Connection, user_id: &str) -> rusqlite::Result<String> {
    let mut key = user_id.to_string();
    for (id, name, w) in visible_accounts(conn, user_id)? {
        key.push_str(&format!("|{id}:{name}:{w}"));
    }
    Ok(util::sha256_hex(&key)[..12].to_string())
}

// ------------------------------------------------------------------ result references (RFC 8620 §3.7)

/// Only ids can be referenced: the value at `path` must be an id or a list of ids. That's all JMAP clients need
/// (`/ids`, `/created`, `/list/*/id`), and it stops references copying whole results into later calls.
fn resolve_refs(
    args: Map<String, Value>,
    responses: &[Value],
    budget: &mut usize,
) -> Result<Map<String, Value>, MethodError> {
    if args.keys().filter(|k| k.starts_with('#')).count() > MAX_REFS_PER_CALL {
        return Err(MethodError::with("invalidArguments", "too many result references"));
    }
    let mut out = Map::new();
    for (k, v) in &args {
        let Some(name) = k.strip_prefix('#') else {
            out.insert(k.clone(), v.clone());
            continue;
        };
        if args.contains_key(name) {
            return Err(MethodError::with("invalidArguments", format!("both {name} and #{name}")));
        }
        let bad = || MethodError::with("invalidResultReference", format!("bad reference for #{name}"));
        let r = v.as_object().ok_or_else(bad)?;
        let (result_of, ref_name, path) = match (r.get("resultOf"), r.get("name"), r.get("path")) {
            (Some(Value::String(a)), Some(Value::String(b)), Some(Value::String(c))) => (a, b, c),
            _ => return Err(bad()),
        };
        let target = responses
            .iter()
            .find(|resp| resp[2].as_str() == Some(result_of.as_str()))
            .filter(|resp| resp[0].as_str() == Some(ref_name.as_str()))
            .ok_or_else(bad)?;
        if !path.starts_with('/') {
            return Err(bad());
        }
        let value = pointer(&target[1], path).ok_or_else(bad)?;
        let n = match &value {
            Value::String(_) => 1,
            Value::Array(a) if a.iter().all(Value::is_string) && a.len() <= MAX_OBJECTS_IN_GET => a.len(),
            _ => return Err(bad()),
        };
        *budget = budget.checked_sub(n).ok_or_else(too_much)?;
        out.insert(name.to_string(), value);
    }
    Ok(out)
}

/// JSON pointer with the JMAP `*` extension: `*` maps over an array, flattening arrays it collects.
fn pointer(v: &Value, path: &str) -> Option<Value> {
    if path.is_empty() {
        return Some(v.clone());
    }
    let rest = path.strip_prefix('/')?;
    let (token, tail) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    let token = token.replace("~1", "/").replace("~0", "~");
    match v {
        Value::Array(items) if token == "*" => {
            let mut out = Vec::new();
            for item in items {
                match pointer(item, tail)? {
                    Value::Array(a) => out.extend(a),
                    x => out.push(x),
                }
            }
            Some(Value::Array(out))
        }
        Value::Array(items) => pointer(items.get(token.parse::<usize>().ok()?)?, tail),
        Value::Object(m) => pointer(m.get(&token)?, tail),
        _ => None,
    }
}

fn too_much() -> MethodError {
    MethodError::with("requestTooLarge", "this request does too much work; split it up")
}

// ------------------------------------------------------------------ argument helpers

fn arg_str<'v>(args: &'v Map<String, Value>, k: &str) -> Result<&'v str, MethodError> {
    args.get(k)
        .and_then(Value::as_str)
        .ok_or_else(|| MethodError::with("invalidArguments", format!("{k} must be a string")))
}

fn arg_opt_str<'v>(args: &'v Map<String, Value>, k: &str) -> Result<Option<&'v str>, MethodError> {
    match args.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        _ => Err(MethodError::with("invalidArguments", format!("{k} must be a string or null"))),
    }
}

fn arg_opt_ids(args: &Map<String, Value>, k: &str) -> Result<Option<Vec<String>>, MethodError> {
    match args.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) => a
            .iter()
            .map(|v| v.as_str().map(String::from))
            .collect::<Option<Vec<_>>>()
            .map(Some)
            .ok_or_else(|| MethodError::with("invalidArguments", format!("{k} must be a list of strings"))),
        _ => Err(MethodError::with("invalidArguments", format!("{k} must be a list or null"))),
    }
}

fn arg_opt_map<'v>(args: &'v Map<String, Value>, k: &str) -> Result<Option<&'v Map<String, Value>>, MethodError> {
    match args.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Object(m)) => Ok(Some(m)),
        _ => Err(MethodError::with("invalidArguments", format!("{k} must be an object or null"))),
    }
}

fn set_error(kind: &str, description: impl Into<String>) -> Value {
    json!({"type": kind, "description": description.into()})
}

fn invalid_props(props: Vec<String>) -> Value {
    json!({"type": "invalidProperties", "properties": props})
}

fn map_or_null(m: Map<String, Value>) -> Value {
    if m.is_empty() { Value::Null } else { Value::Object(m) }
}

// ------------------------------------------------------------------ methods

impl<'a> Processor<'a> {
    /// Charge `n` work units; fails once the request's budget or deadline is used up.
    fn spend(&mut self, n: usize) -> Result<(), MethodError> {
        if Instant::now() > self.deadline {
            return Err(too_much());
        }
        self.budget = self.budget.checked_sub(n).ok_or_else(too_much)?;
        Ok(())
    }

    fn touch(&mut self, account: &str, list: Option<&str>) {
        if let Some(l) = list.filter(|l| !l.is_empty()) {
            self.fx.touched.entry(account.to_string()).or_default().insert(l.to_string());
        }
    }

    /// Run one create/update/destroy in a savepoint, so a per-object failure leaves nothing behind.
    fn atomically<T>(
        &mut self,
        f: impl FnOnce(&mut Self) -> Result<Result<T, Value>, MethodError>,
    ) -> Result<Result<T, Value>, MethodError> {
        self.conn.execute_batch("SAVEPOINT obj")?;
        let before = self.fx.clone();
        let r = f(self);
        if matches!(r, Ok(Ok(_))) {
            self.conn.execute_batch("RELEASE obj")?;
        } else {
            self.conn.execute_batch("ROLLBACK TO obj; RELEASE obj")?;
            self.fx = before;
        }
        r
    }

    fn call(&mut self, name: &str, args: Map<String, Value>) -> MResult {
        if name == "Core/echo" {
            return Ok(Value::Object(args));
        }
        if name == "Principal/get" {
            return self.principals(&args);
        }
        let (ty, method) = name.split_once('/').ok_or_else(|| MethodError::new("unknownMethod"))?;
        let td = types::by_name(ty).ok_or_else(|| MethodError::new("unknownMethod"))?;
        if !self.using.contains(td.capability) {
            return Err(MethodError::with("unknownMethod", format!("{ty} needs {} in using", td.capability)));
        }
        let account = arg_str(&args, "accountId")?.to_string();
        let access = self.access(&account)?;
        if matches!(access, Access::Sharee(_)) && td.capability != LISTS {
            return Err(MethodError::new("accountNotSupportedByMethod"));
        }
        match method {
            "get" => self.get(td, &account, &access, &args),
            "changes" => self.changes(td, &account, &access, &args),
            "set" => self.set(td, &account, &access, &args),
            _ => Err(MethodError::new("unknownMethod")),
        }
    }

    /// RFC 9670 Principal/get: everyone on this server (name and account), so people can share lists with each
    /// other. Servers are invite-only, so everyone on one knows each other.
    fn principals(&mut self, args: &Map<String, Value>) -> MResult {
        if !self.using.contains(PRINCIPALS) {
            return Err(MethodError::with("unknownMethod", format!("Principal/get needs {PRINCIPALS} in using")));
        }
        let account = arg_str(args, "accountId")?.to_string();
        if account != self.user.id {
            return Err(MethodError::new("accountNotFound"));
        }
        let want: Option<HashSet<String>> = arg_opt_ids(args, "ids")?.map(|v| v.into_iter().collect());
        let mut stmt = self.conn.prepare("SELECT id, display_name FROM users ORDER BY display_name COLLATE NOCASE")?;
        let all: Vec<(String, String)> =
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        drop(stmt);
        self.spend(all.len())?;
        let state = util::sha256_hex(&all.iter().map(|(i, n)| format!("{i}:{n}")).collect::<Vec<_>>().join("|"));
        let mut list = Vec::new();
        for (id, name) in &all {
            if want.as_ref().is_none_or(|w| w.contains(id)) {
                list.push(json!({"id": id, "type": "individual", "name": name, "accounts": {id.clone(): {}}}));
            }
        }
        let not_found: Vec<&String> = want.iter().flatten().filter(|w| !all.iter().any(|(i, _)| i == *w)).collect();
        Ok(json!({"accountId": account, "state": &state[..12], "list": list, "notFound": not_found}))
    }

    fn access(&self, account: &str) -> Result<Access, MethodError> {
        if account == self.user.id {
            return Ok(Access::Owner);
        }
        let mut stmt =
            self.conn.prepare("SELECT list_id, may_write FROM shares WHERE account_id = ? AND sharee_id = ?")?;
        let lists: HashMap<String, bool> = stmt
            .query_map(params![account, self.user.id], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)))?
            .collect::<rusqlite::Result<_>>()?;
        if lists.is_empty() {
            return Err(MethodError::new("accountNotFound"));
        }
        Ok(Access::Sharee(lists))
    }

    /// The object as served: stored properties plus id, and for lists the sharing properties.
    fn present(
        &self,
        td: &TypeDef,
        account: &str,
        access: &Access,
        id: &str,
        data: Map<String, Value>,
    ) -> rusqlite::Result<Map<String, Value>> {
        let mut o = data;
        o.insert("id".into(), id.into());
        if td.name == "ShoppingList" {
            let (rights, share_with) = match access {
                Access::Owner => {
                    let mut stmt = self
                        .conn
                        .prepare("SELECT sharee_id, may_write FROM shares WHERE account_id = ? AND list_id = ?")?;
                    let mut sw = Map::new();
                    for row in stmt
                        .query_map(params![account, id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? != 0)))?
                    {
                        let (who, w) = row?;
                        sw.insert(who, json!({"mayRead": true, "mayWrite": w}));
                    }
                    (json!({"mayRead": true, "mayWrite": true, "mayAdmin": true}), map_or_null(sw))
                }
                Access::Sharee(lists) => {
                    let w = lists.get(id).copied().unwrap_or(false);
                    (json!({"mayRead": true, "mayWrite": w, "mayAdmin": false}), Value::Null)
                }
            };
            o.insert("myRights".into(), rights);
            o.insert("shareWith".into(), share_with);
        }
        Ok(o)
    }

    fn get(&mut self, td: &TypeDef, account: &str, access: &Access, args: &Map<String, Value>) -> MResult {
        let ids = arg_opt_ids(args, "ids")?;
        if ids.as_ref().is_some_and(|i| i.len() > MAX_OBJECTS_IN_GET) {
            return Err(MethodError::new("requestTooLarge"));
        }
        let properties: Option<HashSet<String>> = arg_opt_ids(args, "properties")?.map(|p| p.into_iter().collect());
        self.spend(properties.as_ref().map_or(0, HashSet::len) + ids.as_ref().map_or(0, Vec::len))?;
        if let Some(props) = &properties {
            let extra: &[&str] = if td.name == "ShoppingList" { &["myRights", "shareWith"] } else { &[] };
            if let Some(bad) = props.iter().find(|p| *p != "id" && td.prop(p).is_none() && !extra.contains(&p.as_str()))
            {
                return Err(MethodError::with("invalidArguments", format!("unknown property {bad}")));
            }
        }
        let (state, _) = type_state(self.conn, account, td.name)?;
        let mut list = Vec::new();
        let mut not_found = Vec::new();
        let filter = |o: Map<String, Value>| -> Value {
            match &properties {
                None => Value::Object(o),
                Some(props) => {
                    let mut f = Map::new();
                    for (k, v) in o {
                        if k == "id" || props.contains(&k) {
                            f.insert(k, v);
                        }
                    }
                    Value::Object(f)
                }
            }
        };
        match ids {
            None => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, parent_id, data FROM objects WHERE account_id = ? AND type = ? AND destroyed = 0 ORDER BY id",
                )?;
                let rows = stmt.query_map(params![account, td.name], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?))
                })?;
                let mut found = Vec::new();
                for row in rows {
                    let (id, parent, data) = row?;
                    if !access.can_see(td, &id, parent.as_deref()) {
                        continue;
                    }
                    found.push((id, data));
                }
                drop(stmt);
                self.spend(found.len())?;
                for (id, data) in found {
                    let data: Map<String, Value> = serde_json::from_str(&data).unwrap_or_default();
                    list.push(filter(self.present(td, account, access, &id, data)?));
                }
            }
            Some(ids) => {
                let mut seen = HashSet::new();
                for id in ids {
                    if !seen.insert(id.clone()) {
                        continue;
                    }
                    let id = id.strip_prefix('#').and_then(|c| self.created_ids.get(c)).cloned().unwrap_or(id);
                    match load(self.conn, account, td.name, &id)? {
                        Some(Row { destroyed: false, data: Some(data), parent, .. })
                            if access.can_see(td, &id, parent.as_deref()) =>
                        {
                            list.push(filter(self.present(td, account, access, &id, data)?));
                        }
                        _ => not_found.push(Value::String(id)),
                    }
                }
            }
        }
        Ok(json!({"accountId": account, "state": state.to_string(), "list": list, "notFound": not_found}))
    }

    fn changes(&mut self, td: &TypeDef, account: &str, access: &Access, args: &Map<String, Value>) -> MResult {
        let since_s = arg_str(args, "sinceState")?;
        let max = match args.get("maxChanges") {
            None | Some(Value::Null) => None,
            Some(v) => match v.as_u64() {
                Some(n) if n > 0 => Some(n as usize),
                _ => return Err(MethodError::with("invalidArguments", "maxChanges must be a positive integer")),
            },
        };
        let cannot = || MethodError::new("cannotCalculateChanges");
        let since: i64 = since_s.parse().map_err(|_| cannot())?;
        let (state, purged) = type_state(self.conn, account, td.name)?;
        if since < purged || since > state {
            return Err(cannot());
        }
        if matches!(access, Access::Sharee(_)) {
            let reset: Option<i64> = self
                .conn
                .query_row(
                    "SELECT modseq FROM view_resets WHERE account_id = ? AND viewer_id = ?",
                    params![account, self.user.id],
                    |r| r.get(0),
                )
                .optional()?;
            if reset.is_some_and(|r| since < r) {
                return Err(cannot());
            }
        }
        let mut stmt = self.conn.prepare(
            "SELECT id, parent_id, created_modseq, changed_modseq, destroyed FROM objects
             WHERE account_id = ? AND type = ? AND changed_modseq > ? ORDER BY changed_modseq",
        )?;
        let rows = stmt.query_map(params![account, td.name, since], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, i64>(4)? != 0,
            ))
        })?;
        let (mut created, mut updated, mut destroyed) = (Vec::new(), Vec::new(), Vec::new());
        let mut new_state = state;
        let mut more = false;
        let mut count = 0usize;
        let mut scanned = 0usize;
        for row in rows {
            let (id, parent, created_ms, changed_ms, gone) = row?;
            if max.is_some_and(|m| count >= m) {
                more = true;
                break;
            }
            scanned += 1;
            if scanned.is_multiple_of(1024) && (Instant::now() > self.deadline || scanned > self.budget) {
                return Err(too_much());
            }
            new_state = changed_ms;
            // A sharee hears nothing about objects they can't see. (Things that leave their view, like an item
            // moved out of a shared list, raise a view reset instead, so they refetch.)
            if !access.can_see(td, &id, parent.as_deref()) {
                continue;
            }
            let fresh = created_ms > since;
            match (gone, fresh) {
                // Created and destroyed since `since`: still reported as destroyed (RFC 8620 allows it). The client
                // may have created it itself and pushed it without fetching since (a sync cut short after its push,
                // or a send-only flush), so it has the object and must hear that it's gone.
                (true, _) => destroyed.push(id),
                (false, true) => created.push(id),
                (false, false) => updated.push(id),
            }
            count += 1;
        }
        if !more {
            new_state = state;
        }
        self.spend(scanned)?;
        Ok(json!({
            "accountId": account, "oldState": since_s, "newState": new_state.to_string(), "hasMoreChanges": more,
            "created": created, "updated": updated, "destroyed": destroyed,
        }))
    }

    fn bump(&mut self, account: &str, td: &TypeDef) -> rusqlite::Result<i64> {
        let m: i64 = self.conn.query_row(
            "UPDATE users SET modseq = modseq + 1 WHERE id = ? RETURNING modseq",
            [account],
            |r| r.get(0),
        )?;
        self.conn.execute(
            "INSERT INTO type_state (account_id, type, modseq) VALUES (?1, ?2, ?3)
             ON CONFLICT (account_id, type) DO UPDATE SET modseq = ?3",
            params![account, td.name, m],
        )?;
        self.fx.changed.entry(account.to_string()).or_default().insert(td.name, m.to_string());
        Ok(m)
    }

    /// `#creationId` references in Id properties (RFC 8620 §5.3).
    fn resolve_creation_refs(&self, td: &TypeDef, obj: &mut Map<String, Value>) -> Result<(), Vec<String>> {
        let mut bad = Vec::new();
        for prop in td.props.iter().filter(|p| matches!(p.kind, Kind::Id | Kind::IdOrNull)) {
            if let Some(Value::String(s)) = obj.get(prop.name)
                && let Some(cid) = s.strip_prefix('#')
            {
                match self.created_ids.get(cid) {
                    Some(real) => {
                        obj.insert(prop.name.into(), Value::String(real.clone()));
                    }
                    None => bad.push(prop.name.to_string()),
                }
            }
        }
        if bad.is_empty() { Ok(()) } else { Err(bad) }
    }

    fn list_exists(&self, account: &str, list_id: &str) -> rusqlite::Result<bool> {
        Ok(load(self.conn, account, "ShoppingList", list_id)?.is_some())
    }

    fn set(&mut self, td: &TypeDef, account: &str, access: &Access, args: &Map<String, Value>) -> MResult {
        let (old_state, _) = type_state(self.conn, account, td.name)?;
        if let Some(s) = arg_opt_str(args, "ifInState")?
            && s != old_state.to_string()
        {
            return Err(MethodError::new("stateMismatch"));
        }
        let create = arg_opt_map(args, "create")?;
        let update = arg_opt_map(args, "update")?;
        let destroy = arg_opt_ids(args, "destroy")?;
        let expected = arg_opt_map(args, "expectedStates")?;
        if expected.is_some() && td.name != "ListItem" {
            return Err(MethodError::with("invalidArguments", "expectedStates is only for ListItem/set"));
        }
        let total = create.map_or(0, Map::len) + update.map_or(0, Map::len) + destroy.as_ref().map_or(0, Vec::len);
        if total > MAX_OBJECTS_IN_SET {
            return Err(MethodError::new("requestTooLarge"));
        }
        self.spend(total)?;
        // Quotas are counted once per call and kept up to date as objects are created.
        let (mut live, mut rows) = (0i64, 0i64);
        if create.is_some_and(|c| !c.is_empty()) {
            live = self.conn.query_row(
                "SELECT COUNT(*) FROM objects WHERE account_id = ? AND type = ? AND destroyed = 0",
                params![account, td.name],
                |r| r.get(0),
            )?;
            rows = self.conn.query_row("SELECT COUNT(*) FROM objects WHERE account_id = ?", [account], |r| r.get(0))?;
        }
        let now = util::utc_date(util::now_ms());
        let (mut created, mut not_created) = (Map::new(), Map::new());
        let (mut updated, mut not_updated) = (Map::new(), Map::new());
        let (mut destroyed, mut not_destroyed) = (Vec::new(), Map::new());

        for (cid, value) in create.into_iter().flatten() {
            if live >= quota(td.name) || rows >= ACCOUNT_ROW_QUOTA {
                not_created.insert(cid.clone(), set_error("overQuota", "this account has too many of these"));
                continue;
            }
            match self.atomically(|p| p.create_one(td, account, access, cid, value, &now))? {
                Ok((id, server_set)) => {
                    live += 1;
                    rows += 1;
                    self.created_ids.insert(cid.clone(), id);
                    created.insert(cid.clone(), Value::Object(server_set));
                }
                Err(e) => {
                    not_created.insert(cid.clone(), e);
                }
            }
        }
        for (id, patch) in update.into_iter().flatten() {
            let id = id.strip_prefix('#').and_then(|c| self.created_ids.get(c)).cloned().unwrap_or(id.clone());
            let want = expected.and_then(|e| e.get(&id)).and_then(Value::as_str);
            match self.atomically(|p| p.update_one(td, account, access, &id, patch, want, &now))? {
                Ok(()) => {
                    updated.insert(id, Value::Null);
                }
                Err(e) => {
                    not_updated.insert(id, e);
                }
            }
        }
        for id in destroy.into_iter().flatten() {
            let want = expected.and_then(|e| e.get(&id)).and_then(Value::as_str);
            match self.atomically(|p| p.destroy_one(td, account, access, &id, want))? {
                Ok(()) => destroyed.push(Value::String(id)),
                Err(e) => {
                    not_destroyed.insert(id, e);
                }
            }
        }
        let (new_state, _) = type_state(self.conn, account, td.name)?;
        Ok(json!({
            "accountId": account, "oldState": old_state.to_string(), "newState": new_state.to_string(),
            "created": map_or_null(created), "updated": map_or_null(updated),
            "destroyed": if destroyed.is_empty() { Value::Null } else { Value::Array(destroyed) },
            "notCreated": map_or_null(not_created), "notUpdated": map_or_null(not_updated),
            "notDestroyed": map_or_null(not_destroyed),
        }))
    }

    /// Ok(Err(setError)) is a per-object failure; Err(..) aborts the method.
    fn create_one(
        &mut self,
        td: &TypeDef,
        account: &str,
        access: &Access,
        cid: &str,
        value: &Value,
        now: &str,
    ) -> Result<Result<Created, Value>, MethodError> {
        let Some(input) = value.as_object() else {
            return Ok(Err(invalid_props(vec![])));
        };
        let mut obj = input.clone();
        let share_with = if td.name == "ShoppingList" { obj.remove("shareWith") } else { None };
        obj.remove("myRights");
        if obj.contains_key("id") {
            return Ok(Err(invalid_props(vec!["id".into()])));
        }
        if let Err(bad) = self.resolve_creation_refs(td, &mut obj) {
            return Ok(Err(invalid_props(bad)));
        }
        if let Err(bad) = types::complete(td, &mut obj, now) {
            return Ok(Err(invalid_props(bad)));
        }
        let list_id = obj.get("listId").and_then(Value::as_str).unwrap_or("").to_string();
        match (td.name, access) {
            (_, Access::Owner) => {}
            ("ListItem", a) if a.can_write_list(&list_id) => {}
            _ => return Ok(Err(set_error("forbidden", "you can only add items to lists shared with you"))),
        }
        if td.name == "ListItem" && !self.list_exists(account, &list_id)? {
            return Ok(Err(
                json!({"type": "invalidProperties", "properties": ["listId"], "description": "no such list"}),
            ));
        }
        // Spice clients make their own globally unique ids and the server keeps them (SYNC.md, "Ids"), so a
        // creation id must be a valid id. (Minting fresh ids would let one create map be replayed endlessly.)
        if !util::is_jmap_id(cid) {
            return Ok(Err(set_error("invalidProperties", "creation ids must be valid JMAP ids")));
        }
        let id = cid.to_string();
        if let Some(existing) = load(self.conn, account, td.name, &id)? {
            // Don't tell a sharee anything about objects they can't see.
            if !access.can_see(td, &id, existing.parent.as_deref()) {
                return Ok(Err(set_error("forbidden", "this id can't be used")));
            }
            return Ok(Err(if existing.destroyed {
                set_error("idDestroyed", "an object with this id was destroyed")
            } else {
                json!({"type": "alreadyExists", "existingId": id})
            }));
        }
        let parent = td.parent.and_then(|p| obj.get(p)).and_then(Value::as_str).map(String::from);
        let m = self.bump(account, td)?;
        self.touch(account, if td.name == "ShoppingList" { Some(&id) } else { parent.as_deref() });
        self.conn.execute(
            "INSERT INTO objects (account_id, type, id, parent_id, data, created_modseq, changed_modseq) VALUES (?, ?, ?, ?, ?, ?, ?)",
            params![account, td.name, id, parent, Value::Object(obj.clone()).to_string(), m, m],
        )?;
        if let Some(sw) = share_with
            && let Err(e) = self.set_share_with(account, &id, None, &sw, m)?
        {
            return Ok(Err(e));
        }
        // Return the id and any property the server filled in.
        let mut server_set = Map::new();
        server_set.insert("id".into(), Value::String(id.clone()));
        for (k, v) in &obj {
            if !input.contains_key(k) {
                server_set.insert(k.clone(), v.clone());
            }
        }
        Ok(Ok((id, server_set)))
    }

    #[allow(clippy::too_many_arguments)]
    fn update_one(
        &mut self,
        td: &TypeDef,
        account: &str,
        access: &Access,
        id: &str,
        patch: &Value,
        expected: Option<&str>,
        now: &str,
    ) -> Result<Result<(), Value>, MethodError> {
        let Some(patch) = patch.as_object() else {
            return Ok(Err(invalid_props(vec![])));
        };
        let row = match load(self.conn, account, td.name, id)? {
            Some(r) if !r.destroyed && access.can_see(td, id, r.parent.as_deref()) => r,
            _ => return Ok(Err(json!({"type": "notFound"}))),
        };
        let current = row.data.unwrap_or_default();
        let mut obj = current.clone();
        let mut share_patch: Vec<(String, Value)> = Vec::new();
        let mut bad = Vec::new();
        for (path, v) in patch {
            if td.name == "ShoppingList" && (path == "shareWith" || path.starts_with("shareWith/")) {
                share_patch.push((path.clone(), v.clone()));
                continue;
            }
            if path == "myRights" || path == "id" || path.contains('/') {
                bad.push(path.clone());
                continue;
            }
            let Some(prop) = td.prop(path) else {
                bad.push(path.clone());
                continue;
            };
            // null resets a property to its default (RFC 8620 §5.3 PatchObject).
            let v =
                if v.is_null() { types::default_value(prop.default, now).unwrap_or(Value::Null) } else { v.clone() };
            obj.insert(path.clone(), v);
        }
        if !bad.is_empty() {
            return Ok(Err(invalid_props(bad)));
        }
        if let Err(bad) = self.resolve_creation_refs(td, &mut obj) {
            return Ok(Err(invalid_props(bad)));
        }
        if let Err(bad) = types::complete(td, &mut obj, now) {
            return Ok(Err(invalid_props(bad)));
        }

        // Permissions.
        match (td.name, access) {
            (_, Access::Owner) => {}
            ("ListItem", a) => {
                let from = row.parent.as_deref().unwrap_or("");
                let to = obj.get("listId").and_then(Value::as_str).unwrap_or("");
                if !a.can_write_list(from) || !a.can_write_list(to) {
                    return Ok(Err(set_error("forbidden", "read-only list")));
                }
            }
            ("ShoppingList", a) => {
                // A sharee may only touch the trip timer, so the end-of-trip sweep works on shared lists.
                let others = patch.keys().any(|k| k != "sideActivityAt");
                if others || !a.can_write_list(id) {
                    return Ok(Err(set_error("forbidden", "only the owner can change this list")));
                }
            }
            _ => return Ok(Err(set_error("forbidden", ""))),
        }
        if td.name == "ListItem" {
            let to = obj.get("listId").and_then(Value::as_str).unwrap_or("");
            if Some(to) != row.parent.as_deref() && !self.list_exists(account, to)? {
                return Ok(Err(
                    json!({"type": "invalidProperties", "properties": ["listId"], "description": "no such list"}),
                ));
            }
            // Edits that don't change the state are never stale in a way that matters.
            if let Some(target) = patch.get("state").and_then(Value::as_str)
                && let Some(e) = state_conflict(&current, Some(target), expected)
            {
                return Ok(Err(e));
            }
        }
        if !share_patch.is_empty() && !matches!(access, Access::Owner) {
            return Ok(Err(set_error("forbidden", "only the owner can share a list")));
        }
        let m = self.bump(account, td)?;
        if td.name == "ShoppingList" {
            self.touch(account, Some(id));
        } else {
            self.touch(account, row.parent.as_deref());
            self.touch(account, obj.get("listId").and_then(Value::as_str));
        }
        if !share_patch.is_empty() {
            for (path, v) in &share_patch {
                let r = match path.strip_prefix("shareWith/") {
                    Some(who) => self.set_share_with(account, id, Some(who), v, m)?,
                    None => self.set_share_with(account, id, None, v, m)?,
                };
                if let Err(e) = r {
                    return Ok(Err(e));
                }
            }
        }
        let parent = td.parent.and_then(|p| obj.get(p)).and_then(Value::as_str).map(String::from);
        self.conn.execute(
            "UPDATE objects SET data = ?, parent_id = ?, changed_modseq = ? WHERE account_id = ? AND type = ? AND id = ?",
            params![Value::Object(obj).to_string(), parent, m, account, td.name, id],
        )?;
        // Moving an item between lists can change who sees it: let sharees of the old list resync.
        if td.name == "ListItem" && parent != row.parent {
            self.reset_sharees_of(account, row.parent.as_deref().unwrap_or(""), m)?;
        }
        Ok(Ok(()))
    }

    fn destroy_one(
        &mut self,
        td: &TypeDef,
        account: &str,
        access: &Access,
        id: &str,
        expected: Option<&str>,
    ) -> Result<Result<(), Value>, MethodError> {
        let row = match load(self.conn, account, td.name, id)? {
            Some(r) if !r.destroyed && access.can_see(td, id, r.parent.as_deref()) => r,
            _ => return Ok(Err(json!({"type": "notFound"}))),
        };
        match (td.name, access) {
            (_, Access::Owner) => {}
            ("ListItem", a) if a.can_write_list(row.parent.as_deref().unwrap_or("")) => {}
            _ => return Ok(Err(set_error("forbidden", "only the owner can do this"))),
        }
        if td.name == "ListItem"
            && let Some(e) = state_conflict(row.data.as_ref().unwrap_or(&Map::new()), None, expected)
        {
            return Ok(Err(e));
        }
        let m = self.bump(account, td)?;
        self.touch(account, if td.name == "ShoppingList" { Some(id) } else { row.parent.as_deref() });
        self.conn.execute(
            "UPDATE objects SET data = NULL, destroyed = 1, destroyed_at = ?, changed_modseq = ?
             WHERE account_id = ? AND type = ? AND id = ?",
            params![util::now_ms(), m, account, td.name, id],
        )?;
        if td.name == "ShoppingList" {
            self.reset_sharees_of(account, id, m)?;
            self.conn.execute("DELETE FROM shares WHERE account_id = ? AND list_id = ?", params![account, id])?;
        }
        Ok(Ok(()))
    }

    fn reset_sharees_of(&mut self, account: &str, list_id: &str, m: i64) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO view_resets (account_id, viewer_id, modseq)
             SELECT account_id, sharee_id, ?1 FROM shares WHERE account_id = ?2 AND list_id = ?3
             ON CONFLICT (account_id, viewer_id) DO UPDATE SET modseq = ?1",
            params![m, account, list_id],
        )?;
        self.lift_list_states(account, m)
    }

    /// After a view reset at `m`, both list types must report a state of at least `m`, or a sharee who just
    /// refetched would still look older than the reset.
    fn lift_list_states(&mut self, account: &str, m: i64) -> rusqlite::Result<()> {
        crate::db::lift_list_states(self.conn, account, m)?;
        let entry = self.fx.changed.entry(account.to_string()).or_default();
        for t in ["ShoppingList", "ListItem"] {
            entry.insert(t, type_state(self.conn, account, t)?.0.to_string());
        }
        Ok(())
    }

    /// Apply `shareWith` (who = None, value = whole map or null) or `shareWith/<accountId>`.
    fn set_share_with(
        &mut self,
        account: &str,
        list_id: &str,
        who: Option<&str>,
        value: &Value,
        m: i64,
    ) -> Result<Result<(), Value>, MethodError> {
        let bad = || Ok(Err(invalid_props(vec!["shareWith".into()])));
        let mut entries: Vec<(String, Option<bool>)> = Vec::new(); // sharee → Some(may_write) or None to remove
        match who {
            Some(w) => match value {
                Value::Null => entries.push((w.to_string(), None)),
                Value::Object(r) => {
                    entries.push((w.to_string(), Some(r.get("mayWrite").and_then(Value::as_bool).unwrap_or(false))))
                }
                _ => return bad(),
            },
            None => {
                let mut stmt =
                    self.conn.prepare("SELECT sharee_id FROM shares WHERE account_id = ? AND list_id = ?")?;
                let existing: Vec<String> =
                    stmt.query_map(params![account, list_id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
                let new = match value {
                    Value::Null => Map::new(),
                    Value::Object(m) => m.clone(),
                    _ => return bad(),
                };
                for e in existing {
                    if !new.contains_key(&e) {
                        entries.push((e, None));
                    }
                }
                for (k, v) in new {
                    match v.as_object() {
                        Some(r) => entries.push((k, Some(r.get("mayWrite").and_then(Value::as_bool).unwrap_or(false)))),
                        None => return bad(),
                    }
                }
            }
        }
        // Check everything before changing anything.
        for (sharee, _) in &entries {
            let exists: bool =
                self.conn.query_row("SELECT COUNT(*) FROM users WHERE id = ?", [sharee], |r| r.get::<_, i64>(0))? > 0;
            if sharee == account || !exists {
                return bad();
            }
        }
        self.touch(account, Some(list_id));
        let list_name = load(self.conn, account, "ShoppingList", list_id)?
            .and_then(|r| r.data)
            .and_then(|d| d.get("name").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_else(|| list_id.to_string());
        for (sharee, rights) in entries {
            let to: String = self
                .conn
                .query_row("SELECT username FROM users WHERE id = ?", [&sharee], |r| r.get(0))
                .unwrap_or_else(|_| sharee.clone());
            let owner = &self.user.username;
            self.fx.log.push(match rights {
                None => format!("{owner:?} stopped sharing list {list_name:?} with {to:?}"),
                Some(false) => format!("{owner:?} shared list {list_name:?} with {to:?} (view)"),
                Some(true) => format!("{owner:?} shared list {list_name:?} with {to:?} (edit)"),
            });
            if rights.is_none() {
                self.fx.dropped.entry(account.to_string()).or_default().insert(sharee.clone());
            }
            match rights {
                None => self.conn.execute(
                    "DELETE FROM shares WHERE account_id = ? AND list_id = ? AND sharee_id = ?",
                    params![account, list_id, sharee],
                )?,
                Some(w) => self.conn.execute(
                    "INSERT INTO shares (account_id, list_id, sharee_id, may_write) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT (account_id, list_id, sharee_id) DO UPDATE SET may_write = ?4",
                    params![account, list_id, sharee, w as i64],
                )?,
            };
            self.conn.execute(
                "INSERT INTO view_resets (account_id, viewer_id, modseq) VALUES (?1, ?2, ?3)
                 ON CONFLICT (account_id, viewer_id) DO UPDATE SET modseq = ?3",
                params![account, sharee, m],
            )?;
            self.lift_list_states(account, m)?;
        }
        Ok(Ok(()))
    }
}

/// The shopping rules for a stale state change (SYNC.md, "Conflicts"). `expected` is the state the client
/// saw before it acted. What happened in the shop wins: putting something in the cart beats a stale move or
/// delete. (Buying is a delete by the end-of-trip sweep, so it's refused if someone took the item back out.)
fn state_conflict(current: &Map<String, Value>, target: Option<&str>, expected: Option<&str>) -> Option<Value> {
    let expected = expected?;
    let now = current.get("state").and_then(Value::as_str).unwrap_or("");
    if now == expected {
        return None;
    }
    if target == Some("cart") {
        None
    } else {
        Some(json!({
            "type": "itemStateConflict", "properties": ["state"], "currentState": now,
            "description": format!("the item is now {now}, not {expected}"),
        }))
    }
}
