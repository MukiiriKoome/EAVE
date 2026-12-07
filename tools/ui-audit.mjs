// tools/ui-audit.mjs
// Text-only UI audit for Eave. No screenshots, no eyes needed.
// Usage:  node tools/ui-audit.mjs <label> [--cdp]
// Env:    EAVE_SETTINGS_SELECTOR="..."   css selector of the button that opens Settings
//         EAVE_CDP_URL="http://localhost:9222"

import { _electron as electron, chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const rawArgs = process.argv.slice(2);
const useCdp = rawArgs.includes('--cdp');
const label = rawArgs.find((a) => !a.startsWith('--')) || 'run';
const outDir = path.resolve('docs/ui-audit');
fs.mkdirSync(outDir, { recursive: true });

function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

const SETTINGS_STEP = process.env.EAVE_SETTINGS_SELECTOR
  ? { selector: process.env.EAVE_SETTINGS_SELECTOR }
  : { role: /settings|preferences|customi[sz]e/i };

const careerPages = ['CV Studio', 'Interview prep', 'Career memory', 'Backup & sync'];
const settingsPages = ['General', 'Appearance', 'AI providers', 'Conversation modes', 'Audio', 'Speech recognition', 'Profile', 'Session context', 'Saved context', 'Assistant behaviour', 'Privacy', 'Keyboard shortcuts', 'How Eave works'];

// Edit selectors here if navigation fails. "open" screens test menus and popovers.
const SCREENS = [
  { name: 'session', steps: [] },
  { name: 'mode-menu', steps: [], open: { selector: 'button[aria-label^="Conversation mode"]' } },
  { name: 'setup-popover', steps: [], open: { selector: 'button:has-text("AI not configured"), button:has-text("Ready"), button:has-text("Setup")' } },
  ...careerPages.map((p) => ({ name: `career-${slug(p)}`, steps: [{ selector: '[role="tab"]:has-text("Career")' }, { text: p }] })),
  ...settingsPages.map((p) => ({ name: `settings-${slug(p)}`, steps: [SETTINGS_STEP, { selector: `aside button:has-text("${p}"), nav button:has-text("${p}")` }] })),
];
const SIZES = [[1280, 800], [800, 600]]; // checks both full desktop and compact 800x600 viewport

async function runStep(page, step) {
  let loc;
  if (step.selector) loc = page.locator(step.selector).first();
  else if (step.role) loc = page.getByRole('button', { name: step.role }).first();
  else loc = page.getByText(step.text, { exact: typeof step.text === 'string' }).first();
  await loc.click({ timeout: 2500 });
  await page.waitForTimeout(250);
}

async function reset(page) {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape').catch(() => {});
    const back = page.locator('[role="tab"]:has-text("Live"), button:has-text("Live")').first();
    if (await back.isVisible().catch(() => false)) {
      await back.click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(150);
    }
  }
}

const headerRects = (page) => page.evaluate(() =>
  [...document.querySelectorAll('button,[role="button"]')].map((b) => {
    const r = b.getBoundingClientRect();
    return { key: ((b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 30)) || 'icon', x: r.x, y: r.y, w: r.width, h: r.height };
  }).filter((r) => r.y < 70 && r.w > 0));

function compareShift(a, b) {
  const out = [];
  for (const x of a) {
    const y = b.find((z) => z.key === x.key && Math.abs(z.y - x.y) < 2);
    if (y && Math.abs(y.x - x.x) > 1) out.push({ rule: 'layout-shift-on-open', el: `"${x.key}"`, detail: `moved ${Math.round(y.x - x.x)}px horizontally` });
  }
  return out;
}

const menuBounds = (page) => page.evaluate(() => {
  const out = [];
  document.querySelectorAll('[role="menu"],[role="listbox"],[role="dialog"],[data-radix-popper-content-wrapper],[class*="popover" i],[class*="dropdown" i]').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    if (r.bottom > innerHeight - 8 || r.top < 8 || r.right > innerWidth - 8) {
      const cls = typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : '';
      out.push({ rule: 'menu-outside-viewport', el: el.tagName.toLowerCase() + cls, detail: `top ${Math.round(r.top)}, bottom ${Math.round(r.bottom)}, window height ${innerHeight}` });
    }
  });
  return out;
});

