# Action Type: HTTP

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/index.ts`

## Overview

The HTTP action enables automations to interact with any HTTP endpoint. It supports all standard HTTP methods, custom headers, request body with template variable substitution, and authentication via connection references or inline headers. This is the universal integration point for connecting Sovrium automations to external services.

The generic `request` operator provides full control over method selection, while convenience operators (`get`, `post`, `put`, `delete`, `patch`) preconfigure the method for more readable YAML configurations.

## Operators

| Operator   | Description                                      | User Story                   |
| ---------- | ------------------------------------------------ | ---------------------------- |
| `request`  | Generic HTTP request with configurable method    | [request.md](request.md)     |
| `get`      | Convenience GET (no body)                        | [get.md](get.md)             |
| `post`     | Convenience POST (defaults Content-Type: JSON)   | [post.md](post.md)           |
| `put`      | Convenience PUT (defaults Content-Type: JSON)    | [put.md](put.md)             |
| `delete`   | Convenience DELETE (optional body)               | [delete.md](delete.md)       |
| `patch`    | Convenience PATCH (defaults Content-Type: JSON)  | [patch.md](patch.md)         |
| `search`   | Web search through the operator's search service | [search.md](search.md)       |
| `readPage` | A web page read as its title and text            | [read-page.md](read-page.md) |

## Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/` (request, get, post, put, delete, patch, search, readPage)
- **Index**: `src/domain/models/app/automations/actions/http/index.ts`
