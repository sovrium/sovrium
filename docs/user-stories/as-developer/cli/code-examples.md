# Code Examples in Package

> **Feature Area**: CLI - Bundled Examples
> **Schema**: N/A (static content)
> **E2E Specs**: `specs/cli/code-examples.spec.ts`

---

## Overview

Sovrium ships with a `src/templates/` directory of ready-to-use app templates, each one config only: `app.yaml`, `config/`, `seed/`, `public/` and one `template.yaml` of hand-written prose. These examples serve as documentation, starting points for new projects via `sovrium init --template`, and validation targets to ensure all bundled configs remain valid across releases.

---

## US-CLI-CODE-EXAMPLES: Code Examples in Package

**As a** developer,
**I want to** have valid, indexed, and `init`-integrated example configurations bundled with Sovrium,
**so that** I can start new projects from working templates without searching documentation.

### CLI Usage

```bash
# All templates should pass validation
sovrium validate src/templates/hello-world/app.yaml
sovrium validate src/templates/crm/app.yaml

# Initialize from bundled example
sovrium init --template hello-world
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                    | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-EXAMPLES-001             | `src/templates/` directory is bundled with CLI binary                                                                                                                                                        | ✅     |
| CLI-EXAMPLES-002             | Examples are accessible from the installed CLI                                                                                                                                                               | ✅     |
| CLI-EXAMPLES-003             | `src/templates/README.md` exists with list of all examples                                                                                                                                                   | ✅     |
| CLI-EXAMPLES-004             | Each example has a name and one-line description                                                                                                                                                             | ✅     |
| CLI-EXAMPLES-005             | All example YAML files pass `sovrium validate`                                                                                                                                                               | ✅     |
| CLI-EXAMPLES-006             | CI runs validation against all examples on every release                                                                                                                                                     | ✅     |
| CLI-EXAMPLES-007             | `--template` flag copies files from matching `src/templates/` entry                                                                                                                                          | ✅     |
| CLI-EXAMPLES-008             | Lists available templates when invalid name provided                                                                                                                                                         | ✅     |
| CLI-EXAMPLES-009             | Every template directory is config-only: none of `README.md`, `LICENSE`, `CLAUDE.md`, `.env.example`, `scalingo.json`, `.buildpacks`, `Procfile` or `public/README.md` is checked in, and `template.yaml` is | ✅     |
| CLI-EXAMPLES-010             | `init --template` writes `CLAUDE.md`, `.env.example` and `.gitignore` beside `app.yaml`, and no `README.md`, `LICENSE`, Scalingo manifest or `template.yaml`                                                 | ✅     |
| CLI-EXAMPLES-011             | Every `catalog.json` entry carries the name, tagline and category the template gallery reads                                                                                                                 | ✅     |
| CLI-CODE-EXAMPLES-REGRESSION | Complete code examples workflow passes regression test                                                                                                                                                       | ✅     |

> **Config-only templates (CLI-EXAMPLES-009, -010)**: a template directory holds its config, seed, `public/` assets and one `template.yaml` of hand-written prose. `sovrium init` renders `CLAUDE.md` and `.env.example` (and `public/README.md` for a website) from them. A template is read in the Sovrium repository at `src/templates/<slug>/`. No Scalingo manifest is written: Sovrium Cloud (`sovrium deploy`) is the deploy path, and any other host runs the binary with the config.

> **Note**: Per-example regression tests (`CLI-VALIDATE-HELLO-WORLD-REGRESSION`, `CLI-VALIDATE-CRUD-APP-REGRESSION`, `CLI-VALIDATE-API-ONLY-REGRESSION`) are covered by their respective example user stories in `specs/templates/`.

> **Scope of CLI-EXAMPLES-011**: `src/templates/catalog.json` is what every template gallery is built from: the desktop start screen, `sovrium templates` and the public website. Each entry carries a display name, a one-line tagline of at most 80 characters and one of the category keys the start screen orders by (`starter`, `tables`, `forms`, `automations`, `website`, `workspace`, `internal`, `backend`). The catalog lists every template and nothing else (CLI-EXAMPLES-009), and no name is kept for an app that is not a template (DEC-2180).

### Implementation References

- Template catalog: `src/templates/catalog.json`
- Template bundles: `src/templates/<slug>/`
- E2E spec: `specs/cli/code-examples.spec.ts`

---

## Coverage Summary

| User Story           | Title                    | Spec Count            | Status |
| -------------------- | ------------------------ | --------------------- | ------ |
| US-CLI-CODE-EXAMPLES | Code Examples in Package | 11 + 1 regression     | ✅     |
| **Total**            |                          | **11 + 1 regression** |        |
