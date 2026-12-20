#!/bin/sh
# Тестовые файлы для UI-тестов предпросмотра (нужен ffmpeg с libvpx, libopus, libx264, libvorbis).
set -e
mkdir -p /tmp/t4 && cd /tmp/t4
ff() { ffmpeg -v error -y "$@"; }
ff -f lavfi -i testsrc=duration=3:size=320x240:rate=25 -f lavfi -i sine=frequency=440:duration=3 -c:v libvpx -b:v 300k -c:a libopus -shortest a.webm
ff -f lavfi -i testsrc2=duration=4:size=320x240:rate=25 -f lavfi -i sine=frequency=880:duration=4 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest m.mp4
ff -f lavfi -i smptebars=duration=2:size=320x240:rate=25 -f lavfi -i sine=duration=2 -c:v libvpx -c:a libopus -shortest k.mkv
ff -f lavfi -i color=c=orange:size=320x240 -frames:v 1 c.png
ff -f lavfi -i sine=frequency=300:duration=6 -c:a libvorbis mus.ogg
head -c 5000 /dev/urandom > bad.mp4
