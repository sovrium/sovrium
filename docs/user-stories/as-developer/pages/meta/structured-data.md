# Structured Data (JSON-LD / Schema.org)

> **Feature Area**: Pages - SEO & Metadata - Structured Data
> **Schema**: `src/domain/models/app/pages/meta/index.ts`
> **E2E Specs**: `specs/pages/meta/structured-data/`

---

## Overview

JSON-LD structured data embeds Schema.org vocabulary into pages so search engines can understand content semantics. Sovrium supports generic structured data objects plus dedicated schemas for Product, BreadcrumbList, FAQPage, Person, Organization, LocalBusiness, Article, PostalAddress, and EducationEvent.

---

## US-PAGES-META-STRUCTURED-DATA-001: Generic and Breadcrumb Structured Data

**As a** developer, **I want to** add generic JSON-LD and BreadcrumbList structured data to pages, **so that** search engines understand my content and display navigation trails in search results.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                              | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-STRUCTUREDDATA-001 | Emits Organization structured data from `schema.organization` as a JSON-LD script with `"@type":"Organization"`        | ✅     |
| APP-PAGES-STRUCTUREDDATA-002 | Emits Person structured data from `schema.person` as a JSON-LD script with `"@type":"Person"`                          | ✅     |
| APP-PAGES-STRUCTUREDDATA-003 | Emits LocalBusiness structured data from `schema.localBusiness` as a JSON-LD script with `"@type":"LocalBusiness"`     | ✅     |
| APP-PAGES-STRUCTUREDDATA-004 | Emits Product structured data from `schema.product` as a JSON-LD script with `"@type":"Product"`                       | ✅     |
| APP-PAGES-STRUCTUREDDATA-005 | Emits Article structured data from `schema.article` as a JSON-LD script with `"@type":"Article"`                       | ✅     |
| APP-PAGES-STRUCTUREDDATA-006 | Emits BreadcrumbList structured data from `schema.breadcrumb` as a JSON-LD script with `"@type":"BreadcrumbList"`      | ✅     |
| APP-PAGES-STRUCTUREDDATA-007 | Emits FAQPage structured data from `schema.faqPage` as a JSON-LD script with `"@type":"FAQPage"`                       | ✅     |
| APP-PAGES-STRUCTUREDDATA-008 | Emits EducationEvent structured data from `schema.educationEvent` as a JSON-LD script with `"@type":"EducationEvent"`  | ✅     |
| APP-PAGES-STRUCTUREDDATA-009 | Emits one JSON-LD script per Schema.org type when several types are declared on the same page                          | ✅     |
| APP-PAGES-STRUCTUREDDATA-010 | A JSON-LD script is attached so the page is eligible for rich search results and enhanced SERP display                 | ✅     |
| APP-PAGES-STRUCTUREDDATA-019 | A `</script>` sequence inside an authored JSON-LD value cannot close the script tag                                    | ✅     |
| APP-PAGES-STRUCTUREDDATA-020 | A `</script>` sequence inside an orchestrator-format JSON-LD value cannot close the script tag                         | ✅     |
| APP-PAGES-BREADCRUMB-001     | Validates minimal BreadcrumbList structured data                                                                       | ✅     |
| APP-PAGES-BREADCRUMB-002     | Defines navigation path                                                                                                | ✅     |
| APP-PAGES-BREADCRUMB-003     | Defines breadcrumb item structure                                                                                      | ✅     |
| APP-PAGES-BREADCRUMB-004     | Orders breadcrumb trail                                                                                                | ✅     |
| APP-PAGES-BREADCRUMB-005     | Provides human-readable breadcrumb label                                                                               | ✅     |
| APP-PAGES-BREADCRUMB-006     | Provides clickable breadcrumb link                                                                                     | ✅     |
| APP-PAGES-BREADCRUMB-007     | Represents multi-level navigation path                                                                                 | ✅     |
| APP-PAGES-BREADCRUMB-008     | Helps search engines understand site architecture                                                                      | ✅     |
| APP-PAGES-BREADCRUMB-009     | Displays breadcrumb trail in Google search results                                                                     | ✅     |
| APP-PAGES-BREADCRUMB-010     | Improves navigation and reduces bounce rate                                                                            | ✅     |
| APP-PAGES-STRUCTUREDDATA-027 | `$app.*` and `$t:` values inside a raw `meta.schema` object resolve in the page language before the JSON-LD is emitted | ✅     |

