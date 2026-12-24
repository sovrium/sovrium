# Following a Deployment

> What `sovrium deploy` prints between the upload and `Live at`, what each state means, and what to do when a deployment fails or is sent twice.

Use when the person asks: "the deploy is stuck on waking up", "the deployment failed, why?", "I deployed twice by mistake", "the network dropped during the deploy".

## Operation

The CLI builds the archive as `sovrium bundle` does and uploads it to the cloud's `deployments` bucket. A second, small request names the app, the file, its hashes, the engine version and the manifest the cloud signs for your app's machine. The archive is never sent twice. Starting a deploy: **Deploy to a Sovrium Cloud** ([deploy](/en/docs/deploy)).

```console
$ sovrium deploy
Bundled @atelier/crm (6 files, 41 KB).
Uploaded to https://cloud.sovrium.com.
Already deployed (revision 42).
Live at https://atelier-crm.cloud.sovrium.com.
```

- That request carries an `Idempotency-Key` built from the app and the bundle's contents, so deploying the same content again answers the existing deployment. If the network drops, run the command again. A `429` or `503` resends the same request for up to two minutes.

## The states

The command reads the deployment every two seconds, for up to ten minutes:

- `queued`: recorded; the cloud has not started on it. `validating`: the cloud checks the archive and validates the config it carries. `applying`: the new revision is being switched in.
- `waking up`: the app is starting, a few seconds after a switch or a quiet spell. `retrying`: an attempt failed and the cloud is trying it again on its own.
- `live`: switched in; the command checks `<address>/api/health` for up to 30 seconds, then prints `Live at <address>.` When the cloud signs admins in with their Cloud account, it adds `Admin: <address>/_admin — sign in with Sovrium Cloud`.
- `failed`: stopped; the cloud's report is printed and the command exits `1`. `replaced`: it went live and a newer deployment has since replaced it; exits `0`.
- `--no-wait` returns once the deployment is recorded.
- A busy cloud (`429`, `503`) is waited through, as `Retry-After` asks or with growing pauses up to 30 seconds, printing `Deployment <id>: <host> is busy (HTTP 429); still waiting.` once per spell.
- An app not yet placed is waiting for a machine; cloud notes and unknown states are printed as written.

## Constraints

- The cloud refuses the config, with a report like `sovrium validate`'s, such as `tables[0].fields[1].type: "single-line-txt" is not a field type` and `Did you mean "single-line-text"?` after `Error: Deployment 43 failed on https://cloud.sovrium.com.` Fix what the report names, then run `sovrium deploy` again.
- The address does not answer within 30 seconds after `live`: exit `1` with `deployment applied but the URL does not answer` and the number. The release is in place; the route to it fails.
- Sovrium Cloud never retries a failed deployment. Deploy again; the new deployment says which attempt it is, once: `Deployment 45: attempt 2, previous attempt failed: the node did not answer within 30 s`.
- Network rules are those of `sovrium login`. A cloud that does not answer ends the command with one line naming it.

## Prove it live

The run ends with `Live at <address>.` and exit `0`; `<address>/api/health` answers.
