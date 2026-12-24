# AI Chat Attachments and Voice

> Let a reader send files with a question to an `ai-chat`, and dictate a question with a hold-to-talk microphone.

Use when the person asks: "let clients send a PDF to the assistant", "the assistant should read the photos I send", "let me talk to the assistant instead of typing", "how big can the files be".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets:
  - name: chat-uploads # the bucket must be declared
auth: { strategies: [{ type: emailAndPassword }] } # agents need sign-in
agents:
  - name: quote-agent
    role: member # an auth role the agent acts as
    systemPrompt: Prepare quotes from the documents clients send.
pages:
  - name: assistant
    path: /assistant
    components:
      - type: ai-chat
        id: assistant-chat # required for attachments
        agent: quote-agent
        attachments:
          bucket: chat-uploads
          accept: [application/pdf, text/csv]
          maxSizeMb: 10
        voiceInput: { mode: draft, language: fr } # draft puts the text in the box; send sends it
```

## Constraints on attachments

- Give the chat an `id` and an `attachments` block. Each file uploads at once to the bucket named, which `buckets` must declare.
- By default a chat takes PDF, Word (`.docx`), CSV, Markdown and plain text, up to 10 MB.
- A file of a type the chat does not accept, or over `maxSizeMb`, is refused; its chip says why. The type is read from the content, not the name.
- To take pictures, add `image/png` or `image/*` to `accept`, and the operator sets `AI_VISION=1`. Without it, a question with a picture is refused and the chat says the assistant cannot read images.
- `allowAttachments` alone lets a reader pick files that are shown but never sent. Use `attachments` to send them.
- A file sent once stays readable for the rest of the conversation. Only its uploader can open it again. It is deleted with its conversation or the account, and included in the account's data export.

## Constraints on voice input

- `voiceInput` adds a hold-to-talk microphone. The operator's speech-to-text endpoint (`STT_*`) transcribes the recording, which is never stored.
- `voiceInput` is read beside `type` only, never in `props`.
- `maxDurationSeconds` caps a recording between 1 and 300 seconds (300 by default). A recording over 25 MB is refused.

## Prove it live

On `/assistant`, attach a PDF and send a question: its chip shows it sent and the answer draws on it. A `.zip` is refused, its chip saying why.
