# ADR 002: Domain Feature Isolation Pattern

**Status**: Superseded by [ADR-034](./034-placement-architecture-one-derivable-home-per-file.md)

This decision forbade one feature model from importing another, over a directory tree that no longer exists. The rule survives in ADR-034, stated over one directory per feature slug: a feature may import itself, `auth`, the kernel, the API contracts, the app root, and the explicit measured edges, and nothing else. `.claude/rules/layout.md` says where a file goes, and `eslint/boundaries.config.ts` enforces it.
