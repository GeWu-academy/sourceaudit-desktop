'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Worker } = require('node:worker_threads');
const { loadSourceAudit } = require('./engine-bridge');
const { isInsideOrEqual } = require('./path-guard');
const { createWorkspaceStore, findingFingerprint } = require('./workspace-store');
const { formatMarkdown, formatHtml } = require('./report-export');

const DEFAULT_TEST_EXCLUDES = [
  '**/test/**',
  '**/tests/**',
  '**/__tests__/**',
  '**/*.test.*',
  '**/*.spec.*'
];
const MAX_EXCERPT_BYTES = 3 * 1024 * 1024;

let mainWindow = null;
let store = null;
let sa = null;
let activeScan = null;
const reportCache = new Map();

function presetToOptions(preset, extraExcludes = [], customRules = [], vendor = false) {
  const extras = Array.isArray(extraExcludes) ? extraExcludes.filter(Boolean) : [];
  const rules = Array.isArray(customRules) ? customRules.filter(Boolean) : [];
  if (preset === 'deep') {
    return { minSev: 'low', lowconf: true, exclude: extras, rules, vendor: Boolean(vendor) };
  }
  if (preset === 'high_only') {
    return { minSev: 'high', lowconf: false, exclude: [...DEFAULT_TEST_EXCLUDES, ...extras], rules, vendor: Boolean(vendor) };
  }
  return { minSev: 'medium', lowconf: false, exclude: [...DEFAULT_TEST_EXCLUDES, ...extras], rules, vendor: Boolean(vendor) };
}

function resolveAuthorizedFile(ws, rawTarget) {
  if (!ws || !rawTarget || typeof rawTarget !== 'string') return null;
  const candidate = path.isAbsolute(rawTarget)
    ? rawTarget
    : (ws.kind === 'dir' ? path.resolve(ws.path, rawTarget) : path.resolve(path.dirname(ws.path), rawTarget));
  if (!isInsideOrEqual(candidate, ws.path)) return null;
  return candidate;
}

async function readZipEntryText(archivePath, entryName) {
  for await (const entry of sa.zipReader.zipEntries(archivePath)) {
    const normalized = entry.name.replace(/\\/g, '/');
    if (normalized === entryName.replace(/\\/g, '/')) {
      if (entry.size > MAX_EXCERPT_BYTES) throw new Error('压缩条目超过 3 MiB，跳过源码预览');
      const bytes = await entry.read();
      return sa.engine.decodeText(bytes);
    }
  }
  throw new Error(`未在 ZIP 中找到条目：${entryName}`);
}

