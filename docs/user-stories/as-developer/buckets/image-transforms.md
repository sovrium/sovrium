# Image Transforms

> **Feature Area**: Buckets - Image Transforms
> **Schema**: `src/domain/models/app/buckets/` (bucket-level configuration)
> **E2E Specs**: `specs/app/buckets/image-transforms/`

---

## Overview

Sovrium supports on-the-fly image transformations via URL query parameters. When a stored image is requested, transform parameters (width, height, fit, format, quality) are applied before serving. Transformed images are cached to avoid redundant processing. Original files are never modified.

This feature works with all three storage backends (S3, local filesystem, PostgreSQL bytea) and requires no external image processing service.

### Competitive Landscape

| Platform              | Implementation                                                                                                                     | Pros                                                                         | Cons                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| **Supabase**          | URL params on `/render/image/public/{bucket}/{path}`; Sharp under the hood; automatic format detection; signed URL support         | Automatic WebP/AVIF negotiation; integrated with signed URLs; 1-2500px range | Pro plan only; 25MB / 50MP limits; no focal point cropping            |
| **Directus**          | URL params on `/assets/{id}`; full Sharp API via `transforms` array param; focal point stored per file; admin-configurable presets | Focal point cropping; preset system; full Sharp access; self-hosted          | Complex transforms syntax (2D array); no automatic format negotiation |
| **Cloudflare Images** | URL params or named variants; global CDN caching; automatic format negotiation; per-account pricing                                | Global CDN; very fast; automatic format; named variants                      | SaaS-only; per-image pricing; vendor lock-in                          |

### Sovrium Approach

- **Self-Hosted**: Uses the `Bun.Image` runtime API locally; no external service dependency and no native addon
- **URL-Based API**: Simple query parameters (`?width=200&height=200&fit=inside`) following Supabase conventions
- **Automatic Format Negotiation**: Reads `Accept` header and returns WebP when supported (opt-out via `format=origin`)
- **Preset System**: Named transform presets defined in environment configuration (like Directus) for common sizes
- **Cache-Friendly**: `Cache-Control` headers with an in-memory cache for transformed images
- **Original Preservation**: Transforms never modify the source file

---

## US-BUCKETS-IMAGE-TRANSFORMS-001: On-the-Fly Image Resize

**As a** developer,
**I want to** resize images via URL parameters,
**so that** I can serve appropriately sized images without pre-generating multiple versions.

### Usage

```http
GET /api/buckets/{bucket}/files/photos/team-photo.jpg?width=400&height=300&fit=inside
```

### Parameters

| Parameter | Type    | Range            | Default  | Description             |
| --------- | ------- | ---------------- | -------- | ----------------------- |
| `width`   | integer | 1-2500           | original | Target width in pixels  |
| `height`  | integer | 1-2500           | original | Target height in pixels |
| `fit`     | string  | `inside`, `fill` | `inside` | Resize strategy         |

**Source size limit.** A transform reads the stored image's declared
dimensions before decoding it, and refuses a source above 50 million pixels
(width × height) with `422`, without decoding it. The original file is still
served as stored; only transforms are refused.

### Fit Modes

- **inside**: Scale to fit within the box, preserving the aspect ratio. The output may be
  SMALLER than the requested box on one axis — that is what preserving the ratio without a
  crop primitive means.
- **fill**: Stretch to the exact box, discarding the aspect ratio. The only mode that
  distorts, which is why it must be asked for by name and is never the default.

