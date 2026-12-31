# API Key and Bearer Connections

> A service that takes a fixed key in a header or the address, or a static bearer token, attached to every request a step makes to it.

Use when the person asks: "the service gave me an API key", "send our token in the Authorization header", "the API wants the key in the URL".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: WEATHER_KEY }, { key: INTERNAL_SERVICE_TOKEN }]
connections:
  - name: weather-api
    type: apiKey
    props: { key: $env.WEATHER_KEY, query: api_key } # or header + prefix
    baseUrl: https://api.weather.example
  - name: internal-svc
    type: bearer
    props: { token: $env.INTERNAL_SERVICE_TOKEN }
    baseUrl: https://internal.example.com
```

## Constraints on an API key

- `header` defaults to `X-API-Key`. `prefix` goes before the value, as for an `Authorization` header (`header: Authorization, prefix: Bearer`).
- For a service that reads the key from the address, set `query` to the parameter name (`query: api_key`); `header` and `prefix` are then ignored.
- `connection/call` and the `http` actions send a query-string key. A `webhook/send` naming such a connection fails rather than deliver without the key.

## Constraints on a bearer token

- A static token sent in the `Authorization` header. It is never refreshed; use OAuth2 for short-lived tokens.

## Prove it live

A `http` step naming `weather-api` calls `https://api.weather.example/...?api_key=…`; the run's `steps.<name>.response.status` is `200`.

<!-- sovrium:options ApiKeyConnectionSchema -->

<!-- sovrium:options BearerConnectionSchema -->
