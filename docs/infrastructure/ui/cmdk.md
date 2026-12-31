# cmdk - Command menu

## Overview

**Package**: `cmdk`
**Version**: 1.1.1
**Purpose**: The command menu behind the ⌘K palette: filtering, keyboard highlight and selection, drawn through shadcn/ui's `command` anatomy (ADR-045 D3)
**Full Reference**: https://github.com/pacocoursey/cmdk (shadcn's anatomy: https://ui.shadcn.com/docs/components/command)
**License**: MIT

The pin is **exact** (`1.1.1`, no caret): the payload ceiling below is a measurement of this
version. cmdk replaced the hand-written palette in the shadcn parity P7 command swap: the
inline palette runtime (`render/registry/command-palette-runtime*.ts`), its global stylesheet
and the console's own `admin-command-palette` island were deleted in the same series.

## Why cmdk

- **It is what shadcn's command is built on.** Taking cmdk is taking the `command` anatomy
  (`Command`, `CommandInput`, `CommandList`, `CommandGroup`, `CommandItem`, `CommandEmpty`,
  `CommandSeparator`, `CommandShortcut`) as shadcn ships it.
- **The keyboard model is the library's.** Arrow keys move the highlighted item, Enter selects
  it, and the input is the `combobox` that drives the list. The hand-written runtime
  re-implemented all of that in a script string no linter could read.
- **The cost:** cmdk depends on `@radix-ui/react-dialog`, which Sovrium never mounts (below).
  Since 2026-12-20 the island build resolves cmdk's import of it to a stub that refuses to draw
  (`src/infrastructure/assets/cmdk-dialog-stub-plugin.ts`, composed into the island build's
  plugin), so the Radix dialog stack is not in the island's chunk: only
  `@radix-ui/react-primitive`, `react-id`, `react-compose-refs`, `react-slot` and two
  `@radix-ui/utils` modules remain, about 4.5 KB. `Command.Dialog` would throw if drawn. The
  library stays **lazy-only**.

## Where it is used

| File                                                      | Role                                                                                                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/presentation/islands/parts/command-primitives.tsx`   | The adapted shadcn `command` file. Carries the shadcn MIT notice; its row is in `scripts/baselines/shadcn-provenance.json`                               |
| `src/presentation/design/command-default-classes.ts`      | base-nova's slot classes, read by the parts AND by the server-drawn specimen (`render/registry/command-palette-component.tsx`), so both wear one set     |
| `src/presentation/islands/command/command-island.tsx`     | The one palette island, in two modes: SEARCH (a declared `endpoint`, the console's global search) and BUILT-IN (the page's quick actions and its search) |
| `src/presentation/islands/command/command-*.ts(x)`        | Result groups, built-in actions, the create-record dialog, the open-intent and search hooks                                                              |
| `src/presentation/render/page/command-palette-capture.ts` | Captures the first ⌘K before the island exists; the BUILT-IN palette's host is deferred until that first open                                            |

The island is registered as `command` in `src/presentation/islands/island-registry.ts`, as a
PRIORITY island so the open-intent listener is wired before the first key press.

## Adaptations from shadcn

- **The dialog is Base UI, never `Command.Dialog`.** cmdk's own dialog is Radix; two dialog
  stacks on one page would disagree about focus and dismissal. `CommandDialog` is Sovrium's Base
  UI dialog shell, named by an `aria-label` rather than an off-screen heading.
- **No `cn`.** Class lists are joined, so a `className` adds to a slot's classes.
- **The input wrapper** carries the input group's classes without its roles, so the palette has
  exactly the groups its items form.
- **Icons are inline SVG** (lucide's paths).
- **cmdk's filtering is off** in both modes: search results arrive already chosen by the server,
  and the built-in quick actions keep their token match ("new task" finds "Create new record in
  tasks").
- **Navigation goes through `toSafeRedirectPath`** before `location.assign`. Because the palette
  is now ordinary React code, `sovrium/no-unguarded-navigation` reads that sink; the old
  `COMMAND_PALETTE_RUNTIME` string was invisible to it.

## Import rules

`@radix-ui/*` is banned by name everywhere (`eslint/infrastructure.config.ts`): Base UI is the
primitive layer, and cmdk brings Radix transitively only.

## Payload

Measured by `Island Payload Budget` (`bun run scripts/drift/check-island-payload-budget.ts --table`),
2026-10-13, Bun 1.4.3:

| Measure                | Before                                                                       | After     | Ceiling   |
| ---------------------- | ---------------------------------------------------------------------------- | --------- | --------- |
| Eager closure (code)   | —                                                                            | 260,439 B | 261,000 B |
| `command-island` mount | `admin-command-palette-island` 14,537 B + `command-primitives` stub 50,239 B | 149,272 B | 172,000 B |

Re-measured 2026-12-20, Bun 1.5.0, with the Radix dialog stubbed out of the island build:
the `command-island` mount is **133,494 B** (165,593 B before the stub), and its ceiling was
lowered to the formula, 154,000 B.

A page pays none of the island until a reader opens the palette. `cmdk (+ @radix-ui transitive)`
is a row of `LAZY_ONLY_LIBRARIES` (`scripts/lib/drift/lazy-only-libraries.ts`, markers
`cmdk-input`, `cmdk-list`, `radix.slottable`): a cmdk or Radix module on the eager path fails the
gate.

## Common pitfalls

- **Using `Command.Dialog`** throws: the island build stubs cmdk's Radix dialog out. Draw the
  overlay with `CommandDialog` from `parts/command-primitives` (a Base UI dialog).
- **Turning cmdk's filter back on** re-filters server results the server already ranked, and
  breaks the quick actions' token match.
- **Importing `cmdk` outside the parts file** pulls the Radix stack into another island.

## References

- cmdk: https://github.com/pacocoursey/cmdk
- shadcn/ui command: https://ui.shadcn.com/docs/components/command
- `docs/infrastructure/ui/shadcn.md`
- ADR-045 (`docs/architecture/decisions/045-shadcn-as-the-design-system.md`)
