# `sovrium build` — Build Static Site Output

> **Feature Area**: CLI - Static Site Generation
> **Command**: `sovrium build [config] [--publicDir <path>]`
> **Source**: `src/cli/commands/build.ts`
> **E2E Specs**: `specs/cli/building-static.spec.ts` (binary-mode `build` coverage: `specs/infrastructure/binary-packaging-tier/cli-command-parity.spec.ts`)
> **Canonical Story**: [Building Static](../building-static.md) (`US-CLI-BUILDING-STATIC`)

---

## US-CLI-COMMANDS-BUILD: `sovrium build` Command Surface

**As a** developer deploying a Sovrium app to static hosting (GitHub Pages, Netlify, S3, etc.),
**I want to** run `sovrium build app.yaml` to produce a directory of pre-rendered HTML, CSS, and assets,
**so that** I can serve my app from a CDN without running a Node.js or Bun process in production.

### Behavior

#### Config formats

`sovrium build` accepts the same config formats as `sovrium start` and `sovrium validate`: `.json`, `.yaml`, `.yml`, and `.ts`. All four route through one shared loader (`parseAppSchema` → `loadSchemaFromFile`), so format support stays in lockstep across commands. A `.ts` config is dynamically imported and must provide a default-exported app object (`export default { name: "...", ... }`); JSON/YAML configs are parsed and may use `$ref` includes (TypeScript configs use native `import` instead).

#### Output

The default output directory is `./dist`. Override via `--publicDir <path>` or `SOVRIUM_OUTPUT_DIR=<path>`.

Generated artifacts include:

- Static HTML for every page in the schema
- Compiled Tailwind CSS at `output.css`
- Static asset copies (images, fonts, etc.)
- Optional `sitemap.xml`, `robots.txt`, `manifest.json`
- Per-language directory structure (i18n)

#### Collection records in the static sitemap

With `SOVRIUM_GENERATE_SITEMAP=true`, the `sitemap.xml` a build writes lists the same record addresses the running server's `/sitemap.xml` lists for the same configuration and the same data. A collection page contributes one `<url>` per record when an anonymous visitor could open it: its table is readable by everyone with no row rule, the field its address is built from is readable by everyone, and the record is not deleted. Each `<loc>` is absolute, built from `SOVRIUM_BASE_URL`.

A sitemap is a promise that each address it lists answers, and a static host answers only the files the build wrote. So every record address the built sitemap lists is also written as a page by the same build, exactly as a declared page is.

Past 5 000 addresses, `sitemap.xml` becomes a sitemap index naming `sitemap-1.xml`, `sitemap-2.xml`, and so on, and the build writes each of those files beside it, at most 5 000 addresses each. A configuration with no collection an anonymous visitor could read builds a `sitemap.xml` with no record address, and no numbered files.

#### Script files

A built page loads its scripts from `/assets/`, and a static host serves only the files the build wrote. So the build writes each script the pages load as `assets/<name>.js`, holding the JavaScript itself, and every `<script src>` in a built page names a file the same build wrote. No script is written under an `.html` name.

The live-reload script belongs to `sovrium start --watch` and to nothing a static host serves: a built page never loads `/assets/dev-reload.js`, and the build never writes it, whatever `NODE_ENV` is set to.

#### Deployment targets

`SOVRIUM_DEPLOYMENT=github-pages` adjusts asset paths and emits a `.nojekyll` marker. The default `generic` deployment produces vanilla static output suitable for any host.

#### Binary compilation

The `sovrium` binary itself is produced via `bun build --compile` and bundles its own copy of `building-static.ts` so `sovrium build` works from a single executable with no Bun runtime dependency.

### Example Invocations

```bash
# Default build into ./dist
$ sovrium build app.yaml
[build] wrote 12 pages, output.css, 8 assets to ./dist

# TypeScript config (default-exported app object)
$ sovrium build app.ts --publicDir ./public
[build] wrote 12 pages to ./public

# Custom output directory
$ sovrium build app.yaml --publicDir ./public
[build] wrote 12 pages to ./public

# Env-var output directory
$ SOVRIUM_OUTPUT_DIR=./out sovrium build app.yaml

# GitHub Pages deployment (adjusts asset paths, emits .nojekyll)
$ SOVRIUM_DEPLOYMENT=github-pages sovrium build app.yaml

# Sub-path deployment for hosting under /my-app/
$ SOVRIUM_BASE_PATH=/my-app/ sovrium build app.yaml

# Generate sitemap and robots.txt
$ SOVRIUM_GENERATE_SITEMAP=true SOVRIUM_GENERATE_ROBOTS=true sovrium build app.yaml

# Multi-language build
$ SOVRIUM_LANGUAGES=en,fr,es SOVRIUM_DEFAULT_LANGUAGE=en sovrium build app.yaml
[build] wrote ./dist/en/, ./dist/fr/, ./dist/es/
```

### Acceptance Criteria

The criteria below cover the **invocation contract** for `sovrium build` (positional config arg parsing, `--publicDir` flag, env-var passthrough, exit codes on missing/invalid input). Behavioral coverage of the actual build output (pages rendered, CSS compiled, deployment artifacts) lives under `US-CLI-BUILDING-STATIC` in [building-static.md](../building-static.md). Binary-mode `build` command-surface recognition is owned by the `@packaging` tier (`US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-001`, `CLI-PACKAGING-CLI-005`) in [binary-packaging-tier.md](../../infrastructure/binary-packaging-tier.md).

