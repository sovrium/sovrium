# Desktop bundle tier (`bun run test:desktop:bundle`)

> **Purpose**: run the BUILT desktop app (its real windows, its child app pane, its bundled
> engine and the real builder) and check what a person sees, with a fake local model as the AI.
> **Command**: `bun run test:desktop:bundle [--build | --build-only] [--show] [--allow-stale] [--exe <path>] [-- <spec file> [--grep <ID>]]`
> **Decision**: [ADR-015 A1](../../architecture/decisions/015-packaging-tier-binary-testing.md#a1-2026-12-19--the-desktop-bundle-tier-drives-the-built-desktop-app).
> **Gate**: none. Not a step of `bun run quality`; its specs skip in every other run.
> **Platforms**: macOS (run by hand today); Linux and Windows compile, CI job is a follow-up below.

## At a glance

| Piece                                                                | Path                                                                    |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| The runner (Effect, over `scripts/lib/effect/`)                      | `scripts/dev/desktop-bundle-run.ts`                                     |
| The Playwright configuration (no global setup, 1 worker, no retries) | `playwright.desktop-bundle.config.ts`                                   |
| The harness: `desktopBundle` fixture, `DOM`, `reachChat`             | `specs/fixtures/desktop-bundle.ts`                                      |
| The specs (tag `@desktop-bundle`)                                    | `specs/desktop/bundle/*.spec.ts`                                        |
| The driver inside the shell (Cargo feature `scripted-ui`)            | `desktop/src-tauri/src/scripted_ui.rs`                                  |
| The build wrapper's overlay for a scripted build                     | `desktop/tauri-cli.ts` (`scriptedOverlay`)                              |
| The shipped-artefact refusal                                         | `scripts/build/smoke-desktop-app.ts` (`scriptedUiRefusal`) and its test |
| The fake model                                                       | `specs/fixtures/fake-llm-server.ts`, `fake-llm-ollama.ts`               |

## Running it

```bash
bun run test:desktop:bundle --build                                   # build the scripted bundle, then every spec
bun run test:desktop:bundle                                           # every spec, on the bundle already built
bun run test:desktop:bundle -- specs/desktop/bundle/panel-rail.spec.ts --grep <ID>
bun run test:desktop:bundle --show -- <spec file>                     # windows visible, for a person watching
```

- `--build` runs `build:binary:ensure`, removes whatever sidecar is staged (`desktop:check`
  stages a placeholder; the stager leaves a staged file alone), stages `./sovrium`, then
  `tauri build --debug --features scripted-ui` with the platform's bundle (`app` on macOS,
  `appimage` on Linux, the bare executable on Windows), and writes
  `desktop/src-tauri/target/debug/bundle/scripted-ui-stamp.json`.
- A run refuses (exit 2) when there is no bundle, or when the stamp no longer matches the
  desktop tree and the engine's build inputs. Rebuild with `--build`; `--allow-stale` is for a
  person who knows the change cannot matter, never for CI.
- The run goes through `scripts/dev/e2e-run.ts` (the caffeinated wrapper, the per-worktree E2E
  lock). A few files take no machine lock: the tier starts no shared server.
- Timings on a loaded Apple silicon laptop: engine binary already fresh, `--build-only`
  about 1 to 2 minutes (the debug shell about 30 s warm, the bundle copy of a 336 MB engine);
  a launch to the ready step 3 to 4 s; Welcome to a working chat with the fake model about 5 s;
  a quit 1 s.

## How a spec drives the app

```ts
import { test, expect, DOM, byTestId, reachChat, WINDOW } from '../../fixtures/desktop-bundle'
import { startFakeLlmServer } from '../../fixtures/fake-llm-server'

test('...', { tag: ['@spec', '@desktop-bundle'] }, async ({ desktopBundle }) => {
  const llm = await startFakeLlmServer({ script: [/* turns */], ollama: { installed: [] } })
  try {
    const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
    await reachChat(app)
    await app.waitFor(WINDOW.main, DOM.type(byTestId('chat-input'), 'Keep a list of my suppliers'))
    await app.waitFor(WINDOW.main, DOM.click(byTestId('chat-send')))
    await app.waitFor(WINDOW.main, DOM.has(byTestId('change-card')), 120_000)
    const { panel, pane } = await app.geometry(WINDOW.main)
    expect(pane?.x).toBe((panel?.x ?? 0) + (panel?.width ?? 0))
  } finally {
    await llm.close()
  }
})
```

