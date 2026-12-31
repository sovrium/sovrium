# Browser Agent

> Give an AI agent a goal, a starting page and the secrets it may type, and let it drive the browser on the hosts you list, its submissions held for your approval.

Use when the person asks: "go get the monthly statement total from the portal", "the steps change every time, let the AI figure out the site", "read our balance on the bank's website".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: PORTAL_EMAIL }, { key: PORTAL_PASSWORD }, { key: PORTAL_TOTP_SECRET }]
automations:
  - name: read-monthly-statement
    trigger: { type: webhook, method: POST }
    actions:
      - name: readStatement
        type: browser
        operator: agent
        props:
          goal: 'Sign in, open the statement for {{trigger.data.period}} and report its total'
          startUrl: 'https://portal.example.com/login'
          allowedHosts: [portal.example.com]
          session: portal-admin
          maxSteps: 30 # at most 100
          credentials:
            portalEmail: $env.PORTAL_EMAIL
            portalPassword: $env.PORTAL_PASSWORD
            portalCode: '{{totp $env.PORTAL_TOTP_SECRET}}'
          output: { total: number, reference: string }
```

<!-- sovrium:options BrowserAgentActionSchema -->

## Constraints on the run

- `browser/agent` opens `startUrl` and lets a model drive the page toward a `goal`, with the gestures of a **Browser Actions** step. The output is `{ summary, result, url, trace }`; `result` holds the `output` fields, type-checked; the trace shows credentials as `***`.
- Hosts: every address goes through `allowedHosts`. A `startUrl` on a host outside it refuses the app at start.
- Secrets: the model names a `credentials` entry and the driver types it; screenshots cover it (**Browser Agent Credentials**). A `$env` reference in `goal` or `startUrl` is refused: both are sent to the model.
- Sends: a request other than `GET` or `HEAD` that an agent action caused is held, and the run pauses with a screenshot for a person to approve. A form filled only from `credentials`, such as a sign-in, goes through. Held requests wait at most `BROWSER_HOLD_MAX_MS`; approved, each is let go once, in order.
- A request with a body that a page sends on its own, every beacon, and every WebSocket are refused and listed under `heldBack`. A site that loads its data by POST needs `browser/run`, or `approveSubmit: false`, which lets the agent send without asking and lifts these refusals.
- WebKit cannot hold a request: install Chrome or Edge, or set `BROWSER_BACKEND=chrome`.
- Under `ECO_AI_PROVIDER_PRECEDENCE=local-only`, a local model that cannot call tools fails with `agent_unavailable`.
- From a chat, an AI agent drives a browser with the `browser.use` tool (**Agent Tools**).

## Constraints on errors

Besides those of `browser/run`: `agent_unavailable` (no AI provider, or a local-only model that cannot call tools); `max_steps_reached` (`maxSteps` actions taken without the goal reported done); `output_invalid` (the answer misses a declared `output` field, or holds one of the wrong type); `submission_rejected` (a person rejected the submission, or did not answer within the hold); `agent_wrote_secret` (a call held a secret typed in the run, or named a credential the model had already written); `credential_refused` (a credential named for a field that is not single-line, or on a host it does not belong to); `browser_backend_refused` (the browser is WebKit, which cannot hold a request).

A run that fails after an approved send says first what was sent. Check the site before running it again: a replay asks for approval and sends again.

## Prove it live

`sovrium automations test read-monthly-statement --input run.json` with `{ "trigger": { "period": "2026-11" } }` ends with `result.total` and `result.reference` filled, and a trace whose credentials read `***`.