// Runs inside the page. Must be self-contained.
const measure = () => {
  const V = [];
  const px = (v) => parseFloat(v) || 0;
  const desc = (el) => {
    const t = ((el.getAttribute && el.getAttribute('aria-label')) || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return `${el.tagName.toLowerCase()}${cls}${t ? ` "${t}"` : ''}`;
  };
  const counts = {};
  const add = (rule, el, detail) => {
    counts[rule] = (counts[rule] || 0) + 1;
    if (counts[rule] <= 25) V.push({ rule, el: desc(el), detail });
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const parse = (c) => {
    const m = c && c.match(/rgba?\(([^)]+)\)/); if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const over = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
  const effBg = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    let bg = [255, 255, 255];
    for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
    return bg;
  };
  const hsl = ([r, g, b]) => {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) { h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
    const l = (mx + mn) / 2; const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    return [h, s, l];
  };
  const bordered = (cs) => ['Top', 'Right', 'Bottom', 'Left'].some((s) =>
    px(cs['border' + s + 'Width']) >= 1 && cs['border' + s + 'Style'] !== 'none' && ((parse(cs['border' + s + 'Color']) || [0, 0, 0, 0])[3] > 0.02));

  const all = [...document.body.querySelectorAll('*')].slice(0, 4000).filter(visible);
  const metrics = {};

  // Shell scrolling
  const de = document.documentElement;
  if (de.scrollHeight > innerHeight + 1 || de.scrollWidth > innerWidth + 1) add('shell-scrolls', document.body, `document ${de.scrollWidth}x${de.scrollHeight} vs window ${innerWidth}x${innerHeight}`);

  // Buttons
  const buttons = all.filter((e) => e.matches('button,[role="button"]'));
  const heights = new Set(); const radii = new Set();
  const ctx = document.createElement('canvas').getContext('2d');
  for (const b of buttons) {
    const cs = getComputedStyle(b); const r = b.getBoundingClientRect();
    const text = (b.textContent || '').trim();
    heights.add(Math.round(r.height)); radii.add(Math.round(px(cs.borderTopLeftRadius)));
    if (text) {
      const insetL = px(cs.paddingLeft) + px(cs.borderLeftWidth), insetR = px(cs.paddingRight) + px(cs.borderRightWidth);
      if (insetL < 12 || insetR < 12) add('button-padding', b, `inset left ${insetL}px, right ${insetR}px (need >= 12)`);
      const icon = b.querySelector('svg,img');
      if (icon) {
        const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
        const tn = walker.nextNode();
        if (tn) {
          const rg = document.createRange(); rg.selectNodeContents(tn);
          const tr = rg.getBoundingClientRect(); const ir = icon.getBoundingClientRect();
          const gap = tr.left >= ir.right ? tr.left - ir.right : ir.left - tr.right;
          if (gap < 6) add('icon-label-gap', b, `gap ${Math.round(gap)}px (need >= 6)`);
        }
      }
      const words = text.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
      if (words.length >= 3 && words.slice(1).filter((w) => /^[A-Z][a-z]/.test(w)).length >= 2) add('title-case-label', b, 'use sentence case');
      if (/spark|wand|magic/i.test(b.innerHTML.slice(0, 600))) add('sparkle-icon', b, 'AI sparkle glyph on a button');
    } else if (!b.getAttribute('aria-label') && !b.getAttribute('title') && !b.getAttribute('aria-labelledby')) {
      add('icon-button-unlabeled', b, 'no aria-label or title');
    }
    const p = b.parentElement;
    if (p) {
      const pr = p.getBoundingClientRect(); const ov = getComputedStyle(p).overflowX;
      if ((r.right > pr.right + 1 || r.left < pr.left - 1) && ov === 'visible') add('child-overflows-parent', b, `button ${Math.round(r.left)}-${Math.round(r.right)} vs parent ${Math.round(pr.left)}-${Math.round(pr.right)}`);
    }
    if (r.right > innerWidth + 1) add('outside-window', b, `right edge ${Math.round(r.right)} > ${innerWidth}`);
  }
  metrics.buttons = buttons.length; metrics.buttonHeights = [...heights].sort((a, b) => a - b);
  if (heights.size > 3) add('button-height-variance', document.body, `distinct heights: ${[...heights].join(', ')}`);

  // Inputs
  const inputs = all.filter((e) => e.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]),select,textarea'));
  for (const i of inputs) {
    const cs = getComputedStyle(i); const r = i.getBoundingClientRect(); const rad = px(cs.borderTopLeftRadius);
    radii.add(Math.round(rad));
    if (rad >= r.height / 2 - 1 && r.height < 80 && i.tagName !== 'TEXTAREA') add('input-pill', i, `radius ${Math.round(rad)} on height ${Math.round(r.height)}`);
    if (i.tagName === 'TEXTAREA' && r.height < 96) add('textarea-too-short', i, `${Math.round(r.height)}px tall (need >= 96)`);
    if (i.placeholder && !i.value) {
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const w = ctx.measureText(i.placeholder).width; const avail = i.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
      if (i.tagName !== 'TEXTAREA' && w > avail + 1) add('placeholder-truncated', i, `"${i.placeholder.slice(0, 40)}" needs ${Math.round(w)}px, has ${Math.round(avail)}px`);
    }
    if (i.tagName !== 'SELECT' && !(i.labels && i.labels.length)) add('input-no-visible-label', i, 'no <label>; placeholder is acting as label');
    const p = i.parentElement;
    if (p) {
      const pr = p.getBoundingClientRect();
      if ((r.right > pr.right + 1 || r.left < pr.left - 1) && getComputedStyle(p).overflowX === 'visible') add('child-overflows-parent', i, 'input wider than its container');
    }
  }
  metrics.radii = [...radii].sort((a, b) => a - b);
  if (radii.size > 4) add('radius-sprawl', document.body, `distinct radii on controls: ${[...radii].join(', ')} (target: 6, 8, 12)`);

  // Keycaps
  all.filter((e) => e.tagName === 'KBD').forEach((k) => {
    const cs = getComputedStyle(k);
    if (px(cs.paddingRight) < 4 || px(cs.paddingLeft) < 4 || k.scrollWidth > k.clientWidth + 1) add('keycap-padding', k, `padding ${cs.paddingLeft}/${cs.paddingRight}`);
  });

  // Text: clipping, typography, contrast
  const textEls = all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  const sizes = {}; const weights = new Set(); const contrast = [];
  for (const e of textEls) {
    const cs = getComputedStyle(e); const size = px(cs.fontSize); const wt = Number(cs.fontWeight) || 400;
    sizes[Math.round(size)] = (sizes[Math.round(size)] || 0) + 1; weights.add(wt);
    if (['hidden', 'clip'].includes(cs.overflowX) && cs.textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 1 && !e.matches('input,textarea,select,.sr-only,.visually-hidden')) add('text-clipped', e, `content ${e.scrollWidth}px in ${e.clientWidth}px box`);
    if (cs.textTransform === 'uppercase' && px(cs.letterSpacing) > 0.3) add('tracked-uppercase', e, 'uppercase with letter-spacing');
    const isHeading = /^H[1-6]$/.test(e.tagName) || e.getAttribute('role') === 'heading';
    if (size > 16 && !isHeading && e.matches('p,span,div,li,label,button,a')) add('body-text-large', e, `${size}px (target body 14, max 15)`);
    if (!e.closest('[disabled],[aria-disabled="true"]')) {
      const fg = parse(cs.color); if (fg) {
        const bg = effBg(e); const f = over(fg, bg);
        const l1 = lum(f), l2 = lum(bg); const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        const large = size >= 24 || (size >= 18.66 && wt >= 700); const need = large ? 3 : 4.5;
        if (ratio < need) contrast.push({ e, ratio, size, need });
      }
    }
  }
  contrast.sort((a, b) => a.ratio - b.ratio).slice(0, 25).forEach((c) => add('low-contrast', c.e, `${c.ratio.toFixed(2)}:1 at ${c.size}px (need ${c.need}:1)`));
  metrics.fontSizes = sizes; metrics.fontWeights = [...weights].sort();
  if (weights.size <= 1) add('uniform-weight', document.body, `only weight ${[...weights][0]} used; headings and labels need hierarchy`);
  const title = textEls.find((e) => px(getComputedStyle(e).fontSize) >= 24);
  metrics.titleLeft = title ? Math.round(title.getBoundingClientRect().left) : null;

  // Borders, nested cards, violet accent, sparkle svgs
  const boxy = all.filter((e) => e.matches('div,section,article,li,button,input,select,textarea,label,span') && e.getBoundingClientRect().width > 20);
  let b = 0;
  for (const e of boxy) {
    const cs = getComputedStyle(e);
    if (!bordered(cs)) continue;
    b++;
    const r = e.getBoundingClientRect();
    if (px(cs.borderTopLeftRadius) >= 8 && r.width > 120 && r.height > 48) {
      let n = e.parentElement; let depth = 0;
      while (n && depth < 4) {
        const pcs = getComputedStyle(n); const pr = n.getBoundingClientRect();
        if (bordered(pcs) && px(pcs.borderTopLeftRadius) >= 8 && pr.width > 120) { add('card-in-card', e, 'bordered card inside bordered card'); break; }
        n = n.parentElement; depth++;
      }
    }
  }
  metrics.borderedRatio = boxy.length ? Number((b / boxy.length).toFixed(2)) : 0;
  if (metrics.borderedRatio > 0.25) add('border-everywhere', document.body, `${Math.round(metrics.borderedRatio * 100)}% of boxes have borders (target under 25%)`);
  for (const e of all) {
    const cs = getComputedStyle(e);
    for (const prop of ['color', 'backgroundColor', 'borderTopColor']) {
      const c = parse(cs[prop]); if (!c || c[3] < 0.15) continue;
      const [h, s, l] = hsl(c);
      if (h >= 250 && h <= 295 && s >= 0.25 && l > 0.15 && l < 0.9) { add('violet-accent', e, `${prop} ${cs[prop]}`); break; }
    }
  }
  document.querySelectorAll('svg').forEach((s) => {
    const sig = (s.getAttribute('class') || '') + (s.getAttribute('data-lucide') || '') + (s.getAttribute('data-icon') || '') + (s.getAttribute('aria-label') || '');
    if (/spark|wand|magic/i.test(sig) && visible(s)) add('sparkle-icon', s, 'sparkle glyph');
  });

  return { violations: V, metrics };
};

