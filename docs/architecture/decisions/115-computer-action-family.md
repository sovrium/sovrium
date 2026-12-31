# ADR 115: The `computer` Family — Typed Operations on the Person's Own Machine

**Status**: Accepted. Every item under [Measured](#measured-on-2026-12-17) is a measurement.
**Date**: 2026-12-17
**Decision Makers**: Founder, `repo-toolchain-architect`
**Related**: [ADR-043](./043-browser-automation.md) (browser automation: the env switch, the desktop marker and the typed refusals this ADR copies) · [ADR-036](./036-desktop-app-local-development-environment.md) (the desktop app supervises the engine as a sidecar) · [ADR-092](./092-desktop-ai-chat-editor.md) (the desktop AI chat editor; D2's stdio builder, D7's stdin token) · [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) (the schema declares the business, the engine owns the mechanics, operator tuning is an env var) · [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) (D1: operator-side compute is never gated) · [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) (no config-mutation transport over HTTP) · [ADR-022](./022-admin-dashboard-operational-data-console.md) (the read-only operational console) · [ADR-050](./050-code-steps-run-off-the-event-loop.md) (code steps in workers)

> **How paths are written here.** A path starting with `src/` or `scripts/` exists today. A
> planned file is written without that prefix, or inside a fenced tree, and does not exist until
> its step (D9) lands.

---

## Context

Sovrium has no automation step that acts on the computer it runs on. The only way today is an
operator workaround: run an SSH server on your own Mac, list `localhost` in
`SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`, then use `ssh/command`. The founder wants a supported
feature in the spirit of what an assistant does on a person's machine.

`product-specs-architect` reviewed it twice (2026-12-16, review only). The founder ruled the same
day:

- The family is named **`computer`**.
- **Scope, in ranked order**: notify, keepAwake, files (list, read, write, move, copy, and import
  and export with the app's buckets), the `folder` trigger, open, agent tools (read first, then
  write), search, print, clipboard write, status.
- **No consent card** for an AI edit that adds a `computer` step; ADR-092 is not amended. The
  fences are the folder grant, the family's limits and the agent guards.
- A Shortcuts or Power Automate Desktop bridge is not in this programme.

On 2026-12-17, after the stories, the founder ruled on the three questions this ADR had left him:
an agent with an admin-only chat trigger may hold `computer` tools (D6 guard 1); the items of D10
are deferred ("later"), not refused for good; and notify, open and clipboard write fail
`computer_unsupported` on a machine without the desktop app (D3). The ADR stayed Proposed until he
signed it, on 2026-12-18.

Five facts bound the design before any option is weighed. Each was read in the code on
2026-12-17:

1. **The served page has no access to the desktop app, on purpose.** The desktop's only
   capability file (`desktop/src-tauri/capabilities/default.json`) has no `remote` block, so the
   page the engine serves at `http://127.0.0.1:<port>` gets zero IPC permissions. This ADR keeps
   that: nothing here lets a page reach the shell.
2. **The engine is a child of the shell, with its stdio held by the shell.**
   `desktop/src-tauri/src/sidecar.rs` spawns it through `tauri_plugin_shell`'s `sidecar()`,
   pumps its stdout and stderr into the shell's log ring buffer (`CommandEvent::Stdout`,
   `CommandEvent::Stderr`), and keeps its stdin open: `CommandChild` exposes `write`, and on
   Windows the stop path closes stdin, which `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1` turns into a clean
   exit (`src/infrastructure/server/lifecycle.ts`). The shell sets `SOVRIUM_INSTALL_METHOD=desktop`
   on the engine.
3. **The engine's stdout is a log stream today.** `src/infrastructure/logging/log-format.ts` routes
   `log`, `info` and `debug` to stdout and `warn` and `error` to stderr.
4. **Several apps are open at once, one window each** (ADR-092 A1): one serving engine per open
   app, each with its own data folder, its own port and its own stdio.
5. **The shell is signed but not sandboxed.** `desktop/src-tauri/shell.entitlements.plist` is
   empty and holds no `com.apple.security.app-sandbox` key, and the engine sidecar carries only
   `allow-jit` (`desktop/src-tauri/entitlements.plist`). A folder chosen in a picker is therefore
   a plain path both processes can open, subject to the OS privacy prompts (measured with the folder grants).

---

## Decisions

### D1 — Switching on: on in the desktop app, off elsewhere unless the operator says so

| Variable                                | Meaning                                                                                                     | Default                                                                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `SOVRIUM_COMPUTER_ACCESS`               | `on` \| `off`, any letter case                                                                              | `on` when `SOVRIUM_INSTALL_METHOD=desktop`; `off` everywhere else                  |
| `SOVRIUM_COMPUTER_FOLDER_<NAME>`        | Server only: the absolute path a folder name is bound to (D5). `<NAME>` is the name upper-cased, `-` as `_` | unset (the name is unbound)                                                        |
| `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS`    | The longest a run may hold the machine awake (D3)                                                           | `14400000` (4 hours)                                                               |
| `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` | **Existing**, reused: the ceiling on one file read, written, copied, imported or exported (D5)              | its current default (`src/domain/models/process-env/automation-transfer-bytes.ts`) |

- **The desktop marker is `SOVRIUM_INSTALL_METHOD=desktop` and nothing else**, as in ADR-043 D1:
  the existing `isDesktopEnv` in `src/domain/models/process-env/browser.ts` is the one reader.
- **`off` is honoured in the desktop app.** It is how a person (through a desktop setting the shell
  turns into the variable) or an operator switches the family off on a machine that would have it
  on.
