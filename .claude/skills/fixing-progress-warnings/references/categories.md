# Categories and fix strategies

Each category of `SPEC-WARNINGS.md`, what it detects, and the fix. Every fix creates; none
deletes.

| Category | What it detects | Fix |
|---|---|---|
| **Spec ID References** | A spec id in a story's criterion table (`APP-AI-AGENT-APPROVAL-001`) that no `.spec.ts` contains | Write the `.fixme()` spec in the **home file** of that surface (`writing-e2e-specs`); a new file only for one of its four criteria |
| **Spec Mirror** | A model file in `src/domain/models/app/` with no matching spec file, or a spec file with no matching model | Create the missing spec file to mirror the model, or the missing schema file when the spec exists. Never add an `index.ts` to a directory that is not an `AppSchema` property to silence it |
| **Regression Coverage** | A file with `@spec` tests and no `@regression`, or a regression missing a `test.step()` for an implemented `@spec` id | `regression-test-generator` on the file: a GREEN @spec missing its step is folded into the existing regression, never a new one. A `test.fixme` @spec is exempt by design |
| **Variant Coverage** | A union variant in a domain schema (a `connections` arm) with no dedicated spec file | Create the variant spec file with `.fixme()` tests |
| **Orphaned Spec IDs** | A spec id in a test that no story's criterion table links | Add the id to the story that owns the behaviour (the id's prefix binds the story's file). A `\|` inside a criterion cell also orphans the id: use commas |
| **User Stories: Schema path** | A story citing a `src/domain/models/app/...` file that does not exist | Create the schema file, or update the path when the file verifiably moved. A path to a file a future change will create fails `Path Reference Drift` too: cite it only once it exists |
| **User Stories: E2E Spec path** | A story citing a `specs/...` file that does not exist | First search the spec ids: if the criteria already live in a home file, point the story there. Otherwise add the `.fixme()` tests to the home file of that surface and point the story at it. Create the cited file only when one of the four new-file criteria holds: the story's path is a pointer, not a licence |

## Other findings

| Finding | Fix |
|---|---|
| Duplicate spec id (an **error**) | Renumber the newer one from `bun run ids:next <FAMILY>`, in the spec and its story row together |
| Missing GIVEN / WHEN / THEN comment | Add the marker on its own line; `// WHEN / THEN:` does not count as a THEN |
| Empty or placeholder test data | Replace `[]`, `'foo'`, `TODO` with data a user would enter, enough to discriminate |
| `@spec` test without `.fixme()` and with no assertion (False Green) | A factored assertion helper must be named `expect*`; a poll-only test needs a literal `expect(value)` after the poll |
| Untagged test | Usually the substring `test(` inside a comment: reword it |
| Unmarked extra `@regression` | Fold it into the file's one regression, or mark it `// REGRESSION-SPLIT: <reason>` below the main one when a reason holds (`regression-test-generator`) |
| Schema coherence, YAML | A config fence whose dot path no longer resolves in `AppSchema`: update the path to the current structure, and keep the fence's root key so the path resolves |
| Schema coherence, JSON | A response example that no longer matches the `src/domain/models/api/` schema: update the example to the schema |
| Story over 50 acceptance criteria | Widen an existing row whose criterion the new one extends, or move the new rows to a sibling sub-story file with its own spec file |
| Spec ID gap (`NON_SEQUENTIAL_IDS`) | A suggestion: leave it. Renumbering breaks story links |
