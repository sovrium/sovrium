# `sovrium init` — Template Bundle Contract

> **Feature Area**: CLI - Project Scaffolding
> **Command**: `sovrium init [dir] [--template <name>]`
> **Source**: `src/cli/commands/init.ts`
> **E2E Specs**: `specs/cli/commands/init-template-bundle.spec.ts`
> **Sibling Story**: [init.md](./init.md) (`US-CLI-COMMANDS-INIT`) — invocation contract

---

## US-CLI-COMMANDS-INIT-TEMPLATE-BUNDLE: Template Bundle Contract

**As a** developer scaffolding a Sovrium project from a template (e.g. `crm`),
**I want to** have `sovrium init --template <name>` copy that template's config tree, write a `CLAUDE.md` describing that app, and write the agent skills of my Sovrium version beside it,
**so that** what I get on disk is the template's app with guidance written for it, and my Claude Code workflow is ready on the first run.

### Bundle Contract

`--template <name>` copies the template's config tree and renders what is generated from it (DEC-903):

- The full config tree, preserving nested subpaths like `config/tables/` and `config/pages/` — never flattened to the project root.
- A `CLAUDE.md` rendered from the template's config and its `template.yaml`: a heading naming the app (the `name` of its `app.yaml`), the template's preamble with its `## This app at a glance`, a `---` line, then exactly the platform guidance a bare `sovrium init` writes below its heading.
- The binary's agent skills, written into `.claude/skills/` exactly as `sovrium skills` writes them, and the config editor agent file `.claude/agents/sovrium-config-editor.md` beside them. A template checks no agent file in (`CLI-CLAUDE-BUNDLE-002`, `-003`); both come from the binary, so they match the version that scaffolded the project rather than the version the template was last edited with.

Legacy template aliases (e.g. `landing` → `landing-page`) resolve to the canonical template and deliver that template's bundle unchanged.

`CLI-INIT-BUNDLE-003` reads the scaffold only through the CLI's own output — the scaffolded `app.yaml` for the name, a bare `sovrium init` for the tail — and never a file in the template tree, so it holds whether `CLAUDE.md` is copied from the tree or rendered from it. The tail comparison is the load-bearing half: a template project and a bare one must carry the same words of platform guidance, so a renderer that drops or rewords a section of it fails here.

### Why This Is Split from `US-CLI-COMMANDS-INIT`

Bundle bugs (missing `CLAUDE.md`, clobbered agent file, flattened directory tree) leave the user with a working CLI but a broken editor workflow — they only surface days later when the user opens Claude Code. Invocation bugs (wrong exit code, wrong error message) surface immediately. Splitting the contracts keeps the failure-surface vocabulary distinct in the spec suite and the progress dashboard.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                            | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-INIT-BUNDLE-001          | `--template crm` copies the full config tree (`app.yaml`, `config/auth.yaml`, `config/design.yaml`, `config/tables/*`)                                                                                                               | ✅     |
| CLI-INIT-BUNDLE-002          | The same run yields `CLAUDE.md`, the agent skills (`.claude/skills/sovrium-app/SKILL.md` and its manifest) and one agent file, `.claude/agents/sovrium-config-editor.md`, written by the binary                                      | ✅     |
| CLI-INIT-BUNDLE-003          | The brief names the app and, from its shared part on, is exactly what a bare init writes; the scaffold's notes carry the template's glance; the skills and the agent file written are byte-identical to what `sovrium skills` writes | ✅     |
| CLI-INIT-BUNDLE-005          | Nested config subpaths are preserved (`config/tables/`, `config/pages/`), never flattened                                                                                                                                            | ✅     |
| CLI-INIT-BUNDLE-REGRESSION   | Full template-bundle workflow                                                                                                                                                                                                        | ✅     |
| CLI-INIT-BUNDLE-REGRESSION-2 | A template scaffold carries its rendered `CLAUDE.md` and the binary's skills beside it                                                                                                                                               | [ ]    |

### Implementation References

- Command handler: `src/cli/commands/init.ts`
- Template name resolution: the embedded catalogue, read by `readEmbeddedTemplateCatalog` in `src/cli/commands/templates-catalog.ts` and used by `src/cli/commands/init.ts`
- Bundled templates: `src/templates/<slug>/` (config and `template.yaml`; `CLAUDE.md` is rendered at init)
- Skills writer: shared with the `sovrium skills` verb (see [skills.md](./skills.md))
- E2E spec: `specs/cli/commands/init-template-bundle.spec.ts`