// Launch standalone Electron with isolated temp userData dir (never touches ~/.config/keet), or attach via --cdp
let browser = null;
let electronApp = null;
let tempUserDataDir = null;
let page = null;

if (useCdp) {
  browser = await chromium.connectOverCDP(process.env.EAVE_CDP_URL || 'http://localhost:9222');
  const context = browser.contexts()[0] || await browser.newContext();
  page = context.pages()[0] || await context.newPage();
} else {
  tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'keet-ui-audit-'));
  fs.writeFileSync(
    path.join(tempUserDataDir, 'settings.json'),
    JSON.stringify({ onboarding: { completed: true, skipped: false } }, null, 2),
    { mode: 0o600 },
  );
  electronApp = await electron.launch({
    args: [path.resolve('out/main/index.js'), `--user-data-dir=${tempUserDataDir}`, '--no-sandbox'],
    env: { ...process.env, NODE_ENV: 'production', ELECTRON_ENABLE_LOGGING: '0' },
  });
  await electronApp.firstWindow();
  for (let i = 0; i < 40; i++) {
    const found = electronApp.windows().find((p) => p.url().includes('control.html'));
    if (found) {
      page = found;
      break;
    }
    await delay(200);
  }
  if (!page) {
    throw new Error('Timed out waiting for control.html window');
  }
}

