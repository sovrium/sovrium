# Per-Customer Base URL

> A service that returns each customer's API root with the OAuth2 token, such as Salesforce's `instance_url`: keep that field and use it as the connection's `baseUrl`.

Use when the person asks: "connect Salesforce, our instance has its own address", "the API root comes back with the token", "use instance_url as the base URL".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: SF_CLIENT_ID }, { key: SF_CLIENT_SECRET }]
connections:
  - name: salesforce
    type: oauth2
    props:
      provider: salesforce
      clientId: $env.SF_CLIENT_ID
      clientSecret: $env.SF_CLIENT_SECRET
      tokenFields: [instance_url] # kept from every token response
    baseUrl: $token.instance_url
```

## Constraints

- `baseUrl` is a literal URL, `$env.VAR`, or `$token.FIELD` for a field the connection keeps with `tokenFields`.
- The kept fields are captured on every token response and stored encrypted with the token.
- A `baseUrl` reading a field the connection does not keep is refused at load.

## Prove it live

After **Connect**, a **Connection Operations** call on `salesforce` reaches your own instance's host; the run's `steps.<name>.response.status` is `200`.
