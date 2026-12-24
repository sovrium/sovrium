# Computer Files

> Work with files in folders the person chose on the computer Sovrium runs on: list, read, write, move, copy, or bridge them with a bucket.

Use when the person asks: "save each signed quote into my Quotes folder", "file the bank statement from my Downloads into the app", "copy the export to my Accounting folder".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets: [{ name: statements }]
automations:
  - name: file-statement
    trigger: { type: manual, requiredRole: admin } # only the team starts it
    actions:
      - name: bringIn
        type: computer
        operator: import # output { key, filename, contentType, size }
        props:
          { folder: downloads, path: 'statement-{{trigger.data.month}}.pdf', bucket: statements }
      - name: keepCopy
        type: computer
        operator: copy # output { path, toFolder, to, size, sha256 }
        props:
          {
            folder: downloads,
            path: 'statement-{{trigger.data.month}}.pdf',
            toFolder: bank,
            to: 'statement-{{trigger.data.month}}.pdf',
          }
```

A step names a folder (`downloads`, `bank`), never where it is; the person binds each name to a real folder: **Computer Folders**.

## Constraints on operators

- `list`: one level of a folder (or `path`, a subfolder), in name order: `{ entries, total, more }`, each entry `{ name, path, kind, size, modifiedAt }`, kind `file`, `folder`, `link` or `other`. At most 500 entries; `total` is the true count.
- `read`: a UTF-8 text file: `{ path, size, modifiedAt, sha256, text }`. Any other file: use `import`.
- `write`: `content` as UTF-8 text, missing subfolders created: `{ path, size, sha256 }`.
- `move` and `copy`: `path` to `to`, in `toFolder` when given. Move answers `{ path, toFolder, to }`, copy adds `size` and `sha256`.
- `import`: a file of a folder into a declared bucket, at `key` or a new one: `{ key, filename, contentType, size }`.
- `export`: a bucket file into a folder: `{ path, size, sha256 }`.
- Finding a file by name and printing it: **Find & Print Files**.

## Constraints

- A file already at the target fails `file_exists` and is kept; `replace: true` replaces it. Nothing is ever deleted.
- A file over `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` (100 MB) fails `file_too_large`; nothing is written.
- A file that also has another name elsewhere on the disk (a hard link) is listed and found, but `read`, `copy`, `import` and `print` fail `file_type_refused`; `move` works. Put a plain copy in the folder instead.
- Written files are never executable. Run history keeps folder, path, size, time and SHA-256, never content.
- Refused at validation, in an automation anyone may start (a public webhook or form): a template in `path`, `to`, `key`, `folder` or `toFolder`. `content` may read run data.
- Refused at validation: `import` or `export` naming a bucket the app does not declare.
- A missing file fails `file_not_found`. Paths and links: **Computer Folders**.

## Prove it live

Run it from the console in the desktop app, with Downloads and Bank granted: `bringIn` shows the new `key`, and the statement is in the Bank folder.
