# Image Presets & Caching

> Giving a recurring transform a name, and making the second request for it cost nothing.

A preset names a transform you use often. The operator declares presets in an environment variable, and any image URL can then ask for one.

```bash
STORAGE_TRANSFORM_PRESETS='{
  "thumbnail": { "width": 150, "height": 150, "fit": "inside" },
  "preview":   { "width": 600, "quality": 80 },
  "avatar":    { "width": 64, "height": 64, "fit": "inside" }
}'
```

```http
GET /api/buckets/photos/files/{key}?preset=avatar
GET /api/buckets/photos/files/{key}?preset=thumbnail&quality=95   # a parameter overrides that field only
```

:::details When a preset is refused

- `400` for an unknown preset name, or for any preset when none is configured.
- Startup fails on malformed JSON, a value that is not an object, a name other than letters, digits and single hyphens, or a preset with the crop key. Fix the variable and redeploy.

:::

## Caching

A transform runs once for each file, parameter set and format, and the result stays in memory. Browsers keep it for a year, since a replaced file gets a new key and a new URL.

A resized or converted image is made again from the stored file at most every 10 minutes; set `STORAGE_TRANSFORM_CACHE_TTL_SECONDS` to change it. A file deleted or written over by any write is never served in another size afterwards.

```bash
STORAGE_TRANSFORM_CACHE_MAX_SIZE=512    # megabytes of cached transforms; 256 when unset
STORAGE_TRANSFORM_CACHE_TTL_SECONDS=300 # seconds a cached transform lives; 600 when unset
```

With several servers sharing one store, a server learns of a write made on another only when its own cached copy expires, so the lifetime is the longest it can serve an older size. Shorten it there; lengthen it on a single server to save transforms.

A file of a public bucket, or of one whose `download` is `all`, may be kept by any cache. Every other download is kept by the reader's own browser only.

Clearing the cache never touches originals. An admin can clear it through the transform-cache endpoint.

:::details Files that are not transformed

- A transform parameter on a file that is not an image answers `400`.
- An SVG is never rasterised. It is served as a download, as **Upload Security** explains.

:::