| Spec ID                         | Criterion                                                                                                                                                                                                                                               | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-BUILD-001          | `sovrium build <valid-config>` exits 0 after writing build output                                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-BUILD-002          | `sovrium build` (no positional and no `APP_SCHEMA`) prints an error to stderr and exits non-zero                                                                                                                                                        | ✅     |
| CLI-COMMANDS-BUILD-003          | `sovrium build does-not-exist.yaml` (missing file) prints an error to stderr and exits non-zero                                                                                                                                                         | ✅     |
| CLI-COMMANDS-BUILD-004          | `sovrium build <invalid-config>` (schema decode failure) prints a formatted ParseError to stderr and exits non-zero                                                                                                                                     | ✅     |
| CLI-COMMANDS-BUILD-005          | `--publicDir <path>` overrides the default `./dist` output directory                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-BUILD-006          | `SOVRIUM_OUTPUT_DIR=<path>` overrides the default output directory when `--publicDir` is not passed                                                                                                                                                     | ✅     |
| CLI-COMMANDS-BUILD-007          | `sovrium build <config.ts>` exits 0 after writing build output (format parity with `.json`/`.yaml`)                                                                                                                                                     | ✅     |
| CLI-COMMANDS-BUILD-REGRESSION   | Full `sovrium build` invocation-contract workflow                                                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-BUILD-008          | `SOVRIUM_GENERATE_MANIFEST` is no longer part of the build contract: the manual's build-variable table does not list it, and a build run with it set to `true` writes no `manifest.json`                                                                | ✅     |
| CLI-COMMANDS-BUILD-REGRESSION-2 | The build documents only the variables it reads                                                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-BUILD-009          | With `SOVRIUM_GENERATE_SITEMAP=true`, the built `sitemap.xml` lists one `<url>` per record of a collection page over a table everyone may read, at the record's resolved address, with an absolute `<loc>` built from `SOVRIUM_BASE_URL`                | ✅     |
| CLI-COMMANDS-BUILD-010          | Every record address the built `sitemap.xml` lists is also written as a page by the same build                                                                                                                                                          | ✅     |
| CLI-COMMANDS-BUILD-011          | A collection page over a table anonymous visitors cannot read adds no record address to the built `sitemap.xml`, while a readable collection in the same build is listed                                                                                | ✅     |
| CLI-COMMANDS-BUILD-012          | A record is not listed in the built `sitemap.xml` when the field its address is built from is not readable by everyone, even though its table is                                                                                                        | ✅     |
| CLI-COMMANDS-BUILD-013          | A soft-deleted record is not listed in the built `sitemap.xml`                                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-BUILD-014          | Past 5 000 addresses, the built `sitemap.xml` is a sitemap index naming `sitemap-1.xml` and `sitemap-2.xml` by absolute address, and the build writes both files beside it with at most 5 000 `<url>` entries each, together listing every address once | ✅     |
| CLI-COMMANDS-BUILD-015          | A configuration with no collection an anonymous visitor could read builds a `sitemap.xml` identical to the one it builds with no records at all, and writes no `sitemap-1.xml`                                                                          | ✅     |
| CLI-COMMANDS-BUILD-REGRESSION-3 | The built sitemap lists every public record the live sitemap lists, and only those                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-BUILD-016          | The build writes each script its pages load as `assets/<name>.js` holding JavaScript, and writes no `assets/<name>.js.html`                                                                                                                             | ✅     |
| CLI-COMMANDS-BUILD-017          | Every `<script src>` in a built page names a file the same build wrote                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-BUILD-018          | A build run with `NODE_ENV` unset neither references `/assets/dev-reload.js` from any page nor writes it                                                                                                                                                | ✅     |
| CLI-COMMANDS-BUILD-019          | Every built page takes part in in-page navigation (its root element carries `data-sovrium-navigation`), sidebar or not                                                                                                                                  | ✅     |
| CLI-COMMANDS-BUILD-020          | Served by a plain file server, a built page swaps to another page of the same build on a link click without reloading the document, and loads a page that is not part of the build in full                                                              | ✅     |
| CLI-COMMANDS-BUILD-REGRESSION-4 | A built site loads only scripts it ships                                                                                                                                                                                                                | ✅     |
| CLI-COMMANDS-BUILD-021          | An app listing folders under `sharedFolders` gets each listed folder's `public/` files copied into the build output, the app's own file winning a shared path; two listed folders with a file at the same path refuse the build, naming both files      | ✅     |

### Implementation References

- Command handler: `src/cli/commands/build.ts`
- Argument parser: `src/cli/runtime/dispatch.ts` (`parsed.configFile`, `parsed.publicDir`)
- Build orchestration: `src/application/use-cases/server/generate-static.ts` (+ `generate-static-helpers.ts`, `prebuild-search-index.ts`)
- Static rendering: `src/infrastructure/server/ssg-adapter.ts`
- E2E spec: `specs/cli/commands/build.spec.ts`
- **Record fan-out**: `src/application/use-cases/server/sitemap-record-fan-out.ts`, the one behind the live `/sitemap.xml` ([sitemap](../../pages/sitemap.md)); 010 is what keeps `APP-PAGES-SITEMAP-016` true, since a built sitemap never advertises an address the build did not write
