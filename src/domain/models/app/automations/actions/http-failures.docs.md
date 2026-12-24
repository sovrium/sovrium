# HTTP Failures & Limits

> What an `http` step gives the next step when the call fails, the size, address and redirect limits it runs under, and how a call to the app's own address behaves.

Use when the person asks: "record when the site is down", "keep going if the API fails", "why does the call to localhost fail?", "call our own webhook from an automation".

## Operation

No operation ships for this yet: edit the config below.

## Config

A status outside 2xx fails the step. With `continueOnError: true`, the next step reads `response.status` and `error.code`, which is how an uptime check records a target that is down.

```yaml
tables:
  - name: checks
    fields:
      - { id: 1, name: latency_ms, type: integer }
      - { id: 2, name: http_status, type: integer }
      - { id: 3, name: failure, type: single-line-text }
automations:
  - name: uptime-check
    trigger: { type: cron, expression: 'every 5 minutes' }
    actions:
      - name: check
        type: http
        operator: get
        continueOnError: true
        props: { url: 'https://shop.example.com/health', timeout: 5000 }
      - name: recordCheck
        type: record
        operator: create
        props:
          table: checks
          data:
            latency_ms: '{{steps.check.durationMs}}'
            http_status: '{{steps.check.response.status}}'
            failure: '{{steps.check.error.code}}'
```

## Constraints on `error.code`

- `timeout`: no complete answer within `timeout`. `dns`: the host name does not resolve.
- `connection`: the host was found but the connection was refused, reset or closed before an answer.
- `tls`: the `https` connection could not be secured: an untrusted, expired or mismatched certificate.
- `http`: an answer arrived with a status outside 2xx, which `response.status` holds.
- `blocked`: Sovrium refused to send the request or follow a redirect: a private address, a scheme other than `http`/`https`, a malformed `url` or a sixth redirect.
- A step that fails before sending (no `url`, a missing credential) carries `error.message` only.

## Constraints on limits and redirects

- A response body is read up to 64 KiB; past it, the body is cut and `truncated` is set.
- A private, loopback or link-local address is refused, after every redirect too, with `invalid_outbound_url_<reason>`. `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` lifts it for development.
- Up to five redirects are followed. A redirect to another origin drops `Authorization`, the connection's key header and `X-Webhook-Signature`.
- Behind `HTTPS_PROXY` or `HTTP_PROXY`, the proxy resolves the name.

## Constraints on the app's own address

- A `url` on exactly the `BASE_URL` origin is answered inside the app, not over the network: it meets every check an outside request meets, without the session of whoever started the run. Its output reads `dispatch: 'in-process'`. A `BASE_URL` with a path turns it off.
- It counts as one level of call depth, so an automation calling its own webhook stops at 10. A record it writes starts record automations one level deeper; a loop stops at 4 with a `409` (`RECORD_EVENT_DEPTH_LIMIT`), never retried.
- A webhook calling itself holds a concurrency slot per run. Once every slot is taken, the call waits up to the answer budget, then is answered `202` with its queued run instead of the run's answer. Raise the limit, answer at once (`respondImmediately: true`), or call with `automation:call` in `mode: async` when the calling run does not need the answer.
- A session token the answer issues reads `***` in the run history. To call the app's API as a service account, send an API key from `$env`.
- It no longer passes through your reverse proxy, so it is absent from that proxy's logs and rules.

## Prove it live

Point `url` at an address that does not resolve: the next run adds a `checks` row with `failure` set to `dns`, and the run itself succeeds.
