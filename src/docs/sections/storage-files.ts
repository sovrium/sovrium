/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import attachmentLinksBody from '@/domain/models/app/buckets/attachment-links.docs.md' with { type: 'file' }
import attachmentStorageBody from '@/domain/models/app/buckets/attachment-storage.docs.md' with { type: 'file' }
import fileLifecycleBody from '@/domain/models/app/buckets/file-lifecycle.docs.md' with { type: 'file' }
import fileListingAndRangesBody from '@/domain/models/app/buckets/file-listing-and-ranges.docs.md' with { type: 'file' }
import fileOperationsBody from '@/domain/models/app/buckets/file-operations.docs.md' with { type: 'file' }
import fileSecurityBody from '@/domain/models/app/buckets/file-security.docs.md' with { type: 'file' }
import fileTypeChecksBody from '@/domain/models/app/buckets/file-type-checks.docs.md' with { type: 'file' }
import storageQuotasBody from '@/domain/models/app/buckets/storage-quotas.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'

/**
 * The Files section of the Buckets tab: the file routes, their limits and the
 * attachment fields that point at stored files. It lives beside `storage.ts`
 * so each manifest stays under its line ceiling.
 */
export const files = defineSection({
  slug: 'files',
  title: 'Files',
  order: 8200,
  tab: 'buckets',
  articles: [
    defineArticle({
      slug: 'file-operations',
      title: 'File Operations',
      description:
        'Upload, download and delete a file through a bucket, store it at a path you choose, and which bucket owns a key.',
      keywords: [
        'sovrium',
        'file operations',
        'upload',
        'download',
        'delete',
        'REST API',
        'multipart',
        'storage key',
        '413',
        '507',
      ],
      order: 8200,
      sidebarLabel: 'File Operations',
      body: fileOperationsBody,
      documents: [],
      stories: [
        'US-BUCKETS-CORE-OPERATIONS-001',
        'US-BUCKETS-CORE-OPERATIONS-003',
        'US-BUCKETS-CORE-OPERATIONS-005',
      ],
    }),
    defineArticle({
      slug: 'file-listing-and-ranges',
      title: 'Listing Files and Partial Downloads',
      description:
        'List the files of a bucket a page at a time, and download a byte range so a video player can seek and a download can resume.',
      keywords: [
        'sovrium',
        'list files',
        'prefix',
        'cursor',
        'Range',
        '206',
        '416',
        'Accept-Ranges',
      ],
      order: 8205,
      sidebarLabel: 'Listing & Ranges',
      body: fileListingAndRangesBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'file-lifecycle',
      title: 'File Lifecycle & Quotas',
      description:
        'When a stored file goes away with its record, how to read current storage usage, and when automation scratch files are swept.',
      keywords: [
        'sovrium',
        'file lifecycle',
        'soft delete',
        'purge',
        'STORAGE_MAX_FILE_SIZE',
        'STORAGE_MAX_TOTAL_SIZE',
        'BUCKET_UPLOAD_TIMEOUT_MS',
        'storage quota',
        'STORAGE_TEMP_CLEANUP_AFTER',
      ],
      order: 8210,
      sidebarLabel: 'Lifecycle & Quotas',
      body: fileLifecycleBody,
      documents: [],
      stories: ['US-BUCKETS-CORE-OPERATIONS-002'],
    }),
    defineArticle({
      slug: 'storage-quotas',
      title: 'Storage Quotas & Upload Limits',
      description:
        'The per-file and total-storage caps the operator sets, how uploads in progress count against them, and the time and body limits every upload meets.',
      keywords: [
        'sovrium',
        'STORAGE_MAX_FILE_SIZE',
        'STORAGE_MAX_TOTAL_SIZE',
        'UPLOAD_SPOOL_DIR',
        'UPLOAD_SPOOL_MAX_BYTES',
        'BUCKET_UPLOAD_TIMEOUT_MS',
        '413',
        '507',
      ],
      order: 8215,
      sidebarLabel: 'Quotas & Upload Limits',
      body: storageQuotasBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'file-security',
      title: 'Upload Security',
      description:
        'The order in which an upload is checked, the name and path rules, and the headers that stop a served file from running.',
      keywords: [
        'sovrium',
        'upload security',
        'path traversal',
        'null byte',
        'MIME allow-list',
        'allowedMimeTypes',
        'nosniff',
        'content-security-policy',
        'SVG XSS',
      ],
      order: 8220,
      sidebarLabel: 'Upload Security',
      body: fileSecurityBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'file-type-checks',
      title: 'File Type Checks',
      description:
        "How an upload's claimed type is checked against its bytes, so a file renamed to look like an allowed type is refused.",
      keywords: [
        'sovrium',
        'MIME sniffing',
        'allowedMimeTypes',
        'content type',
        'application/octet-stream',
        'virus scanning',
      ],
      order: 8225,
      sidebarLabel: 'Type Checks',
      body: fileTypeChecksBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'attachment-storage',
      title: 'Attachment Fields & Storage',
      description:
        "How a table's attachment field points at a file in a bucket, which bucket it writes to, and which files a writer may attach.",
      keywords: [
        'sovrium',
        'attachment field',
        'single-attachment',
        'multiple-attachments',
        'bucket',
        'storage key',
        'signedUrl',
        'storeMetadata',
      ],
      order: 8230,
      sidebarLabel: 'Attachment Fields & Storage',
      body: attachmentStorageBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'attachment-links',
      title: 'Attachment Links',
      description:
        'What a record read returns for an attachment: a signed link on a private bucket, a plain URL on a public one, and why the key is the durable handle.',
      keywords: [
        'sovrium',
        'attachment',
        'signedUrl',
        'signedUrlExpiresAt',
        'storeMetadata',
        '$record',
      ],
      order: 8235,
      sidebarLabel: 'Attachment Links',
      body: attachmentLinksBody,
      documents: [],
      stories: [],
    }),
  ],
})
