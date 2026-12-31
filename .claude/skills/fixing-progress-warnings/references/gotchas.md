# Gotchas

Symptom → fix. Binds nothing. Each entry records what was true when it was met: re-check it
against the current tree before acting on it.

- **`--strict` red at "0 warning(s)"** means an error, not suggestions: suggestions never gate.
  Read the summary line, not the exit code alone.
- **A story-file move forces its spec files to move** in the same change: the checker derives
  the expected spec path from the story's path (a multi-story file maps each story to a
  title-slug spec file, the slug truncated to six words; the warning prints the exact slug).
- **A peer's regeneration invents warnings.** A run during another lane's `bun run progress` or
  asset regeneration can report files mid-write. Re-run once it has finished.
- **A warning that "moved" after you fixed it** often means the fix landed in a wrapped line:
  a `test.step(` title `bun fmt` pushed onto the next line covers nothing.
- **`rg` misses patterns containing `$`.** Searching for `$record` or `$t:` to see whether an
  id or path is cited: use `grep -a` with the `$` escaped.
- **Un-shipping a story** (every criterion back to ⏳) while a manual article still cites it is
  a docs-coverage ratchet error: keep one true criterion green, or move the citation.
- **A criterion cell edit stales the generated docs payload** when the story is cited by a
  manual section: run `bun run build:docs` and commit the regenerated file separately
  (`chore(docs):`), since it lives under `src/`.
- **FEATURES.md is checked both ways**: every non-Planned US id there needs its story, and
  every story needs its FEATURES entry. Keep both sides in one change.
- **`SPEC-PROGRESS.md` is rewritten by every run.** In a lane, commit your regenerated copy
  deliberately; at merge it is regenerated, never hand-merged.
