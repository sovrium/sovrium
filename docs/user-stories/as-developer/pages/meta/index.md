# SEO & Metadata

> **Feature Area**: Pages - SEO & Social Sharing
> **Schema**: `src/domain/models/app/pages/meta/index.ts`
> **E2E Specs**: `specs/pages/meta/`

---

## Overview

Sovrium provides comprehensive SEO and metadata configuration for pages, including basic meta tags, Open Graph for social sharing, Twitter Cards, structured data (JSON-LD), favicons, and the resource hints the engine writes for each page. All metadata can be configured per-page or globally.

This directory splits the metadata concern into six focused files:

---

## Files

| File                                         | Concern                                                                                                                                      | Stories | Spec Count |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------- |
| [basic-meta.md](basic-meta.md)               | Basic HTML meta tags (title, description, charset, viewport) and custom head elements                                                        | 2       | 21         |
| [open-graph.md](open-graph.md)               | Open Graph protocol tags (og:title, og:image, etc.)                                                                                          | 1       | 12         |
| [twitter-cards.md](twitter-cards.md)         | Twitter Card meta tags and app deep-linking                                                                                                  | 2       | 16         |
| [structured-data.md](structured-data.md)     | JSON-LD structured data / Schema.org (Product, Breadcrumb, FAQ, Person, Organization, LocalBusiness, Article, PostalAddress, EducationEvent) | 10      | 120        |
| [favicons.md](favicons.md)                   | Favicon and app icon configuration                                                                                                           | 2       | 15         |
| [performance-hints.md](performance-hints.md) | Preload, prefetch, dns-prefetch, preconnect, and analytics integration                                                                       | 3       | 32         |

---

## Totals

| Metric           | Value |
| ---------------- | ----- |
| **User Stories** | 20    |
| **Total Specs**  | 216   |
