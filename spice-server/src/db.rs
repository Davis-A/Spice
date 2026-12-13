//! SQLite storage. Every JMAP object lives in one generic `objects` table as JSON, with modification
//! sequence numbers that drive `/changes` (see SYNC.md, "Server storage").

use rusqlite::Connection;

const SCHEMA: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- One user = one account. The id doubles as the JMAP accountId.
CREATE TABLE IF NOT EXISTS users (
    id           TEXT PRIMARY KEY,
    username     TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    modseq       INTEGER NOT NULL DEFAULT 0,    -- the account's change counter
    is_admin     INTEGER NOT NULL DEFAULT 0,    -- may invite people from the app (`spice-server admin`)
    -- How the account was made, kept even if the inviter is deleted: the invite's id and the user id of whoever
    -- made it in the app (NULL for an invite made with the CLI). Plain text, not foreign keys.
    invite_id    TEXT,
    invited_by   TEXT
);

CREATE TABLE IF NOT EXISTS tokens (
    hash       TEXT PRIMARY KEY,                -- sha256 of the bearer token
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label      TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS objects (
    account_id     TEXT NOT NULL,
    type           TEXT NOT NULL,
    id             TEXT NOT NULL,
    parent_id      TEXT,                        -- ListItem.listId: decides who can see a shared item
    data           TEXT,                        -- JSON properties; NULL once destroyed (a tombstone)
    created_modseq INTEGER NOT NULL,
    changed_modseq INTEGER NOT NULL,            -- last create, update or destroy
    destroyed      INTEGER NOT NULL DEFAULT 0,
    destroyed_at   INTEGER,                     -- ms, for purging old tombstones
    PRIMARY KEY (account_id, type, id)
);
CREATE INDEX IF NOT EXISTS objects_by_change ON objects(account_id, type, changed_modseq);
CREATE INDEX IF NOT EXISTS objects_by_parent ON objects(account_id, type, parent_id);

-- The JMAP state string of each type in each account, and how far tombstones have been purged.
CREATE TABLE IF NOT EXISTS type_state (
    account_id    TEXT NOT NULL,
    type          TEXT NOT NULL,
    modseq        INTEGER NOT NULL,
    purged_modseq INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (account_id, type)
);

-- Invites (SYNC.md, "Signing in"). Only a hash of the code is kept. Each use takes one from `remaining`;
-- at zero (or past expires_at) the invite is done. A use signs a phone into user_id if set; otherwise it
-- creates an account named `name`, or, if that's NULL too (a group invite), named by the joiner.
CREATE TABLE IF NOT EXISTS invites (
    code_hash    TEXT PRIMARY KEY,
    user_id      TEXT REFERENCES users(id) ON DELETE CASCADE,
    name         TEXT,
    remaining    INTEGER NOT NULL,
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL,
    used_by      TEXT NOT NULL DEFAULT '',      -- names of who used it, for `invites`
    revoke_others INTEGER NOT NULL DEFAULT 0,   -- joining signs out user_id's other devices
    made_by      TEXT REFERENCES users(id) ON DELETE CASCADE, -- who made it in the app (POST /invite); NULL = CLI
    made_by_token TEXT                          -- and on which device (token hash), so `revoke` can cancel it
);

-- A list in account_id shared with sharee_id.
CREATE TABLE IF NOT EXISTS shares (
    account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    list_id    TEXT NOT NULL,
    sharee_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    may_write  INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (account_id, list_id, sharee_id)
);

-- When sharing changes, a sharee's view of the account changes shape; states older than this
-- modseq can't be turned into /changes for them, so they get cannotCalculateChanges and refetch.
CREATE TABLE IF NOT EXISTS view_resets (
    account_id TEXT NOT NULL,
    viewer_id  TEXT NOT NULL,
    modseq     INTEGER NOT NULL,
    PRIMARY KEY (account_id, viewer_id)
);
"#;

pub fn open(path: &str) -> rusqlite::Result<Connection> {
    // Only the server's user may read the database. SQLite gives its -wal and -shm files the same mode.
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let _ = std::fs::OpenOptions::new().create(true).append(true).mode(0o600).open(path);
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    let conn = Connection::open(path)?;
    init(&conn)?;
    Ok(conn)
}

pub fn open_in_memory() -> rusqlite::Result<Connection> {
    let conn = Connection::open_in_memory()?;
    init(&conn)?;
    Ok(conn)
}

fn init(conn: &Connection) -> rusqlite::Result<()> {
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    conn.execute_batch(SCHEMA)?;
    Ok(())
}

/// Raise the ShoppingList and ListItem states of an account to at least `m` (see `view_resets`).
pub fn lift_list_states(conn: &Connection, account: &str, m: i64) -> rusqlite::Result<()> {
    for t in ["ShoppingList", "ListItem"] {
        conn.execute(
            "INSERT INTO type_state (account_id, type, modseq) VALUES (?1, ?2, ?3)
             ON CONFLICT (account_id, type) DO UPDATE SET modseq = MAX(modseq, ?3)",
            rusqlite::params![account, t, m],
        )?;
    }
    Ok(())
}
