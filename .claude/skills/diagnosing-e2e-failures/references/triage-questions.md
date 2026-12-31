# Triage questions, categories and hand-off templates

The long form of steps 2 to 6 of the method in `SKILL.md`. Post the written attribution (last
templates on this page) before changing any file.

**Contents:** 1. Failure type · 2. Questions per type · 3. Reading the server and the browser · 4. Solution category · 5. Fix plan by category · 6. Templates

## 1. Failure type

Take the PRIMARY type from the first error in the output, not from the last line Playwright
printed: a timeout is often the echo of an earlier failed request.

| Failure type       | Symptoms                                                                       | Usual root cause                                            |
| ------------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Assertion failure  | `expect(...).toBe()` fails, `toBeVisible()` false, `toHaveText()` mismatch     | behaviour missing or wrong, or a wrong expectation          |
| Selector not found | `locator(...)` resolves to nothing; strict-mode violation (resolves to two)    | element not rendered, wrong page, or a duplicate node       |
| Timeout            | `Test timeout of 30000ms exceeded`, a `waitFor` that never resolves            | the awaited state never arrives, or arrives late under load |
| HTTP error         | 404, 500, 401, 409 from `request` or a page call                               | route missing, server error, authorisation, constraint      |
| Runtime error      | `TypeError`, `ReferenceError`, a page error in the console                     | a crash in server or island code                            |
| Database error     | `relation does not exist`, `column "x" does not exist`, a constraint violation | migration or schema mismatch, dialect difference            |

Record it as:

```
Failure type: <type>
Error message: <exact first error>
Stack trace: <the lines that name Sovrium code or the spec line>
```

If the spec asserts on `X-Eco-Index`, low-data mode or page transfer weight, check it reads the
`ECO_*` values from its fixture rather than hard-coding them
(`docs/architecture/patterns/ecoconception.md`).

## 2. Questions per type

**Assertion failure.** What exactly does the spec expect, and what came back? Is the expectation
consistent with the GREEN specs that assert the same behaviour (same field names, same envelope,
same matcher)? A `<script>`, `<link>` or `<meta>` in `<head>` is never "visible": such an
assertion uses `toBeAttached()`.

**Selector not found.** Which selector, and does the node exist in the served HTML (fetch the
page, or `page.content()`)? Is it on another page or behind a navigation that did not happen? A
strict-mode "resolved to 2 elements" usually means a closed popup still mounted while animating
out, or an sr-only duplicate of visible text.

**Timeout.** What was awaited, and what should have produced it (a click, a response, a
re-render)? Does the trigger exist at all? Does the step pass when run alone? A timeout that
disappears alone is evidence of load or a race, not of a missing feature.

**HTTP error.** The exact method and path. Spec paths are authoritative: never change them to
match a library's method name (the camelCase method `setActiveOrganization` is not a path; the
path is `/api/auth/organization/set-active`). For 404, rule out authorisation first (unauthorised
answers 404 by design), then check the route is chained from
`src/presentation/api/compose-api-routes.ts`. For 401/403, the session: a sign-up switches the
browser's session to the new user. For 500, read the server log (section 3).

**Runtime error.** The first frame in Sovrium code, the value that was undefined, and where it
should have come from.

**Database error.** Which statement, on which dialect. Run the other dialect: some defects exist
only on SQLite or only on Postgres, and the default engine hides the other.

## 3. Reading the server and the browser

Spawned servers are silent unless asked. `DEBUG` (read by `specs/fixtures/server.ts`) streams
their output into the run, prefixed `[SERVER:OUT]` and `[SERVER:ERR]`:

| Value                  | Shows                    | Use for                                       |
| ---------------------- | ------------------------ | --------------------------------------------- |
| `DEBUG=sovrium:server` | server stdout and stderr | 404/500, auth refusals, crashes, migrations   |
| `DEBUG=sovrium:*`      | every Sovrium namespace  | when the server log alone is not enough       |
| `DEBUG=*`              | everything, very noisy   | last resort                                   |

