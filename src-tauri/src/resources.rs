use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::State;

pub struct Resources {
    pub data: PathBuf,
    pub bundled: PathBuf,
    access: tokio::sync::Mutex<()>,
}

impl Resources {
    pub fn new(data: PathBuf, bundled: PathBuf) -> Self {
        Self {
            data,
            bundled,
            access: Default::default(),
        }
    }

    pub fn workspace() -> &'static Path {
        Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap()
    }

    fn marker(&self) -> PathBuf {
        self.data.join("engine-library.json")
    }

    pub fn library(&self) -> PathBuf {
        fs::read_to_string(self.marker())
            .ok()
            .and_then(|raw| serde_json::from_str::<PathBuf>(&raw).ok())
            .filter(|path| path.is_absolute())
            .unwrap_or_else(|| Self::workspace().join(".downloads/engine-hub/library"))
    }
}

#[tauri::command]
pub fn engine_catalog() -> Value {
    serde_json::from_str(include_str!("../engine-catalog.json")).expect("engine catalog JSON")
}

pub fn installed(resources: &Resources) -> Vec<Value> {
    let root = resources.library();
    let qualification: Value = serde_json::from_str(include_str!("../engine-qualification.json"))
        .expect("engine qualification JSON");
    let versions = engine_catalog()
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|candidate| {
            let id = candidate["id"].as_str()?;
            let directory = root.join(id).join(candidate["version"].as_str()?);
            let mut entry: Value =
                serde_json::from_str(&fs::read_to_string(directory.join("entry.json")).ok()?)
                    .ok()?;
            let relative = entry["relativeExe"]
                .as_str()
                .map(PathBuf::from)
                .or_else(|| {
                    Path::new(entry["exe"].as_str()?)
                        .strip_prefix(&directory)
                        .ok()
                        .map(Path::to_path_buf)
                })?;
            if !relative
                .components()
                .all(|part| matches!(part, std::path::Component::Normal(_)))
            {
                return None;
            }
            let exe = directory.join(relative);
            if !exe.is_file()
                || !exe
                    .canonicalize()
                    .ok()?
                    .starts_with(directory.canonicalize().ok()?)
            {
                return None;
            }
            entry["exe"] = json!(exe);
            entry["options"] = json!({});
            entry["managed"] = json!(true);
            entry["weights"] = Value::Null;
            if let Some(weights) = candidate["weights"].as_str() {
                let weights = directory.join(weights);
                if !weights.is_file() {
                    return None;
                }
                entry["weights"] = json!(weights);
            }
            let proof_key = candidate["previous"]
                .as_bool()
                .unwrap_or(false)
                .then(|| format!("{id}@{}", candidate["version"].as_str().unwrap()));
            let record = &qualification[proof_key.as_deref().unwrap_or(id)];
            let qualified = record["sha256"].as_str().is_some_and(|expected| {
                let Ok(mut executable) = fs::File::open(&exe) else {
                    return false;
                };
                let mut hasher = Sha256::new();
                let mut buffer = [0; 64 * 1024];
                loop {
                    match executable.read(&mut buffer) {
                        Ok(0) => break,
                        Ok(length) => hasher.update(&buffer[..length]),
                        Err(_) => return false,
                    }
                }
                hasher
                    .finalize()
                    .iter()
                    .map(|byte| format!("{byte:02x}"))
                    .collect::<String>()
                    == expected
            });
            entry["qualified"] = json!(qualified);
            if qualified {
                entry["protocolOptions"] = record["options"].clone();
                entry["startupMs"] = record["startupMs"].clone();
            }
            entry.as_object_mut()?.remove("files");
            Some(entry)
        })
        .collect::<Vec<_>>();
    let mut families: Vec<Value> = Vec::new();
    for version in &versions {
        if families.iter().any(|row| row["id"] == version["id"]) {
            continue;
        }
        let mut family = version.clone();
        family["versions"] = json!(versions
            .iter()
            .filter(|row| row["id"] == version["id"])
            .collect::<Vec<_>>());
        families.push(family);
    }
    families
}

async fn operation(script: &'static str, args: Vec<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut command = Command::new("python");
        command
            .arg(Resources::workspace().join("scripts").join(script))
            .args(args);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = command.output().map_err(|error| error.to_string())?;
        serde_json::from_slice::<Value>(&output.stdout)
            .map_err(|error| {
                format!(
                    "{error}. {}",
                    String::from_utf8_lossy(&output.stderr).trim()
                )
            })
            .and_then(|result| {
                if let Some(error) = result.get("error").and_then(Value::as_str) {
                    Err(error.into())
                } else {
                    Ok(result)
                }
            })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn engine_install(
    state: State<'_, Resources>,
    ids: Vec<String>,
) -> Result<Value, String> {
    let catalog = engine_catalog();
    if ids.is_empty()
        || ids.iter().any(|id| {
            !catalog.as_array().unwrap().iter().any(|entry| {
                let name = entry["id"].as_str().unwrap();
                if entry["previous"] == true {
                    *id == format!("{name}@{}", entry["version"].as_str().unwrap())
                } else {
                    id == name
                }
            })
        })
    {
        return Err("Выберите движки из проверенного каталога.".into());
    }
    let _lease = state.access.lock().await;
    let root = state.library().to_string_lossy().into_owned();
    operation(
        "engine-library.py",
        std::iter::once(root).chain(ids).collect(),
    )
    .await
}

#[tauri::command]
pub async fn resource_storage(
    state: State<'_, Resources>,
    action: String,
    selection: Option<String>,
) -> Result<Value, String> {
    if !matches!(
        action.as_str(),
        "audit" | "verify" | "preview" | "cleanup" | "move" | "repair" | "unused" | "remove-unused"
    ) {
        return Err("Неизвестная операция.".into());
    }
    let _lease = state.access.lock().await;
    let arguments = vec![
        state.library().to_string_lossy().into_owned(),
        state.bundled.to_string_lossy().into_owned(),
        state.data.to_string_lossy().into_owned(),
        state.marker().to_string_lossy().into_owned(),
        action,
        selection.unwrap_or_default(),
    ];
    operation("engine-storage.py", arguments).await
}
