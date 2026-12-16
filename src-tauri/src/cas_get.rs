//! Installing and updating Cas from Settings › Cas. The window finds the newest release on
//! github.com/Rhyslos/Cas and the zip's checksum in its SHA256SUMS (src/cas.js); this downloads
//! the zip, checks every byte of it against that checksum, takes cas.exe out of it and puts it in
//! Ledger's data folder (cas/cas.exe). The new copy is written next to the old one first and
//! only then swapped in, so a download that fails half-way leaves the old Cas working.

use std::io::Read;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use super::{err, plain_path, Res};

/// Every Cas zip comes from here; any other address is refused.
const FROM: &str = "https://github.com/Rhyslos/Cas/releases/download/";
/// More than any cas.exe should ever be; a bigger download is cut off there.
const MOST: u64 = 200 * 1024 * 1024;

/// The program's name inside the zip and in Ledger's folder.
const EXE: &str = if cfg!(windows) { "cas.exe" } else { "cas" };

/// Downloads a Cas release zip, checks it against its checksum and puts cas.exe in place.
/// Gives the path of the installed cas.exe.
#[tauri::command]
pub async fn install_cas(app: AppHandle, url: String, sha256: String) -> Res<String> {
    let dest = app.path().app_local_data_dir().map_err(err)?.join("cas").join(EXE);
    tauri::async_runtime::spawn_blocking(move || {
        check_address(&url, &sha256)?;
        let zip = download(&url)?;
        check_sum(&zip, &sha256)?;
        let exe = program_from_zip(&zip, EXE)?;
        swap_in(&dest, &exe)?;
        Ok(plain_path(&dest))
    })
    .await
    .map_err(err)?
}

fn check_address(url: &str, sha256: &str) -> Res<()> {
    // GitHub gives the owner and repository back as the repository is named (Rhyslos/Cas) and
    // ignores capitals there, so the start is compared that way; the rest must match exactly.
    let rest = url
        .get(..FROM.len())
        .filter(|start| start.eq_ignore_ascii_case(FROM))
        .map(|_| &url[FROM.len()..])
        .ok_or("Ledger only downloads Cas from github.com/Rhyslos/Cas/releases.")?;
    if rest.contains("..") || rest.matches('/').count() != 1 || !is_release_zip(rest.rsplit('/').next().unwrap_or("")) {
        return Err("That isn't a Cas release zip, so Ledger didn't download it.".into());
    }
    if sha256.len() != 64 || !sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("The release's checksum isn't one Ledger can read, so it didn't install it. Try again later, or tell the Cas project.".into());
    }
    Ok(())
}

/// A Cas release's zip, as Cas's releases name them: cas-0.35.0-windows-x64.zip or
/// cas-0.35.0-linux-x64.zip (a version may carry a label, as in cas-1.0.0-beta.1-windows-x64.zip).
fn is_release_zip(name: &str) -> bool {
    let Some(version) = name.strip_prefix("cas-").and_then(|n| n.strip_suffix("-windows-x64.zip").or_else(|| n.strip_suffix("-linux-x64.zip"))) else {
        return false;
    };
    version.starts_with(|c: char| c.is_ascii_digit()) && version.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

fn download(url: &str) -> Res<Vec<u8>> {
    let resp = super::agent().get(url).call().map_err(|e| match e {
        ureq::Error::Status(code, _) => format!("GitHub didn't hand over the Cas download (it answered {code}). Try again in a few minutes."),
        ureq::Error::Transport(_) => "Ledger couldn't reach GitHub to download Cas. Check you're online (and, at work or school, that Windows' proxy setting is right), then try again.".into(),
    })?;
    let mut bytes = Vec::new();
    resp.into_reader()
        .take(MOST)
        .read_to_end(&mut bytes)
        .map_err(|_| "The download of Cas stopped part-way. Check you're online, then try again.".to_string())?;
    Ok(bytes)
}

/// The checksum of the bytes, as SHA256SUMS writes it: 64 small hex letters.
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn check_sum(bytes: &[u8], want: &str) -> Res<()> {
    if sha256_hex(bytes) == want.to_ascii_lowercase() {
        return Ok(());
    }
    Err("The Cas download didn't match its checksum, so Ledger didn't use it: it may have been cut short or changed on the way. Your Cas is as it was. Try again; if it keeps happening, tell the Cas project.".into())
}

/// The program from a release zip: cas.exe (or cas) at its top, as Cas's release packs it.
fn program_from_zip(bytes: &[u8], name: &str) -> Res<Vec<u8>> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| "The Cas download wasn't a zip file Ledger can open. Try again, or tell the Cas project.".to_string())?;
    let mut f = zip.by_name(name).map_err(|_| format!("The Cas download didn't have {name} in it. Tell the Cas project."))?;
    let mut out = Vec::new();
    f.by_ref().take(MOST).read_to_end(&mut out).map_err(|_| "The Cas zip is damaged. Try again, or tell the Cas project.".to_string())?;
    Ok(out)
}

