# Image Format & Quality

> Transcoding on the same download URL: the four format values, what happens when you name none, and why AVIF is not on the list.

`format` changes the type an image is served as. Name none and a browser that accepts WebP gets WebP; any other gets the original bytes.

```http
GET /api/buckets/photos/files/{key}?format=webp     # strong compression
GET /api/buckets/photos/files/{key}?format=jpeg     # nothing may be assumed about the client
GET /api/buckets/photos/files/{key}?format=png      # transparency or lossless output
GET /api/buckets/photos/files/{key}?format=origin   # the exact stored bytes
```

The response content type names what was produced.

## Quality

```http
GET /api/buckets/photos/files/{key}?width=100&quality=30   # a light thumbnail
```

`quality` takes an integer from 1 to 100 and defaults to `80`. It applies to JPEG and WebP, and PNG ignores it.

:::details When a format or quality is refused

- `400` for an unknown `format`, `avif` included. Linux builds carry no AV1 encoder, so use `webp`.
- `400` for a `quality` outside 1 to 100 or not an integer.
- The `file` automation action's image transform has its own default format. This route does not follow it.

:::
