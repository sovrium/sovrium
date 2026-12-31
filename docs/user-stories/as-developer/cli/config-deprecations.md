# Config Deprecation Warnings

> **Feature Area**: CLI - Configuration Validation
> **Schema**: `src/domain/models/app/app-deprecated-keys.ts` (the table of deprecated keys and the walk that finds them)
> **E2E Specs**: `specs/cli/config-deprecations.spec.ts`
> **Decision**: ADR-039 (config stability on 0.x)

---

## Overview

On 0.x a configuration key is never removed without warning. Before a release refuses a key,
one release still accepts it and says so: `sovrium validate` and `sovrium start` print a
warning that names where the key is, what to write instead, and the release that will
refuse it. The config stays valid during that release, so an app keeps running while its
author updates it.

Part of [Config Validation](config-validation.md), whose `CLI-VALIDATE-` prefix its spec ids carry.

---

## US-CLI-CONFIG-DEPRECATIONS: A Deprecated Key Warns for One Release Before It Is Refused

**As a** developer,
**I want to** be warned by `sovrium validate` and `sovrium start` when my configuration uses a key that is on its way out, naming its replacement and the release that removes it,
**so that** I update my configuration while it still works, instead of discovering the removal when an upgrade refuses to start.

### Behavior

```text
$ sovrium validate app.yaml
Valid configuration
`required` at tables[0].fields[0] is deprecated since 0.31 and will be refused from 0.32. Write `nullable: false` instead.
```

The key and release numbers above are illustrative.

- **Still valid.** A deprecated key is accepted: `validate` exits 0 and prints
  `Valid configuration`, and `start` boots the app.
- **One warning per occurrence.** A key used on three fields earns three warnings, each
  naming the path of the place it is used.
- **Each warning is actionable.** It names the key, its path, the release that will refuse
  it and what to write instead.
- **Warnings stay out of stdout.** `validate` prints them on stderr, like its other notices,
  so a script reading stdout still reads only the success line.
- **`start` prints the same warnings once**, in its startup output.
- **No deprecated key, no warning.** A configuration that uses none prints no deprecation
  line from either command.

### `disabledWhen` on a hosted form field (CLI-VALIDATE-080)

Buttons, button fields and row actions take `disabledWhen`; a field of a form declared under `forms` does not. `validate` refuses a config that carries it there, naming `forms[i].fields[j]`, saying the key has been removed and pointing at `visibleWhen`. A config rewritten with `visibleWhen` validates with no deprecation line. The `start` half of the refusal is `APP-FORMS-030` in [Conditional Logic](../forms/conditional-logic.md). Decision: DEC-874.

### A value that only looks like a relative date (CLI-VALIDATE-081)

An automation may compare a date with a relative one, such as `$today` or `$today+2d`. A value that only looks like one, such as `$today+1m`, is not a mistake that stops an app: it is compared as the text it is, and `validate` and `start` each print one `Warning:` line naming the automation, the field and the value. The app keeps running, as it does with a deprecated key.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                     | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-VALIDATE-060                   | A config using a deprecated key validates (exit 0, `Valid configuration`) and starts, printing one warning per occurrence that names the path, the replacement and the removal release; a config using none prints no warning | ✅     |
| CLI-VALIDATE-080                   | A hosted form field carrying `disabledWhen` is refused by `validate`, the message naming the form field, saying the key has been removed and pointing to `visibleWhen`; the same form rewritten with `visibleWhen` validates  | ✅     |
| CLI-VALIDATE-081                   | An automation comparing with a value that only looks like a relative date (`$today+1m`) gets one `Warning:` line naming automation, field and value; `validate` exits 0 and the app starts                                    | ✅     |
| CLI-CONFIG-DEPRECATIONS-REGRESSION | A deprecated key warns from `validate` and `start` without invalidating the config, and a clean config earns no warning                                                                                                       | ✅     |

### Implementation References

- **Table and walk**: `src/domain/models/app/app-deprecated-keys.ts` — `DEPRECATED_KEYS` (empty between deprecations) and `collectDeprecationWarnings`, which reads the parsed config before it is decoded, because a deprecated key decodes and the error report never sees it.
- **Wiring**: `src/cli/commands/validate.ts`, `start.ts` and `build.ts` print the warnings through `src/cli/runtime/config-deprecation-warnings.ts`. The spec injects a test-only table entry into the spawned CLI, because the production table holds no entry that could exercise the per-occurrence path.

---

## Coverage Summary

| User Story                 | Title                                                       | Spec Count | Status   |
| -------------------------- | ----------------------------------------------------------- | ---------- | -------- |
| US-CLI-CONFIG-DEPRECATIONS | A Deprecated Key Warns for One Release Before It Is Refused | 3          | Complete |
| **Total**                  |                                                             | **3**      |          |
