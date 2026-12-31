/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { BucketPermissionsSchema, BucketSchema } from '@/domain/models/app/buckets'
import bucketFileRulesBody from '@/domain/models/app/buckets/bucket-file-rules.docs.md' with { type: 'file' }
import bucketsBackendsBody from '@/domain/models/app/buckets/buckets-backends.docs.md' with { type: 'file' }
import bucketsOverviewBody from '@/domain/models/app/buckets/buckets-overview.docs.md' with { type: 'file' }
import bucketsPermissionsBody from '@/domain/models/app/buckets/buckets-permissions.docs.md' with { type: 'file' }
import imageFormatsBody from '@/domain/models/app/buckets/image-formats.docs.md' with { type: 'file' }
import imagePresetsCachingBody from '@/domain/models/app/buckets/image-presets-caching.docs.md' with { type: 'file' }
import imageTransformsBody from '@/domain/models/app/buckets/image-transforms.docs.md' with { type: 'file' }
import signedUrlsDownloadBody from '@/domain/models/app/buckets/signed-urls-download.docs.md' with { type: 'file' }
import signedUrlsUploadBody from '@/domain/models/app/buckets/signed-urls-upload.docs.md' with { type: 'file' }
import signedUrlsBody from '@/domain/models/app/buckets/signed-urls.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'

export const buckets = defineSection({
  slug: 'buckets',
  title: 'Buckets',
  order: 8000,
  tab: 'buckets',
  articles: [
    defineArticle({
      slug: 'buckets-overview',
      title: 'Buckets Overview',
      description:
        'A named container for uploaded files: its size limit, accepted types, public or private visibility, and the built-in system bucket.',
      keywords: [
        'sovrium',
        'buckets',
        'storage',
        'file uploads',
        'maxFileSize',
        'allowedMimeTypes',
        'public bucket',
        'system bucket',
      ],
      order: 8000,
      sidebarLabel: 'Buckets Overview',
      body: bucketsOverviewBody,
      documents: [BucketSchema],
      stories: ['US-BUCKETS-CONFIGURATION-SCHEMA-LIFECYCLE'],
    }),
    defineArticle({
      slug: 'buckets-backends',
      title: 'Storage Backends',
      description:
        'Where uploaded bytes live, local disk, an S3-compatible store or PostgreSQL, chosen with environment variables, and what stops the start.',
      keywords: [
        'sovrium',
        'storage backend',
        'STORAGE_PROVIDER',
        'S3',
        'MinIO',
        'bytea',
        'local filesystem',
        'STORAGE_S3_ENDPOINT',
        'STORAGE_LOCAL_DIRECTORY',
      ],
      order: 8010,
      sidebarLabel: 'Storage Backends',
      body: bucketsBackendsBody,
      documents: [],
      stories: ['US-BUCKETS-ADVANCED', 'US-BUCKETS-CONFIGURATION-PROVIDERS'],
    }),
    defineArticle({
      slug: 'buckets-permissions',
      title: 'Bucket Permissions',
      description:
        'The five per-operation rules a bucket can declare (upload, download, sign, signUpload, delete), what each gates, and what an omitted entry falls back to.',
      keywords: [
        'sovrium',
        'bucket permissions',
        'upload',
        'download',
        'sign',
        'signUpload',
        'delete',
        'RBAC',
        'PermissionValue',
        'authenticated',
      ],
      order: 8020,
      sidebarLabel: 'Bucket Permissions',
      body: bucketsPermissionsBody,
      documents: [BucketPermissionsSchema],
      stories: ['US-BUCKETS-CORE-OPERATIONS-004'],
    }),
    defineArticle({
      slug: 'bucket-file-rules',
      title: 'Bucket File Rules',
      description:
        "Narrow a bucket's upload, download or delete permission file by file, with a condition on who uploaded it, its folder, its key or its type.",
      keywords: [
        'sovrium',
        'fileRules',
        'exemptRoles',
        'uploadedBy',
        'own files',
        'bucket permissions',
      ],
      order: 8025,
      sidebarLabel: 'File Rules',
      body: bucketFileRulesBody,
      documents: [],
      stories: [],
    }),
  ],
})

