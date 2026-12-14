//! End-to-end tests through the HTTP router, as a client would see it.

use axum::{Router, body::Body, http::Request};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spice_server::{admin, db, http};
use tower::ServiceExt;

const USING: &[&str] = &["urn:ietf:params:jmap:core", "urn:x-spice:jmap:lists", "urn:x-spice:jmap:library"];

struct T {
    state: http::AppState,
    app: Router,
}

struct Who {
    id: String,
    token: String,
}

impl T {
    fn new() -> Self {
        let state = http::AppState::new(db::open_in_memory().unwrap());
        T { app: http::router(state.clone()), state }
    }

    fn user(&self, name: &str) -> Who {
        let db = self.state.0.db.lock().unwrap();
        let (id, token) = admin::add_user(&db, name, name).unwrap();
        Who { id, token }
    }

    fn share(&self, owner: &Who, list: &str, sharee: &Who, write: Option<bool>) {
        let mut db = self.state.0.db.lock().unwrap();
        admin::share(&mut db, &owner.id, list, &sharee.id, write).unwrap();
    }

    async fn raw(&self, method: &str, uri: &str, token: Option<&str>, body: Option<Value>) -> (u16, Value) {
        let mut req = Request::builder().method(method).uri(uri).header("host", "test");
        if let Some(t) = token {
            req = req.header("authorization", format!("Bearer {t}"));
        }
        let body = body.map(|b| Body::from(b.to_string())).unwrap_or_else(Body::empty);
        let resp = self.app.clone().oneshot(req.body(body).unwrap()).await.unwrap();
        let status = resp.status().as_u16();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    /// Run method calls; returns the response arguments in order (errors come back as {"error": type}).
    async fn call(&self, who: &Who, calls: Value) -> Vec<Value> {
        let calls: Vec<Value> =
            calls.as_array().unwrap().iter().enumerate().map(|(i, c)| json!([c[0], c[1], format!("c{i}")])).collect();
        let (status, body) =
            self.raw("POST", "/jmap", Some(&who.token), Some(json!({"using": USING, "methodCalls": calls}))).await;
        assert_eq!(status, 200, "{body}");
        body["methodResponses"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| if r[0] == "error" { json!({"error": r[1]["type"]}) } else { r[1].clone() })
            .collect()
    }

    async fn one(&self, who: &Who, name: &str, args: Value) -> Value {
        self.call(who, json!([[name, args]])).await.remove(0)
    }
}

fn item(list: &str, name: &str, state: &str) -> Value {
    json!({"listId": list, "name": name, "state": state})
}

#[tokio::test]
async fn session_and_auth() {
    let t = T::new();
    let a = t.user("alice");
    let (status, _) = t.raw("GET", "/.well-known/jmap", None, None).await;
    assert_eq!(status, 401);
    let (status, _) = t.raw("GET", "/.well-known/jmap", Some("spice_nope"), None).await;
    assert_eq!(status, 401);
    let (status, s) = t.raw("GET", "/.well-known/jmap", Some(&a.token), None).await;
    assert_eq!(status, 200);
    assert_eq!(s["primaryAccounts"]["urn:x-spice:jmap:lists"], a.id);
    assert_eq!(s["apiUrl"], "http://test/jmap");
    assert_eq!(s["accounts"].as_object().unwrap().len(), 1);

    let (status, p) =
        t.raw("POST", "/jmap", Some(&a.token), Some(json!({"using": ["urn:x-nope"], "methodCalls": []}))).await;
    assert_eq!(status, 400);
    assert_eq!(p["type"], "urn:ietf:params:jmap:error:unknownCapability");
}

#[tokio::test]
async fn create_get_update_destroy_changes() {
    let t = T::new();
    let a = t.user("alice");
    let acc = &a.id;
    let r = t
        .call(
            &a,
            json!([
                ["ShoppingList/set", {"accountId": acc, "create": {"list-main-0001": {"name": "Main List"}}}],
                ["ListItem/set", {"accountId": acc, "create": {
                    "item-milk-0001": item("list-main-0001", "Milk", "buy"),
                    "item-eggs-0001": item("#list-main-0001", "Eggs", "buy"),
                    "bad": {"listId": "list-main-0001", "name": "Bad", "state": "lost"},
                    "orphan-001": item("no-such-list", "Orphan", "buy"),
                }}],
            ]),
        )
        .await;
    assert_eq!(r[0]["created"]["list-main-0001"]["id"], "list-main-0001");
    assert_eq!(r[0]["created"]["list-main-0001"]["sortKey"], "a0", "defaults are returned");
    assert_eq!(r[1]["created"]["item-milk-0001"]["id"], "item-milk-0001");
    assert_eq!(r[1]["created"]["item-eggs-0001"]["id"], "item-eggs-0001");
    assert_eq!(r[1]["notCreated"]["bad"]["properties"], json!(["state"]));
    assert_eq!(r[1]["notCreated"]["orphan-001"]["properties"], json!(["listId"]));
    let s1 = r[1]["newState"].as_str().unwrap().to_string();

    // Creating an id that exists is refused, so two devices' seed data never duplicates.
    let r = t
        .one(&a, "ShoppingList/set", json!({"accountId": acc, "create": {"list-main-0001": {"name": "Main List"}}}))
        .await;
    assert_eq!(r["notCreated"]["list-main-0001"]["type"], "alreadyExists");

    let r = t.one(&a, "ListItem/get", json!({"accountId": acc, "ids": ["item-milk-0001", "nope"]})).await;
    assert_eq!(r["list"][0]["name"], "Milk");
    assert_eq!(r["list"][0]["unit"], "unit");
    assert_eq!(r["notFound"], json!(["nope"]));

    let r = t
        .one(
            &a,
            "ListItem/set",
            json!({"accountId": acc,
            "update": {"item-milk-0001": {"notes": "lactose free", "amount": 2}},
            "destroy": ["item-eggs-0001"]}),
        )
        .await;
    assert_eq!(r["updated"], json!({"item-milk-0001": null}));
    assert_eq!(r["destroyed"], json!(["item-eggs-0001"]));

    let r =
        t.one(&a, "ListItem/set", json!({"accountId": acc, "update": {"item-milk-0001": {"colour": "white"}}})).await;
    assert_eq!(r["notUpdated"]["item-milk-0001"]["properties"], json!(["colour"]));

    let r = t.one(&a, "ListItem/changes", json!({"accountId": acc, "sinceState": s1})).await;
    assert_eq!(r["updated"], json!(["item-milk-0001"]));
    assert_eq!(r["destroyed"], json!(["item-eggs-0001"]));
    assert_eq!(r["created"], json!([]));

    let r = t.one(&a, "ListItem/changes", json!({"accountId": acc, "sinceState": "0"})).await;
    assert_eq!(r["created"], json!(["item-milk-0001"]), "created then destroyed is left out");

    // Recreating a destroyed id is refused too: the delete wins.
    let r = t
        .one(
            &a,
            "ListItem/set",
            json!({"accountId": acc, "create": {"item-eggs-0001": item("list-main-0001", "Eggs", "buy")}}),
        )
        .await;
    assert_eq!(r["notCreated"]["item-eggs-0001"]["type"], "idDestroyed");

    let r = t.one(&a, "ListItem/changes", json!({"accountId": acc, "sinceState": "999"})).await;
    assert_eq!(r["error"], "cannotCalculateChanges");

    let r = t.one(&a, "ListItem/set", json!({"accountId": acc, "ifInState": "1", "update": {}})).await;
    assert_eq!(r["error"], "stateMismatch");
}

#[tokio::test]
async fn changes_paging_and_back_references() {
    let t = T::new();
    let a = t.user("alice");
    let acc = &a.id;
    t.one(&a, "ShoppingList/set", json!({"accountId": acc, "create": {"L1": {"name": "Main"}}})).await;
    let mut create = serde_json::Map::new();
    for i in 0..5 {
        create.insert(format!("item-{i}"), item("L1", &format!("Thing {i}"), "buy"));
    }
    t.one(&a, "ListItem/set", json!({"accountId": acc, "create": create})).await;

    let mut since = "0".to_string();
    let mut seen = Vec::new();
    loop {
        let r = t.one(&a, "ListItem/changes", json!({"accountId": acc, "sinceState": since, "maxChanges": 2})).await;
        assert!(r["created"].as_array().unwrap().len() <= 2);
        seen.extend(r["created"].as_array().unwrap().iter().cloned());
        since = r["newState"].as_str().unwrap().to_string();
        if r["hasMoreChanges"] == false {
            break;
        }
    }
    assert_eq!(seen.len(), 5);

    let r = t
        .call(&a, json!([
            ["ListItem/changes", {"accountId": acc, "sinceState": "0"}],
            ["ListItem/get", {"accountId": acc, "#ids": {"resultOf": "c0", "name": "ListItem/changes", "path": "/created"}, "properties": ["name"]}],
        ]))
        .await;
    assert_eq!(r[1]["list"].as_array().unwrap().len(), 5);
    assert!(r[1]["list"][0].get("state").is_none(), "properties filter applies");
}

#[tokio::test]
async fn stale_state_changes_follow_the_shopping_rules() {
    let t = T::new();
    let a = t.user("alice");
    let acc = &a.id;
    t.one(&a, "ShoppingList/set", json!({"accountId": acc, "create": {"L1": {"name": "Main"}}})).await;
    t.one(
        &a,
        "ListItem/set",
        json!({"accountId": acc, "create": {
            "milk": item("L1", "Milk", "buy"), "bread": item("L1", "Bread", "buy"), "jam": item("L1", "Jam", "buy"),
        }}),
    )
    .await;

    // Phone A puts milk in the cart. Phone B, which still thinks it's on the Buy List, deletes it: refused.
    t.one(
        &a,
        "ListItem/set",
        json!({"accountId": acc, "update": {"milk": {"state": "cart"}}, "expectedStates": {"milk": "buy"}}),
    )
    .await;
    let r = t
        .one(&a, "ListItem/set", json!({"accountId": acc, "destroy": ["milk"], "expectedStates": {"milk": "buy"}}))
        .await;
    assert_eq!(r["notDestroyed"]["milk"]["type"], "itemStateConflict");
    assert_eq!(r["notDestroyed"]["milk"]["currentState"], "cart");

    // B takes the milk back out of the cart; A's stale end-of-trip sweep (a delete) is refused.
    t.one(
        &a,
        "ListItem/set",
        json!({"accountId": acc, "update": {"milk": {"state": "buy"}}, "expectedStates": {"milk": "cart"}}),
    )
    .await;
    let r = t
        .one(&a, "ListItem/set", json!({"accountId": acc, "destroy": ["milk"], "expectedStates": {"milk": "cart"}}))
        .await;
    assert_eq!(r["notDestroyed"]["milk"]["type"], "itemStateConflict");
    // A stale "Next time" (expecting the cart) is refused too.
    let r = t
        .one(
            &a,
            "ListItem/set",
            json!({"accountId": acc, "update": {"milk": {"state": "next"}}, "expectedStates": {"milk": "cart"}}),
        )
        .await;
    assert_eq!(r["notUpdated"]["milk"]["type"], "itemStateConflict");

    // B moved bread to Next Time; A (stale) puts it in the cart anyway. The cart wins.
    t.one(
        &a,
        "ListItem/set",
        json!({"accountId": acc, "update": {"bread": {"state": "next"}}, "expectedStates": {"bread": "buy"}}),
    )
    .await;
    let r = t
        .one(
            &a,
            "ListItem/set",
            json!({"accountId": acc, "update": {"bread": {"state": "cart"}}, "expectedStates": {"bread": "buy"}}),
        )
        .await;
    assert_eq!(r["updated"], json!({"bread": null}));

    // A matching expectation (or none) is a normal write.
    let r = t
        .one(&a, "ListItem/set", json!({"accountId": acc, "destroy": ["jam"], "expectedStates": {"jam": "buy"}}))
        .await;
    assert_eq!(r["destroyed"], json!(["jam"]));
    let r = t
        .one(
            &a,
            "ListItem/set",
            json!({"accountId": acc, "update": {"milk": {"notes": "x"}}, "expectedStates": {"milk": "buy"}}),
        )
        .await;
    assert_eq!(r["updated"], json!({"milk": null}), "edits that don't change state ignore the expectation");
}

#[tokio::test]
async fn sharing_a_list() {
    let t = T::new();
    let a = t.user("alice");
    let b = t.user("bob");
    let acc = a.id.clone();
    t.one(
        &a,
        "ShoppingList/set",
        json!({"accountId": acc, "create": {"family": {"name": "Family"}, "private": {"name": "Secret"}}}),
    )
    .await;
    t.one(
        &a,
        "ListItem/set",
        json!({"accountId": acc, "create": {
            "milk": item("family", "Milk", "buy"), "gift": item("private", "Gift", "buy"),
        }}),
    )
    .await;
    t.one(&a, "Category/set", json!({"accountId": acc, "create": {"cat-1": {"name": "Dairy"}}})).await;

    // Not shared yet: Bob can't see Alice's account.
    let r = t.one(&b, "ShoppingList/get", json!({"accountId": acc})).await;
    assert_eq!(r["error"], "accountNotFound");

    // Alice shares "Family" with Bob through JMAP.
    let r = t
        .one(
            &a,
            "ShoppingList/set",
            json!({"accountId": acc, "update": {"family": {
                format!("shareWith/{}", b.id): {"mayRead": true, "mayWrite": true},
            }}}),
        )
        .await;
    assert_eq!(r["updated"], json!({"family": null}), "{r}");

    let (_, s) = t.raw("GET", "/.well-known/jmap", Some(&b.token), None).await;
    assert_eq!(s["accounts"][&acc]["isPersonal"], false);
    assert_eq!(s["accounts"][&acc]["accountCapabilities"], json!({"urn:x-spice:jmap:lists": {}}));

    let r = t.one(&b, "ShoppingList/get", json!({"accountId": acc})).await;
    let lists = r["list"].as_array().unwrap();
    assert_eq!(lists.len(), 1);
    assert_eq!(lists[0]["name"], "Family");
    assert_eq!(lists[0]["myRights"]["mayAdmin"], false);
    let r = t.one(&b, "ListItem/get", json!({"accountId": acc, "ids": null})).await;
    assert_eq!(r["list"].as_array().unwrap().len(), 1, "only the shared list's items");
    let r = t.one(&b, "ListItem/get", json!({"accountId": acc, "ids": ["gift"]})).await;
    assert_eq!(r["notFound"], json!(["gift"]));
    let r = t.one(&b, "Category/get", json!({"accountId": acc})).await;
    assert_eq!(r["error"], "accountNotSupportedByMethod", "a library is never shared");

    let r = t.one(&a, "ShoppingList/get", json!({"accountId": acc, "ids": ["family"]})).await;
    assert_eq!(r["list"][0]["shareWith"][&b.id]["mayWrite"], true);

    // Bob can add to and tick off the shared list, and run its trip timer, but not rename it or touch the other list.
    let state =
        t.one(&b, "ListItem/get", json!({"accountId": acc, "ids": []})).await["state"].as_str().unwrap().to_string();
    let r = t
        .call(&b, json!([
            ["ListItem/set", {"accountId": acc, "create": {"bread": item("family", "Bread", "buy"), "sneaky": item("private", "Sneaky", "buy")},
                              "update": {"milk": {"state": "cart"}, "gift": {"notes": "peek"}}}],
            ["ShoppingList/set", {"accountId": acc, "update": {"family": {"name": "Bob's"}}}],
            ["ShoppingList/set", {"accountId": acc, "update": {"family": {"sideActivityAt": "2026-12-12T01:00:00Z"}}}],
        ]))
        .await;
    assert!(r[0]["created"]["bread"].is_object());
    assert_eq!(r[0]["notCreated"]["sneaky"]["type"], "forbidden");
    assert_eq!(r[0]["updated"], json!({"milk": null}));
    assert_eq!(r[0]["notUpdated"]["gift"]["type"], "notFound");
    assert_eq!(r[1]["notUpdated"]["family"]["type"], "forbidden");
    assert_eq!(r[2]["updated"], json!({"family": null}));

    // Alice moves a private item around: Bob's /changes doesn't reveal it.
    t.one(&a, "ListItem/set", json!({"accountId": acc, "update": {"gift": {"notes": "wrap it"}}})).await;
    let r = t.one(&b, "ListItem/changes", json!({"accountId": acc, "sinceState": state})).await;
    assert_eq!(r["created"], json!(["bread"]));
    assert_eq!(r["updated"], json!(["milk"]));
    assert_eq!(r["destroyed"], json!([]), "Bob hears nothing about Alice's private items");

    // Read-only sharing.
    t.share(&a, "family", &b, Some(false));
    let r = t.one(&b, "ListItem/set", json!({"accountId": acc, "update": {"milk": {"notes": "x"}}})).await;
    assert_eq!(r["notUpdated"]["milk"]["type"], "forbidden");
    let r = t.one(&b, "ListItem/changes", json!({"accountId": acc, "sinceState": state})).await;
    assert_eq!(r["error"], "cannotCalculateChanges", "a sharing change makes the sharee refetch");

    // Unsharing removes the account from Bob's session.
    t.share(&a, "family", &b, None);
    let (_, s) = t.raw("GET", "/.well-known/jmap", Some(&b.token), None).await;
    assert!(s["accounts"].get(&acc).is_none());
}

#[tokio::test]
async fn purged_tombstones_force_a_resync() {
    let t = T::new();
    let a = t.user("alice");
    let acc = &a.id;
    t.one(&a, "Bundle/set", json!({"accountId": acc, "create": {"b1": {"name": "Tacos"}, "b2": {"name": "Pasta"}}}))
        .await;
    t.one(&a, "Bundle/set", json!({"accountId": acc, "destroy": ["b1"]})).await;
    {
        let mut db = t.state.0.db.lock().unwrap();
        db.execute("UPDATE objects SET destroyed_at = 0 WHERE destroyed = 1", []).unwrap();
        assert_eq!(admin::purge(&mut db, 90).unwrap(), 1);
    }
    let r = t.one(&a, "Bundle/changes", json!({"accountId": acc, "sinceState": "1"})).await;
    assert_eq!(r["error"], "cannotCalculateChanges");
    let r = t.one(&a, "Bundle/get", json!({"accountId": acc})).await;
    let st = r["state"].as_str().unwrap();
    let r = t.one(&a, "Bundle/changes", json!({"accountId": acc, "sinceState": st})).await;
    assert_eq!(r["created"], json!([]));
}

#[tokio::test]
async fn library_types_validate() {
    let t = T::new();
    let a = t.user("alice");
    let acc = &a.id;
    let r = t
        .call(&a, json!([
            ["Category/set", {"accountId": acc, "create": {"c1": {"name": "Dairy", "colorIndex": 3}, "c2": {"name": "X", "colorIndex": 40}}}],
            ["CatalogItem/set", {"accountId": acc, "create": {"milk": {"name": "Milk", "categoryId": "#c1"}}}],
            ["Barcode/set", {"accountId": acc, "create": {"bc1": {"code": "9300633123456", "format": "EAN_13", "catalogItemId": "milk"}}}],
            ["CatalogItem/get", {"accountId": acc, "ids": ["milk"]}],
        ]))
        .await;
    assert_eq!(r[0]["notCreated"]["c2"]["properties"], json!(["colorIndex"]));
    assert_eq!(r[3]["list"][0]["categoryId"], "c1");
    assert_eq!(r[3]["list"][0]["timesUsed"], 0);
    assert!(r[2]["created"]["bc1"].is_object());
}

#[tokio::test]
async fn invites_sign_people_in() {
    use spice_server::invite::{self, NewInvite};
    let t = T::new();
    let (single, group) = {
        let db = t.state.0.db.lock().unwrap();
        let single = invite::create(
            &db,
            &NewInvite { user_id: None, name: Some("Aunty Sue"), uses: 1, expire_days: 7, revoke_others: false },
        )
        .unwrap();
        let group = invite::create(
            &db,
            &NewInvite { user_id: None, name: None, uses: 2, expire_days: 7, revoke_others: false },
        )
        .unwrap();
        (single, group)
    };
    let tr = &t;
    let join = |body: Value| async move { tr.raw("POST", "/join", None, Some(body)).await };

    // One person: the account is made on first use, named by the invite; the code then stops working.
    let (status, r) = join(json!({"code": single.to_lowercase(), "device": "Pixel 9"})).await;
    assert_eq!(status, 200, "{r}");
    assert_eq!(r["name"], "Aunty Sue");
    assert_eq!(r["username"], "auntysue");
    let sue = Who { id: r["accountId"].as_str().unwrap().into(), token: r["token"].as_str().unwrap().into() };
    let (status, s) = t.raw("GET", "/.well-known/jmap", Some(&sue.token), None).await;
    assert_eq!(status, 200);
    assert_eq!(s["primaryAccounts"]["urn:x-spice:jmap:lists"], sue.id);
    let (status, r) = join(json!({"code": single, "device": "thief"})).await;
    assert_eq!(status, 403);
    assert_eq!(r["type"], "invalidInvite");

    // A group invite: each joiner names themselves and gets their own account, until the uses run out.
    let (status, r) = join(json!({"code": group, "device": "x"})).await;
    assert_eq!((status, r["type"].as_str()), (400, Some("nameRequired")));
    let (_, a) = join(json!({"code": group, "device": "a", "name": "Sam"})).await;
    let (_, b) = join(json!({"code": group, "device": "b", "name": "Sam"})).await;
    assert_eq!((a["username"].as_str(), b["username"].as_str()), (Some("sam"), Some("sam2")));
    assert_ne!(a["accountId"], b["accountId"]);
    let (status, _) = join(json!({"code": group, "device": "c", "name": "Kim"})).await;
    assert_eq!(status, 403, "used up");

    // Another phone for an existing person joins the same account.
    let code = {
        let db = t.state.0.db.lock().unwrap();
        invite::create(
            &db,
            &NewInvite { user_id: Some(&sue.id), name: None, uses: 1, expire_days: 7, revoke_others: false },
        )
        .unwrap()
    };
    let (_, r) = join(json!({"code": code, "device": "Tablet"})).await;
    assert_eq!(r["accountId"].as_str(), Some(sue.id.as_str()));
    let tablet_token = r["token"].as_str().unwrap().to_string();
    {
        let db = t.state.0.db.lock().unwrap();
        let devices = admin::devices(&db, &sue.id).unwrap();
        assert_eq!(devices.iter().map(|d| d.1.as_str()).collect::<Vec<_>>(), ["Pixel 9", "Tablet"]);
        admin::revoke(&db, &sue.id, &devices[0].0).unwrap();
    }
    let (status, _) = t.raw("GET", "/.well-known/jmap", Some(&sue.token), None).await;
    assert_eq!(status, 401, "a revoked phone is signed out");

    // A replacement phone: making the invite signs out every device on the account straight away, and cancels
    // the account's other unused invites.
    let (status, _) = t.raw("GET", "/.well-known/jmap", Some(&tablet_token), None).await;
    assert_eq!(status, 200);
    let (spare, kept) = {
        let db = t.state.0.db.lock().unwrap();
        assert_eq!(admin::devices(&db, &sue.id).unwrap().len(), 1);
        let spare = invite::create(
            &db,
            &NewInvite { user_id: Some(&sue.id), name: None, uses: 1, expire_days: 7, revoke_others: false },
        )
        .unwrap();
        // What `spice-server invite --user sue --revoke` does.
        assert_eq!(invite::sign_out_all(&db, &sue.id).unwrap(), 1);
        let code = invite::create(
            &db,
            &NewInvite { user_id: Some(&sue.id), name: None, uses: 1, expire_days: 7, revoke_others: true },
        )
        .unwrap();
        assert!(admin::devices(&db, &sue.id).unwrap().is_empty(), "signed out before anyone joins");
        (spare, code)
    };
    let (status, _) = t.raw("GET", "/.well-known/jmap", Some(&tablet_token), None).await;
    assert_eq!(status, 401, "the old device stops working as soon as the invite is made");
    let (status, _) = join(json!({"code": spare, "device": "Thief"})).await;
    assert_eq!(status, 403, "other unused invites into the account are cancelled");
    let (_, r) = join(json!({"code": kept, "device": "New phone"})).await;
    assert_eq!(r["accountId"].as_str(), Some(sue.id.as_str()));
    let new_token = r["token"].as_str().unwrap().to_string();
    {
        let db = t.state.0.db.lock().unwrap();
        let devices = admin::devices(&db, &sue.id).unwrap();
        assert_eq!(devices.iter().map(|d| d.1.as_str()).collect::<Vec<_>>(), ["New phone"]);
        let row = admin::invites(&db).unwrap().into_iter().find(|i| i.kind.starts_with("replacement")).unwrap();
        assert_eq!(row.kind, "replacement phone for Aunty Sue");
        assert_eq!(row.used_by, "Aunty Sue (New phone)");
    }
    let (status, _) = t.raw("GET", "/.well-known/jmap", Some(&new_token), None).await;
    assert_eq!(status, 200, "the replacement phone works");

    // Expired invites don't work.
    let old = {
        let db = t.state.0.db.lock().unwrap();
        let c = invite::create(
            &db,
            &NewInvite { user_id: None, name: Some("Late"), uses: 1, expire_days: 7, revoke_others: false },
        )
        .unwrap();
        db.execute("UPDATE invites SET expires_at = 0 WHERE user_id IS NULL AND name = 'Late'", []).unwrap();
        c
    };
    let (status, _) = join(json!({"code": old, "device": "x"})).await;
    assert_eq!(status, 403);
}

#[tokio::test]
async fn deleting_a_user() {
    let t = T::new();
    let a = t.user("alice");
    let b = t.user("bob");
    let (aa, ba) = (a.id.clone(), b.id.clone());
    t.one(&a, "ShoppingList/set", json!({"accountId": aa, "create": {"family": {"name": "Family"}}})).await;
    t.one(&b, "ShoppingList/set", json!({"accountId": ba, "create": {"bobs": {"name": "Bob's"}}})).await;
    t.one(&b, "ListItem/set", json!({"accountId": ba, "create": {"beer": item("bobs", "Beer", "buy")}})).await;
    t.share(&a, "family", &b, Some(true));
    t.share(&b, "bobs", &a, Some(true));
    let (_, s) = t.raw("GET", "/.well-known/jmap", Some(&a.token), None).await;
    assert!(s["accounts"].get(&ba).is_some(), "Alice sees Bob's shared list's account");
    let before = t.one(&a, "ShoppingList/get", json!({"accountId": aa, "ids": ["family"]})).await;
    assert!(before["list"][0]["shareWith"].get(&ba).is_some());
    let state = before["state"].as_str().unwrap().to_string();

    let d = {
        let mut db = t.state.0.db.lock().unwrap();
        admin::delete_user(&mut db, &b.id).unwrap()
    };
    assert_eq!(d.devices, 1);
    assert_eq!(d.unshared, 1);
    assert!(d.objects >= 2, "{d:?}");

    let (status, _) = t.raw("GET", "/.well-known/jmap", Some(&b.token), None).await;
    assert_eq!(status, 401, "Bob's phones are signed out");
    let (_, s) = t.raw("GET", "/.well-known/jmap", Some(&a.token), None).await;
    assert!(s["accounts"].get(&ba).is_none(), "Bob's account leaves Alice's session, so her phone drops his list");
    // Alice's list changed (shareWith lost Bob), so her other phones hear about it.
    let ch = t.one(&a, "ShoppingList/changes", json!({"accountId": aa, "sinceState": state})).await;
    assert_eq!(ch["updated"], json!(["family"]), "{ch}");
    let after = t.one(&a, "ShoppingList/get", json!({"accountId": aa, "ids": ["family"]})).await;
    assert!(after["list"][0]["shareWith"].get(&ba).is_none(), "{after}");
    {
        let db = t.state.0.db.lock().unwrap();
        assert_eq!(admin::user_id(&db, "bob").unwrap(), None);
        let left: i64 = db
            .query_row("SELECT (SELECT count(*) FROM objects WHERE account_id = ?1) + (SELECT count(*) FROM shares WHERE account_id = ?1 OR sharee_id = ?1)", [&ba], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }
}

// ------------------------------------------------------------------ abuse and isolation limits

/// Result references can only carry ids, never whole results, and Core/echo takes none.
#[tokio::test]
async fn references_cannot_amplify() {
    let t = T::new();
    let a = t.user("alice");
    let acc = a.id.clone();
    let r = t
        .call(&a, json!([
            ["Core/echo", {"x": "aaaaaaaaaa"}],
            ["Core/echo", {"#y": {"resultOf": "c0", "name": "Core/echo", "path": ""}}],
            ["ListItem/get", {"accountId": acc, "#ids": {"resultOf": "c0", "name": "Core/echo", "path": ""}}],
            ["ListItem/get", {"accountId": acc, "#ids": {"resultOf": "c0", "name": "Core/echo", "path": "/x"}}],
            ["ShoppingList/get", {"accountId": acc, "#ids": {"resultOf": "c3", "name": "ListItem/get", "path": "/list"}}],
        ]))
        .await;
    assert_eq!(r[1]["error"], "invalidArguments", "echo can't reference");
    assert_eq!(r[2]["error"], "invalidResultReference", "an empty path would copy the whole result");
    assert_eq!(r[3]["error"], "invalidArguments", "a plain string resolves (ids just has to be a list): {}", r[3]);
    assert_eq!(r[4]["error"], "invalidResultReference", "only ids, not objects");

    // Too many ids in one get, and too many references in one call.
    let many: Vec<String> = (0..5001).map(|i| format!("i{i}")).collect();
    let r = t.one(&a, "ListItem/get", json!({"accountId": acc, "ids": many})).await;
    assert_eq!(r["error"], "requestTooLarge");
    let refs: serde_json::Map<String, Value> =
        (0..5).map(|i| (format!("#p{i}"), json!({"resultOf": "c0", "name": "Core/echo", "path": "/x"}))).collect();
    let mut args = refs;
    args.insert("accountId".into(), json!(acc));
    let r = t.call(&a, json!([["Core/echo", {"x": "a"}], ["ListItem/get", args]])).await;
    assert_eq!(r[1]["error"], "invalidArguments");

    // A huge duplicate properties list is folded to a set, not scanned per object.
    let props: Vec<&str> = std::iter::repeat_n("id", 200_000).collect();
    let r = t.one(&a, "ListItem/get", json!({"accountId": acc, "properties": props})).await;
    assert!(r["list"].is_array(), "{r}");
}

/// Storage quotas, and creation ids must be real ids (so one create map can't be replayed).
#[tokio::test]
async fn quotas_and_creation_ids() {
    let t = T::new();
    let a = t.user("alice");
    let acc = a.id.clone();
    let create: serde_json::Map<String, Value> =
        (0..201).map(|i| (format!("list-{i:04}"), json!({"name": format!("L{i}")}))).collect();
    let r = t.one(&a, "ShoppingList/set", json!({"accountId": acc, "create": create})).await;
    assert_eq!(r["created"].as_object().unwrap().len(), 200);
    assert_eq!(r["notCreated"]["list-0200"]["type"], "overQuota");
    let r = t.one(&a, "Category/set", json!({"accountId": acc, "create": {"not an id!": {"name": "x"}}})).await;
    assert_eq!(r["notCreated"]["not an id!"]["type"], "invalidProperties");
}

/// A sharee learns nothing about the owner's private objects, even by guessing ids.
/// A failed object leaves nothing behind.
#[tokio::test]
async fn sharees_learn_nothing_and_sets_are_per_object_atomic() {
    let t = T::new();
    let a = t.user("alice");
    let b = t.user("bob");
    let acc = a.id.clone();
    t.one(
        &a,
        "ShoppingList/set",
        json!({"accountId": acc, "create": {"family": {"name": "F"}, "private": {"name": "P"}}}),
    )
    .await;
    t.one(&a, "ListItem/set", json!({"accountId": acc, "create": {"secret-1": item("private", "Gift", "buy")}})).await;
    t.share(&a, "family", &b, Some(true));
    let r =
        t.one(&b, "ListItem/set", json!({"accountId": acc, "create": {"secret-1": item("family", "x", "buy")}})).await;
    assert_eq!(r["notCreated"]["secret-1"]["type"], "forbidden");
    assert!(r["notCreated"]["secret-1"].get("existingId").is_none());

    // A create whose shareWith is invalid doesn't leave a ghost list; a bad update doesn't drop existing shares.
    let r = t
        .one(
            &a,
            "ShoppingList/set",
            json!({"accountId": acc, "create": {"ghost": {"name": "G", "shareWith": {"nobody": {"mayRead": true}}}}}),
        )
        .await;
    assert_eq!(r["notCreated"]["ghost"]["type"], "invalidProperties");
    let r = t.one(&a, "ShoppingList/get", json!({"accountId": acc, "ids": ["ghost"]})).await;
    assert_eq!(r["notFound"], json!(["ghost"]));
    let r = t
        .one(
            &a,
            "ShoppingList/set",
            json!({"accountId": acc, "update": {"family": {"shareWith": {"nobody": {"mayRead": true}}}}}),
        )
        .await;
    assert_eq!(r["notUpdated"]["family"]["type"], "invalidProperties");
    let r = t.one(&a, "ShoppingList/get", json!({"accountId": acc, "ids": ["family"]})).await;
    assert!(r["list"][0]["shareWith"].get(&b.id).is_some(), "Bob still has it: {r}");
}

/// Push goes only to people who can see the change.
#[tokio::test]
async fn push_reaches_only_people_who_can_see_it() {
    let t = T::new();
    let a = t.user("alice");
    let b = t.user("bob");
    let acc = a.id.clone();
    t.one(
        &a,
        "ShoppingList/set",
        json!({"accountId": acc, "create": {"family": {"name": "F"}, "private": {"name": "P"}}}),
    )
    .await;
    t.share(&a, "family", &b, Some(true));
    let mut rx = t.state.0.push.subscribe();
    let who = |p: &http::Push| -> Vec<(String, Vec<&'static str>)> {
        p.to.iter().map(|(w, ts)| (w.clone(), ts.keys().copied().collect())).collect()
    };
    t.one(&a, "Category/set", json!({"accountId": acc, "create": {"cat-1": {"name": "Dairy"}}})).await;
    assert_eq!(who(&rx.try_recv().unwrap()), vec![(a.id.clone(), vec!["Category"])]);
    t.one(&a, "ListItem/set", json!({"accountId": acc, "create": {"p-1": item("private", "Gift", "buy")}})).await;
    assert_eq!(who(&rx.try_recv().unwrap()), vec![(a.id.clone(), vec!["ListItem"])], "private list: Bob isn't told");
    t.one(&a, "ListItem/set", json!({"accountId": acc, "create": {"f-1": item("family", "Milk", "buy")}})).await;
    assert_eq!(
        who(&rx.try_recv().unwrap()),
        vec![(a.id.clone(), vec!["ListItem"]), (b.id.clone(), vec!["ListItem"])],
        "shared list: Bob is told"
    );
    // Unsharing tells Bob, although he can no longer see the list.
    t.one(&a, "ShoppingList/set", json!({"accountId": acc, "update": {"family": {"shareWith": null}}})).await;
    let p = rx.try_recv().unwrap();
    assert!(p.to.iter().any(|(w, _)| *w == b.id), "{p:?}");
}

/// A token can hold only a few event streams open.
#[tokio::test]
async fn event_streams_are_capped_per_token() {
    let t = T::new();
    let a = t.user("alice");
    let mut open = Vec::new();
    for _ in 0..8 {
        let req = Request::get("/eventsource?types=*&closeafter=no&ping=0")
            .header("authorization", format!("Bearer {}", a.token))
            .body(Body::empty())
            .unwrap();
        let resp = t.app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), 200);
        open.push(resp);
    }
    let req = Request::get("/eventsource?types=*&closeafter=no&ping=0")
        .header("authorization", format!("Bearer {}", a.token))
        .body(Body::empty())
        .unwrap();
    assert_eq!(t.app.clone().oneshot(req).await.unwrap().status(), 429);
    open.pop();
    let req = Request::get("/eventsource?types=*&closeafter=no&ping=0")
        .header("authorization", format!("Bearer {}", a.token))
        .body(Body::empty())
        .unwrap();
    assert_eq!(t.app.clone().oneshot(req).await.unwrap().status(), 200, "closing one frees a slot");
}

