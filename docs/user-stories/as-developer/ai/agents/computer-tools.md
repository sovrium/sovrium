# Agent Tools on the Computer

> **Feature Area**: AI Agents - Tool Scoping
> **Decisions**: DEC-1891 (who may hold these tools), DEC-1911 (an agent's MCP servers in read-then-send, validation by place), DEC-1920 (a desktop tool's hold is asserted where it is offered; a tool not offered is an unknown tool, never held); [ADR-115](../../../../architecture/decisions/115-computer-action-family.md) D6 (the agent guards), D2 (inert where the family is off)
> **Business owner's view**: [Let my assistant work on a folder](../../../as-business-owner/computer/assistant-works-on-folder.md)
> **Spec ids**: family `APP-AI-AGENT-COMPUTER-TOOLS`, numbered in row order (`-001` to `-019`, then the halves `-020` to `-023` and `-025` beside the rows they complete, `specs/ai/agents/computer-tools.spec.ts`; DEC-1914, DEC-1920).

## Overview

An agent can be given tools that act on [granted folders](../../automations/actions/computer/folders.md)
of the computer, the same operations as the `computer` steps, one tool per verb:

| Tool                 | Kind    | Does                                                                                             |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------ |
| `computer.list`      | reading | Lists one level of a granted folder                                                              |
| `computer.read`      | reading | Reads a text file, up to a text cap the engine picks                                             |
| `computer.search`    | reading | Finds files by name in a granted folder ([search](../../automations/actions/computer/search.md)) |
| `computer.notify`    | reading | Shows a notification (it changes nothing on the machine)                                         |
| `computer.write`     | writing | Writes a text file                                                                               |
| `computer.move`      | writing | Moves or renames a file                                                                          |
| `computer.copy`      | writing | Copies a file                                                                                    |
| `computer.open`      | writing | Opens a web address, an email or a document                                                      |
| `computer.clipboard` | writing | Puts text on the clipboard ([clipboard](../../automations/actions/computer/clipboard.md))        |

```yaml
agents:
  - name: contract-filer
    role: member
    permissions:
      type: agent
      trigger: [admin] # only the app's admins may chat with it; `none` would let only automations and its schedule run it
    systemPrompt: 'Each Monday, read the new contracts and file them by client.'
    tools:
      actions: [computer.list, computer.read, computer.move, record.create]
      tables: [contracts]
      computer:
        folders: [contracts, contracts-filed]
```

**The guards**, checked when the app starts (refusals) or when a tool is called:

1. **Who may hold them**: an agent no person can address
   (`permissions.trigger: none`), or one whose chat trigger is **admin-only**
   (`permissions.trigger: [admin]`). Never an agent a non-admin can chat with, and never an embedded
   agent (one placed on a page): the app refuses to start, naming the agent and the tool.
2. **An explicit grant**: `tools.computer.folders` lists the folders the agent may reach, and no
   other. A `computer.*` tool without `tools.computer`, or `tools.computer` without a `computer.*`
   tool, is refused, as `browser.use` and `tools.browser` are.
3. **Every writing tool waits for approval**, whatever the agent's `approval` says, in an admin's
   chat as in an unattended run: `computer.write`, `computer.move`, `computer.copy`,
   `computer.open` and `computer.clipboard`.
4. **Read-then-send is closed**: an agent holding `computer.read` or `computer.search` and an
   **outbound action** must list that action in `approval.required`, or the app refuses to start,
   naming both. The outbound actions are a closed list, those whose effect leaves the app towards a
   destination chosen when the tool is called: `email.send`, `http.request`, `browser.use`,
   `file.upload` (a bucket may be public), `auth.createUser` (it mails an invitation to an address
   the call chooses), and every tool of the agent's MCP servers. Not outbound: `record.*` and
   `state.*` (they stay in the app under its read rules), and `ai.generate`, `ai.classify` and
   `ai.extract` (the configured provider already receives what the agent reads). A unit test over
   every agent action holds the list, so a new outbound action cannot slip past by being new.
5. **Run history keeps metadata only** of what the agent read: folder, path, size, modification time
   and SHA-256, never the text.
6. **No bucket bridge**: `import` and `export` have no agent tool; an automation step does both,
   with literal props.

Where the family is off, the agent starts without these tools and with one warning; where a tool
needs the desktop app and there is none (`notify`, `open`, `clipboard`), it is not offered.

