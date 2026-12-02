//! Ledger's environment, completed from Windows' own record of it when Ledger starts.
//!
//! After an update, the installer starts the new Ledger itself, and the program it starts can
//! be given a cut-down environment: the user's own PATH (where rustup, npm and Lust put their
//! programs) or even USERPROFILE missing. Every tool then showed as Not found until Ledger was
//! closed and opened by hand. So Ledger asks Windows for the environment a fresh sign-in would
//! give this user, adds every variable it lacks, and adds the PATH folders it lacks after its
//! own (so a PATH Ledger was started with still comes first).
#![cfg_attr(not(windows), allow(dead_code))]

/// `NAME=value` pairs as Windows gives them, and what's already set: what to add, and the PATH
/// to use (None when PATH needs nothing). Names are compared without regard to capitals, as
/// Windows does.
pub fn missing(fresh: &[(String, String)], has: impl Fn(&str) -> Option<String>) -> (Vec<(String, String)>, Option<String>) {
    let mut add = Vec::new();
    let mut path = None;
    for (name, value) in fresh {
        if name.is_empty() || value.is_empty() {
            continue;
        }
        if name.eq_ignore_ascii_case("PATH") {
            path = merge_path(has("PATH").as_deref().unwrap_or(""), value);
        } else if has(name).is_none() {
            add.push((name.clone(), value.clone()));
        }
    }
    (add, path)
}

/// The current PATH with the fresh one's folders it lacks added at the end, or None when it
/// has them all. Folders are compared without regard to capitals or a trailing backslash.
pub fn merge_path(current: &str, fresh: &str) -> Option<String> {
    let key = |d: &str| d.trim().trim_end_matches(['\\', '/']).to_lowercase();
    let mut have: Vec<String> = current.split(';').map(key).filter(|d| !d.is_empty()).collect();
    let mut out = current.trim_end_matches(';').to_string();
    let mut changed = false;
    for d in fresh.split(';') {
        let k = key(d);
        if k.is_empty() || have.contains(&k) {
            continue;
        }
        if !out.is_empty() {
            out.push(';');
        }
        out.push_str(d.trim());
        have.push(k);
        changed = true;
    }
    changed.then_some(out)
}

/// A Windows environment block (NAME=value, each ended by a 0, the whole ended by another 0)
/// as pairs. Entries starting with `=` (cmd's per-drive folders) are left out.
pub fn parse_block(block: &[u16]) -> Vec<(String, String)> {
    block
        .split(|&c| c == 0)
        .take_while(|e| !e.is_empty())
        .filter_map(|e| {
            let s = String::from_utf16_lossy(e);
            let (n, v) = s.split_once('=')?;
            (!n.is_empty()).then(|| (n.to_string(), v.to_string()))
        })
        .collect()
}

/// Fills in Ledger's environment. Call first thing in `run`, before any thread starts.
#[cfg(windows)]
pub fn complete() {
    let fresh = unsafe { fresh_block() };
    let Some(fresh) = fresh else { return };
    let (add, path) = missing(&parse_block(&fresh), |n| std::env::var(n).ok().filter(|v| !v.is_empty()));
    for (n, v) in add {
        std::env::set_var(n, v);
    }
    if let Some(p) = path {
        std::env::set_var("PATH", p);
    }
}

#[cfg(not(windows))]
pub fn complete() {}

/// The environment a fresh sign-in gives the user Ledger runs as (system and user variables,
/// with %SystemRoot% and the like filled in), as a copy of Windows' block.
#[cfg(windows)]
unsafe fn fresh_block() -> Option<Vec<u16>> {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::TOKEN_QUERY;
    use windows_sys::Win32::System::Environment::{CreateEnvironmentBlock, DestroyEnvironmentBlock};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    let mut token: HANDLE = std::ptr::null_mut();
    if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
        return None;
    }
    let mut block: *mut core::ffi::c_void = std::ptr::null_mut();
    let ok = CreateEnvironmentBlock(&mut block, token, 0) != 0 && !block.is_null();
    CloseHandle(token);
    if !ok {
        return None;
    }
    // The block ends at the first pair of 0s; copy up to and including them.
    let p = block as *const u16;
    let mut len = 0usize;
    while !(*p.add(len) == 0 && *p.add(len + 1) == 0) {
        len += 1;
    }
    let out = std::slice::from_raw_parts(p, len + 2).to_vec();
    DestroyEnvironmentBlock(block);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(entries: &[&str]) -> Vec<u16> {
        let mut b: Vec<u16> = Vec::new();
        for e in entries {
            b.extend(e.encode_utf16());
            b.push(0);
        }
        b.push(0);
        b
    }

    #[test]
    fn a_block_becomes_pairs() {
        let b = block(&["Path=C:\\a;C:\\b", "=C:=C:\\x", "USERPROFILE=C:\\Users\\Rhys", "Æ=ø=å"]);
        assert_eq!(
            parse_block(&b),
            vec![("Path".into(), "C:\\a;C:\\b".into()), ("USERPROFILE".into(), "C:\\Users\\Rhys".into()), ("Æ".into(), "ø=å".into())]
        );
        assert!(parse_block(&[0, 0]).is_empty());
        assert!(parse_block(&[]).is_empty());
    }

    #[test]
    fn only_what_is_missing_is_added() {
        let fresh = vec![
            ("USERPROFILE".to_string(), "C:\\Users\\Rhys".to_string()),
            ("TEMP".to_string(), "C:\\Users\\Rhys\\Temp".to_string()),
            ("Path".to_string(), "C:\\Windows;C:\\Users\\Rhys\\.cargo\\bin".to_string()),
        ];
        let has = |n: &str| match n {
            "TEMP" => Some("D:\\Temp".to_string()),
            "PATH" => Some("C:\\WINDOWS\\".to_string()),
            _ => None,
        };
        let (add, path) = missing(&fresh, has);
        assert_eq!(add, vec![("USERPROFILE".to_string(), "C:\\Users\\Rhys".to_string())]);
        assert_eq!(path.as_deref(), Some("C:\\WINDOWS\\;C:\\Users\\Rhys\\.cargo\\bin"));
    }

    #[test]
    fn a_complete_environment_is_left_alone() {
        let fresh = vec![("Path".to_string(), "C:\\a;c:\\B\\".to_string()), ("X".to_string(), "1".to_string())];
        let (add, path) = missing(&fresh, |n| Some(if n == "PATH" { "c:\\A\\;C:\\b".into() } else { "2".into() }));
        assert!(add.is_empty());
        assert_eq!(path, None);
    }

    #[test]
    fn an_empty_path_takes_the_fresh_one() {
        assert_eq!(merge_path("", "C:\\a;;C:\\b;").as_deref(), Some("C:\\a;C:\\b"));
        assert_eq!(merge_path("C:\\a;", "").as_deref(), None);
    }
}
