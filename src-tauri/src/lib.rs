mod database;
mod engine;
mod llm;
mod resources;
mod uci;

use tauri::Manager;

fn portable_data() -> Option<std::path::PathBuf> {
    if cfg!(debug_assertions) {
        if let Some(folder) = std::env::var_os("CHESS_LAB_DEV_DATA")
            .map(std::path::PathBuf::from)
            .filter(|p| p.is_absolute())
        {
            return Some(folder);
        }
    }
    let exe = std::env::current_exe().ok()?;
    let folder = exe.parent()?;
    folder
        .join("portable.flag")
        .is_file()
        .then(|| folder.join("data"))
}

pub fn run() {
    if let Some(folder) = portable_data() {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", folder.join("webview"));
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(llm::Runtime::default())
        .setup(|app| {
            let local = match portable_data() {
                Some(folder) => folder,
                None => app.path().app_local_data_dir()?,
            };
            std::fs::create_dir_all(&local)?;
            app.manage(database::Database::open(&local.join("chess-lab.sqlite3"))?);
            let resources = if cfg!(debug_assertions) {
                std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources")
            } else {
                app.path().resource_dir()?.join("resources")
            };
            app.manage(engine::Engines::new(resources.join("engines")));
            app.manage(resources::Resources::new(local, resources));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            database::read_workspace,
            database::write_record,
            database::delete_record,
            engine::search_engine,
            engine::cancel_engine,
            engine::expedite_engine,
            engine::engine_status,
            engine::engine_inventory,
            engine::engine_fingerprints,
            engine::engine_diagnostics,
            engine::stop_engine_tasks,
            engine::show_engine_folder,
            resources::engine_catalog,
            resources::engine_install,
            resources::resource_storage,
            llm::ollama_models,
            llm::ollama_running,
            llm::ollama_chat,
            llm::ollama_test,
            llm::ollama_cancel,
            llm::ollama_cancel_active,
            llm::ollama_unload,
            local_path,
        ])
        .build(tauri::generate_context!())
        .expect("CHESS LAB could not start")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<engine::Engines>().cancel_all();
            }
        });
}

#[tauri::command]
fn local_path(app: tauri::AppHandle) -> Result<String, String> {
    if let Some(folder) = portable_data() {
        return Ok(folder.to_string_lossy().into_owned());
    }
    app.path()
        .app_local_data_dir()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}
