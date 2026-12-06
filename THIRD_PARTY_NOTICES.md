# Сторонние компоненты CHESS LAB 1.0

| Компонент | Источник и условия |
| --- | --- |
| Stockfish 19, Windows x64 Universal | GPL-3.0. Распространяется отдельным процессом UCI, бинарный файл из [релиза sf_19](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19) переименован в stockfish.exe. Лицензия и список авторов находятся рядом с движком. В архиве исходников релиза находятся исходный код из того же пакета, инструкции сборки и соответствующая [сеть nn-1a298aa575a0.nnue](https://tests.stockfishchess.org/api/nn/nn-1a298aa575a0.nnue). |
| Leela Chess Zero 0.32.1 | GPL-3.0-or-later. Отдельный процесс из [пакета Windows CPU OpenBLAS](https://github.com/LeelaChessZero/lc0/releases/tag/v0.32.1), идентификатор исходников fd71a2d921b689c5f479d3227c3806c8e272d9c5. Каталог движка содержит COPYING и уведомления OpenBLAS (BSD-3-Clause) и mimalloc (MIT). |
| Maia Chess | GPL-3.0 по репозиторию [CSSLab/maia-chess](https://github.com/CSSLab/maia-chess/tree/749204cf5979ce7f8b0412e804a4ee7c83c49ff8). Веса Maia-1100, 1300, 1500, 1700 и 1900 поставляются в оригинальном формате. Публикация McIlroy-Young и соавт., 2020, *Aligning Superhuman AI with Human Behavior: Chess as a Model System*. |
| Lichess Chess Openings | CC0 1.0. [Каталог](https://github.com/lichess-org/chess-openings/tree/48a8c0e733facfdc9a3723fe882e51ec28014074) преобразован из TSV в JSON с ходами UCI и ключами позиции. |
| Lichess Puzzles | CC0 1.0. [База задач](https://database.lichess.org/#puzzles), выборка из дампа от 1 декабря 2026 года. Сохранены идентификатор, FEN, последовательность UCI, рейтинг и темы. Первый ход в строке задаёт позицию задачи. |
| Фигуры Cburnett | Colin M. L. Burnett. CC BY-SA 3.0, одна из доступных лицензий на [исходный набор Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces). Использована [версия SVG из Lichess](https://github.com/lichess-org/lila/tree/master/public/piece/cburnett), файлы показаны без правок. |
| Manrope Variable и IBM Plex Mono | SIL OFL 1.1. Шрифты упакованы локально через Fontsource. Тексты OFL находятся в каталоге licenses/npm. |
| Microsoft Edge WebView2 Evergreen Runtime | Автономный распространяемый пакет Microsoft входит в установщик. [Условия и поставка](https://developer.microsoft.com/microsoft-edge/webview2/). |

Точные версии и тексты лицензий зависимостей JavaScript и Rust собраны в `resources/licenses`. Для сборки приложения зафиксированы `package-lock.json` и `src-tauri/Cargo.lock`. SQLite распространяется как общественное достояние.

При передаче Windows-бинарников приложите `CHESS-LAB-1.0.0-engine-sources.zip` из того же комплекта или обеспечьте эквивалентный доступ к соответствующим исходникам двигателей. Исходный архив содержит сборочные файлы, точную сеть Stockfish и оригинальные источники LCZero и Maia.
