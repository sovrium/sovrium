# ADR 166: The Desktop App's Own Model Runtime — a Signed `llama-server`, Downloaded on First Use

**Status**: Proposed. Nothing is offered to a person until a signing key, a host for the runtime builds and the final model list exist.
**Date**: 2026-12-20
**Decision Makers**: Founder (the ruling: guided Ollama first, then Sovrium's own signed runtime, downloaded on first use), `repo-toolchain-architect` (architecture)
**Implements**: [ADR-092](./092-desktop-ai-chat-editor.md) D6, phase 2
**Related**: [ADR-036](./036-desktop-app-local-development-environment.md) (D8: the updater key's custody, which the runtime's signature reuses as a model) · [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) (D1: operator-side compute is never gated, so the own runtime is free) · [ADR-023](./023-performance-first-default-ecoconception-opt-in.md) (R3: no hard-coded provider)

> **How paths are written here.** Every path under `desktop/src-tauri/` and `scripts/` exists
> today. The shell's code is in `desktop/src-tauri/src/own_runtime*.rs`.

---

## Context

ADR-092 D6 gives the desktop app two ways to a local model. Phase 1 (built) guides the person
through installing Ollama and pulling a model. Phase 2 removes Ollama: a person who has never
heard of it gets a local model in one step. The founder ruled for both phases, in that
order, and phase 2 is a signed, on-demand `llama-server` with Apache-2.0 models only, from a
catalogue whose licences and sha256 sums are held by a gate.

The person this serves is not technical. They do not choose an inference server, a quantization or
a port. They choose "a model on this computer", see how much it will take, and press once.

---

## Decision

### D1 — The runtime is llama.cpp's `llama-server`, run as the shell's child

llama.cpp (MIT licence) publishes `llama-server` builds for macOS arm64, Linux x86_64 and arm64,
and Windows x86_64 and arm64, and the server speaks the OpenAI-compatible API the builder already
speaks. Sovrium does not compile or patch it: the catalogue names an upstream release, pinned by
tag, commit and sha256. There is no upstream build for Intel Macs, so none is offered there; such a
person keeps Ollama (phase 1), which stays.

**On Windows the app offers no AI on this computer** ([DEC-1971](../../user-stories/decisions.md)):
neither the own runtime nor Ollama. The shell's `machine::LOCAL_AI` is true on macOS and Linux
only; elsewhere `machine_facts` answers `localAi: false`, `own_runtime_status` answers not offered,
and `own_model_install`, `local_model_pull` and `ai_choice_write` of a kind on this computer are
refused with one sentence ("An AI on this computer is not available on Windows yet. Choose another
AI in Settings."). A kept choice on this computer is not read there, and is not erased. The two
Windows rows stay in the catalogue, unoffered, so offering them later needs no catalogue change.

### D2 — The catalogue ships in the binary and is never fetched

`desktop/src-tauri/own-runtime-catalogue.json` is compiled into the shell (`include_str!`). It
holds:

- the runtime: project, program, version (upstream tag), commit, licence, source page, and one
  **build per computer** (`macos-aarch64`, `linux-x86_64`, …) with its URL, archive kind, size,
  sha256 and minisign signature;
- the models: id, name, publisher, licence, source page, URL (pinned to a repository commit),
  size, sha256 and context size;
- `signingKey`: the minisign public key the builds are signed with.

Its rules are checked when the shell loads it (`Catalogue::problems`) and by the gate of D9: every
row has a licence from the allowed list (Apache-2.0, MIT, BSD-2-Clause, BSD-3-Clause) and a
64-hex sha256; sizes are positive; addresses are `https`; targets are known and unique; every
model id is one the model step already proposes; a Mistral model is among them; a key without
signatures, or a signature without a key, is refused. A catalogue that breaks a rule is not used at
all.

A model id **is** the phase 1 tag (`ministral-3:8b`, …), so the screens that list phase 1's
models, show its progress and its "ready" state draw the own runtime's with no new frame.

**The signing key is pinned in the shell's code**, apart from the catalogue: `PINNED_SIGNING_KEY`
in `own_runtime_catalogue.rs`. The catalogue's `signingKey` must equal it, or the shell refuses the
catalogue and the gate of D9 fails, so a new key is a reviewed code change and never a data edit.
An empty pin means no key is trusted: nothing is signed and nothing is offered.

### D3 — A download is bounded, resumable, and checked before anything is opened

`own_runtime_fetch.rs`, one file at a time, into `own-runtime/downloads/<sha256>.part` in the
shell's data folder:

- **Bounded**: a 20 s connect timeout and a 60 s idle timeout on every read; `https` only; at most
  five redirects, each to `https`. A server that sends more bytes than the catalogue's size is cut
  off and its bytes deleted.
- **Resumable**: what the `.part` holds is hashed again and asked for with `Range`; a `206` that
  starts anywhere else, or a `200`, restarts from zero. Cancel and quit keep the `.part`.
- **Checked**: once the size is reached, the sha256 must equal the catalogue's. A mismatch deletes
  the file and answers `damaged`.
- Free disk space is checked first, against what is left to download plus the runtime unpacked.

### D4 — The runtime is unpacked atomically, and its receipt is checked before every start

The archive's **minisign signature** is verified (against `signingKey`) over the bytes whose
sha256 just matched, **before** the archive is opened. Then it is unpacked into
`runtime/<version>-<target>.staging/` under rules an archive should never need to test: no path
leaves the folder (absolute, `..`, a drive), depth at most 6, at most 4096 entries, at most 512 MiB
a file and 2 GiB in all; a symbolic link only to a bare file name beside it (Unix only); no hard
link, no device; no set-uid bit (`0755` if marked executable, else `0644`); exactly one file named
`llama-server`; no name Windows reserves (a `:`, `CON`, `NUL`, `COM1`…, a trailing dot or space),
on every computer. A receipt records the archive's sha256, the sha256 of every file and the target
of every link. The staging folder is then renamed into place and the archive deleted: a runtime
folder that exists is whole.

**Before every start**, every file in the receipt is hashed again and compared, every link must
still point where it did, the folder must hold nothing the receipt does not list, and the receipt
must name this catalogue row's archive. **A model is hashed as it lies on disk**: when an install
finds one already in place it hashes it, and removes and downloads again one that does not match;
before the first load of each session the runtime is handed only a file hashed in that session,
and a file found wrong is remembered as wrong until its size or change time moves.

**What these re-checks are for.** They catch a damaged, half-written or stale install: a disk
error, an interrupted copy, a file left by an older version. On macOS the runtime is started
responsible for itself (D5), so it holds none of the privacy permissions the person gave Sovrium.

### D5 — The runtime listens on loopback only, with a key per start

`own_runtime_process.rs` starts:

```
llama-server --host 127.0.0.1 --port <free port> --alias <model id> --ctx-size <n>
             --parallel 1 --jinja --no-ui --no-slots --offline --cors-origins localhost
             --model <the catalogue model's installed path>
```

- The **API key** (32 random bytes) is passed in the environment as `LLAMA_API_KEY`, never on the
  command line, which any user of the computer can read.
- The **environment is emptied** first: `llama-server` reads `LLAMA_ARG_*` variables as options,
  so a variable in the person's environment could otherwise bind it to every interface or turn on
  its tools. On Windows only `SystemRoot`, `windir`, `TEMP` and `TMP` are kept, and no console
  window is created.
- Its output is discarded (it can hold the person's words).
- It is ready when `GET /health` answers (`503` while loading, `200` ready) within 20 s, and then
  **every socket listening on its port belongs to that very child** (its process id:
  `machine::listener_is_only`, from `/proc` on Linux, `lsof` on macOS, `netstat -ano` on Windows),
  and the child is still alive. A port another program took between the shell choosing it and the
  runtime binding it, of this user or another, is never handed the key or a word.
- **On macOS it is started responsible for itself** (`posix_spawn` with
  `responsibility_spawnattrs_setdisclaim`, as Chromium and Qt Creator start their children): the
  system's privacy permissions (files, camera, microphone, automation) are then asked for and kept
  by the runtime, never inherited from Sovrium. It inherits none of the shell's open files
  (`POSIX_SPAWN_CLOEXEC_DEFAULT`) and starts with default signal handling.
- It is started at launch when it is the kept choice, or by the first frame that needs it; never on
  a window command's thread (D6). It stops when another AI is chosen and when the app quits
  (`RunEvent::Exit`): `SIGTERM`, a 5 s grace, then a kill, by the child's own handle. Once the quit
  has begun, nothing starts it, and a quit never waits on a start under way: the start polls the
  quit while it hashes and while it waits, and stops its own child.
- **A child that ends on its own is watched, not polled.** Each child the supervisor keeps gets a
  thread blocked in `waitid(P_PID, pid, WEXITED | WNOWAIT)` (`own_runtime_process::wait_ended`),
  which does not reap it, so its process id cannot be reused while the supervisor holds it. When
  it returns, `Supervisor::withdraw_exited` decides under the lock a stop takes: if the child is
  still the one kept, the generation it was kept in is unmoved and Sovrium is not quitting, it
  ended on its own (a crash, a kill from outside). It is then withdrawn as a stop would (the
  generation moved, the child taken out and reaped) and its model is latched as not to be started
  again by a frame (R10: no restart loop on a model that keeps crashing); the next write of the
  kept choice clears the latch ("Try again" saves the same choice again). A stop the shell asked
  for (another AI kept, a withdraw, `stop_unless_chosen`) or the quit (`stop_all`) moved the
  generation or set the closed flag first, so the thread finds it unwanted and does nothing. A
  start that finds the kept child ended before the thread spoke takes the end in the same way,
  once, and starts nothing; the thread then finds the generation moved. Unix only: nothing runs
  on Windows (D1).

### D6 — The builder reaches it through the existing `openai-compatible` frame

The choice is kept as kind **`sovrium-local`**, with the model id and no address. It never goes on
the wire as it is: when a `provider` frame is written and the runtime runs, the frame is the
existing `openai-compatible` one (`baseUrl` `http://127.0.0.1:<port>/v1`, `model` the alias,
`apiKey` this start's key). The engine checks it as it checks every loopback server (owner first,
then the model list) and calls it through the existing OpenAI-compatible path and the provider
precedence resolver. **No frame kind, no engine change, no second validator to keep in step.** A
Rust test passes the frame through `builder_channel::check_inbound`, the mirror of the engine's
schema.

The frame path is taken by window commands, so it never waits: a runtime that is not running is
started on a thread of its own, which hands the frame to every builder once it listens. Until then
the builders hold no AI (`provider: null`), and a request answers `no-provider` in the person's
words. A runtime that ended on its own (D5) is not started by a frame: the builders hold no AI
until the person keeps the choice again.

### D7 — The shell's three commands, and phase 1's event

| Command              | Does                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| `own_runtime_status` | What is offered here: each model with licence and size, the runtime's size, what is installed    |
| `own_model_install`  | Download or resume, check, install; then keep the model as the AI choice and hand it to builders |
| `own_model_cancel`   | Stop the download; what was fetched stays for a resume                                           |

An install sends `local-model:progress`, phase 1's event, with the same tag and phases
(`downloading` with runtime and model bytes summed, `verifying`, `ready`, `failed`). Its failure
codes are phase 1's (`interrupted`, `cancelled`, `no-space`) plus `damaged` and `not-offered`. An
app pane reaches none of the three.

A start of the runtime (D6) sends `own-runtime:state` to the same windows, never to an app pane:
`{ "model": "<catalogue id>", "state": "starting" }` when the start's thread begins, then
`"running"` once every builder holds the frame, or `"failed"` with `"code"` (`not-started`,
`not-offered`, or `cancelled` when another AI was chosen meanwhile). A runtime that, once running,
ends on its own (D5) sends `"failed"` with `"exited"`, after the kept choice was announced again in
its order (so every builder already holds no AI), and only while that model is still the kept
choice; the window words it "Your AI stopped on this computer. Try again, or choose another AI in
Settings." A quit, or a stop the shell asked for, sends nothing. It
carries no path, address or key, and no command answers it: a window that opens during a start
learns the running model from `own_runtime_status`. A stop (another AI chosen) moves the
supervisor's generation; a start decided under an earlier one stops its own child instead of
keeping it.

Every write of the kept choice sends **`ai-choice:changed`** to the same windows, never to an app
pane: `{ "choice": { "kind": "<kind>", "model": "<model>" } }`, or `{ "choice": null }` when none is
kept. Nothing else: no address, no key. It is sent by `ai_choice_write` (any kind), by phase 1 when
a downloaded local model is kept, and by `own_model_install` when it keeps the installed model; a
removal of the kept choice sends it with `null` (no command removes the choice today: forgetting a
key leaves the choice kept). The value is read from the store at the moment it is sent, so the last
event names the choice kept last; a window reads `ai_choice_read` again on it.

**One order for the kept choice.** One lock in the shell (`builders::in_choice_order`) gives each
step its place, and every `provider` frame carries its place: a builder never takes a frame older
than the last it took, so the frame it holds last is always the kept choice's, whichever frame was
read faster. Under the lock run only what must be read in order: the kept choice from the store,
a "no AI" frame (`provider: null`) handed to every builder at once and queued first, then the event
above, so a window told the new choice can never send before the builders hold no AI,
a new window's place once its builder has joined the running ones, and a finished start's
re-checks and hand-over. What may wait runs outside it: the keychain (which can wait on the
person), the checks of a server on this computer, starting a builder, and writing to one. The
kept choice's own frame is then read and handed over at the same place. A choice that yields no
frame (none kept, the own runtime not running yet or failed to start, a local server the shell
cannot confirm, a key the keychain does not give) leaves every builder holding no AI: nothing is
ever sent to the AI kept before. A new window's first frame follows the same rule, read on a
thread of its own; nothing after `hello` is written to that builder until it is given.

Each builder's frames go through a queue of its own, written by a thread of its own, which keeps
them in order and holds one `provider` frame at most: a builder that stops reading holds up only
its own frames, never a window opening, another builder or the order. **Tauri's `tracing`
feature must never be enabled**: its `eval_script` waits on the main thread, and a sync command
running there (`open_project`) reaches the lock, so the two would wait on each other for ever.

A start that finishes re-checks, under that lock, that it is still wanted (the generation) and
that the kept choice is still that model of the own runtime; only then does it hand its frame
over and send `running`, so `running` is never sent for a frame the builders do not hold.
Otherwise the start reads as `failed` with `cancelled`. The stop that gives the runtime's memory back when another AI
is kept runs on a thread of its own (a stop may wait for the child to end), and reads the kept
choice under the same lock when it runs: a stop that runs late never cancels a start of the own
runtime kept since.

**What keeps these events out of an app pane** is the pane's lack of any capability, not the label
filter of `emit_to`: Tauri delivers an event sent to one label to every listener registered for
any target, whatever the label, so any page allowed to listen would hear `own-runtime:state`,
`local-model:progress` and `ai-choice:changed`. A pane holds no capability and cannot listen;
`core:event` (and `core:default`, which carries it) must never be granted to a pane. The
description of `capabilities/default.json` says the same.

**A model in place is removed only on a verdict.** The install hashes a model file already in
place (D4); only a hash that read the whole file and found other bytes removes it. A hash that
stopped (the file could not be read, the install was cancelled, Sovrium is quitting) leaves the
file as it is and ends the install (`interrupted`, `cancelled`), so the next install hashes it
again.

### D8 — What is tested, and how

`desktop/src-tauri/src/own_runtime_tests.rs` runs the whole chain with nothing real: a download
server on loopback (with `Range`, a cut, an oversize answer), a throwaway Ed25519 key writing
minisign's formats, and a **fake `llama-server`** — a shell script inside a tar.gz built by the
test, which records its command line and environment, then becomes the test binary answering
`/health` and, for the key's holder only, `/v1/models`. Proven: install and start on loopback with
the key; the frame passes the contract mirror; resume after a cut; a sha256 mismatch and an
oversize answer deleted; a forged signature never unpacked; an unsigned catalogue downloads
nothing; a runtime file or a model changed after install, an extra file in the runtime's folder
and a link moved are never executed or loaded; a right-sized wrong model already in place is
hashed and replaced, and one that cannot be read is kept and nothing is downloaded over it; a model
found wrong is hashed once; a model id outside the catalogue sends no
request; a quit during a start returns at once and the start ends itself; no start after the quit;
on macOS the runtime answers for itself (`responsibility_get_pid_responsible_for_pid`). Without
the key, the fake answers what upstream answers at b13548: `/health` and `/v1/health` only. No model and no runtime is
downloaded, and no real `llama-server` runs, in CI. `builders.rs` proves the order of D7 with
builders and windows in memory: a start that finishes while another AI is kept leaves the builders
holding the new AI, its frame and `running` first; a start finished after another AI or another
model was kept, or no longer wanted, sends neither; `ai-choice:changed` carries the kind and the
model only (no `baseUrl`), or `null`, and is sent after the "no AI" frame and before the kept
choice's own frame; a choice that yields no frame
(the own runtime starting, a key not given, a local server not confirmed) leaves the builders
holding no AI and nothing after; a "no AI" read before a start handed over never replaces the
start's frame; a read that waits on the person never holds the order; a stop that runs late never
withdraws the runtime while it is the kept choice; a local choice kept where no owner can be named
is never read and leaves the builders holding no AI, and keeping one there is refused.
`own_runtime_tests.rs` also proves the watcher on the fake runtime: killed from outside by its
process id, it is withdrawn, the builders drop its frame before the windows are told and are
handed nothing after, `failed` with `exited` is sent once, a frame does not start it again until
the choice is kept again; a stop or a quit the shell asked for announces nothing and sends no
`exited`. Where no owner can be named the status is `unchecked-system`, and the shipped catalogue
holds no 3B. `builder_tests.rs` proves the queue against
real child processes: nothing after `hello` before the first frame, never an older frame, and a
builder that stops reading holds up neither another builder nor its own stop.

### D9 — The gate: `Own Runtime Catalogue Drift`

`scripts/drift/check-own-runtime-catalogue.ts` holds the shipped catalogue to D2's rules (the
decoder's too: known fields only, an `https` source page, a 40-hex commit, a context in range, a
key equal to `PINNED_SIGNING_KEY`, an empty string never counted as a key or a signature) from the
TypeScript side too (the shell's own check runs only in `cargo test`, which the quality pipeline
does not run), and to one more: every model id must be one of the model step's proposed tags in
`local_models.rs`. Skip flag `--skip-own-runtime-catalogue`.

---

### D10 — A runtime never outlives the shell that started it

A quit stops the runtime (D5). For a shell that is killed or panics (`panic = "abort"`), the choice is:

- **A process-id file checked at the next launch** (all systems): ends a runtime left by a
  previous shell, after confirming the process is that runtime's program by its path, so a reused
  process id is never killed.
- **A Windows job object with kill-on-close**, where Windows offers the runtime.
- **Linux `PR_SET_PDEATHSIG` is not used**: the signal follows the death of the _thread_ that
  started the child, and the shell starts the runtime from short-lived threads (D6), so the runtime
  would be killed the moment its start returned.

## What the runtime is held to

| Case                                                                   | What holds it                                                                                                                                                                                                |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A network attacker or a hostile mirror serves another runtime or model | sha256 pinned in the binary; signature over the runtime archive; both before open, execute or load                                                                                                           |
| A compromised upstream release page                                    | The catalogue pins one tag, commit and sha256; a new release changes nothing until a catalogue edit is reviewed and signed                                                                                   |
| Downgrade or redirect to `http`                                        | `https_only`, redirects only to `https`, at most five                                                                                                                                                        |
| A server that never ends, or sends forever                             | Idle timeout; bytes past the catalogue size deleted                                                                                                                                                          |
| An archive that writes outside its folder (zip slip, link, hard link)  | D4's unpacking rules; the whole staging folder removed on any refusal                                                                                                                                        |
| A runtime or model file damaged or left stale on disk                  | Receipt (files, links, nothing unlisted) re-checked before every start; a model in place hashed before it is kept or loaded                                                                                  |
| Another program takes the runtime's port before the runtime binds it   | Every listener on the port must be the child's own process id, and the child alive, before the key or a word is sent                                                                                         |
| Another program or a web page calls the model                          | `127.0.0.1` only; per-start key on every route but `/health` and `/v1/health` (upstream's public list at b13548); `--cors-origins localhost` refuses cross-origin requests with `403`; no web page, no slots |
| A person's environment reconfigures the runtime (`LLAMA_ARG_HOST=…`)   | Environment emptied before the start                                                                                                                                                                         |
| The key read from the command line by another user                     | The key is in the environment, never in argv                                                                                                                                                                 |
| A model or the chat names a file to load or a URL to fetch             | Every path and URL comes from a catalogue row; the commands take a model **id**, looked up in the catalogue; `--offline`, no tools                                                                           |
| A start racing the quit leaves an orphan                               | `closed` flag checked before and after the checks, polled while hashing and while waiting, and read under the lock `close` takes; `sidecar::quitting()` honoured                                             |
| A catalogue edit swaps the signing key                                 | The key is pinned in the shell's code; a catalogue naming another key is refused by the shell and by the gate                                                                                                |

**What answers without the key**: the health routes alone (`/health`, `/v1/health`).

**Lifetime.** The runtime runs until the app quits or another AI is chosen, and it listens on
loopback with a key nobody else holds. An install interrupted by a quit resumes from the `.part` when
the person presses again.

---

## What the catalogue needs before the runtime is offered

1. **The signing key.** The runtime is offered only when the catalogue holds a public signing key
   and a signature for each build; until then the shell reports it as `unsigned` and does not offer
   it. The key is a minisign key of its own, kept under ADR-036 D8's custody, and the public key and
   the signatures go in one reviewed commit.
2. **Where the builds are hosted.** The catalogue names the upstream GitHub release assets. Moving
   them behind a redirect, as ADR-036 D8 does for the installers, changes only the `url` fields.
3. **The model list.** Shipped: Mistral AI's Ministral 3 Instruct 2512 in 8B and 14B, Q4_K_M,
   Apache-2.0, from Mistral AI's own GGUF repositories. The 3B row was removed (DEC-1971: below
   the bar for changing an app; it never shipped, the runtime being unsigned). Qwen 3.5 9B
   (Apache-2.0) is in phase 1's list but has no official GGUF, so it is not offered here. Sizes on
   disk:

   | Item                    | Download |
   | ----------------------- | -------- |
   | Runtime, macOS arm64    | 17.9 MB  |
   | Runtime, Linux x86_64   | 24.8 MB  |
   | Runtime, Windows x86_64 | 27.7 MB  |
   | Ministral 3 8B          | 5.20 GB  |
   | Ministral 3 14B         | 8.24 GB  |

   The context size is 16 384 tokens.

---

## Consequences

- A person with no Ollama gets a local model in one step, free (ADR-020 D1), once the catalogue is
  complete and the screens exist.
- The shell carries a downloader, an unpacker and a supervisor of its own: four modules, each
  testable without a window.
- The engine is unchanged: the own runtime is one more loopback OpenAI-compatible server.
- The screens are `product-surface-pilot`'s: until it adds the choice between Ollama and the own
  runtime, the sentences for `damaged` and the "not yet offered" state, nothing calls the three
  commands.

## Upstream facts, checked on 2026-12-20 (metadata only, nothing downloaded)

- llama.cpp release `b13548` (commit `18e1bd7e513971330432b4d0f5b217cf5237dbc1`), assets and
  sha256 from the GitHub releases API's `digest` field. Releases are prereleases tagged `bNNNNN`,
  several a day; there is no macOS x86_64 build; archives are not code-signed upstream.
- `tools/server/README.md` at that tag: `--host` defaults to `127.0.0.1`; `LLAMA_API_KEY` is the
  key's environment form; `--no-ui`, `--no-slots`, `--offline`, `--alias`, `--jinja`,
  `--cors-origins` exist; `GET /health` is public and answers `503` while loading; server tools
  and `--connect` are off by default.
- Hugging Face API: `mistralai/Ministral-3-{8B,14B}-Instruct-2512-GGUF`, licence
  `apache-2.0`; sizes and sha256 from their LFS pointers at the pinned commits.
