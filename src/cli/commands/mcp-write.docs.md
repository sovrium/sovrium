# Letting Your AI Edit the Config

> Switch on four more `sovrium mcp` tools and the AI client you already use can read, replace and undo the files your config is made of: inside one folder, one whole file at a time, and never into an invalid config.

Set `MCP_CONFIG_WRITE=1` and name the project explicitly, with `--project` or `SOVRIUM_PROJECT_DIR`. Four tools then let your AI client change the config files. It is off by default.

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

| Tool                 | Arguments                                                        | Returns                                                            |
| -------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------ |
| `_config_list_files` | none                                                             | `{ files: [{ path, sha256, bytes }] }`, each path project-relative |
| `_config_read_file`  | `path`                                                           | `{ path, content, sha256 }`: the bytes, verbatim                   |
| `_config_write_file` | `path`, `content`, `expectedSha`, `acknowledgeDataLoss` optional | `{ path, sha256, snapshot, reloadHint, notices }`                  |
| `_config_undo`       | none                                                             | `{ snapshot, files }`: which snapshot, and what it changed         |

`content` replaces the whole file, so comments, key order and blank lines survive. Read before you write: `expectedSha` must match the file. Both writers are marked destructive, so a client that confirms destructive tools will ask you.

A write puts bytes on disk; it makes nothing live. Only an instance watching the file takes it on save: `sovrium dev`, or `sovrium start --watch` (**The Dev Session**). `_config_status` tells you whether it did. Calls are answered one at a time, in order.

`notices` lists what `sovrium validate` would warn about in the config as written, such as a deprecated key or a default that names no date. A warning never stops a write. The list is empty when there is nothing to say.

:::details When the write tools do not appear

- **The project was not named.** A session that fell back to the working directory gets the read tools only, and says so on stderr.
- **On a deployed app.** The write tools are stdio-only, never served over HTTP. The instance boots normally and warns that the variable does nothing there.

:::

:::details What a write is refused for

Each refusal names what it refused, and nothing is written.

- **Outside the project.** The path, and every folder link on the way, must land inside the project directory.
- **Not a config file.** Only `.yaml`, `.yml` and `.json`, never a symlink.
- **A protected location**: `.env` and its variants, `.git/`, `.claude/`, the data directory, the template marker.
- **A stale `expectedSha`.** Something saved over the file since you read it. Re-read it, then write again.
- **It would not decode.** The whole app is decoded with the new file in place. The findings come back in `_config_validate`'s terms.
- **A new `$ref` leading out of the project.**
- **The live database would reject it.** Where a server is running, the change goes through the planner `sovrium migrate --dry-run` uses.
- **It drops data.** A candidate adding `allowDestructive: true` needs `acknowledgeDataLoss: true` beside it. The tool never sets either for you.
- **It would renumber a table.** An omitted field `id` is the field's position, so inserting above it re-points data. Write every id of that table explicitly first.

:::

## Going back

Each accepted write first saves the previous state to the history in **Undo and Reset**, unless the newest entry already holds those bytes. `_config_undo` restores the most recent snapshot that differs from the disk and lists the files it changed. With nothing different, it refuses.

Undo restores the file, not the running app's data. Reverting an added field is a column drop, so a watching server refuses that reload without `allowDestructive`, keeps serving, and keeps your rows.

:::details When undo refuses, or a file is left cut short

- **A snapshot holding a link, a destination reached through a link, or an unreadable snapshot copy.** The file is named. Undo never deletes a project file.
- **A file another account owns** is refused by undo and by the write tool. Both keep the permissions of the file they replace.
- **A disk that fills during an in-place write** of a file mounted on its own can leave it cut short. Restore the version the command named, or call undo.

:::

The read tools and how to point a client at the server are in **Your Config over MCP**.
