# Environment Variables: Static Builds

> Set where `sovrium build` writes a static site, the address its links use, and whether it writes a sitemap and a robots file.

Use when the person asks: "publish my site on GitHub Pages", "build a static version of my site", "add a sitemap", "the site lives under /docs on my domain".

## Operation

The command is `sovrium build`; it reads the variables below from a `.env` beside the config or from the environment.

## Config

```bash
SOVRIUM_OUTPUT_DIR=./dist
SOVRIUM_BASE_URL=https://example.github.io
SOVRIUM_BASE_PATH=/riverside
SOVRIUM_DEPLOYMENT=github-pages
SOVRIUM_GENERATE_SITEMAP=true
SOVRIUM_GENERATE_ROBOTS=true
```

## Constraints

- `SOVRIUM_OUTPUT_DIR` (default `./dist`): the output directory.
- `SOVRIUM_BASE_URL`: the origin of every sitemap entry, canonical and hreflang link; wins over `BASE_URL`.
- `SOVRIUM_BASE_PATH`: a path prefix for subdirectory deployments, added after `SOVRIUM_BASE_URL` unless it already ends with it.
- `SOVRIUM_DEPLOYMENT`: `github-pages` or `generic`.
- `SOVRIUM_LANGUAGES` (default every `languages.supported` code): comma-separated language codes the sitemap lists. `SOVRIUM_DEFAULT_LANGUAGE`: the default language code.
- `SOVRIUM_GENERATE_SITEMAP` (default `false`): generates a sitemap, and writes the page of each record it lists.
- `SOVRIUM_GENERATE_ROBOTS` (default `false`): generates a robots file.
- `SOVRIUM_BUNDLE_OPTIMIZATION`: `split` or `none`.
- `SOVRIUM_PUBLIC_DIR`: the static-asset directory to copy; `none` disables static serving.
- `MAP_TILES_URL` and `GEOCODER_URL` are checked by `sovrium build` as by `sovrium start` (see **Env Vars: Maps, Search, Video**).

## Prove it live

`sovrium build` writes `dist/sitemap.xml` whose `<loc>` entries start with `SOVRIUM_BASE_URL` followed by `SOVRIUM_BASE_PATH`.
