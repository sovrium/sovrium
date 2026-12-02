# Deploy to a Sovrium Cloud

> Ship an app from your machine with `sovrium deploy`: the CLI finds or creates the app it deploys to, checks the variables it needs, bundles and uploads it, and ends only once the app answers at its address. Then, if you ask, it fills it with your seed data.

`sovrium deploy` finds or creates your app, bundles and uploads it, and returns once the app answers at its address.

## `sovrium deploy`

```text
Usage: sovrium deploy [config] [--app <slug>] [options]
```

```bash
sovrium deploy                                  # app.ts, app.yaml… in the current directory
sovrium deploy --yes                            # in a script: create the app if it does not exist
sovrium deploy app.ts --app atelier-crm-staging --no-wait
sovrium deploy --env ./production.env           # set the app's variables from that file first
sovrium deploy --seed                           # then fill the empty tables from seed/
```

```console
$ sovrium deploy
app address atelier-crm (from name @atelier/crm)
Create atelier-crm.cloud.sovrium.com? [Y/n] y
Bundled @atelier/crm (6 files, 41 KB).
Uploaded to https://cloud.sovrium.com.
Deployment 42: queued
Deployment 42: validating
Deployment 42: applying
Deployment 42: waking up
Live at https://atelier-crm.cloud.sovrium.com.
```

The cloud is the one you signed in to with [`sovrium login`](/en/docs/login), or `--host`. In CI, set `SOVRIUM_API_KEY` and `SOVRIUM_HOST` (`https://cloud.sovrium.com` when unset); the key is never sent to another cloud. `--ci` prints JSON lines: see [Deploy from CI](/en/docs/deploy-ci). A deploy always sends the whole config; `--only` is refused.

### Which app it deploys to

1. **`--app <slug>`**, which also rewrites the project's link.
2. **The project's link**, `.sovrium/cloud.json`, written at the first accepted deployment. A link for another cloud is ignored.
3. **The config `name`**, lowercased, scope `@` dropped, other runs of characters as `-`: `@atelier/crm` deploys to `atelier-crm`.

The command then asks the cloud about that address:

| The address is…         | What happens                                                                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One of your apps        | It deploys to it. On the first deploy of a project with no link, a terminal asks `Deploy to your existing app atelier-crm (…)? [Y/n]`; a script goes on and prints which app it uses |
| Free                    | A terminal asks `Create atelier-crm.cloud.sovrium.com? [Y/n]`. A script is refused unless `--yes` is given. The app is created on your account, then deployed to                     |
| Another account's       | Refused, and nothing is uploaded. Choose another address with `--app`                                                                                                                |
| Not one the cloud takes | Refused, with the cloud's reason; nothing is uploaded                                                                                                                                |

The bundle lists the names of the variables your config requires, never values. Missing ones stop the deploy before upload, each named. Set them with `--env <file>`, which works as [`sovrium env push <file> --yes`](/en/docs/cloud-env), or on the app's environment page.

:::details When the deploy refuses before uploading

- **No sign-in for that cloud.** Run `sovrium login` first.
- **An address that is not 3 to 28 lowercase letters, digits and `-`**, starting and ending with a letter or digit, or a reserved one (`www`, `api`, `admin`, `cloud`, `app`, `apps`, `status`, `docs`, `mail`). It is never shortened: name the app with `--app`.
- **An app not on your account**: `No app <slug> on your account at <cloud>.`, with how to create it. A cloud without the address lookup needs `--app`.
- **Missing required variables**, or a cloud running the same check, whose message is printed as written.
- **An invalid config** prints the `validate` report.
- **An archive larger than the cloud accepts** prints the cloud's limit.

:::

### Uploading, and running it twice

The CLI builds the archive as [`sovrium bundle`](/en/docs/bundle) does and uploads it to the cloud's `deployments` bucket. A second, small request names the app, the file, its hashes, the engine version and the manifest the cloud signs for your app's machine. The archive is never sent twice.

That request carries an `Idempotency-Key` built from the app and the bundle's contents, so deploying the same content again answers the existing deployment:

```console
$ sovrium deploy
Bundled @atelier/crm (6 files, 41 KB).
Uploaded to https://cloud.sovrium.com.
Already deployed (revision 42).
Live at https://atelier-crm.cloud.sovrium.com.
```

If the network drops, run the command again. A `429` or `503` resends the same request for up to two minutes.

### Waiting for it

The command reads the deployment every two seconds, for up to ten minutes:

| State        | Means                                                                |
| ------------ | -------------------------------------------------------------------- |
| `queued`     | Recorded; the cloud has not started on it                            |
| `validating` | The cloud checks the archive and validates the config it carries     |
| `applying`   | The new revision is being switched in                                |
| `waking up`  | The app is starting, a few seconds after a switch or a quiet spell   |
| `retrying`   | An attempt failed and the cloud is trying it again on its own        |
| `live`       | Switched in; the command now checks that the address answers         |
| `failed`     | Stopped; the cloud's report is printed and the command exits `1`     |
| `replaced`   | It went live and a newer deployment has since replaced it; exits `0` |

After `live`, it checks `<address>/api/health` for up to 30 seconds, then prints `Live at <address>.` When the cloud signs admins in with their Cloud account, it adds:

```console
Live at https://atelier-crm.cloud.sovrium.com.
Admin: https://atelier-crm.cloud.sovrium.com/_admin — sign in with Sovrium Cloud
```

`--no-wait` returns once the deployment is recorded. A busy cloud (`429`, `503`) is waited through, as `Retry-After` asks or with growing pauses up to 30 seconds, printing `Deployment <id>: <host> is busy (HTTP 429); still waiting.` once per spell. An app not yet placed is **waiting for a machine**; cloud notes and unknown states are printed as written.

:::details When a deployment fails

- **The cloud refuses the config**, with a report like `sovrium validate`'s. Fix it and deploy again:

  ```console
  Deployment 43: validating
  Deployment 43: failed
  Error: Deployment 43 failed on https://cloud.sovrium.com.

    tables[0].fields[1].type: "single-line-txt" is not a field type
    Did you mean "single-line-text"?

  Fix what the report names, then run 'sovrium deploy' again.
  ```

- **The address does not answer within 30 seconds** after `live`: exit 1 with `deployment applied but the URL does not answer` and the number. The release is in place; the route to it fails.
- **Sovrium Cloud never retries a failed deployment.** Deploy again; the new deployment says which attempt it is, once:

  ```console
  Deployment 45: attempt 2, previous attempt failed: the node did not answer within 30 s
  ```

:::

### Seeding it

`--seed` fills the empty tables from the bundle's `seed/` folder once the app answers, as `sovrium seed --app <slug> --yes` does in `if-empty` mode. Its report follows `Live at …`. Without `--seed`, a deploy writes no rows.

:::details When `--seed` refuses or fails

- **With `--no-wait`.** Refused before anything is sent.
- **No `seed/` folder, or the seed fails.** The app stays live; the command exits 1 with `Deployed, but not seeded:` and the reason.

:::

### Promoting a preview

```bash
sovrium deploy --from-preview 57
```

This deploys the bundle a [`sovrium preview`](/en/docs/preview) runs, with no rebuild or upload. The app is `--app`, else the project's link. `--seed` works; `--env` is refused, so use `sovrium env push <file>` first. Promoting twice answers the first release. An id that is not a live preview of the app is refused, saying which.

Network rules are those of [`sovrium login`](/en/docs/login). A cloud that does not answer ends the command with one line naming it.

## Seeding a hosted app

```text
Usage: sovrium seed --app <slug> | --remote [--mode …] [--table <name>] [--today <date>] [--dry-run] [--yes]
```

```console
$ sovrium seed --app atelier-crm
Seed atelier-crm on https://cloud.sovrium.com (mode if-empty)? [y/N] y
Seed run 7: queued
Seed run 7: running
  ✓ companies: created 12 records
  ✓ contacts: created 48 records
```

The host loads the `seed/` folder of the deployment it runs with [`sovrium seed`](/en/docs/cli-seed). Nothing is read from your machine, and no webhook or automation fires; to change the data, deploy. `--remote` seeds the project's linked app. A plain `sovrium seed` always seeds this machine.

- **`--dry-run`** runs on the host against real data, and needs no confirmation.
- **`replace`** takes a backup on the host first and prints `Backup taken: …`. A terminal asks you to type the address; a script passes `--yes --confirm atelier-crm`.
- **`upsert`** follows local rules: a table with no merge key is refused.
- **Invitation links stay on the host.** Send them with **Resend** in the app's console.

:::details When a remote seed refuses

- **No `--yes` in a script**, or a `--confirm` naming another address.
- **`--dir`, `--as`, `--request` or `--report`** with `--app` or `--remote`.
- **`--remote` with no link** for the signed-in cloud.
- **An app not on your account, with no live deployment, or whose bundle has no `seed/`.** Deploy one, or add the folder and deploy.
- **A cloud that does not offer seeding.** Nothing is seeded.

A busy cloud is waited through: `Seed run <id>: <host> is busy (HTTP 429); still waiting.`

:::