/// Session URLs come from public_url when it's set, and a forwarded scheme can only be http or https.
#[tokio::test]
async fn session_urls_are_not_taken_from_the_client() {
    let t = T::new();
    let a = t.user("alice");
    let req = Request::get("/.well-known/jmap")
        .header("host", "evil.example")
        .header("x-forwarded-proto", "javascript")
        .header("authorization", format!("Bearer {}", a.token))
        .body(Body::empty())
        .unwrap();
    let body = t.app.clone().oneshot(req).await.unwrap().into_body().collect().await.unwrap().to_bytes();
    let s: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(s["apiUrl"], "http://evil.example/jmap");

    let state =
        http::AppState::with_public_url(db::open_in_memory().unwrap(), Some("https://spice.example.net".into()));
    let token = {
        let db = state.0.db();
        admin::add_user(&db, "sue", "Sue").unwrap().1
    };
    let req = Request::get("/.well-known/jmap")
        .header("host", "evil.example")
        .header("authorization", format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
    let body = http::router(state).oneshot(req).await.unwrap().into_body().collect().await.unwrap().to_bytes();
    let s: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(s["apiUrl"], "https://spice.example.net/jmap");
}

/// Replacement phones cancel other invites; usernames promised by personal invites are kept
/// for them; names are cleaned of invisible characters; stored strings can't carry control characters.
#[tokio::test]
async fn invite_and_name_hardening() {
    use spice_server::invite::{self, NewInvite};
    let t = T::new();
    let (bob_invite, group) = {
        let db = t.state.0.db();
        let bob = invite::create(
            &db,
            &NewInvite { user_id: None, name: Some("Bob"), uses: 1, expire_days: 7, revoke_others: false },
        )
        .unwrap();
        let group = invite::create(
            &db,
            &NewInvite { user_id: None, name: None, uses: 5, expire_days: 7, revoke_others: false },
        )
        .unwrap();
        (bob, group)
    };
    let tr = &t;
    let join = |body: Value| async move { tr.raw("POST", "/join", None, Some(body)).await };
    let (_, r) = join(json!({"code": group, "device": "x", "name": "Bob"})).await;
    assert_eq!(r["username"], "bob2", "'bob' is waiting for the real Bob");
    let (_, r) = join(json!({"code": bob_invite, "device": "Pixel"})).await;
    assert_eq!(r["username"], "bob");
    let (status, r) = join(json!({"code": group, "device": "x", "name": "\u{200b}\u{202e}"})).await;
    assert_eq!((status, r["type"].as_str()), (400, Some("nameRequired")), "an invisible name isn't a name");
    let (_, r) =
        join(json!({"code": group, "device": "x' with invite 'aaaa\u{202e}", "name": "Eve\u{2028}Smith"})).await;
    assert_eq!(r["name"], "Eve Smith");

    // Replacement phone: other open invites into the account die with the old phones.
    let bob =
        t.state.0.db().query_row("SELECT id FROM users WHERE username = 'bob'", [], |r| r.get::<_, String>(0)).unwrap();
    let (spare, replace) = {
        let db = t.state.0.db();
        let spare = invite::create(
            &db,
            &NewInvite { user_id: Some(&bob), name: None, uses: 3, expire_days: 7, revoke_others: false },
        )
        .unwrap();
        let replace = invite::create(
            &db,
            &NewInvite { user_id: Some(&bob), name: None, uses: 1, expire_days: 7, revoke_others: true },
        )
        .unwrap();
        (spare, replace)
    };
    let (status, _) = join(json!({"code": replace, "device": "New phone"})).await;
    assert_eq!(status, 200);
    let (status, _) = join(json!({"code": spare, "device": "Thief"})).await;
    assert_eq!(status, 403, "the spare invite was cancelled too");

    // Control characters and bidi overrides can't be stored.
    let a = t.user("alice");
    let r = t
        .one(&a, "ShoppingList/set", json!({"accountId": a.id, "create": {"l-1": {"name": "\u{1b}]0;pwned\u{7}"}, "l-2": {"name": "a\u{202e}b"}, "l-3": {"name": "👨\u{200d}👩\u{200d}👧 Family"}}}))
        .await;
    assert_eq!(r["notCreated"]["l-1"]["type"], "invalidProperties");
    assert_eq!(r["notCreated"]["l-2"]["type"], "invalidProperties");
    assert!(r["created"]["l-3"].is_object(), "emoji with zero-width joiners are fine: {r}");
    let r = t.one(&a, "ListItem/set", json!({"accountId": a.id, "create": {"i-1": {"listId": "l-3", "name": "Milk", "state": "buy", "notes": "two\nbottles\tplease"}}})).await;
    assert!(r["created"]["i-1"].is_object(), "newlines and tabs in notes are fine: {r}");
}

/// /health actually checks the database.
#[tokio::test]
async fn health_checks_the_database() {
    let t = T::new();
    let (status, _) = t.raw("GET", "/health", None, None).await;
    assert_eq!(status, 200);
}

/// Principal/get lists everyone on the server, so people can share lists with each other in the app.
#[tokio::test]
async fn principals_list_everyone() {
    let t = T::new();
    let a = t.user("alice");
    let b = t.user("bob");
    let req = json!({"using": ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:principals"],
        "methodCalls": [["Principal/get", {"accountId": a.id}, "p"], ["Principal/get", {"accountId": b.id}, "q"]]});
    let (status, r) = t.raw("POST", "/jmap", Some(&a.token), Some(req)).await;
    assert_eq!(status, 200, "{r}");
    let list = &r["methodResponses"][0][1]["list"];
    let names: Vec<&str> = list.as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["alice", "bob"]);
    assert_eq!(list[1]["id"], json!(b.id));
    assert_eq!(r["methodResponses"][1][1]["type"], "accountNotFound", "only your own account");
    // Without the capability in `using`, the method isn't available.
    let r = t.one(&a, "Principal/get", json!({"accountId": a.id})).await;
    assert_eq!(r["error"], "unknownMethod");
    let (_, s) = t.raw("GET", "/.well-known/jmap", Some(&a.token), None).await;
    assert!(s["capabilities"].get("urn:ietf:params:jmap:principals").is_some());
}