export const fileAccess = defineSection({
  slug: 'file-access',
  title: 'File Access',
  order: 8400,
  tab: 'buckets',
  articles: [
    defineArticle({
      slug: 'signed-urls',
      title: 'Signed URLs',
      description:
        'Why private files need a token instead of a session, how Sovrium mints one, and the four endpoints that make up the signing surface.',
      keywords: [
        'sovrium',
        'signed URLs',
        'presigned URLs',
        'HMAC-SHA256',
        'AUTH_SECRET',
        'STORAGE_PUBLIC_PATHS',
        'STORAGE_DEFAULT_ACCESS',
        'private files',
      ],
      order: 8400,
      sidebarLabel: 'Signed URLs',
      body: signedUrlsBody,
      documents: [],
      stories: [
        'US-BUCKETS-SIGNED-URLS-005',
        'US-BUCKETS-SIGNED-URLS-006',
        'US-BUCKETS-SIGNED-URLS-007',
        'US-BUCKETS-SIGNED-URLS-008',
        'US-BUCKETS-SIGNED-URLS-SVG-XSS',
      ],
    }),
    defineArticle({
      slug: 'signed-urls-download',
      title: 'Download URLs',
      description:
        'Mint a time-limited link to one private file with a session, use it without one, and what each failure answers.',
      keywords: [
        'sovrium',
        'signed download URL',
        'expiresIn',
        'expiresAt',
        'token expiry',
        'private file download',
        'HMAC token',
      ],
      order: 8410,
      sidebarLabel: 'Download URLs',
      body: signedUrlsDownloadBody,
      documents: [],
      stories: ['US-BUCKETS-SIGNED-URLS-001', 'US-BUCKETS-SIGNED-URLS-002'],
    }),
    defineArticle({
      slug: 'signed-urls-upload',
      title: 'Upload & Batch Signing',
      description:
        'Let a browser PUT straight into storage with a constraint-bound write token, and mint up to 100 URLs in a single request.',
      keywords: [
        'sovrium',
        'signed upload URL',
        'direct upload',
        'PUT',
        'contentType',
        'maxSize',
        'batch signing',
        'sign/batch',
      ],
      order: 8420,
      sidebarLabel: 'Upload & Batch Signing',
      body: signedUrlsUploadBody,
      documents: [],
      stories: ['US-BUCKETS-SIGNED-URLS-003', 'US-BUCKETS-SIGNED-URLS-004'],
    }),
  ],
})

export const images = defineSection({
  slug: 'images',
  title: 'Images',
  order: 8600,
  tab: 'buckets',
  articles: [
    defineArticle({
      slug: 'image-transforms',
      title: 'Image Resize & Fit',
      description:
        'Resize a stored image from its URL with width, height and the two fit modes, and why cropping is refused.',
      keywords: [
        'sovrium',
        'image transform',
        'resize',
        'width',
        'height',
        'fit',
        'inside',
        'fill',
        'aspect ratio',
      ],
      order: 8600,
      sidebarLabel: 'Resize & Fit',
      body: imageTransformsBody,
      documents: [],
      stories: ['US-BUCKETS-IMAGE-TRANSFORMS-001', 'US-BUCKETS-IMAGE-TRANSFORMS-004'],
    }),
    defineArticle({
      slug: 'image-formats',
      title: 'Image Format & Quality',
      description:
        'Serve a stored image as WebP, JPEG, PNG or its original bytes, what happens when no format is named, and the quality setting.',
      keywords: [
        'sovrium',
        'image format',
        'WebP',
        'JPEG',
        'PNG',
        'format negotiation',
        'Accept header',
        'quality',
        'image transcoding',
      ],
      order: 8610,
      sidebarLabel: 'Format & Quality',
      body: imageFormatsBody,
      documents: [],
      stories: ['US-BUCKETS-IMAGE-TRANSFORMS-002', 'US-BUCKETS-IMAGE-TRANSFORMS-003'],
    }),
    defineArticle({
      slug: 'image-presets-caching',
      title: 'Image Presets & Caching',
      description:
        'Name a transform once and request it by name, and understand the LRU cache, ETag revalidation, and the guarantee that originals are never rewritten.',
      keywords: [
        'sovrium',
        'transform presets',
        'STORAGE_TRANSFORM_PRESETS',
        'thumbnail',
        'cache',
        'ETag',
        'LRU',
        'STORAGE_TRANSFORM_CACHE_MAX_SIZE',
        'STORAGE_TRANSFORM_CACHE_TTL_SECONDS',
        'immutable',
      ],
      order: 8620,
      sidebarLabel: 'Presets & Caching',
      body: imagePresetsCachingBody,
      documents: [],
      stories: [
        'US-BUCKETS-IMAGE-TRANSFORMS-005',
        'US-BUCKETS-IMAGE-TRANSFORMS-006',
        'US-BUCKETS-IMAGE-TRANSFORMS-007',
      ],
    }),
  ],
})
