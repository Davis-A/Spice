//! The data types served over JMAP, and how their properties are validated.

use crate::util;
use serde_json::{Map, Value};

pub const CORE: &str = "urn:ietf:params:jmap:core";
/// Shopping lists and their items: shareable.
pub const LISTS: &str = "urn:x-spice:jmap:lists";
/// Your own catalogue, categories and bundles: never shared.
pub const LIBRARY: &str = "urn:x-spice:jmap:library";
/// RFC 9670 principals: here, a directory of the people on this server, for sharing.
pub const PRINCIPALS: &str = "urn:ietf:params:jmap:principals";
/// Session capability: the app can make invites at `POST /invite` (`mayInvitePeople` for admins).
pub const INVITES: &str = "urn:x-spice:invites";

#[derive(Clone, Copy, Debug)]
pub enum Kind {
    Str,
    StrOrNull,
    Id,
    IdOrNull,
    Int(i64, i64),
    NumOrNull,
    Date,
    DateOrNull,
    Enum(&'static [&'static str]),
    /// A list of lists by where the server keeps them: `[{"accountId": …, "listId": …}]`, at most
    /// [`MAX_LIST_REFS`] (a combined list's members, in your own account or shared with you).
    ListRefs,
}

pub const MAX_LIST_REFS: usize = 200;

#[derive(Clone, Copy, Debug)]
pub enum Default {
    Required,
    Null,
    Str(&'static str),
    Int(i64),
    Now,
    EmptyArray,
}

#[derive(Debug)]
pub struct Prop {
    pub name: &'static str,
    pub kind: Kind,
    pub default: Default,
}

#[derive(Debug)]
pub struct TypeDef {
    pub name: &'static str,
    pub capability: &'static str,
    pub props: &'static [Prop],
    /// The property copied into `objects.parent_id`.
    pub parent: Option<&'static str>,
}

impl TypeDef {
    pub fn prop(&self, name: &str) -> Option<&Prop> {
        self.props.iter().find(|p| p.name == name)
    }
}

const fn p(name: &'static str, kind: Kind, default: Default) -> Prop {
    Prop { name, kind, default }
}

pub const ITEM_STATES: &[&str] = &["next", "buy", "cart"];
const MAX_STR: usize = 2000;

pub static SHOPPING_LIST: TypeDef = TypeDef {
    name: "ShoppingList",
    capability: LISTS,
    parent: None,
    props: &[
        p("name", Kind::Str, Default::Required),
        p("sortKey", Kind::Str, Default::Str("a0")),
        p("sideActivityAt", Kind::DateOrNull, Default::Null),
        p("createdAt", Kind::Date, Default::Now),
    ],
};

pub static LIST_ITEM: TypeDef = TypeDef {
    name: "ListItem",
    capability: LISTS,
    parent: Some("listId"),
    props: &[
        p("listId", Kind::Id, Default::Required),
        p("state", Kind::Enum(ITEM_STATES), Default::Required),
        p("name", Kind::Str, Default::Required),
        p("bundleName", Kind::StrOrNull, Default::Null),
        p("notes", Kind::Str, Default::Str("")),
        p("amount", Kind::NumOrNull, Default::Null),
        p("unit", Kind::Str, Default::Str("unit")),
        p("sortKey", Kind::Str, Default::Str("a0")),
        p("addedAt", Kind::Date, Default::Now),
        p("stateChangedAt", Kind::Date, Default::Now),
        p("createdAt", Kind::Date, Default::Now),
    ],
};

pub static CATEGORY: TypeDef = TypeDef {
    name: "Category",
    capability: LIBRARY,
    parent: None,
    props: &[
        p("name", Kind::Str, Default::Required),
        p("colorIndex", Kind::Int(0, 19), Default::Int(0)),
        p("sortKey", Kind::Str, Default::Str("a0")),
        p("createdAt", Kind::Date, Default::Now),
    ],
};

pub static CATALOG_ITEM: TypeDef = TypeDef {
    name: "CatalogItem",
    capability: LIBRARY,
    parent: None,
    props: &[
        p("name", Kind::Str, Default::Required),
        p("categoryId", Kind::IdOrNull, Default::Null),
        p("lastBoughtAt", Kind::DateOrNull, Default::Null),
        p("timesUsed", Kind::Int(0, i64::MAX), Default::Int(0)),
        p("createdAt", Kind::Date, Default::Now),
    ],
};

pub static BARCODE: TypeDef = TypeDef {
    name: "Barcode",
    capability: LIBRARY,
    parent: None,
    props: &[
        p("code", Kind::Str, Default::Required),
        p("format", Kind::Str, Default::Str("")),
        p("catalogItemId", Kind::Id, Default::Required),
        p("createdAt", Kind::Date, Default::Now),
    ],
};

pub static BUNDLE: TypeDef = TypeDef {
    name: "Bundle",
    capability: LIBRARY,
    parent: None,
    props: &[
        p("name", Kind::Str, Default::Required),
        p("sortKey", Kind::Str, Default::Str("a0")),
        p("createdAt", Kind::Date, Default::Now),
    ],
};

pub static BUNDLE_ITEM: TypeDef = TypeDef {
    name: "BundleItem",
    capability: LIBRARY,
    parent: None,
    props: &[
        p("bundleId", Kind::Id, Default::Required),
        p("name", Kind::Str, Default::Required),
        p("notes", Kind::Str, Default::Str("")),
        p("amount", Kind::NumOrNull, Default::Null),
        p("unit", Kind::Str, Default::Str("unit")),
        p("sortKey", Kind::Str, Default::Str("a0")),
        p("addedAt", Kind::Date, Default::Now),
        p("createdAt", Kind::Date, Default::Now),
    ],
};

/// A combined list: a named view of several lists, yours and shared with you. Private to its owner, like bundles;
/// it only refers to lists, it doesn't share or contain them.
pub static COMBINED_LIST: TypeDef = TypeDef {
    name: "CombinedList",
    capability: LIBRARY,
    parent: None,
    props: &[
        p("name", Kind::Str, Default::Required),
        p("sortKey", Kind::Str, Default::Str("a0")),
        p("lists", Kind::ListRefs, Default::EmptyArray),
        p("createdAt", Kind::Date, Default::Now),
    ],
};

pub static ALL: &[&TypeDef] =
    &[&SHOPPING_LIST, &LIST_ITEM, &CATEGORY, &CATALOG_ITEM, &BARCODE, &BUNDLE, &BUNDLE_ITEM, &COMBINED_LIST];

pub fn by_name(name: &str) -> Option<&'static TypeDef> {
    ALL.iter().copied().find(|t| t.name == name)
}

