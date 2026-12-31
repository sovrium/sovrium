# Desktop Release Checklist

The operational companion to [`release-script.md`](./release-script.md). That document describes the
desktop machinery — the four lanes, the secret table, the updater manifest, the publish gate. This
one is the runbook for **cutting a release that includes installers**.

Read the machinery there; do the steps here.

## What a cut produces

| Fact                                       | Consequence for the cut                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| No Apple certificate is in the environment | The two macOS lanes sign **ad-hoc** and skip notarization. The `.dmg` installs; Gatekeeper warns.                                                 |
| No Azure signing account is in it either   | The Windows lane produces an **unsigned** installer. SmartScreen warns and names no publisher.                                                    |
| The updater key exists                     | Two `.app.tar.gz`, then five `.sig` files from `sign-release`, one `latest.json`. `Assemble Updater Manifest` must write and upload the manifest. |

A release is **installable everywhere and updates itself from 0.31.1 on**. A version up to 0.31.0
carries no public key and verifies no update: its user downloads a later one by hand, once.

`TAURI_SIGNING_PRIVATE_KEY` and `plugins.updater.pubkey` move together: the secret turns
`createUpdaterArtifacts` on, and `tauri build` refuses an empty key on every lane. `cargo test` fails
on an empty or malformed public key before a cut can.

## 1. Before the cut

- [ ] **The three local cut gates are green, serially, on the exact commit about to be released**:
      `bun run progress --strict`, then `bun run quality --skip-e2e`,
      then `SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression`. The `release: publish` commit is then pushed on a
      `chore/integrate-*` branch first: the ruleset on `main` wants its checks green ([release-script.md](./release-script.md)).
- [ ] `.github/workflows/desktop-build.yml` has been run once via **workflow_dispatch**
      and its five jobs are green: the four lanes, and `macOS engines, one machine`. This is the
      whole point of that workflow: it is the same matrix and the same step order with no secrets,
      so a green run there predicts a green `build-desktop`, and the fifth job predicts
      `build-binary-macos`, which builds both macOS engines on one machine. A divergence discovered on a tag is discovered after the tag is immutable.
      **Dispatching it needs no per-release go**: it publishes nothing and touches no tag.
- [ ] **Know which side of the tag a red run is on.** The release push is usually the first CI run
      on its tree, so a newly SHA-pinned action or a newly registered gate is first exercised there.
      That is safe because `Cut the Release` commits, tags and pushes only in its last
      step, after `CI Result` passed. Ask one question, never the run's colour:
      does `vX.Y.Z` exist on GitHub (`git fetch origin --tags && git tag -l vX.Y.Z`)? **No tag**
      (red before that step): nothing was bumped or tagged and the `release:` commit is
      inert, so route the fix to its owner, push it, then push a NEW empty `release: publish` on top
      under the same go of the maintainer, never amending or force-pushing the earlier one. **Tag exists**
      (red after it): the version is taken, so never push another `release:` commit;
      the skill `recovering-a-release` applies.
- [ ] `bun run scripts/release/analyze-commits.ts --dry-run` shows the desktop announcement. It is a `feat(desktop):` commit, so it drives a minor bump and it is what a
      stranger reads in the GitHub Release notes.
- [ ] The download page's version-less redirects exist and point at
      `releases/latest/download/…`. They are what makes the four installers reachable without
      anybody editing a page per release.
