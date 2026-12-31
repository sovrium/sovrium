# Images, Audio & Archives

> Resize or convert an image, copy a video's audio track out, zip several files into one archive, and pull the text out of a document, from a workflow.

Use when the person asks: "make a thumbnail of each uploaded photo", "convert pictures to WebP", "keep the sound of the video", "zip the files for the client", "read the text of the PDF".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets: [{ name: media }]
tables:
  - name: shoots
    fields:
      [
        { id: 1, name: photo, type: single-attachment, bucket: media },
        { id: 2, name: recording, type: single-attachment, bucket: media },
      ]
automations:
  - name: prepare-media
    trigger: { type: record, table: shoots, events: [create] }
    actions:
      - name: thumbnail
        type: file
        operator: transformImage
        props: { source: '{{trigger.record.photo.key}}', width: 320, format: webp, quality: 70 }
      - name: audio
        type: file
        operator: extractAudio
        props:
          source: '{{trigger.data.record.recording}}'
          destination: 'calls/audio/{{trigger.data.record.id}}.m4a'
      - name: bundle
        type: file
        operator: compress
        props: { keys: ['{{steps.thumbnail.key}}', '{{steps.audio.key}}'], filename: shoot.zip }
```

## Constraints

- `transformImage` (`key` or `source`, one is required; optional `operation`, `width`, `height`, `fit`, `format` or `outputFormat`, `quality`, `destination`) resizes or converts an image. With no format, a conversion writes WebP; a plain resize keeps the source format.
- `extractAudio` (`source`, optional `destination`) copies a video's audio track without re-encoding: AAC gives `.m4a`, Opus or Vorbis `.webm`. `ai/transcribe` does this by itself.
- `compress` (`keys` or `files`, one is required; optional `filename`, `destination`) zips several files into one archive. `files` also takes a list an earlier step returned: `files: '{{steps.pick.result.keys}}'`, or the `files` of a `file/list` step.
- One archive takes at most 1000 files and 100 MiB in total. Past either, or when one file of the list cannot be read, no archive is written and the step's `error` says why.
- Files that share a name are all kept: the second becomes `receipt (2).txt`. Folders are not written in the archive.
- `extractText` (`key` or `source`, one is required; optional `format`) extracts text from a document, for instance before **AI Extraction**.
- Refused, naming it: a number passed as text from code (`width: '800'`), or an `operation`, `fit` or format outside its list.
- There is no MP3 or WAV output. A video with no audio track, or an unsupported codec, fails the step.
- The storage rules and limits are those of **File Actions**.

## Prove it live

Add a shoot with a photo and a video: the run shows a WebP `thumbnail` 320 pixels wide, an `.m4a` audio file, and `shoot.zip` holding both.
