//! Invites: how someone you know gets onto the server. `spice-server invite` makes a one-time code that a phone
//! swaps for its own token at `POST /join` (SYNC.md, "Signing in").

use crate::{admin, util};
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashSet;

/// Unambiguous alphabet (no I, O, 0, 1): 32 symbols, so each is exactly 5 random bits.
const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// 20 symbols = 100 bits, shown as XXXX-XXXX-XXXX-XXXX-XXXX.
pub fn new_code() -> String {
    let mut buf = [0u8; 20];
    getrandom::fill(&mut buf).expect("system random source");
    let chars: Vec<char> = buf.iter().map(|b| ALPHABET[(b & 31) as usize] as char).collect();
    chars.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-")
}

/// Codes are typed and texted: ignore case, dashes and spaces.
pub fn normalize(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect()
}

fn hash(code: &str) -> String {
    util::sha256_hex(&format!("invite:{}", normalize(code)))
}

/// What an invite makes. `uses` is how many times it works (1 for a person, 100 for a group by default).
pub struct NewInvite<'a> {
    /// Sign phones into this existing account ("another phone for Alice").
    pub user_id: Option<&'a str>,
    /// The new account's name; None for a group invite, where each joiner gives theirs.
    pub name: Option<&'a str>,
    pub uses: i64,
    pub expire_days: i64,
    /// With `user_id`: joining signs out every other device on the account. `spice-server invite --revoke` also
    /// calls [`sign_out_all`] first, so a lost phone stops working straight away.
    pub revoke_others: bool,
}

impl NewInvite<'_> {
    pub fn is_group(&self) -> bool {
        self.user_id.is_none() && self.name.is_none()
    }
}

/// Short id shown by `invites` and used by `uninvite` (the code itself isn't stored).
pub fn id_of_hash(h: &str) -> &str {
    &h[..8]
}

/// The short id of a code, as `invites` will show it.
pub fn id_of_code(code: &str) -> String {
    id_of_hash(&hash(code)).to_string()
}

/// Sign out every device on an account and cancel its unused invites, for a lost phone: whoever has it shouldn't
/// keep access while the replacement is set up. Returns how many devices were signed out.
pub fn sign_out_all(conn: &Connection, user_id: &str) -> rusqlite::Result<usize> {
    let tx = conn.unchecked_transaction()?;
    let n = tx.execute("DELETE FROM tokens WHERE user_id = ?", [user_id])?;
    // Invites into the account, and any the person made in the app (an admin's group invites included).
    tx.execute("UPDATE invites SET remaining = 0 WHERE (user_id = ?1 OR made_by = ?1) AND remaining > 0", [user_id])?;
    tx.commit()?;
    Ok(n)
}

/// How long a device invite made in the app (`POST /invite`) lasts. It's shown as a QR code to scan there and then.
pub const DEVICE_INVITE_MINUTES: i64 = 60;
/// Uses of a people invite made in the app by an admin.
pub const PEOPLE_INVITE_USES: i64 = 100;

/// What someone can make in the app.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppInvite {
    /// Another device on their own account. With `revoke_others` (moving to a new phone), using it signs out
    /// their other devices. Works once, for an hour, and replaces any earlier unused one of theirs.
    Device { revoke_others: bool },
    /// A group invite for new people (admins only; the caller checks): 100 uses, each joiner names themselves.
    People { expire_days: i64 },
}

#[derive(Debug, PartialEq, Eq)]
pub enum AppInviteError {
    /// The device's token is gone (signed out since the request was authenticated).
    SignedOut,
    /// A people invite from someone who isn't (or is no longer) an admin.
    NotAdmin,
}