- **The person's switch is per app.** Each open app has its own engine, its own config and its
  own folder grants (D5), and the person may trust one app's automations and not another's, so the
  switch sits beside that app's grants, in the same store, keyed the same way. The shell passes
  `SOVRIUM_COMPUTER_ACCESS=off` when it spawns that app's engine, and restarts that one engine when
  the person flips the switch (the window reloads; durable runs resume). No frame of D4 carries
  the switch: the variable stays its one reader. "Off for every app" is the switch flipped in each,
  which the settings screen may offer as one gesture (`product-surface-pilot`'s); it is never a
  second mechanism.
- **A value other than `on`, `off` or empty refuses to start**, naming the variable: a typo never
  silently decides. A blank value counts as unset.
- **No schema key enables the family** (ADR-069 D3, C1). A config cannot grant itself reach over
  the machine it runs on; the precedent is `SOVRIUM_HOST_ACTIONS`
  (`src/domain/models/process-env/host-actions.ts`).
- **It is free** (ADR-020 D1): it runs on the person's or operator's own machine.
- The family reads its env through one process-env model, `computer.ts`, beside `browser.ts`.

### D2 — Fail cleanly: a config that uses the family starts everywhere

The same config must boot on the desktop and on a server. So availability is decided **at use**,
never at validation or boot. This is the opposite of `instance/*`, whose app refuses to boot while
`SOVRIUM_HOST_ACTIONS` is off: `instance/*` describes a server's role, while a `computer` step
describes something a person does on their machine, and the config that holds it is also the
config that gets deployed.

| Situation                                                                                                  | A `computer` step                                                                          | The `folder` trigger                                      | Agent tools                                        |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------- | -------------------------------------------------- |
| Family off (`SOVRIUM_COMPUTER_ACCESS` resolves to `off`)                                                   | fails `computer_unavailable`                                                               | inert, one warning at boot                                | the agent starts without them, one warning at boot |
| Family on, operation needs the desktop app and the engine runs without the desktop marker (D3)             | fails `computer_unsupported`                                                               | n/a                                                       | the tool is not offered, one warning at boot       |
| Family on, desktop marker set, but no `hello` within 2 s or no reply within 10 s (D4)                      | fails `computer_unavailable` ("the desktop app did not answer")                            | n/a                                                       | the call fails with the same code                  |
| Family on, no measured adapter for this OS (D3)                                                            | fails `computer_unsupported`, naming the OS                                                | n/a (watching works on every OS, D7)                      | the tool is not offered, one warning at boot       |
| Family on, the OS or the person refused (notification permission off, a privacy prompt declined, `EACCES`) | fails `computer_permission_denied`, saying which permission and where the person grants it | the folder is skipped with a warning until access returns | the call fails with the same code                  |
| Family on, the OS's own permission request fails with an error: no prompt shown, nothing refused           | fails `computer_unsupported`, quoting the OS's reason and saying to reinstall the app      | n/a                                                       | the call fails with the same code                  |
| Folder name unbound (D5)                                                                                   | fails `folder_not_bound`, naming the folder                                                | inert for that folder, warning                            | the tool for that folder is absent, warning        |
| Folder bound but its path is missing or not a directory now (unmounted drive)                              | fails `folder_unavailable`                                                                 | paused for that folder, warning, resumes when it returns  | the call fails with the same code                  |

- **The codes are a closed list** (the ADR-043 D10 pattern, `src/application/ports/services/browser-driver.ts`):
  `computer_unavailable`, `computer_unsupported`, `computer_permission_denied`,
  `computer_rate_limited`, `folder_not_bound`, `folder_unavailable`, `path_refused`,
  `file_too_large`, `file_type_refused`, `file_exists`, `file_not_found`, `text_too_large`.
  Twelve codes, and the list is closed: a failure of the family that fits none of them is a
  defect, never a thirteenth code made up at the call site.
  - `file_exists`: a `write`, `move`, `copy` or `export` onto a file that is there, without
    `replace: true`. `file_not_found`: the file a step names as its source is not there. Both
    were "the ordinary step failures the schema names" in the first draft; a weak model reads a
    code more reliably than prose, and a spec asserts a code, so they are codes.
  - `text_too_large`: a rendered text over a cap the family refuses rather than cuts (the
    clipboard text, D6). Not `file_too_large`: nothing there is a file, and the code is what the
    person and the model read first.
  - **A message starts with its code** and never contains an absolute path: it names the folder
    and the path relative to it.
- **A warning is the existing boot-warning channel**, the one an agent naming an undeclared MCP
  server uses (`src/domain/models/app/agents/mcp.ts`). Never a boot refusal.
- **`SOVRIUM_AUTOMATION_DISABLED_ACTIONS` is different, and stays loud.** It accepts `computer`
  (the whole family), `computer.<operator>` like any other kind
  (`src/domain/models/process-env/automation-disabled-actions.ts`), and one **group**,
  `computer.files`. An app declaring a disabled kind refuses to start, as for every other kind: a
  disabled kind is an operator's ban, while `off` is the absence of a capability.
  - `computer` covers every step of the family, the `folder` trigger and every `tools.computer`
    grant.
  - `computer.<operator>` covers the step and the agent tool of that one name (D2a):
    `computer.read` bans the `computer/read` step and the `computer.read` tool.
  - `computer.files` covers everything that reaches a folder's content: the operators `list`,
    `read`, `write`, `move`, `copy`, `import`, `export` and `search`, their agent tools, and the
    `folder` trigger. It is the one group name, and it names no operator (`files` is not an
    operator, D2a), so it cannot be confused with one. The parser learns groups as a closed map
    beside the known kinds; an unknown group is refused like an unknown kind.

### D2a — One name per verb, everywhere

The first draft had one `files` operator with the verb inside (`do: read`), while agent tools need
one name per verb so that a read-only grant is a list of reads. Two vocabularies for one family is
one too many for the design target, the weakest model that writes the config: it must learn that
`do` exists, that the props depend on `do`, and that the tool for `do: read` is spelled
differently. Validation is worse too: a nested discriminant gives a schema error at the union, not
at the prop the model got wrong.

**So every verb is one operator, and the same word names the step, the agent tool and the ban
entry:**

| Operator    | Step                 | Agent tool           | Ban entry            | Group            |
| ----------- | -------------------- | -------------------- | -------------------- | ---------------- |
| `notify`    | `computer/notify`    | `computer.notify`    | `computer.notify`    |                  |
| `keepAwake` | `computer/keepAwake` | none                 | `computer.keepAwake` |                  |
| `list`      | `computer/list`      | `computer.list`      | `computer.list`      | `computer.files` |
| `read`      | `computer/read`      | `computer.read`      | `computer.read`      | `computer.files` |
| `write`     | `computer/write`     | `computer.write`     | `computer.write`     | `computer.files` |
| `move`      | `computer/move`      | `computer.move`      | `computer.move`      | `computer.files` |
| `copy`      | `computer/copy`      | `computer.copy`      | `computer.copy`      | `computer.files` |
| `import`    | `computer/import`    | none (D6)            | `computer.import`    | `computer.files` |
| `export`    | `computer/export`    | none (D6)            | `computer.export`    | `computer.files` |
| `search`    | `computer/search`    | `computer.search`    | `computer.search`    | `computer.files` |
| `open`      | `computer/open`      | `computer.open`      | `computer.open`      |                  |
| `print`     | `computer/print`     | none                 | `computer.print`     |                  |
| `clipboard` | `computer/clipboard` | `computer.clipboard` | `computer.clipboard` |                  |
| `status`    | `computer/status`    | none                 | `computer.status`    |                  |

- A step is written `type: computer` with `operator: <name>`, as every family is. Each operator
  has its own props, so a missing or wrong prop is reported at that prop.
- The wire names of D4 are the same words (`notify`, `open`, `clipboard`).
- `import` is folder to bucket and `export` is bucket to folder; the required props say which way
  (`import` needs `folder`, `path`, `bucket`; `export` needs `bucket`, `key`, `folder`, `path`).
- The agent tools list comes with the agent tools (D9, step 4); `keepAwake`, `print` and `status` get no tool because no story
  asks an agent for them, and adding one later is an amendment, not a rename.

### D3 — Who executes what

The rule: **the engine executes every operation it can do with its own process; the desktop app
executes only what needs the signed application's identity or puts something in front of the
person.** That keeps the channel of D4 to the smallest set, keeps those person-facing operations
switchable and throttled in one place the person controls, and makes the engine-executed
operations work the same under `sovrium start` with `SOVRIUM_COMPUTER_ACCESS=on`.

| Operation                                                   | Executed by | Why                                                                                                                                       | Without the desktop app       |
| ----------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `notify`                                                    | desktop     | Notification permission and attribution belong to the signed bundle; a bare CLI child has neither (to be measured)                        | `computer_unsupported`        |
| `open` (URL or file)                                        | desktop     | It takes the person's focus; the desktop re-checks the target against the same grants (defence in depth)                                  | `computer_unsupported`        |
| `clipboard` (writes only)                                   | desktop     | It overwrites what the person copied: a person-facing surface                                                                             | `computer_unsupported`        |
| `keepAwake`                                                 | engine      | The hold must die with the engine: `caffeinate -i -t <cap> -w <engine pid>` on macOS (measured, see below)                                | works                         |
| `list`, `read`, `write`, `move`, `copy`, `import`, `export` | engine      | Confinement (D5) must sit in the process that opens the file, and a server binds folders by env                                           | works                         |
| `search` (in a folder)                                      | engine      | Its own bounded walk inside the folder; never the OS index, which does not respect the folder's edge                                      | works                         |
| `print`                                                     | engine      | The OS spooler (`/usr/bin/lp` on macOS and Linux); Windows has no adapter until measured                                                  | works where an adapter exists |
| `status`                                                    | engine      | Battery, power source and network, read like `HostResources` (`src/application/ports/services/host-resources.ts`): on request, no sampler | works where an adapter exists |
| `folder` trigger (watch)                                    | engine      | Fires runs, so it lives with the run queue; grants reach it over D4 on the desktop and by env on a server                                 | works                         |

- **An engine adapter starts only fixed OS utilities, by absolute path, never through a shell**,
  with every argument built by the adapter. Run data never becomes an option: a file is passed as
  an absolute path, which cannot start with `-`. The manual line in
  `src/domain/models/app/automations/actions/ssh-actions.docs.md` that says "Sovrium never starts a
  process on its own machine" stops being true with `keepAwake` and is rewritten in the same commit (routed
  below).
- **No desktop app, no notify, open or clipboard write** (founder ruling, 2026-12-17): under
  `sovrium start` with the family on, those three fail `computer_unsupported`; there is no
  engine-side fallback (`osascript`, `notify-send`).
- **An OS without a measured adapter answers `computer_unsupported`.** An adapter lands only with
  its measurement written in this ADR's Evidence.

### D3a — `keepAwake` holds while the run works, not while it waits

The stories release the hold while a run waits on a `delay`, an approval or a person. Adopted,
with one correction so the weakest model's natural config stays right.

- **The hold belongs to the run, for the stretches it works.** A `keepAwake` step marks the run as
  one that keeps the machine awake; the engine takes a hold at once.
- **Waiting releases it.** When the run suspends on a `delay` step (any length), an approval or
  any pause for a person, the hold is released before the run suspends.
- **Correction: resuming takes it again.** When that run resumes, the engine takes a new hold
  before its next step, without a second `keepAwake` step. The stories said "a later `keepAwake`
  step takes it again", which breaks the obvious config (`keepAwake` first, an approval, then the
  long export): the export would run unheld. A second `keepAwake` step stays a no-op.
- **The cap counts held time, in total.** `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS` bounds the sum of
  a run's held stretches, so an approval that waits three days spends none of it and a run that
  alternates cannot hold for ever. Reaching it releases the hold for good for that run, records
  it on the run, and the run carries on.
