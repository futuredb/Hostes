//! Updates for the installed browser package only. The extension cannot
//! supply a path, URL, command, public key or archive. Each check uses its
//! own native port so a download never blocks lesson / voice traffic.
use crate::{read_call, reply, ORIGIN};
use ring::{digest, signature};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    env,
    ffi::CString,
    fs::{self, File},
    io::{self, Read},
    os::unix::{ffi::OsStrExt, fs::DirBuilderExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tempfile::{NamedTempFile, TempDir};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const RELEASES: &str = "https://github.com/futuredb/Hostes/releases";
const KEY: &str = include_str!("../scripts/update-public-key.hex");
const HOST: &str = "bin/hostess-codex";
const META: &str = "hostes.json";

// A browser-launched process must never replace the installed executable.
// macOS quarantines executables downloaded by the browser. Only the explicit
// --install command can change the connector or its Playwright resources.
#[derive(Copy, Clone, PartialEq)]
enum Package {
    Install,
    Browser,
}

impl Package {
    fn assets(self) -> (&'static str, &'static str) {
        match self {
            // Leave the old whole-package automatic feed unpopulated.
            Self::Install => ("install.json", "Hostes.zip"),
            Self::Browser => ("browser.json", "browser.zip"),
        }
    }
    fn target(self, root: &Path) -> PathBuf {
        match self {
            Self::Install => root.to_owned(),
            Self::Browser => root.join("Extension"),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Release {
    build: u32,
    version: String,
    sha256: String,
    signature: String,
}

impl Release {
    fn verify(bytes: &[u8], key: &[u8]) -> Result<Self> {
        let r: Self = serde_json::from_slice(bytes)?;
        let msg = format!(
            "Hostes/stable/v1\n{}\n{}\n{}\n",
            r.build, r.version, r.sha256
        );
        signature::UnparsedPublicKey::new(&signature::ED25519, key)
            .verify(msg.as_bytes(), &hex::decode(&r.signature)?)
            .map_err(|_| "Недействительная подпись обновления.")?;
        if r.build == 0 || hex::decode(&r.sha256)?.len() != 32 {
            return Err("Некорректный выпуск.".into());
        }
        Ok(r)
    }

    fn read(path: &Path) -> Result<Self> {
        let bytes = fs::read(path.join(META))?;
        Self::verify(&bytes, &hex::decode(KEY.trim())?)
    }

    fn validate(&self, folder: &Path, package: Package) -> Result<()> {
        let manifest: Value =
            serde_json::from_slice(&fs::read(folder.join("Extension/manifest.json"))?)?;
        let original: Value = serde_json::from_str(include_str!("../Extension/manifest.json"))?;
        if manifest["key"] != original["key"]
            || manifest["version"] != self.version
            || manifest["version_name"] != format!("{} (stable {})", self.version, self.build)
            || !folder.join("Extension/worker.js").is_file()
            || !folder.join("Extension/updates.js").is_file()
        {
            return Err("Неполный пакет Хостес.".into());
        }
        if package == Package::Browser {
            return Ok(());
        }
        if !folder.join("Resources/playwright-core/index.js").is_file() {
            return Err("В пакете нет Playwright.".into());
        }
        run(Command::new("/usr/bin/codesign")
            .args(["--verify", "--strict"])
            .arg(folder.join(HOST)))
    }
}

fn run(cmd: &mut Command) -> Result<()> {
    if !cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .status()?
        .success()
    {
        return Err("Не удалось загрузить или проверить выпуск Хостес.".into());
    }
    Ok(())
}

fn download(asset: &str, path: &Path, limit: usize) -> Result<()> {
    run(Command::new("/usr/bin/curl")
        .args([
            "-q",
            "--fail",
            "--silent",
            "--show-error",
            "--location",
            "--proto",
            "=https",
            "--proto-redir",
            "=https",
            "--max-redirs",
            "5",
            "--connect-timeout",
            "8",
            "--max-time",
            "75",
            "--max-filesize",
        ])
        .arg(limit.to_string())
        .arg("--output")
        .arg(path)
        .arg(format!("{RELEASES}/{asset}")))?;
    if path.metadata()?.len() > limit as u64 {
        return Err("Превышен размер обновления.".into());
    }
    Ok(())
}

fn support() -> Result<PathBuf> {
    Ok(PathBuf::from(env::var_os("HOME").ok_or("HOME")?).join("Library/Application Support"))
}

// Hold the OS lock across the network request and final swap. A second
// profile will notice the new installed build on its next check.
struct Update {
    _lock: File,
    current: PathBuf,
    work: TempDir,
    installed: u32,
}

impl Update {
    fn open(root: &Path) -> Result<Self> {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(root)?;
        let lock = File::create(root.join("update.lock"))?;
        lock.try_lock()?;
        let current = root.join("Current");
        let installed = if current.join("Extension").join(META).try_exists()? {
            Release::read(&current.join("Extension"))?.build
        } else if current.try_exists()? {
            // Migration from the first, whole-package release.
            Release::read(&current)?.build
        } else {
            0
        };
        Ok(Self {
            _lock: lock,
            current,
            installed,
            work: tempfile::Builder::new()
                .prefix(".download-")
                .tempdir_in(root)?,
        })
    }

    fn prepare(&self, package: Package) -> Result<Option<u32>> {
        let (meta, archive) = package.assets();
        let dir = self.work.path();
        download(&format!("latest/download/{meta}"), &dir.join(META), 4096)?;
        let r = Release::read(dir)?;
        if r.build < self.installed {
            return Err("Этот выпуск старее установленного.".into());
        }
        if r.build == self.installed && package == Package::Browser {
            return Ok(None);
        }
        let zip = dir.join(archive);
        download(
            &format!("download/stable-{}/{archive}", r.build),
            &zip,
            32 * 1024 * 1024,
        )?;
        if hex::encode(digest::digest(&digest::SHA256, &fs::read(&zip)?)) != r.sha256 {
            return Err("Контрольная сумма пакета не совпала.".into());
        }
        let next = dir.join("Next");
        run(Command::new("/usr/bin/ditto")
            .args(["-x", "-k"])
            .arg(zip)
            .arg(&next))?;
        r.validate(&next, package)?;
        fs::rename(dir.join(META), next.join("Extension").join(META))?;
        Ok(Some(r.build))
    }

    fn commit(&self, package: Package) -> Result<()> {
        let next = package.target(&self.work.path().join("Next"));
        let current = package.target(&self.current);
        if self.installed == 0 {
            fs::rename(next, current)?;
        } else {
            let from = CString::new(next.as_os_str().as_bytes())?;
            let to = CString::new(current.as_os_str().as_bytes())?;
            // Both directories are on the same volume. A failed swap leaves
            // the active installation intact. The tempdir owns the old tree.
            if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_SWAP) } != 0 {
                return Err(io::Error::last_os_error().into());
            }
        }
        Ok(())
    }
}

pub fn install(browser: &str) -> Result<()> {
    let data = match browser {
        "dia" => "Dia/User Data",
        "chrome" => "Google/Chrome",
        "chromium" => "Chromium",
        _ => return Err("Укажите dia, chrome или chromium.".into()),
    };
    let support = support()?;
    let update = Update::open(&support.join("Hostess/Stable"))?;
    update.prepare(Package::Install)?;
    update.commit(Package::Install)?;
    let dir = support.join(data).join("NativeMessagingHosts");
    fs::create_dir_all(&dir)?;
    let file = NamedTempFile::new_in(&dir)?;
    serde_json::to_writer(
        &file,
        &json!({
            "name":"app.hostess.codex", "type":"stdio", "description":"Хостес",
            "path":update.current.join(HOST), "allowed_origins":[format!("{ORIGIN}/")],
        }),
    )?;
    file.persist(dir.join("app.hostess.codex.json"))?;
    println!(
        "В браузере выберите «Загрузить распакованное расширение» и укажите папку\n{}",
        update.current.join("Extension").display()
    );
    Ok(())
}

pub fn check(data: Value, input: &mut impl Read) -> Result<()> {
    let build = data["build"].as_u64().filter(|n| *n > 0).ok_or("build")?;
    let root = support()?.join("Hostess/Stable");
    if env::current_exe()?.canonicalize()? != root.join("Current").join(HOST).canonicalize()? {
        return Err("Проверка доступна только в установленной версии.".into());
    }
    let update = Update::open(&root)?;
    let send = |value| reply(&mut io::stdout().lock(), 0, value);
    let installed = u64::from(update.installed);
    if installed > build {
        send(json!({"status":"reload","build":installed}))?;
    } else if installed == build {
        if let Some(next) = update.prepare(Package::Browser)? {
            // Re-check the panel after the download, immediately before swap.
            send(json!({"status":"ready","build":next}))?;
            let confirm = read_call(input)?;
            if confirm.seq == 0
                && confirm.path == "update/apply"
                && confirm.data == json!({"build":next})
            {
                update.commit(Package::Browser)?;
                send(json!({"status":"reload","build":next}))?;
            }
        } else {
            send(json!({"status":"current"}))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    #[test]
    fn reject_tampered_releases_and_foreign_keys() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[9; 32]).unwrap();
        let hash = "ab".repeat(32);
        let message = format!("Hostes/stable/v1\n3\n0.27.0.3\n{hash}\n");
        let valid = json!({"build":3, "version":"0.27.0.3", "sha256":hash,
            "signature":hex::encode(key.sign(message.as_bytes()).as_ref())});
        let verify =
            |v: &Value| Release::verify(v.to_string().as_bytes(), key.public_key().as_ref());
        assert_eq!(verify(&valid).unwrap().build, 3);
        assert!(Release::verify(
            valid.to_string().as_bytes(),
            &hex::decode(KEY.trim()).unwrap()
        )
        .is_err());
        for (field, value) in [
            ("build", json!(4)),
            ("version", json!("0.28.0.3")),
            ("sha256", json!("cd".repeat(32))),
            ("url", json!("https://example.org")),
        ] {
            let mut bad = valid.clone();
            bad[field] = value;
            assert!(verify(&bad).is_err());
        }
    }

    #[test]
    fn background_swap_changes_only_extension() {
        let root = tempfile::tempdir().unwrap();
        let mut tx = Update::open(root.path()).unwrap();
        tx.installed = 1;
        let next = tx.work.path().join("Next");
        for (base, version) in [(&tx.current, "old"), (&next, "new")] {
            fs::create_dir_all(base.join("Extension")).unwrap();
            fs::create_dir_all(base.join("bin")).unwrap();
            fs::write(base.join(HOST), version).unwrap();
            fs::write(base.join("Extension/worker.js"), version).unwrap();
        }
        tx.commit(Package::Browser).unwrap();
        assert_eq!(fs::read(tx.current.join(HOST)).unwrap(), b"old");
        assert_eq!(
            fs::read(tx.current.join("Extension/worker.js")).unwrap(),
            b"new"
        );
    }

    #[test]
    fn swap_keeps_current_on_failure_and_serializes_installers() {
        let root = tempfile::tempdir().unwrap();
        let mut tx = Update::open(root.path()).unwrap();
        assert!(Update::open(root.path()).is_err());
        let next = tx.work.path().join("Next");
        fs::create_dir(&next).unwrap();
        fs::write(next.join("version"), b"one").unwrap();
        tx.commit(Package::Install).unwrap();
        tx.installed = 1;
        assert!(tx.commit(Package::Install).is_err());
        assert_eq!(fs::read(tx.current.join("version")).unwrap(), b"one");
        fs::create_dir(&next).unwrap();
        fs::write(next.join("version"), b"two").unwrap();
        tx.commit(Package::Install).unwrap();
        assert_eq!(fs::read(tx.current.join("version")).unwrap(), b"two");
        assert_eq!(fs::read(next.join("version")).unwrap(), b"one");
    }
}
