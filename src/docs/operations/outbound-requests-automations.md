# Outbound Requests from Automations

> How an automation's request to the app itself is handled, how refused requests are logged, and how an instance turns off whole kinds of automation actions.

Use when the person asks: "my automation calls my own app's API", "forbid code steps on this server", "never let automations send POST requests", "where do I see why a request was refused?".

## Operation

No operation ships for this: set the variable below in a `.env` beside the config, or in the host's environment, then restart.

## Config

```bash
SOVRIUM_AUTOMATION_DISABLED_ACTIONS=code,http.post
```

## Constraints on requests to the app itself

- An automation request to the exact origin of `BASE_URL` (scheme, host and port) stays inside the server. It passes every check an outside request does, with no session.
- What it starts or writes counts as one level deeper in the run's chain, under the limit of four automation writes a `record` step has; past it, the request is refused with `409` and the step fails without retry.
- Another name for the same app goes out over the network.

## Constraints on logs and audit

- A refused outbound request is logged once as a warning naming the reason, host, automation, run and step, never the path or query.
- It has no client address. Rate limits count it under its automation, and the audit trail shows `automation` as the transport with the automation and run.

## Constraints on disabled actions

- `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` lists action kinds this instance never runs, whatever an app declares: a `type` turns off all its operators (`code`), a `type.operator` one of them (`http.post`).
- An app that uses a listed action anywhere, or an agent whose `tools.actions` names one, stops at start, naming where.
- A script's call to one through `context.actions`, straight or inside a loop or a branch the script builds, is refused before anything is sent. The call rejects naming the action, and fails the step unless the script catches it.
- An unknown entry stops the start.

## Constraints that always hold

- An OAuth connection sends a PKCE challenge (`S256`) unless it declares `pkce: none`.
- A `code` step sees only the environment variables the config declares.
- Private addresses: **Outbound Requests**. Allow list and proxy: **Outbound Allow List and Proxy**.

## Prove it live

With `code` listed, `sovrium start` on an app that has a `code` step stops and names where the action is used.
