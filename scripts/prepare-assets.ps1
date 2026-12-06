$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
New-Item -ItemType Directory -Force .downloads, .downloads/openings, public/pieces, public/data | Out-Null

function Receive-Asset([string]$Address, [string]$Destination) {
  if (Test-Path -LiteralPath $Destination) { return }
  $temporary = $Destination + '.partial'
  curl.exe -fsSL --retry 3 $Address -o $temporary
  if ($LASTEXITCODE -ne 0) { throw "Download failed for $Address" }
  Move-Item -LiteralPath $temporary -Destination $Destination -Force
}

$stockfish = 'https://github.com/official-stockfish/Stockfish/releases/download/sf_19'
$lc0 = 'https://github.com/LeelaChessZero/lc0/releases/download/v0.32.1'
$maiaCommit = '749204cf5979ce7f8b0412e804a4ee7c83c49ff8'
$maia = "https://raw.githubusercontent.com/CSSLab/maia-chess/$maiaCommit"
$book = 'https://raw.githubusercontent.com/lichess-org/chess-openings/48a8c0e733facfdc9a3723fe882e51ec28014074'
Receive-Asset "$stockfish/stockfish-windows-x86-64-universal.zip" '.downloads/stockfish.zip'
Receive-Asset "$lc0/lc0-v0.32.1-windows-cpu-openblas.zip" '.downloads/lc0.zip'
foreach ($rating in 1100, 1300, 1500, 1700, 1900) {
  Receive-Asset "$maia/maia_weights/maia-$rating.pb.gz" ".downloads/maia-$rating.pb.gz"
}
Receive-Asset 'https://tests.stockfishchess.org/api/nn/nn-1a298aa575a0.nnue' '.downloads/nn-1a298aa575a0.nnue'
Receive-Asset 'https://codeload.github.com/LeelaChessZero/lc0/zip/refs/tags/v0.32.1' '.downloads/lc0-source.zip'
Receive-Asset "https://codeload.github.com/CSSLab/maia-chess/zip/$maiaCommit" '.downloads/maia-source.zip'
Receive-Asset 'https://creativecommons.org/licenses/by-sa/3.0/legalcode.txt' '.downloads/CC-BY-SA-3.0.txt'
Receive-Asset 'https://creativecommons.org/publicdomain/zero/1.0/legalcode.txt' '.downloads/CC0-1.0.txt'
Receive-Asset 'https://raw.githubusercontent.com/dropbox/rust-alloc-no-stdlib/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE' '.downloads/license-alloc-stdlib.txt'
Receive-Asset 'https://www.mozilla.org/MPL/2.0/index.txt' '.downloads/license-selectors.txt'
Receive-Asset 'https://raw.githubusercontent.com/tauri-apps/tauri/9379ff12ec0d87b969bb3e845acc5e34f19f5b31/LICENSE-MIT' '.downloads/license-tauri-plugin.txt'
Receive-Asset 'https://raw.githubusercontent.com/wravery/webview2-rs/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE' '.downloads/license-webview2-com.txt'

python scripts/engines.py
if ($LASTEXITCODE) { throw 'Engine preparation failed.' }
Receive-Asset "$maia/LICENSE" 'src-tauri/resources/engines/maia/MAIA-LICENSE'
Receive-Asset 'https://raw.githubusercontent.com/OpenMathLib/OpenBLAS/develop/LICENSE' 'src-tauri/resources/engines/maia/OpenBLAS-LICENSE'
foreach ($letter in 'a', 'b', 'c', 'd', 'e') {
  Receive-Asset "$book/$letter.tsv" ".downloads/openings/$letter.tsv"
}
$pieceSource = 'https://raw.githubusercontent.com/lichess-org/lila/3e63b616e06d8fe01321ba10ebbdfbb7b81b1468/public/piece'
$pieceSets = @{ classic = 'chessnut'; modern = 'spatial'; neo = 'firi'; royal = 'fantasy'; minimal = 'shapes' }
foreach ($set in $pieceSets.Keys) {
  New-Item -ItemType Directory -Force "public/pieces/$set" | Out-Null
  foreach ($color in 'w', 'b') {
    foreach ($piece in 'P', 'N', 'B', 'R', 'Q', 'K') {
      Receive-Asset "$pieceSource/$($pieceSets[$set])/$color$piece.svg" "public/pieces/$set/$color$piece.svg"
    }
  }
}
New-Item -ItemType Directory -Force src-tauri/resources/licenses/visual | Out-Null
Receive-Asset 'https://raw.githubusercontent.com/LexLuengas/chessnut-pieces/master/LICENSE.txt' 'src-tauri/resources/licenses/visual/Apache-2.0-Chessnut.txt'
Receive-Asset 'https://raw.githubusercontent.com/maurimo/chess-art/main/LICENSE' 'src-tauri/resources/licenses/visual/MIT-Maurizio-Monge.txt'
Receive-Asset 'https://creativecommons.org/licenses/by/4.0/legalcode.txt' 'src-tauri/resources/licenses/visual/CC-BY-4.0.txt'
Receive-Asset 'https://creativecommons.org/licenses/by-sa/4.0/legalcode.txt' 'src-tauri/resources/licenses/visual/CC-BY-SA-4.0.txt'
node scripts/data.mjs
if ($LASTEXITCODE) { throw 'Opening data preparation failed.' }

# Preserve the shipped puzzle snapshot. Generate a new corpus only when it is absent.
if (!(Test-Path -LiteralPath public/data/puzzles.json)) {
  curl.exe -fsSL --retry 3 -r 0-12000000 https://database.lichess.org/lichess_db_puzzle.csv.zst -o .downloads/puzzles.csv.zst
  if ($LASTEXITCODE) { throw 'Puzzle download failed.' }
  python scripts/puzzles.py
  if ($LASTEXITCODE) { throw 'Puzzle generation failed.' }
}
python scripts/icon.py
if ($LASTEXITCODE) { throw 'Icon generation failed.' }
python scripts/notices.py
if ($LASTEXITCODE) { throw 'Notices preparation failed.' }
