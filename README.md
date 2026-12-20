# Classic Movie Maker (Rust + Tauri)

Требуется: Windows 10/11, Rust (stable), WebView2 (есть в Windows 11).

    cargo install tauri-cli --version "^2" --locked
    cargo tauri dev        # запуск
    cargo tauri build      # установщик NSIS
    cargo test -p mm-core  # тесты ядра
    sh tests/run_all.sh    # тесты экспорта и интерфейса (без Rust; ffmpeg, node, playwright)

## FFmpeg (обязателен для импорта и экспорта)
В установщик он встраивается сам: при `cargo tauri build` (релиз, Windows) `src-tauri/build.rs` запускает `scripts/get-ffmpeg.ps1`, тот скачивает сборку gyan.dev «essentials» в `src-tauri/ffmpeg`, а `bundle.resources` кладёт её в папку `ffmpeg` рядом с `classic-movie-maker.exe`. Ни скачивать, ни прописывать в PATH ничего не нужно. `MM_SKIP_FFMPEG=1` отключает скачивание.
Порядок поиска в программе: `ffmpeg\` рядом с exe, рядом с exe, (в `cargo tauri dev` — `src-tauri/ffmpeg`), PATH. Сборка FFmpeg — GPL; установщик с ней нужно распространять с соблюдением лицензии (текст лежит в `ffmpeg\LICENSE-ffmpeg.txt`).

## Структура
`crates/mm-core` (модель проекта, коллекции, разбор ffprobe, undo, настройки), `crates/mm-media` (запуск FFmpeg, миниатюры), `src-tauri` (команды и окно), `ui` (интерфейс без внешних зависимостей).

## Тесты
    cargo test -p mm-core -p mm-media     # логика монтажа, история, FFmpeg (нужен ffmpeg в PATH)
Монтаж неразрушающий: клип хранит только ссылку на файл и точки начала/конца.

## Предпросмотр
Плеер использует `<video>`/`<audio>` WebView2 (файлы по asset protocol, область доступа задана в `tauri.conf.json`). Форматы, которые WebView2 не играет (mkv, wmv, hevc, ac3 и т. п.), перед просмотром копируются FFmpeg в уменьшенный H.264/AAC-файл в `app_cache_dir/proxy`; исходники не меняются. UI-тесты плеера: `tests/ui/README.md`.

## Эффекты и переходы
Данные: `Clip.effects`, `Clip.transition` (`crates/mm-core/src/effects.rs`), в Undo входят автоматически. Переход перекрывает клипы на его длительность (не больше половины более короткого). Предпросмотр: `ui/fx.js` (CSS-фильтры, clip-path), диалоги: `ui/fxui.js`. Экспорт (этап 7) строит по тем же id фильтры FFmpeg (id переходов = имена xfade).

## Звук и титры
`Clip.volume/muted/fadeIn/fadeOut` (звук видеоклипов и звуковых дорожек настраивается раздельно). Титры — клипы без материала (`mediaId` = 0, `Clip.title`): на видеодорожке это заставка, на дорожке `titles` — надпись поверх видео (`crates/mm-core/src/titles.rs`, рендер `ui/fx.js`). Экспорт (этап 7) должен учесть: громкость и fade звука (volume/afade), титры (drawtext/оверлей; шрифты по имени из C:\Windows\Fonts), анимации и прокрутку.

## Экспорт
`ui/exportcmd.js` строит команду FFmpeg по проекту (filter_complex: эффекты, xfade-переходы, drawtext-титры, микс звука); `ui/export.js` — диалог и прогресс; Rust (`crates/mm-media/src/export.rs`) только запускает FFmpeg, читает `-progress`, отменяет и удаляет недописанный файл. Эффекты, переходы и титры проверены на совпадение с предпросмотром (`tests/export`).

## Проекты и установщик
Проект — файл `.mm2` (JSON, `crates/mm-core/src/file.rs`): пути внутри папки проекта хранятся относительными. Автосохранение — раз в минуту в `app_data_dir/recovery`. Установщик: `cargo tauri build` (NSIS, русский, установка на пользователя, ассоциация .mm2); FFmpeg внутри установщика.

## Лицензия
Бесплатно для некоммерческого использования: [PolyForm Noncommercial License 1.0.0](LICENSE). Личное использование, хобби, учёба и исследования разрешены; использовать в коммерческих целях без разрешения автора нельзя. Это не «открытая» лицензия в смысле OSI.
Установщик содержит FFmpeg (GPL), подробности и оговорки — в [NOTICE.md](NOTICE.md). Проект не связан с Microsoft.
