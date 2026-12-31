# Config Validation Report

> **Feature Area**: CLI - Configuration Validation
> **Schema**: `src/application/use-cases/config/decode-app-config.ts` (the decode `validate`, `start` and `build` share) + `src/cli/commands/validate.ts` (the report)
> **E2E Specs**: `specs/cli/config-validation-report.spec.ts`
> **Decision**: DEC-270

---

## Overview

`sovrium validate`, `sovrium start` and `sovrium build` refuse a config that does not match the AppSchema. This story is about how many of its mistakes the refusal names: all of them, in one run, grouped by the file they live in. What a single finding says — its path, the property it names, the accepted values — is specified in [Config Validation](config-validation.md); this story only adds that a config holding several mistakes gets every one of them at once.

Part of [Config Validation](config-validation.md), whose `CLI-VALIDATE-` prefix its spec ids carry.

---

## US-CLI-CONFIG-VALIDATION-REPORT: Every Configuration Mistake Reported in One Run

**As a** developer,
**I want to** see every mistake of my configuration in one run of `sovrium validate`, `sovrium start` or `sovrium build`, grouped by the file it lives in,
**so that** I fix them all at once instead of fixing one, running again and discovering the next.

### Every Mistake in One Run

A config with several mistakes reports all of them at once. Fixing one problem, running
`sovrium validate` again and discovering the next is the loop this removes: every
independent problem the schema finds is listed in the same run, each in the wording it
gets when it is the only one — its path, the property it names, `Did you mean …?` when a
near miss is derivable, and the accepted values or variants.

```text
$ sovrium validate app.yaml
Error: Validation failed.

3 problems in 2 files.

  app.yaml
    Expected Auth Strategy, got {"type":"emailAndPasword"}
      at auth.strategies[0]
      Accepted variants: Email and Password Strategy, Magic Link Strategy, OAuth Strategy
    Missing key
      at tables[0].fields[0].name

  pages/home.yaml
    Unknown property 'elemnt' on component type 'text'
      at pages[0].components[0]
      Did you mean 'element'?
      Accepted here: type, children, props, content, …
```

- **Grouped by file, then by position.** Each problem sits under the file it lives in,
  named by its path from the directory of the root config — `pages/home.yaml`, not
  `home.yaml`, because two partials in two folders can share a name. The root file comes
  first, then each `$ref` partial; inside a file, problems follow the order of the keys
  in it. No line number is printed: the loader does not keep one, and the path inside the
  file already locates the key.
- **One problem, one entry.** When a value matches none of the shapes a property accepts,
  only the shape that was meant is reported. A rejected `element: h7` names the value and
  the values it may take — it does not also report `Unexpected key` for the component's
  other properties because some other component shape would not have them.
- **At most 50 in prose.** A file that is wrong from top to bottom would otherwise print
  thousands of lines. The prose report lists the first 50 problems in document order and
  ends with one line counting the rest. `--json` is read by programs and carries every
  finding, with no ceiling.
- **The exit code**: 1 for any number of problems, 0 for none.
- **`start` and `build` print the same report**, between the line naming what did not
  happen and the pointer to `sovrium validate`. They refuse the same configs `validate`
  refuses, so they owe the same list.

The cross-field rules that run once the schema has accepted a config (table names, field references, mutually exclusive keys) report every finding they make too; they run only when the schema has accepted the config, so a config with structural mistakes
reports those first.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                    | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-VALIDATE-052                    | Three independent mistakes in three sections are all reported in one run, each with its path and the help it earns alone (`Did you mean`, accepted values), under a count of the problems; `--json` carries exactly three findings and the exit code stays 1 | ✅     |
| CLI-VALIDATE-053                    | A mistake inside a `$ref` partial is listed under a heading naming that file by its path from the root config directory (`pages/home.yaml`), keeping its wording and suggestion                                                                              | ✅     |
| CLI-VALIDATE-054                    | Mistakes in the root file and in a `$ref` partial are reported together in one run, one heading per file, the root first, and within a file in the order its keys appear                                                                                     | ✅     |
| CLI-VALIDATE-055                    | A single mistake is reported exactly once: a value outside a closed list never also blames its sibling keys, and a missing required field is not repeated or reported again as another kind of problem                                                       | ✅     |
| CLI-VALIDATE-056                    | The prose report lists the first 50 problems in document order and ends with one line counting the rest (`and 10 more problems`); `--json` carries every finding                                                                                             | ✅     |
| CLI-VALIDATE-057                    | `sovrium start` on an invalid config prints the same report `sovrium validate` prints, every problem included, says nothing was started, and exits non-zero without booting                                                                                  | ✅     |
| CLI-VALIDATE-058                    | `sovrium build` on an invalid config prints the same report `sovrium validate` prints, says nothing was built, and exits non-zero                                                                                                                            | ✅     |
| CLI-CONFIG-VALIDATION-REGRESSION-11 | Every mistake of a config is reported in one run, grouped by file, by `validate`, `start` and `build`                                                                                                                                                        | ✅     |
| CLI-VALIDATE-059                    | A mistyped `i18n` language key and a mistyped prop key are reported in one run, each message quoting the key and naming the pattern it must match, with the languages the app declares for a language key; `--json` carries exactly the two findings         | ✅     |
| CLI-VALIDATE-061                    | A mistyped translations language code and a mistyped translation key are each refused by name, with the rule the key breaks and its own path                                                                                                                 | ✅     |
| CLI-VALIDATE-062                    | A mistyped page-meta language and a mistyped head-element attribute are each refused by name, with the rule the key breaks and its own path                                                                                                                  | ✅     |
| CLI-VALIDATE-063                    | A mistyped page feature flag is refused by name, with the camelCase rule and its own path                                                                                                                                                                    | ✅     |
| CLI-VALIDATE-064                    | A mistyped breakpoint prop and a mistyped component variable are each refused by name, with the rule the key breaks and its own path                                                                                                                         | ✅     |
| CLI-VALIDATE-065                    | A mistyped type-scale family is refused by name, with the alphabetic-key rule and its own path                                                                                                                                                               | ✅     |

### Implementation References

- **Decode**: `src/application/use-cases/config/decode-app-config.ts` — `decodeAppConfigObject` decodes with `errors: 'all'`, which lets a run see more than its first mistake; `validate`, `start` and `build` all go through it.
- **Findings**: `src/domain/models/app/app-excess-property-report.ts` — `collectDecodeProblems` turns the decoder's issue tree into one finding per mistake, pruning the union branches the value was compared with and ruled out; `attributeSourcePath` names the `$ref` partial a finding came from by its path from the root config's directory. A record key refused by its key rule is reported as `Key '<key>' is not accepted: <rule>`, and a component `i18n` key adds the languages the app declares (`refusedKeyFinding`).
- **Report**: `src/domain/models/app/app-config-report-service.ts` — `formatProblemReport` renders the count line, one heading per file and the `REPORT_CEILING` of 50 problems; one renderer for the three commands.
- **Commands**: `src/cli/commands/validate.ts`, `src/cli/commands/start.ts`, `src/cli/commands/build.ts` — each prints that report between its own headline and its closing line.

---

## Coverage Summary

| User Story                      | Title                                           | Spec Count | Status   |
| ------------------------------- | ----------------------------------------------- | ---------- | -------- |
| US-CLI-CONFIG-VALIDATION-REPORT | Every Configuration Mistake Reported in One Run | 13         | Complete |
| **Total**                       |                                                 | **13**     |          |