/// Make an invite on behalf of the device with token hash `token_hash`. The token and the admin flag are checked
/// again here, inside the write transaction, so a revoke or `admin --off` that lands while the request is in
/// flight can't leave an invite behind. Returns the code and when it expires (ms).
pub fn create_in_app(
    conn: &mut Connection,
    token_hash: &str,
    kind: AppInvite,
) -> rusqlite::Result<Result<(String, i64), AppInviteError>> {
    let code = new_code();
    let now = util::now_ms();
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let who: Option<(String, bool)> = tx
        .query_row(
            "SELECT u.id, u.is_admin FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ?",
            [token_hash],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((maker, is_admin)) = who else { return Ok(Err(AppInviteError::SignedOut)) };
    let expires = match kind {
        AppInvite::Device { revoke_others } => {
            // Replaces the person's earlier unused device invite (single use, so unused means never joined with).
            tx.execute("DELETE FROM invites WHERE user_id = ?1 AND made_by = ?1 AND remaining > 0", [&maker])?;
            let expires = now + DEVICE_INVITE_MINUTES * 60_000;
            tx.execute(
                "INSERT INTO invites (code_hash, user_id, name, remaining, created_at, expires_at, revoke_others,
                                      made_by, made_by_token)
                 VALUES (?1, ?2, NULL, 1, ?3, ?4, ?5, ?2, ?6)",
                params![hash(&code), maker, now, expires, revoke_others, token_hash],
            )?;
            expires
        }
        AppInvite::People { expire_days } => {
            if !is_admin {
                return Ok(Err(AppInviteError::NotAdmin));
            }
            let expires = now + expire_days.clamp(1, 365) * 86_400_000;
            tx.execute(
                "INSERT INTO invites (code_hash, user_id, name, remaining, created_at, expires_at, revoke_others,
                                      made_by, made_by_token)
                 VALUES (?, NULL, NULL, ?, ?, ?, 0, ?, ?)",
                params![hash(&code), PEOPLE_INVITE_USES, now, expires, maker, token_hash],
            )?;
            expires
        }
    };
    tx.commit()?;
    Ok(Ok((code, expires)))
}

pub fn create(conn: &Connection, inv: &NewInvite) -> rusqlite::Result<String> {
    let code = new_code();
    let now = util::now_ms();
    conn.execute(
        "INSERT INTO invites (code_hash, user_id, name, remaining, created_at, expires_at, revoke_others)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
        params![
            hash(&code),
            inv.user_id,
            inv.name,
            inv.uses.max(1),
            now,
            now + inv.expire_days * 86_400_000,
            inv.revoke_others && inv.user_id.is_some()
        ],
    )?;
    Ok(code)
}

/// An invite found by its code: (user_id, name, revoke_others, (made_by username, made_by id)).
type InviteLookup = (Option<String>, Option<String>, bool, Option<(String, String)>);

pub struct Joined {
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub token: String,
    /// Other devices signed out by a replacement-phone invite.
    pub revoked: usize,
    /// (username, user id) of whoever made the invite in the app; None for one made with the CLI.
    pub made_by: Option<(String, String)>,
    /// For the server log, so accounts can be traced back to an invite (e.g. one posted publicly).
    pub invite_id: String,
    pub device: String,
    pub new_account: bool,
}

#[derive(Debug, PartialEq)]
pub enum JoinError {
    /// Unknown, used up or expired.
    Invalid,
    /// A group invite needs the joiner's name.
    NameRequired,
}

