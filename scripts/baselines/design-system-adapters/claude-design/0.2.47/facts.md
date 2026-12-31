# Claude Design's design-system files (contract 0.2.47)

Authored 2026-12-24, in our own words, from the Design System artifact type's own guidance as read on
2026-10-17 and 2026-10-18. That guidance is Anthropic's text and is not copied here: a maintainer
who needs it reads it from the type itself (`manifest.json`, `repull`). Every row was read there.

## Where things live

| Fact | Verdict |
| --- | --- |
| A system keeps its content under `project/`; the runtime around it is served read-only | VERIFIED |
| `project/design-system.json` is the index. It carries `v: 3`, `layout: "files"` and a marker object, `createdOnFiles` (or `convertedFrom`); an index with no marker opens read-only | VERIFIED |
| The index holds `title`, `namespace`, `libraries`, `sections`, `groups`, `assetGroups`, `blobs`, `docs` and an optional `lastChange {by, at, via, note}` | VERIFIED |
| `project/tokens.json` holds the tokens, `project/README.md` the written guidance, `project/components/<Name>/preview.html` one live preview per component | VERIFIED |

## `tokens.json`

| Fact | Verdict |
| --- | --- |
| Every family is a LIST, `{"tokens": [{"name", "value", "usage"}]}`. A name-to-value map, DTCG included, parses but shows as an empty family | VERIFIED |
| Colour adds `themes: [{"id", "name"}]`; a value is one string (the first theme) or an object keyed by theme id | VERIFIED |
| A colour is a hex value, a CSS colour function with plain numbers, or an alias written `{other-token}`. `var()`, `color-mix()` and named colours are dropped, as are an alias cycle and an alias of nothing | VERIFIED |
| Type is `{fonts, families, groups: [{name, family, styles: [{name, fontSize, lineHeight, fontWeight, …}]}]}` | VERIFIED |
| Lengths are px, rem, em, a percentage, `0`, or a bare number meaning px | VERIFIED |
| `shadow` takes per-theme values like colour; any other top-level `{tokens: […]}` key, such as `size`, is a family of its own; there is no motion family | VERIFIED |
| Token names are letters, digits, `_`, `.` and `-`, at most 64 characters; every family but type shares one namespace | VERIFIED |

## The cover, `components/Cover/preview.html`

| Fact | Verdict |
| --- | --- |
| The first line is the marker `<!-- @dsCard height=N -->`, from 240 to 360, with no group | VERIFIED |
| It is laid out once at 960px wide and scaled down whole, so nothing in it is responsive | VERIFIED |
| Three parts: colour blocks and one pattern in a single inline SVG painted from token variables, then the name and one muted line of 13 to 14px | VERIFIED |
| The name sits bottom-left in a block at most 440px wide, from 120 down to 64px, on two lines at most, and the blocks stay right of x = 480 | VERIFIED |
| A name too wide for that at 64px goes under a full-width band of blocks 96 to 120px tall | VERIFIED |
| A comment at the top of the SVG states the blocks, the arrangement, the pattern and the scales used | VERIFIED |
