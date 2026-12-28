# Image Presets & Caching

> Giving a recurring transform a name, and making the second request for it cost nothing.

Use when the person asks: "a standard thumbnail size for every photo", "name an avatar size", "images keep showing the old version", "clear the image cache".

## Operation

No operation ships for this yet: the operator sets the environment variables below. They are operator settings, never keys of the app config.

## Config

```bash
STORAGE_TRANSFORM_PRESETS='{
  "thumbnail": { "width": 150, "height": 150, "fit": "inside" },
  "preview":   { "width": 600, "quality": 80 },
  "avatar":    { "width": 64, "height": 64, "fit": "inside" }
}'
STORAGE_TRANSFORM_CACHE_MAX_SIZE=512    # megabytes of cached transforms; 256 when unset
STORAGE_TRANSFORM_CACHE_TTL_SECONDS=300 # seconds a cached transform lives; 600 when unset
```

Any image URL can then ask for a preset: `?preset=avatar`, or `?preset=thumbnail&quality=95`, where a parameter overrides that field only.

## Constraints on presets

- `400` for an unknown preset name, or for any preset when none is configured.
- Startup fails on malformed JSON, a value that is not an object, a name other than letters, digits and single hyphens, or a preset with the crop key. Fix the variable and redeploy.
- A transform parameter on a file that is not an image answers `400`.
- An SVG is never rasterised. It is served as a download, as **Upload Security** explains.

## Constraints on caching

- A transform runs once for each file, parameter set and format, and the result stays in memory. Browsers keep it for a year, since a replaced file gets a new key and a new URL.
- A resized or converted image is made again from the stored file at most every 10 minutes by default (`STORAGE_TRANSFORM_CACHE_TTL_SECONDS`). A file deleted or written over by any write is never served in another size afterwards.
- With several servers sharing one store, a server learns that another wrote over a file only when its own cached copy expires, so the lifetime is the longest it can serve an older size. Shorten it there; lengthen it on a single server to save transforms.
- A file deleted by a command or another server can be served from that copy as long. In an app serving several organisations it answers `404` at once, in every size.
- A file of a public bucket, or of one whose `download` is `all`, may be kept by any cache. Every other download is kept by the reader's own browser only.
- Clearing the cache never touches originals. An admin clears it with `DELETE /api/admin/storage/transform-cache`.

## Prove it live

Request `?preset=avatar` twice: both answer an image at most 64 by 64 with the same `ETag`. `?preset=banner` answers `400`.