/// Use an invite once: returns a token for this device, creating the account if the invite says to.
pub fn redeem(
    conn: &mut Connection,
    code: &str,
    device: &str,
    name: Option<&str>,
) -> rusqlite::Result<Result<Joined, JoinError>> {
    let now = util::now_ms();
    let h = hash(code);
    // Turn away wrong codes with a plain read, before taking the write lock.
    let live: bool = conn.query_row(
        "SELECT COUNT(*) FROM invites WHERE code_hash = ? AND expires_at > ? AND remaining > 0",
        params![h, now],
        |r| r.get::<_, i64>(0),
    )? > 0;
    if !live {
        return Ok(Err(JoinError::Invalid));
    }
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let found: Option<InviteLookup> = tx
        .query_row(
            "SELECT i.user_id, i.name, i.revoke_others, m.username, i.made_by
             FROM invites i LEFT JOIN users m ON m.id = i.made_by
             WHERE i.code_hash = ? AND i.expires_at > ? AND i.remaining > 0",
            params![h, now],
            |r| {
                let by: Option<String> = r.get(3)?;
                let by_id: Option<String> = r.get(4)?;
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, by.zip(by_id)))
            },
        )
        .optional()?;
    let Some((user, invite_name, revoke_others, made_by)) = found else { return Ok(Err(JoinError::Invalid)) };
    let device = util::clean_label(device, 80).unwrap_or_else(|| "phone".to_string());
    let new_account = user.is_none();
    let user_id = match (user, invite_name) {
        (Some(u), _) => u,
        (None, Some(n)) => admin::create_user(&tx, &username_for(&tx, &n, false)?, &n)?,
        (None, None) => {
            let Some(n) = util::clean_label(name.unwrap_or(""), 60) else {
                return Ok(Err(JoinError::NameRequired));
            };
            // Don't let a group joiner take the username a personal invite is waiting to give someone.
            admin::create_user(&tx, &username_for(&tx, &n, true)?, &n)?
        }
    };
    if new_account {
        // Keep how the account was made, for tracing a flood of sign-ups back to an invite and its maker.
        tx.execute(
            "UPDATE users SET invite_id = ?, invited_by = ? WHERE id = ?",
            params![id_of_hash(&h), made_by.as_ref().map(|(_, id)| id), user_id],
        )?;
    }
    let (username, display_name): (String, String) =
        tx.query_row("SELECT username, display_name FROM users WHERE id = ?", [&user_id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    // Sign out the other devices before adding the new one, in the same transaction.
    let revoked = if revoke_others { tx.execute("DELETE FROM tokens WHERE user_id = ?", [&user_id])? } else { 0 };
    if revoke_others {
        // Any other unused invite into this account (say, left in a message on the lost phone) dies too, and so
        // do any the person made in the app (an admin's group invites).
        tx.execute(
            "UPDATE invites SET remaining = 0 WHERE (user_id = ?1 OR made_by = ?1) AND code_hash <> ?2",
            params![user_id, h],
        )?;
    }
    let note = if revoked > 0 { format!(", signed out {revoked} other device(s)") } else { String::new() };
    tx.execute(
        "UPDATE invites SET remaining = remaining - 1,
             used_by = used_by || CASE used_by WHEN '' THEN '' ELSE ', ' END || ?
         WHERE code_hash = ?",
        params![format!("{display_name} ({device}{note})"), h],
    )?;
    let token = admin::new_token(&tx, &user_id, &device)?;
    tx.commit()?;
    let invite_id = id_of_hash(&h).to_string();
    Ok(Ok(Joined { user_id, username, display_name, token, revoked, invite_id, device, new_account, made_by }))
}

/// The Android app's own link, `spice://join?server=…&code=…`. `group=1` tells the app to ask for the joiner's name
/// up front.
pub fn link(public_url: &str, code: &str, group: bool) -> String {
    let g = if group { "&group=1" } else { "" };
    format!("spice://join?server={}&code={}{g}", percent_encode(public_url), code)
}

/// The link to share: `https://<server>/join?code=…`. It opens this server's invite page (any browser, any phone
/// camera), which offers the Android app and the web app; both apps also read it directly when scanned.
pub fn share_link(public_url: &str, code: &str, group: bool) -> String {
    let g = if group { "&group=1" } else { "" };
    format!("{}/join?code={}{g}", public_url.trim_end_matches('/'), percent_encode(code))
}

/// The web app with the invite filled in: `<web_app_url>?server=…&code=…[&group=1]`.
pub fn web_link(web_app_url: &str, public_url: &str, code: &str, group: bool) -> String {
    let sep = if web_app_url.contains('?') { '&' } else { '?' };
    let g = if group { "&group=1" } else { "" };
    format!("{web_app_url}{sep}server={}&code={}{g}", percent_encode(public_url), percent_encode(code))
}

/// A code as it may appear in a link or page: only the invite alphabet and dashes.
pub fn looks_like_code(code: &str) -> bool {
    !code.is_empty() && code.len() <= 40 && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn percent_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Draw a QR code with half-block characters and explicit black-on-white colours, so it scans whatever the
/// terminal's theme is.
pub fn terminal_qr(text: &str) -> String {
    let code = qrcode::QrCode::new(text.as_bytes()).expect("invite link fits in a QR code");
    let w = code.width();
    let quiet = 2usize;
    let size = w + quiet * 2;
    let dark = |x: usize, y: usize| -> bool {
        x >= quiet
            && y >= quiet
            && x < quiet + w
            && y < quiet + w
            && code[(x - quiet, y - quiet)] == qrcode::Color::Dark
    };
    let mut out = String::new();
    for y in (0..size).step_by(2) {
        for x in 0..size {
            let fg = if dark(x, y) { 16 } else { 231 };
            let bg = if y + 1 < size && dark(x, y + 1) { 16 } else { 231 };
            out.push_str(&format!("\x1b[38;5;{fg}m\x1b[48;5;{bg}m▀"));
        }
        out.push_str("\x1b[0m\n");
    }
    out
}

fn username_base(name: &str) -> String {
    let base: String = name.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect();
    if base.is_empty() { "user".to_string() } else { base }
}

/// A unique login name from a display name: "Aunty Sue" → "auntysue", "auntysue2", … With `reserve_pending`,
/// names that unused personal invites will produce count as taken.
pub fn username_for(conn: &Connection, name: &str, reserve_pending: bool) -> rusqlite::Result<String> {
    let base = username_base(name);
    let mut reserved = HashSet::new();
    if reserve_pending {
        let mut stmt = conn.prepare(
            "SELECT name FROM invites WHERE user_id IS NULL AND name IS NOT NULL AND remaining > 0 AND expires_at > ?",
        )?;
        for n in stmt.query_map([util::now_ms()], |r| r.get::<_, String>(0))? {
            reserved.insert(username_base(&n?));
        }
    }
    let mut candidate = base.clone();
    let mut n = 2;
    while reserved.contains(&candidate) || admin::user_id(conn, &candidate)?.is_some() {
        candidate = format!("{base}{n}");
        n += 1;
    }
    Ok(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links() {
        assert_eq!(share_link("https://s.example/", "AB-CD", false), "https://s.example/join?code=AB-CD");
        assert_eq!(share_link("https://s.example", "AB-CD", true), "https://s.example/join?code=AB-CD&group=1");
        assert_eq!(
            web_link("https://me.github.io/Spice/", "https://s.example", "AB-CD", false),
            "https://me.github.io/Spice/?server=https%3A%2F%2Fs.example&code=AB-CD"
        );
        assert_eq!(
            web_link("https://w.example/?a=1", "https://s", "X", true),
            "https://w.example/?a=1&server=https%3A%2F%2Fs&code=X&group=1"
        );
        assert!(looks_like_code("ABCD-EFGH"));
        assert!(!looks_like_code("<b>") && !looks_like_code(""));
    }

    #[test]
    fn codes() {
        let c = new_code();
        assert_eq!(c.len(), 24);
        assert_eq!(normalize(&c).len(), 20);
        assert_eq!(normalize(" abcd-efgh "), "ABCDEFGH");
        assert_eq!(
            link("https://spice.example.net:8443", "ABCD-EFGH", false),
            "spice://join?server=https%3A%2F%2Fspice.example.net%3A8443&code=ABCD-EFGH"
        );
        assert!(terminal_qr("spice://join?x").contains('▀'));
    }
}