`cover`, `contain` and `outside` each need to crop or pad the output, and the image pipeline
exposes no primitive for either, so they answer `400` (US-BUCKETS-IMAGE-TRANSFORMS-004), as any
unrecognised value does.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                        | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-TRANSFORMS-001 | `width` parameter resizes image to specified pixel width                                                                                                                                                                         | ✅     |
| APP-BUCKETS-TRANSFORMS-002 | `height` parameter resizes image to specified pixel height                                                                                                                                                                       | ✅     |
| APP-BUCKETS-TRANSFORMS-003 | `fit=inside` scales within the box preserving aspect ratio                                                                                                                                                                       | ✅     |
| APP-BUCKETS-TRANSFORMS-004 | An unsupported `fit` value returns 400 Bad Request, in the canonical `ErrorResponse` envelope whose required `message` names the offending value                                                                                 | ✅     |
| APP-BUCKETS-TRANSFORMS-005 | `fit=fill` stretches to exact dimensions                                                                                                                                                                                         | ✅     |
| APP-BUCKETS-TRANSFORMS-006 | Width and height values outside 1-2500 return 400 Bad Request                                                                                                                                                                    | ✅     |
| APP-BUCKETS-TRANSFORMS-007 | Providing only `width` auto-calculates height preserving aspect ratio                                                                                                                                                            | ✅     |
| APP-BUCKETS-TRANSFORMS-008 | Providing only `height` auto-calculates width preserving aspect ratio                                                                                                                                                            | ✅     |
| APP-BUCKETS-TRANSFORMS-047 | A transform of a stored image whose header declares more than 50 million pixels is refused with `422` before decoding, with a message naming the declared size and the pixel limit, while the original still downloads untouched | ✅     |

### Implementation References

- **Library**: the platform image pipeline (self-hosted, no external service)

---

## US-BUCKETS-IMAGE-TRANSFORMS-002: Image Format Conversion

**As a** developer,
**I want to** convert images to a modern format (WebP) via URL parameters,
**so that** I can reduce file sizes and improve page load times.

### Usage

```http
# Explicit format
GET /api/buckets/{bucket}/files/photos/banner.png?format=webp

# Original format (opt-out of auto-negotiation)
GET /api/buckets/{bucket}/files/photos/banner.png?format=origin

# Automatic: reads Accept header, returns best supported format
GET /api/buckets/{bucket}/files/photos/banner.png
Accept: image/webp,image/*
```

### Supported Formats

| Format   | Extension  | Use Case                                 |
| -------- | ---------- | ---------------------------------------- |
| `webp`   | `.webp`    | Modern browsers, good compression        |
| `jpeg`   | `.jpg`     | Universal compatibility                  |
| `png`    | `.png`     | Transparency, lossless                   |
| `origin` | (original) | Preserve source format, skip negotiation |

**AVIF is not offered.** Whether an AVIF encoder exists depends on the platform: `Bun.Image`
delegates AVIF to ImageIO on macOS (backend `system`) and ships no AV1 encoder on Linux (backend
`bun`), which is what runs in the compiled binary and the deployment container. `?format=avif` is
refused with a 400 on every host.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                    | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-BUCKETS-TRANSFORMS-009 | `format=webp` converts image to WebP format                                                                                                                  | ✅     |
| APP-BUCKETS-TRANSFORMS-010 | `format=avif` is refused with 400, in the canonical `ErrorResponse` envelope whose required `message` names `avif`                                           | ✅     |
| APP-BUCKETS-TRANSFORMS-011 | `format=jpeg` converts image to JPEG format                                                                                                                  | ✅     |
| APP-BUCKETS-TRANSFORMS-012 | `format=png` converts image to PNG format                                                                                                                    | ✅     |
| APP-BUCKETS-TRANSFORMS-013 | `format=origin` returns original format regardless of Accept header                                                                                          | ✅     |
| APP-BUCKETS-TRANSFORMS-014 | Without `format` param, server negotiates best format via Accept header                                                                                      | ✅     |
| APP-BUCKETS-TRANSFORMS-015 | Response `Content-Type` matches the actual output format                                                                                                     | ✅     |
| APP-BUCKETS-TRANSFORMS-016 | Unsupported format value returns 400 Bad Request                                                                                                             | ✅     |
| APP-BUCKETS-TRANSFORMS-048 | A browser image request for a stored SVG (no `format`, an `Accept` header naming WebP first) is served the original SVG with its safety headers, not refused | ✅     |
| APP-BUCKETS-TRANSFORMS-049 | A non-image file requested with an image `Accept` header is served unchanged, in its own content type                                                        | ✅     |
| APP-BUCKETS-TRANSFORMS-050 | An explicit `format=webp` or `width` on a stored SVG is still refused with 400                                                                               | ✅     |

