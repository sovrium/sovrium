# Share a Preview

> Put a change online for the people whose opinion you need with `sovrium preview`: the same bundle `sovrium deploy` would ship, running at a share address of its own, while the app your users rely on stays as it is.

A preview runs your bundle on its own instance, with its own data, at its own address. Your live app does not change. Collect opinions, then deploy.

## `sovrium preview`

```text
Usage: sovrium preview [config] [--app <slug>] [options]
```

```bash
sovrium preview                                 # app.ts, app.yaml… in the current directory
sovrium preview --app atelier-crm --no-wait     # record it and return at once
sovrium preview --env ./preview.env             # set the app's variables from that file first
```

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

Sign-in, bundling, choosing the app, `--yes`, `--env` and the upload work as in [`sovrium deploy`](/en/docs/deploy), with the same refusals. A preview belongs to an app; it is not a second app.

The command follows each state, then checks `<address>/api/health` for up to 30 seconds before printing `Preview at …`. `--no-wait` returns once the preview is recorded, with its number and first state. Previewing the same content again answers `Already previewed (revision 57).` and records nothing.

## The share address

The cloud picks the address (on Sovrium Cloud, `preview-<app>` on its domain). Anyone with the address can open the preview, and it is guessable from the app's, so share only what its recipients may see.

The preview runs in development mode: its sign-in page shows the accounts your `seed/` files create. It asks search engines not to index it. It stops answering after the `Expires` date, which each new preview of the app pushes back.

## Promoting it

Deploy the exact bundle you shared, with no rebuild or upload:

```bash
sovrium deploy --from-preview 57
```

See [Promoting a preview](/en/docs/deploy#promoting-a-preview).

## A preview per git branch

```bash
sovrium preview --branch feature/invoice-pdf
sovrium preview --branch feature/invoice-pdf --seed     # seed that branch's database from seed/
sovrium preview --branch feature/invoice-pdf --delete   # remove that branch's preview and its data
```

Each branch has one preview with its own database. Pushing changed content replaces what it runs. The command prints `Preview of <branch> at <address>.` and its expiry. `--seed` on unchanged content records a new, seeded preview. `--ci` prints JSON lines as [`sovrium deploy --ci`](/en/docs/deploy-ci) does, and that page shows a workflow that previews every branch.

`--delete` builds nothing and prints `Deleted the preview of <branch> and its data.` It always names one branch; nothing removes every preview at once.

:::details When `preview` refuses

- **Production credentials in `--env`**: a `DATABASE_URL`, or a name ending in `_SECRET`, `_TOKEN`, `_KEY` or `_PASSWORD`. It exits 1 before building, naming each variable. If the preview must use them, add `--allow-production-env`.
- **An invalid branch name.** A name is 1 to 100 ASCII letters, digits, `.`, `_`, `/` and `-`, not starting with `-` or `/`, with no `..`.
- **`--delete` without `--branch`**, refused before any request.
- **`--delete` on a branch with no preview**: `No preview of branch <branch> for <app> on <cloud>.` and exit 1.
- **`--seed` without `--branch`**: `--seed is not available with sovrium preview — nothing was built or sent.` A preview starts from the bundle's `seed/`. To fill your app, run `sovrium seed --app <slug>`.
- **A cloud with no previews**: `This cloud has no previews yet — <cloud> does not answer sovrium preview.` With `--branch`: `This cloud has no branch previews yet — <cloud> does not answer sovrium preview --branch.` Nothing is recorded.

:::
