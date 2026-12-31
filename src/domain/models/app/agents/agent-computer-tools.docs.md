# Agent Computer Tools

> Let an unattended agent list, read and file documents in the folders the person granted, behind guards.

Use when the person asks: "have the assistant file the new contracts every Monday", "let the agent read my invoices folder", "an agent that sorts my scans into client folders".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - { id: 1, name: contracts, fields: [{ id: 1, name: client, type: single-line-text }] }
agents:
  - name: contract-filer
    role: member
    systemPrompt: Each Monday, read the new contracts and file them by client.
    permissions: { type: agent, trigger: none } # only automations and its schedule run it
    tools:
      tables: [contracts]
      actions: [computer.list, computer.read, computer.move, record.create]
      computer: { folders: [contracts, contracts-filed] } # folder names, never paths
```

<!-- sovrium:options AgentComputerCapabilitiesSchema -->

`tools.computer.folders` names the folders the agent's `computer.*` tools may reach, bound like a step's folders (**Computer Files**). The model is offered each tool with those folder names, never a place on the machine.

## Constraints

- `computer.write`, `computer.move`, `computer.copy`, `computer.open` and `computer.clipboard` always wait for a person's approval, whatever `approval.mode` says. The agent carries on meanwhile; an approval runs that one call.
- A call naming a folder outside `tools.computer.folders` is refused as a tool error, unread. A path leaving its folder fails `path_refused`; an unbound folder answers `folder_not_bound`. The run goes on.
- Refused at start: a computer tool on an agent people other than admins can chat with. Set `permissions.trigger` to `[admin]`, or `none`.
- With `auth.passkeys.requireForAdmin` on, such an agent answers an admin only from a passkey session. To a password session or an API key it does not exist (`404`); she can still read and reject the calls it holds.
- `computer.search` finds files by name, at most 50 results with the true total; it never reads what they hold.
- Refused at start: `computer.read` or `computer.search` beside `email.send`, `http.request`, `browser.use`, `file.upload`, `auth.createUser` or `code.runTypescript` that does not wait. List that action in `approval.required`. Beside an MCP server, set `approval: { mode: all }`.
- A read hands the model at most 100,000 characters: past that, the start of the text, marked as cut.
- Run history keeps the folder, path, size, time and SHA-256 of each file read, never its text.
- With the family off, no computer tool is offered; without the desktop app, `computer.notify`, `computer.open` and `computer.clipboard` are not, and a call the model makes to one anyway answers as an unknown tool, never held. Each case, and each granted folder nobody bound, is warned about once at start.
- `tools.computer` without a computer tool, or a computer tool without `tools.computer`, is refused at validation.

## Prove it live

Run the automation that runs the agent: its run history lists `computer.read` with the file's folder, path and hash, and each move waits under the agent's approvals.