### Implementation References

---

## US-BUCKETS-IMAGE-TRANSFORMS-003: Quality Control

**As a** developer,
**I want to** control image compression quality via a URL parameter,
**so that** I can balance image fidelity against file size.

### Usage

```http
# High quality (large file)
GET /api/buckets/{bucket}/files/photos/hero.jpg?quality=95

# Low quality thumbnail (small file)
GET /api/buckets/{bucket}/files/photos/hero.jpg?width=100&quality=30
```

### Acceptance Criteria

| Spec ID                    | Criterion                                               | Status |
| -------------------------- | ------------------------------------------------------- | ------ |
| APP-BUCKETS-TRANSFORMS-017 | `quality` parameter accepts integer values 1-100        | ✅     |
| APP-BUCKETS-TRANSFORMS-018 | Higher quality values produce larger file sizes         | ✅     |
| APP-BUCKETS-TRANSFORMS-019 | Default quality is 80 when not specified                | ✅     |
| APP-BUCKETS-TRANSFORMS-020 | Quality values outside 1-100 return 400 Bad Request     | ✅     |
| APP-BUCKETS-TRANSFORMS-021 | Quality parameter applies to lossy formats (JPEG, WebP) | ✅     |
| APP-BUCKETS-TRANSFORMS-022 | Quality parameter is ignored for lossless PNG output    | ✅     |

### Implementation References

---

## US-BUCKETS-IMAGE-TRANSFORMS-004: Crop Requests Are Rejected

**As a** developer,
**I want to** see a crop request fail loudly rather than be silently ignored,
**so that** I find out at once that cropping is not supported instead of serving un-cropped
images.

### Why `crop` is refused

The image pipeline exposes no crop primitive, so `center`, `entropy`, `attention` and a focal point
cannot be honoured, and nothing is substituted for them: every available substitution changes the
output while still answering `200`. A `400` is found once and fixed.

### Usage

```http
# All of these answer 400 Bad Request
GET /api/buckets/{bucket}/files/photos/team.jpg?width=300&crop=center
GET /api/buckets/{bucket}/files/photos/team.jpg?width=300&crop=entropy
GET /api/buckets/{bucket}/files/photos/team.jpg?width=300&crop=attention
GET /api/buckets/{bucket}/files/photos/team.jpg?width=300&crop=50,30

# The same resize without `crop` still succeeds
GET /api/buckets/{bucket}/files/photos/team.jpg?width=300
```

### Acceptance Criteria

| Spec ID                                                                                     | Criterion                                                                                                             | Status |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-TRANSFORMS-023                                                                  | `crop=center` is rejected with 400 Bad Request, with `crop` named in the canonical envelope's required `message`      | ✅     |
| APP-BUCKETS-TRANSFORMS-024                                                                  | `crop=entropy` is rejected with 400 Bad Request, with `crop` named in the canonical envelope's required `message`     | ✅     |
| APP-BUCKETS-TRANSFORMS-025                                                                  | `crop=attention` is rejected with 400 Bad Request, with `crop` named in the canonical envelope's required `message`   | ✅     |
| APP-BUCKETS-TRANSFORMS-026                                                                  | A focal-point crop is rejected with 400 Bad Request, with `crop` named in the canonical envelope's required `message` | ✅     |
| APP-BUCKETS-TRANSFORMS-027                                                                  | `crop` is rejected regardless of the `fit` mode                                                                       | ✅     |
| APP-BUCKETS-TRANSFORMS-028                                                                  | A transform without `crop` still succeeds                                                                             | ✅     |
| `-028` is the positive control: a route that answered `400` to every request would fail it. |

