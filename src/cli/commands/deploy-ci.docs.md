# Deploy from CI

> Have your own CI validate every push, preview every branch and deploy the default branch: `sovrium deploy --ci` never asks a question and reports its progress as JSON lines, and `sovrium init --ci-workflow` writes the workflow.

Your own CI pushes to your Sovrium cloud. No Sovrium service listens to your forge. Write the workflow, set two keys, push.

```bash
sovrium init --ci-workflow github
```

## `sovrium deploy --ci`

```text
Usage: sovrium deploy [config] --ci [--app <slug>] [--yes] [--no-wait]
```

`--ci` asks no question: a new address is created only with `--yes`. Standard output carries one JSON object per line; the human lines go to standard error.

```console
$ sovrium deploy --ci 2>/dev/null
{"event":"started","app":"studio-portal","host":"https://cloud.sovrium.com"}
{"event":"uploaded","objectKey":"deployments/studio-portal.tar.gz"}
{"event":"state","deploymentId":"42","status":"queued"}
{"event":"state","deploymentId":"42","status":"validating"}
{"event":"state","deploymentId":"42","status":"applying"}
{"event":"live","deploymentId":"42","url":"https://studio-portal.cloud.sovrium.com"}
```

| Event      | Fields                   | When                                                                                  |
| ---------- | ------------------------ | ------------------------------------------------------------------------------------- |
| `started`  | `app`, `host`            | The app's address is known, before the bundle is built                                |
| `uploaded` | `objectKey`              | The archive is in the cloud                                                           |
| `state`    | `deploymentId`, `status` | Once per state the deployment enters                                                  |
| `live`     | `deploymentId`, `url`    | The app answers at its address; exit `0`                                              |
| `accepted` | `deploymentId`           | With `--no-wait`, once the deployment is recorded; exit `0`                           |
| `replaced` | `deploymentId`           | The cloud replaced this deployment with a newer one, a newer push deploying; exit `0` |
| `deleted`  | `app`, `branch`          | `preview --branch <name> --delete --ci` removed that branch's preview; exit `0`       |
| `failed`   | `deploymentId`, `report` | The cloud marked the deployment failed, with its report; exit `1`                     |
| `error`    | `code`, `message`        | Any refusal (an invalid config, a missing variable, no key); exit `1`                 |

The key comes from `SOVRIUM_API_KEY`, for the cloud `SOVRIUM_HOST` names (`https://cloud.sovrium.com` when unset), else from the stored sign-in. It appears in no output line. `sovrium preview --branch <name> --ci`, with or without `--delete`, reads the key and reports events the same way.

:::details When there is no key

The command prints `{"event":"error","code":"not-signed-in",…}` naming `SOVRIUM_API_KEY`, exits 1, and builds and sends nothing. Store the key as a CI secret.

:::

## `sovrium init --ci-workflow`

```bash
sovrium init --ci-workflow github     # .github/workflows/sovrium.yml
sovrium init --ci-workflow forgejo    # .forgejo/workflows/sovrium.yml
sovrium init --ci-workflow gitlab     # .gitlab-ci.yml
```

In a project, it writes the workflow only. In a new directory, it scaffolds the project first. The workflow runs the Sovrium version that wrote it, and:

- validates on every branch push (a tag push runs nothing);
- deploys the default branch with `sovrium deploy --ci`;
- previews any other branch with `sovrium preview --branch <branch> --ci`;
- deletes a branch's preview when the branch is deleted.

The deploy step reads `SOVRIUM_API_KEY` and the preview steps `SOVRIUM_PREVIEW_API_KEY`, each only in its own step. A variable named `SOVRIUM_HOST` picks another cloud.

### What to set up on each forge

Create two API keys in your Sovrium cloud, one for production and one for previews, so you can revoke the preview key alone.

- **GitHub**: create a `production` environment limited to the default branch and store `SOVRIUM_API_KEY` in it. Store `SOVRIUM_PREVIEW_API_KEY` as a repository secret.
- **GitLab**: store `SOVRIUM_API_KEY` as a protected CI/CD variable scoped to the `production` environment. Store `SOVRIUM_PREVIEW_API_KEY` as a CI/CD variable and `SOVRIUM_APP` as the app's address.
- **Forgejo**: store both keys as repository secrets. Forgejo has no per-environment secret, so anyone who can push a branch can run a workflow that reads them.

:::details When `--ci-workflow` refuses

- **The workflow file already exists.** The command names it. Pass `--force` to overwrite.
- **Another forge name.** The message names the three it writes.

:::
