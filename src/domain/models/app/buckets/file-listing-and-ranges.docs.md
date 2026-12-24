# Listing Files and Partial Downloads

> List the files of a bucket a page at a time, and download part of a file so a video player can seek and a download can resume.

Use when the person asks: "list every file in the documents bucket", "show the files under 2026/", "let the video player skip ahead", "resume a large download".

## Operation

No operation ships for this: a program calls the bucket's routes below.

## Config

```bash
curl "https://app.example.com/api/buckets/documents/files?prefix=2026/" -H "Cookie: $SESSION" # newest first, 50 a page
curl "https://app.example.com/api/buckets/documents/files?limit=200&cursor=$NEXT" -H "Cookie: $SESSION" # the next page, up to 200
curl https://app.example.com/api/buckets/documents/files/$KEY -H "Cookie: $SESSION" -H "Range: bytes=1000-1999" # 206
```

A listing returns the files you may download, each with `key`, `filename`, `mimeType`, `size` and `createdAt`. `nextCursor` is `null` on the last page. Pass it back as `cursor` for the next page.

## Constraints on listing

- A bucket answers `404` to a listing without a `download` permission, for `system` and the avatar bucket, and for a signed-out visitor even on a public bucket. Declare a `download` permission to list it.
- `prefix` and `cursor` hold 1,024 characters each; a longer one answers `400` naming it.

## Constraints on ranges

- `Range: bytes=1000-1999` gets `206` with exactly those bytes; a range that starts past the end gets `416`.
- A file sent as stored says `Accept-Ranges: bytes`, on the download route and on a signed URL alike, so a `video` or `audio` player can seek.
- One range per request: `bytes=a-b`, `bytes=a-` or `bytes=-n`. Several ranges, or a malformed header, get the whole file.
- On the download route an image is sent whole, transformed or not, since its format can follow the browser's `Accept` header. A signed URL sends it as stored, and answers a range.
- A ranged read is checked like any download: a caller who may not download the file learns nothing of it, its size included.

## Prove it live

The ranged request above answers `206` with a body of exactly 1,000 bytes; `Range: bytes=999999999-` answers `416`. The listing shows the file you just uploaded first.
