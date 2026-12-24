# Playing a Recording From a Moment

> A `seek` action moves a video or audio player to a moment, so a transcript plays the call from the line the reader clicks.

Use when the person asks: "play the call from the line I click in the transcript", "jump to the chapter when I click it", "add timestamps that move the video".

## Operation

No operation ships for this yet: edit the config below.

## Config

`target` is the player's `props.id`, `time` is in seconds, and `play: false` moves without playing.

```yaml
tables:
  - name: segments
    fields:
      - { id: 1, name: line, type: long-text }
      - { id: 2, name: start, type: decimal } # seconds into the call
pages:
  - name: kickoff-call
    path: /calls/kickoff
    components:
      - type: video
        props: { id: call-player, src: /media/kickoff-call.mp4, controls: true }
      - type: list
        dataSource: { table: segments }
        listDisplay: { itemTemplate: { title: $record.line } }
        onRowClick: { type: seek, target: call-player, time: $record.start }
```

## Constraints

- A button, a list or table row click, and a card's `onClick` can all run a `seek`.
- Refused at startup: a `target` naming no `video` or `audio` on the page, unless it is built from the record (`clip-$record.id`).
- A YouTube or Vimeo embed cannot be moved. `start` still works on it.
- A player not on screen, such as one in a closed dialog, is left alone.

## Prove it live

Open `/calls/kickoff` and click a line of the transcript: the video jumps to that line's `start` and plays.
