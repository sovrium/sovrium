# Assets

> Ship private files with your config (templates, fonts, images, sample data) that actions read and no route ever serves.

`assets` lists private files that ship beside your config, such as templates, fonts and images. Actions read them by path; no route ever serves them.

```yaml
assets:
  - path: templates/invoice.html
    description: Invoice layout, A4
  - path: templates/contract.docx
  - path: images/logo.png
  - path: fonts/Inter.woff2
  - path: templates/labels.tpl
    kind: html # the extension implies no kind, so declare one
```

An action names one with `{ asset: <path> }`, such as `template: { asset: templates/badge.svg }`. Only a declared file can be read this way. Inside an HTML template, a relative URL equal to a declared path (`<img src="images/logo.png">`) is read from the asset, never from the network.

Files anyone may download belong in `public/`. Files a business user replaces without a config change belong in a bucket (`template: { key, bucket }`).

<!-- sovrium:options AssetSchema -->

## Kinds

The kind comes from the extension, or from `kind`: `html`, `svg`, `css`, `partial`, `text`, `docx`, `xlsx`, `pptx`, `pdf`, `image`, `font` or `data`. A `partial` (`.hbs`) is included by its path without the extension (`{{> partials/address}}`). A `data` file (`.json`, `.yaml`) holds sample values for a template.

## Sample data

`sampleData` gives a template the values `sovrium render` previews it with: a declared data asset, or an object shaped like the action's `data`. An automation never reads it.

```yaml
assets:
  - path: templates/invoice-email.html
    sampleData: samples/invoice.json
  - path: samples/invoice.json
```

:::details What `sovrium validate` refuses

Each of these stops the app from starting, naming the entry:

- a path that is absolute, uses `\`, or holds a `..`, `.` or empty segment;
- a file that does not exist, or a symbolic link resolving outside the project;
- an asset inside the public directory, symbolic links followed;
- a file whose content does not match its kind, such as a renamed text file called `.docx`;
- a path with no kind-bearing extension and no `kind`;
- a file over 10 MB (exactly 10 MB is accepted). Put a brochure or a video in a bucket;
- a path declared twice, or an action naming a path the list does not declare;
- a `sampleData` path no data asset declares, a data file that is not valid JSON or YAML, or `sampleData` on an asset that is not a template.

:::
