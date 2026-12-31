# ADR 006: Table Permission Configuration Storage and Management

**Status**: Superseded by [ADR-018](./018-table-permissions-as-schema-config.md)

This decision proposed storing table permissions in a dedicated database table with an admin CRUD API. It never shipped. Permissions are schema configuration (`app.tables[].permissions`), evaluated from the domain models; ADR-018 records the design that shipped and why.
