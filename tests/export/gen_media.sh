#!/bin/sh
# Тестовые файлы для тестов экспорта (нужен ffmpeg с libvpx, libopus, libx264, libx265, libvorbis).
set -e
mkdir -p /tmp/t7 && cd /tmp/t7
ff() { ffmpeg -v error -y "$@"; }
ff -f lavfi -i testsrc=duration=3:size=320x240:rate=25 -f lavfi -i sine=frequency=440:duration=3 -c:v libvpx -b:v 300k -c:a libopus -shortest a.webm
ff -f lavfi -i testsrc2=duration=4:size=320x240:rate=25 -f lavfi -i sine=frequency=880:duration=4 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest m.mp4
ff -f lavfi -i color=c=orange:size=320x240 -frames:v 1 c.png
ff -f lavfi -i sine=frequency=300:duration=6 -c:a libvorbis mus.ogg
ff -f lavfi -i testsrc2=size=320x240:rate=1:duration=1 -frames:v 1 fx.png
ff -f lavfi -i color=c=red:s=320x240 -frames:v 1 red.png
ff -f lavfi -i color=c=blue:s=320x240 -frames:v 1 blue.png