- A webview is named by its label: the panel of window `main` is `main`, its app pane
  `pane-main` (`WINDOW.paneOf`); a second window is `app-1`, its pane `pane-app-1`.
- `eval` and `waitFor` take the BODY of an async function and must `return` a plain value (a DOM
  node is refused with a sentence, not a hang). `waitFor` repeats until the value is truthy; a
  thrown error counts as "not yet". A document that changes under a script (the engine
  live-reloads the pane on a config change) answers "the page changed", never a timeout.
- `geometry(window)` answers the native rectangles in logical pixels (`window`, `panel`, `pane`,
  `scale`): what the shell actually laid out, which the mocked panel specs cannot see. Assert
  against `geometry().window`, not the size asked: the screen may clamp it (1600x1000 became
  1600x949 here).
- `launch({ home })` relaunches on the same computer (pass `app.home` after `app.quit()`). One
  app at a time: the scripted build has one single-instance lock.
- Every launched app is quit at teardown, then its process group killed by PID if it has not
  exited within a minute. A failed test gets the app's output attached.
- `launch({ pickFile })` answers the scripted build's file picker with a file (an absolute path,
  or a name under `specs/fixtures/desktop-exports/`), taken by the first pick; `app.pick(file)`
  places the next one. No system dialog opens.
- `launch({ openLink, answerLink })` starts the app with a `sovrium://` link and answers its
  native confirmation (`yes`, default `no`). Both go through the session folder, never through
  the operating system, whose handler may be another copy of the app.
- `app.endBuilder()` ends the app's builders (`sovrium assist`) by PID, as a crash would; it
  answers how many it ended.
- `app.testSecrets()` reads the scripted build's store of passwords and keys (test values only;
  a scripted build never touches a keychain).
- A fake Ollama pull with `resumable: true` keeps the step it reached when the client hangs up,
  and the next pull of that name continues from there, as Ollama continues a partial download.

## The driver and its protocol

The harness creates a private session folder (`0700`) and launches the shell with
`SOVRIUM_DESKTOP_SCRIPT=1` and `SOVRIUM_DESKTOP_SCRIPT_DIR=<folder>`. The shell writes
`ready.json`, then for each `in/<n>.json` (written whole: a temporary file renamed in place) runs
the step and writes `out/<n>.json` whole (`{ n, ok, value | error, elapsedMs }`). Steps: `windows`,
`geometry`, `eval`, `wait`, `resize`, `close`, `cookies` (attributes only, never a value), `quit`.
Before launch the harness may also write, each read once by the shell: `pick.txt` (the next file
picked), `open-link.txt` (the launching link) and `link-answer.txt` (`yes` confirms it). The
shell keeps a scripted run's passwords and keys in `test-secrets.json` there.
Each step has a deadline (default 30 s, at most 10 min); the session has one (default 20 min),
after which the app exits with code 3. The harness waits on the answer file with `fs.watch` and a
deadline, and stops waiting the moment the process ends.

| Variable                                                                                   | Read by                     | Meaning                                            |
| ------------------------------------------------------------------------------------------ | --------------------------- | -------------------------------------------------- |
| `SOVRIUM_DESKTOP_SCRIPT`                                                                   | the shell (scripted build)  | must be `1` to arm                                 |
| `SOVRIUM_DESKTOP_SCRIPT_DIR`                                                               | the shell (scripted build)  | the session folder; owned by the user, mode `0700` |
| `SOVRIUM_DESKTOP_SCRIPT_DEADLINE_MS`                                                       | the shell                   | the session deadline                               |
| `SOVRIUM_DESKTOP_SCRIPT_SHOW`                                                              | the shell                   | `1` keeps windows visible                          |
| `SOVRIUM_DESKTOP_SCRIPT_OLLAMA_URL`                                                        | `machine::ollama_default()` | the local model's address (loopback only)          |
| `SOVRIUM_DESKTOP_BUNDLE_TIER`, `SOVRIUM_DESKTOP_BUNDLE_EXE`, `SOVRIUM_DESKTOP_BUNDLE_SHOW` | the fixture                 | set by the runner                                  |

### It does not take the screen