### Values in `meta.schema` resolve like the rest of `meta` (`-027`)

Every string value inside `meta.schema` — shorthand or raw, at any depth — resolves exactly as `meta.title` does: `$t:` in the language the page is served in, then `$app.*`. The object is checked against its shorthand schema or passed through as written.

### JSON Escaping Is Not HTML Escaping (APP-PAGES-STRUCTUREDDATA-019 / -020)

A JSON-LD block sits inside a `<script>` element, and the HTML parser ends that
element at the first `</script`, wherever it stands. So the value goes through a
serializer that escapes for HTML as well as for JSON: `<` and `/` are written as
JSON escapes, and a reader of the block gets the value back unchanged.

Every emitter of structured data uses that one serializer, for a value the author
wrote and for a record value that `meta` carries at any depth. `-019` pins the
authored direct-object form and `-020` the orchestrator form. Both also assert
that the value **round-trips whole**, so an escape that stripped or cut the
characters would fail them.

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `breadcrumb.ts`

---

## US-PAGES-META-STRUCTURED-DATA-002: Person and Organization Structured Data

**As a** developer, **I want to** add Person and Organization structured data to pages, **so that** author and company information appears in the Google Knowledge Graph.

### Acceptance Criteria

| Spec ID                    | Criterion                                                | Status |
| -------------------------- | -------------------------------------------------------- | ------ |
| APP-PAGES-PERSON-001       | Validates minimal Person structured data                 | ✅     |
| APP-PAGES-PERSON-002       | Provides person's full name                              | ✅     |
| APP-PAGES-PERSON-003       | Provides structured first and last names                 | ✅     |
| APP-PAGES-PERSON-004       | Provides person contact information                      | ✅     |
| APP-PAGES-PERSON-005       | Links to person's web presence                           | ✅     |
| APP-PAGES-PERSON-006       | Provides visual representation                           | ✅     |
| APP-PAGES-PERSON-007       | Indicates person's professional role                     | ✅     |
| APP-PAGES-PERSON-008       | Links person to their employer                           | ✅     |
| APP-PAGES-PERSON-009       | Links person to their social profiles                    | ✅     |
| APP-PAGES-PERSON-010       | Includes PostalAddress structured data                   | ✅     |
| APP-PAGES-PERSON-011       | Attributes content to specific author                    | ✅     |
| APP-PAGES-PERSON-012       | Enables Google Knowledge Graph panel for notable persons | ✅     |
| APP-PAGES-ORGANIZATION-001 | Validates minimal Organization structured data           | ✅     |
| APP-PAGES-ORGANIZATION-002 | Specifies Schema.org vocabulary                          | ✅     |
| APP-PAGES-ORGANIZATION-003 | Identifies entity as Organization                        | ✅     |
| APP-PAGES-ORGANIZATION-004 | Provides organization name                               | ✅     |
| APP-PAGES-ORGANIZATION-005 | Provides organization website URL                        | ✅     |
| APP-PAGES-ORGANIZATION-006 | Provides logo for search results                         | ✅     |
| APP-PAGES-ORGANIZATION-007 | Supports single or multiple organization images          | ✅     |
| APP-PAGES-ORGANIZATION-008 | Provides contact information                             | ✅     |
| APP-PAGES-ORGANIZATION-009 | Includes PostalAddress structured data                   | ✅     |
| APP-PAGES-ORGANIZATION-010 | Links organization to social profiles                    | ✅     |
| APP-PAGES-ORGANIZATION-011 | Provides organization history                            | ✅     |
| APP-PAGES-ORGANIZATION-012 | Indicates organization size                              | ✅     |
| APP-PAGES-ORGANIZATION-013 | Links organization to hosted events                      | ✅     |
| APP-PAGES-ORGANIZATION-014 | Enables Google Knowledge Graph panel in search results   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `person.ts`
- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `organization.ts`

