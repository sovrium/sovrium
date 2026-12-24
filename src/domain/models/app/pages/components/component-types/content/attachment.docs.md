# Attachment

> The `attachment` component draws an attachment chip: one file drawn by its icon or thumbnail, its name and size, and a way to open it.

Use when the person asks: "show the signed contract as a file to download", "show a thumbnail of the site photo", "show a file that is still uploading".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: project
    path: /project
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

<!-- sovrium:options type:attachment -->

## Constraints

- An `attachment` shows one file as a chip: its icon, its name, a line about it, and a link to open it. Reference: shadcn/ui Attachment.
- You write every value in the config. For a file a record holds, use `file-preview`.
- The icon follows the file extension. Set `icon` to choose another one.
- Refused by `sovrium validate`: `media: image` without `src`. Add the image address.
- Only a chip with `state: done` (the default) and an `href` is a link. Any other state offers nothing to open.

## Prove it live

`/project` shows three chips; only the contract opens on click, and the photo shows as a thumbnail.
