use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize)]
pub struct UciOption {
    pub name: String,
    pub kind: String,
    pub default: Option<String>,
    pub min: Option<i32>,
    pub max: Option<i32>,
    pub choices: Vec<String>,
}

impl UciOption {
    pub fn parse(line: &str) -> Option<Self> {
        let (name, tail) = line.strip_prefix("option name ")?.split_once(" type ")?;
        let (kind, fields) = tail.split_once(' ').unwrap_or((tail, ""));
        if !matches!(kind, "check" | "spin" | "combo" | "string" | "button") || name.is_empty() {
            return None;
        }
        let mut parts: BTreeMap<&str, Vec<String>> = BTreeMap::new();
        let mut key = "";
        let mut words = Vec::new();
        for word in fields.split_whitespace() {
            if matches!(word, "default" | "min" | "max" | "var") && kind != "string" {
                if !key.is_empty() {
                    parts.entry(key).or_default().push(words.join(" "));
                    words.clear();
                }
                key = word;
            } else {
                words.push(word);
            }
        }
        if !key.is_empty() {
            parts.entry(key).or_default().push(words.join(" "));
        }
        let first = |key| parts.get(key).and_then(|values| values.first());
        Some(Self {
            name: name.into(),
            kind: kind.into(),
            default: if kind == "string" {
                fields.strip_prefix("default ").map(str::to_owned)
            } else {
                first("default").cloned()
            },
            min: first("min").and_then(|v| v.parse().ok()),
            max: first("max").and_then(|v| v.parse().ok()),
            choices: parts.get("var").cloned().unwrap_or_default(),
        })
    }

    pub fn command(&self, value: &Value) -> Option<String> {
        let command = format!("setoption name {}", self.name);
        let value = match self.kind.as_str() {
            "check" => value.as_bool()?.to_string(),
            "spin" => {
                let value = value.as_i64()?;
                value
                    .max(i64::from(self.min.unwrap_or(i32::MIN)))
                    .min(i64::from(self.max.unwrap_or(i32::MAX)))
                    .to_string()
            }
            "combo" => self
                .choices
                .iter()
                .find(|v| Some(v.as_str()) == value.as_str())?
                .clone(),
            "string" => value.as_str()?.to_owned(),
            "button" if value == &Value::Bool(true) => return Some(command),
            _ => return None,
        };
        (!value.contains(['\r', '\n', '\0']) && value.len() <= 4096)
            .then(|| format!("{command} value {value}"))
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineEntry {
    pub id: String,
    pub name: String,
    pub exe: Option<String>,
    pub adapter: String,
    pub weights: Option<String>,
    #[serde(default)]
    pub disabled: bool,
    #[serde(default)]
    pub options: BTreeMap<String, Value>,
}

#[derive(Clone, Default, Serialize)]
pub struct Identity {
    pub name: String,
    pub author: String,
    pub options: Vec<UciOption>,
}

impl Identity {
    pub fn line(&mut self, line: &str) {
        if let Some(name) = line.strip_prefix("id name ") {
            self.name = name.to_owned();
        } else if let Some(author) = line.strip_prefix("id author ") {
            self.author = author.to_owned();
        } else if let Some(option) = UciOption::parse(line) {
            self.options.push(option);
        }
    }

    pub fn option(&self, name: &str) -> Option<&UciOption> {
        self.options
            .iter()
            .find(|option| option.name.eq_ignore_ascii_case(name))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn typed_options_preserve_multiword_values_and_guard_command_boundaries() {
        let mut caps = Identity::default();
        for line in [
            "option name Strength type spin default 15 min 1 max 20",
            "option name Backend type combo default cpu value var cpu value var cuda fp16",
            "option name WeightsFile type string default C:/path with spaces/model",
            "option name Enable type check default false",
            "option name Clear Hash type button",
        ] {
            caps.line(line);
        }
        assert_eq!(
            caps.option("strength")
                .unwrap()
                .command(&json!(100))
                .unwrap(),
            "setoption name Strength value 20"
        );
        assert!(caps
            .option("Backend")
            .unwrap()
            .command(&json!("cuda fp16"))
            .is_some());
        assert!(caps
            .option("Backend")
            .unwrap()
            .command(&json!("missing"))
            .is_none());
        assert!(caps
            .option("WeightsFile")
            .unwrap()
            .command(&json!("file\nquit"))
            .is_none());
        assert!(caps
            .option("Enable")
            .unwrap()
            .command(&json!(false))
            .is_some());
        assert_eq!(
            caps.option("Clear Hash")
                .unwrap()
                .command(&json!(true))
                .unwrap(),
            "setoption name Clear Hash"
        );
    }
}
