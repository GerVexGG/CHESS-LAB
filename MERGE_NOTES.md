# MERGE_NOTES.md

Заметки для объединения ветки `deepseek/training-intelligence` с основной линией разработки.

## Изменённые файлы

Новые:
- `src/training/types.ts`, `repetition.ts`, `errors.ts`, `skills.ts`, `exercises.ts`,
  `plan.ts`, `gaps.ts`, `puzzles.ts`, `index.ts`, `training.test.ts`
- `src/features/TrainingCenter.tsx`
- `src/ui/training.css`
- `DEEPSEEK_WORKLOG.md`, `TRAINING_INTELLIGENCE_REPORT.md`, `MERGE_NOTES.md`

Изменённые общие файлы:
- `src/core/types.ts` — добавлен маршрут `'training'` в тип `Route`.
- `src/core/store.ts` — импорт типов + 4 коллекции (`exercises`, `srs`, `studyPlans`,
  `puzzleSets`) в интерфейсе `Collections` и объекте `empty`.
- `src/core/coach-tools.ts` — инструменты `get_previous_mistakes` и `get_training_results`
  дополнены классификацией ошибок и картой навыков.
- `src-tauri/src/database.rs` — 4 имени добавлены в `COLLECTIONS`.
- `src/features/Training.tsx` — 2 новых эндшпиля (`twoBishops`, `bishopKnight`) и кнопка
  «в избранное» для задач.
- `src/main.tsx` — импорт центра, пункт навигации «Обучение», страница `training`, импорт CSS.

## Новые зависимости

Нет. Все модули написаны без внешних библиотек (FSRS-5 реализован самостоятельно).
`package.json` не изменялся.

## Миграции SQLite

Отдельной миграции **нет**. Новые данные используют существующую таблицу `records`
(`collection / id / payload / updated_at`). Изменение ограничено добавлением имён коллекций в
белый список `COLLECTIONS` в `database.rs`:

- `exercises`, `srs`, `studyPlans`, `puzzleSets`

Номер миграции `user_version` не менялся (`001_initial.sql` не тронут). Совместимость со
старыми базами сохраняется: при чтении отсутствующие коллекции заполняются пустыми массивами
в `loadWorkspace` (через `empty`).

## Изменения общих интерфейсов

- `Route` — добавлен `'training'`.
- `Collections`/`Records` (store) — добавлены 4 коллекции; их типы определены в
  `src/training/types.ts`.
- `COLLECTIONS` (Rust) — добавлены 4 строки.

## Возможные конфликты с Codex

1. **`src-tauri/src/database.rs` (обязательный конфликт).** Codex в незакоммиченной версии уже
   добавил в `COLLECTIONS`: `opponents`, `calibrations`, `tournaments`, `tournamentGames`,
   `engineFailures`, `personalities`. При слиянии оба набора дополнений нужно объединить
   вручную (порядок не важен). Ни одна строка не пересекается.

2. **`src/core/types.ts` / `store.ts`.** Codex добавляет свои коллекции и типы (личности,
   соперники, калибровки, турниры). Возможны конфликты в `Collections`/`empty` и `Route`.
   Слияние: сохранить оба набора коллекций.

3. **`src/core/coach-tools.ts`.** Codex работает над характерами и калибровкой и может
   редактировать инструменты тренера. Мои изменения локальны для двух `case`-блоков; при
   конфликте объединить обе версии, сохранив добавленные `addFact` с новыми id фактов.

4. **`src/features/Training.tsx`.** Изменения небольшие (2 эндшпиля + избранное). Если Codex
   правит тот же файл, конфликт маловероятен, но возможен в зоне `endgameLessons`.

5. **`src/main.tsx`.** Добавлены навигация и страница. Конфликт возможен только в массивах
   навигации и объекте `pages`.

## Рекомендуемый порядок объединения

1. Сначала слить ветку Codex (его работа над 1.6.2) в основную.
2. Затем слить `deepseek/training-intelligence`, разрешив конфликты в `database.rs`,
   `types.ts`, `store.ts` (объединить оба набора коллекций/маршрутов).
3. Проверить, что `loadWorkspace` корректно заполняет новые коллекции пустыми массивами
   (это уже покрыто `empty` в store).

## Команды проверки

```powershell
npm test                                             # Vitest: 5 файлов, 40 тестов
npm run build                                        # tsc -b + vite build
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
npm run desktop                                      # нативная проверка (отдельная база)
```

Для тестов использовать отдельный профиль данных (переменная `CHESS_LAB_DEV_DATA`).
