# ADR-003: Authorization Strategy for Table APIs

## Status

**Accepted** (2025-01-25)

## Context

Sovrium requires fine-grained access control for table records APIs with:

- Role-based access control (RBAC) with Better Auth
- Table-level operation permissions (CRUD)
- Field-level read/write permissions
- Protection against enumeration attacks

## Decision

We will implement a layered authorization strategy:

### 1. Authentication Layer (Better Auth)

- Use Better Auth (^1.5.1) with Organization plugin
- Extract user context (id, userId, role) from session
- Middleware validates all requests require authentication

### 2. Authorization Service (Effect.ts)

- Application layer service using Effect.ts for typed error handling
- Centralized permission checks: table-level, field-level
- Dependency injection via Effect Layer

### 3. Permission Model (RBAC + FBAC)

**Three default roles**:

- `admin`: Full access to all tables and fields
- `member`: Read/create/update (no delete), field restrictions configurable
- `viewer`: Read-only, field restrictions configurable

**Permission structure**:

```typescript
{
  [role: string]: {
    table: { read, create, update, delete },
    fields: { [fieldName: string]: { read?, write? } }
  }
}
```

**Default behavior**:

- If field not listed: `read: true`, `write: true`
- Empty `fields: {}` grants full field access

### 4. User-Based Data Access

- User-specific data filtering where appropriate
- Return 404 (not 403) for unauthorized access to prevent enumeration

### 5. Permission Check Order

Critical order to prevent information leakage:

1. **Authentication** (401) - Check user is authenticated
2. **Data Access** (404) - Check record exists and user has access
3. **Table-Level Permissions** (403) - Check user can perform operation
4. **Field-Level Permissions** (403) - Check user can access specific fields

### 6. Readonly System Fields

Always protected regardless of permissions: `id`, `created_at`, `updated_at`

## Consequences

### Positive

- **Security**: Multi-layered defense with auth, org isolation, and permissions
- **Flexibility**: Field-level granularity allows fine-tuned access control
- **Type Safety**: Effect.ts provides typed errors and composable authorization logic
- **Testability**: Centralized service easy to mock and test
- **Performance**: Permission checks cached, field lists computed once per request
- **Privacy**: 404 for cross-org access prevents organization enumeration

### Negative

- **Complexity**: Multiple permission layers increase implementation effort
- **Database Queries**: Organization filtering adds WHERE clause to all queries
- **Cache Management**: Permission configuration changes require cache invalidation
- **Migration Path**: Existing APIs must be retrofitted with permission checks

### Mitigations

- **Linter enforcement**: ESLint rules detect missing organization filters
- **Spec coverage**: 100+ E2E specs validate all permission scenarios
- **Documentation**: Comprehensive patterns guide implementation
- **Caching**: Permission config cached per user+table to minimize DB queries

## Alternatives Considered

### Alternative 1: Attribute-Based Access Control (ABAC)

**Rejected**: Too complex for Phase 0. RBAC + field-level permissions sufficient.

### Alternative 2: ACLs (Access Control Lists)

**Rejected**: Per-record ACLs don't scale well for multi-tenant systems. Role-based approach simpler.

### Alternative 3: GraphQL Field-Level Permissions

**Rejected**: Sovrium uses REST APIs, not GraphQL. Field filtering implemented at route layer.

### Alternative 4: JWT Claims for Permissions

**Rejected**: Permissions can change frequently. Better to fetch from database on each request with caching.

### Alternative 5: 403 for Cross-Org Access

**Rejected**: Returning 403 for cross-org access reveals record existence, enabling enumeration attacks. 404 is safer.

## Related Documentation

> **Pointer maintenance, 2026-08-26.** The `authorization-*.md` guides describe the
> permission-first schema and the 401/404 split. Alternative 5 above gives the reason for 404, and
> `Effect Service` points at the file that explains why there is no such service.
>
> "Alternative 4" above is superseded on the storage question by
> [ADR 018](./018-table-permissions-as-schema-config.md): permissions are schema
> config, not a database row fetched per request.

- Overview: [`authorization-dual-layer-architecture.md`](../patterns/authorization-dual-layer-architecture.md)
- Implementation: [`authorization-api-routes.md`](../patterns/authorization-api-routes.md)
- Better Auth: [`authorization-better-auth-integration.md`](../patterns/authorization-better-auth-integration.md)
- Why no Effect service: [`authorization-effect-service.md`](../patterns/authorization-effect-service.md)
- Field Permissions: [`authorization-field-level-permissions.md`](../patterns/authorization-field-level-permissions.md)
- Error Handling: [`authorization-error-handling.md`](../patterns/authorization-error-handling.md)
- Real call sites: [`authorization-implementation-examples.md`](../patterns/authorization-implementation-examples.md)

## References

- Better Auth Organization Plugin: https://www.better-auth.com/docs/plugins/organization
- Effect.ts Error Handling: https://effect.website/docs/error-management/expected-errors
- OWASP Access Control: https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/05-Authorization_Testing/README
