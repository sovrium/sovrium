# Let your AI edit a local project

> Turn writing on for an assistant connected to a local project folder: one variable, every change snapshotted first, and the limits on what it may write.

Use when the person asks: "let Claude change my config", "my assistant can read but not edit", "allow Cursor to write my app files".

## Operation

No operation ships for this yet: add the variable below to the client entry.

## Turn writing on

Add one variable to the block of **Connect your AI to a project**, then restart the client:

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

In Claude Code, pass it before the `--`:

```bash
claude mcp add sovrium --env MCP_CONFIG_WRITE=1 -- sovrium mcp --project ~/apps/crm
```

The assistant can now list, read and replace the files your config is made of. The version before each change is kept first: `sovrium history` lists them.

## Constraints

- The session must name the folder with `--project`. Otherwise it gets the reads only.
- Edits stay inside the folder, on `.yaml`, `.yml` and `.json` files: any of them, used by the app or not. Never a hidden file or folder, nor the data directory.
- A file you saved since the assistant read it is refused, so your own edit is not lost.
- An edit that does not decode as a valid config never reaches the disk.
- Dropping a column needs your explicit agreement.
- **Letting Your AI Edit the Config** lists every reason a write is refused.

## Prove it live

Ask the assistant to add a field to one table, then run `sovrium validate app.yaml`: the field is in the file and the config still validates.

## Next

- **Letting Your AI Edit the Config**: every write tool and refusal.
- **Validating a Config**: the same findings from the command line.
