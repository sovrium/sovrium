# Twitter Card Metadata

> **Feature Area**: Pages - SEO & Metadata - Twitter Cards
> **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `twitter-card.ts`
> **E2E Specs**: `specs/pages/meta/twitter-cards/`

---

## Overview

Twitter Card meta tags (`twitter:card`, `twitter:title`, `twitter:image`, etc.) control how pages appear when shared on Twitter/X. Includes standard card types and app deep-linking metadata.

---

## US-PAGES-META-TWITTER-CARDS-001: Twitter Card Metadata

**As a** developer,
**I want to** configure Twitter Card tags for pages,
**so that** my content displays properly when shared on Twitter/X.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    meta:
      twitterCard:
        card: summary_large_image # summary | summary_large_image | app | player
        site: '@myapp'
        creator: '@author'
        title: 'My App - Build Amazing Things'
        description: 'A powerful platform for building web applications'
        image: https://myapp.example/twitter-card.png
        imageAlt: My App Preview
        player: https://myapp.example/embed/video
        playerWidth: 480
        playerHeight: 360
        appName:
          iPhone: My App
          iPad: My App HD
          googlePlay: My App
        appId:
          iPhone: '123456789'
          iPad: '123456789'
          googlePlay: com.myapp.android
      twitter:
        imageAlt: My App Preview
        creator: '@author'
        player: https://myapp.example/embed/video
        playerWidth: 480
        playerHeight: 360
        appName:
          iPhone: My App
          iPad: My App HD
          googlePlay: My App
        appId:
          iPhone: '123456789'
          iPad: '123456789'
          googlePlay: com.myapp.android
```

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                            | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-TWITTER-001          | Renders `twitter:card` with the configured card type from a minimal Twitter Card configuration                                                                       | ✅     |
| APP-PAGES-TWITTER-002          | `twitter:card` renders `summary` for the small square image card                                                                                                     | ✅     |
| APP-PAGES-TWITTER-003          | `twitter:card` renders `summary_large_image` for the large rectangular image card                                                                                    | ✅     |
| APP-PAGES-TWITTER-004          | `twitter:card` renders `app` to promote mobile app downloads                                                                                                         | ✅     |
| APP-PAGES-TWITTER-005          | `twitter:card` renders `player` and `twitter:player` carries the embedded video/audio URL                                                                            | ✅     |
| APP-PAGES-TWITTER-006          | `twitter:title` content stays within the 70-character Twitter display length                                                                                         | ✅     |
| APP-PAGES-TWITTER-007          | `twitter:description` content stays within the 200-character Twitter card length                                                                                     | ✅     |
| APP-PAGES-TWITTER-008          | Renders `twitter:image` with the configured properly sized social image URL                                                                                          | ✅     |
| APP-PAGES-TWITTER-009          | `twitter:site` renders an @username attributing content to the website Twitter account                                                                               | ✅     |
| APP-PAGES-TWITTER-010          | `twitter:creator` renders an @username attributing content to the author Twitter account                                                                             | ✅     |
| APP-PAGES-TWITTER-011          | `twitter:image:alt` content stays within the 420-character accessible image description length                                                                       | ✅     |
| APP-PAGES-TWITTER-012          | `twitter:card`, `twitter:title`, `twitter:description`, `twitter:image`, `twitter:site`, and `twitter:creator` are all attached for an enhanced Twitter sharing card | ✅     |
| APP-PAGES-TWITTER-REGRESSION   | User can complete full Twitter Card workflow                                                                                                                         | ✅     |
| APP-PAGES-TWITTER-013          | `sovrium validate` refuses a `twitter.image` whose path ends in `.avif`, exits 1, and names the key together with PNG, JPEG and WebP as the accepted formats         | ✅     |
| APP-PAGES-TWITTER-REGRESSION-2 | An AVIF card image is refused before the app is served                                                                                                               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `twitter-card.ts`

---

## US-PAGES-META-TWITTER-CARDS-002: Twitter App Metadata

**As a** developer,
**I want to** configure Twitter app metadata including app IDs and names,
**so that** Twitter can deep-link to my native application from shared content.

### Configuration

```yaml
pages:
  - id: product
    name: product
    path: /product
    meta:
      twitter:
        card: app
        site: '@myapp'
        appId: '123456789'
        appName: 'MyApp'
        appUrl:
          iPhone: 'myapp://product'
          iPad: 'myapp://product'
          googlePlay: 'https://play.google.com/store/apps/details?id=com.myapp'
      twitterCard:
        card: app
        appId: '123456789'
        appName: 'MyApp'
        appUrl:
          iPhone: 'myapp://product'
          iPad: 'myapp://product'
          googlePlay: 'https://play.google.com/store/apps/details?id=com.myapp'
    components: []
```

### Acceptance Criteria

| Spec ID                   | Criterion                                                  | Status |
| ------------------------- | ---------------------------------------------------------- | ------ |
| APP-PAGES-TWITTER-APP-001 | twitter:app:id meta tag is rendered from twitter.appId     | ✅     |
| APP-PAGES-TWITTER-APP-002 | twitter:app:name meta tag is rendered from twitter.appName | ✅     |
| APP-PAGES-TWITTER-APP-003 | twitterCard.appId is accepted as alias                     | ✅     |
| APP-PAGES-TWITTER-APP-004 | twitterCard.appName is accepted as alias                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `twitter-card.ts`

---

## Regression Tests

| Spec ID                        | Workflow                                   | Status |
| ------------------------------ | ------------------------------------------ | ------ |
| `APP-PAGES-TWITTER-REGRESSION` | Twitter Cards render correctly for sharing | ✅     |

---

## Coverage Summary

| User Story                      | Title                 | Spec Count | Status   |
| ------------------------------- | --------------------- | ---------- | -------- |
| US-PAGES-META-TWITTER-CARDS-001 | Twitter Card Metadata | 13         | Complete |
| US-PAGES-META-TWITTER-CARDS-002 | Twitter App Metadata  | 4          | Complete |
| **Total**                       |                       | **17**     |          |
