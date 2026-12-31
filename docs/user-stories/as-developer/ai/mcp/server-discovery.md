# Tool Discovery & Capability Negotiation

> **Feature Area**: AI - MCP - Server (Discovery)
> **Schema**: `src/domain/models/process-env/mcp.ts` + MCP `server/discover` / `tools/list` shapes
> **E2E Spec**: `specs/ai/mcp/server-discovery.spec.ts`

## US-AI-MCP-SERVER-DISCOVERY: Modern MCP `server/discover` + `tools/list` discovery flow

**As a** Claude / MCP client (Claude Desktop, Claude Code, ChatGPT Dev Mode, Cursor),
**I want to** discover the server's supported protocol revisions and receive a `tools/list` response that accurately describes every tool the connecting role is allowed to use,
**so that** I can render an accurate UI to the human user (showing which tools are available, their descriptions, and their risk annotations) without out-of-band knowledge of Sovrium-specific naming conventions.

### How It Works

Per [ADR-029](../../../../architecture/decisions/029-better-auth-mcp-and-sdk-v2.md) the protocol speaks revision **`2026-07-28`**. The older revisions are served too, statelessly: a client that opens with `initialize` is answered in its own revision, one request at a time, with no session (-007 to -010).

**That revision is a different era, not a newer version of the same handshake.** It defines no `initialize` method at all. There is no session: capabilities are declared per request in a `_meta` envelope, and the server "must not infer capabilities from prior requests".

| Legacy (≤ `2025-11-25`)               | Modern (`2026-07-28`+)                 |
| ------------------------------------- | -------------------------------------- |
| `initialize` negotiates a session     | **No `initialize`** — not a method     |
| Capabilities declared once, at setup  | Declared **per request**, in `_meta`   |
| `serverInfo` in the `initialize` body | In the response `_meta`                |
| One version pinned by the handshake   | A list advertised by `server/discover` |

The discovery flow is therefore:

1. **`server/discover`** — Server advertises `supportedVersions` (the modern-era subset only), its `capabilities`, and stamps its identity into the response `_meta`. Sovrium advertises `tools` capability with `listChanged: false` (it does not push tool-list change notifications). **This is not a handshake and clients are not required to call it** — a client may go straight to `tools/list` with a valid `_meta` envelope.

2. **`tools/list`** — Client requests the tool catalog. Server returns an array of tool definitions, each with `name`, `description`, `inputSchema` (JSON Schema), and `annotations` (per `server-annotations.md`). Empty array when the caller's account may use no table and start no manual automation (DEC-1741: no AI-specific key decides it).

**Per-request `_meta` envelope** (every request; `protocolVersion` and `clientCapabilities` are required, `clientInfo` is SHOULD):

```json
{
  "_meta": {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
    "io.modelcontextprotocol/clientInfo": { "name": "...", "version": "..." }
  }
}
```

Requests additionally carry the standard `MCP-Protocol-Version` and `Mcp-Method` headers, plus `Mcp-Name` on `tools/call`; each is cross-checked against the body.

**`server/discover` result shape** — note there is **no `serverInfo` body field**; identity travels in `_meta`:

```json
{
  "supportedVersions": ["2026-07-28"],
  "capabilities": {
    "tools": { "listChanged": false }
  },
  "_meta": {
    "io.modelcontextprotocol/serverInfo": {
      "name": "sovrium-{appName}",
      "version": "{packageVersion}"
    }
  }
}
```

**`tools/list` filtering**: The list returned to a client depends on the connecting role. A viewer role never sees create/update/delete tools; a member role sees a subset based on RBAC; admin sees the full surface plus internals (when `MCP_EXPOSE_INTERNALS=true`).

