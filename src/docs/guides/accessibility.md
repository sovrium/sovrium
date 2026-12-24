# Build an accessible app

> What Sovrium guarantees for accessibility on every page it renders, what remains yours to get right, and how to check your own app against WCAG 2.1 AA, the level the French RGAA 4.1 standard rests on.

Use when the person asks: "is my app accessible", "make my site usable with a screen reader", "we need RGAA compliance", "check my pages against WCAG".

## Operation

No operation ships for this yet: edit the config where the lists below say, then run the scan. Most of WCAG 2.1 AA is the engine's job; the content is yours.

## What the engine handles

- **Structure.** Each page declares its language, has its own `<title>`, one `main` landmark and a skip link written in the page's language.
- **Keyboard.** Every reachable control shows focus. A dialog keeps focus inside, closes on Escape and returns focus to its opener. Pages reflow at 320 px wide.
- **Reduced motion.** Dialogs, sheets, menus and popovers appear without animation when the system asks for it.
- **New tabs.** A link or button that opens a new tab says so in its accessible name, without changing its visible text.
- **Forms.** Labels name their controls, required fields are exposed as required, and each error message is linked to its field. A toast is announced once.
- **Contrast.** On the default theme, text reaches 4.5:1 and field borders and the focus ring reach 3:1, in light and dark mode.

The engine's own strings (buttons, legends, error messages) come in English or French. Rename any of them in `languages.translations` under the `sovrium.` prefix.

## What stays yours

- **Text alternatives.** Give every informative image an `alt` that says what it shows. Leave a decorative image's `alt` empty.
- **Link text.** Links that make sense out of context: "Download the 2026 price list", not "click here".
- **Heading levels.** One `h1` per page, then `h2` and `h3` in order. A form embedded with `formRef` titles itself as an `h2`: give the page its own `h1`, or set `props.headingLevel`.
- **Autofill.** Set `autocomplete` on fields that collect a person's details (`name`, `email`, `tel`, `organization`, `street-address`).
- **Your colours.** A custom `design` replaces the default colours and the contrast guarantee with them. Check each text and border colour: 4.5:1 for text, 3:1 for large text and control edges.
- **Media.** Captions for videos with speech, a transcript for audio, nothing that flashes more than three times a second. A `marquee` that moves for more than five seconds needs `pauseControl: true`.
- **Language changes.** Mark a passage in another language than the page's.
- **Plain language.** Short sentences; instructions that rely on more than colour or position.

## Prove it live

1. Add the scan to your project:

```bash
bun add -d @playwright/test @axe-core/playwright
```

2. Write a test that runs axe on each page, restricted to the WCAG 2.1 AA rules:

```ts
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

for (const path of ['/', '/contact', '/sign-in']) {
  test(`${path} has no WCAG 2.1 AA violations`, async ({ page }) => {
    await page.goto(`http://localhost:3000${path}`)
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze()
    expect(results.violations).toEqual([])
  })
}
```

3. Start your app with `sovrium start app.yaml`, then run `bunx playwright test`.
4. Repeat for pages reached signed in, in each of your languages, and in dark mode if your app follows the system scheme.

A scan checks contrast, names, labels, landmarks and ARIA validity. It cannot judge whether an `alt` is right, a heading describes its section, or the whole app works from the keyboard. An RGAA 4.1 conformity statement needs a manual audit, criterion by criterion, with a keyboard and a screen reader.

## Next

- **Pages**: page metadata, the `lang` of each page, and the skip link.
- **Forms**: labels, required fields, `autocomplete`, and error messages.
- **Theming**: the default colours and how a custom `design` replaces them.
