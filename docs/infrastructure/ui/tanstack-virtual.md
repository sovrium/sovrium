# TanStack Virtual - Row and column virtualisation of the sheet

## Overview

**Package**: `@tanstack/react-virtual`
**Version**: 3.15.4
**Purpose**: Virtualises the rows and columns of the sheet island, so a sheet of thousands of rows mounts only the cells in view (ADR-063 D1)
**Full Reference**: https://tanstack.com/virtual/latest
**License**: MIT (and its one dependency, `@tanstack/virtual-core` 3.22.2, MIT)

The pin is **exact**. ADR-063 names 3.14.26 as the target release, admitted once it is at least two
weeks old (from 2026-11-17); before that date the rule takes the newest release that is, and on
the intake day (2026-11-13) that was 3.14.24, published 2026-10-29 with `virtual-core` 3.19.9 the
same day. Moving to 3.14.26 later is an ordinary exact-pin bump: `bun add --exact`, then
`bun run build:licenses`. On 2026-11-24 the pin moved to 3.14.28 (`virtual-core` 3.19.13), the
newest release then; the `sheet-island` mount measured 131,448 B against its 132,000 B ceiling.
On 2026-12-20 the pin moved to 3.15.4 (`virtual-core` 3.22.2), released from the 2026-12 hold:
the `sheet-island` mount measured 140,313 B (+9,731 B, all of it in `virtual-core`'s one
`Virtualizer` class: scroll-command settlement, auto-edge alignment, reattach detection, WebKit
wheel holds, stale-index fixes), and its ceiling was raised to 141,731 B.

## Why TanStack Virtual

- **Variable row heights, variable column widths and frozen panes** are what `virtual-core` already
  does; writing them in house was refused in ADR-063 as cost without benefit.
- **Headless**: it computes which indices are in view and their offsets, and draws nothing, so the
  grid keeps shadcn's names and anatomy.
- **Small once shaken**: `useVirtualizer` with React external measured 36,112 bytes minified
  (10,889 gzip) when the ADR was written.
- **Same family as TanStack Query and Table**, already in the stack.

## Where it is used

- **The sheet island's own directory** (ADR-063 D2, created by the island's first commit) is the
  only place it may be imported, reached only through the island's `React.lazy` entry.
- **Everywhere else in `src/`** an import is refused by ESLint `no-restricted-imports`
  (`SHADCN_BANNED_PATHS`, `eslint/infrastructure.config.ts`).

Until the island's first file lands, the ban holds everywhere, and Knip carries an
`ignoreDependencies` entry for the package (`knip.config.ts`) whose exit is that first import. The
island's commit:

1. adds a lifting block after C2 in `eslint/infrastructure.config.ts` for the island's directory,
   restating C2 minus the `@tanstack/react-virtual` path, as the day-picker block does for
   `date-fns`:

   ```ts
   {
     files: ['src/presentation/islands/sheet/**/*.{ts,tsx}'],
     rules: {
       'no-restricted-imports': [
         'error',
         {
           paths: [
             ...REMOVED_VALIDATION_PACKAGES,
             ...SHADCN_BANNED_PATHS.filter((entry) => entry.name !== '@tanstack/react-virtual'),
           ],
           patterns: [...SHADCN_BANNED_PATTERNS, ...UNSTABLE_AI_PATTERNS],
         },
       ],
     },
   },
   ```

2. removes the Knip entry;
3. adds a row to `LAZY_ONLY_LIBRARIES` (`scripts/lib/drift/lazy-only-libraries.ts`) with markers
   proved to survive minification in the built chunks;
4. records the island's mount ceiling and chunk count in `Island Payload Budget`.

## Payload

ADR-063 D2: the sheet island's mount cost, the core formula language included, is at most 300 KB
minified, recorded at first measurement with the formula of `scripts/lib/drift/island-mount-ceilings.ts`
(`max(measured x 1.15, measured + 8 KB)`). Nothing of the sheet is in any page's eager closure.

## Common pitfalls

- **A static import from shared code** puts the virtualiser in the eager closure of every page.
  Import it only inside `islands/sheet/`, behind the lazy entry.
- **`estimateSize` that never measures**: rows with wrapped text need `measureElement` on the row,
  or scrolling jumps.
- **A scroll element that is not the grid's own container** makes `getScrollElement` return the
  page, and every cell mounts.

## References

- TanStack Virtual: https://tanstack.com/virtual/latest
- ADR-063 (`docs/architecture/decisions/063-sheet-island-and-operation-batches.md`)
- `docs/infrastructure/ui/tanstack-table.md`