```bash
DEBUG=sovrium:server bun test:e2e -- <spec file> --grep <ID>
```

Narrow with `--grep` first: a whole file's servers interleave. A spec that runs its server
in-process (no spawn) logs to the run's own output.

**Traces.** Local runs do not retry, so the config's `trace: 'on-first-retry'` records nothing.
Ask for one with `--trace on` and open it with `bunx playwright show-trace <trace.zip>` (the path
is printed in the failure block). Opening a trace runs no test.

## 4. Solution category

| Category                | Means                                                         | Next step                                                          |
| ----------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------ |
| Production code missing | the behaviour is not implemented                              | implement (`spec-implementer`)                                     |
| Production code bug     | it exists and is wrong                                        | fix the file and line named in the attribution                     |
| Spec code issue         | wrong selector, wrong matcher, wrong data, a race in a helper | correct it only where GREEN specs show the pattern; else route     |
| Specification issue     | the spec expects behaviour the stories or design contradict   | route to `product-specs-architect`; do not implement               |
| Harness issue           | fixtures, config, ports, shared services, the runner          | route to `repo-toolchain-architect`                                |
| Dependency issue        | a schema, an import or a package missing                      | a missing schema stops the work: route to `product-specs-architect` |
| Not a finding           | load, or a red already present on the base commit             | report it with the evidence; change nothing                        |

## 5. Fix plan by category

- **Production code missing**: the files to create, each with its one home
  (`bun run scripts/drift/check-layout.ts --explain <path>`), the layer, the patterns, and the
  schemas it depends on (which must already exist).
- **Production code bug**: file, line, what it does, what it should do, the smallest change.
- **Spec code issue**: file, line, the GREEN specs that show the right pattern, the corrected
  assertion. Never the GIVEN/WHEN/THEN, never the expected outcome, never an endpoint path.
- **Specification issue**: what the spec expects, what the story or design says, the conflict.
  Ask; do not pick.
- **Harness issue**: the fixture or config line, the evidence, a proposed fix for its owner.
- **Dependency issue**: what is missing and where it should live.

```
Fix plan:
1. <action>
2. <action>
Risks: <what else reads the code you will touch>
Complexity: Low | Medium | High
```

## 6. Templates

### The attribution (post before changing anything)

```markdown
## Test Failure Analysis

### Test
- File: <path>
- Test: <exact title>
- State: RED | GREEN | FIXME; alone: <n runs, verdict>; in a sweep: <n runs, verdict>; on base: <verdict or not run>

### Failure
- Type: <section 1>
- Error: <exact first error>
- Stack: <relevant lines>

### Root cause
- Mechanism: <what happens>
- Evidence: <log lines, values, runs; say how many runs back each claim>
- Confidence: proven (mechanism plus repetition) | likely | hypothesis

### Category and owner
- Category: <section 4>
- Owner: <agent, or "not a finding">

### Fix plan
<section 5>

### Open questions
- <question>?
```

### When the cause or the right behaviour is unclear

```markdown
## Escalation required

### Issue
<the ambiguity>

### What is established
<the attribution so far, with its evidence>

### Options
<each approach with its trade-off>

### Recommendation
<the option you would pick>

### Question
<one specific question>
```

### A spec problem, to `product-specs-architect`

```markdown
## Spec escalation

- Spec file: <path>
- Test: "<title>"
- Issue: missing-schema | empty-test-data | contradictory-assertions | unclear-spec | contradicts-green-spec | race-in-spec | docs-contradict-behaviour
- Detail: <what is wrong, with the GREEN spec or story it contradicts, file and line>
- Blocking: yes | no
```

### A harness cause, to `repo-toolchain-architect`

```markdown
## Harness red

- Spec file and test: <path>, "<title>"
- Harness file: <specs/fixtures/..., playwright.config.ts, specs/global-*.ts, a workflow>
- Evidence: <runs alone / in a sweep / on base; the log lines>
- Proposed fix: <one line>
```
