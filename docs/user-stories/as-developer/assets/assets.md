# Assets — Private Files Shipped with the Config

> **Feature Area**: Assets
> **Schema**: `src/domain/models/app/assets/index.ts`
> **Decisions**: DEC-327 (the property), DEC-328 (`{ asset }` references), DEC-330 (asset templates in email), DEC-355 (no asset inside the public directory)

## US-ASSETS-ASSETS: Private assets

**As a** developer,
**I want to** declare the template files, fonts, images and sample data my automations read in an `assets` list beside my config,
**so that** an invoice layout, a Word template or a licensed font is versioned and reviewed with the config, read by the actions that need it, and never downloadable by anyone.

### Overview

`assets` lists private files that live in the project directory next to the config. They are read when the app starts, checked, and then available to every action that reads a template or a file, by their path: `template: { asset: templates/invoice.html }`, `inputs: [{ asset: legal/terms.pdf }]`. **No route ever serves them** — not the page routes, not the public directory, not the file API — which is the difference with `public/`, whose every file is downloadable. **An asset can therefore never live inside the public directory**: a declared asset whose real path — after following symbolic links — is inside it is refused, by `validate` (against the `public/` directory beside the config) and when the app starts (against the public directory it serves), naming the path. A file in the public directory is served as it is, by the server and by `sovrium build`, so the only safe answer is to keep the two apart.

Each entry is a `path`, relative to the directory that holds the config, and optionally a `kind` and a `description`:

| `kind`    | Files                             | Read by                                                        |
| --------- | --------------------------------- | -------------------------------------------------------------- |
| `html`    | `.html`, `.htm`                   | `document/generatePdf`, `document/generateImage`, `email/send` |
| `svg`     | `.svg`                            | `document/generateImage`; embedded by HTML templates           |
| `css`     | `.css`                            | embedded by HTML templates                                     |
| `partial` | `.hbs`                            | template partials                                              |
| `text`    | `.txt`, `.md`                     | `email/send.text`                                              |
| `docx`    | `.docx`                           | `document/generateDocx`                                        |
| `xlsx`    | `.xlsx`                           | `document/generateXlsx` template fill                          |
| `pptx`    | `.pptx`                           | no action fills one                                            |
| `pdf`     | `.pdf`                            | `pdf/*` inputs, email attachments                              |
| `image`   | `.png`, `.jpg`, `.webp`, `.gif`   | embedded by HTML and SVG templates                             |
| `font`    | `.woff2`, `.woff`, `.ttf`, `.otf` | embedded by HTML templates                                     |
| `data`    | `.json`, `.yaml`, `.yml`          | sample data                                                    |

Without `kind`, the kind comes from the extension; a path whose extension maps to no kind must declare one. A declared kind is checked against the file's content when the app starts, so a `.docx` that is really a renamed text file is refused before an automation trips on it.

Inside an HTML or SVG template, a relative URL equal to a declared asset path (`<img src="images/logo.png">`, `url(fonts/Inter.woff2)`) is embedded from the asset, so a render never reaches the network for it.

**An asset weighs at most 10 MB** (10 × 1024 × 1024 bytes). A larger file is refused, naming the path and the limit; a large brochure or a video belongs in a bucket.

**Paths stay inside the project.** A path is relative, uses `/`, and never contains a `..` segment; one that is absolute, or that resolves outside the project directory — through a symbolic link included — is refused. Runtime files a business user replaces without a config change belong in a bucket (`template: { key, bucket }`), not here.

### Configuration

```yaml
assets:
  - path: templates/invoice.html
    description: Invoice layout, A4
  - path: templates/invoice-email.html
  - path: templates/contract.docx
  - path: images/logo.png
  - path: fonts/Inter.woff2
  - path: templates/labels.tpl
    kind: html
```

### Shared folders

An app may list folders outside its own under `sharedFolders` ([shared config folders](../cli/shared-config-folders.md), `US-CLI-SHARED-CONFIG-FOLDERS-001`). That list covers config and public files only: an asset stays inside the app's folder, and a path into a listed folder is refused like any other path outside it, the message naming the path (`APP-ASSETS-013`).

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                            | Status |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ASSETS-001        | A file declared in `assets` is read by an action through `{ asset: <path> }`                                                                                         | ✅     |
| APP-ASSETS-002        | An image declared in `assets` and referenced by its path in an HTML template is embedded in the render without any network request                                   | ✅     |
| APP-ASSETS-003        | No route serves a declared asset: its path answers 404 at the site root and under the file API                                                                       | ✅     |
| APP-ASSETS-004        | An app whose declared asset sits inside the public directory it serves refuses to start, naming the path, and serves nothing                                         | ✅     |
| APP-ASSETS-005        | A path that is absolute or contains a `..` segment is refused by `validate`, naming the entry                                                                        | ✅     |
| APP-ASSETS-006        | A symbolic link that resolves outside the project directory is refused by `validate`, naming the path                                                                | ✅     |
| APP-ASSETS-007        | A declared asset whose file does not exist is refused by `validate`, naming the path                                                                                 | ✅     |
| APP-ASSETS-008        | A file whose content does not match its declared kind is refused by `validate`, naming the path and the kind                                                         | ✅     |
| APP-ASSETS-009        | An action naming an asset path that is not declared is refused by `validate`, naming the automation and the path                                                     | ✅     |
| APP-ASSETS-010        | Two entries declaring the same path are refused by `validate`                                                                                                        | ✅     |
| APP-ASSETS-011        | A declared asset larger than 10 MB is refused by `validate`, naming the path and the limit                                                                           | ✅     |
| APP-ASSETS-012        | A declared asset whose real path is inside the `public/` directory beside the config, directly or through a symbolic link, is refused by `validate`, naming the path | ✅     |
| APP-ASSETS-013        | An asset path pointing into a listed folder is refused by `validate`, naming the path: assets stay inside the app's folder                                           | ✅     |
| APP-ASSETS-REGRESSION | A developer ships an invoice template, its logo and its font as private assets that render and can never be downloaded                                               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/assets/asset.ts`
- **Readers**: the `{ asset }` arm of `TemplateSourceSchema` and `FileRefSchema` (`automations/actions/document/shared.ts`)
- **Not to confuse with**: `public/` (the public directory, served as-is), `src/templates/` (the demo apps `sovrium init` scaffolds), `components` (page component templates)
- **Sample data and previews**: `sampleData` on a template asset in [sample-data.md](sample-data.md), read by `sovrium render` ([../cli/render-command.md](../cli/render-command.md)); `partial` assets in [../automations/templating/partials-and-layouts.md](../automations/templating/partials-and-layouts.md)
