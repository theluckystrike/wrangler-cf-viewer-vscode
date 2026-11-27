'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseWranglerConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildBindingsMarkdown,
  buildBindingsCsv,
} = require('../src/cfwview');
const { WranglerViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

const tomlSample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'wrangler.toml'), 'utf8');
const jsoncSample = fs.readFileSync(path.join(__dirname, '..', 'samples', 'wrangler.jsonc'), 'utf8');

test('parseWranglerConfig parses wrangler.toml bindings, routes, crons, vars and environments', () => {
  const p = parseWranglerConfig(tomlSample, 'wrangler.toml');
  assert.equal(p.worker.name, 'edge-payments-worker');
  assert.equal(p.worker.main, 'src/index.ts');
  assert.equal(p.worker.compatibilityDate, '2023-05-15');
  assert.equal(p.worker.workersDev, true);
  assert.equal(p.bindings.length, 8);
  assert.equal(p.routes.length, 2);
  assert.equal(p.crons.length, 2);
  assert.equal(p.vars.length, 2);
  assert.equal(p.environments.length, 1);

  const rules = new Set(p.findings.map((f) => f.rule));
  assert.ok(rules.has('plaintext-var-secret'));
  assert.ok(rules.has('stale-compatibility-date'));
  assert.ok(rules.has('workers-dev-with-custom-routes'));
  assert.ok(rules.has('missing-observability-limits'));
  assert.ok(rules.has('duplicate-binding-name'));
});

test('parseWranglerConfig parses clean wrangler.jsonc with zero static findings', () => {
  const p = parseWranglerConfig(jsoncSample, 'wrangler.jsonc');
  assert.equal(p.worker.name, 'hardened-edge-worker');
  assert.equal(p.worker.workersDev, false);
  assert.equal(p.worker.hasObservability, true);
  assert.equal(p.worker.hasLimits, true);
  assert.equal(p.bindings.length, 2);
  assert.equal(p.findings.length, 0);
  assert.equal(p.stats.findingErrors, 0);
  assert.equal(p.stats.findingWarnings, 0);
});

test('WranglerViewModel filters by kind, findings and text', () => {
  const p = parseWranglerConfig(tomlSample, 'wrangler.toml');
  const vm = new WranglerViewModel(p, 'wrangler.toml', tomlSample.length);
  assert.equal(vm.totalCount(), p.rows.length);
  assert.equal(vm.setFilter({ kind: 'binding' }), 8);
  assert.equal(vm.setFilter({ kind: 'route' }), 2);
  assert.equal(vm.setFilter({ kind: 'cron' }), 2);
  assert.ok(vm.setFilter({ kind: 'findings' }) >= 3);
  assert.ok(vm.setFilter({ text: 'RATE_LIMITER' }) >= 1);
  const d = vm.detail(1);
  assert.ok(d && d.name && Array.isArray(d.attrs));
});

test('audit, diff, and bindings Markdown/CSV builders produce valid output', () => {
  const left = parseWranglerConfig(tomlSample, 'wrangler.toml');
  const right = parseWranglerConfig(jsoncSample, 'wrangler.jsonc');
  const audit = buildAuditMarkdown([{ fileName: 'wrangler.toml', parsed: left }]);
  assert.ok(audit.includes('# Cloudflare Wrangler Security, Bindings and Environment Audit'));
  assert.ok(audit.includes('duplicate-binding-name'));

  const diff = buildDiffMarkdown('wrangler.toml', left, 'wrangler.jsonc', right);
  assert.ok(diff.includes('Binding Changes'));
  assert.ok(diff.includes('RATE_LIMITER'));

  const md = buildBindingsMarkdown(left, 'wrangler.toml');
  assert.ok(md.includes('## Bindings'));
  assert.ok(md.includes('EVENTS_QUEUE'));

  const csv = buildBindingsCsv(left);
  assert.ok(csv.startsWith('Category,Scope,Name,Value,Status,Line\n'));
  assert.ok(csv.includes('DOCS_INDEX'));
});

test('editorHtml enforces strict CSP with nonce', () => {
  const c = csp('vscode-webview:', 'abc123');
  assert.ok(c.includes("default-src 'none'"));
  assert.ok(c.includes("script-src 'nonce-abc123'"));
  const html = editorHtml({ cspSource: 'vscode-webview:', script: 'v.js', styleUri: 'v.css', title: 'wrangler.toml', nonce: 'abc123' });
  assert.ok(html.includes('nonce="abc123"'));
  assert.ok(html.includes('zovoCfwview.getPro'));
});
