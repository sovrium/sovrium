# ADR 011: MCP Server Custom Implementation (Reject SDK Migration)

**Status**: Superseded by [ADR-029](./029-better-auth-mcp-and-sdk-v2.md)

This decision kept a hand-written MCP server because the SDK available then covered none of the authentication, RBAC, rate limiting and audit it needed. A later package, `@better-auth/mcp`, does cover the authentication side, so ADR-029 adopts it together with the MCP SDK v2 handler.
