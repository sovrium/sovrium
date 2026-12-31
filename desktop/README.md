# The Sovrium desktop shell

A native window and a tray item that supervise the Sovrium engine as a child process. The shell
reimplements nothing: it starts the engine binary, waits for it to serve, and shows what it serves.
Every capability the app has is a capability the binary already had.

Closing the window does not stop the engine — the window hides and the tray becomes the app. That is
deliberate: the point of the product is to edit the configuration in another application and watch
the change appear, which cannot happen if closing the window kills the server.

## Layout

| Path                                 | What it is                                                                |
| ------------------------------------ | ------------------------------------------------------------------------- |
| `src/`                               | The shell's own UI — TypeScript and Vite; React for engine components     |
| `src/engine-ui.css`                  | The Tailwind entry for the engine components the shell compiles           |
| `src/harness/`, `harness.html`       | The UI test harness's pages and IPC mock (`--mode harness` builds only)   |
| `vite-plugin-engine-source.ts`       | `@/` into the engine's `src/`, and the fence on what may come along       |
| `src-tauri/src/`                     | The Rust side: sidecar supervision, tray, settings, deep links, nav guard |
| `src-tauri/tauri.conf.json`          | Window, CSP, updater endpoint, and everything the installers carry        |
| `src-tauri/entitlements.plist`       | The macOS entitlements the engine sidecar needs, JIT included             |
| `src-tauri/shell.entitlements.plist` | The app shell's macOS entitlements: none, on purpose                      |
| `tauri-cli.ts`                       | The `tauri` script: keeps the engine out of Tauri's macOS signing pass    |
| `src-tauri/windows/hooks.nsh`        | NSIS install hooks                                                        |
| `src-tauri/app-icon.svg`, `icons/`   | The app icon's source, and every icon generated from it                   |
| `package.json`, `bun.lock`           | This directory's own dependencies — it does not share the repository's    |

The shell and the engine are built and shipped separately, and nothing is loaded from the engine at
run time. What crosses is source, at build time: the shell compiles an allow-listed set of the
engine's browser-safe React components rather than rebuilding them (ADR-092 A2). The shell's design
tokens and their Tailwind map arrive as generated CSS files (`src/tokens.generated.css`,
`src/theme.generated.css`, from `bun run build:default-design`), never hand-written.

## Reusing the engine's components

Import an engine component by the engine's own path, exactly as an island does, and load the
Tailwind entry once from the module that mounts the React view:

```tsx
import './engine-ui.css'
import { MessagesView } from '@/presentation/islands/ai-chat-island/messages-view'
```

`@/` resolves into the repository's `src/` in both the Vite build and `tsc`, and React, Base UI,
TanStack Query and `class-variance-authority` come from this directory's `node_modules`, pinned to
the versions the engine resolves, so the shell bundles one React. Three things hold it, and all
three fail the build rather than the app:

- **The allow-list** (`SHARED_DIRECTORIES`, `SHARED_FILES` in `vite-plugin-engine-source.ts`): the
  design recipes, `islands/{ai-chat-island,parts,overlays,disclosure,runtime}/`, the wire contracts
  in `domain/models/api/` and the kernel. A module outside it, reached even transitively, stops the
  build with its path. Nothing from `infrastructure/`, `application/`, `presentation/api/` or
  `presentation/render/` can be added: the builder is reached over IPC (ADR-092 D1).
- **The fence's other rules**, over every engine module the build pulls: no package from the
  engine's `node_modules` (add it here, pinned, so it is bundled once and attributed in the
  notices), no Node builtin or `bun` import, no `process.env` or `Bun.*`, and no `fetch`, socket
  or beacon outside the drain-only `KNOWN_TRANSPORT` list.
- **The scan list** in `src/engine-ui.css`: Tailwind compiles the classes of the directories its
  `@source` lines name, which the fence's unit test holds equal to the allow-list. A new view
  directory of the shell's own gets its `@source` line too.

Adding a directory to the allow-list, a package to `SHARED_PACKAGES`, or a file to
`KNOWN_TRANSPORT` is a change to `vite-plugin-engine-source.ts`, its `@source` line, and both
desktop CI path filters; `bun test ./desktop/vite-plugin-engine-source.test.ts` names any you miss.

## The UI test harness

The shell's front end is tested in Chromium with the Rust side replaced by Tauri's `mockIPC`
(`specs/fixtures/desktop-shell.ts`). `vite build --mode harness` builds `harness.html` (engine
components on fixture data, one page per row of `PAGES` in `src/harness/main.tsx`) and `index.html`
with the IPC mock installed first, into `dist-harness/`, which no installer reads. A spec opens a
page and answers every command from its fixture; an unanswered command rejects, naming itself:

```ts
import { test } from '@/specs/fixtures/desktop-shell'

test('…', async ({ desktopShell, page }) => {
  await desktopShell.open({ page: 'messages-view' }) // harness.html#messages-view
  await desktopShell.open('shell', { responses: { shell_snapshot: {/* … */} } })
  const calls = await desktopShell.ipcCalls() // [{ cmd, payload }, …]
})
```

```bash
bun install --cwd desktop
bun test:e2e -- specs/fixtures/self-test/desktop-shell.spec.ts --grep HARNESS-DESKTOP-SHELL
```

## Prerequisites

Rust (stable, via rustup) and Bun. On Linux you also need the WebKitGTK 4.1 and GTK 3 development
packages; on macOS, the Xcode command-line tools.

## Building and running

```bash
bun install --cwd desktop

# Type-check the UI and the engine sources it compiles, build it and the UI test harness,
# and compile the crate against a placeholder sidecar.
# This is what CI runs; it never produces a bundle.
bun run desktop:check

# The Rust unit tests — pure logic, no window.
cargo test --manifest-path desktop/src-tauri/Cargo.toml
```

To run or bundle the shell for real you first need an engine binary in place. The bundle embeds it
as a sidecar, which Tauri looks for at `desktop/src-tauri/sovrium-<target-triple>`; the file is
gitignored and is never committed.

```bash
# From the repository root: build the engine, then put it where Tauri expects it.
bun run build:binary
bun run scripts/build/stage-desktop-sidecar.ts --from ./sovrium

# Then, from this directory:
bun run tauri dev                               # live-reloading window
bun run tauri build --debug --bundles app,dmg   # a real bundle, quickly
bun run tauri build                             # every target for this platform
```

`bun run scripts/build/stage-desktop-sidecar.ts --placeholder` writes a stub instead. That is enough
to compile and to bundle, and not enough to run — the app will open and do nothing, which is exactly
what a missing or unrunnable sidecar looks like. Use it for build checks only.

Use `bun run tauri`, not `bunx tauri`. On macOS the script hands the engine to the bundler as a plain
file, so Tauri does not re-sign it with the shell's empty entitlements; the engine keeps the signature
made with `src-tauri/entitlements.plist`. A signed build (`APPLE_SIGNING_IDENTITY` set, `-` for
ad hoc) therefore needs the engine signed first, as the build workflows do, and refuses to start when
the staged engine lacks `allow-jit`:

```bash
codesign --force --options runtime --entitlements desktop/src-tauri/entitlements.plist \
  --sign - desktop/src-tauri/sovrium-aarch64-apple-darwin
```

A bundle with only the linker's signature binds no `Info.plist` (`codesign -dv` shows
`Info.plist=not bound` and an identifier like `sovrium_desktop-<hash>`, not `com.sovrium.desktop`),
and macOS then refuses its notification authorization with an error and shows no prompt: a `notify`
step fails and Sovrium never appears under System Settings, Notifications (seen 2026-12-18, ADR-115
M14). So after an unsigned `bun run tauri build --debug` for macOS, `bun run tauri` signs the
finished `.app` ad hoc itself, on its outer layer only, and says so:

```bash
codesign --force --sign - src-tauri/target/debug/bundle/macos/Sovrium.app   # what it runs
```

It never adds `--deep`: that re-signs the engine inside the bundle without its entitlements, and the
engine then runs with its JIT off, about seven times slower (ADR-036 A3). Three cases stay as Tauri
made them: a signed build (`APPLE_SIGNING_IDENTITY` set), a build with `--no-sign` or `--no-bundle`,
and a bundle whose engine is the placeholder, which is not signed at all and so cannot be sealed
(the script warns). A `.dmg` made in the same run was packed before the signature and holds the
unsigned app: open the `.app`, or build the `.dmg` signed.

## The app icon and the tray icon

`src-tauri/app-icon.svg` is the source of the app icon: the Sovrium square mark on the rounded tile
macOS expects (an 824 px tile with 195 px corners, inset 100 px in a 1024 px transparent canvas).
macOS does not round an app icon itself, so the tile carries the shape. The letters and the dot are
the path of `assets/logo/sovrium/avatar.svg`, unchanged and filled, because an app icon must be
opaque.

