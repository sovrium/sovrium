// Shared helpers for the template design canvas generator: icons, escaping, and the stylesheets of
// the canvas and of a template frame. The frame stylesheet is painted from the shadcn/ui
// variables, so a frame paints whatever the ENGINE would emit for the template's fragment.

const P = {
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  box: '<rect x="4" y="4" width="16" height="16" rx="2"/>',
  home: '<path d="M4 11l8-7 8 7v9H4z"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  layers: '<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4M4 16l8 4 8-4"/>',
  book: '<path d="M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h9"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/>',
}

export const ic = (name, size = 16, extra = '') =>
  `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${P[name] ?? P.box}</svg>`

export const esc = (s) =>
  String(s).replace(/&(?![a-z#0-9]+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const code = (s) =>
  esc(s).replace(/`([^`]+)`/g, '<code style="font-family:\'Geist Mono\',monospace;font-size:.92em">$1</code>')

// The product serves its two faces self-hosted, as variable fonts named `Geist Variable`
// and `Geist Mono Variable` — the first entry of every family stack the fragments declare.
// Declaring them here with relative URLs lets a board rasterise the same outlines as the live app
// when the two woff2 files sit beside it (the parity harness's `export-board-fonts.ts` writes them
// into a scratch copy; they are never committed under `project/`). Where they are absent — the
// published artifact — the rule fails over silently to the static Google cut linked below.
export const FONTS =
  `<style>@font-face{font-family:'Geist Variable';src:url('geist-var.woff2') format('woff2');font-weight:100 900;font-style:normal;font-display:swap}@font-face{font-family:'Geist Mono Variable';src:url('geist-mono-var.woff2') format('woff2');font-weight:100 900;font-style:normal;font-display:swap}</style>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&amp;family=Geist+Mono:wght@400;500&amp;display=swap">`

// ─── The canvas's own chrome (board headers, annotations) ───────────────
// Achromatic house language, deliberately NOT the template's tokens: the board header must read
// the same on every page so the template frames are what differs.
export const BOARD_CSS = `
body{margin:0;background:#e9e9e7;font-family:'Geist',ui-sans-serif,system-ui,sans-serif;color:#131313}
*{box-sizing:border-box}
.root{background:#f2f2f0;display:flex;flex-direction:column;gap:40px;padding:48px;overflow:hidden}
.bh{display:flex;flex-direction:column;gap:10px;max-width:1280px}
.bh-o{font:500 12.5px 'Geist Mono',monospace;color:#5c5c5c}
.bh-t{margin:0;font:600 40px/1.08 'Geist',sans-serif;letter-spacing:-.02em;color:#131313}
.bh-p{margin:0;font:16px/1.55 'Geist',sans-serif;color:#454545;max-width:980px}
.kits{display:flex;flex-wrap:wrap;gap:6px}
.kit{font:500 12px 'Geist Mono',monospace;color:#3d3d3d;border:1px solid #cfcfcf;border-radius:4px;padding:2px 7px;background:#fafafa}
.qs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;max-width:1280px}
.q{background:#fafafa;border:1px solid #d6d6d6;border-radius:8px;padding:14px 16px;display:flex;flex-direction:column;gap:6px}
.q-n{font:500 12px 'Geist Mono',monospace;color:#5c5c5c}
.q-t{font:600 15px/1.35 'Geist',sans-serif;color:#131313}
.q-o{font:14px/1.5 'Geist',sans-serif;color:#3d3d3d}
.fl{display:flex;flex-direction:column;gap:10px}
.fl-l{font:500 12.5px 'Geist Mono',monospace;color:#5c5c5c}
.prop{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border:1px dashed #8a5a00;border-radius:4px;background:#fff7e6;color:#6b4500;font:500 11.5px 'Geist Mono',monospace;white-space:nowrap}
`

// ─── The template frame stylesheet, painted from the shadcn/ui variables ─
// `.f` is one screen. Every colour below is a shadcn variable (`--primary`, `--muted`…) or a
// Sovrium extension under its design key (`--success`); tokens.mjs writes the values for the
// light and dark schemes from the exported design system. Density = the compact ladder step.
export const APP_CSS = `
.f{container:f / inline-size;position:relative;overflow:hidden;background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:var(--t-body);line-height:1.5;border:1px solid rgba(0,0,0,.12);font-variant-numeric:tabular-nums}
.f.dark{color-scheme:dark}
.f *{box-sizing:border-box}
.f a{color:inherit;text-decoration:none}
.f h1,.f h2,.f h3,.f p{margin:0}
.fd{width:1280px}.fm{width:390px}
.mono{font-family:var(--font-mono)}
.ic{flex:none;display:block}
.shell{display:flex;height:100%}
.sb{width:232px;flex:none;background:var(--muted);border-right:1px solid var(--border);display:flex;flex-direction:column;gap:2px;padding:12px 10px}
.sb-n{display:flex;flex-direction:column;gap:2px;min-height:0;overflow:hidden}
.mrow{flex:none;height:38px;display:flex;align-items:flex-start}.mrow .mbtn{margin-top:2px;height:36px;display:inline-flex;align-items:center;gap:8px;padding:0 8px;border:1px solid var(--border);border-radius:8px;background:transparent;font:14px/22px var(--font-sans);color:var(--foreground)}.mrow .mbtn .ic{color:var(--muted-foreground)}
.sb-app{display:flex;align-items:center;gap:10px;height:36px;padding:0 8px;margin-bottom:10px;font:600 12px/18px var(--font-sans);color:var(--foreground)}
.mark{width:24px;height:24px;border-radius:var(--r-sm);background:var(--primary);color:var(--primary-foreground);display:inline-flex;align-items:center;justify-content:center;flex:none}
.sb a{display:flex;align-items:center;gap:10px;height:32px;padding:0 10px;border-radius:var(--r-md);font-size:13.5px;color:var(--muted-foreground)}
.sb a .ic{color:var(--foreground-subtle)}
.sb a.on{background:var(--primary-subtle);color:var(--primary-subtle-foreground);font-weight:500}
.sb a.on .ic{color:var(--primary-subtle-foreground)}
.sb .grp{font:500 10.5px var(--font-mono);letter-spacing:.04em;text-transform:uppercase;color:var(--foreground-subtle);padding:14px 10px 6px}
.sb .cnt{margin-left:auto;display:inline-flex;align-items:center;height:18px;font:400 11.5px/14px var(--font-mono);color:var(--foreground-subtle)}.sb a.on .cnt{font-weight:500}.cpill .sb .cnt{padding:2px 8px;border-radius:9999px;background:var(--muted);font:400 11px/14px var(--font-sans)}.cpill .sb a.on .cnt{font-weight:500}
.sb-foot{margin-top:auto;display:flex;align-items:center;justify-content:flex-end;gap:10px;padding:10px 8px;border-top:1px solid var(--border);font-size:13px;color:var(--muted-foreground)}.sbo{display:inline-flex;align-items:center;height:28px;padding:6px 8px;border:1px solid transparent;border-radius:4px;background:transparent;font:500 11px/16px var(--font-sans);color:var(--muted-foreground);box-shadow:0 4px 12px rgba(24,22,48,.08)}
.main{flex:1 1 0;min-width:0;display:flex;flex-direction:column}
.bar{height:48px;flex:none;display:flex;align-items:center;gap:12px;padding:0 20px;border-bottom:1px solid var(--border);background:var(--background)}
.bar-t{font-size:15px;font-weight:600;color:var(--foreground)}
.bar-c{font:400 11px/16px var(--font-mono);color:var(--muted-foreground)}
.bar .btn,.mbar .btn{height:28px;padding:0 12px;font:500 13px/19.5px var(--font-sans);box-shadow:var(--sh-md)}
.body{padding:16px 20px 20px;display:flex;flex-direction:column;gap:16px;flex:1 1 auto;min-height:0}
.row{display:flex;align-items:center;gap:8px}.grow{flex:1 1 0;min-width:0}.col{display:flex;flex-direction:column;gap:8px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--d-button-h);padding:0 11px;border-radius:4px;font:500 13px/1 var(--font-sans);border:1px solid transparent;white-space:nowrap;cursor:pointer}
.btn-p{background:var(--primary);color:var(--primary-foreground)!important}
.btn-s{background:var(--card);color:var(--foreground);border-color:var(--border)}
.btn-g{background:transparent;color:var(--muted-foreground)}
.btn-d{background:var(--destructive);color:var(--destructive-foreground,#fff)!important}
.ibtn{display:inline-flex;align-items:center;justify-content:center;width:var(--d-button-h);height:var(--d-button-h);border-radius:var(--r-md);border:0;background:transparent;color:var(--muted-foreground);cursor:pointer}
.inp{height:var(--d-control-h);display:flex;align-items:center;gap:8px;padding:0 10px;border:1px solid var(--border);border-radius:var(--r-md);background:var(--card);color:var(--foreground-subtle);font:13px var(--font-sans);width:100%}
.inp input{border:0;background:transparent;outline:0;font:inherit;color:var(--foreground);width:100%;min-width:0}
.inp input::placeholder{color:var(--foreground-subtle)}
.lbl{font-size:12px;line-height:19px;font-weight:500;color:var(--foreground)}
.seg{display:inline-flex;padding:2px;border-radius:var(--r-md);background:var(--muted);border:1px solid var(--border);gap:2px}
.seg span{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:calc(var(--r-md) - 2px);font-size:12.5px;color:var(--muted-foreground)}
.seg .on{background:var(--card);color:var(--foreground);font-weight:500;box-shadow:var(--sh-sm)}
.chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border:1px solid var(--border);border-radius:999px;font-size:12px;color:var(--muted-foreground);background:var(--card);white-space:nowrap}
.chip b{font-weight:500;color:var(--foreground)}
.badge{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 var(--d-gap,7px);border-radius:var(--r-sm);font:500 11px/14px var(--font-sans);border:1px solid var(--border);color:var(--muted-foreground);white-space:nowrap;background:var(--card)}
.badge.bf{background:var(--muted);border-color:transparent}.dot{width:6px;height:6px;border-radius:9px;flex:none;background:var(--foreground-subtle)}
.st-won{color:var(--success);border-color:color-mix(in oklch,var(--success) 35%,transparent)}.st-won .dot{background:var(--success)}
.st-lost{color:var(--destructive);border-color:color-mix(in oklch,var(--destructive) 35%,transparent)}.st-lost .dot{background:var(--destructive)}
.st-warn{color:var(--warning);border-color:color-mix(in oklch,var(--warning) 40%,transparent)}.st-warn .dot{background:var(--warning)}
.av{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:999px;background:var(--background-inset);color:var(--muted-foreground);font:500 10px/14px var(--font-sans);text-transform:uppercase;flex:none}
.av-l{width:40px;height:40px;font-size:13px}
.card{background:var(--card);border:1px solid var(--border);border-radius:var(--r-lg);box-shadow:var(--sh-sm)}
.muted{color:var(--muted-foreground)}.subtle{color:var(--foreground-subtle)}
.t-h1{font-size:var(--t-h1);line-height:1.2;font-weight:600;letter-spacing:-.01em}
.t-h2{font-size:var(--t-h2);line-height:1.3;font-weight:600}
.t-h3{font-size:var(--t-h3);line-height:1.35;font-weight:600}
.t-sm{font-size:var(--t-small)}.t-xs{font-size:var(--t-caption)}
.t-ov{font:500 var(--t-overline)/1.3 var(--font-mono);letter-spacing:.04em;text-transform:uppercase;color:var(--foreground-subtle)}
.num{font-family:var(--font-mono);font-size:12px;text-align:right;white-space:nowrap}
.tbl{width:100%;border-collapse:collapse;font-size:12px;line-height:18px}
.tbl th{font-weight:500;font-size:11px;line-height:16px;color:var(--muted-foreground);text-align:left;padding:7px 12px;border-bottom:1px solid var(--border);white-space:nowrap;background:var(--muted)}.tbl th .srt{margin-left:6px;color:var(--foreground-disabled,var(--foreground-subtle))}.tbl.lv th{background:transparent;padding:5px 8px 5.5px;border-bottom-color:var(--border,var(--border))}.tbl.lv td{padding:4px 8px}
.tbl td{padding:var(--d-row-y) 12px;height:var(--row-h,36px);border-bottom:1px solid var(--border);white-space:nowrap;color:var(--foreground)}
.rch{display:inline-flex;align-items:center;gap:6px;max-width:100%;height:22px;padding:2px 8px;border:1px solid var(--border);border-radius:9999px;background:var(--card);font:400 11px/16px var(--font-sans);color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.uch{padding-left:4px}.uci{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:9999px;background:var(--muted);font:500 10px/10px var(--font-sans);text-transform:uppercase;color:var(--muted-foreground);flex:none}
.tbl tr.sel td{background:var(--primary-subtle)}
.tbl tr.sel td:first-child{box-shadow:inset 2px 0 0 var(--primary)}
.tbl .r{text-align:right}
.tbl tfoot td{font-size:11px;color:var(--muted-foreground);background:var(--muted);border-bottom:0}
.frame-box{border:1px solid var(--border);border-radius:var(--r-lg);background:var(--card);overflow:hidden}
.tb-t{gap:6px;height:45px;padding:0 8px;border-bottom:1px solid var(--border)}.tb-b{height:28px;font:500 12px/18px var(--font-sans);padding:4px 10px;border-radius:4px}.tb-s{height:28px;width:208px;font-size:12px;padding:0 8px;border-radius:4px}
.tb-a{gap:6px;height:45px;padding:0 8px;font-size:12px;font-weight:500;color:var(--muted-foreground);background:var(--muted);border-bottom:1px solid var(--border)}.tb-p{gap:8px;height:37px;padding:0 8px;font-size:11px;color:var(--muted-foreground)}.tbl td.tb-e{height:66px;text-align:center;color:var(--muted-foreground);font-size:13px}
.kb{display:grid;gap:10px;align-items:stretch;padding:8px}
.kb-col{background:var(--muted);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px;min-width:0}
.kb-col.drop{}
.kb-h{display:flex;align-items:center;gap:6px;height:20px;padding:0;flex:none}.kb-h .kb-cv{display:inline-flex;align-items:center;gap:6px;padding:2px 4px;color:var(--muted-foreground)}.kb-h .kb-cv svg{width:8px;height:8px}
.kc.lc{padding:0;gap:0;border-radius:4px;box-shadow:none}.kb .av{background:var(--primary-subtle);color:var(--primary-subtle-foreground);text-transform:none}.kc.lc .kc-t{padding:8px 8px 0;white-space:normal!important;letter-spacing:-0.025em}.kc.lc .kc-m{padding:3px 8px 8px;font-size:11px;line-height:16px;color:var(--muted-foreground)}.kc.lc .kc-f{padding:6px 8px;font-size:11px;line-height:16px;color:var(--muted-foreground);flex-wrap:wrap;gap:6px;align-items:center;align-content:center}.kc.lc .kc-f>*{min-height:24px;display:inline-flex;align-items:center}
.kb-h b{font:500 10px/14.5455px var(--font-sans);text-transform:uppercase;letter-spacing:.025em;color:var(--muted-foreground)}
.kb-h .n{display:inline-flex;align-items:center;height:20px;padding:2px 7px;border:1px solid var(--border);border-radius:4px;font:500 11px/14px var(--font-sans);color:var(--muted-foreground)}
.kb-sum{margin-left:auto;font:500 12px var(--font-mono);color:var(--muted-foreground)}
.kc{background:var(--card);border:1px solid var(--border);border-radius:var(--r-md);padding:9px 10px;display:flex;flex-direction:column;gap:5px;box-shadow:var(--sh-sm);min-height:var(--kc-h,0)}
.kc.lift{box-shadow:var(--sh-lg);transform:rotate(-1.2deg);border-color:var(--primary)}
.kc-t{font-size:13px;font-weight:500;line-height:18px}
.kc-m{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted-foreground)}
.kc-v{font:500 13px var(--font-mono);color:var(--foreground)}
.kc-f{display:flex;align-items:center;gap:6px;padding-top:6px;border-top:1px solid var(--border);font-size:11.5px;color:var(--foreground-subtle)}
.kb-collapsed{background:var(--muted);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px}
.kpi{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.kpi>div{background:var(--card);border:1px solid var(--border);border-radius:var(--r-lg);padding:12px 14px;display:flex;flex-direction:column;gap:4px}
.kpi .v{font:600 30px/36px var(--font-mono);color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kpi .l{font-size:11px;line-height:16px;color:var(--muted-foreground)}
.kpi .d{font-size:11.5px;color:var(--foreground-subtle)}
.kpi>[data-kit=kpi]{min-height:82px}
[data-kit=filter-bar] .btn{font:500 12px/18px var(--font-sans);color:var(--muted-foreground)}
.drawer{position:absolute;top:0;right:0;bottom:0;width:440px;background:var(--popover);border-left:1px solid var(--border);box-shadow:var(--sh-lg);display:flex;flex-direction:column}
.lg .tbl td{height:auto;padding-top:0;padding-bottom:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}.lg .tbl tr.lg-g td{background:var(--background);padding:4px 8px;font:500 11px/16px var(--font-sans)}.lg .tbl tr.lg-n td{background:var(--background);font:500 12px/18px var(--font-sans);color:var(--muted-foreground);border-bottom:0}.lg .tbl tbody{border-bottom:1px solid var(--border)}.lg .tb-p{gap:8px}.lg .tbl tr.lg-f td{background:var(--muted);font:500 11px/16px var(--font-sans);color:var(--foreground);border-bottom:0}.lgc{display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;border:1px solid var(--border,var(--foreground-subtle));background:var(--card);color:var(--primary-foreground)}.lgc.on{background:var(--primary);border-color:var(--primary)}.lg .tbl tbody tr{height:36px}.lg .tbl td.ct{text-align:center}.lg .rch{color:var(--c,var(--foreground));border-color:var(--b,var(--border))}.lgs{color:var(--foreground);background:var(--card);border-color:var(--border);padding:0 8px}.lgc{width:16px;height:16px;border-radius:4px;border-color:var(--muted-foreground)}
.lgl{text-decoration:underline;vertical-align:middle}.lgb{display:inline-flex;align-items:center;border:1px solid transparent;border-radius:4px;font-family:var(--font-sans);font-weight:500;line-height:18px;cursor:pointer}
.lcg{border:1px solid var(--border);overflow:hidden}.lch{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-bottom:1px solid var(--muted)}.lch span{display:flex;align-items:center;justify-content:center;font:500 10px/14px var(--font-sans);color:var(--muted-foreground);border-right:1px solid var(--muted)}
.lcw{position:relative;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-bottom:1px solid var(--muted)}.lcw:last-child{border-bottom:0}.lcd{border-right:1px solid var(--muted);padding:3px 4px;display:flex;flex-direction:column;align-items:flex-end}.lch span:last-child,.lcd:last-child{border-right:0}
.lcd .dn{font:400 10px/14px var(--font-sans);color:var(--muted-foreground);min-width:12px;text-align:right}.lcd.out .dn{color:var(--foreground-subtle)}.lcd.today{background:var(--muted)}.lcd.today .dn{background:var(--primary);color:var(--primary-foreground);border-radius:9999px;min-width:16px;height:16px;line-height:16px;text-align:center}
.lce{position:absolute;box-sizing:border-box;display:flex;align-items:center;gap:4px;padding:1px 4px;border:1px solid transparent;font:400 10px/14px var(--font-sans);white-space:nowrap;overflow:hidden}.lce .lct{overflow:hidden;text-overflow:ellipsis}.lce.dt{background:var(--card)}.dnm .lcd .dn{font-family:var(--font-mono)}.dwm .lch span{font-family:var(--font-mono)}.lce .lcti{flex:none;overflow:hidden;white-space:nowrap}.lce .evd{flex:none;width:8px;height:8px;border:4px solid;border-radius:4px;box-sizing:border-box}
.ldr{width:512px;padding:24px;background:var(--card);display:block}.ldr-b{display:flex;flex-direction:column;gap:16px;overflow:hidden;max-height:100%}
.ldr h2{font:600 18px/28px var(--font-sans);color:var(--foreground)}.ldr-dl{display:flex;flex-direction:column;gap:16px;margin:0}.ldr-dl>div{display:flex;flex-direction:column;gap:4px}
.ldr-dl dt{font:400 14px/22px var(--font-sans);color:var(--muted-foreground)}.ldr-dl dd{margin:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px;min-height:22px;font:400 14px/22px var(--font-sans);color:var(--foreground)}
.ldr-bd{height:20px}.ldr-dot{width:6px;height:6px;border-radius:9999px;flex:none}.ldr-a{color:var(--primary)!important;text-decoration:underline!important}
.ldr-s{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding-top:16px;border-top:1px solid var(--border)}.ldr-s h3{font:600 14px/22px var(--font-sans);color:var(--foreground);align-self:stretch}
.ldr-s table{width:100%;border-collapse:collapse;font:400 12px/18px var(--font-sans);color:var(--foreground);table-layout:fixed}.ldr-s th{text-align:left;padding:4px 8px 4px 0;font-weight:500;color:var(--muted-foreground)}.ldr-s td{padding:4px 8px 4px 0;vertical-align:middle}
.ldr-nb{height:18px;padding:0;border:0;background:transparent;font:500 12px/18px var(--font-sans);color:var(--primary);cursor:pointer}
.ldr-ac{display:flex;gap:8px;padding-top:16px;border-top:1px solid var(--border)}.ldr-ab{height:36px;padding:6px 12px;border:1px solid var(--border);border-radius:4px;background:var(--card);font:400 14px/22px var(--font-sans);color:var(--foreground)}
.ldr-x{position:absolute;top:17px;right:17px;width:12px;height:24px;padding:0;border:0;background:transparent;font:400 16px/24px var(--font-sans);color:var(--foreground-subtle)}
.dl{display:grid;grid-template-columns:120px minmax(0,1fr);gap:0;font-size:13px}
.dl>div{padding:7px 0;border-bottom:1px solid var(--border)}
.dl .k{color:var(--muted-foreground)}
.cal-tb{height:28px;flex:none;gap:8px}.cal-nav{display:inline-flex;height:28px;border:1px solid var(--border);border-radius:var(--r-sm);overflow:hidden}.cal-nav button,.cal-vw button{height:26px;padding:0 10px;border:0;background:transparent;font:400 12px/12px var(--font-sans);color:var(--muted-foreground);cursor:pointer}.cal-today{height:28px;padding:0 10px;font:500 12px/18px var(--font-sans)}.cal-ti{font-size:14px;font-weight:600;line-height:22px;color:var(--foreground);text-align:center}.cal-vw{display:inline-flex;height:28px;border:1px solid var(--border);border-radius:var(--r-sm);overflow:hidden}.cal-vw .on{background:var(--primary);color:var(--primary-foreground);font-weight:400}.cal-vw button+button{border-left:1px solid var(--border)}
.cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border:1px solid var(--border)}
.cal>div{border-right:1px solid var(--muted);border-bottom:1px solid var(--muted);min-height:var(--cal-h,92px);padding:3px 2px;display:flex;flex-direction:column;gap:2px;min-width:0}
.cal .dh{min-height:0;height:33px;padding:4px 0;align-items:center;justify-content:center;font:500 10px/14px var(--font-sans);color:var(--muted-foreground);background:transparent}
.cal .dn{font:400 10px/14px var(--font-sans);color:var(--muted-foreground);align-self:flex-end;padding:0 2px;min-width:16px;text-align:center}
.cal .out .dn{color:var(--foreground-subtle)}
.cal .today{background:var(--muted)}.cal .today .dn{background:var(--primary);color:var(--primary-foreground);border-radius:999px;height:16px;line-height:16px;padding:0 3px}
.ev{display:block;font:400 10px/14px var(--font-sans);margin:0 2px;padding:1px 4px;border-radius:4px;background:#3788d8;border:1px solid #3788d8;color:#090909;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.ev .ic{display:none}
.ev.dt{display:flex;align-items:center;gap:4px;height:16px;margin-top:2px;background:var(--card);border-color:transparent;border-radius:8px;color:var(--foreground)}.ev .evd{flex:none;width:8px;height:8px;border:4px solid #3788d8;border-radius:4px;box-sizing:border-box}.ev.dt b{font-weight:700;overflow:hidden;text-overflow:ellipsis}.ev.done{}
.ev.late{}
.ev.due{}
.chat{display:flex;flex-direction:column;gap:14px}
.msg{max-width:560px;padding:10px 12px;border-radius:var(--r-lg);font-size:13.5px;line-height:1.55}
.msg.me{align-self:flex-end;background:var(--primary-subtle);color:var(--primary-subtle-foreground)}
.msg.ai{align-self:flex-start;background:var(--card);border:1px solid var(--border)}
.empty{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:10px;padding:56px 24px}
.empty .ei{width:44px;height:44px;border-radius:var(--r-lg);border:1px solid var(--border);background:var(--card);display:flex;align-items:center;justify-content:center;color:var(--muted-foreground)}
.tabbar{display:flex;gap:0;border-bottom:1px solid var(--border)}
.tabbar span{padding:8px 16px;font-size:13px;line-height:20px;font-weight:500;color:var(--muted-foreground);border-bottom:2px solid transparent;margin-bottom:0}.tabbar span:first-child{padding-left:0}
.tabbar .on{color:var(--primary);border-color:var(--primary);font-weight:500}
.mbar{flex:none;height:52px;display:flex;align-items:center;gap:10px;padding:0 12px;border-bottom:1px solid var(--border);background:var(--background)}
.mnav{position:absolute;left:0;right:0;bottom:0;height:60px;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-top:1px solid var(--border);background:var(--card)}
.mnav a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:11px;color:var(--muted-foreground)}
.mnav a.on{color:var(--primary)}
.fz,.fz *{box-sizing:border-box;min-width:0}.fz [data-select][data-label]::before{content:attr(data-label)}
.dn14 .dn a{font-size:14px}.f.dark .crumb .crs,.f.dark .crumb .crc{color:#d1d5dc}.crumb .crm{color:var(--muted-foreground)}
[data-fz=lift]{transform:rotate(-1.2deg);box-shadow:var(--sh-lg);border-color:var(--primary)!important;position:relative;z-index:2}
.arc{height:32px;padding:0 12px;border-radius:var(--r-md);font:500 12px/18px var(--font-sans)}
`

// ─── Part stylesheets, keyed by the class they style ───────────────────
// Injected by gen.mjs only into a board whose body carries that class. Colours stay on the shadcn
// variables.
export const PARTS_CSS = {
  '.doc': `.doc{display:flex;flex-direction:column;height:100%;min-height:100%}
.doc-h{height:56px;flex:none;display:flex;align-items:center;gap:16px;padding:0 24px;border-bottom:1px solid var(--border);background:var(--background)}
.doc-h .inp{width:280px;height:33px}
.doc-g{flex:1 1 auto;display:grid;grid-template-columns:248px minmax(0,1fr) 220px;min-height:0}
.doc-g.no-toc{grid-template-columns:248px minmax(0,1fr)}
.dn{border-right:1px solid var(--border);padding:20px 14px;display:flex;flex-direction:column;gap:2px;background:var(--background)}
.dn .t-ov{padding:14px 10px 6px}.dn .t-ov:first-child{padding-top:0}
.dn a{display:flex;align-items:center;gap:8px;min-height:30px;padding:4px 10px;border-radius:var(--r-md);font-size:13.5px;color:var(--muted-foreground)}
.dn a.on{background:var(--primary-subtle);color:var(--primary-subtle-foreground);font-weight:500}
.dn a.sub{padding-left:22px}
.dm{padding:32px 48px 40px;min-width:0;display:flex;flex-direction:column;gap:18px}
.dtoc{padding:32px 20px;margin-bottom:40px;display:flex;flex-direction:column;gap:2px;border-left:1px solid var(--border)}
.dtoc .t-ov{margin-bottom:12px;font:600 12px/18px var(--font-sans);letter-spacing:.04em;color:var(--foreground-subtle)}
.dtoc a{font-size:14px;line-height:22px;color:var(--muted-foreground);padding:0 0 0 12px;margin-bottom:8px;border-left:2px solid transparent;margin-left:-1px}
.dtoc a.d3{padding-left:24px}.dtoc a.on{color:var(--muted-foreground);font-weight:400}
.art{max-width:68ch;display:flex;flex-direction:column;gap:14px;color:var(--foreground)}
.art .crumb{display:flex;gap:6px;align-items:center;font-size:12px;line-height:18px;color:var(--muted-foreground)}.crumb .crl{font-weight:500;color:var(--foreground-subtle)}.crumb .crs,.crumb .crc{color:#364153}
.art h1{font-size:var(--t-h1);line-height:1.15;font-weight:600;letter-spacing:-.015em}
.art .ld{font-size:16px;line-height:1.6;color:var(--muted-foreground)}
.art .pr{display:flex;flex-direction:column;gap:12px;font-size:15px;line-height:1.7}
.art .pr h2{font-size:var(--t-h2);line-height:1.3;font-weight:600;margin-top:12px}
.art .pr h3{font-size:var(--t-h3);font-weight:600;margin-top:4px}
.art .pr ul,.art .pr ol{margin:0;padding-left:22px;display:flex;flex-direction:column;gap:4px}
.art .pr code{font:13px var(--font-mono);background:var(--background-inset);border-radius:var(--r-sm);padding:1px 5px}
.art .pr a{color:var(--primary-subtle-foreground);text-decoration:underline;text-underline-offset:3px}
.cbk{border-radius:var(--r-lg);overflow:hidden;background:#0d1117;border:1px solid #30363d}
.cbk-h{display:flex;align-items:center;gap:8px;height:34px;padding:0 12px;border-bottom:1px solid #30363d;font:12px var(--font-mono);color:#9da7b3}
.cbk-h .ibtn{width:26px;height:26px;color:#c9d1d9}
.cbk pre{margin:0;padding:12px 14px;font:13px/1.65 var(--font-mono);color:#e6edf3;white-space:pre;overflow:hidden}
.cbk.nh{position:relative}.cbk.nh pre{padding:14px 16px}.cbk.nh:not(.lt) pre{padding:11px 16px}.cbk-cp{position:absolute;top:6px;right:6px;width:26px;height:26px;color:var(--muted-foreground)}.cbk.lt{background:var(--muted);border-color:transparent}.cbk.lt pre{color:var(--foreground)}.cbk.lt .tk-c{color:var(--foreground-subtle)}.cbk.lt .tk-k,.cbk.lt .tk-f,.cbk.lt .tk-n,.cbk.lt .tk-s,.cbk.lt .tk-p,.cbk.lt .tk-v{color:var(--foreground)}
.cbar .cbk-h{height:34px}.cbar pre{padding:12px 14px;line-height:21.45px}
.cbk .tk-c{color:#8b949e}.cbk .tk-k{color:#ff7b72}.cbk .tk-s{color:#a5d6ff}.cbk .tk-f{color:#d2a8ff}.cbk .tk-n{color:#7ee787}.cbk .tk-p{color:#79c0ff}.cbk .tk-v{color:#a5d6ff}
.co{display:flex;gap:10px;padding:11px 14px;border-radius:var(--r-md);border:1px solid var(--border);border-left:3px solid var(--tn,var(--foreground-subtle));background:var(--muted);font-size:14px;line-height:1.6}
.co .co-t{font-weight:600;display:block}.co .ic{color:var(--tn,var(--muted-foreground));margin-top:3px}
.co.co-note{--tn:var(--primary);background:var(--primary-subtle)}.co.co-note .ic{color:var(--primary-subtle-foreground)}
.art-foot{font-size:12.5px;color:var(--muted-foreground)}
.art-meta{display:flex;align-items:center;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--muted-foreground);padding-top:6px}
.pn{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding-top:32px;border-top:1px solid var(--border)}
.pn a{border:1px solid var(--border);border-radius:var(--r-lg);padding:12px 16px;display:flex;flex-direction:column;justify-content:center;gap:4px;background:color-mix(in srgb,var(--card) 40%,transparent);min-height:70px}
.pn a span:first-child{font:500 12px/18px var(--font-sans);color:var(--foreground-subtle)}.pn a b{font:500 14px/22px var(--font-sans);color:var(--muted-foreground)}.pn .nx{text-align:right;grid-column:2}
.fm .pn{grid-template-columns:1fr}.fm .pn a{min-height:70px}.fm .pn .nx{grid-column:1}
.fm .doc-h{padding:0 10px;gap:8px;height:52px}.fm .dm{padding:18px 16px 24px}.fm .art .pr{font-size:15px}
.doc-otp{display:flex;align-items:center;gap:8px;padding:10px 12px;border:1px solid var(--border);border-radius:var(--r-md);font-size:13px;color:var(--muted-foreground);background:var(--muted)}`,
  '.hw': `.hw{height:100%;display:flex;align-items:center;justify-content:center;padding:40px}
.hw-c{max-width:600px;width:100%;display:flex;flex-direction:column;gap:18px}
.hw-c h1{font-size:40px;line-height:1.1;font-weight:600;letter-spacing:-.02em}
.hw-c p{font-size:17px;line-height:1.6;color:var(--muted-foreground)}
.hw-l{display:flex;flex-direction:column;border:1px solid var(--border);border-radius:var(--r-lg);overflow:hidden;background:var(--card)}
.hw-l a{display:flex;align-items:center;gap:12px;padding:14px 16px;border-bottom:1px solid var(--border);font-size:15px}
.hw-l a:last-child{border-bottom:0}.hw-l a .ic{color:var(--muted-foreground)}.hw-l a.pri{color:var(--foreground);font-weight:500;box-shadow:inset 3px 0 0 var(--primary)}.hw-l a.pri .ic{color:var(--primary)}
.hw-s{display:inline-flex;align-items:center;gap:8px;font:500 12.5px var(--font-mono);color:var(--muted-foreground)}
.hw-d{width:8px;height:8px;border-radius:9px;background:var(--foreground-subtle)}
.fm .hw{padding:24px 18px;align-items:flex-start}.fm .hw-c h1{font-size:30px}`,
}
