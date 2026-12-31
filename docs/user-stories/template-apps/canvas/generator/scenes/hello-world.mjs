// hello-world. "The first page after init": what it tells, what it links, when it disappears.
// One page, no shell. The file name sits above the code the page stamps, and the two next steps
// are two links. Fixture = the template itself (src/templates/hello-world/app.yaml, `my-app`),
// served on localhost:3000 on 24 September 2026; frame B shows the same page after its first edit,
// for a fictional studio, Atelier Brun.
//
// Sources: docs/user-stories/template-apps/hello-world/{README.md, design/design.yaml}; src/templates/hello-world/{app.yaml, template.yaml}.

import { ic } from '../lib.mjs'
import { button, linkButton, liveFrozen } from '../parts.mjs'

const APP = 'my-app'
const page = (inner) => `<div class="hw doc-x"><div class="hw-c">${inner}</div></div>`
const firstRun = (o = {}) => page(`<span class="hw-s"><span class="hw-d"></span>Running on http://localhost:3000</span>
<h1>Your app is running.</h1>
<p>This page is <span class="mono">app.yaml</span>. Change the heading there and save — the page reloads on its own.</p>
${liveFrozen(o.mobile ? 'hello-world:code-390' : o.dark ? 'hello-world:code-dark' : 'hello-world:code', { ec: true })}
<nav class="hw-l" aria-label="Next steps"><a href="#" class="pri" data-kit="link">${ic('book', 18)}<span class="grow">Read the documentation</span>${ic('arrow', 16)}</a><a href="#" data-kit="link">${ic('layers', 18)}<span class="grow">Start from a template — a CRM, a blog, a helpdesk and fifteen more</span>${ic('arrow', 16)}</a></nav>
<p class="t-sm subtle" style="font-size:13.5px">This page goes away as soon as you write your own page at <span class="mono">/</span>.</p>`)
const edited = page(`<span class="t-ov">Atelier Brun · Lyon</span>
<h1>Furniture repair, by appointment.</h1>
<p>We restore chairs, tables and cabinets in our workshop on rue Burdeau. Bookings open on 1 October.</p>
<div class="row">${button('Book a visit', 'p', 'cal')}</div>
<div role="status" data-kit="toast" style="position:absolute;right:24px;bottom:24px;display:flex;align-items:center;gap:10px;padding:10px 14px;border:1px solid var(--border);border-radius:var(--r-lg);background:var(--card);box-shadow:var(--sh-lg);font-size:13.5px">${ic('refresh', 15)}<span>Reloaded — <span class="mono">app.yaml</span> saved a second ago</span></div>`)
const missing = page(`<span class="hw-s">404</span><h1>Nothing at /about yet.</h1><p>Add a page with its <span class="mono">path:</span> set to this address in <span class="mono">app.yaml</span>, or go back to the start.</p><div class="row">${linkButton('Back to the start', 's').replace('class="btn ', 'style="height:36px;font-size:14px" class="btn ')}</div>`)


export default {
  slug: 'hello-world',
  name: 'Hello World',
  app: APP,
  density: 'roomy',
  ds: {
    sample: {},
    rows: ['Read the documentation', 'Start from a template'], rowFigure: '→',
    density: 'roomy', radiusName: 'standard', elevationName: 'the platform\'s',
    statesLine: 'no state colour is declared: the page has nothing to signal. The minimal system — nine keys, two companions, a radius and a voice.',
    typeLine: 'No `typeScale`: the platform\'s type, Geist and Geist Mono, as served. The export carries no step, so this section lists none — that is the minimal system, not a gap.',
    componentsLine: 'The one filled button the edited page may carry, a link, a field.',
    buttons: [['Book a visit', 'p', 'cal'], ['Back to the start', 's', 'home']],
    badges: [['my-app']],
    field: ['Heading', 'Your app is running.'],
    primaryLabel: 'Read the documentation', badgeLabel: 'my-app',
    densityQuestion: 'Density',
    badgeQuestion: 'Badge form',
    outcomes: [['Running', 'won']],
  },
  requests: [],
  questions: [],
  boards: [
    {
      id: 'Home', title: 'Hello World · Home · 1280', kind: 'desktop', route: '/',
      purpose: 'The first page after `sovrium init`: it says the app runs, names the file that is the page, links the documentation and the templates, and says when it goes away. B is the same route after the first edit, reloaded on save; C a route that does not exist yet.',
      frames: [
        { label: 'A · First run', h: 700, html: () => firstRun() },
        { label: 'B · After the first edit, reloaded', h: 560, html: () => edited },
        { label: 'C · A route that does not exist yet (error state)', h: 460, html: () => missing },
      ],
    },
    {
      id: 'HomeMobile', title: 'Hello World · Home · 390', kind: 'mobile', route: '/',
      purpose: 'The first page on a phone: the same four things in the same order.',
      frames: [
        { label: 'A · First run', h: 844, html: () => firstRun({ mobile: true }) },
      ],
    },
    {
      id: 'HomeDark', title: 'Hello World · Home · dark', kind: 'dark', route: '/',
      purpose: 'Frame A of Home in the dark scheme, from `darkColors`.',
      frames: [
        { label: 'A · First run, dark', h: 700, html: () => firstRun({ dark: true }) },
      ],
    },
  ],
}
