# US-ADMIN-CONFIG-MCP-TOOLS: Read which MCP tools this config exposes to an AI

> **Feature Area**: Admin Dashboard — Config & Runtime Reflection
> **Schemas**:
>
> - API — `src/domain/models/api/admin/mcp/tools.ts`
> - App (reflected) — `src/domain/models/app/admin/admin-mcp-tool-listing.ts` (the whole catalogue a config compiles)
>
> **E2E Specs**: `specs/admin/config/mcp-tools.spec.ts`

---

## Overview

An AI connected to an account does exactly what that account may do (DEC-1741), so the config compiles one tool per `(table, operation)` pair and one per manual automation, and each account is offered the part of that catalogue its permissions admit. "Which tools does my config compile?" is a question an operator asks before connecting anything, and this endpoint answers it for the whole catalogue. It does not answer it per role: what one account is offered is what the consent screen and the Connected apps list name, and what the account's own `tools/list` returns.

This endpoint answers it as **rows**, so the console's MCP page renders them through an ordinary row template.

The tool names are mirrored from the same derivation the MCP server's own wire-format compiler uses, which is the whole promise of the page: what an operator reads here and what an AI receives over `tools/list` are one set of identifiers.

### The line this endpoint draws

A tool's `description` is an English sentence and it is published anyway — because it is not the console's sentence. It comes from the shared builders the wire compiler also calls, so it is the string an AI client receives. It is platform-published data about the tool.

The category **headings** are the other side of that line. "Data" and "Automations" exist nowhere but on the console's page; they are the console naming its own grouping, and they stay in its config, gated on the per-category counts `/api/admin/instance` publishes. Same for the empty state: this endpoint's answer to a config with no table and no manual automation is an empty array and a zero, never a message. See [DEC-117](../../../decisions.md).

---

## US-ADMIN-CONFIG-MCP-TOOLS: Read which MCP tools this config exposes to an AI

**As a** business admin,
**I want to** read the exact tool names and descriptions my config compiles for MCP,
**so that** I know the whole catalogue an AI may be offered before I connect it, knowing each account is offered only the part its permissions admit.

### Response

```json
{
  "tools": [
    {
      "name": "support-desk_requests_read",
      "category": "table",
      "description": "Read a single record from the requests table"
    }
  ],
  "total": 1
}
```

`?category=table|automation` narrows the listing (action templates are not tools, so `?category=action` is refused 400 like any unknown category); `total` then counts the tools MATCHING the request rather than the whole catalogue, which is the figure a consumer gating on this response needs.

An app with no table and no manual automation answers `{ "tools": [], "total": 0 }`. That is a valid config, not an error state — which is why it is an empty array and not a 404. There is no per-role view and no warning about tables nobody reaches: the console cannot judge an account, and the consent screen names reach at the moment it matters.

The listing is pure config-derivation and is **not** gated by `MCP_ENABLED`. That variable gates the `/mcp` server mount; this endpoint answers "what would this config expose", which is a question worth answering before the mount is turned on.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-CONFIG-MCP-TOOLS-001        | Every table's five operations, and every manual automation, appear as rows whose names the MCP server advertises, with no AI-specific key in the config                  | ✅     |
| ADMIN-CONFIG-MCP-TOOLS-002        | A config with no table and no manual automation answers with an empty array and a zero, not a message                                                                    | ✅     |
| ADMIN-CONFIG-MCP-TOOLS-003        | `?category=table` and `?category=automation` narrow the listing and `total` counts the matches; an action template is never a row, and `?category=action` is refused 400 | ✅     |
| ADMIN-CONFIG-MCP-TOOLS-004        | An anonymous caller gets 404, never 401 or 403                                                                                                                           | ✅     |
| ADMIN-CONFIG-MCP-TOOLS-REGRESSION | An operator reads their exposed tool surface across both branches                                                                                                        | ✅     |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/mcp/tools.ts` (`mcpToolsResponseSchema`, `mcpToolListingSchema`, `mcpToolCategorySchema`)
- **Derivation**: `src/domain/models/app/admin/admin-mcp-tool-listing.ts` (`listMcpTools`) — the name-mirror of the wire compiler
- **Wire contract it mirrors**: `src/presentation/api/mcp/tool-compiler.ts` (`compileMcpTools`)
- **Shared descriptions and names**: `src/domain/models/app/auth/mcp-tool-name-service.ts` (the naming helpers) and the tool compiler's description builders
- **Decision**: DEC-117 (rows, not prose); DEC-1741 (whole catalogue, no per-role view)
- **Route registration**: `src/presentation/api/admin/overview-routes.ts` (`chainAdminRoutes`)
- **Guard wiring**: `src/presentation/api/compose-api-routes.ts` — `authMiddleware` + `requireAdminTier`
- **Consuming surface**: `src/admin/config/pages/developers/mcp.ts` (`/mcp` — the config-derived tools section)
- **E2E Spec**: `specs/admin/config/mcp-tools.spec.ts`

---

## Implementation Notes

**Authorisation.** ADR-022 (A1), same as its siblings. The anti-enumeration 404 is wired upstream by `requireAdminTier()`. A tool name is `{appName}_{entity}_{operation}` — an identifier the operator chose, carrying no credential and no host path.

**Deliberately narrower than the wire tool.** No JSON-Schema input shape, no output schema, no annotations. A docs page shows an operator which tools their config exposes; the authoritative wire contract is the MCP server's own `tools/list`, and a second full projection of one tool is two descriptions that can drift apart.

**Catalogue order**, not alphabetical: tables, then automations, each in the operator's own declaration order. The grouping the operator wrote is information.
