use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    io::{BufRead, BufReader, Write},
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
}

struct SearchJob {
    token: String,
    cancelled: Arc<AtomicBool>,
    expedited: Arc<AtomicBool>,
}

impl Engines {
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            jobs: Default::default(),
        }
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
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    best_move: Option<String>,
    lines: Vec<Line>,
}

struct EngineProcess(Child);

#[cfg(windows)]
struct ProcessJob(windows_sys::Win32::Foundation::HANDLE);

#[cfg(windows)]
impl Drop for ProcessJob {
    fn drop(&mut self) {
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0) };
    }
}

#[cfg(windows)]
impl ProcessJob {
    fn attach(child: &Child) -> std::io::Result<Self> {
        use std::{mem::size_of_val, os::windows::io::AsRawHandle, ptr::null};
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
        let job = Self(handle);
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
        if let Some(stdin) = &mut self.0.stdin {
            let _ = writeln!(stdin, "quit");
        }
        let _ = self.0.kill();
        let _ = self.0.wait();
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
    let maia = req.engine == "maia";
    let path = if maia {
        engines.lc0()
    } else {
        engines.stockfish()
    };
    if !path.is_file() || maia && !engines.weights().is_file() {
        return Err(if maia {
            "Не найдены LCZero или веса Maia."
        } else {
            "Не найден Stockfish."
        }
        .into());
    }
    let mut command = Command::new(&path);
    command
        .current_dir(path.parent().unwrap())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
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
    }
    let mut process = EngineProcess(command.spawn().map_err(|e| format!("Запуск движка: {e}"))?);
    #[cfg(windows)]
    let _job = ProcessJob::attach(&process.0).ok();
    let stdout = process.0.stdout.take().unwrap();
    let (sender, receiver) = mpsc::sync_channel(128);
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if sender.send(line).is_err() {
                break;
            }
        }
    });
    let mut send = |line: &str| {
        writeln!(process.0.stdin.as_mut().unwrap(), "{line}")
            .map_err(|e| format!("Связь с движком: {e}"))
    };
    let duration = req.time_ms.clamp(30, 30_000);
    let receive = |deadline: Instant,
                   poll: &mut dyn FnMut() -> Result<(), String>|
     -> Result<String, String> {
        loop {
            if cancelled.load(Ordering::Relaxed) {
                return Err("cancelled".into());
            }
            if Instant::now() > deadline {
                return Err("Движок не ответил вовремя.".into());
            }
            poll()?;
            match receiver.recv_timeout(Duration::from_millis(30)) {
                Ok(line) => return Ok(line),
                Err(mpsc::RecvTimeoutError::Timeout) => (),
                Err(_) => return Err("Процесс движка завершился.".into()),
            }
        }
    };
    send("uci")?;
    let startup = Instant::now() + Duration::from_secs(12);
    while receive(startup, &mut || Ok(()))?.trim() != "uciok" {}
    if maia {
        send("setoption name NodesAsPlayouts value true")?;
    } else {
        send(&format!(
            "setoption name Threads value {}",
            req.threads.clamp(1, 8)
        ))?;
        send(&format!(
            "setoption name Hash value {}",
            req.hash.clamp(16, 256)
        ))?;
        send(&format!(
            "setoption name MultiPV value {}",
            req.multi_pv.clamp(1, 8)
        ))?;
        if let Some(elo) = req.elo {
            send("setoption name UCI_LimitStrength value true")?;
            send(&format!(
                "setoption name UCI_Elo value {}",
                elo.clamp(1320, 3190)
            ))?;
        } else if let Some(skill) = req.skill {
            send(&format!(
                "setoption name Skill Level value {}",
                skill.min(20)
            ))?;
        }
        if let Some(folder) = req
            .syzygy
            .filter(|p| !p.contains(['\r', '\n']) && Path::new(p).is_dir())
        {
            send(&format!("setoption name SyzygyPath value {folder}"))?;
        }
    }
    send("isready")?;
    while receive(startup, &mut || Ok(()))?.trim() != "readyok" {}
    let mut position = format!("position fen {}", req.fen);
    if !req.moves.is_empty() {
        position.push_str(&format!(" moves {}", req.moves.join(" ")));
    }
    send(&position)?;
    let mut go = if maia {
        "go nodes 1".to_owned()
    } else {
        format!("go depth {} movetime {duration}", req.depth.clamp(1, 35))
    };
    if let Some(roots) = req.roots {
        go.push_str(&format!(" searchmoves {}", roots.join(" ")));
    }
    send(&go)?;
    let deadline = Instant::now() + Duration::from_millis(u64::from(duration) + 5000);
    let mut lines: BTreeMap<u32, Line> = BTreeMap::new();
    let mut poll = || {
        if expedited.swap(false, Ordering::Relaxed) {
            send("stop")?;
        }
        Ok(())
    };
    loop {
        let output = receive(deadline, &mut poll)?;
        if let Some((index, line)) = parse_info(&output) {
            lines.insert(index, line);
        }
        if output.starts_with("bestmove") {
            let best_move = output
                .split_whitespace()
                .nth(1)
                .filter(|m| uci_move(m))
                .map(str::to_owned);
            let depth = lines.get(&1).map_or(0, |line| line.depth);
            return Ok(SearchResult {
                best_move,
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
    let game_channel = channel.strip_prefix("game:").is_some_and(|id| {
        id.len() == 36
            && id
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
    });
    if !game_channel
        && !matches!(
            channel.as_str(),
            "game" | "analysis" | "coach" | "compare-left" | "compare-right"
        )
    {
        return Err("Неизвестный канал анализа.".into());
    }
    let marker = Arc::new(AtomicBool::new(false));
    let expedited = Arc::new(AtomicBool::new(false));
    {
        let mut jobs = engines.jobs.lock().map_err(|e| e.to_string())?;
        let job = SearchJob {
            token: request.token.clone(),
            cancelled: marker.clone(),
            expedited: expedited.clone(),
        };
        if let Some(previous) = jobs.insert(channel.clone(), job) {
            previous.cancelled.store(true, Ordering::Relaxed);
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        let result = search(&engines, request, &marker, &expedited);
        if let Ok(mut jobs) = engines.jobs.lock() {
            if jobs
                .get(&channel)
                .is_some_and(|current| Arc::ptr_eq(&current.cancelled, &marker))
            {
                jobs.remove(&channel);
            }
        }
        result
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
            };
            let result = search(
                &engines,
                request,
                &AtomicBool::new(false),
                &AtomicBool::new(false),
            )
            .unwrap_or_else(|e| panic!("{engine}: {e}"));
            assert!(result.best_move.is_some_and(|m| uci_move(&m)));
            if engine == "stockfish" {
                assert!(!result.lines.is_empty());
            }
        }
    }
}
