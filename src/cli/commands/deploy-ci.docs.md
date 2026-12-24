# Deploy from CI

> Have your own CI validate every push, preview every branch and deploy the default branch: `sovrium deploy --ci` never asks a question and reports its progress as JSON lines, and `sovrium init --ci-workflow` writes the workflow.

Use when the person asks: "deploy automatically when I push", "our pipeline should ship the app", "why did the CI deploy fail?".

## Operation

Your own CI pushes to your Sovrium cloud; no Sovrium service listens to your forge. Write the workflow (**A CI Workflow for Sovrium**, [deploy-ci-workflow](/en/docs/deploy-ci-workflow)), set two keys, push. The step it runs:

```console
$ sovrium deploy --ci 2>/dev/null
{"event":"started","app":"studio-portal","host":"https://cloud.sovrium.com"}
{"event":"uploaded","objectKey":"deployments/studio-portal.tar.gz"}
{"event":"state","deploymentId":"42","status":"queued"}
{"event":"state","deploymentId":"42","status":"validating"}
{"event":"state","deploymentId":"42","status":"applying"}
{"event":"live","deploymentId":"42","url":"https://studio-portal.cloud.sovrium.com"}
```

`Usage: sovrium deploy [config] --ci [--app <slug>] [--yes] [--no-wait]`. `--ci` asks no question: a new address is created only with `--yes`. Standard output carries one JSON object per line; the human lines go to standard error.

## The events

- `started` (`app`, `host`): the app's address is known, before the bundle is built.
- `uploaded` (`objectKey`): the archive is in the cloud.
- `state` (`deploymentId`, `status`): once per state the deployment enters.
- `live` (`deploymentId`, `url`): the app answers at its address; exit `0`.
- `accepted` (`deploymentId`): with `--no-wait`, once the deployment is recorded; exit `0`.
- `replaced` (`deploymentId`): the cloud replaced this deployment with a newer one, a newer push deploying; exit `0`.
- `deleted` (`app`, `branch`): `preview --branch <name> --delete --ci` removed that branch's preview; exit `0`.
- `failed` (`deploymentId`, `report`): the cloud marked the deployment failed, with its report; exit `1`.
- `error` (`code`, `message`): any refusal (an invalid config, a missing variable, no key); exit `1`.

## Constraints

- The key comes from `SOVRIUM_API_KEY`, for the cloud `SOVRIUM_HOST` names (`https://cloud.sovrium.com` when unset), else from the stored sign-in. It appears in no output line.
- No key: it prints `{"event":"error","code":"not-signed-in",…}` naming `SOVRIUM_API_KEY`, exits `1`, and builds and sends nothing. Store the key as a CI secret.
- `sovrium preview --branch <name> --ci`, with or without `--delete`, reads the key and reports events the same way.

## Prove it live

The CI log's last JSON line is `{"event":"live",…,"url":"<address>"}` and the job exits `0`; that address serves the pushed version.