---

## US-PAGES-META-STRUCTURED-DATA-003: LocalBusiness and PostalAddress Structured Data

**As a** developer, **I want to** add LocalBusiness and PostalAddress structured data to pages, **so that** my business appears in Google Maps and local search results with a properly formatted physical address.

### Acceptance Criteria

| Spec ID                     | Criterion                                            | Status |
| --------------------------- | ---------------------------------------------------- | ------ |
| APP-PAGES-LOCALBUSINESS-001 | Validates minimal LocalBusiness structured data      | ✅     |
| APP-PAGES-LOCALBUSINESS-002 | Provides business identity                           | ✅     |
| APP-PAGES-LOCALBUSINESS-003 | Provides business branding                           | ✅     |
| APP-PAGES-LOCALBUSINESS-004 | Supports single or multiple business images          | ✅     |
| APP-PAGES-LOCALBUSINESS-005 | Provides business contact information                | ✅     |
| APP-PAGES-LOCALBUSINESS-006 | Indicates business price level                       | ✅     |
| APP-PAGES-LOCALBUSINESS-007 | Includes physical address for maps                   | ✅     |
| APP-PAGES-LOCALBUSINESS-008 | Provides precise map location                        | ✅     |
| APP-PAGES-LOCALBUSINESS-009 | Links business to social profiles                    | ✅     |
| APP-PAGES-LOCALBUSINESS-010 | Provides business hours for each day                 | ✅     |
| APP-PAGES-LOCALBUSINESS-011 | Specifies which days hours apply to                  | ✅     |
| APP-PAGES-LOCALBUSINESS-012 | Specifies daily operating hours                      | ✅     |
| APP-PAGES-LOCALBUSINESS-013 | Enables Google Business Profile rich results         | ✅     |
| APP-PAGES-LOCALBUSINESS-014 | Enables map pin and directions in search results     | ✅     |
| APP-PAGES-POSTALADDRESS-001 | Validates minimal PostalAddress structured data      | ✅     |
| APP-PAGES-POSTALADDRESS-002 | Provides street address                              | ✅     |
| APP-PAGES-POSTALADDRESS-003 | Provides city or locality name                       | ✅     |
| APP-PAGES-POSTALADDRESS-004 | Provides state or region name                        | ✅     |
| APP-PAGES-POSTALADDRESS-005 | Provides postal or ZIP code                          | ✅     |
| APP-PAGES-POSTALADDRESS-006 | Provides country code                                | ✅     |
| APP-PAGES-POSTALADDRESS-007 | Provides full mailing address                        | ✅     |
| APP-PAGES-POSTALADDRESS-008 | Provides organization's physical address             | ✅     |
| APP-PAGES-POSTALADDRESS-009 | Enables local business map display in search results | ✅     |
| APP-PAGES-POSTALADDRESS-010 | Improves local search ranking and map visibility     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `local-business.ts`
- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `postal-address.ts`

---

## US-PAGES-META-STRUCTURED-DATA-004: Article and FAQ Page Structured Data