---

## US-AI-AGENTS-COMPUTER-TOOLS: Give an unattended agent tools on granted folders, behind guards

**As a** developer (or the AI building the app for its owner),
**I want to** let an agent list, read and file documents in folders the owner granted, with every change held for approval,
**so that** recurring paperwork (sorting contracts, summarising new statements) runs on its own and never changes a file nobody approved.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                         | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-COMPUTER-TOOLS-001 | An agent holding `computer.list` and `computer.read` with a granted folder lists it and reads a text file in it during a run                                                      | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-002 | The agent's `computer.read` of a path in a folder not in its `tools.computer.folders` is refused as a tool error, and nothing is read                                             | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-003 | A path leaving the folder fails `path_refused` as a tool error, and the agent's run carries on                                                                                    | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-004 | An agent that a non-admin can chat with (`permissions.trigger` neither `none` nor admin-only) and that holds a `computer.*` tool refuses to start, naming the agent and the tool  | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-005 | An agent placed on a page and holding a `computer.*` tool refuses to start, naming the agent and the tool                                                                         | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-006 | An agent with an admin-only chat trigger and a `computer.*` tool starts, and in an admin's chat its `computer.write`, `computer.move` and `computer.copy` calls wait for approval | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-020 | In the desktop app, in an admin's chat, `computer.clipboard` and `computer.open` calls wait for approval                                                                          | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-007 | A `computer.*` tool without `tools.computer`, or `tools.computer` without any `computer.*` tool, fails validation, saying where in the config and the rule                        | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-008 | A folder name in `tools.computer.folders` that breaks the folder-name rule fails validation, saying where in the config and naming it                                             | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-009 | A call to `computer.write`, `computer.move` or `computer.copy` waits for approval even when the agent's `approval.mode` approves everything                                       | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-021 | A `computer.clipboard` or `computer.open` call waits for approval even when the agent's `approval.mode` approves everything                                                       | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-010 | An approved `computer.move` moves the file; a rejected or expired one leaves the file where it was                                                                                | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-011 | An agent holding `computer.read` and `email.send`, without `email.send` in `approval.required`, refuses to start naming both                                                      | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-012 | The same agent with `email.send` in `approval.required` starts, and each email waits for approval                                                                                 | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-013 | The read-then-send rule covers `http.request`, `file.upload`, `browser.use`, `auth.createUser` and the agent's MCP tools as it covers `email.send`, and not `record.create`       | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-022 | The read-then-send rule covers an agent holding `computer.search` as it covers `computer.read`                                                                                    | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-014 | Run history of an agent's `computer.read` holds the folder, path, size, modification time and SHA-256, and none of the text                                                       | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-015 | A `computer.read` of a text longer than the engine's text cap returns the start of it and says it was cut                                                                         | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-016 | With the family off, the agent starts with one warning and is offered no `computer` tool                                                                                          | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-017 | With a folder of its grant not bound, the agent starts with one warning and the tools reach only its bound folders                                                                | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-018 | Without the desktop app and with the family on, `computer.notify` and `computer.open` are not offered, with one warning, and the file tools are                                   | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-023 | Without the desktop app, `computer.clipboard` is not offered either, with one warning, and `computer.search` is                                                                   | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-025 | Without the desktop app, a call the model makes to `computer.open` anyway is answered as an unknown tool, and nothing waits for approval                                          | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-026 | A computer tool call naming its folder as a list rather than as text (holding a bound folder the agent is not granted) is refused as a tool error, and nothing is read            | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-027 | An agent holding `computer.read` or `computer.search` and `code.runTypescript` refuses to start unless `code.runTypescript` is in `approval.required`, naming both                | ✅     |
| APP-AI-AGENT-COMPUTER-TOOLS-019 | The agent's tool list as the model sees it names each folder it may reach, never a path on the machine                                                                            | ✅     |

### Implementation References

- **Guards**: beside `src/domain/models/app/agents/agent-gate-validation.ts` (the `code.runTypescript` rule is the precedent for guard 1, opened here to admin-only chats; the person-held side effects for guard 3; the outbound classification table and its unit test beside it, guard 4).
- **Grant shape**: beside `tools.browser` (`src/domain/models/app/agents/tools.ts`).
- **Related**: [agent tool scoping](./tools.md), [agent approval](./approval.md).