/// POST /invite: a signed-in device makes a one-time invite for another device on the same account.
#[tokio::test]
async fn devices_invite_their_own_devices() {
    let t = T::new();
    let a = t.user("alice");
    let (status, _) = t.raw("POST", "/invite", None, Some(json!({}))).await;
    assert_eq!(status, 401, "needs a signed-in device");

    // A tablet: the phone stays signed in.
    let (status, r) = t.raw("POST", "/invite", Some(&a.token), Some(json!({"kind": "device"}))).await;
    assert_eq!(status, 200, "{r}");
    assert!(r["expiresAt"].as_str().unwrap().ends_with('Z'));
    let (status, j) = t.raw("POST", "/join", None, Some(json!({"code": r["code"], "device": "Tablet"}))).await;
    assert_eq!(status, 200, "{j}");
    assert_eq!(j["accountId"], json!(a.id));
    let tablet = j["token"].as_str().unwrap().to_string();
    assert_eq!(t.raw("GET", "/.well-known/jmap", Some(&a.token), None).await.0, 200, "the phone still works");

    // A newer invite replaces an unused older one.
    let (_, old) = t.raw("POST", "/invite", Some(&a.token), Some(json!({}))).await;
    let (_, new) = t.raw("POST", "/invite", Some(&tablet), Some(json!({"signOutOthers": true}))).await;
    assert_eq!(t.raw("POST", "/join", None, Some(json!({"code": old["code"], "device": "x"}))).await.0, 403);
    // Nothing is signed out until the new phone joins.
    assert_eq!(t.raw("GET", "/.well-known/jmap", Some(&a.token), None).await.0, 200);
    let (status, j) = t.raw("POST", "/join", None, Some(json!({"code": new["code"], "device": "New phone"}))).await;
    assert_eq!(status, 200, "{j}");
    assert_eq!(j["accountId"], json!(a.id));
    assert_eq!(t.raw("GET", "/.well-known/jmap", Some(&a.token), None).await.0, 401, "old phone signed out");
    assert_eq!(t.raw("GET", "/.well-known/jmap", Some(&tablet), None).await.0, 401, "and the tablet");
    let new_token = j["token"].as_str().unwrap();
    assert_eq!(t.raw("GET", "/.well-known/jmap", Some(new_token), None).await.0, 200);
    // Used up.
    assert_eq!(t.raw("POST", "/join", None, Some(json!({"code": new["code"], "device": "y"}))).await.0, 403);
    let db = t.state.0.db.lock().unwrap();
    let kinds: Vec<String> = admin::invites(&db).unwrap().into_iter().map(|i| i.kind).collect();
    assert!(kinds.contains(&"replacement phone for alice (made by alice in the app)".to_string()), "{kinds:?}");
    assert!(kinds.contains(&"another phone for alice (made by alice in the app)".to_string()), "{kinds:?}");
}