**Pagination**: The MCP spec allows pagination of `tools/list` via a `cursor` parameter. Sovrium returns the entire tool list in a single response (no pagination) — typical app schemas have ≤200 tools, well within the response budget.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AI-MCP-DISCOVERY-001 | `server/discover` advertises exactly protocol version `2026-07-28`                                                                                                                                                                                                                                                                         | ✅     |
| APP-AI-MCP-DISCOVERY-002 | server identity is stamped as `sovrium-{appName}` in response `_meta`, derived from `app.name`                                                                                                                                                                                                                                             | ✅     |
| APP-AI-MCP-DISCOVERY-003 | `server/discover` returns `capabilities.tools.listChanged: false`                                                                                                                                                                                                                                                                          | ✅     |
| APP-AI-MCP-DISCOVERY-004 | `tools/list` returns an empty `tools` array for a caller whose role may read no table and start no manual automation, though the app declares both (even with `MCP_ENABLED=true`)                                                                                                                                                          | ✅     |
| APP-AI-MCP-DISCOVERY-005 | Each tool in `tools/list` includes `name`, `description`, `inputSchema`, and `annotations` keys                                                                                                                                                                                                                                            | ✅     |
| APP-AI-MCP-DISCOVERY-006 | `tools/list` returned to a viewer-role client excludes mutation tools (`_create`, `_update`, `_delete`)                                                                                                                                                                                                                                    | ✅     |
| APP-AI-MCP-DISCOVERY-007 | A client of an older protocol revision (`2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`) completes the `initialize` handshake in its own revision, is named the server, gets no session id, and has `notifications/initialized` acknowledged `202`                                                                                  | ✅     |
| APP-AI-MCP-DISCOVERY-008 | An older-revision client holding a key sees exactly the tools a `2026-07-28` client holding the same key sees, is refused a tool its role lacks with the same `Tool not found` answer, and writes a record with a tool its role has                                                                                                        | ✅     |
| APP-AI-MCP-DISCOVERY-009 | An older-revision client that opens the event stream with `GET` gets an empty stream, one that sends `DELETE` gets `405` with an `Allow` header naming `GET` and `POST`, and a `DELETE` without a credential is `401`                                                                                                                      | ✅     |
| APP-AI-MCP-DISCOVERY-010 | An `initialize` naming a revision the server does not know is answered in `2025-11-25`, the newest older revision it speaks, and one whose version is not a string is refused `-32602`                                                                                                                                                     | ✅     |
| APP-AI-MCP-DISCOVERY-011 | The server introduces itself, on `server/discover` and on an older client's `initialize` alike, with a `title` from the app's display name, its `description`, its public address as `websiteUrl`, and the 192 and 512 pixel icons of its home page favicon set as absolute https URLs on its own origin; its `name` stays `sovrium-{app}` | ✅     |
| APP-AI-MCP-DISCOVERY-012 | An app with no display name, no favicon of its own and no https address is introduced with its name as `title`, no description and no icon, never the engine's default favicon                                                                                                                                                             | ✅     |
| APP-AI-MCP-DISCOVERY-013 | The protected-resource document names the resource with `resource_name`, the app's display name, else its name                                                                                                                                                                                                                             | ✅     |

### Implementation Notes (-011 to -013)

- **Where the identity comes from.** `title` = `displayName ?? name`, `description` = the app's description, `websiteUrl` = the `BASE_URL` origin, `icons` = the home page favicon set's 192, 512 and SVG entries made absolute on that origin (the same choice the web app manifest makes), only when the app declares a favicon and the origin is https. No new schema key. The identity is built once and served by both the `server/discover` stamp and the legacy `initialize` answer.
- **Icons.** A client that shows connectors by name lists icons only for an app served over https that declares its own favicon.
- **The resource's name (-013).** RFC 9728 `resource_name` = `displayName ?? name`, added where the protected-resource document is served (`setupOauthProtectedResourceRoute`).
- **Decision**: DEC-1737.

### E2E Spec File

- `specs/ai/mcp/server-discovery.spec.ts`

### Implementation References

- **MCP Spec — Initialize**: https://spec.modelcontextprotocol.io/specification/basic/lifecycle/#initialization
- **MCP Spec — Tools**: https://spec.modelcontextprotocol.io/specification/server/tools/
- **Decision**: DEC-022 (MCP server availability via env vars)
