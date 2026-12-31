# Field-Level Permissions over MCP

> **Feature Area**: AI - MCP - Server (Field Permissions)
> **Schema**: `src/domain/models/app/tables/table.ts` (`permissions.fields`)
> **E2E Spec**: `specs/ai/mcp/server-field-permissions.spec.ts`

## US-AI-MCP-SERVER-FIELD-PERMISSIONS: An AI reads and writes exactly the fields its user may

**As a** developer,
**I want to** have the field rules I declare once in `permissions.fields` decide what every MCP tool reads and writes, exactly as they decide it for the records API,
**so that** an AI connected to an account sees and changes exactly the fields that account may, with no second, AI-only field list to keep in step (DEC-1741).

### How It Works

A table tool reads and writes fields through the records API's field rules, for the connecting account's role and groups:

- **Read**: a field the role may not read is absent from every record the list and read tools return.
- **Write**: a create or update naming a field the role may not write is refused as the records API refuses it (`-32603` `Resource not found`, the anti-enumeration answer), and nothing is written.
- **Undeclared and engine columns**: answered as the records API answers them (`-008`, `-009`).

**There is no AI-only exposure mode.** A config that declares `aiAccess` is refused at validation. To keep a field from a person's AI, keep it from the person: a field rule that a role may not read applies to that role in the web UI, the records API and MCP alike.

### Configuration Example

```yaml
tables:
  - name: customers
    fields:
      - { name: name, type: single-line-text }
      - { name: email, type: email }
      - { name: ssn, type: single-line-text } # PII
      - { name: dob, type: date } # PII
      - { name: notes, type: long-text }
    permissions:
      fields:
        - { field: ssn, read: ['admin'], write: ['admin'] }
        - { field: dob, read: ['admin'], write: ['admin'] }
```

An admin's AI reads and writes `ssn` and `dob`, as the admin does; a member's AI never sees them, as the member does not.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                                                                                                 | Status |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-FIELDS-003 | With no AI-specific key in the config, an admin's list and read tools return `ssn` and `dob`, which the field rules let admins read, alongside every other field                                                                                                                                                                          | ✅     |
| APP-AI-MCP-FIELDS-004 | With no AI-specific key in the config, an admin's create naming `ssn`, a field only admins may write, is written, and the same create from a member is answered `-32603` `Resource not found` and writes nothing                                                                                                                          | ✅     |
| APP-AI-MCP-FIELDS-006 | A member's list and read tools return records without `ssn` and `dob`, the fields the field rules keep from members, and with every field a member may read                                                                                                                                                                               | ✅     |
| APP-AI-MCP-FIELDS-008 | The table tools advertise no field names, so a create or update naming a field the table does not declare is answered to a caller exactly as one naming a field she may not write, and a caller who may read or write every field is told which field it does not declare                                                                 | ✅     |
| APP-AI-MCP-FIELDS-009 | A create or update naming a column the engine keeps (`id`, `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by` or `deleted_by`) that the table does not declare is refused with `-32602` and `Cannot write to readonly field '<name>'`, to a member and to an admin, before any field permission, and nothing is written | ✅     |

### A field the table does not declare (`APP-AI-MCP-FIELDS-008`)

The tools advertise no field names. The write tools answer as the records API does (DEC-1331): a field she may not write and a field the table does not declare get the same `-32603` "Resource not found", and a caller who may read or write every field is told the undeclared field by name (`-32602`).

### A column the engine keeps (`APP-AI-MCP-FIELDS-009`)

The write tools answer as the records API does (DEC-1337): a create or an update naming a column the engine keeps, on a table declaring no field of that name, is refused with `-32602` and `Cannot write to readonly field '<name>'`, for every caller, before any field permission; nothing is written.

### E2E Spec File

- `specs/ai/mcp/server-field-permissions.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/tables/table.ts` (`permissions.fields`)
- **Write rules**: `src/presentation/api/mcp/write-tool-rules.ts`, `src/presentation/api/mcp/caller-authority.ts` (`findFirstFieldWriteViolation`)
- **Decision**: DEC-022 (MCP server availability via env vars); DEC-1331 (a field the caller may not write is answered as missing); DEC-1741 (no AI-only field list)
