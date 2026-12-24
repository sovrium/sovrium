# Undoing a Config Write

> `_config_undo` puts back the config as it was before the last accepted write, and the values a write acknowledged as a data loss dropped, within stated limits.

Use when the person asks: "undo what the AI just did", "put my app back as it was", "I lost a column, can I get it back?", "why won't undo work?".

## Operation

Call `<app>_config_undo` over `sovrium mcp` with `MCP_CONFIG_WRITE=1`. It answers `{ snapshot, files, restoredRecords? }`: which snapshot, what it changed, and how many records got values back.

```json
{
  "jsonrpc": "2.0",
  "id": 9,
  "method": "tools/call",
  "params": { "name": "crm_config_undo", "arguments": {} }
}
```

## Config

No config: each accepted write first saves the previous state to the history in **Undo and Reset**, unless the newest entry already holds those bytes. The edit operations share it.

## Constraints

- It restores the most recent snapshot that differs from the disk and lists the files it changed. With nothing different, it refuses.
- The snapshot meets every check a write does first, the hold on opening records to anyone included. Each file is judged by the file it opens, and a snapshot that holds or points at a protected location is refused.
- Before a write acknowledged as a data loss removes details from a kind of thing, their values are copied beside the snapshot, up to 100,000 records per kind of thing.
- Undoing that write puts the details back; once the running app has taken the file, each copied value goes back into its record where the detail is still empty. A value entered since is never overwritten.
- Not brought back: records deleted since, details whose kind of thing was removed whole, and values of a write not acknowledged as a loss.
- With no app running, or one that does not take the restored file, undo restores the file alone and answers `restoredRecords: 0`; the copy stays beside its snapshot and is removed with it.
- While an app runs, an undo that removes a field added since goes through when no record holds a value in it, and the running app drops the empty column. When records hold values in it, the undo is refused and nothing is written: the app's database would drop a column that holds values.

## Constraints on refusals and cut files

- Refused: a snapshot holding a link, a destination reached through a link, or an unreadable snapshot copy. The file is named. Undo never deletes a project file.
- Refused: a file another account owns, by undo and by the write tool. Both keep the permissions of the file they replace.
- A disk that fills during an in-place write of a file mounted on its own can leave it cut short. Restore the version the command named, or call undo.

## Prove it live

After one accepted write, `_config_undo` answers the snapshot it restored and lists the file; `_config_read_file` shows the earlier bytes.
