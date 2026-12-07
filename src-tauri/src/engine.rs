use crate::uci::{EngineEntry, Identity};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::State;

#[derive(Clone)]
pub struct Engines {
    folder: PathBuf,
    jobs: Arc<Mutex<HashMap<String, SearchJob>>>,
    logs: Arc<Mutex<VecDeque<LogEntry>>>,
    usage: Arc<Mutex<ResourceState>>,
    gpu: Arc<AtomicBool>,
    idle: Arc<Mutex<Vec<WarmEngine>>>,
    generation: Arc<std::sync::atomic::AtomicU64>,
}

struct SearchJob {
    token: String,
    cancelled: Arc<AtomicBool>,
    expedited: Arc<AtomicBool>,
    task: Arc<Mutex<ActiveTask>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ActiveTask {
    channel: String,
    engine: String,
    pid: Option<u32>,
    elapsed_ms: u128,
    threads: u32,
    hash: u32,
    depth: Option<u64>,
    nodes: Option<u64>,
    nps: Option<u64>,
    stage: String,
    timeout_ms: Option<u64>,
    #[serde(skip)]
    started: Instant,
}

#[derive(Clone, Serialize)]
struct LogEntry {
    channel: String,
    direction: &'static str,
    message: String,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Limits {
    threads: u32,
    memory: u32,
    parallel: u32,
}
impl Default for Limits {
    fn default() -> Self {
        Self {
            threads: 10,
            memory: 768,
            parallel: 3,
        }
    }
}

#[derive(Default)]
struct ResourceState {
    queue: Vec<Queued>,
    running: HashMap<String, (u32, u32)>,
}
struct Queued {
    token: String,
    priority: u8,
    threads: u32,
    hash: u32,
    gpu: bool,
}

struct Lease {
    state: Arc<Mutex<ResourceState>>,
    token: String,
    gpu: Option<Arc<AtomicBool>>,
}

struct WarmEngine {
    key: String,
    engine: String,
    channel: String,
    since: Instant,
    ttl: Duration,
    hash: u32,
    gpu: bool,
    identity: Identity,
    flow: EngineFlow,
}

struct EngineFlow {
    process: EngineProcess,
    output: mpsc::Receiver<String>,
    log_channel: Arc<Mutex<String>>,
}

impl EngineFlow {
    fn start(command: &mut Command, engines: &Engines, channel: &str) -> Result<Self, String> {
        let mut process =
            EngineProcess::new(command.spawn().map_err(|e| format!("Запуск движка: {e}"))?);
        let stdout = process.child.stdout.take().unwrap();
        let stderr = process.child.stderr.take().unwrap();
        let (sender, output) = mpsc::sync_channel(128);
        let log_channel = Arc::new(Mutex::new(channel.to_owned()));
        let logger = engines.logs.clone();
        let label = log_channel.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if let Ok(channel) = label.lock() {
                    push_log(&logger, &channel, "!", &line);
                }
            }
        });
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            process,
            output,
            log_channel,
        })
    }

    fn send(&mut self, line: &str, engines: &Engines, channel: &str) -> Result<(), String> {
        engines.record(channel, "→", line);
        let stdin = self.process.child.stdin.as_mut().unwrap();
        writeln!(stdin, "{line}")
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("Связь с движком: {e}"))
    }
}

fn push_log(
    log: &Mutex<VecDeque<LogEntry>>,
    channel: &str,
    direction: &'static str,
    message: &str,
) {
    if let Ok(mut log) = log.lock() {
        if log.len() == 260 {
            log.pop_front();
        }
        log.push_back(LogEntry {
            channel: channel.into(),
            direction,
            message: message.chars().take(1600).collect(),
        });
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        if let Ok(mut state) = self.state.lock() {
            state.running.remove(&self.token);
        }
        if let Some(gpu) = &self.gpu {
            gpu.store(false, Ordering::Release);
        }
    }
}

