//! Command-line administration: users, devices (tokens), invites, sharing and tombstone purging.

use crate::util;
use rusqlite::{Connection, OptionalExtension, params};

pub fn create_user(conn: &Connection, username: &str, display_name: &str) -> rusqlite::Result<String> {
    let id = format!("u{}", util::random_hex(6));
    conn.execute(
        "INSERT INTO users (id, username, display_name) VALUES (?, ?, ?)",
        params![id, username, display_name],
    )?;
    Ok(id)
}

/// A user plus a token, for scripts and tests (people normally join with `invite`).
pub fn add_user(conn: &Connection, username: &str, display_name: &str) -> rusqlite::Result<(String, String)> {
    let id = create_user(conn, username, display_name)?;
    let token = new_token(conn, &id, "initial")?;
    Ok((id, token))
}

/// (device id, label, created ms) for each of a user's tokens.
pub fn devices(conn: &Connection, user_id: &str) -> rusqlite::Result<Vec<(String, String, i64)>> {
    let mut stmt = conn.prepare("SELECT hash, label, created_at FROM tokens WHERE user_id = ? ORDER BY created_at")?;
    stmt.query_map([user_id], |r| Ok((r.get::<_, String>(0)?[..8].to_string(), r.get(1)?, r.get(2)?)))?.collect()
}

/// Sign a device out, and cancel any invites it made in the app. Returns how many tokens were removed.
pub fn revoke(conn: &Connection, user_id: &str, device_id: &str) -> rusqlite::Result<usize> {
    if device_id.len() < 4 {
        return Ok(0);
    }
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE invites SET remaining = 0 WHERE remaining > 0 AND made_by_token IN
             (SELECT hash FROM tokens WHERE user_id = ? AND hash LIKE ? || '%')",
        params![user_id, device_id],
    )?;
    let n = tx.execute("DELETE FROM tokens WHERE user_id = ? AND hash LIKE ? || '%'", params![user_id, device_id])?;
    tx.commit()?;
    Ok(n)
}

/// Cancel the group invites someone made in the app (when they stop being an admin). Returns how many.
pub fn cancel_group_invites_by(conn: &Connection, user_id: &str) -> rusqlite::Result<usize> {
    conn.execute("UPDATE invites SET remaining = 0 WHERE made_by = ? AND user_id IS NULL AND remaining > 0", [user_id])
}

pub struct InviteRow {
    pub id: String,
    /// "Alice", "another phone for Alice", "replacement phone for Alice" or "group", with " (made by Alice in the
    /// app)" for invites made at `POST /invite`.
    pub kind: String,
    pub remaining: i64,
    pub expires_at: i64,
    pub used_by: String,
    /// The account a `--user` invite signs phones into.
    pub user_id: Option<String>,
    /// Who made it in the app, if anyone.
    pub made_by: Option<String>,
}

impl InviteRow {
    pub fn is_live(&self) -> bool {
        self.remaining > 0 && self.expires_at > util::now_ms()
    }
}

