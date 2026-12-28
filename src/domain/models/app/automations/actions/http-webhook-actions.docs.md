# HTTP & Webhook Actions

> Call an external API from a workflow (`get`, `post`, `put`, `patch`, `delete` or any method), authenticated by a stored connection, with query parameters and a typed body.

Use when the person asks: "add each new client to our CRM", "look the lead up in our prospecting tool", "send the order to the shipping API", "call this API when a form comes in".

## Operation

No operation ships for this yet: edit the config below.

## Config

Name a stored `connection` (see **Connections**) to authenticate without putting a secret in the config.

```yaml
env: [{ key: CRM_TOKEN }]
connections:
  - {
      name: crm,
      type: bearer,
      baseUrl: 'https://api.crm.example',
      props: { token: $env.CRM_TOKEN },
    }
tables:
  - name: clients
    fields: [{ id: 1, name: email, type: email }, { id: 2, name: name, type: single-line-text }]
automations:
  - name: push-to-crm
    trigger: { type: record, table: clients, events: [create] }
    actions:
      - name: findLead
        type: http
        operator: get
        props:
          url: 'https://api.crm.example/leads'
          connection: crm
          query: { email: '{{trigger.record.email}}', limit: 50, status: [interested, contacted] }
      - name: createContact
        type: http
        operator: post # or put, patch, delete, request (with method)
        props:
          url: 'https://api.crm.example/contacts'
          connection: crm
          contentType: json # or form
          body: { email: '{{trigger.record.email}}', name: '{{trigger.record.name}}' }
          timeout: 15000
```

<!-- sovrium:options HttpActionSchema -->

## Constraints

- `request` takes `url` and `method`; `get` takes `url`; `post`, `put` and `patch` take `url` and `body`; `delete` takes `url` and an optional `body`. All take `query`, `headers` and `timeout`; all but `request` take `connection`; `request`, `post`, `put` and `patch` take `contentType`.
- A credential header (`Authorization`, an API key) is sent as written and reads `***` in the run history, whichever action sends it.
- `timeout` is 1000 to 120000 ms, 15000 by default. Out of range, or written as text, it is refused at load; from code, the step fails naming `timeout`.
- A `connection`'s credential goes only to its own service: the `url` must write its scheme and host, on the origin of the connection's `baseUrl` or an `allowedOrigins` entry.
- `search`, `readPage` and `readFeed`: see **Web Search & Reading**. Failures, limits and calls to the app's own address: see **HTTP Failures & Limits**. Outgoing webhooks: see **Outgoing Webhooks & Responses**.

## Constraints on the URL and `query`

- A value placed in `url` is encoded for where it lands, so `orders/{{trigger.data.id}}` reads one order and `?q={{trigger.data.term}}` sends `Dupont & Fils` as one value.
- `query` adds parameters after any the URL carries. An array repeats its key (`status=interested&status=contacted`). A nested object in `query` is refused at load: write the flat key the API expects.
- For a path of several segments, use `{{urlPath value}}`; a `.` or `..` value fails the step.

## Constraints on the body

- `contentType` sets the `Content-Type` and encodes the body to match: `form` URL-encodes it. Without it, `post`, `put` and `patch` send JSON; `request` and `delete` send no `Content-Type`. A `Content-Type` in `headers` wins over both.
- A `body` written as a string is sent as written; in a JSON request, each value in it is escaped.
- An object `body` is serialised for you. A value in it that is exactly one template keeps its type: a number, a boolean, `null`, a list or an object. A text field holding digits stays text. A template that names nothing leaves its key out.
- Text around the template, or a helper, makes it a string: `'{{trim steps.order.id}}'`.
- For GraphQL, write the query as is, data in `variables`: `{ query: '…', variables: { id: '{{trigger.data.id}}' } }`.

## Prove it live

Add a client: the run history shows `createContact` with the API's `response.status` in 2xx, and the contact appears in the CRM.
