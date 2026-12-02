# Attachment

> The `attachment` component draws an attachment chip: one file drawn by its icon or thumbnail, its name and size, and a way to open it.

An `attachment` shows one file as a chip: its icon, its name, a line about it, and a link to open it. You write every value in the config. For a file a record holds, use `file-preview`. Reference: shadcn/ui Attachment.

```yaml
components:
  - type: attachment
    name: signed-contract-2026.pdf
    description: PDF, 2.4 MB
    href: /files/contracts/signed-contract-2026.pdf
  - type: attachment
    name: site-visit-photo.avif
    description: Image, 860 KB
    media: image # draws src as a thumbnail
    src: /files/visits/site-visit-photo.avif
    orientation: vertical
  - type: attachment
    name: quarterly-report.xlsx
    description: Uploading
    state: uploading # no link until the file is done
```

The icon follows the file extension. Set `icon` to choose another one.

:::details When a chip is refused or cannot be opened

- `media: image` without `src` is refused by `sovrium validate`. Add the image address.
- Only a chip with `state: done` (the default) and an `href` is a link. Any other state offers nothing to open.

:::

<!-- sovrium:options type:attachment -->
