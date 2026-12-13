//! Small helpers: time, ids, tokens.

use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// RFC 8620 UTCDate with millisecond precision (fraction omitted when zero).
pub fn utc_date(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let milli = ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    let base = format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}", sod / 3600, sod % 3600 / 60, sod % 60);
    if milli == 0 { format!("{base}Z") } else { format!("{base}.{milli:03}Z") }
}

// Howard Hinnant's days-to-civil algorithm.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y, m, d)
}

/// `YYYY-MM-DDTHH:MM:SS[.fraction]Z`
pub fn is_utc_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() < 20 || *b.last().unwrap() != b'Z' {
        return false;
    }
    let digits = |r: std::ops::Range<usize>| b[r].iter().all(u8::is_ascii_digit);
    let ok = digits(0..4)
        && b[4] == b'-'
        && digits(5..7)
        && b[7] == b'-'
        && digits(8..10)
        && b[10] == b'T'
        && digits(11..13)
        && b[13] == b':'
        && digits(14..16)
        && b[16] == b':'
        && digits(17..19);
    if !ok {
        return false;
    }
    let rest = &b[19..b.len() - 1];
    rest.is_empty()
        || (rest.len() >= 2 && rest.len() <= 10 && rest[0] == b'.' && rest[1..].iter().all(u8::is_ascii_digit))
}

/// RFC 8620 Id: 1–255 octets of the URL-safe base64 alphabet.
pub fn is_jmap_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 255 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

pub fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).expect("system random source");
    hex::encode(buf)
}

pub fn new_token() -> String {
    format!("spice_{}", random_hex(24))
}

pub fn sha256_hex(s: &str) -> String {
    hex::encode(Sha256::digest(s.as_bytes()))
}

/// One line in the server log, stamped with the UTC time.
pub fn log(msg: impl std::fmt::Display) {
    eprintln!("{} {msg}", utc_date(now_ms()));
}

/// Log an internal error with a short incident id and return the id; clients only ever see the id.
pub fn log_internal(e: &dyn std::fmt::Display) -> String {
    let id = random_hex(4);
    eprintln!("{} internal error {id}: {e}", utc_date(now_ms()));
    id
}

/// Make user-supplied text safe to print in a terminal: control and invisible formatting characters
/// (escape sequences, bidi overrides, zero-width tricks) are shown as `\u{..}` instead of acting.
pub fn safe(s: &str) -> String {
    s.chars().map(|c| if is_sneaky(c) { c.escape_unicode().to_string() } else { c.to_string() }).collect()
}

/// Characters that change how text displays rather than adding to it. ZWJ (U+200D) stays: emoji need it.
pub fn is_sneaky(c: char) -> bool {
    c.is_control()
        || matches!(c,
            '\u{00AD}' | '\u{061C}' | '\u{180E}' | '\u{200B}' | '\u{200C}' | '\u{200E}' | '\u{200F}'
            | '\u{2028}' | '\u{2029}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{FEFF}'
            | '\u{E0000}'..='\u{E007F}')
}

/// A person's name or a device label as typed: invisible and control characters removed, runs of spaces
/// collapsed, at most `max` characters. None if nothing readable is left (it needs a letter or digit).
pub fn clean_label(s: &str, max: usize) -> Option<String> {
    let kept: String = s.chars().map(|c| if c.is_whitespace() { ' ' } else { c }).filter(|c| !is_sneaky(*c)).collect();
    let out: String = kept.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect();
    let out = out.trim().to_string();
    out.chars().any(char::is_alphanumeric).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(utc_date(0), "1970-01-01T00:00:00Z");
        assert_eq!(utc_date(1_781_234_567_891), "2026-06-12T03:22:47.891Z");
        assert!(is_utc_date("2026-12-12T03:04:05Z"));
        assert!(is_utc_date("2026-12-12T03:04:05.123Z"));
        assert!(!is_utc_date("2026-12-12 03:04:05Z"));
        assert!(!is_utc_date("2026-12-12T03:04:05.Z"));
    }

    #[test]
    fn ids() {
        assert!(is_jmap_id("0193a1b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b"));
        assert!(!is_jmap_id("a/b"));
        assert!(!is_jmap_id(""));
    }
}
