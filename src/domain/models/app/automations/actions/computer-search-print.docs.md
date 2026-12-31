# Find & Print Files

> Find a file by name in a folder on the person's computer, and print a file to its default printer.

Use when the person asks: "find last month's statement in my Bank folder", "print the parcel label when an order is paid", "print two copies of the delivery note".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: print-statement
    trigger: { type: manual, requiredRole: admin } # only the team starts it
    actions:
      - name: findIt
        type: computer
        operator: search # names only; output { results, total, more, stoppedEarly }
        props: { folder: bank, query: 'statement {{trigger.data.month}}', fileTypes: [pdf] }
      - name: printIt
        type: computer
        operator: print # to the default printer; output { sent: true }
        props: { folder: bank, path: '{{steps.findIt.results.0.path}}', copies: 2 }
```

The folder names are bound by the person: **Computer Folders**.

## Constraints on search

- Finds files of a folder and its subfolders whose name holds every word of `query`, case and accents ignored, newest first: `{ results, total, more, stoppedEarly, stoppedBy? }`, each `{ path, name, size, modifiedAt }`. At most 50; `total` is the true count. Names only, never content.
- `query` is at most 200 characters as written, and may read run data even in an automation anyone may start.
- Never follows a link, and skips hidden files and folders (a name starting with one dot).
- A walk that reaches the engine's depth, entry or time bound returns what it found, with `stoppedEarly: true` and `stoppedBy` set to `depth`, `entries` or `time`.

## Constraints on print

- Prints a bucket file (`bucket`, `key`) or a folder file (`folder`, `path`), `copies` 1 to 20 (default 1), and answers `{ sent: true }` once queued.
- Takes a PDF, an image or plain text; anything else fails `file_type_refused` and nothing is queued. A hard-linked file fails `file_type_refused` too.
- A file over `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` (100 MB) fails `file_too_large`; nothing is printed.
- A computer with no default printer fails `computer_unsupported`; choose one in the system settings. Printing is macOS only for now.
- Refused at validation: a `print` with both documents, none, or `copies` outside 1 to 20; a bucket the app does not declare; in an automation anyone may start, any template in a `print` step.

## Prove it live

Run it from the console in the desktop app, with Bank granted: `findIt` shows its `results` and `total`, and the statement prints.
