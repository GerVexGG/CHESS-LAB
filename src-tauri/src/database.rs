use rusqlite::{params, Connection};
use serde_json::Value;
use std::{collections::BTreeMap, path::Path, sync::Mutex};
use tauri::State;

const COLLECTIONS: &[&str] = &[
    "games",
    "settings",
    "attempts",
    "openings",
    "customOpenings",
    "positions",
    "reviews",
    "endgames",
    "desks",
    "engineEntries",
    "opponentPresets",
    "bookVisits",
    "coachChats",
    "opponents",
    "calibrations",
    "tournaments",
    "tournamentGames",
    "engineFailures",
    "personalities",
    "exercises",
    "srs",
    "studyPlans",
    "puzzleSets",
    "themes",
];

pub struct Database(Mutex<Connection>);

impl Database {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let mut connection = Connection::open(path)?;
        connection.execute_batch("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;")?;
        let version: u32 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version == 0 {
            let migration = connection.transaction()?;
            migration.execute_batch(include_str!("../migrations/001_initial.sql"))?;
            migration.commit()?;
        }
        Ok(Self(Mutex::new(connection)))
    }

    fn put(&self, collection: &str, id: &str, record: &Value) -> Result<(), String> {
        if !COLLECTIONS.contains(&collection) || id.is_empty() || id.len() > 300 {
            return Err("Некорректный ключ записи.".into());
        }
        let payload = serde_json::to_string(record).map_err(message)?;
        if payload.len() > 4_000_000 {
            return Err("Запись превышает 4 МБ.".into());
        }
        self.0
            .lock()
            .map_err(message)?
            .execute(
                "INSERT INTO records (collection, id, payload) VALUES (?1, ?2, ?3)
             ON CONFLICT (collection, id) DO UPDATE SET payload=excluded.payload,
             updated_at=unixepoch()",
                params![collection, id, payload],
            )
            .map_err(message)?;
        Ok(())
    }

    fn read(&self) -> Result<BTreeMap<String, Vec<Value>>, String> {
        let connection = self.0.lock().map_err(message)?;
        let mut statement = connection
            .prepare("SELECT collection,payload FROM records ORDER BY updated_at DESC, id")
            .map_err(message)?;
        let mut result: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        let mut rows = statement.query([]).map_err(message)?;
        while let Some(row) = rows.next().map_err(message)? {
            let collection: String = row.get(0).map_err(message)?;
            let payload: String = row.get(1).map_err(message)?;
            result
                .entry(collection)
                .or_default()
                .push(serde_json::from_str(&payload).map_err(message)?);
        }
        Ok(result)
    }
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[tauri::command]
pub fn read_workspace(db: State<'_, Database>) -> Result<BTreeMap<String, Vec<Value>>, String> {
    db.read()
}

#[tauri::command]
pub fn write_record(
    db: State<'_, Database>,
    collection: String,
    id: String,
    record: Value,
) -> Result<(), String> {
    db.put(&collection, &id, &record)
}

#[tauri::command]
pub fn delete_record(
    db: State<'_, Database>,
    collection: String,
    id: String,
) -> Result<(), String> {
    db.0.lock()
        .map_err(message)?
        .execute(
            "DELETE FROM records WHERE collection=?1 AND id=?2",
            params![collection, id],
        )
        .map_err(message)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_themes_survive_reopen() {
        let folder = std::env::temp_dir().join(format!("chesslab-theme-test-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("test.db");
        let theme = serde_json::json!({"id":"theme-1","name":"Custom","board":{"light":"data:image/png;base64,AA=="}});
        let settings = serde_json::json!({"id":"default","customBoard":"theme-1","customPieces":"theme-1"});
        {
            let db = Database::open(&path).unwrap();
            db.put("themes", "theme-1", &theme).unwrap();
            db.put("settings", "default", &settings).unwrap();
        }
        {
            let db = Database::open(&path).unwrap();
            let records = db.read().unwrap();
            assert_eq!(records["themes"], [theme]);
            assert_eq!(records["settings"][0]["customBoard"], "theme-1");
            assert_eq!(records["settings"][0]["customPieces"], "theme-1");
        }
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(folder).unwrap();
    }

    #[test]
    fn migrations_and_saved_game_survive_reopen() {
        let folder = std::env::temp_dir().join(format!("chesslab-db-test-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("test.db");
        let record = serde_json::json!({"id":"game","moves":["e2e4"],"paused":true});
        {
            let db = Database::open(&path).unwrap();
            db.put(
                "games",
                "game",
                &serde_json::json!({"id":"game","moves":[]}),
            )
            .unwrap();
            db.put("games", "game", &record).unwrap();
        }
        {
            let db = Database::open(&path).unwrap();
            assert_eq!(db.read().unwrap()["games"], [record]);
            assert!(db.put("unknown", "a", &Value::Null).is_err());
        }
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(folder).unwrap();
    }
}
