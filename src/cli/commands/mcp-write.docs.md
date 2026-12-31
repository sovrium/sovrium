# Letting Your AI Edit the Config

> Switch on three more `sovrium mcp` tools and the AI client you already use can list, read and replace the files your config is made of: inside one folder, one whole file at a time, and never into an invalid config.

Use when the person asks: "let Claude change my app", "my AI can read the config but not edit it", "the write tools do not show up", "why didn't my app change after the AI saved?".

## Operation

Set `MCP_CONFIG_WRITE=1` and name the project explicitly, with `--project` or `SOVRIUM_PROJECT_DIR`. It is off by default. The same switch adds the edit operations, which change the app in business words through these same guards: **Changing the App in Business Terms**. Switch it on only for a folder where this is acceptable: the whole-file tools can read and change every YAML or JSON file of the project outside a protected location, used by the app or not, such as `package.json` or `docker-compose.yml`, which other programs run.

## Config

```json
{
  "mcpServers": {
    "sovrium": {
      "command": "sovrium",
      "args": ["mcp", "--project", "/Users/me/apps/crm"],
      "env": { "MCP_CONFIG_WRITE": "1" }
    }
  }
}
```

## Constraints on the three tools

- `_config_list_files`, `offset` optional: `{ files: [{ path, sha256, bytes, readOnly }] }`, paths project-relative, in parts of at most 4,096 bytes: follow `partial.next`. `readOnly` marks a file from a shared folder.
- `_config_read_file`, `path`: `{ path, content, sha256 }`, the bytes verbatim. A file over 4,096 bytes comes in parts of whole lines, each with the whole file's `sha256`: call again with `partial.next` and join the parts in order. A write of a file this session read only in part is refused.
- `_config_write_file`, `path`, `content`, `expectedSha`, `acknowledgeDataLoss` optional: `{ path, sha256, graphHash, snapshot, reloadHint, notices, placement? }`. `content` replaces the whole file, so comments, key order and blank lines survive. Read before you write: `expectedSha` must match the file. A refusal with more findings than fit one answer carries the first ones and `partial.total`: fix these and send the file again. Why a write is refused: **Config Write Refusals**.
- No tool undoes a write: correct a wrong one with another. From a terminal, `sovrium history restore` puts an earlier version of the files back (**Config History and Reset**).
- The writer is marked destructive, so a client that confirms destructive tools will ask you.
- `placement` comes with a write that adds a part inside the file, such as a second table in `app.yaml`: `{ note, parts: [{ part, file }] }` names the file each new part belongs in, `config/tables/rooms.yaml`. The file stays as it was sent; nothing is moved or refused.
- `graphHash` is the version of the config files after the write. The reload that read the write carries that value in `lastReload.graphHash` (`_config_status`), and its `outcome` is the verdict on it. Another value belongs to an earlier or a later save. A server of 0.52.0 or older carries none.
- `notices` lists what `sovrium validate` would warn about in the config as written, such as a deprecated key or a default that names no date. A warning never stops a write; the list is empty when there is nothing to say.

## Constraints

- A write puts bytes on disk; it makes nothing live. Only an instance watching the file takes it on save: `sovrium dev`, or `sovrium start --watch` (**The Dev Session**). `_config_status` tells you whether it did. Calls are answered one at a time, in order.
- The whole-file tools leave the default list in the next release, which lists the edit operations alone: `MCP_CONFIG_WRITE=1` says so on the server's error stream. Set `MCP_CONFIG_WRITE=files` to keep them listed beside the operations, now and after. The desktop's forms (`sovrium mcp --apps`) never list them.
- Every form lists each operation compactly: its name, its description, its arguments' names, and which are required, so the desktop's list stays within 4,096 bytes and the list with the whole-file tools within 8,192. `sovrium op --list` prints each operation's full argument schema, and every call is checked against it.
- The write tools do not appear when the project was not named: a session that fell back to the working directory gets the read tools only, and says so on stderr.
- On a deployed app the write tools are stdio-only, never served over HTTP; the instance boots normally and warns that the variable does nothing there.
- Without `MCP_CONFIG_WRITE=1`, a call to a write tool answers `not-allowed-here`.

## Prove it live

The server's stderr prints `[mcp] config write tools ENABLED (MCP_CONFIG_WRITE=1).`, and `tools/list` holds `<app>_config_write_file` beside the read tools.