- [ ] When the cut changes how the desktop app updates itself, the update test of
      [§9](#9-testing-one-real-signed-update) has passed on macOS and on Windows with that code.

## 2. What the run must do, lane by lane

`build-desktop` needs all three `build-binary-*` jobs, so the engines exist before any installer is
built. `fail-fast` is off: a red Windows lane does not cancel a good macOS one.

For each of the four lanes, the Actions log is worth reading rather than trusting the green tick.
Confirm, in this order:

1. **Download the engine** — the lane pulls the engine as a **workflow artifact**, not as a release
   download. A 404 here means somebody changed it to fetch from the draft release, which GitHub
   serves as 404 to unauthenticated clients.
2. **Stage the sidecar** — the size logged must be the real engine (of the order of 100 MB), not the
   placeholder stub. A stub bundles and installs and then does nothing at all.
3. **Detect signing secrets** — prints `apple=false`, `azure=false` while neither set of secrets is
   there. Anything else means a secret was added without the rest of its set. The updater key is not
   read here: it lives only in `sign-release` (step 7).
4. **Compose the build config overlay** — always adds `createUpdaterArtifacts`: the build signs
   with a throwaway key generated in the next step, so the payloads come out in Tauri's own layout
   and the real key never enters the build. The bundler then prints a warning that the updater key
   "does not match the public key from `plugins > updater > pubkey`" — EXPECTED, it is the
   throwaway; those `.sig` files are dropped. The build still fails if `plugins.updater.pubkey` is
   not the matching minisign public key.
5. **Build the bundle** — the bundle paths it prints are the assets uploaded under both the versioned
   and the version-less name.
6. **The smoke test for that OS** — the step that matters most. It launches what a user downloads and
   makes its own HTTP request against the engine's port on both loopback families. Two defects exist
   only here, and both present as "the app opens and does nothing": a sidecar the bundle cannot find,
   and a sidecar it finds but cannot execute. What each lane
   needs for it is in the next section.

Then, after the matrix:

7. **Sign Release Assets** (`sign-release`, environment `release`) — signs the five CLI archives and
   the combined checksums (`Public key (raw, base64): …` must equal the embedded key), then the five
   updater payloads with the real updater key, each verified against `plugins.updater.pubkey` before
   it is written. A key that is not that pubkey's private half is REFUSED here, by name, and so is an
   absent key.
8. **Assemble Updater Manifest** — it must download the `updater-sigs` artifact from step 7 and
   print a `latest.json` with all five entries (`darwin-aarch64`, `darwin-x86_64`,
   `windows-x86_64`, `linux-x86_64`, `linux-x86_64-deb`), each a `signature` and a `url` on this
   tag — the macOS ones pointing at the `.app.tar.gz`, not the `.dmg`. When every lane is green, a
   missing `.sig` fails the job rather than writing a partial manifest. After a red lane it prints
   `LEFT OUT` for the platforms that did not build.
9. **Publish GitHub Release** — its asset check requires the 5 engine archives, the 10 desktop assets
   and `latest.json`, and it must print "Desktop lane succeeded — its 10 installer assets, their
   signatures and latest.json are required". After a red desktop lane it fails instead, and the
   release stays a draft.

**A failed desktop lane blocks the release**, engine included, because GitHub locks the assets of a
published release for good. Repair the cause and re-run the failed lanes
(`gh run rerun <run> --repo sovrium/sovrium --failed`). If an engine fix cannot wait, the maintainer may
publish without the failed lanes by naming the tag in the variable `RELEASE_WITHOUT_FAILED_DESKTOP`:
the steps, and what users of the missing platforms then get, are in
[`release-script.md`](./release-script.md#what-a-failed-desktop-lane-does-to-the-release).

### What each lane needs

- **macOS x64 runs on `macos-15-intel`.** Bun's darwin-x64 build needs AVX, which Rosetta 2 does not
  emulate, so the x64 smoke cannot run on an Apple silicon runner. The lane is also where the
  darwin-x64 engine is executed: `build-binary-macos` cross-compiles it on the arm64 runner and
  smokes only the arm64 one.
- **Linux launches `$ROOT/AppRun`**, never `squashfs-root/usr/bin/sovrium-desktop`: WebKitGTK's helper
  path is relative and resolves only after AppRun's `chdir("$APPDIR/usr")`.
- **Windows needs `home/AppData/Local` to exist** under the redirected `USERPROFILE`:
  `tauri-plugin-log` asks for the log folder through a call that verifies it. The smoke test creates
  it (`scripts/build/smoke-desktop-app.ts`).
- **The Linux lane builds `appimage,deb` and smokes the AppImage.** The `.deb` facts of §3 are read
  off the log.

### The distribution jobs, after every release

A grey job reads as a green run. A job with no `if:` defaults to `success()` over its whole ancestor
chain, not over its direct `needs`, so each distribution job carries an explicit
`!cancelled() && <its direct need> == 'success'`. A release published without its failed desktop
lanes, by the override above, is therefore distributed like any other.

- [ ] `brew info sovrium` and the Scoop manifest name the version just published.
- [ ] Every distribution job ran (`update-homebrew`, `update-scoop`, `verify-install-scripts`,
      `verify-updater-manifest`). If one is grey, read its `if:` rather than assuming the skip
      was correct.

**Repairing a release whose distribution was skipped:**

| Skipped job               | Repair                                                   |
| ------------------------- | -------------------------------------------------------- |
| `update-homebrew`         | `update-taps-manual.yml` (`target: homebrew`, or `both`) |
| `update-scoop`            | `update-taps-manual.yml` (`target: scoop`, or `both`)    |
| `verify-install-scripts`  | re-run the job; it only asserts                          |
| `verify-updater-manifest` | re-run the job; it only asserts                          |

```bash
gh workflow run update-taps-manual.yml --ref vX.Y.Z -f version=X.Y.Z -f dry_run=true   # inspect
gh workflow run update-taps-manual.yml --ref vX.Y.Z -f version=X.Y.Z                   # push
```

Dispatch it on the release's TAG, never `main`: the job runs in the `release` environment, which
admits `v*` tags only, so a `main` run is refused before its first step. It checks out the **tag's**
tree, so the generator that runs is the one that shipped with the release it describes, and it is
idempotent: run against an already-correct release it prints "No changes" and exits green.

> **Point it at the LATEST published release.** It compares no versions: it writes whatever it is
> given, so an older one points the tap and the bucket back at it.

## 3. Linux, specifically

Two Linux facts are worth a look at the log:

- The `.deb` declares WebKitGTK 4.1, GTK 3 and the tray library, each as a pair of alternatives
  because Debian renamed GTK and the tray library on newer releases. `dpkg -I` on the produced
  package should show a `Depends:` line naming all three. Without it the package
  installs cleanly and then fails to launch.
- The tray library is loaded with `dlopen` at startup and the process **panics** if neither
  `libayatana-appindicator3` nor `libappindicator3` can be found. The AppImage carries its own copy;
  the `.deb` asks for one. A linker-level dependency scan cannot see a `dlopen`.

## 4. What a user sees, and where they are sent

| Platform | First run                                                                                           |
| -------- | --------------------------------------------------------------------------------------------------- |
| macOS    | "Sovrium can't be opened because Apple cannot check it for malicious software." Right-click → Open. |
| Windows  | A SmartScreen "Windows protected your PC" dialog naming no publisher. More info → Run anyway.       |
| Linux    | No warning. The AppImage needs its executable bit; the `.deb` installs through the package manager. |

The published article that explains each of these to a user is **Troubleshooting: the Sovrium App**.
Check before announcing that the download page links to it, in both locales.

## 5. The updater key — the maintainer's, and nobody else's

No CI job and no agent may generate this key. Custody is the decision, not a step.

```bash
bun run --cwd desktop tauri signer generate -w ~/.sovrium-updater.key
```

- **No `--` separator.** Tauri's documentation writes this for npm, where `--` is how arguments reach
  a script. Under Bun the arguments pass straight through and a `--` reaches the Tauri CLI as an
  argument of its own, which fails with `unexpected argument`.
- The command **prompts** for a password, so it stays out of shell history. `--ci` would skip the
  prompt; do not use it here.
- Paste the **public** half into `plugins.updater.pubkey` in `desktop/src-tauri/tauri.conf.json`, as
  a literal string. It cannot be a file path.
- Put the **private** half and its password into the two secrets of the GitHub **`release`
  environment** (never repository secrets) **and** an offline copy.
- Check from time to time that the offline copy opens. Record that it was checked, never the key, the
  password or where they are kept.

**A lost key ends updates for every copy already installed.** There is no revocation, no recovery,
and no way to re-sign an installed base — the only remaining path would be asking every user to
download again. This is the reason the key is custodial rather than generated in CI.

**The key exists** (minisign key id `60A9BA5B6D43BDD9`): its public half is in
`plugins.updater.pubkey`, its private half and password are the two `TAURI_SIGNING_*` secrets. Never
generate a second one. Two consequences of the versions that shipped with the field empty:

- An empty key was a **safe** default, not an absent one, because the key is read at _verification_
  time: an install on those versions **fails verification** rather than skipping it. The tray's check
  succeeds, the install then fails, and both reach the user as a dialog; neither blocks launch.
- Those versions (up to 0.31.0) cannot self-update to a signed one, whatever it ships with. Their
  users re-download once. Every version from 0.31.1 on updates in place.

## 6. The operating systems' signatures

A platform's installer is signed once the secrets of its set are there. What each set comes from:

1. **D-U-N-S number** → Apple Developer Program (organization) → a **Developer ID Application**
   certificate and an App Store Connect **API key** (`.p8`, plus its key ID and issuer UUID).
2. **Azure subscription** → Artifact Signing (West Europe) → organization identity validation
   (1–20 business days). Fallback: an OV certificate from a cloud-HSM CA.

The 14 secret names, what each one is used by, and what the lane does when it is absent are tabulated
in [`release-script.md`](./release-script.md) under "Signing". **Nothing in the pipeline changes when
they are added**: every signing step is conditional on its own secret being present, detected through a
step output because `secrets` is not available in an `if`. Adding the secrets turns the steps on, and
the macOS lane then additionally asserts its own work with `codesign --verify`, `spctl -a -vv` and
`xcrun stapler validate` rather than assuming it.

Add them in complete sets. A half-populated Apple set makes the lane attempt a signature it cannot
finish, which is worse than the ad-hoc signature it falls back to when the set is empty.

## 7. The desktop checks before a tag

`Desktop Shell Check` in `ci.yml` builds the front end and runs `cargo check` and `cargo test` on Linux.
`desktop-build.yml` builds all four installers, on the three systems, and both macOS engines on one machine, for a pull request that touches the desktop.

## 8. After the release is published

- [ ] All four installers download from the version-less URLs the download page uses.
- [ ] Install on at least one real machine per OS and open a template. This is the only check that
      exercises the whole chain — installer, sidecar placement, engine boot, window.
- [ ] `sovrium --version` inside the app matches the release. The shell checks this parity at launch;
      a mismatch means a stale sidecar was bundled.
- [ ] `Verify the served updater manifest` (`verify-updater-manifest`) is green: the address every
      installed copy reads, `https://sovrium.com/desktop/latest.json`, serves this release's manifest.
      A red means the release is good but installed apps cannot find it: repair the address, not the
      release ([`release-script.md`](./release-script.md#the-updater-manifest) says how), then re-run
      the job. It is skipped only for a release published by override after every desktop lane failed:
      that release has no manifest, and no installed app finds an update until the next one that does.
- [ ] Verify an actual update on each OS from the previous version before announcing that updates
      work.

## 9. Testing one real signed update

A cut that changes how the desktop app updates itself is tested with one real signed update on
**macOS** and on **Windows** before the `release:` commit; Linux (the AppImage and the `.deb`) is
tested when a machine is at hand. `build-desktop` runs on every tag, so what holds the desktop app
back is the tag itself.

In the steps below, `<ref>` is the tree about to ship and `<test>` a version that was never released
and is below the live one: for a live 1.4.0, `1.3.99`.

### What each test proves

**Procedure A** builds the code about to ship under a version below the live release, and lets it
install the live, published release. It needs no access to the private key.
**Variant B** updates one build of this code to another, with a throwaway key.

|                                                                       | A                          | B   |
| --------------------------------------------------------------------- | -------------------------- | --- |
| The production address and its redirect                               | yes                        | no  |
| The production key and a published package                            | yes                        | no  |
| Download, verification, stopping the apps, installation, reopening    | yes                        | yes |
| This code starting as the **updated** app: old offer gone, apps again | **no**: the old code opens | yes |
| The message about a security update                                   | see below                  | no  |
| Replacing a downloaded, quarantined copy                              | no: the build is local     | no  |
| A `.deb` installation                                                 | once offered (see below)   | no  |

- **The reopened app in A is the published one**, without this code. That is expected, not a failure.
- **The security message** needs a published high or critical advisory that covers `<test>`. Choose a
  `<test>` one covers on one machine, and one none covers on the other: the first message has to speak
  of a security problem, the second must not. Which versions the published ones cover:

  ```bash
  gh api --paginate 'repos/sovrium/sovrium/security-advisories?state=published&per_page=100' --jq \
    '.[] | select(.severity == "high" or .severity == "critical")
      | "\(.ghsa_id) \(.vulnerabilities[].vulnerable_version_range)"'
  ```

- **The `.deb` updates itself only when the live release offers it a `.deb`**, under
  `linux-x86_64-deb` in `latest.json`. An AppImage pass does not cover the `.deb`: the installation is
  a different one, with an administrator password.

### Two warnings

- **Never commit the test version.** It lives in a throwaway worktree that is deleted at the end.
- **Never open a real app with the test build.** It carries newer database migrations than the
  published version that replaces it. Create a throwaway app, in a folder you delete afterwards.

**[outside]** marks a step that changes something outside the worktree.

### Common steps

On Windows, use Git Bash. Each machine needs the Bun version pinned in `package.json`, Rust and
Tauri's prerequisites. A branch that is not pushed reaches another machine with `git bundle`.

1. Create the throwaway worktree.

   ```bash
   git worktree add --detach ../sovrium-updater-test <ref>
   cd ../sovrium-updater-test
   ```

2. Set `"version": "<test>"` in the root `package.json` by hand, then copy it to the desktop manifests.
   Do not use Tauri's `--config` for this: the engine would keep the real version, and the app would
   then discard the security notices it reads.

   ```bash
   bun run scripts/release/sync-desktop-version.ts
   ```

3. Install the dependencies.

   ```bash
   bun install --frozen-lockfile
   bun install --frozen-lockfile --cwd desktop
   ```

### Procedure A on macOS (Apple silicon)

4. Build the engine, stage it, sign it ad hoc, then build the app.

   ```bash
   bun run build:binary
   bun run scripts/build/stage-desktop-sidecar.ts --from ./sovrium
   codesign --force --options runtime --entitlements desktop/src-tauri/entitlements.plist \
     --sign - desktop/src-tauri/sovrium-aarch64-apple-darwin
   APPLE_SIGNING_IDENTITY=- bun run --cwd desktop tauri build --bundles app
   ```

5. **[outside]** Quit every Sovrium. If `/Applications/Sovrium.app` exists, move it aside to put it
   back later. Back up the app's data, if there is any:

   ```bash
   ditto ~/Library/Application\ Support/com.sovrium.desktop ~/sovrium-desktop-backup
   ```

6. **[outside]** Install the test build:

   ```bash
   ditto desktop/src-tauri/target/release/bundle/macos/Sovrium.app /Applications/Sovrium.app
   ```

7. **[outside]** Open it, create the throwaway app and leave it running.
8. In the menu bar icon, choose "Check for updates…" (or "Update to X…" if it already found one),
   then "Update and restart".
9. **[outside: the installed app is replaced]** Watch for the download's progress, the app stopping,
   and Sovrium opening again by itself. Then check:
   - the installed version is the live one:
     `defaults read /Applications/Sovrium.app/Contents/Info CFBundleShortVersionString`;
   - `~/Library/Logs/com.sovrium.desktop/Sovrium.log` holds `the update is installed; restarting`;
   - no process of the test version is left in Activity Monitor;
   - whether macOS asked for anything. A password is expected only if the person may not write in
     `/Applications`; an "App Management" prompt is possible. Note either one in the report of the test.
10. The failure case: quit, delete `/Applications/Sovrium.app` (`ditto` would merge into it), repeat steps 6 to 8, and cut the network during the download. Expect a
    plain failure message, the throwaway app still running, and the version still the test one.

**Put the machine back [outside]**

1. Quit Sovrium. Delete `/Applications/Sovrium.app` and the throwaway app's folder, and move back the
   copy set aside in step 5, if there was one.
2. Move `~/Library/Application Support/com.sovrium.desktop` aside, restore the backup, open Sovrium
   once if it is installed, then delete both copies:

   ```bash
   ditto ~/sovrium-desktop-backup ~/Library/Application\ Support/com.sovrium.desktop
   ```

3. From the primary checkout: `git worktree remove --force ../sovrium-updater-test`. `--force` is
   needed because of the uncommitted test version, and is safe only because nothing else is in there.

### Procedure A on Windows (x64, a real machine or a virtual one)

4. Build the engine, stage it, then build the installer.

   ```bash
   bun run build:binary -- --target windows-x64
   bun run scripts/build/stage-desktop-sidecar.ts --from ./sovrium-windows-x64.exe \
     --triple x86_64-pc-windows-msvc
   bun run --cwd desktop tauri build --bundles nsis
   ```

5. **[outside]** Quit every Sovrium and copy `%APPDATA%\com.sovrium.desktop` aside, if it exists.
6. **[outside]** Run the `-setup.exe` of `desktop/src-tauri/target/release/bundle/nsis/`. The app must
   be installed: one started from `target` does not exercise the update. This replaces a Sovrium
   already installed for this user.
7. **[outside]** Open it, create the throwaway app and leave it running.
8. **[outside: the installed app is replaced]** From the taskbar icon, check for updates, then
   "Update and restart". Expect the download's progress, Sovrium closing, the installer's progress
   bar, no administrator prompt, and Sovrium opening again by itself. Then check:
   - **both** executables of the install folder (normally `%LOCALAPPDATA%\Sovrium`) report the live
     version in Properties → Details. An old `sovrium.exe` beside a new shell is the locked-file
     failure this test looks for;
   - Task Manager shows no process of the test version;
   - whether SmartScreen, Smart App Control or an antivirus spoke or blocked: the installer is
     unsigned (§6).
9. The failure case: uninstall, repeat steps 6 to 8, and cut the network during the download. Expect
   the same as on macOS.

**Put the machine back [outside]:** uninstall Sovrium from Settings → Apps, delete the throwaway app's
folder, restore the copy of `%APPDATA%\com.sovrium.desktop`, reinstall the published Sovrium if there
was one, then remove the worktree as on macOS.

### Procedure A on Linux (x64, the AppImage)

4. On Ubuntu 22.04, as the release does, build the engine, stage it, then build the AppImage.

   ```bash
   bun run build:binary -- --target linux-x64
   bun run scripts/build/stage-desktop-sidecar.ts --from ./sovrium-linux-x64 \
     --triple x86_64-unknown-linux-gnu
   bun run --cwd desktop tauri build --bundles appimage
   ```

5. **[outside]** Quit every Sovrium and copy `~/.local/share/com.sovrium.desktop` aside, if it exists.
6. **[outside]** Copy the AppImage from `desktop/src-tauri/target/release/bundle/appimage/` to a folder
   you can write in, make it executable and run it (it needs FUSE 2). Never run it extracted: the
   update replaces the AppImage file itself.
7. **[outside: the AppImage file is replaced]** Create the throwaway app, update from the icon as on
   macOS, and expect Sovrium to open again by itself. The file then has the live release's checksum,
   given in `sovrium-<version>-desktop-linux-x64.sha256`, although its name still gives the test version.

**Put the machine back [outside]:** quit, delete the AppImage and the throwaway app's folder, restore
the copy of the data folder, then remove the worktree as on macOS.

### Procedure A on Linux (x64, the `.deb`)

First check that the live release offers a `.deb`. If this prints `null`, the test cannot pass.

```bash
curl -fsSL https://sovrium.com/desktop/latest.json | jq '.platforms["linux-x86_64-deb"].url'
```

4. On Ubuntu 22.04 with a desktop session, build the engine and stage it as for the AppImage, then
   build the package:

   ```bash
   bun run --cwd desktop tauri build --bundles deb
   ```

5. **[outside]** Quit every Sovrium and copy `~/.local/share/com.sovrium.desktop` aside, if it exists.
   Note the version already installed, if any: `dpkg-query -W sovrium`.
6. **[outside]** Install the test build: `sudo apt install ./<file>.deb`, from
   `desktop/src-tauri/target/release/bundle/deb/`.
7. **[outside: the installed package is replaced]** Open Sovrium from the applications menu, not from a
   terminal, create the throwaway app, and update from the icon as on macOS. After the download, the
   system must ask for an **administrator password**: type it, and expect Sovrium to open again by
   itself. Then check:
   - `dpkg-query -W -f '${Version} ${Status}\n' sovrium` prints the live version and
     `install ok installed`;
   - both programs are the new ones: `sovrium --version` prints the live version, and
     `dpkg --verify sovrium` prints nothing;
   - no process of the test version is left.
8. The refusal case: install the test build again (`sudo apt install --allow-downgrades ./<file>.deb`),
   update, and **cancel** the password window. A second password window may follow, from the updater
   itself: cancel it too. Expect a plain failure message, the throwaway app running again, and the
   version still the test one.

**Put the machine back [outside]:** quit, `sudo apt remove sovrium`, delete the throwaway app's folder,
restore the copy of the data folder, reinstall the version noted in step 5, then remove the worktree as
on macOS.

### Variant B on macOS

It covers what A cannot: this code opening as the updated app. Run it once, after A and before
putting the machine back.

1. Make a throwaway key and the build's overlay, in a temporary folder. This is a test key: never
   write it to `~/.sovrium-updater.key`, and never put its public half in `tauri.conf.json`.

   ```bash
   T=$(mktemp -d) && mkdir "$T/serve" && PASSPHRASE=$(uuidgen)
   bun run --cwd desktop tauri signer generate --ci --password "$PASSPHRASE" --write-keys "$T/test.key"
   jq -n --arg key "$(cat "$T/test.key.pub")" '{
     bundle: { createUpdaterArtifacts: true },
     plugins: { updater: {
       pubkey: $key,
       endpoints: ["http://127.0.0.1:8787/latest.json"],
       dangerousInsecureTransportProtocol: true
     } }
   }' > "$T/overlay.json"
   ```

2. Build **`<test>`** as in step 4 of macOS, with this last command instead:

   ```bash
   TAURI_SIGNING_PRIVATE_KEY="$(cat "$T/test.key")" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$PASSPHRASE" \
     APPLE_SIGNING_IDENTITY=- bun run --cwd desktop tauri build --bundles app --config "$T/overlay.json"
   ```

   Copy `Sovrium.app.tar.gz` from `desktop/src-tauri/target/release/bundle/macos/` to `$T/serve/`, and
   write the manifest from the `.sig` beside it:

   ```bash
   jq -n --arg sig "$(cat desktop/src-tauri/target/release/bundle/macos/Sovrium.app.tar.gz.sig)" '{
     version: "<test>",
     platforms: { "darwin-aarch64": {
       signature: $sig,
       url: "http://127.0.0.1:8787/Sovrium.app.tar.gz"
     } }
   }' > "$T/serve/latest.json"
   ```

3. Set the version to one below `<test>`, sync it, and build everything again the same way, the engine
   included. **[outside]** Delete `/Applications/Sovrium.app` and install that build as in step 6.
4. In another terminal, serve the folder, and stop it at the end. That terminal does not know `$T`:
   put the path that `echo "$T"` prints in the first one.
   `python3 -m http.server 8787 --bind 127.0.0.1 --directory <path>/serve`
5. **[outside: the installed app is replaced]** Open Sovrium with the throwaway app and update as in A.
   Expect `<test>` to open by itself, to open the throwaway app again, and to offer nothing: a check
   answers that this is the latest version. Use a `<test>` no advisory covers here.
6. Put the machine back as on macOS, and delete `$T`. **Never hand a variant B build to anyone**: it
   trusts a throwaway key and an address on the local machine.