/// Admins can make a group invite for new people from the app; nobody else can.
#[tokio::test]
async fn only_admins_invite_people() {
    let t = T::new();
    let a = t.user("alice");
    let b = t.user("bob");
    let caps = |s: &Value| s["capabilities"]["urn:x-spice:invites"]["mayInvitePeople"].clone();
    let (_, s) = t.raw("GET", "/.well-known/jmap", Some(&b.token), None).await;
    assert_eq!(caps(&s), json!(false));

    // Not an admin: refused, and nothing is made.
    let (status, r) = t.raw("POST", "/invite", Some(&b.token), Some(json!({"kind": "people"}))).await;
    assert_eq!(status, 403, "{r}");
    assert_eq!(r["type"], "forbidden");
    assert!(r.get("code").is_none());
    let (status, _) = t.raw("POST", "/invite", Some(&b.token), Some(json!({"kind": "nonsense"}))).await;
    assert_eq!(status, 400);
    assert!(admin::invites(&t.state.0.db.lock().unwrap()).unwrap().is_empty());

    {
        let db = t.state.0.db.lock().unwrap();
        admin::set_admin(&db, &a.id, true).unwrap();
    }
    let (_, s) = t.raw("GET", "/.well-known/jmap", Some(&a.token), None).await;
    assert_eq!(caps(&s), json!(true));
    let (status, r) = t.raw("POST", "/invite", Some(&a.token), Some(json!({"kind": "people"}))).await;
    assert_eq!(status, 200, "{r}");
    let code = r["code"].clone();
    // Each joiner names themselves and gets their own account.
    let (status, j) = t.raw("POST", "/join", None, Some(json!({"code": code, "device": "p"}))).await;
    assert_eq!((status, j["type"].as_str()), (400, Some("nameRequired")));
    let (status, j) = t.raw("POST", "/join", None, Some(json!({"code": code, "device": "p", "name": "Carol"}))).await;
    assert_eq!(status, 200, "{j}");
    assert_eq!(j["username"], "carol");
    assert_ne!(j["accountId"], json!(a.id));
    let (status, j) = t.raw("POST", "/join", None, Some(json!({"code": code, "device": "q", "name": "Dave"}))).await;
    assert_eq!(status, 200, "{j}");
    {
        let db = t.state.0.db.lock().unwrap();
        let row = admin::invites(&db).unwrap().pop().unwrap();
        assert_eq!(row.kind, "group (made by alice in the app)");
        assert_eq!(row.remaining, 98);
        assert!(row.user_id.is_none());
        // No longer an admin: refused again.
        admin::set_admin(&db, &a.id, false).unwrap();
    }
    let (status, _) = t.raw("POST", "/invite", Some(&a.token), Some(json!({"kind": "people"}))).await;
    assert_eq!(status, 403);
}

