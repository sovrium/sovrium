# AI RAG Search and Access

> Rebuilding the knowledge index, searching it directly, and why a search never returns a passage the caller may not read.

Use when the person asks: "the assistant doesn't know about the documents I just added", "rebuild the AI index", "can the assistant show a member the admin-only cost centre?", "search our knowledge base".

## Operation

No operation ships for this yet: rebuild from the shell with `sovrium reindex`, without an account or a running server (**Rebuilding the AI Knowledge Index**).

```bash
sovrium reindex
```

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - id: 1
    name: invoices
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: cost_center, type: single-line-text },
      ]
    permissions: { read: authenticated, fields: [{ field: cost_center, read: [admin] }] }
agents:
  - {
      name: billing-agent,
      role: member,
      systemPrompt: You answer about invoices.,
      knowledge: { tables: [{ table: invoices, fields: [title, cost_center] }] },
    }
```

A member searching invoices finds the title, never the admin-only `cost_center`.

## Constraints on rebuilding and searching

- `POST /api/ai/rag/rebuild` re-embeds the configured sources and persists the vectors: admin-equivalent roles only, and `404` on an app without `auth` or for a key naming one organisation. With `auth.passkeys.requireForAdmin` on, it needs a session opened with a passkey; `sovrium reindex` needs none.
- `POST /api/ai/rag/search` embeds a query, searches, filters by threshold and returns ranked results; `429` past the caller's AI budget (`AI_CHAT_RATE_LIMIT`).
- On PostgreSQL every boot re-embeds table knowledge; searches may return fewer table results while it runs.

## Constraints on who sees a passage

- A search returns only what the records API would show the caller. A table passage needs her to read its row and every field it holds. A document passage needs her to be allowed to call an agent that uses that document. `GET /api/ai/rag/status` follows the same rule.
- On an app with `auth`, a search needs a session, even when searching the knowledge of an agent with a wider role.
- Row checks: the table's read permission (role, groups, assignment roles), then its row-level read rule. A trashed record leaves the index; restoring it embeds it again.
- Listed fields are embedded in separate chunks per read permission. A changed field permission applies from the next search.
- A chunk naming no fields, or a field the table no longer has, is returned to no one, so chunks from older versions are never served. A document no agent retrieves is returned to no one.
- A visitor signed in to nothing reaches knowledge only through an agent whose trigger is `all`: tables with `read: all`, fields she may read, rows her row rules admit.

## Prove it live

As a member, `POST /api/ai/rag/search` for a cost centre returns invoice titles and no `cost_center` text; as an admin, it returns both.