- macOS: no Dock icon or menu (`ActivationPolicy::Prohibited`), the menu-bar icon hidden, each
  window ordered in WITHOUT activation (`orderFrontRegardless`: under `Prohibited`,
  `makeKeyAndOrderFront` orders nothing in and the page goes hidden, with no `requestAnimationFrame`
  or `ResizeObserver`), alpha 0, click-through, no shadow; each `WKWebView` has occlusion
  detection off, so it renders on another Space or behind a full-screen window. No focus is
  taken (`document.hasFocus()` is false in a run).
- No permission is asked: no Accessibility, no Screen Recording, no Keychain (the local-model
  path writes no key).

### It cannot drive a shipped app

Four fences, each with its proof (ADR-015 A1 §3): the module is compiled only with the
`scripted-ui` feature (a featureless shell carries its marker zero times); `tauri-cli.ts` refuses
a scripted build with a signing identity or an updater key and gives it the test identifier
`com.sovrium.desktop.scripted`; the driver arms only under that identifier, with the variable set
and a private folder of the current user; and `smoke-desktop-app.ts`, run by CI and the release
on every desktop bundle, fails an executable carrying the marker, while its test fails if a
workflow, a release script, `tauri.conf.json` or the crate's default features name the feature.

### Isolation

Each launch: a fresh HOME with `Library/Application Support/com.sovrium.desktop.scripted`
(macOS), the XDG folders (Linux) or `AppData` (Windows), settings seeded with
`{"settings":{"checkUpdates":false}}` so the updater makes no request, `-AppleLanguages (en)`,
an environment built from scratch (no inherited key or token). The fake model binds port 0 on
loopback; its address reaches the shell through `SOVRIUM_DESKTOP_SCRIPT_OLLAMA_URL`. The worktree's
`.env.local` ports are not used: they belong to the servers the ordinary suite starts, which
this tier does not, and port 0 cannot collide with a peer.

## Troubleshooting

| Symptom                                                   | Cause                                                                                                                                  |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `refused: the bundle is older than the tree`              | `desktop/` or the engine changed since `--build`. Rebuild.                                                                             |
| The model step waits forever on "Getting the model ready" | the fake's `/api/version` must carry `content-length`; the shell reads a non-chunked body (fixed in `fake-llm-ollama.ts`, 2026-12-19). |
| `wait failed: not true within N ms (last value ...)`      | the selector never matched; the last value is the page's own answer. Re-run with `--show`.                                             |
| `the page changed before the script answered`             | the document was replaced (a navigation or the engine's live reload): wait again on the new document.                                  |
| `the value is not JSON`                                   | the body returned a DOM node or a cyclic value: return a plain value.                                                                  |
| The app exits with code 3                                 | the session deadline passed.                                                                                                           |
| `scripted-ui: refused` in the output                      | wrong identifier, folder not private or not yours, or `SOVRIUM_DESKTOP_SCRIPT` unset.                                                  |

## CI follow-up (Linux)

Not wired: no runner has run it yet, and a workflow that has not been run on its host is a
guess. The job to add to `.github/workflows/desktop-build.yml` once it has been tried on an
`ubuntu-22.04` runner:

```yaml
desktop-bundle-tier:
  if: false # enable after a first green run on the runner
  runs-on: ubuntu-22.04
  timeout-minutes: 45
  steps:
    - uses: actions/checkout@<pinned sha>
    - uses: oven-sh/setup-bun@<pinned sha>
    - run: sudo apt-get update && sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev xvfb
    - run: bun install --frozen-lockfile && bun install --cwd desktop --frozen-lockfile
    - run: bun run test:desktop:bundle --build-only
    # The AppImage is extracted, as the smoke step does (no FUSE 2 on the runner).
    - run: |
        cd desktop/src-tauri/target/debug/bundle/appimage
        ./*.AppImage --appimage-extract >/dev/null
    - run: xvfb-run -a bun run test:desktop:bundle --exe "$PWD/desktop/src-tauri/target/debug/bundle/appimage/squashfs-root/usr/bin/sovrium-desktop"
```

Open questions for that first run: whether WebKitGTK renders child webviews under `xvfb` with
the window not mapped (the driver does not hide windows on Linux yet), and the `windows` crate's
equivalent of the occlusion switch on Windows (WebView2 keeps rendering a hidden window, so it
may need none).
