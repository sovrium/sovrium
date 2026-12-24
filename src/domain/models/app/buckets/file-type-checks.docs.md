# File Type Checks

> How an upload's claimed type is checked against its bytes, so a file renamed to look like an allowed type is refused.

Use when the person asks: "only accept real PDFs", "someone renamed a zip to .pdf", "why was my CSV refused?", "do you scan uploads for viruses?".

## Operation

No operation ships for this yet: edit the config below. Every upload route checks the claimed type against the bytes.

## Config

```yaml
buckets:
  - { name: invoices, allowedMimeTypes: [application/pdf] } # an archive renamed march.pdf is refused
  - { name: photos, allowedMimeTypes: [image/*] } # HTML renamed photo.png is refused
```

## Constraints

- PDF, raster images, ZIP and its formats (Office, OpenDocument, EPUB, Keynote), MP4 and other ISO media, Ogg, TIFF, camera RAW, gzip and executables are recognised by content. A claim of one of them must match the content's family.
- Text claims (YAML, JSON, CSV, subtitles, `.eml`) hold for any readable text in UTF-8, Latin-1, Windows-1252 or UTF-16 with a byte-order mark. A CSV declared `application/vnd.ms-excel` is a CSV.
- Formats the content cannot reveal (CAD, 3D models, Photoshop, SQLite, disk images, many audio, video and font formats) keep the type they claim.
- HTML, SVG and executables are always their own type: HTML renamed `photo.png` is refused by an image list. XML such as GPX or KML keeps the type it claims.
- A file claiming nothing that the content does not reveal is stored as `application/octet-stream`.
- Only the signature and the first 64 KiB are read.
- There is no virus scanning: put a scanner in front of uploads or behind an automation if you need one.
- A refused type answers `400`, naming the file.

## Prove it live

Rename a ZIP archive `march.pdf` and upload it to `invoices`: it answers `400` naming `march.pdf`. A real PDF answers `201`.
