#!/bin/sh
# Все тесты, которым не нужен Rust: экспорт (FFmpeg) и интерфейс (Playwright).
# Нужны: ffmpeg, node, python3 + playwright (pip install playwright && playwright install chromium).
cd "$(dirname "$0")/.." || exit 1
fail=0
run() { out=$("$@" 2>&1); code=$?; echo "$out" | tail -n 1 | sed "s|^|  |"; [ $code -ne 0 ] && { echo "$out" | grep -E "FAIL|Error" | head -5; fail=1; }; }
echo "== экспорт"; sh tests/export/gen_media.sh >/dev/null 2>&1
for t in tests/export/t_*.py; do echo "$t"; (cd tests/export && run python3 "$(basename "$t")"); done
echo "== интерфейс"; sh tests/ui/gen_media.sh >/dev/null 2>&1
python3 tests/ui/server.py >/dev/null 2>&1 & srv=$!
sleep 2
for t in tests/ui/test_*.py; do echo "$t"; run python3 "$t"; done
kill $srv 2>/dev/null
[ $fail -eq 0 ] && echo "ВСЕ ТЕСТЫ ПРОШЛИ" || echo "ЕСТЬ ОШИБКИ"
exit $fail
