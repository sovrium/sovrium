# HTTP & Webhook Actions

> Outbound calls to an external API, web search and page reading, outgoing signed webhooks, and the response written back to an inbound one.

## HTTP: outbound requests

An `http` step calls an external API. Name a stored `connection` to authenticate without putting a secret in the config.

```yaml
- name: createContact
  type: http
  operator: post
  props:
    url: 'https://api.crm.example/contacts'
    connection: crm-oauth
    contentType: json
    body: { email: '{{trigger.data.email}}', name: '{{trigger.data.name}}' }
```

| Operator  | Key props                                                                       |
| --------- | ------------------------------------------------------------------------------- |
| `request` | `url`, `method`, `query?`, `headers?`, `body?`, `contentType?`, `timeout?`      |
| `get`     | `url`, `query?`, `headers?`, `timeout?`, `connection?`                          |
| `post`    | `url`, `query?`, `headers?`, `body?`, `contentType?`, `timeout?`, `connection?` |
| `put`     | the same as `post`                                                              |
| `patch`   | the same as `post`                                                              |
| `delete`  | `url`, `query?`, `headers?`, `body?`, `timeout?`, `connection?`                 |

<!-- sovrium:options HttpActionSchema -->

`timeout` is 1000 to 120000 ms, 15000 by default. `request` needs a `method`. **Web Search & Reading** covers `search`, `readPage` and `readFeed`.

:::details When a request is refused before it is sent

- A `timeout` out of range, or written as text, is refused at load; from code, the step fails naming `timeout`.
- A `connection`'s credential goes only to its own service: the `url` must write its scheme and host, on the origin of the connection's `baseUrl` or an `allowedOrigins` entry. See **Connections**.
- A nested object in `query` is refused at load: write the flat key the API expects.

:::

### `query` and values in the URL

A value placed in `url` is encoded for where it lands, so `orders/{{trigger.data.id}}` reads one order and `?q={{trigger.data.term}}` sends `Dupont & Fils` as one value. `query` adds parameters after any the URL carries:

```yaml
- name: findLead
  type: http
  operator: get
  props:
    url: https://api.lemlist.com/api/leads
    connection: lemlist
    query:
      email: '{{trigger.data.email}}'
      limit: 50
      status: [interested, contacted]
```

An array repeats its key (`status=interested&status=contacted`). For a path of several segments, use `{{urlPath value}}`; a `.` or `..` value fails the step.

### `contentType` and the body

`contentType` sets the `Content-Type` and encodes the body to match: `form` URL-encodes it. Without it, `post`, `put` and `patch` send JSON; `request` and `delete` send no `Content-Type`. A `Content-Type` in `headers` wins over both.

A `body` written as a string is sent as written; in a JSON request, each value placed in it is escaped as a JSON string. An object `body` is serialised for you, and a value in it that is exactly one template keeps its type.

:::details How a whole template in an object `body` is typed

- It sends what it names as a number, a boolean, `null`, a list or an object.
- A text field holding digits stays text.
- A template that names nothing leaves its key out.
- Text around the template, or a helper, makes it a string: `'{{trim steps.order.id}}'` sends an id as text.

:::

### What a failure gives the next step

A status outside 2xx fails the step. With `continueOnError: true`, the next step reads `response.status` and `error.code`, which is how an uptime check records a target that is down:

```yaml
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

| `error.code` | When                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `timeout`    | No complete answer within `timeout`                                                                                                                    |
| `dns`        | The host name does not resolve                                                                                                                         |
| `connection` | The host was found but the connection was refused, reset or closed before an answer                                                                    |
| `tls`        | The `https` connection could not be secured: an untrusted, expired or mismatched certificate                                                           |
| `http`       | An answer arrived with a status outside 2xx, which `response.status` holds                                                                             |
| `blocked`    | Sovrium refused to send the request or follow a redirect: a private address, a scheme other than `http`/`https`, a malformed `url` or a sixth redirect |

:::details Limits and redirects

- A response body is read up to 64 KiB; past it, the body is cut and `truncated` is set.
- A private, loopback or link-local address is refused, after every redirect too, with `invalid_outbound_url_<reason>`. `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` lifts it for development.
- Up to five redirects are followed. A redirect to another origin drops `Authorization`, the connection's key header and `X-Webhook-Signature`.
- Behind `HTTPS_PROXY` or `HTTP_PROXY`, the proxy resolves the name.
- A step that fails before sending (no `url`, a missing credential) carries `error.message` only.

:::

### A request to the app's own address

A `url` on exactly the `BASE_URL` origin is answered inside the app, not over the network: it meets every check an outside request meets, without the session of whoever started the run. Its output reads `dispatch: 'in-process'`.

:::details Calling the app from itself

- It counts as one level of call depth, so an automation calling its own webhook stops at 10. A record it writes starts record automations one level deeper; a loop stops at 4 with a `409` (`RECORD_EVENT_DEPTH_LIMIT`), never retried.
- A webhook waiting on itself holds a concurrency slot per run; once every slot waits, requests fail with `504`. Answer at once (`respondImmediately: true`), call with `automation:call` in `mode: async`, or raise the limit.
- A session token the answer issues reads `***` in the run history. To call the app's API as a service account, send an API key from `$env`.
- It no longer passes through your reverse proxy, so it is absent from that proxy's logs and rules.
- A `BASE_URL` with a path turns it off.

:::

## Webhook: sending and responding

`webhook/send` posts a signed outgoing webhook. `webhook/response` writes the answer of an automation a webhook trigger started.

```yaml
# Requires env: [{ key: OUTGOING_WEBHOOK_SECRET }] at the top of the app
- name: notifyDownstream
  type: webhook
  operator: send
  props:
    url: 'https://hooks.example.com/orders'
    event: order.created
    data: { id: '{{trigger.data.id}}' }
    secret: $env.OUTGOING_WEBHOOK_SECRET
```

```yaml
- name: ack
  type: webhook
  operator: response
  props: { status: 200, body: { ok: true } }
```

<!-- sovrium:options WebhookActionSchema -->

`response` is the only way a webhook-started run hands back data; without it the caller gets the run's `id` and `status`. A body value that is exactly one template keeps its type. Redirect with `status: 302` and a templated `Location` header.

:::details Three things called webhook

- The webhook **trigger** receives inbound HTTP and starts an automation.
- `webhook/send` posts outgoing HTTP from a run, under the same address rules as `http`.
- A **table** webhook fires on a record event, with no automation.
- `response` in a run no webhook started has nothing to answer.

:::
