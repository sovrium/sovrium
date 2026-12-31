# OpenAPI

> The machine-readable description of the HTTP API: two documents and one explorer, all three admin-only, all three generated from the schemas that validate live traffic.

Use when the person asks: "get the OpenAPI file for my app", "import my API into Postman", "generate a typed client", "browse my API's endpoints".

## Operation

No operation ships for this yet: fetch the route as an admin. There is no CLI command that writes an OpenAPI file. The credential is a session cookie or an admin's `x-api-key`.

```bash
curl -H "x-api-key: $SOVRIUM_API_KEY" \
  http://localhost:3000/api/openapi.json -o app.openapi.json
```

## Constraints on the documents

- `GET /api/openapi.json`: OpenAPI 3.1 JSON, the application API (tables, records and the rest). `GET /api/auth/openapi.json`: OpenAPI 3.1 JSON, the authentication surface. `GET /api/scalar`: HTML, an interactive explorer over both.
- They are generated from the definitions the routes validate with, so they never drift.
- The document is titled, described and versioned after your app (`name`, `description`, `version`), so a generated client carries your product's name. Without a `version` it publishes `0.0.0`. The engine release is in `info.x-sovrium-version`.
- Unauthenticated: `401`. Authenticated, not an admin: `404`. Authenticated admin: `200` and the document. Any caller, no auth configured: `404`.
- With `auth.passkeys.requireForAdmin` on, an admin's password session or API key gets `404`: open the reference in a browser signed in with a passkey, or run `sovrium client` for a typed client.
- `Authorization: Bearer` is not a credential here and answers `401`. Send the key as `x-api-key`.
- The auth library's own generator, `/api/auth/open-api/generate-schema`, answers `404` to every caller. Read `/api/auth/openapi.json` instead.

## Constraints on the explorer and external tools

- `/api/scalar`, opened while signed in as an admin, lists every endpoint with its schemas, status codes and error envelope, and sends authenticated requests from the page. It switches between the two documents and loads no vendor telemetry or web fonts.
- Postman: import the file to generate a collection. Insomnia: import data from file. `openapi-typescript`: generate a typed client. Redoc, Swagger UI: point the viewer at the fetched file.
- These documents describe the running API. For the config file's own JSON Schema and TypeScript types, use `sovrium schema` and `sovrium types`.

## Prove it live

`curl -s -H "x-api-key: $SOVRIUM_API_KEY" http://localhost:3000/api/openapi.json | jq .info` prints your app's name and version, with `x-sovrium-version`.
