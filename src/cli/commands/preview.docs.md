# Share a Preview

> Put a change online for the people whose opinion you need with `sovrium preview`: the same bundle `sovrium deploy` would ship, running at a share address of its own, while the app your users rely on stays as it is.

Use when the person asks: "show the new invoice page to my partner before it goes live", "send me a link to try the change", "the client liked the preview, put it live".

## Operation

A preview runs your bundle on its own instance, with its own data, at its own address. Your live app does not change. A preview belongs to an app; it is not a second app.

```console
$ sovrium preview
Bundled @atelier/crm (6 files, 41 KB).
Uploaded to https://cloud.sovrium.com.
Deployment 57: queued
Deployment 57: validating
Deployment 57: applying
Deployment 57: waking up
Preview at https://preview-crm.example.com.
Expires 2026-11-01.
```

- `Usage: sovrium preview [config] [--app <slug>] [options]`, reading `app.ts`, `app.yaml`… in the current directory.
- Sign-in, bundling, choosing the app, `--yes`, `--env ./preview.env` (set the app's variables from that file first) and the upload work as in **Deploy to a Sovrium Cloud** ([deploy](/en/docs/deploy)), with the same refusals.
- The command follows each state, then checks `<address>/api/health` for up to 30 seconds before printing `Preview at …`. `--no-wait` returns once the preview is recorded, with its number and first state.
- Previewing the same content again answers `Already previewed (revision 57).` and records nothing.
- To put the exact bundle you shared live, with no rebuild or upload: `sovrium deploy --from-preview 57`. The app is `--app`, else the project's link. `--seed` works; `--env` is refused, so use `sovrium env push <file>` first. Promoting twice answers the first release. An id that is not a live preview of the app is refused, saying which.
- One preview per git branch: **Branch Previews** ([preview-branch](/en/docs/preview-branch)).

## The share address

- The cloud picks the address (on Sovrium Cloud, `preview-<app>` on its domain). Anyone with the address can open the preview, and it is guessable from the app's, so share only what its recipients may see.
- The preview runs in development mode: its sign-in page shows the accounts your `seed/` files create. It asks search engines not to index it.
- It stops answering after the `Expires` date, which each new preview of the app pushes back.

## Constraints

- Production credentials in `--env` (a `DATABASE_URL`, or a name ending in `_SECRET`, `_TOKEN`, `_KEY` or `_PASSWORD`): it exits `1` before building, naming each variable. If the preview must use them, add `--allow-production-env`.
- `--seed` without `--branch`: `--seed is not available with sovrium preview — nothing was built or sent.` A preview starts from the bundle's `seed/`. To fill your app, run `sovrium seed --app <slug>`.
- A cloud with no previews: `This cloud has no previews yet — <cloud> does not answer sovrium preview.` Nothing is recorded.

## Prove it live

The last lines read `Preview at <address>.` and `Expires <date>.`; opening the address shows the change while the live app still shows the old version.