- **It ends with the run**, whatever its outcome, and with the engine (D3's `-w <engine pid>`).
- Every take and release is one call of the host port: `keepAwake.take` with the run and the
  reason (`step`, `resumed`) and `keepAwake.release` with the reason (`run-ended`, `waiting`,
  `cap`). The E2E recorder of D8 writes exactly these calls, so each criterion is observable.

### D4 — The engine-to-desktop channel: the engine's own stdio, framed and keyed

Needed because D3 sends notify, open and clipboard write to the desktop, and the desktop sends the
folder grants (D5) to the engine.

**Recommended: the stdio pipes the shell already holds.** Compared:

| Criterion                  | Engine stdio (recommended)                                                          | Local socket (Unix socket in a `0700` directory, a named pipe on Windows)                      | Loopback TCP or HTTP                                                    |
| -------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Who can reach it           | Only the two processes holding the pipe ends; nothing listens                       | Any process of the same user that finds the path; needs a token, and the token needs a channel | Any local process and any web page (DNS rebinding, blind POST): refused |
| Authentication             | By construction, plus a per-spawn key against stray writes (below)                  | A token, which must itself travel over stdin: a ps-readable env var or a file would leak it    | —                                                                       |
| Lifecycle                  | Dies with the engine; stdin EOF already means "the desktop is gone, shut down"      | A socket file to create, clean up after a crash, and keep out of reach                         | —                                                                       |
| Cross-platform cost        | None: `CommandChild::write` and `CommandEvent::Stdout` exist; Bun reads stdin today | ACLs per OS; Bun's Windows named-pipe client is unmeasured                                     | —                                                                       |
| Conflict with existing use | stdout carries logs today: logs move to stderr under the desktop marker (below)     | none                                                                                           | —                                                                       |

**Transport and direction.** Desktop → engine on the engine's **stdin**; engine → desktop on its
**stdout**. One JSON object per line, UTF-8, at most 64 KiB a line; a longer line is dropped and
logged as a protocol error. Under the desktop marker the engine writes **every log line to
stderr**, so stdout carries frames only. The desktop reassembles lines itself and never trusts how
the plugin chunks stdout.

**Authentication.** The pipes already exclude every other process that does not share the
engine's user and its debugging rights. Against what remains, a stray write to stdout by a
dependency or a worker that prints run data, every frame carries a **per-spawn key**: 32 random
bytes the desktop generates and sends as the first stdin frame (`hello`), never in argv, the
environment or a file, never logged. The engine accepts exactly one `hello`. A frame without the
key, in either direction, is never acted on: the desktop records it as log text, the engine drops
it with a protocol warning. A page cannot reach either pipe, and the capability file of fact 1 is
unchanged. A process of the same user with debugging rights over the engine already holds
everything this channel could give it (it can write the config and the grant store directly); it is
out of scope.

**Messages** (the shapes, frozen and held by contract tests on both sides, as ADR-092 D2 does for
the builder):

```text
stdin  (desktop → engine)
  {"v":1,"k":"<key>","type":"hello","os":"macos","ops":["notify","open","clipboard"]}
  {"v":1,"k":"<key>","type":"grants","folders":[{"name":"invoices","path":"/Users/…/Invoices"}]}
  {"v":1,"k":"<key>","type":"reply","id":"<uuid>","ok":true}
  {"v":1,"k":"<key>","type":"reply","id":"<uuid>","ok":false,"code":"computer_permission_denied","message":"…"}

stdout (engine → desktop)
  {"v":1,"k":"<key>","type":"request","id":"<uuid>","op":"notify","args":{"title":"…","body":"…"}}
  {"v":1,"k":"<key>","type":"folders","names":["invoices","scans"]}
```

- **The frozen details** (the contract tests on both sides and the E2E fake of D8 hold them):
  - The key is the 32 bytes written as **64 lower-case hexadecimal characters**. Both sides
    compare it in constant time.
  - `v` is `1`. A frame with another `v`, or keyed but missing a field its `type` needs, is
    dropped with a protocol warning, like an unkeyed one.
  - The line limit is **65,536 bytes of UTF-8, the newline excluded**. A longer line is dropped
    whole, and the reader resynchronises at the next newline without holding the rest in memory.
  - **Before `hello` the engine writes no frame**: it has no key to put on one. It holds its
    first `folders` frame and sends it right after accepting `hello`, then again after each config
    reload that changes the set.
  - `request.id` is a UUID the engine mints; `reply.id` answers exactly one request, and a reply
    for an id the engine is not waiting on (late, duplicated, invented) is dropped with a protocol
    warning. A reply carries no result: the engine builds the step's output (`{ shown: true }`,
    `{ opened: true }`, `{ copied: true, length }`) from the request it sent.
  - `request.args` are the rendered, validated props of the step, nothing else: `notify`
    `{ title, body? }`, `open` `{ url }` or `{ folder, path }`, `clipboard` `{ text }`. A file
    target travels as the folder **name** and the relative path; the desktop resolves it against
    its own grant store, so no absolute path crosses the channel.
- `hello.ops` lists what this desktop build executes; an op it does not list is
  `computer_unsupported`.
- `grants` replaces the whole set, at start and on every change. The engine keeps it in memory
  only.