`src-tauri/icons/tray-template.png` is the macOS menu-bar icon: `assets/logo/sovrium/mark.svg` at
72 px, in black. macOS keeps only its alpha, so the cut-out letters show the bar through them.

After a change to either source, from this directory:

```bash
tmp=$(mktemp -d)

# The app icon: a 1024 px PNG, then every platform's sizes from it.
bun run tauri icon src-tauri/app-icon.svg --png 1024 -o "$tmp"
cp "$tmp/1024x1024.png" src-tauri/app-icon.png
bun run tauri icon src-tauri/app-icon.png
rm -r src-tauri/icons/android src-tauri/icons/ios   # this app does not ship to phones

# The tray icon.
sed 's/#1b1614/#000000/' ../assets/logo/sovrium/mark.svg > "$tmp/tray.svg"
bun run tauri icon "$tmp/tray.svg" --png 72 -o "$tmp"
cp "$tmp/72x72.png" src-tauri/icons/tray-template.png
```

## The installers are not signed yet

Until the Apple and Azure enrolments complete, every lane produces a real, installable bundle that
the operating system warns about:

| Platform | What it does today                                                                   |
| -------- | ------------------------------------------------------------------------------------ |
| macOS    | Ad-hoc signed, not notarized. Gatekeeper reports an unidentified developer.          |
| Windows  | Unsigned. SmartScreen warns on first run and names no publisher.                     |
| Linux    | Unsigned, as is normal there. The AppImage and the `.deb` install without complaint. |

This is not a temporary bug to route around: the signing steps in the release workflow are all
conditional on their secrets existing, so the pipeline degrades instead of failing. Adding the
certificates turns them on with no code change.

What users can check in the meantime is the release key. The `sign-release` job in
`.github/workflows/release.yml` signs every installer with the same Ed25519 key that signs the CLI
archives, and publishes the signature beside it as `<installer>.sig` (the base64 of a 64-byte
signature over the file's exact bytes). The published article "Troubleshooting: the Sovrium App"
teaches users to verify that signature before they get past the Gatekeeper or SmartScreen warning,
and to delete and report a file that does not verify. The full recipe, including the GitHub build
attestation, is in [`docs/infrastructure/release/verifying-downloads.md`](../docs/infrastructure/release/verifying-downloads.md).

## The updater key

The key exists. `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` holds its public half (minisign
key id `60A9BA5B6D43BDD9`), and the private half is the `TAURI_SIGNING_PRIVATE_KEY` release secret.
The key is read when an update is **verified**, so an installed copy only accepts an update signed by
that private key.

The two halves must stay a pair. The release workflow turns `createUpdaterArtifacts` on as soon as the
private key is present, and `tauri build` then refuses a `pubkey` that is not a base64-encoded minisign
public key — an empty one included ("failed to decode pubkey: Missing comment in public key"). That is
how the first release carrying the secret lost its installers, so `cargo test` now pins the shape:
`the_updater_pubkey_is_a_minisign_public_key` in `src-tauri/src/updater.rs` decodes the field, checks
the `untrusted comment:` line, and checks that the key id it names is the one the key carries.

Generating the key was the maintainer's to do once, and nobody else's — no CI job and no agent may do
it. Rotating it would end updates for every installed copy (see below), so the command is recorded
here for the record, not for re-running:

```bash
bun run --cwd desktop tauri signer generate -w ~/.sovrium-updater.key
```

Note the absence of a `--` separator. Tauri's own documentation writes this command for npm, where
`--` is how arguments reach the script; with Bun the arguments pass straight through and a `--` is
handed to the Tauri CLI as an argument of its own, which fails. The command above prompts for the
password, so it never enters shell history.

Paste the **public** half into `plugins.updater.pubkey` as a literal string. It cannot be a file
path. The private half and its password go into the release secrets and an offline copy, because a
lost key ends updates for every copy already installed — there is no revocation and no way to
re-sign an installed base.

The full procedure, the secret names, and what the release pipeline does with each of them are in
`docs/infrastructure/release/release-script.md` and the desktop release checklist beside it.

## What the shell deliberately does not do

It does not edit configuration. There is no field, form, picker or canvas anywhere in this tree that
writes an app's configuration file, and the settings page covers the shell's own settings only — a
fixed port or none, whether to open the app in the default browser instead of this window, and whether
to check for updates at all. Editing happens in the user's own editor or AI client, against the file
on disk, and the engine's watcher applies it.

It also handles no AI credentials: "Connect your AI" reveals a folder and copies a snippet. The
connection is between the user's own tooling and the user's own machine.