/// A person's display name and how many devices they have, for confirmations.
pub fn describe_user(conn: &Connection, user_id: &str) -> rusqlite::Result<(String, i64)> {
    conn.query_row(
        "SELECT display_name, (SELECT COUNT(*) FROM tokens WHERE user_id = ?1) FROM users WHERE id = ?1",
        [user_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
}

pub fn invites(conn: &Connection) -> rusqlite::Result<Vec<InviteRow>> {
    let mut stmt = conn.prepare(
        "SELECT i.code_hash, u.display_name, i.name, i.remaining, i.expires_at, i.used_by, i.revoke_others, i.user_id,
                m.username, i.made_by
         FROM invites i LEFT JOIN users u ON u.id = i.user_id LEFT JOIN users m ON m.id = i.made_by
         ORDER BY i.created_at",
    )?;
    stmt.query_map([], |r| {
        let existing: Option<String> = r.get(1)?;
        let name: Option<String> = r.get(2)?;
        let made_by: Option<String> = r.get(8)?;
        let by = made_by.as_deref().map(|m| format!(" (made by {m} in the app)")).unwrap_or_default();
        Ok(InviteRow {
            id: crate::invite::id_of_hash(&r.get::<_, String>(0)?).to_string(),
            kind: match (existing, name) {
                (Some(u), _) if r.get::<_, bool>(6)? => format!("replacement phone for {u}{by}"),
                (Some(u), _) => format!("another phone for {u}{by}"),
                (None, Some(n)) => n,
                (None, None) => format!("group{by}"),
            },
            remaining: r.get(3)?,
            expires_at: r.get(4)?,
            used_by: r.get(5)?,
            user_id: r.get(7)?,
            made_by: r.get(9)?,
        })
    })?
    .collect()
}

/// Expire an invite now.
pub fn uninvite(conn: &Connection, id: &str) -> rusqlite::Result<usize> {
    if id.len() < 4 {
        return Ok(0);
    }
    conn.execute("UPDATE invites SET expires_at = ? WHERE code_hash LIKE ? || '%'", params![util::now_ms(), id])
}

pub fn new_token(conn: &Connection, user_id: &str, label: &str) -> rusqlite::Result<String> {
    let token = util::new_token();
    conn.execute(
        "INSERT INTO tokens (hash, user_id, label, created_at) VALUES (?, ?, ?, ?)",
        params![util::sha256_hex(&token), user_id, label, util::now_ms()],
    )?;
    Ok(token)
}

pub fn user_id(conn: &Connection, username: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row("SELECT id FROM users WHERE username = ?", [username], |r| r.get(0)).optional()
}

pub struct UserRow {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub is_admin: bool,
    /// The invite the account was made with, and who made that invite in the app: their username, or their user
    /// id if they've since been deleted. None for CLI-made invites and `adduser`.
    pub invite_id: Option<String>,
    pub invited_by: Option<String>,
}

pub fn list_users(conn: &Connection) -> rusqlite::Result<Vec<UserRow>> {
    let mut stmt = conn.prepare(
        "SELECT u.id, u.username, u.display_name, u.is_admin, u.invite_id, COALESCE(m.username, u.invited_by)
         FROM users u LEFT JOIN users m ON m.id = u.invited_by ORDER BY u.username",
    )?;
    stmt.query_map([], |r| {
        Ok(UserRow {
            id: r.get(0)?,
            username: r.get(1)?,
            display_name: r.get(2)?,
            is_admin: r.get(3)?,
            invite_id: r.get(4)?,
            invited_by: r.get(5)?,
        })
    })?
    .collect()
}

/// Let someone invite people from the app, or stop them.
pub fn set_admin(conn: &Connection, user_id: &str, admin: bool) -> rusqlite::Result<usize> {
    conn.execute("UPDATE users SET is_admin = ? WHERE id = ?", params![admin, user_id])
}

/// (id, name, shared with) for each live list of a user.
pub fn lists(conn: &Connection, account: &str) -> rusqlite::Result<Vec<(String, String, Vec<String>)>> {
    let mut stmt = conn.prepare(
        "SELECT id, json_extract(data, '$.name') FROM objects WHERE account_id = ? AND type = 'ShoppingList' AND destroyed = 0",
    )?;
    let rows: Vec<(String, String)> =
        stmt.query_map([account], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    let mut out = Vec::new();
    for (id, name) in rows {
        let mut s = conn.prepare(
            "SELECT u.username || CASE s.may_write WHEN 1 THEN '' ELSE ' (read-only)' END
             FROM shares s JOIN users u ON u.id = s.sharee_id WHERE s.account_id = ? AND s.list_id = ?",
        )?;
        let who = s.query_map(params![account, id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        out.push((id, name, who));
    }
    Ok(out)
}

/// Share (or with `may_write = None`, unshare) a list, the same way ShoppingList/set shareWith does.
pub fn share(
    conn: &mut Connection,
    account: &str,
    list_id: &str,
    sharee: &str,
    may_write: Option<bool>,
) -> rusqlite::Result<()> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let m: i64 =
        tx.query_row("UPDATE users SET modseq = modseq + 1 WHERE id = ? RETURNING modseq", [account], |r| r.get(0))?;
    match may_write {
        Some(w) => tx.execute(
            "INSERT INTO shares (account_id, list_id, sharee_id, may_write) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (account_id, list_id, sharee_id) DO UPDATE SET may_write = ?4",
            params![account, list_id, sharee, w as i64],
        )?,
        None => tx.execute(
            "DELETE FROM shares WHERE account_id = ? AND list_id = ? AND sharee_id = ?",
            params![account, list_id, sharee],
        )?,
    };
    tx.execute(
        "INSERT INTO view_resets (account_id, viewer_id, modseq) VALUES (?1, ?2, ?3)
         ON CONFLICT (account_id, viewer_id) DO UPDATE SET modseq = ?3",
        params![account, sharee, m],
    )?;
    // Bump the list itself so the owner's clients see shareWith change.
    tx.execute(
        "UPDATE objects SET changed_modseq = ?1 WHERE account_id = ?2 AND type = 'ShoppingList' AND id = ?3",
        params![m, account, list_id],
    )?;
    crate::db::lift_list_states(&tx, account, m)?;
    tx.commit()
}

/// What `delete_user` removed.
#[derive(Debug, PartialEq)]
pub struct Deleted {
    pub objects: usize,
    pub devices: usize,
    /// Other people's lists this person could see, now unshared from them.
    pub unshared: usize,
}

/// Delete an account and everything in it: its lists, items and library, its devices, outstanding invites into
/// it, and shares either way. Lists it shared disappear from other people's phones on their next sync (the
/// account leaves their session); lists shared with it are bumped so their owners' clients see `shareWith` change.
pub fn delete_user(conn: &mut Connection, user_id: &str) -> rusqlite::Result<Deleted> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let theirs: Vec<(String, String)> = {
        let mut stmt = tx.prepare("SELECT account_id, list_id FROM shares WHERE sharee_id = ?")?;
        stmt.query_map([user_id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?
    };
    for (account, list) in &theirs {
        let m: i64 =
            tx.query_row("UPDATE users SET modseq = modseq + 1 WHERE id = ? RETURNING modseq", [account], |r| {
                r.get(0)
            })?;
        tx.execute(
            "UPDATE objects SET changed_modseq = ?1 WHERE account_id = ?2 AND type = 'ShoppingList' AND id = ?3",
            params![m, account, list],
        )?;
        crate::db::lift_list_states(&tx, account, m)?;
    }
    let objects = tx.execute("DELETE FROM objects WHERE account_id = ?", [user_id])?;
    let devices = tx.execute("DELETE FROM tokens WHERE user_id = ?", [user_id])?;
    tx.execute("DELETE FROM type_state WHERE account_id = ?", [user_id])?;
    tx.execute("DELETE FROM view_resets WHERE account_id = ?1 OR viewer_id = ?1", [user_id])?;
    // shares (both ways) and invites into the account go with the user (ON DELETE CASCADE).
    tx.execute("DELETE FROM users WHERE id = ?", [user_id])?;
    tx.commit()?;
    Ok(Deleted { objects, devices, unshared: theirs.len() })
}

/// Delete tombstones older than `days`, raising each type's purge floor so stale clients resync.
pub fn purge(conn: &mut Connection, days: i64) -> rusqlite::Result<usize> {
    let cutoff = util::now_ms() - days * 86_400_000;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    tx.execute(
        "INSERT INTO type_state (account_id, type, modseq, purged_modseq)
         SELECT account_id, type, MAX(changed_modseq), MAX(changed_modseq) FROM objects
         WHERE destroyed = 1 AND destroyed_at < ?1 GROUP BY account_id, type
         ON CONFLICT (account_id, type) DO UPDATE SET purged_modseq = MAX(purged_modseq, excluded.purged_modseq)",
        [cutoff],
    )?;
    let n = tx.execute("DELETE FROM objects WHERE destroyed = 1 AND destroyed_at < ?", [cutoff])?;
    tx.commit()?;
    Ok(n)
}
