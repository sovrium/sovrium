/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The logic class each prototype board ships: classic JavaScript, no imports,
 * run by Claude Design's `DCLogic` host. It reads the board's `CFG` (what
 * `board.ts` found on the board) and answers every `{{hole}}` the board's
 * markup carries — views, theme, role, overlays, tabs, grids, the command menu.
 *
 * Emitted as text, so nothing here is type-checked as code: `smoke.ts` runs the
 * emitted class against a stub host and is what proves every hole resolves.
 */

import { ROLE_LABELS, VIEW_LABELS, type Cfg } from './board-parts'

/** The logic class source for one board's {@link Cfg}. */
export function logic(cfg: Cfg): string {
  const labelled = { ...cfg, viewLabels: VIEW_LABELS, roleLabels: ROLE_LABELS }
  return `const CFG = ${JSON.stringify(labelled)};
const keyOf = (s) => String(s).replace(/[^A-Za-z0-9]/g, '_');
class Component extends DCLogic {
  constructor(...args) {
    super(...args);
    const coll = {}; CFG.coll.forEach((c) => { coll[c.id] = c.open; });
    const tabs = {}; CFG.tabs.forEach((t) => { tabs[t.id] = t.def; });
    const grids = {}; CFG.grids.forEach((g) => { const hide = {}; g.cols.forEach((c, i) => { if (c.hidden) hide[i] = true; }); grids[g.id] = { sort: -1, dir: 'asc', page: 0, q: '', menu: null, hide }; });
    this.state = { view: null, theme: null, role: null, sample: null, bar: false, overlay: null, coll, tabs, grids, sidebar: true, toast: '', confirm: null, cmdQ: '', sheetRow: 0 };
    // the console's own shortcuts: ⌘K / Ctrl+K search, ⌘B / Ctrl+B the sidebar, Escape closes
    this.onKey = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const k = String(e.key || '').toLowerCase();
      if (mod && k === 'k' && CFG.overlays.indexOf('cmd') >= 0) { e.preventDefault(); this.setState((s) => ({ overlay: s.overlay === 'cmd' ? null : 'cmd', confirm: null })); }
      else if (mod && k === 'b' && CFG.shell) { e.preventDefault(); this.setState((s) => ({ sidebar: !s.sidebar })); }
      else if (k === 'escape') {
        const s = this.state;
        const menu = Object.keys(s.grids).some((id) => s.grids[id].menu);
        if (s.overlay || menu) {
          const grids = {}; Object.keys(s.grids).forEach((id) => { grids[id] = { ...s.grids[id], menu: null }; });
          this.setState({ overlay: null, confirm: null, grids });
        }
      }
    };
    if (typeof document !== 'undefined') document.addEventListener('keydown', this.onKey);
  }
  componentDidUpdate(prev) {
    const p = this.props;
    if (prev.view !== p.view || prev.theme !== p.theme || prev.role !== p.role || prev.sample !== p.sample) {
      this.setState({ view: null, theme: null, role: null, sample: null });
    }
  }
  componentWillUnmount() {
    clearTimeout(this.toastTimer);
    if (typeof document !== 'undefined') document.removeEventListener('keydown', this.onKey);
  }
  showToast(msg) {
    if (!msg) return;
    clearTimeout(this.toastTimer);
    this.setState({ toast: msg });
    this.toastTimer = setTimeout(() => this.setState({ toast: '' }), 3200);
  }
  setGrid(id, patch) { this.setState((s) => ({ grids: { ...s.grids, [id]: { ...s.grids[id], ...patch } } })); }
  rows(g, st) {
    let list = g.rows.map((row, r) => ({ r, raw: row.raw, cells: row.cells, tones: row.tones, classes: row.classes }));
    const q = (st.q || '').trim().toLowerCase();
    if (q) list = list.filter((x) => x.cells.some((c) => String(c).toLowerCase().includes(q)));
    if (st.sort >= 0) {
      list = list.slice().sort((a, b) => String(a.cells[st.sort]).localeCompare(String(b.cells[st.sort]), undefined, { numeric: true }));
      if (st.dir === 'desc') list.reverse();
    }
    const paged = g.total > g.pageSize;
    const start = paged ? st.page * g.pageSize : 0;
    const shown = paged ? list.slice(start, start + g.pageSize) : list;
    return { list, shown, start, paged };
  }
  renderVals() {
    const s = this.state;
    const p = this.props;
    const set = (patch) => this.setState(patch);
    // the props panel names a state and a role by its words: read each back to its key
    const fromLabel = (labels, v) => Object.keys(labels).find((k) => labels[k] === v) || v;
    const role = s.role || fromLabel(CFG.roleLabels, p.role) || 'admin';
    const theme = s.theme || p.theme || 'light';
    let view = s.view || fromLabel(CFG.viewLabels, p.view) || CFG.views[0];
    if (CFG.views.indexOf(view) < 0) view = CFG.views[0];
    if (CFG.shell && (role === 'member' || role === 'viewer')) view = 'forbidden';
    const write = role === 'admin';
    const close = () => set({ overlay: null, confirm: null });
    const open = (id) => () => set({ overlay: s.overlay === id ? null : id, confirm: null });
    const openConfirm = (c) => set({ overlay: 'confirm', confirm: c });

    const ov = {}; const op = { close };
    CFG.overlays.forEach((id) => { ov[keyOf(id)] = s.overlay === id ? 'true' : 'false'; op[keyOf(id)] = open(id); });
    op.cmd = open('cmd'); op.acct = open('acct'); op.nav = open('nav');

    // one branch per state: a gated node shows in the contexts its rule holds in
    const gateView = ['empty', 'error', 'undeclared'].indexOf(view) >= 0 ? view : 'loaded';
    const sampleLabels = {}; (CFG.variants ? CFG.variants.options : []).forEach((o) => { sampleLabels[o.key] = o.label; });
    const sample = CFG.variants ? (s.sample || fromLabel(sampleLabels, p.sample) || CFG.variants.options[0].key) : '';
    const ctxKey = gateView + '|' + (role === 'readonly' ? 'readonly' : 'admin') + (CFG.variants ? '|' + sample : '');
    const vis = {};
    CFG.gates.forEach((g) => { vis[g.id] = g.show.indexOf(ctxKey) >= 0 ? 'true' : 'false'; });
    (CFG.variants ? CFG.variants.options : []).forEach((o) => { vis['x_' + o.key] = sample === o.key ? 'true' : 'false'; });

    const c = {};
    CFG.coll.forEach((x) => {
      const isOpen = s.coll[x.id];
      c[x.id] = { s: isOpen ? 'open' : 'closed', e: isOpen ? 'true' : 'false', t: () => set({ coll: { ...s.coll, [x.id]: !isOpen } }) };
    });
    const tb = {};
    CFG.tabs.forEach((t) => {
      tb[t.id] = {};
      t.items.forEach((it) => { tb[t.id][keyOf(it)] = { a: s.tabs[t.id] === it ? 'true' : 'false', go: () => set({ tabs: { ...s.tabs, [t.id]: it } }) }; });
    });

    const bt = {};
    CFG.buttons.forEach((b, i) => {
      bt['b' + i] = () => {
        if (b.kind === 'confirm') openConfirm(b.confirm);
        else if (b.kind === 'toast') this.showToast(b.toast);
        else { close(); this.showToast(b.toast); }
      };
    });

    const g = {};
    CFG.grids.forEach((grid) => {
      const st = s.grids[grid.id];
      const { list, shown, start, paged } = this.rows(grid, st);
      const out = {
        onSearch: (e) => this.setGrid(grid.id, { q: e && e.target ? e.target.value : '', page: 0 }),
        noMatch: list.length === 0 && !!(st.q || '').trim(),
        noMatchText: String(grid.noMatch || '').replace('{query}', (st.q || '').trim()),
        range: list.length ? (start + 1) + '–' + Math.min(start + grid.pageSize, list.length) + ' of ' + list.length : '',
        prev: () => this.setGrid(grid.id, { page: Math.max(0, st.page - 1) }),
        next: () => this.setGrid(grid.id, { page: st.page + 1 }),
        prevDis: !paged || st.page === 0,
        nextDis: !paged || start + grid.pageSize >= list.length,
      };
      // the View menu: which columns show, and its Hide fields checkboxes
      const hide = st.hide || {};
      out.viewIs = st.menu === 'view';
      out.viewOpen = st.menu === 'view' ? 'true' : 'false';
      out.viewToggle = () => this.setGrid(grid.id, { menu: st.menu === 'view' ? null : 'view' });
      out.fields = [];
      grid.cols.forEach((col, i) => {
        if (col.kind === 'actions') return;
        out['v' + i] = hide[i] ? 'hidden' : 'shown';
        out.fields.push({ label: col.label, checked: hide[i] ? 'false' : 'true', toggle: () => this.setGrid(grid.id, { hide: { ...hide, [i]: !hide[i] } }) });
      });
      grid.cols.forEach((col, i) => {
        const dir = st.sort === i ? st.dir : 'none';
        out['s' + i] = {
          dir,
          aria: dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none',
          go: () => this.setGrid(grid.id, st.sort === i ? { dir: st.dir === 'asc' ? 'desc' : 'asc' } : { sort: i, dir: 'asc' }),
        };
      });
      out.rows = shown.map((row) => {
        const r = { href: grid.rowClick && grid.rowClick.kind === 'link' ? grid.rowClick.href : '#' };
        row.cells.forEach((cell, i) => { r['c' + i] = cell; r['t' + i] = (row.tones || [])[i] || 'neutral'; r['k' + i] = (row.classes || [])[i] || ''; });
        if (grid.rowClick && grid.rowClick.kind === 'sheet') {
          const sheet = grid.rowClick.sheet;
          r.open = () => set({ overlay: sheet, sheetRow: row.r, confirm: null });
        }
        grid.cols.forEach((col, i) => {
          if (col.kind !== 'actions') return;
          const acts = (col.actions || []).filter((a) => (write || !a.write) && (!a.when || String(row.raw[a.when.field]) === String(a.when.eq)));
          const menuId = grid.id + ':' + row.r + ':' + i;
          r['hasA' + i] = acts.length > 0;
          r['m' + i + 'is'] = st.menu === menuId;
          r['m' + i + 'open'] = st.menu === menuId ? 'true' : 'false';
          r['m' + i] = () => this.setGrid(grid.id, { menu: st.menu === menuId ? null : menuId });
          r['a' + i] = acts.map((a) => ({
            label: a.label,
            variant: a.destructive ? 'destructive' : 'default',
            isLink: a.kind === 'link',
            isButton: a.kind !== 'link',
            href: a.href || '#',
            run: () => {
              this.setGrid(grid.id, { menu: null });
              if (a.kind === 'confirm') openConfirm(a.confirm);
              else if (a.kind === 'toast') this.showToast(a.toast);
            },
          }));
        });
        return r;
      });
      g[grid.id] = out;
    });

    const sheet = CFG.sheets[s.overlay] || CFG.sheets[Object.keys(CFG.sheets)[0]] || { titles: [''], fields: [[]] };
    const total = sheet.titles.length;
    const row = Math.min(s.sheetRow, total - 1);
    const sh = {
      title: sheet.titles[row],
      copy: () => this.showToast('Link copied'),
      position: (row + 1) + ' of ' + total,
      prev: () => set({ sheetRow: Math.max(0, s.sheetRow - 1) }),
      next: () => set({ sheetRow: Math.min(total - 1, s.sheetRow + 1) }),
      prevDis: s.sheetRow === 0,
      nextDis: s.sheetRow >= total - 1,
      save: () => { close(); this.showToast('Saved'); },
    };
    (sheet.fields[row] || []).forEach((v, i) => { sh['f' + i] = v; });
    Object.keys(CFG.sheets).forEach((id) => { (CFG.sheets[id].fields[0] || []).forEach((_, i) => { if (sh['f' + i] === undefined) sh['f' + i] = ''; }); });

    const q = (s.cmdQ || '').trim().toLowerCase();
    const items = CFG.cmd.filter((x) => !q || x.title.toLowerCase().includes(q));
    const cmd = { q: s.cmdQ, onQuery: (e) => set({ cmdQ: e && e.target ? e.target.value : '' }), items, hasPages: items.length > 0, none: items.length === 0 };

    const cf = s.confirm || { title: '', message: '', confirmLabel: '', cancelLabel: '' };
    const confirmVals = {
      open: s.overlay === 'confirm' ? 'true' : 'false',
      title: cf.title, message: cf.message, confirmLabel: cf.confirmLabel, cancelLabel: cf.cancelLabel,
      variant: cf.destructive ? 'destructive' : 'default',
      hasInput: !!cf.inputLabel, inputLabel: cf.inputLabel || '',
      cancel: close,
      ok: () => { close(); this.showToast(cf.toast); },
    };

    const toggleTheme = () => set({ theme: theme === 'dark' ? 'light' : 'dark' });
    const bar = { open: s.bar ? 'true' : 'false', toggle: () => set({ bar: !s.bar }), retry: () => set({ view: CFG.views[0], overlay: null }) };
    CFG.views.forEach((v) => { bar['p_' + v] = view === v ? 'true' : 'false'; bar['s_' + v] = () => set({ view: v, overlay: null }); });
    ['light', 'dark'].forEach((v) => { bar['p_' + v] = theme === v ? 'true' : 'false'; bar['s_' + v] = () => set({ theme: v }); });
    ['admin', 'readonly', 'member', 'viewer'].forEach((v) => { bar['p_' + v] = role === v ? 'true' : 'false'; bar['s_' + v] = () => set({ role: v, overlay: null }); });
    (CFG.variants ? CFG.variants.options : []).forEach((o) => { bar['p_v_' + o.key] = sample === o.key ? 'true' : 'false'; bar['s_v_' + o.key] = () => set({ sample: o.key, overlay: null }); });

    const rootClass = [
      'proto-root', theme === 'dark' ? 'dark' : '', 'pv-' + view, 'pr-' + role,
      s.overlay ? 'po-any po-' + keyOf(s.overlay) : '', s.toast ? 'pt-on' : '', s.bar ? 'pb-open' : '',
      CFG.flags.pl ? 'pl-page' : '', CFG.flags.pe ? 'pe-page' : '', CFG.flags.px ? 'px-page' : '',
    ].filter(Boolean).join(' ');

    return {
      rootClass, ov, op, c, tb, bt, g, sh, cmd, vis, cf: confirmVals, bar, toast: s.toast,
      ui: { copied: () => this.showToast('Copied') },
      th: {
        toggle: toggleTheme, toggleClose: () => set({ theme: theme === 'dark' ? 'light' : 'dark', overlay: null }),
        // the account menu's theme items; System follows the light theme here
        light: () => set({ theme: 'light', overlay: null }), dark: () => set({ theme: 'dark', overlay: null }), system: () => set({ theme: 'light', overlay: null }),
      },
      sb: {
        state: s.sidebar ? 'expanded' : 'collapsed',
        collapsible: s.sidebar ? '' : 'icon',
        e: s.sidebar ? 'true' : 'false',
        toggle: () => set({ sidebar: !s.sidebar }),
      },
    };
  }
}`
}
