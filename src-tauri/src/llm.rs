use crate::engine::Engines;
use reqwest::{redirect::Policy, Client, Url};
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::State;
use tokio::task::AbortHandle;

#[derive(Default)]
pub struct Runtime(Mutex<Option<(String, AbortHandle)>>);

struct GpuLease(Arc<AtomicBool>);
impl Drop for GpuLease {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn client(timeout: u64) -> Result<Client, String> {
    Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .timeout(Duration::from_millis(timeout.clamp(300, 90_000)))
        .build()
        .map_err(|e| e.to_string())
}

fn endpoint(address: &str, route: &str) -> Result<Url, String> {
    let mut url = Url::parse(address).map_err(|_| "Некорректный URL Ollama.")?;
    if url.scheme() != "http"
        || !matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Укажите локальный HTTP-адрес Ollama (localhost).".into());
    }
    if url.host_str() == Some("localhost") {
        url.set_host(Some("127.0.0.1"))
            .map_err(|_| "Некорректный адрес.")?;
    }
    url.set_path(route);
    Ok(url)
}

async fn get(address: &str, route: &str, timeout: u64) -> Result<Value, String> {
    client(timeout)?
        .get(endpoint(address, route)?)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Локальный Ollama: {e}"))?
        .json()
        .await
        .map_err(|e| e.to_string())
}

pub async fn gpu_busy(address: &str) -> bool {
    get(address, "/api/ps", 400)
        .await
        .ok()
        .and_then(|r| {
            r["models"].as_array().map(|models| {
                models
                    .iter()
                    .any(|m| m["size_vram"].as_u64().unwrap_or(0) > 0)
            })
        })
        .unwrap_or(false)
}

#[tauri::command]
pub async fn ollama_models(address: String) -> Result<Value, String> {
    get(&address, "/api/tags", 3000).await
}

#[tauri::command]
pub async fn ollama_test(
    state: State<'_, Runtime>,
    engines: State<'_, Engines>,
    token: String,
    address: String,
    model: String,
    timeout: u64,
    keep_alive: u64,
) -> Result<Value, String> {
    let route = endpoint(&address, "/api/generate")?;
    if model.trim().is_empty() || model.len() > 150 {
        return Err("Выберите установленную модель.".into());
    }
    let connection = client(timeout)?;
    let keep = keep_alive.min(900);
    let worker = {
        let mut active = state.0.lock().map_err(|e| e.to_string())?;
        if active.is_some() {
            return Err("Тест уже выполняется.".into());
        }
        let lease = GpuLease(engines.reserve_gpu().ok_or("GPU занят расчётом Leela.")?);
        let worker = tokio::spawn(async move {
            let result = connection.post(route).json(&json!({
            "model": model, "prompt": "Reply with exactly the word ready.", "stream": false, "think": false,
            "keep_alive": keep, "options": {"num_ctx": 4096, "num_predict": 12 }
        })).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?
            .json::<Value>().await.map_err(|e| e.to_string())?;
            drop(lease);
            Ok::<_, String>(result)
        });
        *active = Some((token.clone(), worker.abort_handle()));
        worker
    };
    finish(&state, token, worker).await
}

async fn finish(
    state: &Runtime,
    token: String,
    worker: tokio::task::JoinHandle<Result<Value, String>>,
) -> Result<Value, String> {
    let result = worker.await;
    if let Ok(mut active) = state.0.lock() {
        if active.as_ref().is_some_and(|(id, _)| id == &token) {
            active.take();
        }
    }
    result.map_err(|e| {
        if e.is_cancelled() {
            "Запрос отменён.".into()
        } else {
            e.to_string()
        }
    })?
}

#[tauri::command]
pub fn ollama_cancel(state: State<'_, Runtime>, token: String) {
    if let Ok(active) = state.0.lock() {
        if let Some((_, job)) = active.as_ref().filter(|(id, _)| id == &token) {
            job.abort();
        }
    }
}

#[tauri::command]
pub fn ollama_cancel_active(state: State<'_, Runtime>) {
    if let Ok(active) = state.0.lock() {
        if let Some((_, job)) = active.as_ref() {
            job.abort();
        }
    }
}

#[tauri::command]
pub async fn ollama_unload(address: String, model: String) -> Result<(), String> {
    client(4000)?
        .post(endpoint(&address, "/api/generate")?)
        .json(&json!({
            "model": model, "prompt": "", "stream": false, "keep_alive": 0
        }))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_loopback_http_can_be_used() {
        assert_eq!(
            endpoint("http://localhost:11434", "/api/tags")
                .unwrap()
                .as_str(),
            "http://127.0.0.1:11434/api/tags"
        );
        for bad in [
            "https://127.0.0.1",
            "http://localhost.example.com",
            "http://attacker@localhost",
            "http://192.168.0.1",
        ] {
            assert!(endpoint(bad, "/api/tags").is_err());
        }
    }
}
