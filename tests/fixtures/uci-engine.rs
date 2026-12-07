use std::{
    io::{self, BufRead, Write},
    thread,
    time::Duration,
};

fn main() {
    let mut mode = String::from("normal");
    let mut position = String::new();
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        if line == "uci" {
            println!("id name CHESS LAB protocol fixture");
            println!("option name Fixture mode type combo default normal var normal var late var stop var invalid var crash");
            println!("uciok");
        } else if line == "isready" {
            println!("readyok");
        } else if let Some(value) = line.strip_prefix("setoption name Fixture mode value ") {
            mode = value.into();
        } else if line.starts_with("position ") {
            position = line;
        } else if line.starts_with("go ") {
            if mode == "stop" { continue; }
            match mode.as_str() {
                "late" => thread::sleep(Duration::from_secs(7)),
                "crash" => std::process::exit(12),
                _ => {}
            }
            let step = if mode == "invalid" {
                "h9z9"
            } else if position.ends_with(" moves e2e4 c7c5 g1f3") {
                "d7d6"
            } else if position.ends_with(" moves e2e4") {
                "e7e5"
            } else {
                "e2e4"
            };
            println!("info depth 5 nodes 30 nps 100 score cp 0 pv {step}");
            println!("bestmove {step}");
        } else if line == "stop" && mode == "stop" {
            println!("bestmove e7e5");
        } else if line == "quit" {
            return;
        }
        io::stdout().flush().ok();
    }
}