### Implementation References

- **E2E Spec**: `specs/buckets/image-transforms/crop-requests-are-rejected.spec.ts`

---

## US-BUCKETS-IMAGE-TRANSFORMS-005: Thumbnail Presets

**As a** developer,
**I want to** define named thumbnail presets in configuration,
**so that** common image sizes can be requested by name instead of raw parameters.

### Configuration

Environment variables:

| Variable                    | Required | Description                  | Example   |
| --------------------------- | -------- | ---------------------------- | --------- |
| `STORAGE_TRANSFORM_PRESETS` | No       | JSON string of named presets | See below |

```bash
STORAGE_TRANSFORM_PRESETS='{"thumbnail":{"width":150,"height":150,"fit":"inside"},"preview":{"width":600,"quality":80},"avatar":{"width":64,"height":64,"fit":"inside"}}'
```

### Usage

```http
# Use a named preset
GET /api/buckets/{bucket}/files/photos/profile.jpg?preset=avatar

# Preset with overrides (overrides take precedence)
GET /api/buckets/{bucket}/files/photos/profile.jpg?preset=thumbnail&quality=95
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                            | Status |
| -------------------------- | ------------------------------------------------------------------------------------ | ------ |
| APP-BUCKETS-TRANSFORMS-029 | Named presets apply their configured width, height, fit, and quality                 | ✅     |
| APP-BUCKETS-TRANSFORMS-030 | Explicit URL parameters override preset values                                       | ✅     |
| APP-BUCKETS-TRANSFORMS-031 | Unknown preset name returns 400 Bad Request                                          | ✅     |
| APP-BUCKETS-TRANSFORMS-032 | When no presets are configured, `preset` parameter returns 400 Bad Request           | ✅     |
| APP-BUCKETS-TRANSFORMS-033 | Startup rejects an invalid preset name, and a preset naming the withdrawn `crop` key | ✅     |

### Implementation References

---

## US-BUCKETS-IMAGE-TRANSFORMS-006: Transform Caching

**As a** developer,
**I want to** have transformed images cached automatically,
**so that** repeated requests for the same transform are served instantly without reprocessing.

### Caching Strategy

1. **Response Headers**: `Cache-Control: private, max-age=31536000, immutable` for a file of a bucket that checks who may read it, `public, max-age=31536000, immutable` for a bucket marked `public: true` or whose `download` is `all` (1 year, content-addressed; DEC-1540 Amendment A3 point 9)
2. **ETag**: Based on hash of source file + transform parameters
3. **In-Process Cache**: Transformed bytes are held in a process-global in-memory LRU cache, not on disk. It is empty after every restart and is not shared between instances — the one-year `Cache-Control` absorbs the repeat traffic, so this cache only has to absorb the first request per process.
4. **Cache Key**: storage key + transform params + negotiated output format + bucket, so every combination is a distinct entry
5. **Invalidation**: entries derived from a file are evicted whenever any write deletes it or writes over it (a records API, MCP, chat, form or signing write, an automation step's copy, move or generated file); an admin can drop the whole cache with `DELETE /api/admin/storage/transform-cache` (DEC-1748)
6. **Lifetime**: an entry lives at most `STORAGE_TRANSFORM_CACHE_TTL_SECONDS` and is then made again from the stored file. The cache is per process, so on several servers sharing one store this bounds how long one server can serve a version of an image another server replaced (DEC-1748)

### Configuration

| Variable                              | Required | Description                                                                                                                    | Default |
| ------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `STORAGE_TRANSFORM_CACHE_MAX_SIZE`    | No       | Maximum cache size in MB                                                                                                       | `256`   |
| `STORAGE_TRANSFORM_CACHE_TTL_SECONDS` | No       | Seconds a cached variant is served before it is made again from the stored file; empty, zero or not a number means the default | `600`   |

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                                                              | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-TRANSFORMS-034 | First request transforms the image and caches the result                                                                                                                                                                                                                               | ✅     |
| APP-BUCKETS-TRANSFORMS-035 | Subsequent identical requests are served from cache without reprocessing                                                                                                                                                                                                               | ✅     |
| APP-BUCKETS-TRANSFORMS-036 | A file of a bucket that checks who may read it is cached for a year by the reader's browser only (`private`), while a public bucket's file is cached for a year by anyone (`public`)                                                                                                   | ✅     |
| APP-BUCKETS-TRANSFORMS-037 | Response includes `ETag` header based on source + params hash                                                                                                                                                                                                                          | ✅     |
| APP-BUCKETS-TRANSFORMS-038 | `If-None-Match` request with matching ETag returns 304 Not Modified                                                                                                                                                                                                                    | ✅     |
| APP-BUCKETS-TRANSFORMS-039 | Cache respects `STORAGE_TRANSFORM_CACHE_MAX_SIZE` with LRU eviction                                                                                                                                                                                                                    | ✅     |
| APP-BUCKETS-TRANSFORMS-045 | Clearing the transform cache empties it and reports the variants and bytes it dropped                                                                                                                                                                                                  | ✅     |
| APP-BUCKETS-TRANSFORMS-046 | Replacing a record's attachment evicts the variants derived from the replaced file                                                                                                                                                                                                     | ✅     |
| APP-BUCKETS-TRANSFORMS-052 | A cached resized or converted version lives at most `STORAGE_TRANSFORM_CACHE_TTL_SECONDS` (default 600 seconds) and is then made again from the stored image, so an image replaced by another server sharing the same storage stops being served from its old version within that time | ✅     |

### Implementation References

---

## US-BUCKETS-IMAGE-TRANSFORMS-007: Original Image Preservation

**As a** developer,
**I want to** ensure that image transforms never modify the original stored file,
**so that** the source image remains unchanged and can be re-transformed with different parameters.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                              | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------ | ------ |
| APP-BUCKETS-TRANSFORMS-040 | Original file bytes remain identical after any number of transform requests                            | ✅     |
| APP-BUCKETS-TRANSFORMS-041 | Requesting the file without transform params returns the unmodified original                           | ✅     |
| APP-BUCKETS-TRANSFORMS-042 | Deleting the cache does not affect original file availability                                          | ✅     |
| APP-BUCKETS-TRANSFORMS-043 | Undecodable files requested with transform params return 400 Bad Request                               | ✅     |
| APP-BUCKETS-TRANSFORMS-044 | A stored PNG transforms successfully                                                                   | ✅     |
| APP-BUCKETS-TRANSFORMS-051 | The 400 for an undecodable stored image carries one fixed message, whatever the image decoder reported | ✅     |

### Implementation References

---

## Cross-Feature Dependencies

| Dependency                 | Feature           | Reason                                                                  |
| -------------------------- | ----------------- | ----------------------------------------------------------------------- |
| `US-BUCKETS-CONFIGURATION` | Storage backends  | Transforms work on files from any configured backend (S3, local, bytea) |
| `US-BUCKETS-SIGNED-URLS`   | Signed URLs       | Signed URLs can include transform parameters                            |
| `US-TABLES-FIELD-TYPES-*`  | Attachment fields | Table attachment URLs can include transform params for thumbnails       |

## Inspiration

- [Supabase Storage Image Transformations](https://supabase.com/docs/guides/storage/serving/image-transformations) - URL-based transforms, automatic format negotiation, signed URL integration
- [Directus File Transforms](https://directus.io/docs/guides/files/transform) - Full Sharp API access, focal point cropping, admin-configurable presets
- [Cloudflare Images](https://developers.cloudflare.com/images/) - Named variants, global CDN caching, automatic format optimization
