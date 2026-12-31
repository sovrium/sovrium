# shadcn registry snapshot

Recorded 2026-12-20, at `shadcn` 4.24.1 (the devDependency `package.json` pins). The 4.23.0 → 4.24.1
re-pull moved no snapshot byte, as the 4.22.1 → 4.23.0 one did not: all eight files kept their
sha256, only the manifest's version, date and tag-addressed sources changed.

This directory is a pinned copy of the parts of shadcn's registry that Sovrium's default design is
read from (ADR-045 D1). Nothing here is authored in this repository: every file except this README
and `manifest.json` is upstream bytes, unchanged.

| File | Kind | Source |
| --- | --- | --- |
| `index.json` | live | `https://ui.shadcn.com/r/styles/base-nova/index.json`, the base-nova style item |
| `colors/neutral.json` | tag | shadcn-ui/ui `apps/v4/public/r/colors/neutral.json` at `shadcn@<pin>`, the colour variables (`cssVarsV4`) |
| `font-geist.json` | live | `https://ui.shadcn.com/r/styles/base-nova/font-geist.json`, the typeface |
| `registry.json` | live | `https://ui.shadcn.com/r/styles/base-nova/registry.json`, the base-nova index |
| `tailwind.css` | package | `node_modules/shadcn/dist/tailwind.css` of the pinned package, what `@import "shadcn/tailwind.css"` resolves to |
| `new-york-v4/registry.json` | live | `https://ui.shadcn.com/r/styles/new-york-v4/registry.json`, where the `chart-*` blocks live |
| `new-york/registry.json` | tag | shadcn-ui/ui `apps/v4/public/r/styles/new-york/registry.json` at `shadcn@<pin>`, where the `calendar-NN` blocks live |
| `typeset.css` | commit | shadcn-ui/ui `apps/v4/app/(app)/(typeset)/typeset.css` at commit `4233ed1caded` (what `https://ui.shadcn.com/typeset.css` serves); the engine embeds its copy at `src/presentation/design/typeset/typeset.css`, which `bun run build:css-assets` holds byte-equal to this one |

**Kinds.** `tag`, `commit` and `package` files are reproducible: the pin (or the recorded commit)
alone determines the bytes, fetched from `raw.githubusercontent.com/shadcn-ui/ui/<ref>/...`. `live`
files are not. base-nova and new-york-v4 are build outputs of shadcn's site, and
`apps/v4/.gitignore` keeps them out of the repository (it ignores `public/r/styles/*` except
`default/`, `new-york/` and `index.json`). So they exist at no tag, and only the site serves them.

`typeset.css` follows no release tag (its bytes at `shadcn@4.21.5` differ from the pinned
commit's), so it is pinned to an upstream commit. To refresh it, move `TYPESET_COMMIT` in
`scripts/build/pull-shadcn-registry.ts` and re-pull.

The two gallery indexes are kept whole rather than filtered to the blocks the galleries read: a
filtered file would be a derivation, and its sha256 could no longer be checked against what the URL
serves. `manifest.json` records the version, the pull date, and each file's source, sha256 and size.

## Pulling

```bash
bun run pull:shadcn-registry             # write the snapshot and manifest.json
bun run pull:shadcn-registry --dry-run   # fetch and report, write nothing, plus the freshness report
```

**Re-pull only on a version bump**, in the same commit that changes the `shadcn` pin. The command
refuses to run when the installed `shadcn` differs from the declared pin. For the `live` files the
pin names the snapshot and the sha256s are what freeze it, so a re-pull at an unchanged pin can
return different bytes for those four files and only those.

**Freshness.** `--dry-run` also compares what `ui.shadcn.com` serves today for each file with the
manifest, and lists every file that has moved upstream since the pin. It only reports: it exits 0
whatever it finds and writes nothing. A moved file lands only with a version bump.

The files are excluded from Prettier (`.prettierignore`) so that they stay byte-equal to upstream.

## Licence

shadcn/ui is MIT. `licenses/MIT-shadcn-ui.txt` carries its notice and covers this snapshot, as it
covers the component source adapted from the registry.
