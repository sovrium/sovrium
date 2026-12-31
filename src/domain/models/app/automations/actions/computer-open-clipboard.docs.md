# Open & Clipboard

> Open a web page, an email draft, a document or a folder on the person's screen, or put text on the clipboard, from an automation.

Use when the person asks: "open the contract on my screen when it is signed", "copy the tracking number so I can paste it", "open a new email to the client with the quote".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: parcel-booked
    trigger: { type: manual, requiredRole: admin } # only the team starts it
    actions:
      - name: copyTracking
        type: computer
        operator: clipboard # output { copied: true, length }
        props: { text: '{{trigger.data.trackingNumber}}' }
      - name: showCarrier
        type: computer
        operator: open # output { opened: true }
        props: { url: 'https://tracking.example.com' }
```

## Constraints

- Both work only in the desktop app; on a server they fail `computer_unsupported`. Computer access must be on (see **Computer Actions**), or the step fails `computer_unavailable`.
- `open` takes a `url` (`http`, `https`, or `mailto` setting only `to`, `cc`, `bcc`, `subject` and `body`), or a `folder` with a `path` in it, never both, and answers `{ opened: true }`. Refused at validation: no target, a `folder` without `path`, another URL scheme.
- `open` opens documents only (PDF, office files, images, audio, video, text), never a program, a script or a file marked executable.
- Refused at validation: in an automation anyone may start (a public webhook or form), a template in `url`.
- `clipboard` puts the rendered `text` on the clipboard and answers `{ copied: true, length }`, the length in characters. Run history keeps the length only. Nothing reads the clipboard.
- Refused at validation: a `clipboard` with no `text`. `text` may read run data.
- The rendered clipboard text goes to the desktop app in one message of at most 65,536 bytes: about 65,000 plain characters, fewer with accented letters, other scripts, emoji, quotes or line breaks. Past it the step fails `text_too_large`, names that limit, and leaves the clipboard unchanged. The text is never cut.
- A file opened from a person's folder stays theirs, outside the app's export and erasure; what run history keeps of it, and for how long: **Computer Folders**.

## Prove it live

Run it from the console in the desktop app: the tracking number pastes anywhere, `copyTracking` shows `{ copied: true, length }`, and the carrier's page opens.
