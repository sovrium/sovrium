# Internationalization — Per-Language Components

> **Feature Area**: Internationalization - What a component looks like and whether it is drawn, per language
> **Schema**: `src/domain/models/app/pages/components/i18n.ts` (`ComponentI18nSchema`: `content`, `props`, `hidden`), `src/domain/models/app/pages/components/component-types/content/image.ts` (an `image` takes `i18n`)
> **E2E Specs**: `specs/internationalization/per-language-components.spec.ts`
> **Decision**: DEC-1540 point 3, its Amendment A5 (points 1 and 2) and its Amendment A6 (point 5)
> **Sibling story**: `US-I18N-PER-LANGUAGE-PUBLISHING` (`per-language-publishing.md`), which decides in which languages a page is published at all

---

## US-I18N-PER-LANGUAGE-COMPONENTS: Give a component its own look, image and visibility in each language

**As a** developer of a multilingual site,
**I want to** give a component other classes, another image, other alt text, or no place at all in one language,
**so that** a German headline that runs longer gets a smaller size, a French page shows the French packshot with a French description of it, and a promotion that only runs in France is never shown to English readers.

### Configuration

```yaml
languages:
  default: en
  supported:
    - { code: en, locale: en-GB, label: English }
    - { code: fr, locale: fr-FR, label: Français }
    - { code: de, locale: de-DE, label: Deutsch }
pages:
  - name: home
    path: /
    components:
      - type: text
        element: h1
        content: Linen shirts, cut in Lyon
        props: { className: text-5xl font-semibold }
        i18n:
          de:
            content: Leinenhemden, in Lyon zugeschnitten
            props: { className: text-4xl font-semibold }
      - type: image
        props: { src: /images/shirt-en.jpg, alt: A white linen shirt on a hanger }
        i18n:
          fr:
            props: { src: /images/shirt-fr.jpg, alt: Une chemise en lin blanc sur un cintre }
      - type: container
        props: { className: rounded-md bg-amber-100 p-4 }
        i18n:
          en: { hidden: true }
          de: { hidden: true }
        children:
          - type: text
            content: Livraison offerte en France jusqu'au 30 novembre
```

### Behavior

1. **Per-language props replace the component's own.** When the page is composed in a language, each prop named in `i18n.<lang>.props` replaces the component's prop of the same name, whole: a `className` is replaced, not added to. A prop not named keeps the component's value; a language with no entry draws the component as written. The entry is found as `content`'s is: an exact `fr-CA` first, then `fr`.
2. **Alt text and assets.** An `image` takes `i18n`, so a language can draw its own `src` and its own `alt`. A per-language `src` is checked as the image's own is, at load and at render; a per-language address is checked as the component's own address is.
3. **Per-language styles reach the stylesheet.** A class used only in one language's override is compiled into the app's stylesheet like any other class of the configuration.
4. **Per-language visibility.** `i18n.<lang>.hidden: true` leaves the component and everything inside it out of the page in that language: not drawn, not in the page's search text, not in its Markdown twin where it has one. It is presentation, not access: whoever may read the configuration or the records still reads them.
5. **Composed by the server.** Switching language loads the page again in the new language; no script is sent to swap classes or images in the browser.
6. **A search list's rows too.** A list in `mode: search` hands its item template to the browser already composed in the page's language: a child hidden there is removed with everything inside it, the language's `content` and `props` replace the child's own, and no other language's `i18n` entry travels.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                              | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-I18N-PER-LANGUAGE-COMPONENTS-001        | A component's per-language props replace its own props of the same name in that language, whole, and the props they do not name, and every other language, keep the component's values                 | ✅     |
| APP-I18N-PER-LANGUAGE-COMPONENTS-002        | An image draws its per-language source and alt text in that language, and its own elsewhere                                                                                                            | ✅     |
| APP-I18N-PER-LANGUAGE-COMPONENTS-003        | A class used only in one language's props is in the app's stylesheet                                                                                                                                   | ✅     |
| APP-I18N-PER-LANGUAGE-COMPONENTS-004        | A component hidden in a language is left out of that language's page with everything inside it, and drawn in the others                                                                                | ✅     |
| APP-I18N-PER-LANGUAGE-COMPONENTS-005        | A search list's rows are drawn in the page's language as the server draws them: a child hidden in that language is absent, its per-language props apply, and no other language's copy reaches the page | ✅     |
| APP-I18N-PER-LANGUAGE-COMPONENTS-REGRESSION | A shop's home page is read in English, French and German, each with its own headline size, packshot and promotion                                                                                      | ✅     |

### Unit contracts (no new spec)

- A per-language `src`, `href` or class list passes the checks the component's own value passes, with the same refusal naming the language entry's path (`i18n.fr.props.src`).
- The CSS class collector already reads every string of the configuration, the `i18n` entries included (`-003` is GREEN from the start); it must keep doing so.
- A configuration from an earlier version that carries `i18n.<lang>.props` (accepted and ignored there) now draws them, a per-language `className` replacing the component's classes; the manual's `i18n` section says so for an upgrade (DEC-1540 A6, upgrade note).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/i18n.ts`, `src/domain/models/app/pages/components/component-types/content/image.ts`
- **Render**: the component renderer and the i18n content resolver under `src/presentation/render/`
- **E2E Spec**: `specs/internationalization/per-language-components.spec.ts`
