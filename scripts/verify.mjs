#!/usr/bin/env node
/**
 * Automated acceptance runner (dev tool, not shipped).
 *
 * Starts (or reuses) the Vite dev server, drives the app in headless Chromium,
 * and reports:
 *
 *   1. functional checks — layout, every shell command, keyboard handling,
 *      the dynamic login record, persistence, transform config, performance
 *      (scripts/browser/verify-inline.js),
 *   2. background-fidelity check — the composed page versus the ORIGINAL
 *      artwork, verified at the artwork's native resolution so no resampling
 *      can hide a colour change (scripts/compare-background.py),
 *   3. a reference screenshot of the finished scene.
 *
 * Usage:
 *   node scripts/verify.mjs                     # dev server on :5177
 *   node scripts/verify.mjs --url http://...    # use an existing server
 *
 * Requires: google-chrome (or CHROME_BIN) and Python 3 with Pillow + numpy for
 * the image comparison step.
 */

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT = resolve(ROOT, '.acceptance');
const CHROME = process.env.CHROME_BIN || 'google-chrome';
const DEV_PORT = 5177;
const MARKER = 'VERIFY_JSON:';
const CHUNK_MARKER = 'VERIFY_CHUNK:';

const args = process.argv.slice(2);
const argUrl = args.find((a) => a.startsWith('--url='))?.split('=').slice(1).join('=');
const baseUrl = argUrl || `http://127.0.0.1:${DEV_PORT}`;
const appUrl = `${baseUrl}/?debug=1`;

if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });

/**
 * Run headless Chrome. Chrome writes `console.log` output (including our report)
 * to STDERR, so both streams are captured and concatenated.
 */
function chrome(extraArgs, url, timeout = 180_000) {
  const full = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    // A FRESH profile per capture: deterministic localStorage (no accumulated
    // login records from previous runs) and no cross-run cache effects.
    '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'crt-chrome-')),
    ...extraArgs,
    url,
  ];
  const result = spawnSync(CHROME, full, {
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  });
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

async function serverReachable(url) {
  try {
    const response = await fetch(`${url}/`);
    return response.ok;
  } catch {
    return false;
  }
}

async function main() {
  let server = null;
  if (!(await serverReachable(baseUrl))) {
    console.log(`[verify] starting dev server on :${DEV_PORT}`);
    server = spawn('npx', ['vite', '--port', String(DEV_PORT), '--strictPort', '--host', '127.0.0.1'], {
      cwd: ROOT,
      stdio: 'ignore',
      detached: false,
    });
    for (let i = 0; i < 100; i += 1) {
      if (await serverReachable(baseUrl)) break;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (!(await serverReachable(baseUrl))) throw new Error('dev server did not start');

  try {
    // ── 1. Functional checks ────────────────────────────────────────────
    const inline = readFileSync(resolve(HERE, 'browser/verify-inline.js'), 'utf8').replace(
      "'__APP_URL__'",
      JSON.stringify(appUrl),
    );
    writeFileSync(
      resolve(ROOT, 'verify-harness.generated.html'),
      `<!doctype html><html><body style="margin:0;background:#000">` +
        `<pre id="verify-result">waiting</pre><script>${inline}</script></body></html>`,
    );

    const dom = chrome(
      ['--window-size=1780,1000', '--virtual-time-budget=120000', '--dump-dom'],
      `${baseUrl}/verify-harness.generated.html`,
    );

    const report = extractReport(dom);
    console.log('\n═══ Functional checks ═══');
    for (const check of report.checks ?? []) {
      console.log(`${check.pass ? '  PASS' : '  FAIL'}  ${check.name}${check.detail ? `  — ${check.detail}` : ''}`);
    }
    console.log(`\n  ${report.passed}/${report.total} checks passed`);
    if (report.metrics) {
      const m = report.metrics;
      console.log(`  layout: ${m.columns} cols x ${m.rows} rows on a ${m.width}x${m.height} texture`);
    }

    // ── 2. Reference screenshot of the finished scene ───────────────────
    // Captured at the artwork's native resolution so the comparison is exact,
    // with no resampling that could mask a colour shift.
    chrome(
      ['--window-size=2730,1618', '--virtual-time-budget=16000', `--screenshot=${OUT}/scene-final.png`],
      appUrl,
    );
    // The same page with the terminal hidden: this is the "original artwork"
    // frame, and the diff against it is precisely the terminal's footprint.
    chrome(
      ['--window-size=2730,1618', '--virtual-time-budget=16000', `--screenshot=${OUT}/scene-reference.png`],
      `${baseUrl}/?debug=1&noscreen=1`,
    );

    const comparison = execFileSync(
      'python3',
      [
        resolve(HERE, 'compare-background.py'),
        '--screenshot',
        `${OUT}/scene-final.png`,
        '--reference',
        `${OUT}/scene-reference.png`,
      ],
      { encoding: 'utf8', cwd: ROOT },
    );
    console.log('\n═══ Background fidelity ═══');
    console.log(comparison.split('\n').filter(Boolean).map((line) => `  ${line}`).join('\n'));

    console.log(`\n[verify] screenshot: ${OUT}/scene-final.png`);
    const ok = Boolean(report.ok) && !comparison.includes('FAIL');
    console.log(`\n[verify] ${ok ? 'ACCEPTED' : 'NOT ACCEPTED'}`);
    process.exitCode = ok ? 0 : 1;
  } finally {
    if (server) server.kill('SIGTERM');
  }
}

/**
 * Read the report from the harness DOM.
 *
 * `--dump-dom` prints the final DOM to stdout after the page settles, which is
 * reliable for large payloads (console lines are truncated by Chrome).
 */
function extractReport(dom) {
  const match = dom.match(/<pre id="verify-result">([\s\S]*?)<\/pre>/);
  if (!match) {
    return { ok: false, passed: 0, total: 0, checks: [], error: 'result element missing from DOM' };
  }
  const raw = match[1]
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

  try {
    return JSON.parse(raw);
  } catch (error) {
    return { ok: false, passed: 0, total: 0, checks: [], error: `report parse failed: ${error}`, raw: raw.slice(0, 400) };
  }
}

main().catch((error) => {
  console.error('[verify] failed:', error);
  process.exitCode = 1;
});
