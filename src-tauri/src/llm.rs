use crate::engine::Engines;
use reqwest::{redirect::Policy, Client, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{ipc::Channel, State};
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

async fn preserve_loaded_model(address: &str, model: &str) -> bool {
    get(address, "/api/ps", 500)
        .await
        .ok()
        .is_some_and(|status| {
            status["models"].as_array().is_some_and(|models| {
                models.iter().any(|row| {
                    row["name"].as_str().is_some_and(|name| {
                        name == model || name.strip_suffix(":latest") == Some(model)
                    })
                })
            })
        })
}

#[tauri::command]
pub async fn ollama_models(address: String) -> Result<Value, String> {
    get(&address, "/api/tags", 3000).await
}

#[tauri::command]
pub async fn ollama_running(address: String) -> Result<Value, String> {
    get(&address, "/api/ps", 1500).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chat {
    address: String,
    model: String,
    token: String,
    timeout: u64,
    keep_alive: u64,
    context: u32,
    tokens: u32,
    temperature: f32,
    thinking: bool,
    economy: bool,
    messages: Vec<Value>,
    format: Option<Value>,
    tools: Option<Vec<Value>>,
}

#[tauri::command]
pub async fn ollama_chat(
    state: State<'_, Runtime>,
    engines: State<'_, Engines>,
    request: Chat,
    output: Channel<Value>,
) -> Result<Value, String> {
    if request.model.trim().is_empty()
        || request.model.len() > 150
        || request.messages.len() > 16
        || request.messages.iter().any(|msg| {
            !matches!(
                msg["role"].as_str(),
                Some("system" | "user" | "assistant" | "tool")
            )
        })
        || serde_json::to_vec(&request.messages)
            .map_err(|e| e.to_string())?
            .len()
            > 54_000
        || request.tools.as_ref().is_some_and(|tools| tools.len() > 14)
    {
        return Err("Запрос превышает предел контекста тренера.".into());
    }
    let target = endpoint(&request.address, "/api/chat")?;
    let connection = client(request.timeout)?;
    let token = request.token.clone();
    let worker = {
        let mut active = state.0.lock().map_err(|e| e.to_string())?;
        if active.is_some() {
            return Err("Другой запрос Ollama ещё выполняется.".into());
        }
        let lease = if request.economy {
            None
        } else {
            Some(GpuLease(engines.reserve_llm_gpu().ok_or(
                "GPU занят Leela. Дождитесь завершения расчёта или включите экономию ресурсов.",
            )?))
        };
        let worker = tokio::spawn(async move {
            let mut parameters = json!({
                "num_ctx": request.context.clamp(1024, 8192),
                "num_predict": request.tokens.clamp(32, 1600),
                "temperature": request.temperature.clamp(0.0, 1.0),
            });
            if request.economy {
                parameters["num_gpu"] = json!(0);
            }
            let mut body = json!({ "model": request.model, "messages": request.messages, "stream": true,
                "options": parameters, "think": request.thinking });
            if !preserve_loaded_model(&request.address, &request.model).await {
                body["keep_alive"] = json!(request.keep_alive.min(900));
            }
            if let Some(schema) = request.format {
                body["format"] = schema;
            }
            if let Some(tools) = request.tools {
                body["tools"] = json!(tools);
            }
            let mut stream = connection
                .post(target)
                .json(&body)
                .send()
                .await
                .and_then(|res| res.error_for_status())
                .map_err(|e| format!("Локальный Ollama: {e}"))?;
            let mut pending = Vec::new();
            let mut final_message = None;
            while let Some(chunk) = stream.chunk().await.map_err(|e| e.to_string())? {
                pending.extend_from_slice(&chunk);
                if pending.len() > 2_000_000 {
                    return Err("Поток Ollama превышает допустимый размер.".into());
                }
                while let Some(end) = pending.iter().position(|byte| *byte == b'\n') {
                    let line = pending.drain(..=end).collect::<Vec<_>>();
                    if line.iter().all(u8::is_ascii_whitespace) {
                        continue;
                    }
                    let item: Value = serde_json::from_slice(&line)
                        .map_err(|_| "Некорректная строка потока Ollama.")?;
                    if let Some(error) = item["error"].as_str() {
                        return Err(error.to_owned());
                    }
                    if item["done"] == true {
                        final_message = Some(item.clone());
                    }
                    output.send(item).map_err(|e| e.to_string())?;
                }
            }
            drop(lease);
            final_message.ok_or_else(|| "Ollama завершила поток без итогового сообщения.".into())
        });
        *active = Some((token.clone(), worker.abort_handle()));
        worker
    };
    finish(&state, token, worker).await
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
        let lease = GpuLease(
            engines
                .reserve_llm_gpu()
                .ok_or("GPU занят расчётом Leela.")?,
        );
        let worker = tokio::spawn(async move {
            let mut body = json!({
            "model": model, "prompt": "Reply with exactly the word ready.", "stream": false, "think": false,
            "options": {"num_ctx": 4096, "num_predict": 12 }
            });
            if !preserve_loaded_model(&address, &model).await {
                body["keep_alive"] = json!(keep);
            }
            let result = connection
                .post(route)
                .json(&body)
                .send()
                .await
                .and_then(|r| r.error_for_status())
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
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
