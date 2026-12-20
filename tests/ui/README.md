# UI-тесты предпросмотра (Playwright, без Rust)
Tauri подменяется заглушкой, файлы отдаёт сервер с поддержкой Range. Проверяют логику `ui/player.js`, а не WebView2.

    sh tests/ui/gen_media.sh
    python3 tests/ui/server.py &        # порт 8765
    python3 tests/ui/test_player.py
    python3 tests/ui/test_proxy_fallback.py
    python3 tests/ui/test_project_files.py   # этап 8: меню Файл, сохранение, запросы, восстановление