/// Fixes from the security review of app invites.
#[tokio::test]
async fn app_invites_close_the_back_doors() {
    use spice_server::invite::{self, AppInvite, AppInviteError};
    let t = T::new();
    let a = t.user("alice");
    let b = t.user("bob");
    let post = |token: String, body: Value| {
        let t = &t;
        async move { t.raw("POST", "/invite", Some(&token), Some(body)).await }
    };
    let hash = |tok: &str| spice_server::util::sha256_hex(tok);

    // Malformed requests are refused rather than read as a device invite.
    for body in
        [json!("people"), json!([1]), json!({"kind": ["people"]}), json!({"kind": 1}), json!({"signOutOthers": "yes"})]
    {
        assert_eq!(post(b.token.clone(), body.clone()).await.0, 400, "{body}");
    }

    // The token and admin flag are checked again inside the write, so a revoke or `admin --off` that lands after
    // authentication can't leave an invite behind.
    {
        let mut db = t.state.0.db.lock().unwrap();
        assert_eq!(
            invite::create_in_app(&mut db, &hash("spice_gone"), AppInvite::Device { revoke_others: false }).unwrap(),
            Err(AppInviteError::SignedOut)
        );
        assert_eq!(
            invite::create_in_app(&mut db, &hash(&b.token), AppInvite::People { expire_days: 7 }).unwrap(),
            Err(AppInviteError::NotAdmin)
        );
    }

    // Revoking a device cancels the invites it made.
    let (_, inv) = post(b.token.clone(), json!({"kind": "device"})).await;
    {
        let db = t.state.0.db.lock().unwrap();
        let dev = admin::devices(&db, &b.id).unwrap()[0].0.clone();
        admin::revoke(&db, &b.id, &dev).unwrap();
    }
    let (status, _) = t.raw("POST", "/join", None, Some(json!({"code": inv["code"], "device": "thief"}))).await;
    assert_eq!(status, 403, "the revoked device's invite is cancelled");

    // An admin's group invites die with every sign-out path, and when they stop being an admin.
    {
        let db = t.state.0.db.lock().unwrap();
        admin::set_admin(&db, &a.id, true).unwrap();
    }
    let group = |t: &T| {
        let mut db = t.state.0.db.lock().unwrap();
        invite::create_in_app(&mut db, &hash(&a.token), AppInvite::People { expire_days: 7 }).unwrap().unwrap().0
    };
    let live = |t: &T, code: &str| {
        let db = t.state.0.db.lock().unwrap();
        db.query_row(
            "SELECT remaining FROM invites WHERE code_hash = ?",
            [spice_server::util::sha256_hex(&format!("invite:{}", invite::normalize(code)))],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
            > 0
    };
    let g1 = group(&t);
    {
        let db = t.state.0.db.lock().unwrap();
        admin::cancel_group_invites_by(&db, &a.id).unwrap();
    }
    assert!(!live(&t, &g1), "admin --off cancels them");
    let g2 = group(&t);
    let (_, mv) = post(a.token.clone(), json!({"kind": "device", "signOutOthers": true})).await;
    let (status, j) = t.raw("POST", "/join", None, Some(json!({"code": mv["code"], "device": "new"}))).await;
    assert_eq!(status, 200, "{j}");
    assert!(!live(&t, &g2), "moving phones cancels them");
    let a_token = j["token"].as_str().unwrap().to_string();
    let g3 = {
        let mut db = t.state.0.db.lock().unwrap();
        invite::create_in_app(&mut db, &hash(&a_token), AppInvite::People { expire_days: 7 }).unwrap().unwrap().0
    };
    {
        let db = t.state.0.db.lock().unwrap();
        invite::sign_out_all(&db, &a.id).unwrap();
    }
    assert!(!live(&t, &g3), "a lost-phone sign-out cancels them");

    // Accounts remember the invite and its maker, even after the maker is deleted.
    let c = t.user("carol");
    {
        let db = t.state.0.db.lock().unwrap();
        admin::set_admin(&db, &c.id, true).unwrap();
    }
    let (_, gi) = post(c.token.clone(), json!({"kind": "people"})).await;
    let (_, j) = t.raw("POST", "/join", None, Some(json!({"code": gi["code"], "device": "p", "name": "Erin"}))).await;
    {
        let mut db = t.state.0.db.lock().unwrap();
        admin::delete_user(&mut db, &c.id).unwrap();
        let erin = admin::list_users(&db).unwrap().into_iter().find(|u| u.username == "erin").unwrap();
        assert_eq!(erin.invited_by.as_deref(), Some(c.id.as_str()), "the maker's id survives their deletion");
        assert_eq!(erin.invite_id, Some(invite::id_of_code(gi["code"].as_str().unwrap())));
        assert_eq!(j["accountId"], json!(erin.id));
    }

    // At most 20 invites a person an hour.
    let d = t.user("dave");
    let mut codes = Vec::new();
    for _ in 0..20 {
        let (status, r) = post(d.token.clone(), json!({})).await;
        assert_eq!(status, 200);
        codes.push(r["code"].clone());
    }
    assert_eq!(post(d.token.clone(), json!({})).await.0, 429);
    // Superseded device invites are deleted, not left behind.
    let db = t.state.0.db.lock().unwrap();
    let n: i64 = db.query_row("SELECT COUNT(*) FROM invites WHERE user_id = ?", [&d.id], |r| r.get(0)).unwrap();
    assert_eq!(n, 1);
}

/// CORS: the web app can call the server from another origin.
#[tokio::test]
async fn cors_for_the_web_app() {
    let t = T::new();
    let a = t.user("alice");
    let req = Request::builder()
        .method("OPTIONS")
        .uri("/jmap")
        .header("origin", "https://example.github.io")
        .header("access-control-request-method", "POST")
        .header("access-control-request-headers", "authorization, content-type")
        .body(Body::empty())
        .unwrap();
    let resp = t.app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status().as_u16(), 204);
    assert_eq!(resp.headers()["access-control-allow-origin"], "*");
    assert!(resp.headers()["access-control-allow-headers"].to_str().unwrap().contains("authorization"));
    let req = Request::builder()
        .uri("/.well-known/jmap")
        .header("authorization", format!("Bearer {}", a.token))
        .header("origin", "https://example.github.io")
        .body(Body::empty())
        .unwrap();
    let resp = t.app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status().as_u16(), 200);
    assert_eq!(resp.headers()["access-control-allow-origin"], "*");
    // Errors carry it too, so the page can read them.
    let req = Request::builder().uri("/.well-known/jmap").body(Body::empty()).unwrap();
    let resp = t.app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status().as_u16(), 401);
    assert_eq!(resp.headers()["access-control-allow-origin"], "*");
}

