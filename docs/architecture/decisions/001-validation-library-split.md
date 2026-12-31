# ADR 001: Validation Library Split (Effect Schema vs Zod)

**Status**: Superseded by the current contract, described in [`zod-hono-openapi.md`](../../infrastructure/api/zod-hono-openapi.md)

This decision split validation between Zod (client and OpenAPI) and Effect Schema (server), because OpenAPI tooling could not read Effect Schema. The limit was in the tooling, not in the schemas: Effect Schema emits JSON Schema, which the document generator accepts. Sovrium now has one validation library, Effect Schema, everywhere including `src/domain/models/api/`; `eslint/infrastructure.config.ts` bans `zod` across `src/`. [ADR-009](./009-effect-schema-in-domain-layer.md) records why the domain layer may depend on it.
