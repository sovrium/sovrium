# Browser Agent

> Give an AI agent a goal, a starting page and the secrets it may type, and let it drive the browser: the hosts it reaches, the secrets it uses and every submission stay under your control, never the model's.

`browser/agent` opens `startUrl` and lets a model drive the page toward a `goal`, with the gestures of a **Browser Actions** step. The driver checks every action.

```yaml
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
          maxSteps: 30
          credentials:
            portalEmail: $env.PORTAL_EMAIL
            portalPassword: $env.PORTAL_PASSWORD
            portalCode: '{{totp $env.PORTAL_TOTP_SECRET}}'
          output: { total: number, reference: string }
```

The output is `{ summary, result, url, trace }`. `result` holds the `output` fields, type-checked; the trace shows credentials as `***`.

<!-- sovrium:options BrowserAgentActionSchema -->

## What stays under your control

- **Hosts**: every address goes through `allowedHosts`. A page sending the agent elsewhere reaches nothing.
- **Secrets**: the model asks for a `credentials` entry by name and the driver types it. The value never reaches the model, the trace or a screenshot.
- **Sends**: a request other than `GET` or `HEAD` that an agent action caused is held, and the run pauses with a screenshot for a person to approve. A form filled only from `credentials`, such as a sign-in, goes through.

:::details When the agent is refused or blocked

- A `startUrl` on a host outside `allowedHosts` refuses the app at start.
- A `$env` reference in `goal` or `startUrl` is refused: both are sent to the model. A credential is always `$env.NAME` or `{{totp $env.NAME}}`, from any road. `maxSteps` is at most 100.
- A request with a body that a page sends on its own, every beacon, and every WebSocket are refused and listed under `heldBack`. A site that loads its data by POST needs `browser/run`, or `approveSubmit: false`.
- `approveSubmit: false` lets the agent send without asking, and lifts these refusals.
- Held requests wait at most `BROWSER_HOLD_MAX_MS`. Approved, each is let go once, in order.
- WebKit cannot hold a request: install Chrome or Edge, or set `BROWSER_BACKEND=chrome`.
- Under `ECO_AI_PROVIDER_PRECEDENCE=local-only`, a local model that cannot call tools fails with `agent_unavailable`.

:::

:::details Error codes, besides those of `browser/run`

| Code                      | When                                                                        |
| ------------------------- | --------------------------------------------------------------------------- |
| `agent_unavailable`       | no AI provider, or a local-only model that cannot call tools                |
| `max_steps_reached`       | `maxSteps` actions taken without the goal reported done                     |
| `output_invalid`          | the answer misses a declared `output` field, or holds one of the wrong type |
| `submission_rejected`     | a person rejected the submission, or did not answer within the hold         |
| `browser_backend_refused` | the browser is WebKit, which cannot hold a request                          |

:::

An AI agent can also drive a browser from a chat with the `browser.use` tool; see **Agent Tools**.
