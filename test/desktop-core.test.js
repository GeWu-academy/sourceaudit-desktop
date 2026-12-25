'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { isInsideOrEqual, isPathAuthorized } = require('../src/path-guard');
const { createWorkspaceStore, findingFingerprint } = require('../src/workspace-store');
const { formatMarkdown, formatHtml } = require('../src/report-export');
const { loadSourceAudit } = require('../src/engine-bridge');

test('path-guard strictly enforces authorized directory boundaries and blocks prefix/symlink escapes', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const appDir = path.join(root, 'app');
  const siblingDir = path.join(root, 'app2');
  const secretFile = path.join(siblingDir, 'secret.txt');
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(siblingDir, { recursive: true });
  fs.writeFileSync(path.join(appDir, 'ok.js'), 'const a = 1;\n');
  fs.writeFileSync(secretFile, 'SECRET');
  const linkInside = path.join(appDir, 'escape.txt');
  fs.symlinkSync(secretFile, linkInside);

  assert.equal(isInsideOrEqual(appDir, appDir), true);
  assert.equal(isInsideOrEqual(path.join(appDir, 'ok.js'), appDir), true);
  assert.equal(isInsideOrEqual(secretFile, appDir), false);
  assert.equal(isInsideOrEqual(path.join(appDir, '../app2/secret.txt'), appDir), false);
  assert.equal(isInsideOrEqual(linkInside, appDir), false, 'symlink escaping authorized root must be rejected');
  assert.equal(isPathAuthorized(path.join(appDir, 'ok.js'), [{ path: appDir }]), true);
  assert.equal(isPathAuthorized(secretFile, [{ path: appDir }]), false);
});

test('workspace store persists authorized folders, computes baseline diffs, and toggles ignores', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const projectDir = path.join(dir, 'demo');
  fs.mkdirSync(projectDir);
  const stateFile = path.join(dir, 'workspaces.json');

  const store1 = createWorkspaceStore(stateFile);
  const ws = store1.authorize(projectDir);
  assert.equal(ws.kind, 'dir');
  assert.equal(ws.name, 'demo');

  const f1 = { file: 'a.js', line: 10, cat: 'rce', rule: 'awdpplus', code: 'exec(x)' };
  const f2 = { file: 'b.js', line: 20, cat: 'sqli', rule: 'awdpplus', code: 'db.query(y)' };
  const f3 = { file: 'c.js', line: 30, cat: 'ssrf', rule: 'awdpplus', code: 'fetch(z)' };

  const diff1 = store1.recordScan(ws.id, { status: 'complete', files: 2, elapsed_ms: 12, langStr: 'Node.js×2', summary: { critical: 2, high: 0, medium: 0, low: 0, total: 2 }, findings: [f1, f2] });
  assert.equal(diff1.hasBaseline, false);

  const diff2 = store1.recordScan(ws.id, { status: 'complete', files: 2, elapsed_ms: 10, langStr: 'Node.js×2', summary: { critical: 1, high: 1, medium: 0, low: 0, total: 2 }, findings: [f1, f3] });
  assert.equal(diff2.hasBaseline, true);
  assert.deepEqual(diff2.newFingerprints, [findingFingerprint(f3)]);
  assert.equal(diff2.resolvedCount, 1);

  const fp1 = findingFingerprint(f1);
  assert.deepEqual(store1.toggleIgnore(ws.id, fp1), [fp1]);

  // Reload from disk
  const store2 = createWorkspaceStore(stateFile);
  const reloaded = store2.find(ws.id);
  assert.deepEqual(reloaded.ignoredFingerprints, [fp1]);
  assert.equal(store2.getState().workspaces.length, 1);

  store2.revoke(ws.id);
  assert.equal(store2.getState().workspaces.length, 0);
});

test('scan-worker executes real sourceaudit cross-file scan off the main thread', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-worker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.writeFileSync(path.join(dir, 'sink.js'), "import { exec } from 'node:child_process';\nexport function runShell(cmd) { return exec(cmd); }\n");
  fs.writeFileSync(path.join(dir, 'entry.js'), "import { runShell as launch } from './sink.js';\nexport function api(req) { const { cmd } = req.query; launch(cmd); }\n");

  const { stats } = loadSourceAudit();
  assert.equal(stats.sum, 365);

  const progressEvents = [];
  const report = await new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, '../src/scan-worker.js'), {
      workerData: { targets: [dir], options: { minSev: 'medium', lowconf: false } }
    });
    worker.on('message', msg => {
      if (msg.type === 'progress') progressEvents.push(msg.update);
      else if (msg.type === 'done') { worker.terminate().finally(() => resolve(msg.report)); }
      else if (msg.type === 'error') { worker.terminate().finally(() => reject(new Error(msg.message))); }
    });
    worker.on('error', reject);
  });

  assert.equal(report.status, 'complete');
  assert.equal(report.files, 2);
  assert.ok(progressEvents.length >= 1);
  assert.ok(report.findings.some(f => f.rule === 'sourceaudit-crossfile' && f.file === 'sink.js' && f.source.file === 'entry.js' && f.cat === 'rce'));
});

test('report-export escapes HTML safely and respects ignored fingerprints', () => {
  const f1 = { fingerprint: 'fp1', sev: 'critical', cat: 'xss', rule: 'sourceaudit-crossfile', name: '<script>alert(1)</script>', file: 'a.js', line: 2, code: '<b>x</b>', fix: 'escape', source: { file: 'entry.js', line: 1, label: 'req.query' }, callsite: { file: 'entry.js', line: 3 } };
  const f2 = { fingerprint: 'fp2', sev: 'low', cat: 'info', rule: 'awdpplus-lowconf', name: 'ignored_finding_marker', file: 'b.js', line: 4, code: 'ok', fix: 'none' };
  const report = { status: 'complete', files: 2, skipped: 0, elapsed_ms: 5, langStr: 'Node.js×2', targets: ['/demo'], summary: { critical: 1, high: 0, medium: 0, low: 1, total: 2 }, findings: [f1, f2] };

  const md = formatMarkdown(report, 'demo', new Set(['fp2']));
  assert.ok(md.includes('entry.js:1'));
  assert.ok(!md.includes('ignored_finding_marker'));

  const html = formatHtml(report, '<demo>', new Set(['fp2']));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('ignored_finding_marker'));
});
