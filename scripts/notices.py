"""Collect the notices used by the application and both Windows packages."""
from pathlib import Path
import json
import shutil
import subprocess

root = Path(__file__).resolve().parents[1]
licenses = root / "src-tauri/resources/licenses"
licenses.mkdir(parents=True, exist_ok=True)
shutil.copy2(root / "THIRD_PARTY_NOTICES.md", licenses.parent)
for name in ("CC0-1.0.txt", "CC-BY-SA-3.0.txt"):
    shutil.copy2(root / ".downloads" / name, licenses)

upstream_licenses = {
    "alloc-stdlib": "alloc-stdlib",
    "selectors": "selectors",
    "tauri-plugin": "tauri-plugin",
    "webview2-com": "webview2-com",
    "webview2-com-macros": "webview2-com",
    "webview2-com-sys": "webview2-com",
}

def collect(kind, name, version, license, directory):
    prefix = name.replace("@", "").replace("/", "-") + "-" + version
    copied = []
    for file in sorted(directory.iterdir()):
        if not file.is_file() or not file.name.upper().startswith(("LICENSE", "LICENCE", "UNLICENSE", "COPYING", "NOTICE", "COPYRIGHT")):
            continue
        dest = licenses / kind / prefix
        dest.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(file, dest / file.name)
        copied.append(f"{kind}/{prefix}/{file.name}")
    if not copied and name in upstream_licenses:
        source = root / ".downloads" / f"license-{upstream_licenses[name]}.txt"
        dest = licenses / kind / prefix
        dest.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, dest / "LICENSE-upstream.txt")
        copied.append(f"{kind}/{prefix}/LICENSE-upstream.txt")
    return f"| {name} | {version} | {license or 'See upstream'} | {', '.join(copied) or 'See package manifest or linked upstream notice'} |"

rows = []
lock = json.loads((root / "package-lock.json").read_text(encoding="utf-8"))
for entry, info in sorted(lock["packages"].items()):
    directory = root / entry
    if not entry or info.get("dev") or not (directory / "package.json").is_file():
        continue
    manifest = json.loads((directory / "package.json").read_text(encoding="utf-8"))
    rows.append(collect("npm", manifest["name"], manifest["version"], manifest.get("license"), directory))

metadata = subprocess.check_output([
    "cargo", "metadata", "--locked", "--format-version", "1", "--filter-platform",
    "x86_64-pc-windows-msvc", "--manifest-path", str(root / "src-tauri/Cargo.toml"),
], cwd=root)
packages = json.loads(metadata)["packages"]
for item in sorted(packages, key=lambda row: (row["name"], row["version"])):
    if item.get("source"):
        rows.append(collect("cargo", item["name"], item["version"], item.get("license"), Path(item["manifest_path"]).parent))

header = "# Dependency licensing\n\n| Package | Version | Declared license | Included files |\n| --- | --- | --- | --- |\n"
(licenses / "DEPENDENCIES.md").write_text(header + "\n".join(rows) + "\n", encoding="utf-8")
print(f"Collected notices from {len(rows)} packages")
