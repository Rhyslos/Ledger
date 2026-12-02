//! Installing and updating Veer from Settings › Veer. The window finds the newest release on
//! github.com/Rhyslos/veer and the zip's checksum in its SHA256SUMS (src/veer.js); this downloads
//! the zip, checks every byte of it against that checksum, takes veer.exe out of it and puts it in
//! Ledger's data folder (veer/veer.exe). The new copy is written next to the old one first and
//! only then swapped in, so a download that fails half-way leaves the old Veer working.

use std::io::Read;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use super::{err, plain_path, Res};

/// Every Veer zip comes from here; any other address is refused.
const FROM: &str = "https://github.com/Rhyslos/veer/releases/download/";
/// More than any veer.exe should ever be; a bigger download is cut off there.
const MOST: u64 = 200 * 1024 * 1024;

/// The program's name inside the zip and in Ledger's folder.
const EXE: &str = if cfg!(windows) { "veer.exe" } else { "veer" };

/// Downloads a Veer release zip, checks it against its checksum and puts veer.exe in place.
/// Gives the path of the installed veer.exe.
#[tauri::command]
pub async fn install_veer(app: AppHandle, url: String, sha256: String) -> Res<String> {
    let dest = app.path().app_local_data_dir().map_err(err)?.join("veer").join(EXE);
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
    // GitHub gives the owner and repository back as the repository is named (Rhyslos/Veer) and
    // ignores capitals there, so the start is compared that way; the rest must match exactly.
    let rest = url
        .get(..FROM.len())
        .filter(|start| start.eq_ignore_ascii_case(FROM))
        .map(|_| &url[FROM.len()..])
        .ok_or("Ledger only downloads Veer from github.com/Rhyslos/veer/releases.")?;
    if !rest.ends_with(".zip") || rest.contains("..") || rest.matches('/').count() != 1 {
        return Err("That isn't a Veer release zip, so Ledger didn't download it.".into());
    }
    if sha256.len() != 64 || !sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("The release's checksum isn't one Ledger can read, so it didn't install it. Try again later, or tell the Veer project.".into());
    }
    Ok(())
}

fn download(url: &str) -> Res<Vec<u8>> {
    let resp = super::agent().get(url).call().map_err(|e| match e {
        ureq::Error::Status(code, _) => format!("GitHub didn't hand over the Veer download (it answered {code}). Try again in a few minutes."),
        ureq::Error::Transport(_) => "Ledger couldn't reach GitHub to download Veer. Check you're online (and, at work or school, that Windows' proxy setting is right), then try again.".into(),
    })?;
    let mut bytes = Vec::new();
    resp.into_reader()
        .take(MOST)
        .read_to_end(&mut bytes)
        .map_err(|_| "The download of Veer stopped part-way. Check you're online, then try again.".to_string())?;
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
    Err("The Veer download didn't match its checksum, so Ledger didn't use it: it may have been cut short or changed on the way. Your Veer is as it was. Try again; if it keeps happening, tell the Veer project.".into())
}

/// The program from a release zip: veer.exe (or veer) at its top, as Veer's release packs it.
fn program_from_zip(bytes: &[u8], name: &str) -> Res<Vec<u8>> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| "The Veer download wasn't a zip file Ledger can open. Try again, or tell the Veer project.".to_string())?;
    let mut f = zip.by_name(name).map_err(|_| format!("The Veer download didn't have {name} in it. Tell the Veer project."))?;
    let mut out = Vec::new();
    f.by_ref().take(MOST).read_to_end(&mut out).map_err(|_| "The Veer zip is damaged. Try again, or tell the Veer project.".to_string())?;
    Ok(out)
}

fn with_suffix(p: &Path, s: &str) -> PathBuf {
    let mut n = p.file_name().unwrap_or_default().to_os_string();
    n.push(s);
    p.with_file_name(n)
}

/// Writes the new program next to the old one (veer.exe.new), then swaps: the old one becomes
/// veer.exe.old and the new one veer.exe. If the swap fails, the old one goes back.
pub fn swap_in(dest: &Path, exe: &[u8]) -> Res<()> {
    let dir = dest.parent().ok_or("Ledger's data folder couldn't be found.")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Ledger couldn't make its Veer folder ({e})."))?;
    let new = with_suffix(dest, ".new");
    let old = with_suffix(dest, ".old");
    std::fs::write(&new, exe).map_err(|e| format!("Ledger couldn't save the new Veer ({e}). Check there's space on the disk, then try again."))?;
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
            return Err(format!("The old Veer couldn't be moved aside ({e}). Stop anything that's running Veer, then try again."));
        }
    }
    if let Err(e) = std::fs::rename(&new, dest) {
        if had {
            let _ = std::fs::rename(&old, dest);
        }
        let _ = std::fs::remove_file(&new);
        return Err(format!("The new Veer couldn't be put in place ({e}). Your Veer is as it was. Try again."));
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
        let d = std::env::temp_dir().join(format!("ledger-veer-get-{name}-{}", std::process::id()));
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
    fn only_veer_release_zips_are_downloaded() {
        let sum = "a".repeat(64);
        assert!(check_address("https://github.com/Rhyslos/veer/releases/download/v0.9.0/veer-0.9.0-windows-x64.zip", &sum).is_ok());
        assert!(check_address("https://github.com/Rhyslos/Veer/releases/download/v0.10.0/veer-0.10.0-windows-x64.zip", &sum).is_ok());
        assert!(check_address("https://example.com/veer.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/veerx/releases/download/v0.9.0/veer-0.9.0-windows-x64.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/ve", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/veer/releases/download/æ", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/veer/releases/download/v0.9.0/../../x.zip", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/veer/releases/download/v0.9.0/veer.exe", &sum).is_err());
        assert!(check_address("https://github.com/Rhyslos/veer/releases/download/v0.9.0/veer-0.9.0-windows-x64.zip", "nope").is_err());
    }

    #[test]
    fn the_program_comes_out_of_the_zip() {
        let z = zip_of(&[("veer.exe", b"new veer"), ("README.md", b"read me"), ("LICENSE", b"MIT")]);
        assert_eq!(program_from_zip(&z, "veer.exe").unwrap(), b"new veer");
        assert!(program_from_zip(&z, "veer").unwrap_err().contains("didn't have veer in it"));
        assert!(program_from_zip(b"not a zip", "veer.exe").unwrap_err().contains("wasn't a zip"));
    }

    #[test]
    fn swapping_in_replaces_the_old_copy_and_leaves_nothing_behind() {
        let d = scratch("swap");
        let dest = d.join("veer").join("veer.exe");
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
        let dest = d.join("veer.exe");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(with_suffix(&dest, ".old"), b"stale").unwrap();
        swap_in(&dest, b"fresh").unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"fresh");
        assert!(!with_suffix(&dest, ".old").exists());
        let _ = std::fs::remove_dir_all(&d);
    }
}
