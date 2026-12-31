# AI Transcription

> Turn a stored audio recording, or a video's audio track, into text on the operator's speech endpoint, and keep the transcript on the record.

Use when the person asks: "transcribe each voice note", "write down what was said in the call recording", "keep a transcript of the meeting video".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: calls
    fields:
      [
        { id: 1, name: recording, type: single-attachment },
        { id: 2, name: transcript, type: long-text },
      ]
automations:
  - name: transcribe-call
    trigger: { type: record, table: calls, events: [create] }
    actions:
      - name: transcribe
        type: ai
        operator: transcribe
        props:
          source: '{{trigger.data.record.recording}}'
          language: fr
          prompt: 'Dupont, SIRET, devis' # a vocabulary hint
          quality: accurate # or fast
      - name: keep
        type: record
        operator: update
        props:
          table: calls
          id: '{{trigger.data.record.id}}'
          data: { transcript: '{{transcribe.text}}' }
```

## Constraints

- The output is `text`, `language`, `durationSeconds` and `model`, plus `segments` with `timestamps: true`.
- Keep the transcript with a `record/update` into a long-text field.
- `quality` picks `fast` or `accurate` (the default); `prompt` is a vocabulary hint.
- Refused: a step naming `model`. The operator maps tiers with `STT_MODEL_FAST`, `STT_MODEL_ACCURATE` and `STT_MODEL`.
- A file over `STT_MAX_FILE_BYTES`, a non-audio file, or a video without a usable audio track fails before anything is sent. A video is read up to 100 MiB.
- In a run started by hand, a recording she may not download reads `Resource not found`.
- A `5xx`, `408`, `429` or a timeout past `STT_TIMEOUT_MS` is retried under a `retry` policy; other refusals fail at once.

## Prove it live

Add a call with a short recording: its `transcript` field fills with the spoken text, and the run shows `durationSeconds`.
