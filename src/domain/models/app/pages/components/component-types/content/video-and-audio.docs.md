# Video and Audio Players

> The `video` and `audio` components: a file or a YouTube or Vimeo address, with Sovrium controls, captions and a player you can style.

Use when the person asks: "add the onboarding video to the welcome page", "embed our YouTube demo", "add French subtitles to the video", "play the podcast episode on its page".

## Operation

No operation ships for this yet: edit the config below.

## Config

Settings go in `props`, where `$record.*` references resolve. Reference: no shadcn counterpart.

```yaml
pages:
  - name: welcome
    path: /welcome
    components:
      - type: video
        props:
          src: /media/onboarding.mp4 # or a YouTube or Vimeo address
          poster: /media/onboarding.avif
          controls: true
          aspectRatio: '16:9' # holds the shape before the file loads
          tracks:
            - { src: /media/onboarding.fr.vtt, kind: subtitles, srclang: fr, label: Français }
      - type: audio
        props: { src: /media/episode-12.mp3, controls: true }
design:
  components:
    audio:
      { parts: { root: 'rounded-lg border p-2', button: rounded-full, bar: h-1, time: font-mono } }
    video: { parts: { player: 'rounded-lg border', controls: px-2 } }
```

## Constraints on `video`

- `video` and `audio` declare no options: they read the `props` below. An unknown key there becomes an HTML attribute, with no error.
- `src`: a direct video URL, or an embed URL. A YouTube or Vimeo address becomes an embed, which keeps its own player.
- `poster`: the preview image shown before playback.
- `controls`: Sovrium draws the controls under the picture, adding Full screen and, for a video with a track, Captions. Without scripts, the browser's controls show.
- `autoplay` plays on load, unless the reader's system asks for reduced motion. `muted` starts muted; `loop` loops playback.
- `aspectRatio`: the shape the player holds before anything has loaded: `16:9`, `4:3`, or any `width:height`.
- `tracks`: caption tracks in VTT, each with `src`, `kind`, `srclang`, `label`, and `default: true` on one track.
- `start`: the second playback starts from, a number or a `$record.<field>`. `id` names the player for a `seek` action (**Playing a Recording From a Moment**).

## Constraints on `audio` and styling

- `src`: the audio URL, required for single-source audio. `sources`: several formats with their MIME types, for cross-browser fallback.
- `controls`: Sovrium draws Play, a position slider, the elapsed and total time, and Mute, named in the page language. Without scripts, the browser's controls show.
- `autoplay`, `loop`, `start` and `id` work as on `video`.
- `design.components.audio.parts` and `design.components.video.parts` style the drawn player. `root` is the audio player's box, and stays on the picture of a video. A video's `player` is the box holding the picture and the bar, which is what goes full screen.
- `controls` is the row of controls, `button` each button, `bar` the position slider and `time` the clock.
- Tab reaches each button and the slider. The arrow keys move the slider 5 seconds, Home goes to the start and End to the end.
- The names come from the `mediaPlayer.*` engine words, which you can rename like any other (**Engine Interface Text**).

## Prove it live

Open `/welcome`: the poster shows in a 16:9 box, and the bar under it has a Captions button that turns on the French subtitles.
