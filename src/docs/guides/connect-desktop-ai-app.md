# Connect your AI from the Sovrium app

> The Sovrium app's Connect your AI screen: the client snippet with your project's path filled in, and a button that writes Claude Desktop's entry for you.

Use when the person asks: "connect Claude Desktop from the Sovrium app", "where is the snippet for my project", "the Connect Claude Desktop button did nothing".

## Operation

No operation ships for this yet: use the screen, or add the client entry below by hand.

## The snippet

The **Connect your AI** screen shows the client entry with your project's path filled in, and a copy button. The server is named after the project (`sovrium-crm`, then `sovrium-crm-2` if taken):

```json
{
  "mcpServers": {
    "sovrium-crm": {
      "command": "sovrium",
      "args": ["mcp", "--project", "/Users/me/apps/crm"]
    }
  }
}
```

Its **Let my AI edit** switch adds the variable that turns writing on (see **Let your AI edit a local project**); copy the snippet again after changing it.

## Connect Claude Desktop

**Connect Claude Desktop** writes the entry into Claude Desktop's file for you, after showing the change and asking you to confirm. Restart Claude Desktop afterwards.

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

## Constraints

- Only its own entry changes. Other servers and settings keep their values and their place; the indentation may change. Other servers' keys are never shown or sent anywhere.
- A backup comes first, as `claude_desktop_config.json.sovrium-backup-<time>`. If it cannot be written, nothing is. The five most recent are kept.
- A file that is not valid JSON is left alone. The app shows the block to add by hand.
- A file that changed while you looked is not written. You confirm the new version.
- On Linux, the button appears only when `~/.config/Claude/` exists.
- **Let my AI edit** cannot be turned on for an `app.ts` project. An `app.json` project's snippet also sets `SOVRIUM_CONFIG_FILE`.

## Prove it live

After the restart, ask Claude Desktop what tables your app declares. It names them from your config.

## Next

- **Connect your AI to a project**: the same entry, from any client.
- **The Sovrium App**: the window, and where a project lives.