**As a** developer, **I want to** add Article and FAQPage structured data to pages, **so that** my content appears in Google News, article rich results, and expandable FAQ snippets.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                | Status |
| --------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ARTICLE-001 | Validates minimal Article structured data                                                                | ✅     |
| APP-PAGES-ARTICLE-002 | Categorizes content type                                                                                 | ✅     |
| APP-PAGES-ARTICLE-003 | Provides article title for rich results                                                                  | ✅     |
| APP-PAGES-ARTICLE-004 | Provides article summary                                                                                 | ✅     |
| APP-PAGES-ARTICLE-005 | Supports single or multiple article images                                                               | ✅     |
| APP-PAGES-ARTICLE-006 | Provides simple author name                                                                              | ✅     |
| APP-PAGES-ARTICLE-007 | Provides structured author information                                                                   | ✅     |
| APP-PAGES-ARTICLE-008 | Attributes content to organization                                                                       | ✅     |
| APP-PAGES-ARTICLE-009 | Provides publication date                                                                                | ✅     |
| APP-PAGES-ARTICLE-010 | Indicates last update date                                                                               | ✅     |
| APP-PAGES-ARTICLE-011 | Identifies publishing organization                                                                       | ✅     |
| APP-PAGES-ARTICLE-012 | Specifies article's primary page URL                                                                     | ✅     |
| APP-PAGES-ARTICLE-013 | Enables Google News and article rich results                                                             | ✅     |
| APP-PAGES-ARTICLE-014 | Properly attributes content to authors and publishers                                                    | ✅     |
| APP-PAGES-FAQPAGE-001 | Validates minimal FAQPage structured data                                                                | ✅     |
| APP-PAGES-FAQPAGE-002 | Contains list of Q&A pairs                                                                               | ✅     |
| APP-PAGES-FAQPAGE-003 | Defines question structure                                                                               | ✅     |
| APP-PAGES-FAQPAGE-004 | Provides question text                                                                                   | ✅     |
| APP-PAGES-FAQPAGE-005 | Provides answer structure                                                                                | ✅     |
| APP-PAGES-FAQPAGE-006 | Provides answer content                                                                                  | ✅     |
| APP-PAGES-FAQPAGE-007 | Supports comprehensive FAQ section                                                                       | ✅     |
| APP-PAGES-FAQPAGE-008 | Displays expandable Q&A in Google search results                                                         | ✅     |
| APP-PAGES-FAQPAGE-009 | Reduces support load by surfacing answers in search                                                      | ✅     |
| APP-PAGES-FAQPAGE-010 | Increases click-through rate from search results                                                         | ✅     |
| APP-PAGES-FAQPAGE-011 | Questions and answers written as `$t:` keys in a `faqPage` resolve in the language the page is served in | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `article.ts`
- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `faq-page.ts`

---

## US-PAGES-META-STRUCTURED-DATA-005: Product and Education Event Structured Data

**As a** developer, **I want to** add Product and EducationEvent structured data to pages, **so that** my products appear in Google Shopping and my courses appear in Google event discovery features.

### Acceptance Criteria

