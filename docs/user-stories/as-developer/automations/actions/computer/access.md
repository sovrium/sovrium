# The `computer` Family: Where It Works, and How It Fails

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891; [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D1 (switch-on), D2 (failure codes), D3 (who executes what), D4 (the desktop channel)
> **Business owner's view**: [Turn computer access off](../../../../as-business-owner/computer/switch-off.md)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-ACCESS`, numbered in row order (`-001` to `-020`); a row marked `—` is held by a gate or a desktop test, named in its row.

## Overview

The `computer` family acts on the machine Sovrium runs on: a notification on the screen, the
machine kept awake, files in folders the person granted, a document opened, a file printed. It is
**on in the desktop app and off everywhere else**, unless the operator says otherwise. No key in the
config turns it on: a config cannot grant itself reach over the machine it runs on.

The same config must start on a person's laptop and on a server. So whether the family can act is
decided **when a step runs**, never when the app starts: a config that uses it always starts, and a
step that cannot act fails with a code that says why.

| Variable                                | Meaning                                                                                                                                                                                                | Default                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `SOVRIUM_COMPUTER_ACCESS`               | `on` or `off`, any letter case; blank counts as unset                                                                                                                                                  | `on` in the desktop app, `off` everywhere else |
| `SOVRIUM_COMPUTER_FOLDER_<NAME>`        | Server only: where a folder name points ([folders](./folders.md))                                                                                                                                      | unset                                          |
| `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS`    | The longest one run may keep the machine awake ([keepAwake](./keep-awake.md))                                                                                                                          | 4 hours                                        |
| `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` | Existing: the most one file read, written, copied, imported or exported may weigh ([files](./files.md))                                                                                                | its current default                            |
| `SOVRIUM_AUTOMATION_DISABLED_ACTIONS`   | Existing: `computer` bans the whole family, `computer.<operator>` one operator, the group `computer.files` everything that reaches a folder's content; an app that uses a banned kind refuses to start | none                                           |

### Who does the work

| Operator                                                                                                                    | Done by         | Without the desktop app (family on)                    |
| --------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------ |
| `notify`, `open`, `clipboard`                                                                                               | the desktop app | fails `computer_unsupported` (no engine-side fallback) |
| `keepAwake`, `list`, `read`, `write`, `move`, `copy`, `import`, `export`, `search`, `print`, `status`, the `folder` trigger | the engine      | works, where the operating system has an adapter       |

Each verb is its own operator, and the same word names the step (`computer/read`), the agent tool
(`computer.read`) and the ban entry (`computer.read`). `computer.files` is a ban group, never an
operator: it covers `list`, `read`, `write`, `move`, `copy`, `import`, `export` and `search`, their
agent tools, and the `folder` trigger.

### Not offered

A free shell command, screen and keyboard control and screenshots, reading the clipboard, and a
local MCP server that Sovrium launches are not offered: none is built by this family, none arrives
as one of its operators, and each needs a decision of its own first.

### The failure codes

A failed step's message **starts with its code** and never shows an absolute path: it names the
folder and the path inside it.

| Code                         | When                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `computer_unavailable`       | The family is off, or the desktop app did not answer in time                                          |
| `computer_unsupported`       | The operation needs the desktop app and there is none, or this operating system has no adapter for it |
| `computer_permission_denied` | The operating system or the person refused (notifications off, a privacy prompt declined)             |
| `computer_rate_limited`      | Too many notifications from this app in a short time                                                  |
| `folder_not_bound`           | The folder name points nowhere on this machine                                                        |
| `folder_unavailable`         | The folder name points at a place that is not there now (an unplugged drive)                          |
| `path_refused`               | The path leaves the folder, or is not a plain relative path                                           |
| `file_too_large`             | The file is over the transfer limit                                                                   |
| `file_type_refused`          | The target is a link, a device or another special file, or a type `open` or `print` refuses           |
| `file_exists`                | A write, move, copy or export onto a file that is there, without `replace: true`                      |
| `file_not_found`             | The file the step names is not there                                                                  |
| `text_too_large`             | A rendered text is over a cap the family refuses rather than cuts (the clipboard text)                |

The list is closed: twelve codes. A failure of the family that fits none of them is a defect, never
a thirteenth code.

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-ACCESS: Use the computer family where it can act, and know why where it cannot

**As a** developer (or the AI building the app for its owner),
**I want to** write `computer` steps once, and have them act in the desktop app and fail with a clear code anywhere they cannot,
**so that** the same config runs on the owner's laptop and on a server, and nobody has to guess why a step did nothing.

**Status**: `[~]` Partial

### Configuration

```yaml
automations:
  - name: big-order-alert
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: tellOwner
        type: computer
        operator: notify
        props:
          title: 'New order: {{trigger.data.record.total}} EUR'
          body: '{{trigger.data.record.customer}} just ordered.'
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                               | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-001 | An app whose automations use `computer` steps starts with the family off, and each such step fails `computer_unavailable` when it runs, the run recording the code                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-002 | Started by the desktop app with no `SOVRIUM_COMPUTER_ACCESS`, the family is on                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-003 | Started by the desktop app with `SOVRIUM_COMPUTER_ACCESS=off`, the family is off and a `computer` step fails `computer_unavailable`                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-004 | Started without the desktop app and with `SOVRIUM_COMPUTER_ACCESS=on`, a `keepAwake` step acts, and a `notify` step fails `computer_unsupported`; the file operators act and `open` and `clipboard` fail the same way                                                                   | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-005 | `SOVRIUM_COMPUTER_ACCESS` set to a value other than `on`, `off` or blank refuses to start, naming the variable and the values it accepts; `ON` and `Off` are accepted                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-006 | No key of the app's configuration turns the family on: a config that tries fails validation naming the unknown key                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-007 | With `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=computer`, an app holding any `computer` step refuses to start, naming the automation                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-017 | With `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=computer`, an app holding a `folder` trigger refuses to start, naming the automation                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-018 | With `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=computer`, an app holding a `tools.computer` grant refuses to start, naming the agent                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-008 | With `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=computer.notify`, an app holding a `notify` step refuses to start, and an app holding only `keepAwake` steps starts                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-016 | With `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=computer.files`, an app holding a file step refuses to start, naming the automation and the group, and an app holding only `notify` steps starts                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-019 | With `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=computer.files`, an app holding a `folder` trigger refuses to start, naming the automation and the group, and an app holding only `notify` steps starts                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-020 | With `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=computer.files`, an agent holding a file tool refuses to start, naming it and the tool; with `computer.read` banned, an agent holding `computer.read` refuses to start; an agent holding only `computer.notify` starts under `computer.files` | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-009 | In the desktop app, when the desktop app has not said hello within 2 seconds of the first `computer` step, that step fails `computer_unavailable` saying the desktop app did not answer                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-010 | A request the desktop app does not answer within 10 seconds fails `computer_unavailable`, is not sent again, and a step with `retry` is retried as its `retry` says                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-011 | An operation the desktop app does not list as one it performs fails `computer_unsupported`                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-012 | A message on the desktop channel that does not carry the key the desktop app gave at hello is never acted on, in either direction, and the engine logs one protocol warning                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-013 | Started by the desktop app, the engine writes every log line to its error stream, so its output stream carries desktop messages only, and no log line the desktop showed before is lost                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-014 | When the desktop app goes away, an in-flight request fails `computer_unavailable` and the engine stops                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-ACCESS-015 | Every failure message of the family starts with its code and contains no absolute path                                                                                                                                                                                                  | ✅     |
| —                                         | A `computer` step can be added to an app by an AI edit with no consent card, and the app's validation still applies every refusal this family defines (held by the typed edit operations' own specs once an operation adds an automation step)                                          | [ ]    |
| —                                         | The configuration's schema documents every `computer` operator and the manual's page lists each failure code with what to do about it (the schema half is held by the Doc Annotation Census gate; the page ships in the GREEN commit)                                                   | [ ]    |

### Implementation References

- **Precedent**: the `browser` family's switch and refusal codes (`src/domain/models/process-env/browser.ts`, `src/application/ports/services/browser-driver.ts`); the operator ban (`src/domain/models/process-env/automation-disabled-actions.ts`).
- **Harness**: a spec starts the engine with the desktop marker and plays the desktop app on its stdio (ADR-115 D8).
- **Related**: [notify](./notify.md), [keepAwake](./keep-awake.md), [folders](./folders.md), [files](./files.md), [open](./open.md), [the `folder` trigger](../../triggers/folder.md), [agent tools](../../../ai/agents/computer-tools.md).