- `folders` tells the desktop which folder names this config uses, so the person can grant them
  (the UX is `product-surface-pilot`'s). The desktop treats the names as display text only.
- **The desktop executes a closed list** and validates every `args` against the same caps as the
  schema. It rate-limits `notify` per engine (`computer_rate_limited` beyond it). It re-checks an
  `open` target: scheme for a URL, grant and type for a file (D6). It never opens a folder picker
  on the engine's request: granting is always the person's own gesture.
- **Timeouts.** The engine waits up to 2 seconds for `hello` at first use, then answers
  `computer_unavailable`. A request waits up to 10 seconds for its reply, then
  `computer_unavailable` ("the desktop app did not answer"). The engine never re-sends a request:
  a step's own `retry` decides.
- **When the desktop app is gone**, stdin reaches EOF and the engine shuts down
  (`SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1`, already set by the shell). In-flight requests fail
  `computer_unavailable`; holds of D3 die with the engine.
- **ADR-092 D7** (still Proposed) passes a sign-in token on the same stdin. If it is accepted, its
  token is one more frame type of this framing; this ADR does not decide D7.
- **Nothing on this channel mutates the config.** ADR-041's ban on a config-mutation transport is
  untouched: no frame carries config content.

### D5 — Folder binding: the config names a folder, never a path

- **A folder name** is lower-kebab, `^[a-z][a-z0-9-]{0,62}$`, so the env name of D1 is
  unambiguous. The config never holds a path. The names a config uses are collected from its uses
  (steps, triggers, agent grants); **no top-level declaration** is needed, which keeps the schema
  to business statements (ADR-069 D1). The exact props are `product-specs-architect`'s.
- **Desktop: a picker and a grant store.** The person picks a folder in the shell's own local
  window (the `settings` window, which keeps its permissions because it never shows the engine's
  page). The store is a file the shell writes with `tauri-plugin-store` in its **application
  config directory**: per machine and per OS user, **keyed by the app** (the canonical project
  directory), so each engine receives only its own app's grants even with several apps open. Not
  in the project folder: a project may be synced or committed, a path from one machine means
  nothing on another, and the engine must never be able to write its own grants. Moving a
  project's folder loses its grants; the person re-grants.
- **The desktop refuses a grant** of the filesystem root, the home directory itself, an OS
  directory, or a folder that contains or sits inside the project directory or its data directory.
  The engine applies the same refusals when it receives `grants`, and drops an offending entry with
  a warning.
- **Server: `SOVRIUM_COMPUTER_FOLDER_<NAME>`**, read at boot; a change needs a restart. A
  malformed value (relative path, an overlap with the data directory, the root) refuses to start,
  naming the variable: an operator typo is loud. A path that does not exist at boot starts, and the
  folder is `folder_unavailable` until it does. Under the desktop marker these variables are
  ignored with one warning: the grant store is the only source there.
- **Unbound name**: D2's table.

**Confinement, on every use, in the engine:**

1. The step's path is relative: no leading `/` or `\`, no drive letter, no `..` segment, no NUL or
   control character, no empty segment. Otherwise `path_refused`.
2. The folder's root is re-resolved with `realpath` at each use (it may have been remounted).
3. An existing target is resolved with `realpath`; the result must lie under the root's real path,
   compared segment by segment. A new file's **parent** is resolved the same way.
4. **The check-then-use race.** The file is opened with `O_NOFOLLOW` (a symlink at the leaf
   refuses with `ELOOP`, measured), then `fstat` of the open descriptor must give the same device
   and inode as the target checked in step 3; a mismatch is `path_refused` and nothing is read or
   written. A new file is created with `O_CREAT | O_EXCL | O_NOFOLLOW`, its parent re-checked
   after creation, and content is written only after that check. A write lands in a temporary file
   in the same directory and is renamed into place, so a watcher never sees half a file.
   Another process of the same user is out of scope (D4).
   process is out of scope (D4).
5. Only regular files and directories are handled. A symlink, device, socket or FIFO is listed as
   what it is and never followed, read or written (`file_type_refused`).
6. **Size**: one file read, written, copied, imported or exported is capped by
   `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES`, checked on the open descriptor before reading and on
   the bytes before writing (`file_too_large`). An agent's read tool has a smaller text cap set by
   the engine (the limits table below).
7. **No executable bit, ever.** Every file the family creates, copies, moves or imports gets mode
   `0644` with the umask applied and the execute bits cleared. The macOS quarantine attribute is
   outside this rule.

**The limits.** The stories set numbers where a spec must assert one; this table adopts them, with
the two corrections marked. None is a schema key (ADR-069 D2): a number marked "engine" is the
starting value the implementer ships and may retune without an amendment; a number marked "fixed"
is part of a contract a spec asserts.

| Limit                                                | Value                                                                                                                                                                                                           | Kind   | Beyond it                                                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| Folder name                                          | `^[a-z][a-z0-9-]{0,62}$` (1 to 63 characters)                                                                                                                                                                   | fixed  | validation refuses, naming the step                                                                     |
| `notify` title, rendered                             | 1 to 100 characters; a literal over 100 is refused at load                                                                                                                                                      | fixed  | a rendered title is cut with an ellipsis; an empty one becomes the automation's name                    |
| `notify` body, rendered                              | 500 characters                                                                                                                                                                                                  | fixed  | cut with an ellipsis, the step succeeds                                                                 |
| `notify` per app                                     | 10 a minute, a sliding window, counted by the desktop app                                                                                                                                                       | engine | `computer_rate_limited`                                                                                 |
| `clipboard` text, rendered                           | the whole request line at most 65,536 bytes, the text JSON-escaped inside it (about 65,000 plain characters, fewer with accents, emoji, quotes or line breaks); **amended** 2026-12-19 (Revision 2, Decision A) | fixed  | `text_too_large` (**corrected**: the stories said `file_too_large`); never cut, a cut IBAN pastes wrong |
| `list` window                                        | 500 entries, with the true total and `more`                                                                                                                                                                     | engine | `more: true`                                                                                            |
| `search` results                                     | 50, with the true total, `more` and `stoppedEarly`                                                                                                                                                              | engine | `more: true`                                                                                            |
| `search` walk                                        | 20 levels deep, 20,000 entries looked at, 5 seconds                                                                                                                                                             | engine | `stoppedEarly: true` with which bound stopped it                                                        |
| Agent `computer.read` text                           | 50,000 characters                                                                                                                                                                                               | engine | the start of the text, and the tool result says it was cut                                              |
| One file read, written, copied, imported or exported | `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES`                                                                                                                                                                         | env    | `file_too_large`                                                                                        |
| `print` copies                                       | 1 to 20, default 1                                                                                                                                                                                              | fixed  | validation refuses                                                                                      |
| `keepAwake`                                          | `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS`, a positive whole number, default 4 hours, **counted over the run's held time in total** (D3a)                                                                             | env    | released, recorded on the run, the run carries on                                                       |
| `hello` wait at first use / reply wait               | 2 s / 10 s                                                                                                                                                                                                      | fixed  | `computer_unavailable`                                                                                  |
| A channel line                                       | 65,536 bytes                                                                                                                                                                                                    | fixed  | dropped, protocol warning                                                                               |
| `folder` trigger, file to run                        | within a minute of the file settling, to be measured                                                                                                                                                            | engine | (a target, not a refusal)                                                                               |

The second correction is the `notify` title: the stories refuse a **literal** title over 100
characters at load, and that stays; a **rendered** title over 100 is cut like the body, because
run data must never fail a notification (the stories' own rule for the body).

### D6 — Security

- **The `ssh/command` and `transfer` rule, applied.** In an automation anyone may start (a public
  webhook, a form, an auth or comment event, a manual run open to every account, a call from such
  an automation, an action template offered to AI clients), **every prop that names a location or
  a target holds no template**: a folder-relative path, a destination, an `open` target, a search
  root. Content to write, a notification's text and a clipboard text may be templated, within
  their caps. The checker is the existing one: `src/domain/models/app/automations/open-trigger-service.ts`
  with `src/domain/models/app/automations/reachable-steps-service.ts` and
  `src/domain/models/app/automations/step-roots-service.ts`, as
  `src/domain/models/app/automations/actions/transfer/transfer-trigger-path-validation.ts` uses
  them. `keepAwake` and `print` take no run-data template in such an automation.
- **A `folder` trigger is one anyone may start.** The threat is the file's name and content: a
  synced or shared folder lets whoever shares it choose both, and so does a plain Downloads folder,
  which any web page fills with a name it picks. So the checker counts the `folder` trigger among
  the triggers above, for every family (`ssh/command` and `transfer` included), and its file fields
  are run data like a form's.
  - **The one exception, which keeps "file this scan" possible**: in a `folder`-triggered
    automation, a `computer` step may name **the file that arrived** with
    `{{trigger.data.file.path}}` as its source `path`, with `folder` equal to the trigger's own
    folder, written literally; and its destination `to` (or `path` for `export`) may place it
    under its own name with `{{trigger.data.file.name}}` as the last segment of an otherwise
    literal path (`to: 'processed/{{trigger.data.file.name}}'`). Nothing else of the trigger, and
    nothing of any other run data, may enter a location prop.
  - Why that is safe: the name is one segment and cannot hold a separator, `.` or `..` (the OS
    refuses such a name; confinement refuses a path built from one anyway, D5); placing a file
    under its own name in a literal subfolder gives the sharer nothing they lacked, since they
    could already create a file of that name. The real power left is overwriting, so **a step
    using the exception refuses `replace: true`** at load: a stranger's `contract-acme.pdf` never
    replaces the owner's.
  - `folder`, `toFolder`, `bucket` and `url` never hold a template in such an automation; `open`
    and `print` take no trigger field at all (a stranger's file is neither put in front of the
    person nor sent to her printer by a rule she did not watch). `import` may give the bucket key
    `{{trigger.data.file.name}}` as its last segment, under the same no-replace condition: a bucket
    key is confined to its bucket, as a relative path is to its folder.
- **`open`** accepts `http:`, `https:` and `mailto:` only, through the kernel helpers
  (`src/domain/kernel/url/asset-url-safety.ts` for a web address,
  `src/domain/kernel/url/contact-address-safety.ts` for `mailto:`), and a file only inside a granted
  folder. A file must be a regular file without an execute bit **and** of a type on an
  **allowlist** of document types (documents, spreadsheets, presentations, PDF, images, audio,
  video, plain text, CSV, Markdown). Not a denylist of launcher types: an enumerated denylist fails
  open on the first type nobody listed (`.terminal`, `.fileloc`, `.webloc`, `.workflow` all run
  something on macOS). A wider list needs an amendment of this ADR. The desktop re-checks both
  rules before it opens.
- **`SOVRIUM_AUTOMATION_DISABLED_ACTIONS`** covers the family as D2 says.
- **Run history keeps metadata, never file contents.** A read keeps the folder, the relative name,
  the size, the modification time and a SHA-256; a write keeps the same for what it wrote. The
  content reaches later steps of the same run in memory only. A clipboard write keeps only the
  length of the text. A `confidential` automation keeps only success, failure and duration, as for
  `ssh/command`.
- **GDPR.** A file the family writes into a person's folder leaves the app's storage: the app's
  export and erasure (S5) do not reach it, and the engine keeps no index of it beyond run history.
  Run history rows naming such files are covered by the existing retention and erasure. On the
  desktop the person is both the operator and the owner of the folder; on a server the operator
  documents it. The manual says so on the files page (routed below), and the security audit checks it.
- **Agent guards** (the code lives beside
  `src/domain/models/app/agents/agent-gate-validation.ts`):
  1. **Who may hold them (founder ruling, 2026-12-17).** An agent no person can address
     (`permissions.trigger: none`) or one whose chat trigger is **admin-only** may hold `computer`
     tools. Never an agent a non-admin can chat with, and never an embedded agent (one placed on a
     page): the app refuses to start, naming the agent and the tool. This is looser than
     `code.runTypescript`, which requires `permissions.trigger: none`; the founder chose it, and
     guard 3 holds in a chat as everywhere: writing, moving, copying, opening and clipboard write
     wait for approval there too.
  2. An explicit grant, `tools.computer: { folders: [...] }`, checked at startup: the agent reaches
     those folders and no other.
  3. Write, move, copy, open and clipboard write **always wait for approval**, whatever the agent's
     `approval` says, as the person-held side effects do today.
  4. **Read-then-send is closed.** An agent holding `computer.read` or `computer.search` and an
     **outbound action** must list that action in `approval.required`; otherwise the config is
     refused, naming both. The outbound actions are a **closed list**, those whose effect leaves
     the app towards a destination chosen when the tool is called:
     - `email.send`, `http.request`, `browser.use`;
     - `file.upload` (a bucket may be public, and its key is then a public address);
     - `auth.createUser` (it mails an invitation to an address the call chooses);
     - `code.runTypescript` (added 2026-12-19, Revision 2: the code the agent writes reaches the
       network itself);
     - every tool of the agent's MCP servers (`tools.mcp`), whatever it says it does: the engine
       cannot know what a remote tool sends.

     Not outbound, with the reason: `record.*` and `state.*` stay inside the app under its read
     rules (what a table shows the public is the operator's own grant); `ai.generate`, `ai.classify` and `ai.extract` go to the configured provider,
     which already receives what the agent reads. `computer.open` (a web address can carry what was
     read) and `computer.write` (a synced folder is outbound) are not on the list because guard 3
     already holds every call of theirs for approval.
     **The list is enforced, not remembered**: the classification is a table beside
     `agent-gate-validation.ts` with one row per value of `AgentActionSchema`, and a unit test
     fails when an action is added to the schema without a row, so a new outbound action cannot
     slip past guard 4 by being new.

  5. An agent's file reads are kept as metadata only in run history, as above.
  6. **No bucket bridge for agents**: `import` and `export` have no agent tool (D2a). An automation
     step does both, with literal props.
- **The private-outbound rule is unchanged.** An entry of `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` opens
  what it names: a bare `localhost` is loopback on every port, for every guarded outbound step
  (`http/*` included), and `localhost:22` is that port only. A loopback SSH recipe uses the
  `host:port` form.

### D7 — The `folder` trigger reads the folder; events are only hints

`fseventsd` was measured at 54% CPU on a development machine, and a saturated FSEvents delivers
late or coalesced events. So the trigger's truth is a **scan**, not the event stream:

- An OS watch event schedules a scan of that folder; a periodic reconcile scan runs too, at an
  interval the engine decides (ADR-069 D2: no schema key).
- A file has **finished being written** when its size and modification time are unchanged across
  two scans a few seconds apart. Bursts coalesce: one run per file version.
- **What counts** (adopted from the stories): a regular file **directly** in the folder, new or
  changed; subfolders are not watched. A removed file starts nothing. Ignored, by a list the engine
  owns (never a key): a name starting with `.` (hidden files, macOS `._` companions, iCloud's
  `.icloud` placeholders) or `~$` (Office lock files), and the in-progress suffixes `.crdownload`,
  `.part`, `.partial`, `.download`, `.tmp` and `.temp`, compared without letter case. A symlink or
  other special file is never a trigger file (D5 item 5).
- **The record of handled files** (corrected: the first draft kept it per folder name) is kept
  **per automation and folder**, in the app's own database, the same on SQLite and PostgreSQL:
  one row per file version a run was started for (the relative name, size, modification time and
  inode). Two automations on one folder each start their own run, and each has its own record.
- **A folder seen for the first time starts nothing for what is already there.** When an
  automation has no record for its folder yet (a new trigger, a first grant, or a grant now
  pointing at another real place than the one recorded), the first complete scan writes every
  settled file into the record as handled, and only files arriving or changing afterwards start
  runs. An old folder never starts hundreds of runs at once.
- **Catch-up**: after the engine was stopped, after the folder was unavailable, or after the
  automation was paused, the next complete scan starts one run for each file version not in the
  record. Pausing an automation suspends its runs, not its record: resuming catches up, which is
  the stories' reading and the one that loses no file.
- **Delivery is at least once**, keyed by the automation, the folder, the relative name, the size,
  the modification time and the inode; files have no order between them. A file changed after its
  run is a new version and starts a new run; a version already in the record never starts a second.
- Unbound, unavailable or refused folders: D2's table.

### D8 — Layout

Infrastructure gains one area, `computer`, beside `browser` (ADR-043's precedent). It is in
`MEASURED_INFRA_AREAS` (`eslint/layout.ts`), from which the `boundaries` element
`infrastructure-computer` is derived. Two files of the tree below do not exist yet, the Linux and
the Windows adapter: each is a `PLANNED_FILES` row with status `target`
(`eslint/layout-policy.ts`), which `eslint/layout.test.ts` holds absent until the commit that
creates the file flips its row to `current`.

```text
src/domain/models/process-env/computer.ts                     SOVRIUM_COMPUTER_* (D1), the folder-name grammar
src/domain/models/app/automations/actions/computer/           one file per operator (D2a) + index.ts, joined in action-union.ts
src/domain/models/app/automations/actions/computer-actions.docs.md
src/domain/models/app/automations/trigger/folder.ts           beside trigger/cron.ts
src/application/ports/services/computer-host.ts               ComputerHost: notify, open, clipboard, keepAwake, print, status, and files (list, read, write, copy, move, search; all confined)
src/application/ports/services/folder-watch.ts                FolderWatch: the clock a `folder` trigger looks at its folder on (D7)
src/application/use-cases/automations/action-handlers/computer/   one handler per operation (the browser/ precedent)
src/infrastructure/computer/computer-desktop-channel.ts       the D4 framing, key, timeouts
src/infrastructure/computer/computer-host-live.ts             routes each op to the channel or to the OS adapter (D3)
src/infrastructure/computer/computer-host-macos.ts            caffeinate, lp, status
src/infrastructure/computer/computer-host-linux.ts            each op only once measured
src/infrastructure/computer/computer-host-windows.ts          each op only once measured
src/infrastructure/computer/computer-folder-place.ts          D5 confinement, at each use
src/infrastructure/computer/computer-folder-files.ts          list, read, write, copy, move
src/infrastructure/computer/computer-folder-search.ts         the search walk
src/infrastructure/computer/computer-folder-look.ts           one look at a folder for its `folder` triggers (D7)
src/infrastructure/computer/computer-folder-watch-live.ts     the FolderWatch Live: one loop per watched folder
src/infrastructure/computer/computer-host-recorder.ts         the loopback-only E2E recorder seam (below)
desktop/src-tauri/src/computer.rs                             the shell's half of D4, pure: key, frames, line splitter, caps, rate limit
desktop/src-tauri/src/computer_host.rs                        what the shell does with it: sessions, notify, permission, the per-app switch
desktop/src-tauri/computer-channel-vectors.json               the shared D4 test vectors, replayed by both sides (below)
desktop/src-tauri/src/folder_grants.rs                        picker, grant store, refusals
```

- **One port for the operations, one for the clock.** The file operations are the `files` group of
  `ComputerHost`, always exercised against real temporary directories; only the operations a
  machine performs outside a folder need a fake (below). `FolderWatch` is apart because it lives
  as long as the server, not as long as a step.
- **The recording fake for E2E is the harness acting as the desktop.** Built ahead of the code, as
  `startDesktopEngine` (`specs/fixtures/computer-desktop.ts`, its pure half and unit tests in
  `specs/fixtures/computer-desktop-core.ts`, a self-test in
  `specs/fixtures/self-test/computer-desktop.spec.ts`). It spawns the engine with the desktop
  marker and `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1`, holds its stdio, writes `hello` (a fresh key)
  as the first stdin frame, sends `grants`, answers each keyed `request` as the spec says (success,
  a refusal with a code, or silence for the 10-second timeout), re-checks every request against
  the desktop's caps, and records every breach of this D4 contract (a frame before `hello`, an
  unkeyed, malformed or oversize line, a log line on stdout). Closing stdin plays the desktop
  disappearing. The real channel code runs; nothing test-only enters `src/` for this half.
- **The recorder seam for the engine-run host operations** (`keepAwake`, `print`, `status`) is
  the one test seam in `src/`, and its contract is frozen here for `spec-implementer`:
  - **Variable**: `SOVRIUM_TEST_COMPUTER_HOST`, an absolute path to an existing directory, read
    once at boot by the `computer.ts` process-env model.
  - **Honoured only on loopback**: when `isLoopbackHost(resolveBindHostname())`
    (`src/infrastructure/process/security-posture.ts`) holds, exactly as `SOVRIUM_TEST_RESOLVE_HOST`
    is gated (`src/infrastructure/egress/host-resolution.ts`). Otherwise it is ignored, with one
    boot warning naming the variable. A value that is not an absolute path to an existing
    directory is ignored with the same warning, never a boot refusal.
  - **Loud when on**: one boot warning, "computer host operations are recorded, not performed".
  - **What it replaces**: only the OS adapter behind `ComputerHost` for `keepAwake`, `print` and
    `status`. Everything in front of it stays real: the switch (D1), the desktop marker, the
    routing of D3, the caps and validation, the codes. The file operations are never replaced (real
    temporary directories), and the desktop-run operations go through the real channel.
  - **Calls**: each call appends ONE line, a complete JSON object and its newline in a single
    write, to `<dir>/calls.jsonl`:
    `{"v":1,"seq":<1,2,3… over the engine's life>,"at":"<ISO-8601>","op":"keepAwake.take"|"keepAwake.release"|"print"|"status","runId":"<run id>","automation":"<automation name>","args":{…},"enginePid":<pid>,"answer":<the answer given>}`.
    `args`: `keepAwake.take` `{ reason: "step"|"resumed", capMs }`; `keepAwake.release`
    `{ reason: "run-ended"|"waiting"|"cap", heldMs }`; `print`
    `{ source: { bucket, key } | { folder, path }, copies, contentType, size, sha256 }` (never the
    bytes, never an absolute path); `status` `{}`. `runId` and `automation` are absent only on a
    release made while the engine stops.
  - **Answers**: before each call the recorder reads `<dir>/answers.json`, an object keyed by
    `op` whose values are `{"ok":true,"result"?:{…}}` or
    `{"ok":false,"code":"<a D2 code>","message":"<starting with the code>"}`; a missing file, a
    missing key or an unreadable file means the default: success, and for `status`
    `{ power: { source: "mains", batteryPercent: null }, network: { online: true } }`. An
    `ok:false` answer makes the operation fail exactly as the adapter's would, with that code and
    message. The harness writes the file atomically (temporary file, then rename).
  - **Holds**: the recorder keeps no process, so "the hold dies with the engine" is asserted by
    `enginePid` on the take and the engine's exit, not by the recorder; the `-w <pid>` tie is
    the macOS adapter's, covered by its own unit test and its measurement.
  - The harness reads both files through `startDesktopEngine` (`hostCalls`, `waitForHostCall`,
    `holds`, `setHostAnswers`); a line in `calls.jsonl` that is not a call fails the reading spec,
    so a seam writing the wrong shape cannot pass vacuously.

### D9 — The order the family is built in

Step 1 builds notify and keepAwake end to end: the env model, both ports, the channel on both sides,
the macOS adapter, the harness fake and `computer_unavailable`. Step 2 adds files, open and
grants, step 3 the trigger, step 4 the agent tools, step 5 search, print, clipboard write and
status. Each step's measurements go into this ADR's Evidence before the adapter they justify lands.

### D10 — Not built by this ADR

None of these is built by this programme, and nothing in this design leaves room for them through
a side door (the closed op list of D4, the fixed utilities of D3):

- a free shell command or script on the machine;
- screen, keyboard or mouse control, and screenshots;
- reading the clipboard;
- a local MCP server that Sovrium launches.

**Deferred by the founder ("later", ruling of 2026-12-17), not refused for good.** Each needs a
decision of its own, with its threat model, before it is built; none may arrive as an operator of
this family by amendment alone.

---

## Measured on 2026-12-17

On macOS 27.2.1 with Bun 1.4.5, read-only or in throwaway code; no system setting
changed.

| #   | What                                                                 | Result                                                                                                                                                                                      |
| --- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | `caffeinate -i -w <pid>` with a throwaway `sleep` as the watched pid | `pmset -g assertions` shows `PreventUserIdleSystemSleep` "on behalf of Process ID <pid>"; killing the watched pid by PID made `caffeinate` exit within a second and the assertion disappear |
| M2  | Bun's `O_NOFOLLOW` on a symlink at the leaf                          | `openSync` refuses with `ELOOP`; `fs.constants` exposes `O_NOFOLLOW`, `O_EXCL`, `O_DIRECTORY`; `fstatSync` gives `dev` and `ino`                                                            |
| M3  | Pipe atomicity                                                       | `getconf PIPE_BUF /` is 512 on macOS: frames are not assumed atomic across writers, hence one writer per stream and the key on every frame                                                  |
| M4  | `fseventsd`                                                          | 54.2% CPU at the time of reading: the event stream cannot be the trigger's truth (D7)                                                                                                       |
| M5  | Print spooler                                                        | `/usr/bin/lp` present, a default destination configured                                                                                                                                     |
| M6  | Desktop launch code                                                  | the five facts of Context, read in `sidecar.rs`, the two entitlement files, `capabilities/default.json`, `lifecycle.ts` and `log-format.ts`                                                 |

### Notifications and keep-awake, the desktop half (2026-12-17)

Measured or read on the same system, in throwaway code. Nothing was signed, installed or
switched in System Settings, and no notification was shown: there is no Sovrium app in
`/Applications`, and showing one through a scratch bundle would register Sovrium's
bundle identifier with the person's Notification Center.

| #   | What                                                                                         | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M7  | `UNUserNotificationCenter.currentNotificationCenter` from a process outside an `.app` bundle | **Raises** `NSInternalInconsistencyException` ("bundleProxyForCurrentProcess is nil") and the process aborts (a scratch probe, macOS 27.2.1). So the shell checks that it runs from an `.app` bundle before every UserNotifications call, and an unbundled build (`tauri dev`) never makes one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| M8  | `tauri-plugin-notification` 2.8.1, desktop half, permission API                              | Read in its source: `permission_state` and `request_permission` answer "granted" without asking, on every desktop OS. The plugin cannot tell a denied permission, so the shell reads and requests it itself through UserNotifications (`getNotificationSettings`, `requestAuthorization` with alert and sound)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| M9  | Which app a notification is credited to                                                      | Read in the plugin's source: when `tauri::is_dev()` the plugin hands notifications to `com.apple.Terminal`, so a dev build's notification is Terminal's, under Terminal's permission; a release build names the bundle identifier, `com.sovrium.desktop`. The signed bundle's crediting is not yet seen (owed, below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| M10 | How the plugin delivers on macOS                                                             | Through `mac-notification-sys` 0.6.16 and the deprecated `NSUserNotificationCenter`. With a click handler registered (the shell's: a click brings the app's window forward), the plugin keeps one waiting thread per shown notification until it is clicked or leaves Notification Center; the per-app limit (10 a minute) bounds how fast they can pile up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| M11 | `tauri-plugin-shell` 2.6.0 output modes                                                      | Line mode reads a whole line before handing it over, however long; raw mode hands over what one read returned (at most 8 KiB, the `BufReader` default). The shell spawns the engine in raw mode and splits lines itself, so a megabyte without a newline costs it at most 64 KiB.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| M12 | Advisories of the four crates the notification adds                                          | `cargo audit` on the new lockfile: no vulnerability; the warnings (unmaintained `zbus_names`, `zvariant`, `zvariant_derive`, already in the tree through Tauri's Linux stack) are the same set as before the change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| M13 | The delivery path, chosen 2026-12-17 (subtitle follow-up)                                    | `tauri-plugin-notification` 2.8.1 offers no subtitle on desktop, and macOS credits every notification to Sovrium, so nothing said which app spoke. The shell now delivers through the UserNotifications binding it already used for the permission (`desktop/src-tauri/src/notifications.rs`): one API for permission, delivery and click, no deprecated centre and no waiting thread per notification (M10 describes the plugin's path). The plugin was removed, and with it twelve crates (`notify-rust`, `mac-notification-sys`, `tauri-winrt-notification`, `zbus` and its kin), their licence entries and two supplement files. The subtitle is the app's display name, else its folder's name: control characters become spaces, bidirectional controls are dropped, runs of white space close up, cut to 60 characters with an ellipsis. The thread identifier is the app's key, so Notification Center groups each app's notifications and the click finds its sender. A delegate shows a notification while Sovrium is frontmost and brings the sender's window forward on a click. An unbundled build (`tauri dev`) can make no UserNotifications call (M7), so it no longer offers `notify` and the engine answers `computer_unsupported`; the M9 Terminal crediting no longer applies. Read in the binding's source and covered by the shell's unit tests; nothing was shown on this Mac                                                                                                                   |
| M14 | A debug bundle's notification permission, seen live 2026-12-18                               | An unsigned `tauri build --debug --bundles app` bundle is only linker-signed: `codesign -dv` shows `Info.plist=not bound` and the identifier `sovrium_desktop-<hash>`, not `com.sovrium.desktop`. macOS refuses its `requestAuthorization` with an error and shows no prompt (system log: `Requested authorization [ didGrant: 0 hasError: 1 ]`); the status stays NotDetermined and Sovrium is not listed in System Settings, Notifications. The shell logs its domain, code and description, and answers `computer_unsupported` quoting the description (cleaned, at most 200 characters, no path separator). `codesign --force --deep -s - Sovrium.app` made the request succeed, but `--deep` re-signs the nested engine without its `allow-jit` entitlement (probed on a scratch bundle: the key is gone afterwards, so the engine runs with its JIT off, ADR-036 A3). Signing only the outer layer (`codesign --force -s - Sovrium.app`) binds `Info.plist` and keeps the engine's entitlements (same probe). Since 2026-12-18 `bun run tauri` (`desktop/tauri-cli.ts`) does it after every unsigned macOS `build --debug`: the finished bundle then reads `com.sovrium.desktop` with `Info.plist` bound and passes `codesign --verify --strict`, its nested engine keeping its own signature (seen on a scratch build). A placeholder engine, unsigned, cannot be sealed and is left with a warning; `desktop/README.md` says so. Covered by the shell's unit tests: a real macOS error cannot be forced in one |

**What the shell does, for the engine half to rely on** (`spec-implementer`):

- `hello` is the first bytes the shell writes on the engine's stdin, right after the spawn, before the
  engine has read anything. At first `hello.ops` is `["notify"]` on macOS and `[]` on Linux and
  Windows (D3: an operation lands on an OS with its measurement). The shell sends no `grants` frame
  until it has folder grants, and the engine must not wait for one.
- The shell answers every request it receives, at the latest after **8 seconds**, so the engine's
  10-second wait stays the backstop and never the common outcome. The only slow step is the first
  permission prompt: unanswered after 8 seconds, the request is refused
  `computer_permission_denied`, and a later request reads the person's answer.
- The order of its checks, and the code of each: the person's switch off
  (`computer_unavailable`; the engine was started with the family off and should not have asked);
  an operation not in `hello.ops` or outside the closed list (`computer_unsupported`); an argument
  outside the caps, a missing or empty title included (`text_too_large`, the harness's code, so
  the engine must put the automation's name in an empty rendered title, as the limits table says);
  the permission (`computer_permission_denied` when the person refused or has not answered yet;
  `computer_unsupported`, quoting the system's reason, when macOS answered the permission request
  with an error and showed no prompt, M14); the per-app limit (`computer_rate_limited`). An
  argument refusal is logged by the shell as a breach of this contract.
- At most 16 requests of one engine are in hand at once; beyond that, `computer_rate_limited`.
- The `notify` limit is counted per app, keyed by the canonical project folder, and survives the
  engine's restarts.
- A stdout line that is not a keyed frame is log text in the shell, as before the channel; an
  oversize line becomes a one-line note in the log. The shell therefore never depends on the
  engine's logs moving to stderr; D4 still requires it, for the frames' sake.
- Every notification carries the sending app's display name (else its folder's name) as its
  subtitle, and `hello.ops` holds `notify` only when the shell runs from an `.app` bundle (M13).
- The per-app switch is a store in the shell's application config directory, `computer.json`,
  one entry per app keyed by the canonical project folder; folder grants join the same entry.
  Off passes `SOVRIUM_COMPUTER_ACCESS=off`; on passes nothing, so an operator's `off` in the
  environment the shell was launched with still holds.

### Folder grants and `open`, the desktop half (2026-12-18)

Folder grants and `open`, in the shell (`desktop/src-tauri/src/folder_grants.rs`,
`computer_host.rs`, `computer.rs`). Unit-tested against real temporary folders; the picker was
not opened in a real window, nothing was granted, and nothing was opened.

**The `grants` frame, frozen for the engine half** (`spec-implementer`):

- Shape: `{"v":1,"k":"<key>","type":"grants","folders":[{"name":"invoices","path":"/Users/ada/Invoices"}]}`,
  fields in that order, each grant `name` then `path`. The vectors' `grants` table holds three
  lines (an empty set, one grant, two grants with a quote, a backslash and an accent in the paths)
  that both sides must produce byte for byte.
- **When**: on every spawn the shell writes `hello` then `grants` in one write, before the engine
  has read anything, **an empty set included**, so an engine that has read `grants` knows the
  whole set. Again whenever the person grants or revokes a folder of that app, only when the set
  changed, without a restart. A late spawn gets the current set: the session registers itself
  after its greeting and re-sends if the set moved in between.
- **What**: every grant the app has, not only the names its config uses today (a name dropped
  from the config keeps its grant until the person removes it). While the person's switch is off
  the set is empty. A path is absolute and canonical at the time of the grant (`realpath`); it may
  no longer exist (a disconnected drive), and the engine answers `folder_unavailable` then.
- **The engine still applies its own refusals** (D5) on receipt and drops an offending entry with
  a warning. The shell refuses more than the engine can know about: see below.
- `hello.ops` on macOS is now `["notify","open"]` from an `.app` bundle and `["open"]` from a
  development build (M13); Linux and Windows stay `[]` until their measurement.

**Grants the shell refuses**, with the reason the settings window words
(`folder_grants::GrantRefusal`): `root` (no parent); `home` (the home folder, or a folder that
holds it, such as `/Users`); `system` (on macOS `/System`, `/Library`, `/Applications`, `/bin`,
`/sbin`, `/usr`, `/private`, `/etc`, `/var`, `/tmp`, `/opt`, `/cores`, `/dev`, `~/Library`,
`~/Applications` and everything in them, and `/Users`, `/Volumes`, `/Network` themselves; Linux
and Windows have their own lists); `hidden` (a hidden folder directly in the home folder, such as
`~/.ssh` or `~/.config`, or anything in one); `project` (the project folder, its `.sovrium` data
folder, anything in them, or a folder that holds the project); `settings` (the shell's own config
and data folders, which hold the grant store, or a folder that holds them); `unavailable` (the
picked path is not a readable folder). A picked link is checked where it leads. The `hidden` and
`settings` refusals are the shell's alone: the engine cannot know the shell's folders, and it
receives no grant the shell refused. The picker opens only from the person's click in the
settings window (an `async` command, so it never blocks the main thread), over that window,
starting at the folder already chosen.

**`open`, as the shell checks it**, in order (the vectors' `args`, `openUrls`, `openFileTypes`
and `openFileNames` tables hold the argument rules on both sides):

1. The switch, then `hello.ops` and the closed list, as for `notify`.
2. The arguments: `{ url }` alone or `{ folder, path }` alone, else `path_refused` (a contract
   breach). A `url` is either written `http://` or `https://` exactly (lower case, as written),
   parses, has a host and no user name or password; or `mailto:` followed by the kernel's contact
   grammar (`toSafeContactAddress`). Any space or control character anywhere refuses it. Else
   `path_refused`. `folder` is a folder name and `path` plain and relative (D5 item 1), else
   `path_refused`.
3. For a file, against the grants **as they stand when the request arrives** (a folder revoked a
   second ago is revoked for `open` already): no grant under that name `folder_not_bound`; its
   folder not there or not a folder `folder_unavailable`; nothing at the path `file_not_found`; a
   link at the leaf `file_type_refused` (never followed); resolved through the links on the way,
   outside the folder `path_refused`; not a regular file, an execute bit, or a type off the
   allowlist `file_type_refused`; the system refusing to let the shell look
   `computer_permission_denied`.
4. The per-app limit: **10 opens a minute**, a sliding window counted apart from `notify`'s, by
   the canonical project folder; `computer_rate_limited`. A refused target uses no slot.
5. The system opener (`tauri-plugin-opener`'s `open_url` / `open_path`, from Rust, outside the
   webviews' scope). Its failure answers `computer_unsupported`.

Every message names the folder, never a path. Another process of the same user is out of scope (D4).

**The file types `open` opens** (D6's allowlist; the vectors' `openFileTypes`, changed only by
amendment): `pdf doc docx odt rtf pages xls xlsx ods numbers ppt pptx odp key png jpg jpeg gif webp
avif heic heif tif tiff bmp mp3 m4a wav aac flac ogg mp4 m4v mov webm txt csv tsv md markdown text`,
read from the last dot, case ignored. Left out on purpose: `html` and `svg` (they run script in the
browser they open in), macro-enabled Office files (`docm`, `xlsm`, `pptm`), and every launcher
(`app`, `command`, `webloc`, `terminal`, `pkg`, `dmg` and the like). The older formats that can
carry macros (`doc`, `xls`, `ppt`, `rtf`, the OpenDocument `odt`, `ods`, `odp`) stay on the list,
by decision: Revision 2 (2026-12-19) gives the reasons and the condition that reopens it.

**The settings window** reads the list with `computer_folders_read` (`{ known, folders: [{ name,
used, path, available }] }`, the names the app's engine last sent in `folders`, kept per app after
it stops, then every other granted name), grants with `computer_folder_grant(name, title)`
(`{ outcome: "granted", path } | { outcome: "cancelled" } | { outcome: "refused", reason, path }`)
and revokes with `computer_folder_revoke(name)`; the event `sovrium://computer-folders` says the
list changed. The shell keeps a `folders` frame's names that are folder names, each once, and
drops the rest with a protocol note.

**Shared test vectors.** `desktop/src-tauri/computer-channel-vectors.json` holds lines, byte
chunks, requests, replies and `hello` frames with the answer each must get. The shell's tests
(`desktop/src-tauri/src/computer_tests.rs`) and the harness's
(`specs/fixtures/computer-channel-vectors.test.ts`, against `computer-desktop-core.ts`) replay
the same file, and a reply, a `hello` or a `grants` frame must be byte-identical on both sides.
A vector changes only with D4 (the address and file-type tables, with D6).

### Clipboard and quick actions, the desktop half (2026-12-19)

Clipboard write, quick actions in the tray and on a shortcut, and the E2E fake's new seams
(`desktop/src-tauri/src/clipboard.rs`, `computer_host.rs`, `computer.rs`, `quick_actions.rs`,
`quick_actions_host.rs`; `specs/fixtures/computer-desktop.ts`). Unit-tested; nothing was put on
the clipboard, the tray items were never clicked, and the shortcut was never pressed.

**`clipboard`, frozen for the engine half** (`spec-implementer`):

- Request: `{"v":1,"k":"<key>","type":"request","id":"<id>","op":"clipboard","args":{"text":"…"}}`.
  Reply: `ok` with no `output` (the engine builds the step's output, `{ copied: true, length }`,
  `length` in characters), or a refusal with a family code.
- The shell's order: the switch (`computer_unavailable`), then `hello.ops` and the closed list
  (`computer_unsupported`), then the argument (`text` present, a string, 1 to 100,000 characters
  counted as Unicode code points, else `text_too_large`, rule `clipboard-args`; the text is never
  cut, trimmed or rewritten), then the per-app limit, **10 writes a minute**, its own sliding
  window by the canonical project folder (`computer_rate_limited`; a refused text uses no slot),
  then the write. A write the system does not take answers `computer_unsupported`. The log keeps
  the length, never the text.
- **The line limit binds first, so the engine refuses before sending.** A request line is at most
  65,536 bytes (D4), so a text near the 100,000-character cap never reaches the shell: 100,000
  ASCII characters already overflow a line, and a text in emoji overflows long before. A dropped
  line would surface as a timeout, so **the engine checks the encoded request line and answers
  `text_too_large` itself when it would exceed 65,536 bytes**, naming the cap that bound. The
  100,000-character rule stays the shell's (and the schema's) for every text that fits. The
  vectors' `a_clipboard_text_at_the_cap_does_not_fit_in_one_line` test holds this fact on the
  shell side; a spec that expects success at 100,000 ASCII characters is wrong.
- **Write only.** macOS writes through AppKit's `NSPasteboard` (`clearContents`, then
  `setString:forType:` with the plain-text type) on the main thread, under the request's deadline:
  a write not started by then is abandoned, so the clipboard changes only when the engine hears
  `ok`. The binding is `objc2-app-kit`, already in the tree through Tauri's own dependencies; only
  its `NSPasteboard` feature is new, so no crate was added. `tauri-plugin-clipboard-manager` and `arboard` were not taken:
  both also read, and reading is deferred (D10). No capability is granted to any webview.
- `hello.ops` on macOS is now `["notify","open","clipboard"]` from an `.app` bundle and
  `["open","clipboard"]` from a development build: the pasteboard is not behind the bundle check
  `notify` needs (M7). That it writes from either build is read from AppKit's documentation, not
  seen.
- The vectors gain the clipboard rows of `args`, two `hello` frames and a `clipboardTexts` table
  (`x`, `€` and an emoji at 100,000 and 100,001 characters), replayed by both sides.

**Quick actions: the tray and one shortcut** (`US-COMPUTER-SHORTCUT`). The person picks, in the
settings window, which of the open app's manually startable automations appear in the tray menu
(at most 10), and may bind one global shortcut to one of them.

- **A desktop setting, never config** (ADR-069, C1): the shell's own store, `quick-actions.json`,
  keyed by the app like the switch and apart from it. An app put online behaves as it did.
- **The engine's own path, the person's own rights, no new endpoint.** The shell reads its main
  window's session cookies for the app's loopback origin, lists with `GET /api/automations`
  (which answers each caller with what her role may see: an admin every automation, anyone else
  the manual ones she may start; the shell keeps the enabled ones with a `manual` entry), and
  starts with `POST /api/automations/:name/trigger`, carrying the app's own `Origin` as the page's
  button does. The route checks the trigger's role again and records her as the starter. Signed
  out, the list is empty and nothing starts. The list is read again at each press, so a role or a
  config that changed since the choice is honoured.
- An action whose manual trigger requires input (`inputSchema.required` not empty) is never
  started blind: the shell brings the app's window forward. A second press while the same action
  is in flight from the shell is ignored.
- The outcome is a notice, from a bundle on macOS (the log elsewhere): done, done with some steps
  failed, failed with the engine's reason, waiting for an approval or a delay, still running
  (`202`, or no answer within 60 seconds), not startable, app not running.
- The shortcut goes through `tauri-plugin-global-shortcut`, used from Rust only (no JS package,
  no capability). A combination needs a modifier other than Shift. The settings window gets
  `set`, `invalid`, `taken` (the system refused to register it) or `notStartable`. One shortcut is
  registered at a time, the open app's, re-synced on every shell state change.
- Commands: `quick_actions_read` (`{ listed, available: [{ name, label, needsInput }], tray:
[{ name, label }], shortcut: { accelerator, automation } | null, trayMax }`),
  `set_quick_actions_tray(names)`, `set_quick_actions_shortcut(choice | null)`.

**The E2E fake** gains `copied()` (each clipboard text answered `ok`, with its length in code
points; a text off the caps is a contract violation, as for every request) and `project: true`,
which makes a project folder of the test's own and names it to the engine as
`SOVRIUM_PROJECT_DIR`, as the shell does; `bindProjectFolder(name, path?)` binds a name to it or
inside it, so a spec can send the grant D5 makes the engine drop. The fixture owns that variable.
A seam that switches the `folder` trigger's watching off (scan only) cannot live in the harness:
the engine has no such switch. It is the engine's to add, loopback-gated like
`SOVRIUM_TEST_COMPUTER_HOST`, if the trigger specs need it.

**Linux and Windows: nothing measured, nothing offered.** Only `aarch64-apple-darwin` is
installed on the machine that wrote this, with no cross toolchain, so no non-macOS build of the
shell was compiled, let alone run. Each operation's non-macOS branch answers "no adapter" and
`hello.ops` stays `[]` there; by reading only, those branches compile. What each would need:

| Operation   | Linux                                                                                                                                                                          | Windows                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `notify`    | the freedesktop notification service over D-Bus (`notify-rust` or `zbus`), and what a desktop without one answers                                                              | `ToastNotificationManager` (WinRT), which needs an AppUserModelID registered by the installer           |
| `open`      | `tauri-plugin-opener` (`xdg-open`), already linked; the system-folder refusals of `folder_grants`                                                                              | `tauri-plugin-opener` (`ShellExecuteW`), already linked; the refusal list for `C:\Windows` and the like |
| `clipboard` | write only, with the selection owned by the process (X11) or the compositor's data device (Wayland): the text is lost when the shell exits unless a clipboard manager keeps it | `OpenClipboard`, `EmptyClipboard`, `SetClipboardData(CF_UNICODETEXT)` through `windows-sys`, write only |

## Measuring a new adapter

An adapter lands with its measurement written in this ADR (D3).

**Live check of the notification rows, on macOS.** Build the desktop app, run
it from its bundle (an ad-hoc signature is enough to see the prompt; the signed release build is
needed for the crediting row), open an app whose automation runs one `notify`, answer the prompt
**Allow**, click the notification, then turn Sovrium's notifications off in System Settings and run
the automation again. Expected: the notification is credited to Sovrium with the sending app's name
under its title, a click brings that app's window forward, and the last run reads
`computer_permission_denied`. Running it registers `com.sovrium.desktop` with the person's Notification
Center.

---

## Consequences

- A config that uses the family runs unchanged on a server: it starts, and its steps say why they
  did not act.
- The served page keeps zero access to the shell; the only new path into the shell is the engine's
  own stdio, with a closed list of operations behind it.
- The engine's stdout changes meaning under the desktop marker (frames, not logs). Anything that
  reads that stdout other than the shell (none known) must read stderr instead.
- The SSH workaround stays possible but is no longer the way; its recipe, if written, carries the
  `host:port` condition.
- One more infrastructure area and two more ports to keep; one more frame protocol held by contract
  tests on both sides.

## Alternatives weighed

- **The desktop executes everything.** Rejected: the operations would not exist under
  `sovrium start`, confinement would be split across two languages, and the channel would carry
  file contents.
- **The engine executes everything, notifications included** (`osascript`, `notify-send`).
  Rejected for notify: attribution and the permission belong to the bundle, and a person-facing
  surface the person cannot switch off in one place.
- **A schema key enables the family.** Rejected by ADR-069 D3: a config would grant itself the
  machine.
- **A local socket or loopback HTTP for the channel.** Weighed in D4.
- **Grants kept in the project folder.** Rejected in D5.
- **A denylist of launcher types for `open`.** Rejected in D6.

---

## Revision 1 (2026-12-17): the points the stories settled

Settled in place; the decision numbers did not move, so the stories' citations stay valid.

| Gap                                             | Settled in | How                                                                                                                                          |
| ----------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| One `files` operator with `do`, tools per verb  | D2a, D2    | One operator per verb; the same word names step, tool and ban entry; `computer.files` stays only as a ban group                              |
| `file_exists`, `file_not_found`                 | D2         | Added to the closed list, with `text_too_large`: twelve codes                                                                                |
| The stories' numeric limits                     | D5 limits  | Adopted; two corrections: the clipboard cap fails `text_too_large`, a rendered `notify` title over 100 is cut                                |
| `keepAwake` while a run waits                   | D3a        | Released while waiting, as the stories say; **corrected**: taken again on resume; the cap counts held time in total                          |
| The `folder` trigger's behaviours               | D7         | Adopted (top level, removals, hidden and partial names, first-seen baseline, catch-up after a stop or a pause); the record is per automation |
| Is a `folder` trigger one anyone may start?     | D6         | Yes, for every family; one narrow exception keeps "file this scan": the arriving file's own path and name, never with `replace: true`        |
| The outbound actions of guard 4                 | D6 guard 4 | A closed list, held by a unit test over every value of `AgentActionSchema`                                                                   |
| Off switch per app or for all apps              | D1         | Per app, beside the app's grants; applied by restarting that app's engine                                                                    |
| No bucket import or export for agents           | D6 guard 6 | Confirmed                                                                                                                                    |
| Admin-only chat agents                          | D6 guard 1 | Founder ruling: allowed, never a non-admin chat or an embedded agent                                                                         |
| "Never" or "deferred" (D10)                     | D10        | Founder ruling: deferred ("later")                                                                                                           |
| notify, open, clipboard without the desktop app | D3         | Founder ruling: `computer_unsupported`                                                                                                       |
| The D4 details a fake needs                     | D4         | Key encoding, versioning, line limit, nothing before `hello`, reply and argument shapes                                                      |
| The E2E fake and the recorder seam              | D8         | Fake built (`specs/fixtures/computer-desktop.ts`); the seam's contract frozen for `spec-implementer`                                         |

## Revision 2 (2026-12-19): the rules beside D4 to D6

The rules the family holds beside D4 to D6, and the three decisions taken with them.

**On the engine side:**

- An agent's computer tool names its folder as text; anything but text is no folder.
- `code.runTypescript` is on guard 4's outbound list (D6).
- Every file operation and every `folder` trigger look judges a bound folder by where it leads then.
- A written or copied file follows the umask; a read holds at most the cap in memory; a write that may
  not replace never overwrites, on every file system; a grant entry with a bad name or a relative path
  is not bound; a run segment that dies of a defect releases its keep-awake hold.
- `open` refuses an address holding a backslash, and takes only the fields `to`, `cc`, `bcc`,
  `subject` and `body` of a `mailto:` address.

**On the desktop side** (Rust unit tests and shared vectors):

| Subject                             | Rule                                                                                                                                                                                                     |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Writing to the engine's stdin       | One writer thread per spawn behind a bounded queue (64 frames); queuing never waits; a full queue marks the channel dead and nothing more is written to that engine (`engine_stdin.rs`)                  |
| The address `open` hands the system | The address as the URL parser wrote it back (an international host in its ASCII form, other characters escaped), under the engine's backslash and `mailto:` field rules                                  |
| The arguments of `open`             | Read once into one value, and that value is what is opened; a `url` that is not text is refused `open-args`                                                                                              |
| A grant                             | Judged when it is made, when the set is sent and when a file is opened from it (`path_refused`, "moved"); another Sovrium app's project and the application itself are refused (`other-app`, `settings`) |
| The size of the `grants` frame      | See "The grants frame" below                                                                                                                                                                             |
| The time `open` may take            | The opener runs under the request's own deadline; past it, `computer_unsupported` and the run is not held                                                                                                |
| Notification text                   | Carries no control or direction character (a line break in a body stays)                                                                                                                                 |
| A keyed line that is not a frame    | Logged with the key replaced by `<key>`                                                                                                                                                                  |
| The system's reason                 | Every word holding `/` or `\` is left out                                                                                                                                                                |
| The engine's environment            | Holds no `SOVRIUM_TEST_*` variable of the shell's                                                                                                                                                        |

**Kept by decision, with the reason:**

- **Nested grants stay allowed.** A grant inside another grant gives nothing the outer one did not:
  each name resolves only within its own root, both were chosen by the person, and every refusal
  applies to each on its own. Refusing them would only make the person remove one to add the other.
- **A full stdin queue does not kill the engine.** The channel is dead for that spawn; the engine's
  requests then fail `computer_unavailable` after its own wait, its server keeps serving, and the
  next restart opens a new channel. A kill would lose the app's in-flight work for a slow reader.

### Decision A: the clipboard cap is in bytes of the request line

D5 fixed the text at 100,000 characters, but the text travels in one channel line, and a line is
capped at 65,536 bytes (D4, fixed). The character cap could never bind: about 65,000 plain
characters fit, far fewer with accents (2 bytes each), most other scripts (3), emoji (4), or
characters escaped in JSON (2 for a quote, a backslash or a line break, 6 for another control
character). Three ways out were weighed: raise the line cap (it bounds every line both ends read,
for one action), cut the text into several frames (a protocol and a reassembly for one action),
or say the cap that is true. **The cap is the request line: at most 65,536 bytes with the text
JSON-escaped inside it**, and the user-facing figure is "about 65,000 plain characters, fewer with
accented letters, other scripts, emoji, quotes or line breaks". The engine measures the
line and refuses `text_too_large` before sending. The shell keeps a 100,000-character check as an
inner bound, so the vectors' `clipboardTexts` stand.

### Decision B: the grants frame stays one line, and fails closed

The set of granted folders travels in one `grants` line. Each end holds the same contract:

1. The shell refuses a grant that would make the app's set too long for one line (`too-many`,
   a new grant refusal). In practice this takes dozens of folders on very long paths.
2. The shell never writes a `grants` line over the limit. A stored set that does not fit is sent
   **empty**, and the shell's log says why. An empty set refuses every folder, which is the safe reading.
3. **The engine**: the rule is that a stdin line over the limit, or a keyed `grants` line it cannot
   read, clears its grants.

### Decision C: the older Office formats stay openable

`doc`, `xls`, `ppt`, `rtf`, `odt`, `ods` and `odp` can be opened. **Kept**: small businesses receive
invoices and quotes in these formats. The file is opened by the person's own office suite, under that
suite's macro policy. `open` is never fed a run-data path in an automation anyone may start (D6), a
`folder` trigger's step names no trigger field, and an agent's `open` always waits for approval (D6
guard 3). The question is taken again before `open` is offered on Windows.
The list on both ends follows the vectors' `openFileTypes`, unchanged.

The founder's three rulings of 2026-12-17 are recorded in Context, D3, D6
guard 1 and D10; he signed the ADR on 2026-12-18.