impl Engines {
    pub fn new(folder: PathBuf) -> Self {
        let state = Self {
            folder,
            jobs: Default::default(),
            logs: Default::default(),
            usage: Default::default(),
            gpu: Default::default(),
            idle: Default::default(),
            generation: Default::default(),
        };
        let pool = Arc::downgrade(&state.idle);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(400));
            let Some(pool) = pool.upgrade() else { break };
            if let Ok(mut entries) = pool.lock() {
                entries.retain(|row| row.since.elapsed() < row.ttl);
            };
        });
        state
    }

    fn stockfish(&self) -> PathBuf {
        self.folder.join("stockfish/stockfish.exe")
    }

    fn lc0(&self) -> PathBuf {
        self.folder.join("maia/lc0.exe")
    }

    fn weights(&self) -> PathBuf {
        self.folder.join("maia/maia-1500.pb.gz")
    }

    pub fn cancel_all(&self) {
        if let Ok(jobs) = self.jobs.lock() {
            for job in jobs.values() {
                job.cancelled.store(true, Ordering::Relaxed);
            }
        }
        self.generation.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut pool) = self.idle.lock() {
            pool.clear();
        }
    }

    pub fn reserve_llm_gpu(&self) -> Option<Arc<AtomicBool>> {
        let lease = self.reserve_gpu()?;
        if let Ok(mut pool) = self.idle.lock() {
            pool.retain(|session| !session.gpu);
        }
        Some(lease)
    }

    pub fn reserve_gpu(&self) -> Option<Arc<AtomicBool>> {
        self.gpu
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Relaxed)
            .ok()?;
        Some(self.gpu.clone())
    }

    fn record(&self, channel: &str, direction: &'static str, message: &str) {
        push_log(&self.logs, channel, direction, message)
    }

    fn acquire(&self, req: &Search, cancelled: &AtomicBool) -> Result<Lease, String> {
        let limits = req.limits;
        let priority = req.priority;
        let threads = req.threads.clamp(1, limits.threads.clamp(1, 32));
        let hash = req.hash.clamp(16, limits.memory.clamp(16, 4096));
        let needs_gpu = req
            .entry
            .as_ref()
            .is_some_and(|entry| entry.adapter == "leela");
        self.usage
            .lock()
            .map_err(|e| e.to_string())?
            .queue
            .push(Queued {
                token: req.token.clone(),
                priority,
                threads,
                hash,
                gpu: needs_gpu,
            });
        let deadline = Instant::now() + Duration::from_secs(45);
        loop {
            {
                let mut state = self.usage.lock().map_err(|e| e.to_string())?;
                if cancelled.load(Ordering::Relaxed) || Instant::now() > deadline {
                    state.queue.retain(|row| row.token != req.token);
                    return Err(if cancelled.load(Ordering::Relaxed) {
                        "cancelled"
                    } else {
                        "Истекло время ожидания ресурсов."
                    }
                    .into());
                }
                let (used_threads, used_hash) = state
                    .running
                    .values()
                    .fold((0, 0), |(a, b), (c, d)| (a + c, b + d));
                let gpu_busy = self.gpu.load(Ordering::Acquire);
                let next = state
                    .queue
                    .iter()
                    .filter(|row| {
                        (!row.gpu || !gpu_busy)
                            && used_threads + row.threads <= limits.threads.clamp(1, 32)
                            && used_hash + row.hash <= limits.memory.clamp(16, 4096)
                    })
                    .min_by_key(|row| row.priority);
                if next.is_some_and(|row| row.token == req.token)
                    && state.running.len() < limits.parallel.clamp(1, 8) as usize
                    && used_threads + threads <= limits.threads.clamp(1, 32)
                    && used_hash + hash <= limits.memory.clamp(16, 4096)
                {
                    let gpu = if needs_gpu { self.reserve_gpu() } else { None };
                    if !needs_gpu || gpu.is_some() {
                        state.queue.retain(|row| row.token != req.token);
                        state.running.insert(req.token.clone(), (threads, hash));
                        return Ok(Lease {
                            state: self.usage.clone(),
                            token: req.token.clone(),
                            gpu,
                        });
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Search {
    channel: String,
    token: String,
    engine: String,
    fen: String,
    moves: Vec<String>,
    roots: Option<Vec<String>>,
    depth: u32,
    time_ms: u32,
    multi_pv: u32,
    threads: u32,
    hash: u32,
    elo: Option<u32>,
    skill: Option<u32>,
    syzygy: Option<String>,
    entry: Option<EngineEntry>,
    #[serde(default)]
    priority: u8,
    #[serde(default)]
    limits: Limits,
    ollama_address: Option<String>,
    idle_seconds: Option<u64>,
    one_shot: Option<bool>,
    human_policy: Option<bool>,
    nodes: Option<u32>,
    cold_start: Option<bool>,
    maximum: Option<bool>,
    infinite: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Line {
    depth: u32,
    centipawns: Option<i32>,
    mate: Option<i32>,
    pv: Vec<String>,
}

#[derive(Serialize)]
struct PolicyMove {
    uci: String,
    probability: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    best_move: Option<String>,
    lines: Vec<Line>,
    identity: Identity,
    pid: u32,
    reused: bool,
    startup_ms: u128,
    policy: Vec<PolicyMove>,
    nodes: Option<u64>,
    nps: Option<u64>,
    memory_bytes: Option<usize>,
    recovered: bool,
    tb_hits: Option<u64>,
    personality_applied: bool,
}

struct EngineProcess {
    child: Child,
    #[cfg(windows)]
    _job: Option<ProcessJob>,
}

impl EngineProcess {
    fn memory(&self) -> Option<usize> {
        #[cfg(windows)]
        {
            use std::{mem::size_of, os::windows::io::AsRawHandle};
            use windows_sys::Win32::System::ProcessStatus::{
                K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
            };
            let mut info = PROCESS_MEMORY_COUNTERS::default();
            let bytes = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
            let ok =
                unsafe { K32GetProcessMemoryInfo(self.child.as_raw_handle(), &mut info, bytes) };
            if ok != 0 {
                return Some(info.WorkingSetSize);
            }
        }
        None
    }
    fn new(child: Child) -> Self {
        #[cfg(windows)]
        let job = ProcessJob::attach(&child).ok();
        Self {
            child,
            #[cfg(windows)]
            _job: job,
        }
    }
}

#[cfg(windows)]
struct ProcessJob {
    _handle: std::os::windows::io::OwnedHandle,
}

#[cfg(windows)]
impl ProcessJob {
    fn attach(child: &Child) -> std::io::Result<Self> {
        use std::{
            mem::size_of_val,
            os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
            ptr::null,
        };
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        // Closing the non-inherited job handle also terminates the child after an app crash.
        let handle = unsafe { CreateJobObjectW(null(), null()) };
        if handle.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let job = Self {
            _handle: unsafe { OwnedHandle::from_raw_handle(handle) },
        };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let linked = unsafe {
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&limits).cast(),
                size_of_val(&limits) as u32,
            ) != 0
                && AssignProcessToJobObject(handle, child.as_raw_handle()) != 0
        };
        if !linked {
            return Err(std::io::Error::last_os_error());
        }
        Ok(job)
    }
}

impl Drop for EngineProcess {
    fn drop(&mut self) {
        if let Some(mut stdin) = self.child.stdin.take() {
            let _ = writeln!(stdin, "quit").and_then(|_| stdin.flush());
        }
        for _ in 0..7 {
            if self.child.try_wait().ok().flatten().is_some() {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn uci_move(text: &str) -> bool {
    let bytes = text.as_bytes();
    (bytes.len() == 4 || bytes.len() == 5)
        && (b'a'..=b'h').contains(&bytes[0])
        && (b'1'..=b'8').contains(&bytes[1])
        && (b'a'..=b'h').contains(&bytes[2])
        && (b'1'..=b'8').contains(&bytes[3])
        && (bytes.len() == 4 || b"qrbn".contains(&bytes[4]))
}

fn validate_windows_exe(path: &Path) -> Result<(), String> {
    let mut file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let checked = (|| -> std::io::Result<bool> {
        let mut header = [0u8; 64];
        file.read_exact(&mut header)?;
        let offset = u32::from_le_bytes(header[60..64].try_into().unwrap());
        if !header.starts_with(b"MZ") || !(64..=16_000_000).contains(&offset) {
            return Ok(false);
        }
        file.seek(SeekFrom::Start(u64::from(offset)))?;
        let mut pe = [0u8; 6];
        file.read_exact(&mut pe)?;
        Ok(pe.starts_with(b"PE\0\0") && matches!(&pe[4..], [0x64, 0x86] | [0x4c, 0x01]))
    })();
    if checked.unwrap_or(false) {
        Ok(())
    } else {
        Err("Файл не является совместимым Windows EXE (x64 или x86).".into())
    }
}

fn parse_info(text: &str) -> Option<(u32, Line)> {
    let words: Vec<_> = text.split_whitespace().collect();
    if words.first() != Some(&"info")
        || words
            .iter()
            .any(|w| matches!(*w, "string" | "lowerbound" | "upperbound"))
    {
        return None;
    }
    let field = |name: &str| words.iter().position(|word| *word == name);
    let score = field("score")?;
    let value = words.get(score + 2)?.parse().ok()?;
    let (centipawns, mate) = match *words.get(score + 1)? {
        "cp" => (Some(value), None),
        "mate" => (None, Some(value)),
        _ => return None,
    };
    let pv: Vec<_> = words[field("pv")? + 1..]
        .iter()
        .take_while(|step| uci_move(step))
        .map(|step| step.to_string())
        .collect();
    if pv.is_empty() {
        return None;
    }
    Some((
        field("multipv")
            .and_then(|i| words.get(i + 1)?.parse().ok())
            .unwrap_or(1),
        Line {
            depth: words.get(field("depth")? + 1)?.parse().ok()?,
            centipawns,
            mate,
            pv,
        },
    ))
}

fn search(
    engines: &Engines,
    req: Search,
    cancelled: &AtomicBool,
    expedited: &AtomicBool,
    task: Option<&Mutex<ActiveTask>>,
) -> Result<SearchResult, String> {
    if cancelled.load(Ordering::Relaxed) {
        return Err("cancelled".into());
    }
    if req.fen.len() > 100
        || req.fen.split_whitespace().count() != 6
        || !req
            .fen
            .bytes()
            .all(|b| b"rnbqkpRNBQKP/1234567890 w-abcdefgh".contains(&b))
        || req.moves.len() > 1600
        || req.moves.iter().any(|m| !uci_move(m))
        || req.roots.as_ref().is_some_and(|roots| {
            roots.is_empty() || roots.len() > 218 || roots.iter().any(|m| !uci_move(m))
        })
    {
        return Err("Движок получил некорректную позицию.".into());
    }
    let entry = req.entry.as_ref();
    if entry.is_some_and(|row| row.disabled || row.id != req.engine) {
        return Err("Движок отключён.".into());
    }
    let adapter = entry.map(|row| row.adapter.as_str()).unwrap_or("uci");
    let maia = req.engine == "maia";
    let path = if let Some(exe) = entry.and_then(|row| row.exe.as_ref()) {
        PathBuf::from(exe)
    } else if maia {
        engines.lc0()
    } else if req.engine == "stockfish" {
        engines.stockfish()
    } else {
        return Err("Подключите исполняемый файл в библиотеке.".into());
    };
    if !path.is_absolute()
        || path
            .extension()
            .is_none_or(|ext| !ext.eq_ignore_ascii_case("exe"))
    {
        return Err("Укажите абсолютный путь к EXE.".into());
    }
    if !path.is_file() || maia && !engines.weights().is_file() {
        return Err(if maia {
            "Не найдены LCZero или веса Maia."
        } else {
            "Не найден Stockfish."
        }
        .into());
    }
    validate_windows_exe(&path)?;
    let human_policy = adapter == "maia3" && req.human_policy == Some(true);
    let mut command = if human_policy {
        let mut python = Command::new("python");
        python
            .arg("-u")
            .arg(crate::resources::Resources::workspace().join("scripts/maia-policy.py"));
        python
    } else {
        Command::new(&path)
    };
    command
        .current_dir(path.parent().unwrap())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    if maia {
        let requested = req.elo.unwrap_or(1500);
        let rating = [1100u32, 1300, 1500, 1700, 1900]
            .into_iter()
            .min_by_key(|r| r.abs_diff(requested))
            .unwrap_or(1500);
        let weights = engines.folder.join(format!("maia/maia-{rating}.pb.gz"));
        let weights = if weights.is_file() {
            weights
        } else {
            engines.weights()
        };
        command
            .env("OPENBLAS_NUM_THREADS", "1")
            .env("OMP_NUM_THREADS", "1")
            .arg("--backend=blas")
            .arg(format!("--weights={}", weights.display()))
            .arg("--threads=1");
    } else if matches!(adapter, "leela" | "maia3") {
        let weights = entry
            .and_then(|row| row.weights.as_ref())
            .map(PathBuf::from)
            .filter(|weights| weights.is_absolute() && weights.is_file())
            .ok_or("Укажите локальный файл весов.")?;
        if adapter == "leela" {
            command
                .arg("--backend=cuda-fp16")
                .arg(format!("--weights={}", weights.display()));
        } else {
            command
                .env("HF_HUB_OFFLINE", "1")
                .env("OMP_NUM_THREADS", req.threads.clamp(1, 8).to_string())
                .arg("--model")
                .arg("maia3-5m")
                .arg("--checkpoint-path")
                .arg(weights)
                .arg("--device")
                .arg("cpu");
            if human_policy {
                command.arg("--use-uci-history");
            }
        }
    }
    let _lease = engines.acquire(&req, cancelled)?;
    if adapter == "leela"
        && tauri::async_runtime::block_on(crate::llm::gpu_busy(
            req.ollama_address
                .as_deref()
                .unwrap_or("http://127.0.0.1:11434"),
        ))
    {
        return Err("Ollama удерживает модель на GPU. Освободите модель в библиотеке.".into());
    }
    let started = Instant::now();
    let generation = engines.generation.load(Ordering::Acquire);
    let gpu = adapter == "leela";
    let ttl = Duration::from_secs(req.idle_seconds.unwrap_or(90).min(600));
    let transient = req.one_shot.unwrap_or(false)
        || ttl.is_zero()
        || entry.is_some_and(|row| {
            row.options
                .keys()
                .any(|key| key.eq_ignore_ascii_case("Clear Hash"))
        });
    let hash = req.hash.clamp(16, req.limits.memory.clamp(16, 4096));
    let key = json!([
        req.engine,
        path,
        adapter,
        entry.map(|e| (&e.weights, &e.options)),
        req.threads.clamp(1, req.limits.threads.clamp(1, 32)),
        hash,
        req.multi_pv,
        req.elo,
        req.skill,
        req.syzygy,
        human_policy,
        req.maximum
    ])
    .to_string();
    let active_hash = engines
        .usage
        .lock()
        .map(|usage| usage.running.values().map(|(_, hash)| hash).sum::<u32>())
        .unwrap_or(hash);
    let mut reused = false;
    let mut cached = {
        let mut pool = engines.idle.lock().map_err(|e| e.to_string())?;
        pool.retain_mut(|row| {
            row.since.elapsed() < row.ttl && matches!(row.flow.process.child.try_wait(), Ok(None))
        });
        let found = if transient || req.cold_start == Some(true) {
            None
        } else {
            pool.iter()
                .rposition(|row| row.key == key)
                .map(|index| pool.remove(index))
        };
        while !pool.is_empty()
            && (active_hash + pool.iter().map(|row| row.hash).sum::<u32>() > req.limits.memory
                || gpu && pool.iter().any(|row| row.gpu))
        {
            pool.remove(0);
        }
        found
    };
    let channel = req.channel.as_str();
    let stage = |name: &str, timeout_ms: Option<u64>| {
        if let Some(mut task) = task.and_then(|task| task.lock().ok()) {
            task.stage = name.into();
            task.timeout_ms = timeout_ms;
        }
    };
    let receive = |flow: &mut EngineFlow,
                   deadline: Option<Instant>,
                   searching: bool|
     -> Result<String, String> {
        loop {
            if cancelled.load(Ordering::Acquire) {
                if searching {
                    let _ = flow.send("stop", engines, channel);
                }
                return Err("cancelled".into());
            }
            if deadline.is_some_and(|deadline| Instant::now() >= deadline) {
                return Err("Движок не ответил вовремя.".into());
            }
            if searching && expedited.load(Ordering::Acquire) {
                return Err("expedite".into());
            }
            match flow.output.recv_timeout(Duration::from_millis(25)) {
                Ok(line) => {
                    if !line.starts_with("info depth")
                        || !line.contains(" multipv ")
                        || line.contains(" multipv 1 ")
                    {
                        engines.record(channel, "←", &line);
                    }
                    return Ok(line);
                }
                Err(mpsc::RecvTimeoutError::Timeout) => (),
                Err(_) => return Err("Процесс движка завершился.".into()),
            }
        }
    };
    let ready = |flow: &mut EngineFlow, deadline: Instant| -> Result<(), String> {
        flow.send("isready", engines, channel)?;
        while receive(flow, Some(deadline), false)?.trim() != "readyok" {}
        Ok(())
    };
    if let Some(old) = cached.as_mut() {
        stage("ready", Some(1800));
        if let Ok(mut label) = old.flow.log_channel.lock() {
            *label = channel.to_owned();
        }
        let check = (|| {
            if old.channel != channel {
                old.flow.send("ucinewgame", engines, channel)?;
            }
            ready(&mut old.flow, Instant::now() + Duration::from_millis(1800))
        })();
        if let Err(error) = check {
            if cancelled.load(Ordering::Acquire) {
                return Err(error);
            }
            engines.record(channel, "!", "Перезапуск процесса после сбоя isready");
            cached = None;
        }
    }
    stage("spawn", None);
    let (mut flow, mut identity) = if let Some(old) = cached {
        reused = true;
        (old.flow, old.identity)
    } else {
        (
            EngineFlow::start(&mut command, engines, channel)?,
            Identity::default(),
        )
    };
    let pid = flow.process.child.id();
    if let Some(mut state) = task.and_then(|task| task.lock().ok()) {
        state.pid = Some(pid);
    }
    if !reused {
        let handshake_ms = if adapter == "maia3" { 35_000 } else { 10_000 };
        stage("uci", Some(handshake_ms));
        let handshake = Instant::now() + Duration::from_millis(handshake_ms);
        flow.send("uci", engines, channel)?;
        loop {
            let output = receive(&mut flow, Some(handshake), false)?;
            if output.trim() == "uciok" {
                break;
            }
            identity.line(&output);
        }
        let mut settings: BTreeMap<String, Value> =
            entry.map(|row| row.options.clone()).unwrap_or_default();
        settings.retain(|name, _| {
            ![
                "Threads",
                "Hash",
                "MultiPV",
                "Ponder",
                "UCI_Chess960",
                "WeightsFile",
                "Backend",
            ]
            .iter()
            .any(|key| key.eq_ignore_ascii_case(name))
        });
        if maia {
            settings.insert("NodesAsPlayouts".into(), json!(true));
        }
        settings.insert(
            "Threads".into(),
            json!(if maia {
                1
            } else {
                req.threads.clamp(1, req.limits.threads.clamp(1, 32))
            }),
        );
        settings.insert(
            "Hash".into(),
            json!(req.hash.clamp(16, req.limits.memory.clamp(16, 4096))),
        );
        settings.insert("MultiPV".into(), json!(req.multi_pv.clamp(1, 8)));
        settings.insert("Ponder".into(), json!(false));
        let mut strength_option = false;
        if let Some(elo) = req.elo {
            if identity.option("UCI_Elo").is_some()
                && identity.option("UCI_LimitStrength").is_some()
            {
                settings.retain(|name, _| {
                    !["UCI_LimitStrength", "UCI_Elo"]
                        .iter()
                        .any(|key| key.eq_ignore_ascii_case(name))
                });
                settings.insert("UCI_LimitStrength".into(), json!(true));
                settings.insert("UCI_Elo".into(), json!(elo));
                strength_option = true;
            } else if adapter == "maia3" {
                settings.retain(|name, _| {
                    !["Elo", "SelfElo", "OppoElo"]
                        .iter()
                        .any(|key| key.eq_ignore_ascii_case(name))
                });
                for name in ["Elo", "SelfElo", "OppoElo"] {
                    settings.insert(name.into(), json!(elo));
                }
                strength_option = true;
            }
        }
        if !strength_option {
            if let Some(skill) = req.skill {
                settings.retain(|name, _| {
                    !["UCI_LimitStrength", "UCI_Elo", "Skill Level"]
                        .iter()
                        .any(|key| key.eq_ignore_ascii_case(name))
                });
                settings.insert("UCI_LimitStrength".into(), json!(false));
                settings.insert("Skill Level".into(), json!(skill));
            }
        }
        if req.maximum == Some(true) {
            settings.retain(|name, _| {
                ![
                    "UCI_LimitStrength",
                    "UCI_Elo",
                    "Skill Level",
                    "LimitNps",
                    "UCI_LimitNps",
                    "Temperature",
                    "TopP",
                    "Elo",
                    "SelfElo",
                    "OppoElo",
                    "PersonalityFile",
                    "OwnBook",
                ]
                .iter()
                .any(|key| key.eq_ignore_ascii_case(name))
            });
            settings.insert("UCI_LimitStrength".into(), json!(false));
            if let Some(max) = identity.option("Skill Level").and_then(|option| option.max) {
                settings.insert("Skill Level".into(), json!(max));
            }
            settings.insert("LimitNps".into(), json!(0));
            settings.insert("UCI_LimitNps".into(), json!(false));
            settings.insert("OwnBook".into(), json!(false));
            if adapter == "maia3" {
                settings.insert("Temperature".into(), json!("0"));
                let elo = req.elo.unwrap_or(2500);
                for name in ["Elo", "SelfElo", "OppoElo"] {
                    settings.insert(name.into(), json!(elo));
                }
            }
        }
        if let Some(relative) = settings.get("PersonalityFile").and_then(Value::as_str) {
            if !relative.is_empty() && !path.parent().unwrap().join(relative).is_file() {
                settings.remove("PersonalityFile");
            }
        }
        if let Some(folder) = req.syzygy.as_ref().filter(|p| Path::new(p).is_dir()) {
            settings.insert("SyzygyPath".into(), json!(folder));
        }
        if adapter == "uci" {
            if let Some(weights) = entry
                .and_then(|e| e.weights.as_ref())
                .filter(|p| Path::new(p).is_file())
            {
                let option = if identity.option("NNUENetpath").is_some() {
                    "NNUENetpath"
                } else {
                    "EvalFile"
                };
                settings.insert(option.into(), json!(weights));
            }
        }
        for (name, value) in settings {
            if let Some(option) = identity.option(&name).and_then(|opt| opt.command(&value)) {
                flow.send(&option, engines, channel)?;
            }
        }
        flow.send("ucinewgame", engines, channel)?;
        let ready_ms = if matches!(adapter, "maia3" | "leela") {
            55_000
        } else {
            15_000
        };
        stage(
            if matches!(adapter, "maia3" | "leela") {
                "weights"
            } else {
                "ready"
            },
            Some(ready_ms),
        );
        ready(&mut flow, Instant::now() + Duration::from_millis(ready_ms))?;
    }
    let startup_ms = started.elapsed().as_millis();
    let ultimate = req.engine == "stockfish"
        && entry.is_none_or(|row| row.exe.is_none())
        && req.maximum == Some(true);
    let duration = req
        .time_ms
        .clamp(30, if ultimate { 300_000 } else { 30_000 });
    let mut position = format!("position fen {}", req.fen);
    if !req.moves.is_empty() {
        position.push_str(&format!(" moves {}", req.moves.join(" ")));
    }
    flow.send(&position, engines, channel)?;
    let infinite = ultimate && req.infinite == Some(true);
    let mut go = if infinite {
        "go infinite".to_owned()
    } else if maia {
        "go nodes 1".to_owned()
    } else if matches!(adapter, "leela" | "maia3") {
        format!("go movetime {duration}")
    } else {
        format!(
            "go depth {} movetime {duration}",
            req.depth.clamp(1, if ultimate { 128 } else { 35 })
        )
    };
    if let Some(nodes) = req.nodes.filter(|_| !maia && adapter == "uci") {
        go.push_str(&format!(" nodes {}", nodes.clamp(1, 100_000_000)));
    }
    if let Some(roots) = req.roots {
        go.push_str(&format!(" searchmoves {}", roots.join(" ")));
    }
    flow.send(&go, engines, channel)?;
    let budget = u64::from(duration)
        + if adapter == "leela" && !reused {
            9000
        } else {
            1100
        };
    stage("search", (!infinite).then_some(budget));
    let mut deadline = (!infinite).then(|| Instant::now() + Duration::from_millis(budget));
    let mut stopping = false;
    let mut recovered = false;
    let mut lines: BTreeMap<u32, Line> = BTreeMap::new();
    let mut policy = Vec::new();
    let mut nodes = None;
    let mut nps = None;
    let mut tb_hits = None;
    let personality_applied = identity.option("PersonalityFile").is_some()
        && entry
            .and_then(|row| row.options.get("PersonalityFile"))
            .and_then(Value::as_str)
            .is_some_and(|file| {
                !file.is_empty() && path.parent().is_some_and(|dir| dir.join(file).is_file())
            })
        && req.maximum != Some(true);
    loop {
        let output = match receive(&mut flow, deadline, !stopping) {
            Ok(output) => output,
            Err(error) if !stopping && (error == "expedite" || error.contains("вовремя")) => {
                recovered = error != "expedite";
                stopping = true;
                let grace = if matches!(adapter, "leela" | "maia3") {
                    3500
                } else {
                    1500
                };
                stage("stop", Some(grace));
                flow.send("stop", engines, channel)?;
                deadline = Some(Instant::now() + Duration::from_millis(grace));
                continue;
            }
            Err(error) => return Err(error),
        };
        if human_policy && policy.len() < 218 {
            if let Some((uci, weight)) = output
                .strip_prefix("info string labpolicy ")
                .and_then(|data| data.split_once(' '))
            {
                if let Ok(probability) = weight.parse::<f64>() {
                    if uci_move(uci) && (0.0..=1.0).contains(&probability) {
                        policy.push(PolicyMove {
                            uci: uci.into(),
                            probability,
                        });
                    }
                }
            }
        }
        if output.starts_with("info ") {
            let field = |name| {
                output
                    .split_whitespace()
                    .skip_while(|word| *word != name)
                    .nth(1)
                    .and_then(|word| word.parse::<u64>().ok())
            };
            nodes = field("nodes").or(nodes);
            nps = field("nps").or(nps);
            tb_hits = field("tbhits").or(tb_hits);
            if let Some(mut state) = task.and_then(|task| task.lock().ok()) {
                state.depth = field("depth").or(state.depth);
                state.nodes = field("nodes").or(state.nodes);
                state.nps = field("nps").or(state.nps);
            }
        }
        if let Some((index, line)) = parse_info(&output) {
            lines.insert(index, line);
        }
        if output.starts_with("bestmove") {
            let memory_bytes = flow.process.memory();
            let best_move = output
                .split_whitespace()
                .nth(1)
                .filter(|m| uci_move(m))
                .map(str::to_owned);
            let depth = lines.get(&1).map_or(0, |line| line.depth);
            if best_move.is_some()
                && !transient
                && !stopping
                && generation == engines.generation.load(Ordering::Acquire)
                && !cancelled.load(Ordering::Acquire)
            {
                if let Ok(mut pool) = engines.idle.lock() {
                    pool.retain(|row| row.key != key);
                    while !pool.is_empty()
                        && (pool.len() >= req.limits.parallel.clamp(1, 4) as usize
                            || pool.iter().map(|row| row.hash).sum::<u32>() + hash
                                > req.limits.memory.clamp(16, 4096)
                            || gpu && pool.iter().any(|row| row.gpu))
                    {
                        pool.remove(0);
                    }
                    pool.push(WarmEngine {
                        key,
                        engine: req.engine.clone(),
                        channel: channel.into(),
                        since: Instant::now(),
                        ttl,
                        hash,
                        gpu,
                        identity: identity.clone(),
                        flow,
                    });
                }
            }
            return Ok(SearchResult {
                best_move,
                identity,
                pid,
                reused,
                startup_ms,
                policy,
                nodes,
                nps,
                memory_bytes,
                recovered,
                tb_hits,
                personality_applied,
                lines: lines
                    .into_values()
                    .filter(|line| line.depth == depth)
                    .collect(),
            });
        }
    }
}

#[tauri::command]
pub async fn search_engine(
    state: State<'_, Engines>,
    request: Search,
) -> Result<SearchResult, String> {
    let engines = state.inner().clone();
    let channel = request.channel.clone();
    let game_channel = channel
        .strip_prefix("game:")
        .or_else(|| channel.strip_prefix("tournament:"))
        .is_some_and(|id| {
            id.len() == 36
                && id
                    .bytes()
                    .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        });
    if !game_channel
        && !matches!(
            channel.as_str(),
            "game"
                | "analysis"
                | "coach"
                | "coach-tool"
                | "compare-left"
                | "compare-right"
                | "diagnostic"
                | "full-analysis"
                | "human-analysis"
                | "calibration"
                | "imitation"
                | "practice"
                | "exercise"
                | "reliability"
        )
    {
        return Err("Неизвестный канал анализа.".into());
    }
    let marker = Arc::new(AtomicBool::new(false));
    let expedited = Arc::new(AtomicBool::new(false));
    let task = Arc::new(Mutex::new(ActiveTask {
        channel: channel.clone(),
        engine: request.engine.clone(),
        pid: None,
        elapsed_ms: 0,
        threads: request
            .threads
            .clamp(1, request.limits.threads.clamp(1, 32)),
        hash: request
            .hash
            .clamp(16, request.limits.memory.clamp(16, 4096)),
        depth: None,
        nodes: None,
        nps: None,
        stage: "queue".into(),
        timeout_ms: Some(45_000),
        started: Instant::now(),
    }));
    {
        let mut jobs = engines.jobs.lock().map_err(|e| e.to_string())?;
        let job = SearchJob {
            token: request.token.clone(),
            cancelled: marker.clone(),
            expedited: expedited.clone(),
            task: task.clone(),
        };
        if let Some(previous) = jobs.insert(channel.clone(), job) {
            previous.cancelled.store(true, Ordering::Relaxed);
        }
    }
    let external_gpu = request.entry.as_ref().is_some_and(|e| e.adapter == "leela")
        && crate::llm::gpu_busy(
            request
                .ollama_address
                .as_deref()
                .unwrap_or("http://127.0.0.1:11434"),
        )
        .await;
    tauri::async_runtime::spawn_blocking(move || {
        let metadata = request
            .entry
            .as_ref()
            .map(|row| row.name.as_str())
            .unwrap_or(&request.engine)
            .to_owned();
        let result = if external_gpu {
            Err("Ollama удерживает модель на GPU. Освободите модель в библиотеке.".into())
        } else {
            search(&engines, request, &marker, &expedited, Some(&task))
        };
        if let Err(error) = &result {
            engines.record(&channel, "!", error);
        }
        if let Ok(mut jobs) = engines.jobs.lock() {
            if jobs
                .get(&channel)
                .is_some_and(|current| Arc::ptr_eq(&current.cancelled, &marker))
            {
                jobs.remove(&channel);
            }
        }
        result.map_err(|reason| {
            if reason == "cancelled" {
                return reason;
            }
            let task = task.lock().ok().map(|row| {
                let mut row = row.clone();
                row.elapsed_ms = row.started.elapsed().as_millis();
                row
            });
            let log = engines
                .logs
                .lock()
                .map(|rows| {
                    rows.iter()
                        .rev()
                        .filter(|line| line.channel == channel)
                        .take(18)
                        .cloned()
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            json!({"reason": reason, "engineName": metadata, "task": task, "log": log}).to_string()
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn cancel_engine(state: State<'_, Engines>, channel: String, token: String) {
    if let Ok(jobs) = state.jobs.lock() {
        if let Some(job) = jobs.get(&channel).filter(|job| job.token == token) {
            job.cancelled.store(true, Ordering::Relaxed);
        }
    }
}

#[tauri::command]
pub fn expedite_engine(state: State<'_, Engines>, channel: String, token: String) -> bool {
    if let Ok(jobs) = state.jobs.lock() {
        if let Some(job) = jobs.get(&channel).filter(|job| job.token == token) {
            job.expedited.store(true, Ordering::Relaxed);
            return true;
        }
    }
    false
}

#[tauri::command]
pub fn engine_status(state: State<'_, Engines>) -> [bool; 2] {
    [
        state.stockfish().is_file(),
        state.lc0().is_file() && state.weights().is_file(),
    ]
}

#[tauri::command]
pub async fn engine_fingerprints(
    state: State<'_, Engines>,
    entries: Vec<EngineEntry>,
) -> Result<BTreeMap<String, String>, String> {
    use sha2::{Digest, Sha256};
    let engines = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        entries
            .into_iter()
            .take(120)
            .filter_map(|entry| {
                let path = entry.exe.as_deref().map(PathBuf::from).or_else(|| {
                    match entry.id.as_str() {
                        "stockfish" => Some(engines.stockfish()),
                        "maia" => Some(engines.lc0()),
                        _ => None,
                    }
                })?;
                let mut files = vec![path.clone()];
                if let Some(weights) = entry.weights.as_deref() {
                    files.push(PathBuf::from(weights));
                }
                if let Some(parent) = path.parent() {
                    if (entry.id == "maia" || entry.id == "stockfish") && entry.exe.is_none() {
                        files.extend(
                            std::fs::read_dir(parent)
                                .ok()?
                                .flatten()
                                .map(|item| item.path())
                                .filter(|file| file.is_file()),
                        );
                    }
                    files.extend(
                        std::fs::read_dir(parent)
                            .ok()?
                            .flatten()
                            .map(|item| item.path())
                            .filter(|file| {
                                file.extension().is_some_and(|ext| {
                                    ext.eq_ignore_ascii_case("dll")
                                        || ext.eq_ignore_ascii_case("nnue")
                                        || ext.eq_ignore_ascii_case("ini")
                                })
                            }),
                    );
                    if entry.id == "rodent" {
                        for directory in ["personalities", "nets", "books"] {
                            if let Ok(children) = std::fs::read_dir(parent.join(directory)) {
                                files.extend(
                                    children
                                        .flatten()
                                        .map(|item| item.path())
                                        .filter(|file| file.is_file()),
                                );
                            }
                        }
                    }
                }
                if entry.adapter == "maia3" {
                    files.push(
                        crate::resources::Resources::workspace().join("scripts/maia-policy.py"),
                    );
                    if let Some(package) = path
                        .parent()
                        .and_then(Path::parent)
                        .map(|dir| dir.join("Lib/site-packages/maia3/uci.py"))
                        .filter(|file| file.is_file())
                    {
                        files.push(package);
                    }
                }
                files.sort();
                files.dedup();
                let mut digest = Sha256::new();
                digest.update(entry.adapter.as_bytes());
                digest.update(serde_json::to_vec(&entry.options).ok()?);
                let mut buffer = [0; 65536];
                for file in files {
                    digest.update(file.file_name()?.to_string_lossy().as_bytes());
                    let mut stream = std::fs::File::open(file).ok()?;
                    let mut content = Sha256::new();
                    loop {
                        let read = stream.read(&mut buffer).ok()?;
                        if read == 0 {
                            break;
                        }
                        content.update(&buffer[..read]);
                    }
                    digest.update(content.finalize());
                }
                Some((
                    entry.id,
                    digest
                        .finalize()
                        .iter()
                        .map(|x| format!("{x:02x}"))
                        .collect(),
                ))
            })
            .collect()
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn engine_inventory(
    state: State<'_, Engines>,
    resources: State<'_, crate::resources::Resources>,
) -> Vec<Value> {
    let mut rows = vec![
        EngineEntry {
            id: "stockfish".into(),
            name: "Stockfish 19".into(),
            adapter: "uci".into(),
            exe: None,
            weights: None,
            options: BTreeMap::new(),
            disabled: !state.stockfish().is_file(),
        },
        EngineEntry {
            id: "maia".into(),
            name: "Maia Chess".into(),
            adapter: "maia".into(),
            exe: None,
            weights: None,
            options: BTreeMap::new(),
            disabled: !state.lc0().is_file() || !state.weights().is_file(),
        },
    ];
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.downloads/engine-hub/library.json");
    if let Ok(manifest) = std::fs::read_to_string(root) {
        if let Ok(extra) = serde_json::from_str::<Vec<EngineEntry>>(&manifest) {
            rows.extend(extra);
        }
    }
    for (id, name, adapter) in [
        ("leela", "Leela Chess Zero", "leela"),
        ("maia3", "Maia-3", "maia3"),
        ("rodent", "Rodent V", "uci"),
        ("plenty", "PlentyChess", "uci"),
        ("berserk", "Berserk", "uci"),
        ("reckless", "Reckless", "uci"),
    ] {
        if !rows.iter().any(|row| row.id == id) {
            rows.push(EngineEntry {
                id: id.into(),
                name: name.into(),
                adapter: adapter.into(),
                exe: None,
                weights: None,
                options: BTreeMap::new(),
                disabled: false,
            });
        }
    }
    let mut inventory = rows
        .into_iter()
        .filter_map(|row| serde_json::to_value(row).ok())
        .collect::<Vec<_>>();
    for entry in &mut inventory {
        let id = entry["id"].as_str().unwrap_or_default();
        let path = entry["exe"]
            .as_str()
            .map(PathBuf::from)
            .or_else(|| match id {
                "stockfish" => Some(state.stockfish()),
                "maia" => Some(state.lc0()),
                _ => None,
            });
        if let Some(path) = path {
            let files = if matches!(id, "stockfish" | "maia") && entry["exe"].is_null() {
                path.parent()
                    .and_then(|parent| std::fs::read_dir(parent).ok())
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|item| item.path())
                    .collect::<Vec<_>>()
            } else {
                std::iter::once(path)
                    .chain(entry["weights"].as_str().map(PathBuf::from))
                    .collect()
            };
            let bytes: u64 = files
                .iter()
                .filter_map(|file| std::fs::metadata(file).ok())
                .filter(|metadata| metadata.is_file())
                .map(|metadata| metadata.len())
                .sum();
            if bytes > 0 {
                entry["bytes"] = json!(bytes);
            }
        }
        entry["category"] = json!(match entry["id"].as_str() {
            Some("maia" | "maia3") => "Human-like",
            Some("leela") => "Neural GPU",
            Some("rodent") => "Personality",
            _ => "NNUE",
        });
    }
    inventory.extend(crate::resources::installed(&resources));
    inventory
}

#[tauri::command]
pub fn engine_diagnostics(state: State<'_, Engines>) -> Value {
    let active = state
        .jobs
        .lock()
        .map(|jobs| {
            jobs.values()
                .filter_map(|job| {
                    let mut task = job.task.lock().ok()?.clone();
                    task.elapsed_ms = task.started.elapsed().as_millis();
                    Some(task)
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let log = state.logs.lock().map(|log| log.clone()).unwrap_or_default();
    let idle = state
        .idle
        .lock()
        .map(|pool| {
            pool.iter().map(|row| json!({
        "engine": row.engine, "pid": row.flow.process.child.id(), "hash": row.hash, "gpu": row.gpu,
        "idleSeconds": row.since.elapsed().as_secs()
    })).collect::<Vec<_>>()
        })
        .unwrap_or_default();
    json!({ "active": active, "idle": idle, "log": log, "gpuReserved": state.gpu.load(Ordering::Acquire) })
}

#[tauri::command]
pub fn stop_engine_tasks(state: State<'_, Engines>, engine: Option<String>) {
    if let Some(engine) = engine {
        state.generation.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut pool) = state.idle.lock() {
            pool.retain(|row| row.engine != engine);
        }
        if let Ok(jobs) = state.jobs.lock() {
            for job in jobs.values() {
                if job.task.lock().is_ok_and(|task| task.engine == engine) {
                    job.cancelled.store(true, Ordering::Release);
                }
            }
        }
    } else {
        state.cancel_all();
    }
}

#[tauri::command]
pub fn show_engine_folder(
    state: State<'_, Engines>,
    id: String,
    exe: Option<String>,
) -> Result<(), String> {
    let path = exe
        .map(PathBuf::from)
        .or_else(|| match id.as_str() {
            "stockfish" => Some(state.stockfish()),
            "maia" => Some(state.lc0()),
            _ => None,
        })
        .ok_or("Сначала подключите движок.")?;
    let path = path.canonicalize().map_err(|error| error.to_string())?;
    if !path.is_file() {
        return Err("Файл движка отсутствует.".into());
    }
    let parent = path.parent().ok_or("Папка движка отсутствует.")?;
    #[cfg(windows)]
    Command::new("explorer.exe")
        .arg(parent)
        .spawn()
        .map_err(|error| error.to_string())?;
    #[cfg(not(windows))]
    Command::new("xdg-open")
        .arg(parent)
        .spawn()
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_exact_scores_and_rejects_bounds() {
        let (index, line) =
            parse_info("info depth 19 multipv 2 score mate -3 pv a2a1n h2a2").unwrap();
        assert_eq!((index, line.depth, line.mate), (2, 19, Some(-3)));
        assert_eq!(line.pv, ["a2a1n", "h2a2"]);
        assert!(parse_info("info depth 8 score cp -305 upperbound pv e2e4").is_none());
    }

    #[test]
    fn packaged_engines_play_uci_locally() {
        let engines = Engines::new(Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/engines"));
        for engine in ["stockfish", "maia"] {
            let request = Search {
                channel: "game".into(),
                token: "test".into(),
                engine: engine.into(),
                fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1".into(),
                moves: vec![],
                roots: None,
                depth: 8,
                time_ms: 300,
                multi_pv: 3,
                threads: 1,
                hash: 16,
                elo: None,
                skill: None,
                syzygy: None,
                entry: None,
                priority: 1,
                limits: Limits::default(),
                ollama_address: None,
                idle_seconds: Some(0),
                one_shot: None,
                human_policy: None,
                nodes: None,
                cold_start: None,
                maximum: None,
                infinite: None,
            };
            let result = search(
                &engines,
                request,
                &AtomicBool::new(false),
                &AtomicBool::new(false),
                None,
            )
            .unwrap_or_else(|e| panic!("{engine}: {e}"));
            assert!(result.best_move.is_some_and(|m| uci_move(&m)));
            if engine == "stockfish" {
                assert!(!result.lines.is_empty());
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn fixture_exits_on_disconnect_cancel_and_late_output() {
        let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
        let dir = std::env::temp_dir().join(format!("chess-lab-uci-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("uci-engine.exe");
        assert!(Command::new("rustc")
            .arg(manifest.join("../tests/fixtures/uci-engine.rs"))
            .args(["-C", "debuginfo=0"])
            .arg("-o")
            .arg(&exe)
            .status()
            .unwrap()
            .success());
        let engines = Engines::new(dir.clone());
        let request = |mode: &str| Search {
            channel: "diagnostic".into(),
            token: "protocol".into(),
            engine: "fixture".into(),
            fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1".into(),
            moves: vec!["e2e4".into()],
            roots: None,
            depth: 5,
            time_ms: 35,
            multi_pv: 1,
            threads: 1,
            hash: 16,
            elo: None,
            skill: None,
            syzygy: None,
            entry: Some(EngineEntry {
                id: "fixture".into(),
                name: "Fixture".into(),
                exe: Some(exe.to_string_lossy().into()),
                adapter: "uci".into(),
                weights: None,
                disabled: false,
                options: BTreeMap::from([("Fixture mode".into(), json!(mode))]),
            }),
            priority: 1,
            limits: Limits::default(),
            ollama_address: None,
            idle_seconds: Some(0),
            one_shot: None,
            human_policy: None,
            nodes: None,
            cold_start: None,
            maximum: None,
            infinite: None,
        };
        let flag = AtomicBool::new(false);
        let run = |mode| search(&engines, request(mode), &flag, &flag, None);
        assert!(run("crash").is_err());
        assert!(run("invalid").unwrap().best_move.is_none());
        assert!(run("late").err().unwrap().contains("вовремя"));
        let stopped = run("stop").unwrap();
        assert!(stopped.recovered);
        assert_eq!(stopped.best_move.as_deref(), Some("e7e5"));
        let cancelled = AtomicBool::new(false);
        let task = Mutex::new(ActiveTask {
            channel: "diagnostic".into(),
            engine: "fixture".into(),
            pid: None,
            started: Instant::now(),
            elapsed_ms: 0,
            threads: 1,
            hash: 16,
            depth: None,
            nodes: None,
            nps: None,
            stage: "queue".into(),
            timeout_ms: None,
        });
        std::thread::scope(|scope| {
            let job =
                scope.spawn(|| search(&engines, request("late"), &cancelled, &flag, Some(&task)));
            let end = Instant::now() + Duration::from_secs(3);
            while task.lock().unwrap().stage != "search" && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(15));
            }
            assert_eq!(task.lock().unwrap().stage, "search");
            cancelled.store(true, Ordering::Release);
            assert_eq!(job.join().unwrap().err().as_deref(), Some("cancelled"));
        });
        assert_eq!(run("normal").unwrap().best_move.as_deref(), Some("e7e5"));
        assert!(engines.usage.lock().unwrap().running.is_empty());
        std::fs::remove_file(exe).unwrap();
        let symbols = dir.join("uci-engine.pdb");
        if symbols.is_file() {
            std::fs::remove_file(symbols).unwrap();
        }
        std::fs::remove_dir(dir).unwrap();
    }
}