pub fn default_value(d: Default, now: &str) -> Option<Value> {
    match d {
        Default::Required => None,
        Default::Null => Some(Value::Null),
        Default::Str(s) => Some(Value::String(s.into())),
        Default::Int(i) => Some(Value::from(i)),
        Default::Now => Some(Value::String(now.into())),
        Default::EmptyArray => Some(Value::Array(Vec::new())),
    }
}

pub fn valid(kind: Kind, v: &Value) -> bool {
    // No control characters (bar newline and tab) or bidi overrides: names end up in other people's lists
    // and in the admin's terminal.
    let short = |s: &str| {
        s.len() <= MAX_STR
            && !s.chars().any(|c| {
                (c.is_control() && c != '\n' && c != '\t')
                    || matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
            })
    };
    match (kind, v) {
        (Kind::Str, Value::String(s)) => short(s),
        (Kind::StrOrNull, Value::Null) => true,
        (Kind::StrOrNull, Value::String(s)) => short(s),
        (Kind::Id, Value::String(s)) => util::is_jmap_id(s),
        (Kind::IdOrNull, Value::Null) => true,
        (Kind::IdOrNull, Value::String(s)) => util::is_jmap_id(s),
        (Kind::Int(lo, hi), Value::Number(n)) => n.as_i64().is_some_and(|i| i >= lo && i <= hi),
        (Kind::NumOrNull, Value::Null) => true,
        (Kind::NumOrNull, Value::Number(n)) => n.as_f64().is_some_and(f64::is_finite),
        (Kind::Date, Value::String(s)) => util::is_utc_date(s),
        (Kind::DateOrNull, Value::Null) => true,
        (Kind::DateOrNull, Value::String(s)) => util::is_utc_date(s),
        (Kind::Enum(options), Value::String(s)) => options.contains(&s.as_str()),
        (Kind::ListRefs, Value::Array(refs)) => {
            refs.len() <= MAX_LIST_REFS
                && refs.iter().all(|r| {
                    r.as_object().is_some_and(|o| {
                        o.len() == 2
                            && o.get("accountId").and_then(Value::as_str).is_some_and(util::is_jmap_id)
                            && o.get("listId").and_then(Value::as_str).is_some_and(util::is_jmap_id)
                    })
                })
        }
        _ => false,
    }
}

/// Fill defaults and check every property of a complete object. Returns the invalid property names.
pub fn complete(td: &TypeDef, obj: &mut Map<String, Value>, now: &str) -> Result<(), Vec<String>> {
    let mut bad: Vec<String> = obj.keys().filter(|k| td.prop(k).is_none()).cloned().collect();
    for prop in td.props {
        match obj.get(prop.name) {
            None => match default_value(prop.default, now) {
                Some(v) => {
                    obj.insert(prop.name.into(), v);
                }
                None => bad.push(prop.name.into()),
            },
            Some(v) if !valid(prop.kind, v) => bad.push(prop.name.into()),
            Some(_) => {}
        }
    }
    if bad.is_empty() { Ok(()) } else { Err(bad) }
}
