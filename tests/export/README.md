# Тесты экспорта (без Rust: настоящий ffmpeg + node + Playwright)
`ui/exportcmd.js` строит команду FFmpeg; тесты запускают её на реальном ffmpeg и сверяют результат с предпросмотром.

    sh tests/export/gen_media.sh
    python3 tests/export/t_full.py      # полный фильм: заставка, эффекты, переходы, титры, звук (11 проверок)
    python3 tests/export/t_formats.py   # форматы и кодеки, профили разрешения (17)
    python3 tests/export/t_effects.py   # эффекты: CSS-предпросмотр против экспорта (21)
    python3 tests/export/t_trans.py     # 18 переходов: предпросмотр против xfade (18)
    python3 tests/export/t_title.py     # титры: предпросмотр против drawtext (7)
В тестах шрифтов подставлен Liberation Sans (метрики Arial); в приложении берутся файлы из C:\Windows\Fonts.
Тест диалога экспорта: `tests/ui/test_export_dialog.py` (сервер `tests/ui/server.py`).