/// GET /join: the page a shared invite link opens, offering the app and (when configured) the web app.
#[tokio::test]
async fn invite_page_offers_the_app_and_the_web_app() {
    let get = |app: Router, uri: &'static str| async move {
        let resp = app
            .oneshot(Request::builder().uri(uri).header("host", "spice.test").body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = resp.status().as_u16();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        (status, String::from_utf8(bytes.to_vec()).unwrap())
    };
    let plain = http::router(http::AppState::with_public_url(
        db::open_in_memory().unwrap(),
        Some("https://spice.example.net".into()),
    ));
    let (status, page) = get(plain.clone(), "/join?code=ABCD-EFGH-JKLM-NPQR-STUV").await;
    assert_eq!(status, 200);
    assert!(
        page.contains("spice://join?server=https%3A%2F%2Fspice.example.net&amp;code=ABCD-EFGH-JKLM-NPQR-STUV"),
        "{page}"
    );
    assert!(!page.contains("Spice for the web"), "no web app configured");
    assert!(!page.contains("Get Spice for Android"), "no APK configured");
    let (status, _) = get(plain.clone(), "/join?code=%3Cscript%3E").await;
    assert_eq!(status, 400, "codes are checked before they go anywhere near the page");
    let (status, _) = get(plain, "/join").await;
    assert_eq!(status, 400);

    let web = http::router(http::AppState::configured(
        db::open_in_memory().unwrap(),
        Some("https://spice.example.net".into()),
        7,
        Some("https://me.github.io/Spice/".into()),
        Some("https://files.example.net/spice-latest-release.apk".into()),
        true,
    ));
    let (_, page) = get(web, "/join?code=ABCD-EFGH&group=1").await;
    assert!(page.contains("Open in Spice for the web"));
    assert!(
        page.contains(
            r#"<a class="btn alt" href="https://files.example.net/spice-latest-release.apk">Get Spice for Android</a>"#
        ),
        "{page}"
    );
    assert!(
        page.contains(
            "https://me.github.io/Spice/?server=https%3A%2F%2Fspice.example.net&amp;code=ABCD-EFGH&amp;group=1"
        ),
        "{page}"
    );
    assert!(page.contains("spice://join?server=https%3A%2F%2Fspice.example.net&amp;code=ABCD-EFGH&amp;group=1"));
}

