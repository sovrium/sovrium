# Image Format & Quality

> Transcoding on the same download URL: the four format values, what happens when you name none, and why AVIF is not on the list.

Use when the person asks: "serve the photos as WebP", "make the thumbnails lighter", "keep the original PNG with its transparency", "convert images to JPEG for old browsers".

## Operation

No operation ships for this yet: add the parameters below to the image's URL. Nothing is declared in the app config.

## Config

```bash
curl "https://app.example.com/api/buckets/photos/files/$KEY?format=webp" -H "Cookie: $SESSION"   # strong compression
curl "https://app.example.com/api/buckets/photos/files/$KEY?format=jpeg" -H "Cookie: $SESSION"   # nothing may be assumed about the client
curl "https://app.example.com/api/buckets/photos/files/$KEY?format=png" -H "Cookie: $SESSION"    # transparency or lossless output
curl "https://app.example.com/api/buckets/photos/files/$KEY?format=origin" -H "Cookie: $SESSION" # the exact stored bytes
curl "https://app.example.com/api/buckets/photos/files/$KEY?width=100&quality=30" -H "Cookie: $SESSION" # a light thumbnail
```

`format` changes the type an image is served as. Name none and a browser that accepts WebP gets WebP; any other gets the original bytes. The response content type names what was produced.

## Constraints

- `quality` takes an integer from 1 to 100 and defaults to `80`. It applies to JPEG and WebP, and PNG ignores it.
- `400` for an unknown `format`, `avif` included. Linux builds carry no AV1 encoder, so use `webp`.
- `400` for a `quality` outside 1 to 100 or not an integer.
- The `file` automation action's image transform has its own default format. This route does not follow it.

## Prove it live

`curl -I -H "Accept: image/webp" …/files/$KEY` answers `Content-Type: image/webp`; `?format=avif` answers `400`.
