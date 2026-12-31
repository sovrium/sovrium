# ADR 004: Presentation Layer Feature-Based Structure

**Status**: Superseded by [ADR-034](./034-placement-architecture-one-derivable-home-per-file.md)

This decision grouped presentation code by feature instead of in shared `utils/` directories. ADR-034 keeps that reasoning and replaces the structure: `src/presentation/` holds exactly `api/`, `render/`, `islands/` and `design/`, one home each for HTTP, server rendering, the browser, and what the last two share.