/// CombinedList: a private, synced view of several lists (library capability: never visible to sharees).
#[tokio::test]
async fn combined_lists_are_private_and_checked() {
    let t = T::new();
    let a = t.user("alice");
    let b = t.user("bob");
    let r = t
        .one(
            &a,
            "CombinedList/set",
            json!({"accountId": a.id, "create": {"cl1": {"name": "Family groceries",
            "lists": [{"accountId": a.id, "listId": "list0001"}, {"accountId": b.id, "listId": "list0002"}]}}}),
        )
        .await;
    assert!(r["created"]["cl1"].is_object(), "{r}");
    let got = t.one(&a, "CombinedList/get", json!({"accountId": a.id, "ids": ["cl1"]})).await;
    assert_eq!(got["list"][0]["lists"][1]["accountId"], json!(b.id));
    // Defaults to no lists; members must be {accountId, listId} with real ids.
    let r = t.one(&a, "CombinedList/set", json!({"accountId": a.id, "create": {"cl2": {"name": "Empty"}}})).await;
    assert!(r["created"]["cl2"].is_object(), "{r}");
    let got = t.one(&a, "CombinedList/get", json!({"accountId": a.id, "ids": ["cl2"]})).await;
    assert_eq!(got["list"][0]["lists"], json!([]));
    for bad in [
        json!("x"),
        json!([{"listId": "l1"}]),
        json!([{"accountId": "a b", "listId": "l1"}]),
        json!([{"accountId": "a", "listId": "l", "x": 1}]),
    ] {
        let r = t
            .one(&a, "CombinedList/set", json!({"accountId": a.id, "create": {"cl3": {"name": "Bad", "lists": bad}}}))
            .await;
        assert_eq!(r["notCreated"]["cl3"]["type"], "invalidProperties", "{r}");
    }
    // Sharing a list with bob doesn't show him alice's combined lists.
    t.one(&a, "ShoppingList/set", json!({"accountId": a.id, "create": {"list0001": {"name": "Groceries"}}})).await;
    t.share(&a, "list0001", &b, Some(true));
    let r = t.one(&b, "CombinedList/get", json!({"accountId": a.id})).await;
    assert!(r.get("error").is_some(), "{r}");
}

/// Something created and destroyed since a client's state is still reported as destroyed: the client may have created
/// it itself (pushed, then cut short before fetching), and must hear that someone else deleted it.
#[tokio::test]
async fn created_then_destroyed_is_reported_as_destroyed() {
    let t = T::new();
    let a = t.user("alice");
    let acc = &a.id;
    let r =
        t.one(&a, "ShoppingList/set", json!({"accountId": acc, "create": {"list-main-0001": {"name": "Main"}}})).await;
    let since = r["newState"].as_str().unwrap().to_string();
    t.one(
        &a,
        "ListItem/set",
        json!({"accountId": acc, "create": {"item-milk-0001": item("list-main-0001", "Milk", "buy")}}),
    )
    .await;
    t.one(&a, "ListItem/set", json!({"accountId": acc, "destroy": ["item-milk-0001"]})).await;
    let ch = t.one(&a, "ListItem/changes", json!({"accountId": acc, "sinceState": since})).await;
    assert_eq!(ch["created"], json!([]), "{ch}");
    assert_eq!(ch["destroyed"], json!(["item-milk-0001"]), "{ch}");
}
