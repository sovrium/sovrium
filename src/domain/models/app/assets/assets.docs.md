# Assets

> Ship private files with your config (templates, fonts, images, sample data) that actions read and no route ever serves.

Use when the person asks: "use our invoice layout for the PDF", "put our logo in the emails", "keep the contract template with the app", "the template needs our own font".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
assets:
  - path: templates/invoice.html
    description: Invoice layout, A4
    sampleData: samples/invoice.json # what `sovrium render` previews it with
  - path: samples/invoice.json
  - path: images/logo.png
  - path: fonts/Inter.woff2
  - path: templates/labels.tpl
    kind: html # the extension implies no kind, so declare one
```

<!-- sovrium:options AssetSchema -->

## Constraints

- An action names an asset with `{ asset: <path> }`, such as `template: { asset: templates/badge.svg }`. Only a declared file can be read this way; no route ever serves it.
- Inside an HTML template, a relative URL equal to a declared path (`<img src="images/logo.png">`) is read from the asset, never from the network.
- Files anyone may download belong in `public/`. A file a business user replaces without a config change belongs in a bucket (`template: { key, bucket }`).
- The kind comes from the extension, or from `kind`: `html`, `svg`, `css`, `partial`, `text`, `docx`, `xlsx`, `pptx`, `pdf`, `image`, `font` or `data`.
- A `partial` (`.hbs`) is included by its path without the extension (`{{> partials/address}}`). A `data` file (`.json`, `.yaml`) holds sample values for a template.
- `sampleData` is a declared data asset, or an object shaped like the action's `data`. An automation never reads it.

## Constraints at startup

Each of these stops the app from starting, naming the entry:

- a path that is absolute, uses `\`, or holds a `..`, `.` or empty segment;
- a file that does not exist, or a symbolic link resolving outside the project;
- an asset inside the public directory, symbolic links followed;
- a file whose content does not match its kind, such as a renamed text file called `.docx`;
- a path with no kind-bearing extension and no `kind`;
- a file over 10 MB (exactly 10 MB is accepted): put a brochure or a video in a bucket;
- a path declared twice, or an action naming a path the list does not declare;
- a `sampleData` path no data asset declares, a data file that is not valid JSON or YAML, or `sampleData` on an asset that is not a template.

## Prove it live

`sovrium render templates/invoice.html --out invoice.html` writes the invoice filled from `samples/invoice.json`, without starting a server.