| Spec ID                      | Criterion                                                  | Status |
| ---------------------------- | ---------------------------------------------------------- | ------ |
| APP-PAGES-PRODUCT-001        | Validates minimal Product structured data                  | ✅     |
| APP-PAGES-PRODUCT-002        | Provides product identity                                  | ✅     |
| APP-PAGES-PRODUCT-003        | Supports single or multiple product images                 | ✅     |
| APP-PAGES-PRODUCT-004        | Identifies product manufacturer                            | ✅     |
| APP-PAGES-PRODUCT-005        | Provides stock keeping unit                                | ✅     |
| APP-PAGES-PRODUCT-006        | Provides standardized product identifier                   | ✅     |
| APP-PAGES-PRODUCT-007        | Provides pricing information                               | ✅     |
| APP-PAGES-PRODUCT-008        | Specifies product price with currency                      | ✅     |
| APP-PAGES-PRODUCT-009        | Shows product availability in search results               | ✅     |
| APP-PAGES-PRODUCT-010        | Displays star ratings in search results                    | ✅     |
| APP-PAGES-PRODUCT-011        | Enables Google Shopping rich results                       | ✅     |
| APP-PAGES-PRODUCT-012        | Displays price, availability, and ratings in SERPs         | ✅     |
| APP-PAGES-EDUCATIONEVENT-001 | Validates minimal EducationEvent structured data           | ✅     |
| APP-PAGES-EDUCATIONEVENT-002 | Provides event identity                                    | ✅     |
| APP-PAGES-EDUCATIONEVENT-003 | Specifies when event begins                                | ✅     |
| APP-PAGES-EDUCATIONEVENT-004 | Specifies when event ends                                  | ✅     |
| APP-PAGES-EDUCATIONEVENT-005 | Specifies whether event is in-person, online, or hybrid    | ✅     |
| APP-PAGES-EDUCATIONEVENT-006 | Communicates event status                                  | ✅     |
| APP-PAGES-EDUCATIONEVENT-007 | Provides event venue information                           | ✅     |
| APP-PAGES-EDUCATIONEVENT-008 | Identifies event organizer                                 | ✅     |
| APP-PAGES-EDUCATIONEVENT-009 | Provides ticket pricing and availability                   | ✅     |
| APP-PAGES-EDUCATIONEVENT-010 | Specifies event ticket price                               | ✅     |
| APP-PAGES-EDUCATIONEVENT-011 | Indicates ticket availability status                       | ✅     |
| APP-PAGES-EDUCATIONEVENT-012 | Specifies event capacity limits                            | ✅     |
| APP-PAGES-EDUCATIONEVENT-013 | Enables Google Events rich results                         | ✅     |
| APP-PAGES-EDUCATIONEVENT-014 | Displays event in Google Search, Maps, and event discovery | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `product.ts`
- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `education-event.ts`

---

## US-PAGES-META-STRUCTURED-DATA-006: Structured Data Synthesis

**As a** developer running a content-directory docs site,
**I want to** auto-synthesize JSON-LD (TechArticle + BreadcrumbList) for each markdown page from its frontmatter and nav position when `meta.structuredData.enabled: true`,
**so that** every doc gets rich-result structured data without hand-authoring `meta.schema` per page, while still letting me override it per page.

### Configuration