const runtimeErrors = [];
page.on('pageerror', (err) => runtimeErrors.push({ screen: 'runtime', rule: 'pageerror', el: 'window', detail: String(err.message || err) }));
page.on('console', (msg) => {
  if (msg.type() === 'error') {
    runtimeErrors.push({ screen: 'runtime', rule: 'console-error', el: 'console', detail: msg.text().slice(0, 200) });
  }
});

await page.waitForLoadState('domcontentloaded');
await page.waitForTimeout(800);

const report = [];
try {
  for (const [w, h] of SIZES) {
    if (electronApp) {
      await electronApp.evaluate(({ BrowserWindow }, { width, height }) => {
        const win = BrowserWindow.getAllWindows().find((bw) => !bw.isDestroyed() && !bw.isAlwaysOnTop()) || BrowserWindow.getAllWindows()[0];
        if (win && !win.isDestroyed()) win.setSize(width, height);
      }, { width: w, height: h });
    } else {
      await page.setViewportSize({ width: w, height: h }).catch(() => {});
    }
    await page.waitForTimeout(350);
    for (const s of SCREENS) {
      if (h < 700 && !s.open && s.name !== 'session' && s.name !== 'settings-privacy' && s.name !== 'career-cv-studio') continue;
      const name = `${s.name}@${w}x${h}`;
      await reset(page);
      try { for (const st of s.steps) await runStep(page, st); }
      catch (e) { report.push({ screen: name, skipped: true, reason: String(e.message).split('\n')[0] }); continue; }
      let extra = [];
      if (s.open) {
        const before = await headerRects(page);
        try { await runStep(page, s.open); }
        catch (e) { report.push({ screen: name, skipped: true, reason: String(e.message).split('\n')[0] }); continue; }
        const after = await headerRects(page);
        extra = compareShift(before, after).concat(await menuBounds(page));
      }
      const res = await page.evaluate(measure);
      report.push({ screen: name, violations: [...extra, ...res.violations], metrics: res.metrics });
    }
  }
  await reset(page);
} finally {
  if (electronApp) await electronApp.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  if (tempUserDataDir) fs.rmSync(tempUserDataDir, { recursive: true, force: true });
}

