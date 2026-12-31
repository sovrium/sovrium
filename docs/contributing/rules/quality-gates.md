# Quality-gate contracts

> Generated from [`.claude/rules/quality-gates.md`](../../../.claude/rules/quality-gates.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **Applies** when you touch `scripts/**`, `specs/**`, `drizzle/**`, `eslint/**`, `.github/**`.

The contract of every gate `bun run quality` runs (its rationale, its failure contract and its
skip flag) lives in [`docs/architecture/quality-gates.md`](../../architecture/quality-gates.md),
one paragraph per gate, read on demand.

- **When a gate fails, read its paragraph before fixing anything.** The reason a gate exists is
  usually the reason the obvious "fix" is wrong. A red step of `bun run quality`, and a red row
  of `scripts/quality/check-drift.ts`, prints `Contract: docs/architecture/quality-gates.md:<line>`;
  otherwise search that file for the gate's name as `bun run quality` prints it.
- **Never edit a validator, widen an ignore list or raise a baseline to go green.** A baseline
  moves only the way its paragraph says (most are shrink-only, refrozen from `main`).
- A new gate adds its paragraph to `docs/architecture/quality-gates.md` in the same change-set,
  and its skip flag to `docs/architecture/claude-md/quality-pipeline.md`.