```yaml
pages:
  - id: docs
    name: docs
    path: /docs/:slug
    contentDir:
      directory: specs/fixtures/content/docs
      slugFrom: filename
      nav:
        enabled: true
        groupBy: category
    markdown:
      layout: docs
    meta:
      structuredData:
        enabled: true
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                        | Status |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-STRUCTUREDDATA-011                    | `meta.structuredData.enabled: true` synthesizes a TechArticle from frontmatter (headline/description)                                                            | ✅     |
| APP-PAGES-STRUCTUREDDATA-012                    | A BreadcrumbList is synthesized from the nav section → page position                                                                                             | ✅     |
| APP-PAGES-STRUCTUREDDATA-013                    | An author-provided `meta.schema` wins over synthesis (no double emission)                                                                                        | ✅     |
| APP-PAGES-STRUCTUREDDATA-014                    | Synthesis is off by default: no ld+json is emitted without `structuredData.enabled`                                                                              | ✅     |
| APP-PAGES-STRUCTUREDDATA-015                    | The emitted JSON-LD parses with both `@context` and `@type`                                                                                                      | ✅     |
| APP-PAGES-STRUCTUREDDATA-016                    | A zoned page synthesizes a BreadcrumbList rooted at its docs zone tab (name + linked item), not "Home"                                                           | ✅     |
| APP-PAGES-STRUCTUREDDATA-017                    | A non-zoned collection keeps the default nameless "Home" breadcrumb root (no `item`)                                                                             | ✅     |
| APP-PAGES-STRUCTUREDDATA-018                    | On the zone's first article the self-linking root collapses (no position-1 item equal to the page)                                                               | ✅     |
| APP-PAGES-STRUCTUREDDATA-SYNTHESIS-REGRESSION   | User gets auto-synthesized, override-aware JSON-LD on content-directory pages                                                                                    | ✅     |
| APP-PAGES-STRUCTUREDDATA-021                    | `sovrium validate` refuses a synthesis toggle whose `type` is neither `TechArticle` nor `Article`, exits 1, and names both accepted values                       | ✅     |
| APP-PAGES-STRUCTUREDDATA-022                    | `sovrium validate` refuses a synthesis toggle whose `breadcrumbs` is not a boolean or whose `organization` is not a string                                       | ✅     |
| APP-PAGES-STRUCTUREDDATA-023                    | `sovrium schema` publishes the toggle's four keys, `enabled`, `type`, `breadcrumbs` and `organization`, with `TechArticle` and `Article` as the values of `type` | ✅     |
| APP-PAGES-STRUCTUREDDATA-SYNTHESIS-REGRESSION-2 | A mistyped synthesis toggle fails validation instead of silently becoming a TechArticle                                                                          | ✅     |
| APP-PAGES-STRUCTUREDDATA-024                    | The section crumb is named from `nav.groupLabels` and links to the first article of its group                                                                    | ✅     |
| APP-PAGES-STRUCTUREDDATA-025                    | A synthesised article carries its frontmatter update date as `dateModified` and the language the page is served in as `inLanguage`                               | ✅     |
| APP-PAGES-STRUCTUREDDATA-026                    | On a collection index served at its base path, the article `@id` and the last crumb are that base path, never the slugged address it redirects from              | ✅     |
| APP-PAGES-STRUCTUREDDATA-028                    | A zone tab and a section crumb with the same label and address are named once, in the synthesised and in the drawn breadcrumb                                    | ✅     |
| APP-PAGES-STRUCTUREDDATA-029                    | A section crumb named differently from its zone tab stays after it, and never links the same address as the crumb before it                                      | ✅     |

### The synthesised article agrees with the page around it (`-024` to `-026`)

The section crumb takes the label the sidebar shows (`groupLabels`, else the raw value) and links to the first article of that group; `datePublished` reads `date` and `dateModified` reads `updated` from the frontmatter; `inLanguage` is the language the page is served in, as `<html lang>` says it; and every address in the documents is the page's resolved canonical.

### A zone tab and its section are one place (`-028`, `-029`)

The section crumb is dropped when the label the sidebar shows equals the zone tab's name, as in the drawn breadcrumb. A section crumb whose label differs stays, after the tab; when it would link the same address as the crumb before it, it keeps its name and loses its link, so no two consecutive crumbs carry the same `item` and positions run from 1 without a gap.

### Implementation References

- **Resolver**: `src/presentation/render/markdown/markdown-page-resolver.ts` (synthesize TechArticle + BreadcrumbList from frontmatter + nav when `meta.structuredData.enabled`)
- **Schema**: `src/domain/models/app/pages/meta/index.ts` (`meta.structuredData` synthesis toggle; author `meta.schema` takes precedence)
- **Toggle in the schema (021..023)**: `meta.structuredData` is `StructuredDataFieldSchema` (`src/domain/models/app/pages/meta/structured-data-synthesis.ts`): an object carrying `enabled` is decoded against `StructuredDataSynthesisSchema` — each of its four keys with a description — and anything else stays raw JSON-LD. `parseStructuredDataConfig` reads the decoded value and only applies the defaults.

---

## US-PAGES-META-STRUCTURED-DATA-007: ItemList Structured Data

**Status**: `[x]` Complete

**As a** developer whose app has a list page (a gallery, a directory, a catalogue),
**I want to** describe the rows that page lists as a Schema.org `ItemList` built from the same table,
**so that** search engines and assistants read an up-to-date list without my naming each row by hand in `meta.schema`, and without listing a row the reader may not read.

### Configuration

```yaml
pages:
  - name: gallery
    path: /apps
    meta:
      title: Apps
      schema:
        itemList:
          dataSource:
            table: apps
            filter:
              - { field: status, operator: eq, value: published }
            sort:
              - { field: name, direction: asc }
          item:
            name: $record.name
            url: /apps/$record.slug