fn with_suffix(p: &Path, s: &str) -> PathBuf {
    let mut n = p.file_name().unwrap_or_default().to_os_string();
    n.push(s);
    p.with_file_name(n)
}

/// Writes the new program next to the old one (cas.exe.new), then swaps: the old one becomes
/// cas.exe.old and the new one cas.exe. If the swap fails, the old one goes back.
pub fn swap_in(dest: &Path, exe: &[u8]) -> Res<()> {
    let dir = dest.parent().ok_or("Ledger's data folder couldn't be found.")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Ledger couldn't make its Cas folder ({e})."))?;
    let new = with_suffix(dest, ".new");
    let old = with_suffix(dest, ".old");
    std::fs::write(&new, exe).map_err(|e| format!("Ledger couldn't save the new Cas ({e}). Check there's space on the disk, then try again."))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&new, std::fs::Permissions::from_mode(0o755));
    }
    // An old copy left from last time (Windows keeps one while it's still running).
    let _ = std::fs::remove_file(&old);
    let had = dest.exists();
    if had {
        if let Err(e) = std::fs::rename(dest, &old) {
            let _ = std::fs::remove_file(&new);
            return Err(format!("The old Cas couldn't be moved aside ({e}). Stop anything that's running Cas, then try again."));
        }
    }
    if let Err(e) = std::fs::rename(&new, dest) {
        if had {
            let _ = std::fs::rename(&old, dest);
        }
        let _ = std::fs::remove_file(&new);
        return Err(format!("The new Cas couldn't be put in place ({e}). Your Cas is as it was. Try again."));
    }
    // Windows won't delete a program that's still running; it's tidied up next time instead.
    let _ = std::fs::remove_file(&old);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (name, body) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(body).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ledger-cas-get-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn checksum_is_what_sha256sum_writes() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(check_sum(b"abc", "BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD").is_ok());
        assert!(check_sum(b"abd", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad").unwrap_err().contains("didn't match its checksum"));
    }

    #[test]
    fn only_cas_release_zips_are_downloaded() {
        let sum = "a".repeat(64);
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v0.9.0/cas-0.9.0-windows-x64.zip", &sum).is_ok());
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v0.10.0/cas-0.10.0-windows-x64.zip", &sum).is_ok());
        assert!(check_address("https://example.com/cas.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/casx/releases/download/v0.9.0/cas-0.9.0-windows-x64.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/Ca", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/æ", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v0.9.0/../../x.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v0.9.0/cas.exe", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v0.9.0/cas-0.9.0-windows-x64.zip", "nope").is_err());
        assert!(check_address("https://github.com/rhyslos/CAS/releases/download/v0.35.0/cas-0.35.0-linux-x64.zip", &sum).is_ok());
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v1.0.0-beta.1/cas-1.0.0-beta.1-windows-x64.zip", &sum).is_ok());
        // The old name's zips, and anything that isn't one of Cas's two zips, are refused.
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v0.34.0/veer-0.34.0-windows-x64.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/veer/releases/download/v0.34.0/veer-0.34.0-windows-x64.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v0.35.0/other.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v0.35.0/cas-0.35.0-macos-x64.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/Cas/releases/download/v0.35.0/cas--windows-x64.zip", &sum).is_err());
    }

    #[test]
    fn the_program_comes_out_of_the_zip() {
        let z = zip_of(&[("cas.exe", b"new cas"), ("README.md", b"read me"), ("LICENSE", b"MIT")]);
        assert_eq!(program_from_zip(&z, "cas.exe").unwrap(), b"new cas");
        assert!(program_from_zip(&z, "cas").unwrap_err().contains("didn't have cas in it"));
        assert!(program_from_zip(b"not a zip", "cas.exe").unwrap_err().contains("wasn't a zip"));
    }

    #[test]
    fn swapping_in_replaces_the_old_copy_and_leaves_nothing_behind() {
        let d = scratch("swap");
        let dest = d.join("cas").join("cas.exe");
        swap_in(&dest, b"first").unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"first");
        swap_in(&dest, b"second").unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"second");
        assert!(!with_suffix(&dest, ".new").exists());
        assert!(!with_suffix(&dest, ".old").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_leftover_old_copy_is_tidied_up() {
        let d = scratch("left");
        let dest = d.join("cas.exe");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(with_suffix(&dest, ".old"), b"stale").unwrap();
        swap_in(&dest, b"fresh").unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"fresh");
        assert!(!with_suffix(&dest, ".old").exists());
        let _ = std::fs::remove_dir_all(&d);
    }
}