function sliceLines(text, line, radius) {
  const all = text.split(/\r?\n/);
  const target = Math.max(1, Math.min(all.length || 1, Number(line) || 1));
  const r = Math.max(4, Math.min(60, Number(radius) || 16));
  const startLine = Math.max(1, target - r);
  const endLine = Math.min(all.length, target + r);
  const lines = [];
  for (let i = startLine; i <= endLine; i++) {
    lines.push({ num: i, text: all[i - 1] ?? '' });
  }
  return { lines, startLine, endLine, targetLine: target, totalLines: all.length };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1020,
    minHeight: 660,
    backgroundColor: '#0e1014',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', event => {
    event.preventDefault();
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

function cancelActiveScan() {
  if (activeScan && activeScan.worker) {
    try { activeScan.worker.postMessage({ type: 'cancel' }); } catch {}
  }
}

function registerIpc() {
  ipcMain.handle('app:bootstrap', () => ({
    platform: process.platform,
    engineInfo: {
      version: sa.pkg.version,
      engineVersion: sa.engine.VERSION,
      sum: sa.stats.sum,
      upstreamSum: sa.stats.upstream_sum,
      extended: sa.stats.extended,
      categories: sa.stats.categories,
      languages: sa.engine.LANG_LABEL,
      categoryLabels: sa.engine.CAT_LABEL
    },
    state: store.getState()
  }));

  ipcMain.handle('ui:setTheme', (_event, theme) => ({
    theme: store.setTheme(theme)
  }));

  ipcMain.handle('workspace:authorizeDialog', async (_event, payload = {}) => {
    const mode = payload.mode === 'file' ? 'file' : 'dir';
    const properties = mode === 'dir'
      ? ['openDirectory', 'multiSelections']
      : ['openFile', 'multiSelections'];
    const filters = mode === 'file'
      ? [{ name: '源码包或文件', extensions: ['zip', 'js', 'ts', 'tsx', 'jsx', 'mjs', 'cjs', 'py', 'php', 'go', 'java', 'cs', 'rb', 'xml'] }, { name: '所有文件', extensions: ['*'] }]
      : undefined;

    const result = await dialog.showOpenDialog(mainWindow, {
      title: mode === 'dir' ? '授权本地项目文件夹' : '授权源码 ZIP 或文件',
      buttonLabel: '授权并加入列表',
      properties,
      filters
    });
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true, added: [], state: store.getState() };
    }
    const added = [];
    for (const p of result.filePaths) {
      try { added.push(store.authorize(p)); } catch {}
    }
    return { canceled: false, added, state: store.getState() };
  });

  ipcMain.handle('workspace:authorizeDropped', (_event, payload = {}) => {
    const paths = Array.isArray(payload.paths) ? payload.paths : [];
    const added = [];
    for (const p of paths) {
      if (typeof p !== 'string' || !p.trim() || !fs.existsSync(p)) continue;
      try { added.push(store.authorize(p)); } catch {}
    }
    return { added, state: store.getState() };
  });

  ipcMain.handle('workspace:revoke', (_event, workspaceId) => {
    if (activeScan && activeScan.workspaceId === workspaceId) cancelActiveScan();
    reportCache.delete(workspaceId);
    return { state: store.revoke(workspaceId) };
  });

  ipcMain.handle('workspace:updateOptions', (_event, payload = {}) => {
    const updated = store.updateOptions(payload.workspaceId, payload.patch || {});
    return { workspace: updated, state: store.getState() };
  });

  ipcMain.handle('workspace:pickRuleFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择声明式 JSON 规则包',
      buttonLabel: '添加规则包',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'JSON 规则包', extensions: ['json'] }]
    });
    if (res.canceled) return { canceled: true, paths: [] };
    return { canceled: false, paths: res.filePaths };
  });

  ipcMain.handle('scan:start', async (_event, payload = {}) => {
    const ws = store.find(payload.workspaceId);
    if (!ws) throw new Error('目标未授权，请先选择本地文件夹或 ZIP');
    if (!fs.existsSync(ws.path)) throw new Error(`授权路径已不存在：${ws.path}`);

    cancelActiveScan();
    const preset = payload.preset || ws.preset || 'recommended';
    const extraExcludes = payload.extraExcludes ?? ws.extraExcludes ?? [];
    const customRules = payload.customRules ?? ws.customRules ?? [];
    const vendor = Boolean(payload.vendor);
    store.updateOptions(ws.id, { preset, extraExcludes, customRules });
    const options = presetToOptions(preset, extraExcludes, customRules, vendor);

    const workerScript = app.isPackaged
      ? path.join(__dirname, 'scan-worker.js').replace('app.asar', 'app.asar.unpacked')
      : path.join(__dirname, 'scan-worker.js');

    return await new Promise((resolve, reject) => {
      const worker = new Worker(workerScript, {
        workerData: { targets: [ws.path], options, engineRoot: sa.root }
      });
      const startedAt = Date.now();
      activeScan = { workspaceId: ws.id, worker, startedAt };

      worker.on('message', msg => {
        if (!msg) return;
        if (msg.type === 'progress') {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('scan:progress', {
              workspaceId: ws.id,
              elapsedMs: Date.now() - startedAt,
              ...msg.update
            });
          }
          return;
        }
        if (msg.type === 'done') {
          if (activeScan && activeScan.worker === worker) activeScan = null;
          const report = msg.report;
          const diff = store.recordScan(ws.id, report);
          const newSet = new Set(diff.newFingerprints);
          report.findings = (report.findings || []).map(f => {
            const fp = findingFingerprint(f);
            return { ...f, fingerprint: fp, isNew: newSet.has(fp) };
          });
          reportCache.set(ws.id, report);
          resolve({ report, diff, state: store.getState() });
          return;
        }
        if (msg.type === 'error') {
          if (activeScan && activeScan.worker === worker) activeScan = null;
          reject(new Error(msg.message || '扫描执行失败'));
        }
      });

      worker.on('error', err => {
        if (activeScan && activeScan.worker === worker) activeScan = null;
        reject(err);
      });

      worker.on('exit', code => {
        if (activeScan && activeScan.worker === worker) {
          activeScan = null;
          if (code !== 0) reject(new Error(`扫描线程异常退出（code ${code}）`));
        }
      });
    });
  });

  ipcMain.handle('scan:cancel', () => {
    cancelActiveScan();
    return { ok: true };
  });

  ipcMain.handle('scan:getCached', (_event, workspaceId) => ({
    report: reportCache.get(workspaceId) || null
  }));

  ipcMain.handle('finding:toggleIgnore', (_event, payload = {}) => {
    const ignored = store.toggleIgnore(payload.workspaceId, payload.fingerprint);
    return { ignoredFingerprints: ignored, state: store.getState() };
  });

  ipcMain.handle('file:readExcerpt', async (_event, payload = {}) => {
    const ws = store.find(payload.workspaceId);
    if (!ws) throw new Error('目标未授权');

    if (payload.archivePath && payload.archiveEntry) {
      if (!isInsideOrEqual(payload.archivePath, ws.path)) throw new Error('拒绝访问未授权路径');
      const text = await readZipEntryText(payload.archivePath, payload.archiveEntry);
      return {
        ...sliceLines(text, payload.line, payload.radius),
        displayPath: `${path.basename(payload.archivePath)}!/${payload.archiveEntry}`,
        canReveal: true,
        revealPath: payload.archivePath
      };
    }

    const resolved = resolveAuthorizedFile(ws, payload.targetFile);
    if (!resolved) throw new Error('拒绝访问授权目录之外的文件');
    const stat = fs.statSync(resolved);
    if (stat.size > MAX_EXCERPT_BYTES) throw new Error('文件超过 3 MiB，跳过源码预览');
    const text = sa.engine.decodeText(fs.readFileSync(resolved));
    return {
      ...sliceLines(text, payload.line, payload.radius),
      displayPath: resolved,
      canReveal: true,
      revealPath: resolved
    };
  });

  ipcMain.handle('file:reveal', (_event, payload = {}) => {
    const ws = store.find(payload.workspaceId);
    if (!ws) throw new Error('目标未授权');
    const resolved = resolveAuthorizedFile(ws, payload.targetPath || ws.path);
    if (!resolved) throw new Error('拒绝访问授权目录之外的路径');
    shell.showItemInFolder(resolved);
    return { ok: true };
  });

  ipcMain.handle('file:openInEditor', (_event, payload = {}) => {
    const ws = store.find(payload.workspaceId);
    if (!ws) throw new Error('目标未授权');
    const resolved = resolveAuthorizedFile(ws, payload.targetPath);
    if (!resolved) throw new Error('拒绝访问授权目录之外的文件');
    if (process.platform === 'win32') {
      shell.openPath(resolved);
      return { ok: true };
    }
    const line = Math.max(1, Number(payload.line) || 1);
    const child = spawn('code', ['--goto', `${resolved}:${line}`], { detached: true, stdio: 'ignore' });
    child.on('error', () => {
      shell.openPath(resolved);
    });
    child.unref();
    return { ok: true };
  });

  ipcMain.handle('report:export', async (_event, payload = {}) => {
    const ws = store.find(payload.workspaceId);
    const report = reportCache.get(payload.workspaceId);
    if (!ws || !report) throw new Error('当前项目尚无可导出的扫描结果');
    const format = ['json', 'md', 'html'].includes(payload.format) ? payload.format : 'html';
    const extMap = { json: 'json', md: 'md', html: 'html' };
    const safeName = (ws.name || 'sourceaudit').replace(/[^a-zA-Z0-9._-]+/g, '_');

    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出 SourceAudit 报告',
      defaultPath: `${safeName}-sourceaudit.${extMap[format]}`,
      filters: [{ name: format.toUpperCase(), extensions: [extMap[format]] }]
    });
    if (res.canceled || !res.filePath) return { canceled: true };

    const ignoredSet = payload.hideIgnored ? new Set(ws.ignoredFingerprints || []) : new Set();
    let content;
    if (format === 'json') {
      const filtered = payload.hideIgnored
        ? { ...report, findings: (report.findings || []).filter(f => !ignoredSet.has(f.fingerprint)) }
        : report;
      content = JSON.stringify(filtered, null, 2);
    } else if (format === 'md') {
      content = formatMarkdown(report, ws.name, ignoredSet);
    } else {
      content = formatHtml(report, ws.name, ignoredSet);
    }
    fs.writeFileSync(res.filePath, content, 'utf8');
    return { canceled: false, savedPath: res.filePath };
  });
}

app.whenReady().then(() => {
  sa = loadSourceAudit();
  store = createWorkspaceStore(path.join(app.getPath('userData'), 'workspaces.json'));
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  cancelActiveScan();
  if (process.platform !== 'darwin') app.quit();
});
