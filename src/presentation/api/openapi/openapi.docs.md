# OpenAPI

> The machine-readable description of the HTTP API: two documents and one explorer, all three admin-only, all three generated from the schemas that validate live traffic.

Sovrium describes its HTTP API as OpenAPI 3.1 documents, generated from the definitions the routes validate with, so they never drift. Only an admin can read them.

```bash
curl -H "x-api-key: $SOVRIUM_API_KEY" \
  http://localhost:3000/api/openapi.json -o app.openapi.json
```

There is no CLI command that writes an OpenAPI file: fetch the route as an admin, as above. The credential is a session cookie or an admin's `x-api-key`.

| Endpoint                     | Returns          | Description                                   |
| ---------------------------- | ---------------- | --------------------------------------------- |
| `GET /api/openapi.json`      | OpenAPI 3.1 JSON | The application API: tables, records and rest |
| `GET /api/auth/openapi.json` | OpenAPI 3.1 JSON | The authentication surface                    |
| `GET /api/scalar`            | HTML             | An interactive explorer over both             |

The document is titled, described and versioned after your app (`name`, `description`, `version`), so a generated client carries your product's name. Without a `version` it publishes `0.0.0`. The engine release is in `info.x-sovrium-version`.

:::details When a document answers `401` or `404`

| Caller                         | Answer                 |
| ------------------------------ | ---------------------- |
| Unauthenticated                | `401`                  |
| Authenticated, not an admin    | `404`                  |
| Authenticated admin            | `200` and the document |
| Any caller, no auth configured | `404`                  |

`Authorization: Bearer` is not a credential here and answers `401`. Send the key as `x-api-key`.

:::

## The explorer

`/api/scalar`, opened while signed in as an admin, lists every endpoint with its schemas, status codes and error envelope, and sends authenticated requests from the page. It switches between the two documents and loads no vendor telemetry or web fonts.

## Feeding external tools

| Tool                 | How to use the document                  |
| -------------------- | ---------------------------------------- |
| Postman              | Import the file to generate a collection |
| Insomnia             | Import data from file                    |
| `openapi-typescript` | Generate a typed client                  |
| Redoc, Swagger UI    | Point the viewer at the fetched file     |

These documents describe the running API. For the config file's own JSON Schema and TypeScript types, use `sovrium schema` and `sovrium types`.
