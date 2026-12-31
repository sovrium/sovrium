# Audio and video fixtures

Synthesised media for the speech-to-text and audio-extraction specs. Nothing here is a
recording, and nothing is third-party: the sound is the 440 Hz tone of `reunion-lundi.wav`,
and the picture is ffmpeg's `testsrc2` pattern.

| File                          | Container              | Tracks                                     | Used for                                 |
| ----------------------------- | ---------------------- | ------------------------------------------ | ---------------------------------------- |
| `reunion-lundi.wav`           | RIFF/WAVE              | PCM 16 kHz mono, 2.5 s                     | the recording every transcribe spec uses |
| `reunion-lundi.mp4`           | MP4, `moov` first      | H.264 160×120 + AAC-LC 16 kHz mono, 2.5 s  | AAC out of an MP4 → `.m4a`               |
| `reunion-lundi.mov`           | QuickTime, `moov` last | H.264 + AAC-LC 16 kHz mono, 2.5 s          | AAC out of a `.mov` → `.m4a`             |
| `reunion-lundi-fragmente.mp4` | fragmented MP4         | H.264 + AAC-LC, in `moof`/`mdat` fragments | the shape a browser recorder writes      |
| `reunion-lundi.webm`          | WebM                   | VP8 + Opus 48 kHz mono, 2.5 s              | Opus out of a WebM → `.webm`             |
| `reunion-lundi.mkv`           | Matroska               | H.264 + Vorbis 16 kHz mono, 2.5 s          | Vorbis out of an MKV → `.webm`           |
| `reunion-lundi-aac.mkv`       | Matroska               | H.264 + AAC-LC 16 kHz mono, 2.5 s          | AAC out of an MKV → `.m4a` (OBS default) |
| `reunion-lundi-pcm.mkv`       | Matroska               | H.264 + PCM s16le                          | an audio codec no remux carries          |
| `ecran-sans-son.mp4`          | MP4                    | H.264 only, no audio track                 | a video with nothing to extract          |

`reunion-lundi.wav` is written by `bun run specs/fixtures/audio.ts`. The videos are made from
it with ffmpeg (8.0 measured; the `bitexact` flags make two runs byte-identical). Run from this
directory:

```bash
#!/usr/bin/env bash
set -euo pipefail
W=reunion-lundi.wav
BE=(-fflags +bitexact -flags:v +bitexact -flags:a +bitexact -map_metadata -1)
V=(-f lavfi -i testsrc2=size=160x120:rate=15:duration=2.5)
H=(-c:v libx264 -preset veryslow -b:v 400k -pix_fmt yuv420p)
A=(-i "$W" -map 0:v -map 1:a)
q() { ffmpeg -hide_banner -loglevel error -y "$@"; }
q "${V[@]}" "${A[@]}" "${H[@]}" -c:a aac -b:a 32k -ar 16000 -ac 1 -shortest -movflags +faststart "${BE[@]}" reunion-lundi.mp4
q "${V[@]}" "${A[@]}" "${H[@]}" -c:a aac -b:a 32k -ar 16000 -ac 1 -shortest "${BE[@]}" reunion-lundi.mov
q "${V[@]}" "${A[@]}" "${H[@]}" -c:a aac -b:a 32k -ar 16000 -ac 1 -shortest -movflags +frag_keyframe+empty_moov+default_base_moof "${BE[@]}" reunion-lundi-fragmente.mp4
q "${V[@]}" "${A[@]}" -c:v libvpx -b:v 400k -c:a libopus -b:a 32k -ar 48000 -ac 1 -shortest "${BE[@]}" reunion-lundi.webm
q "${V[@]}" "${A[@]}" "${H[@]}" -c:a libvorbis -q:a 2 -ar 16000 -ac 1 -shortest "${BE[@]}" reunion-lundi.mkv
q "${V[@]}" "${H[@]}" -movflags +faststart "${BE[@]}" ecran-sans-son.mp4
q "${V[@]}" "${A[@]}" "${H[@]}" -c:a aac -b:a 32k -ar 16000 -ac 1 -shortest "${BE[@]}" reunion-lundi-aac.mkv
q "${V[@]}" "${A[@]}" "${H[@]}" -c:a pcm_s16le -shortest "${BE[@]}" reunion-lundi-pcm.mkv
```

ffmpeg is needed only to regenerate these files. Sovrium itself never runs it: the audio
extraction the specs exercise is a pure-TypeScript remux.
