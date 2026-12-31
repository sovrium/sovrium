# ADR 021: Native Admin Dashboard as a Dogfooded System Config

**Status**: Superseded by [ADR-022](./022-admin-dashboard-operational-data-console.md)

This decision framed the admin dashboard as a configuration editor with a draft, validate, preview and publish ledger. Sovrium's configuration is code only, so ADR-022 removes every configuration-editing surface and keeps the dashboard as a read-only operational data console. One part carries over: the dashboard is itself a Sovrium app, embedded in the binary and mounted in every app (D1 here, D3 in ADR-022).