// Cross-screen: content title left edge must match inside each group
const globalV = [...runtimeErrors];
for (const group of ['career-', 'settings-']) {
  const lefts = new Set(report.filter((r) => !r.skipped && r.screen.startsWith(group) && r.screen.endsWith('1280x800') && r.metrics.titleLeft != null).map((r) => r.metrics.titleLeft));
  if (lefts.size > 1) globalV.push({ rule: 'inconsistent-content-edge', el: `${group}* pages`, detail: `title left edges differ: ${[...lefts].join(', ')} px (must be identical)` });
}

const totals = {};
const skippedCount = report.filter((r) => r.skipped).length;
for (const r of report) if (!r.skipped) for (const v of r.violations) totals[v.rule] = (totals[v.rule] || 0) + 1;
for (const v of globalV) totals[v.rule] = (totals[v.rule] || 0) + 1;
const total = Object.values(totals).reduce((a, b) => a + b, 0);

let md = `# UI audit: ${label}\n\nTotal violations: ${total}\nSkipped screens: ${skippedCount}\n\n## Totals by rule\n`;
md += Object.entries(totals).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}: ${v}`).join('\n') || '- none';
md += '\n\n## Global\n' + (globalV.map((v) => `- [${v.rule}] ${v.el}: ${v.detail}`).join('\n') || '- none') + '\n';
for (const r of report) {
  md += `\n## ${r.screen}\n`;
  if (r.skipped) { md += `Skipped: ${r.reason}\n`; continue; }
  md += `Metrics: ${JSON.stringify(r.metrics)}\n\n`;
  md += r.violations.length ? r.violations.slice(0, 60).map((v) => `- [${v.rule}] ${v.el}: ${v.detail}`).join('\n') + '\n' : 'No violations.\n';
}
fs.writeFileSync(path.join(outDir, `report-${label}.md`), md);
fs.writeFileSync(path.join(outDir, `report-${label}.json`), JSON.stringify({ totals, skippedCount, global: globalV, report }, null, 2));
console.log(`UI audit "${label}": ${total} violations, ${skippedCount} skipped. See docs/ui-audit/report-${label}.md`);
for (const [k, v] of Object.entries(totals).sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
process.exitCode = total || skippedCount ? 1 : 0;