```

`dataSource` takes the grammar a list component's `dataSource` takes, so the JSON-LD and the visible list can read the same rows. `item.url` is resolved like any page address and emitted as a full address on the request host, with the page's language prefix.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                 | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ITEMLIST-001 | An `itemList` bound to the listed table emits one `ListItem` per matching row, with `position`, `name` and a full address | ✅     |
| APP-PAGES-ITEMLIST-002 | An `itemList` lists only the rows the reader may read, and names nothing to a reader who may read none                    | ✅     |

### Design notes

- **Read through the reader's permissions.** The rows are read exactly as a list component on the same page reads them: table and row-level read rules applied for the person (or crawler) requesting the page, and field-level read rules on the fields `item` names. A crawler is an anonymous reader, so a members-only table contributes nothing to the public page's JSON-LD.
- **The page is not static.** A page carrying an `itemList` reads rows on every request, as a page with a bound list does, and is cached the same way.
- **What `item` takes**: `name` and `url`. There is no row limit key.

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/structured-data-item-list.ts` (ItemListSourceSchema, the `itemList` key of the structured-data shorthand); `meta.schema` decodes that one key and passes every other key through
- **Renderer**: `src/presentation/render/page/structured-data.tsx`

---

## Regression Tests

| Spec ID                                                           | Workflow                                                               | Status |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------- | ------ |
| `APP-PAGES-STRUCTUREDDATA-GENERIC-BREADCRUMB-REGRESSION`          | Generic and breadcrumb structured data validates and renders           | ✅     |
| `APP-PAGES-STRUCTUREDDATA-PERSON-ORGANIZATION-REGRESSION`         | Person and organization structured data enables Knowledge Graph        | ✅     |
| `APP-PAGES-STRUCTUREDDATA-LOCALBUSINESS-POSTALADDRESS-REGRESSION` | LocalBusiness and postal address enable maps and local search          | ✅     |
| `APP-PAGES-STRUCTUREDDATA-ARTICLE-FAQ-REGRESSION`                 | Article and FAQ page structured data enable rich results               | ✅     |
| `APP-PAGES-STRUCTUREDDATA-PRODUCT-EDUCATIONEVENT-REGRESSION`      | Product and education event structured data enable rich results        | ✅     |
| `APP-PAGES-STRUCTUREDDATA-SYNTHESIS-REGRESSION`                   | Auto-synthesized JSON-LD on content-directory pages                    | ✅     |
| `APP-PAGES-ITEMLIST-REGRESSION`                                   | A list page describes the rows it lists, within the reader permissions | ✅     |

---

## Coverage Summary

| User Story                        | Title                                           | Spec Count | Status   |
| --------------------------------- | ----------------------------------------------- | ---------- | -------- |
| US-PAGES-META-STRUCTURED-DATA-001 | Generic and Breadcrumb Structured Data          | 23         | Complete |
| US-PAGES-META-STRUCTURED-DATA-002 | Person and Organization Structured Data         | 26         | Complete |
| US-PAGES-META-STRUCTURED-DATA-003 | LocalBusiness and PostalAddress Structured Data | 24         | Complete |
| US-PAGES-META-STRUCTURED-DATA-004 | Article and FAQ Page Structured Data            | 25         | Complete |
| US-PAGES-META-STRUCTURED-DATA-005 | Product and Education Event Structured Data     | 26         | Complete |
| US-PAGES-META-STRUCTURED-DATA-006 | Structured Data Synthesis                       | 16         | ✅       |
| US-PAGES-META-STRUCTURED-DATA-007 | ItemList Structured Data                        | 2          | Complete |
| **Total**                         |                                                 | **142**    |          |
