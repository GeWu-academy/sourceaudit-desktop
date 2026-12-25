'use strict';

const api = window.sourceauditDesktop;

const SEV_LABEL = { critical: '严重', high: '高危', medium: '中危', low: '低危' };
const RULE_BADGE = {
  awdpplus: { label: '污点追踪', cls: '' },
  'awdpplus-static': { label: '静态特征', cls: '' },
  'awdpplus-lowconf': { label: '低置信', cls: 'tag-lowconf' },
  'sourceaudit-crossfile': { label: '跨文件链', cls: 'tag-cross' },
  'sourceaudit-mybatis-xml': { label: 'MyBatis XML', cls: '' },
  'sourceaudit-ext': { label: '结构化检查', cls: '' },
  'sourceaudit-guard-audit': { label: '护栏绕过', cls: 'tag-guard' }
};

const state = {
  engineInfo: null,
  workspaces: [],
  theme: 'dark',
  selectedWsId: null,
  scanningWsId: null,
  reports: new Map(),
  diffs: new Map(),
  activeSev: '',
  selectedFindingFp: null,
  selectedStepIdx: 0,
  currentFiltered: [],
  dragDepth: 0
};

const $ = id => document.getElementById(id);

function showToast(msg, ms = 2400) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), ms);
}

function getRuleMeta(rule) {
  if (!rule) return { label: '命中', cls: '' };
  if (rule.startsWith('custom:')) return { label: `自定义:${rule.slice(7)}`, cls: '' };
  return RULE_BADGE[rule] || { label: rule, cls: '' };
}

function currentWorkspace() {
  return state.workspaces.find(w => w.id === state.selectedWsId) || null;
}

function currentReport() {
  return state.selectedWsId ? (state.reports.get(state.selectedWsId) || null) : null;
}

function setTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
}

function renderSidebar() {
  const list = $('workspaceList');
  list.innerHTML = '';
  if (!state.workspaces.length) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.style.padding = '24px 10px';
    empty.innerHTML = '<p>尚未授权本地文件夹</p>';
    list.appendChild(empty);
    return;
  }

  for (const ws of state.workspaces) {
    const item = document.createElement('div');
    item.className = 'ws-item' + (ws.id === state.selectedWsId ? ' active' : '');
    item.title = ws.path;

    const top = document.createElement('div');
    top.className = 'ws-item-top';
    const icon = document.createElement('span');
    icon.className = 'ws-item-icon';
    icon.textContent = ws.kind === 'zip' ? '🗜' : ws.kind === 'file' ? '📄' : '📁';
    const name = document.createElement('span');
    name.className = 'ws-item-name';
    name.textContent = ws.name;
    top.append(icon, name);

    const sub = document.createElement('div');
    sub.className = 'ws-item-sub';
    if (state.scanningWsId === ws.id) {
      sub.textContent = '扫描中...';
    } else if (!ws.exists) {
      sub.textContent = '路径不存在';
    } else if (ws.lastSummary) {
      const s = ws.lastSummary;
      if (s.critical) sub.append(makeMiniPill(`严 ${s.critical}`, 'c'));
      if (s.high) sub.append(makeMiniPill(`高 ${s.high}`, 'h'));
      if (s.medium) sub.append(makeMiniPill(`中 ${s.medium}`, 'm'));
      if (!s.critical && !s.high && !s.medium) {
        sub.append(makeMiniPill(s.low ? `低 ${s.low}` : '干净', 'ok'));
      }
      const filesSpan = document.createElement('span');
      filesSpan.textContent = `${ws.lastFiles || 0} 文件`;
      sub.append(filesSpan);
    } else {
      sub.textContent = '待扫描';
    }

    const revoke = document.createElement('button');
    revoke.className = 'ws-revoke-btn';
    revoke.title = '移除目录授权';
    revoke.textContent = '×';
    revoke.addEventListener('click', async e => {
      e.stopPropagation();
      const res = await api.revokeWorkspace(ws.id);
      state.workspaces = res.state.workspaces;
      state.reports.delete(ws.id);
      state.diffs.delete(ws.id);
      if (state.selectedWsId === ws.id) {
        state.selectedWsId = state.workspaces[0]?.id || null;
      }
      renderAll();
      showToast(`已撤销授权：${ws.name}`);
    });

    item.addEventListener('click', () => selectWorkspace(ws.id));
    item.append(top, sub, revoke);
    list.appendChild(item);
  }
}

function makeMiniPill(text, cls) {
  const span = document.createElement('span');
  span.className = `ws-mini-pill ${cls}`;
  span.textContent = text;
  return span;
}

function renderWorkspaceHeader() {
  const ws = currentWorkspace();
  const hasWs = Boolean(ws);
  $('welcomeView').classList.toggle('hidden', hasWs);
  $('workspaceView').classList.toggle('hidden', !hasWs);
  if (!ws) return;

  $('wsTitle').textContent = ws.name;
  $('wsKindBadge').textContent = ws.kind === 'zip' ? 'ZIP 包' : ws.kind === 'file' ? '单文件' : '目录';
  $('btnRevealWs').textContent = ws.path;

  const report = currentReport();
  const langStr = report?.langStr || ws.lastLangStr || '';
  const elapsed = report ? `${report.files} 文件 · ${report.elapsed_ms}ms` : (ws.lastScanAt ? `上次 ${ws.lastFiles} 文件` : '点击右侧开始扫描');
  $('wsLangMeta').textContent = langStr ? `${elapsed} · ${langStr}` : elapsed;

  const diff = state.diffs.get(ws.id);
  const diffEl = $('wsDiffBadge');
  if (diff && diff.hasBaseline && (diff.newFingerprints.length || diff.resolvedCount)) {
    const parts = [];
    if (diff.newFingerprints.length) parts.push(`+${diff.newFingerprints.length} 新增`);
    if (diff.resolvedCount) parts.push(`-${diff.resolvedCount} 已消除`);
    diffEl.textContent = `较上次 ${parts.join(' / ')}`;
    diffEl.classList.remove('hidden');
  } else {
    diffEl.classList.add('hidden');
  }

  const preset = ws.preset || 'recommended';
  for (const btn of $('presetControl').querySelectorAll('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.preset === preset);
  }

  $('inputExcludes').value = (ws.extraExcludes || []).join(', ');
  renderRuleChips(ws.customRules || []);

  const isScanning = state.scanningWsId === ws.id;
  const scanBtn = $('btnScan');
  scanBtn.textContent = isScanning ? '停止扫描' : (report ? '重新扫描' : '开始扫描');
  scanBtn.className = isScanning ? 'btn btn-danger' : 'btn btn-primary';
  $('btnExport').disabled = !report || isScanning;
  $('progressBarWrap').classList.toggle('hidden', !isScanning);

  const banner = $('statusBanner');
  if (report && (report.status === 'partial' || report.status === 'cancelled')) {
    banner.className = 'status-banner' + (report.status === 'partial' ? ' error' : '');
    banner.textContent = report.status === 'cancelled'
      ? `扫描已取消：以下仅包含已完成的 ${report.files} 个文件结果。`
      : `部分文件读取/解压失败（${(report.diagnostics || []).length} 处）：${(report.diagnostics || []).slice(0, 2).map(d => `${d.file}: ${d.message}`).join('；')}`;
    banner.classList.remove('hidden');
  } else if (!ws.exists) {
    banner.className = 'status-banner error';
    banner.textContent = `授权路径已不存在或被移动：${ws.path}`;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function renderRuleChips(rules) {
  const wrap = $('rulesChips');
  wrap.innerHTML = '';
  for (const r of rules) {
    const chip = document.createElement('span');
    chip.className = 'rule-chip';
    const name = r.split(/[\\/]/).pop();
    const label = document.createElement('span');
    label.textContent = name;
    label.title = r;
    const rm = document.createElement('button');
    rm.textContent = '×';
    rm.addEventListener('click', async () => {
      const ws = currentWorkspace();
      if (!ws) return;
      const next = (ws.customRules || []).filter(x => x !== r);
      const res = await api.updateWorkspaceOptions(ws.id, { customRules: next });
      state.workspaces = res.state.workspaces;
      renderWorkspaceHeader();
    });
    chip.append(label, rm);
    wrap.appendChild(chip);
  }
}

function populateCategoryOptions(report) {
  const sel = $('catFilter');
  const prev = sel.value;
  sel.innerHTML = '<option value="">全部类别</option>';
  if (!report || !report.findings) return;
  const counts = new Map();
  for (const f of report.findings) counts.set(f.cat, (counts.get(f.cat) || 0) + 1);
  const labels = state.engineInfo?.categoryLabels || {};
  for (const [cat, count] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = `${labels[cat] || cat} (${count})`;
    sel.appendChild(opt);
  }
  if (counts.has(prev)) sel.value = prev;
}

function getFilteredFindings() {
  const ws = currentWorkspace();
  const report = currentReport();
  if (!ws || !report) return [];
  const ignoredSet = new Set(ws.ignoredFingerprints || []);
  const hideIgnored = $('chkHideIgnored').checked;
  const q = $('searchInput').value.trim().toLowerCase();
  const ruleVal = $('ruleFilter').value;
  const catVal = $('catFilter').value;

  return (report.findings || []).filter(f => {
    if (hideIgnored && ignoredSet.has(f.fingerprint)) return false;
    if (state.activeSev && f.sev !== state.activeSev) return false;
    if (catVal && f.cat !== catVal) return false;
    if (ruleVal === 'traced') {
      if (f.rule !== 'awdpplus' && f.rule !== 'sourceaudit-crossfile') return false;
    } else if (ruleVal && f.rule !== ruleVal) {
      return false;
    }
    if (q) {
      const hay = `${f.file} ${f.name} ${f.cat} ${f.code || ''} ${f.source?.file || ''} ${f.source?.label || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderFindingsList() {
  const ws = currentWorkspace();
  const report = currentReport();
  const s = report?.summary || { critical: 0, high: 0, medium: 0, low: 0, total: 0 };
  $('kpiCritical').textContent = s.critical;
  $('kpiHigh').textContent = s.high;
  $('kpiMedium').textContent = s.medium;
  $('kpiLow').textContent = s.low;

  for (const pill of document.querySelectorAll('.kpi-pill')) {
    pill.classList.toggle('active', pill.dataset.sev === state.activeSev);
  }

  const list = $('findingsList');
  list.innerHTML = '';

  if (!ws || !report) {
    $('visibleCount').textContent = '0 条';
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.innerHTML = state.scanningWsId === ws?.id
      ? '<h4>正在离线分析源码...</h4><p>扫描完成后结果会立即显示在这里</p>'
      : '<h4>尚未扫描此工作区</h4><p>点击右上角「开始扫描」启动纯本地静态污点审计</p>';
    list.appendChild(empty);
    state.currentFiltered = [];
    renderInspector(null);
    return;
  }

  const filtered = getFilteredFindings();
  state.currentFiltered = filtered;
  $('visibleCount').textContent = `${filtered.length} / ${report.findings.length} 条`;

  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.innerHTML = report.findings.length
      ? '<h4>当前筛选条件下无匹配条目</h4><p>可放宽严重度、规则类型或取消勾选「隐藏已忽略」</p>'
      : `<h4>未发现风险线索（已扫 ${report.files} 个文件）</h4><p>提示：静态扫描 0 发现不代表不存在业务逻辑或运行时漏洞</p>`;
    list.appendChild(empty);
    renderInspector(null);
    return;
  }

  const ignoredSet = new Set(ws.ignoredFingerprints || []);
  let selected = filtered.find(f => f.fingerprint === state.selectedFindingFp) || filtered[0];
  state.selectedFindingFp = selected.fingerprint;

  for (const f of filtered) {
    const row = document.createElement('div');
    const isIgnored = ignoredSet.has(f.fingerprint);
    row.className = 'finding-row' + (f.fingerprint === selected.fingerprint ? ' active' : '') + (isIgnored ? ' ignored' : '');
    row.dataset.fp = f.fingerprint;

    const bar = document.createElement('div');
    bar.className = `sev-bar ${f.sev}`;

    const main = document.createElement('div');
    main.className = 'finding-main';

    const top = document.createElement('div');
    top.className = 'finding-top';
    const title = document.createElement('span');
    title.className = 'finding-title';
    title.textContent = f.name;
    const ruleMeta = getRuleMeta(f.rule);
    const rTag = document.createElement('span');
    rTag.className = `tag ${ruleMeta.cls}`;
    rTag.textContent = ruleMeta.label;
    top.append(title, rTag);

    if (f.isNew) {
      const nTag = document.createElement('span');
      nTag.className = 'tag tag-new';
      nTag.textContent = '新增';
      top.append(nTag);
    }
    if (isIgnored) {
      const iTag = document.createElement('span');
      iTag.className = 'tag';
      iTag.textContent = '已忽略';
      top.append(iTag);
    }

    const loc = document.createElement('div');
    loc.className = 'finding-loc mono';
    const chainHint = f.source?.file ? ` ← ${f.source.file}:${f.source.line}` : (f.source ? ` ← L${f.source.line}` : '');
    loc.textContent = `${f.file}:${f.line}${chainHint}`;

    const snip = document.createElement('div');
    snip.className = 'finding-snippet mono';
    snip.textContent = (f.code || '').trim();

    main.append(top, loc, snip);
    row.append(bar, main);
    row.addEventListener('click', () => {
      state.selectedFindingFp = f.fingerprint;
      state.selectedStepIdx = 0;
      renderFindingsList();
    });
    list.appendChild(row);
  }

  renderInspector(selected);
}

function buildSteps(f) {
  const steps = [];
  const ws = currentWorkspace();
  const isArchive = Boolean(f.archive_path);
  const sinkTarget = isArchive
    ? { archivePath: f.archive_path, archiveEntry: f.archive_entry || f.file }
    : { targetFile: f.absolute_path || f.file };

  if (f.source) {
    const srcRel = f.source.file || f.file;
    const srcTarget = isArchive
      ? { archivePath: f.archive_path, archiveEntry: srcRel }
      : { targetFile: f.source.file ? srcRel : (f.absolute_path || f.file) };
    steps.push({
      kind: 'source',
      title: `① 污点来源 · ${f.source.label || '外部输入'}${f.source.varName ? ` (${f.source.varName})` : ''}`,
      loc: `${srcRel}:${f.source.line}`,
      code: f.source.code || '',
      line: f.source.line,
      ...srcTarget
    });
  }
  if (f.callsite) {
    const callTarget = isArchive
      ? { archivePath: f.archive_path, archiveEntry: f.callsite.file }
      : { targetFile: f.callsite.file };
    steps.push({
      kind: 'callsite',
      title: '② 跨文件调用点',
      loc: `${f.callsite.file}:${f.callsite.line}`,
      code: f.callsite.code || '',
      line: f.callsite.line,
      ...callTarget
    });
  }
  const num = steps.length === 2 ? '③' : steps.length === 1 ? '②' : '①';
  steps.push({
    kind: 'sink',
    title: `${num} 危险触发点 · ${f.name}`,
    loc: `${f.file}:${f.line}`,
    code: f.code || '',
    line: f.line,
    ...sinkTarget
  });
  return { steps, ws };
}

function renderInspector(f) {
  const ws = currentWorkspace();
  if (!f || !ws) {
    $('inspectorEmpty').classList.remove('hidden');
    $('inspectorBody').classList.add('hidden');
    return;
  }
  $('inspectorEmpty').classList.add('hidden');
  $('inspectorBody').classList.remove('hidden');

  const sevEl = $('inspSev');
  sevEl.className = `sev-badge ${f.sev}`;
  sevEl.textContent = SEV_LABEL[f.sev] || f.sev;

  const ruleMeta = getRuleMeta(f.rule);
  $('inspRule').className = `tag ${ruleMeta.cls}`;
  $('inspRule').textContent = ruleMeta.label;
  $('inspCat').textContent = state.engineInfo?.categoryLabels?.[f.cat] || f.cat;
  $('inspNew').classList.toggle('hidden', !f.isNew);
  $('inspTitle').textContent = f.name;
  $('inspFix').textContent = f.fix || '请结合业务上下文核实并做输入校验/参数化处理。';

  const ignored = (ws.ignoredFingerprints || []).includes(f.fingerprint);
  $('btnInspIgnore').textContent = ignored ? '恢复显示' : '标记误报';

  const { steps } = buildSteps(f);
  // 默认聚焦在触发点（最后一步），方便第一眼看漏洞行；点击步骤可切回来源或调用点。
  if (state.selectedStepIdx >= steps.length) state.selectedStepIdx = steps.length - 1;
  const activeIdx = state.selectedStepIdx === 0 && steps.length > 1 && !renderInspector._manualStep
    ? steps.length - 1
    : state.selectedStepIdx;
  state.selectedStepIdx = activeIdx;
  renderInspector._manualStep = false;

  const stepsWrap = $('chainSteps');
  stepsWrap.innerHTML = '';
  steps.forEach((step, idx) => {
    const btn = document.createElement('button');
    btn.className = 'chain-step' + (idx === activeIdx ? ' active' : '');
    const head = document.createElement('div');
    head.className = 'chain-step-head';
    const t = document.createElement('span');
    t.textContent = step.title;
    const loc = document.createElement('span');
    loc.className = 'chain-step-loc mono';
    loc.textContent = step.loc;
    head.append(t, loc);

    const code = document.createElement('div');
    code.className = 'chain-step-code mono';
    code.textContent = step.code.trim();
    btn.append(head, code);

    btn.addEventListener('click', () => {
      state.selectedStepIdx = idx;
      renderInspector._manualStep = true;
      renderInspector(f);
    });
    stepsWrap.appendChild(btn);
  });

  loadCodePreview(ws.id, steps[activeIdx]);
}

async function loadCodePreview(workspaceId, step) {
  const viewer = $('codeViewer');
  $('codeFilePath').textContent = step.loc;
  $('codeLineBadge').textContent = `L${step.line}`;
  viewer.innerHTML = '<div style="padding:12px;color:var(--text-dim)">加载源码中...</div>';

  try {
    const data = await api.readExcerpt({
      workspaceId,
      targetFile: step.targetFile,
      archivePath: step.archivePath,
      archiveEntry: step.archiveEntry,
      line: step.line,
      radius: 12
    });
    $('codeFilePath').textContent = data.displayPath;
    viewer.innerHTML = '';
    const hlClass = step.kind === 'source' ? 'hl-source' : step.kind === 'callsite' ? 'hl-callsite' : 'hl-sink';
    for (const row of data.lines) {
      const div = document.createElement('div');
      div.className = 'code-line' + (row.num === data.targetLine ? ` ${hlClass}` : '');
      const num = document.createElement('span');
      num.className = 'line-num';
      num.textContent = row.num;
      const txt = document.createElement('span');
      txt.className = 'line-text';
      txt.textContent = row.text;
      div.append(num, txt);
      viewer.appendChild(div);
      if (row.num === data.targetLine) {
        requestAnimationFrame(() => div.scrollIntoView({ block: 'center', behavior: 'instant' }));
      }
    }
    loadCodePreview._lastStep = { workspaceId, step, revealPath: data.revealPath };
  } catch (err) {
    viewer.innerHTML = '';
    const errEl = document.createElement('div');
    errEl.style.padding = '12px';
    errEl.style.color = '#fca5a5';
    errEl.textContent = err?.message || String(err);
    viewer.appendChild(errEl);
  }
}

async function selectWorkspace(workspaceId) {
  state.selectedWsId = workspaceId;
  state.activeSev = '';
  state.selectedFindingFp = null;
  state.selectedStepIdx = 0;
  $('searchInput').value = '';
  $('ruleFilter').value = '';
  $('catFilter').value = '';
  if (!state.reports.has(workspaceId)) {
    const cached = await api.getCachedReport(workspaceId);
    if (cached.report) state.reports.set(workspaceId, cached.report);
  }
  populateCategoryOptions(currentReport());
  renderAll();
}

async function runScan(workspaceId) {
  const ws = state.workspaces.find(w => w.id === workspaceId);
  if (!ws) return;
  if (state.scanningWsId === ws.id) {
    await api.cancelScan();
    return;
  }
  const extraExcludes = $('inputExcludes').value
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  state.scanningWsId = ws.id;
  $('progressText').textContent = '正在扫描...';
  $('progressFile').textContent = '';
  renderAll();

  try {
    const res = await api.startScan({
      workspaceId: ws.id,
      preset: ws.preset || 'recommended',
      extraExcludes,
      customRules: ws.customRules || [],
      vendor: $('chkVendor').checked
    });
    state.workspaces = res.state.workspaces;
    state.reports.set(ws.id, res.report);
    state.diffs.set(ws.id, res.diff);
    state.selectedFindingFp = null;
    state.selectedStepIdx = 0;
    populateCategoryOptions(res.report);
    const s = res.report.summary;
    showToast(`扫描完成：${res.report.files} 文件，命中 ${s.total} 条（${res.report.elapsed_ms}ms）`);
  } catch (err) {
    showToast(`扫描失败：${err.message || err}`, 4000);
  } finally {
    if (state.scanningWsId === ws.id) state.scanningWsId = null;
    renderAll();
  }
}

async function authorizeAndScan(mode) {
  const res = await api.authorizeDialog(mode);
  if (res.canceled || !res.added.length) return;
  state.workspaces = res.state.workspaces;
  const first = res.added[0];
  await selectWorkspace(first.id);
  await runScan(first.id);
}

function renderAll() {
  renderSidebar();
  renderWorkspaceHeader();
  renderFindingsList();
}

function bindEvents() {
  $('btnAddFolder').addEventListener('click', () => authorizeAndScan('dir'));
  $('btnWelcomeFolder').addEventListener('click', () => authorizeAndScan('dir'));
  $('btnAddFile').addEventListener('click', () => authorizeAndScan('file'));
  $('btnWelcomeFile').addEventListener('click', () => authorizeAndScan('file'));

  $('btnTheme').addEventListener('click', async () => {
    const next = state.theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    await api.setTheme(next);
  });

  $('btnRevealWs').addEventListener('click', () => {
    const ws = currentWorkspace();
    if (ws) api.revealInFinder(ws.id, ws.path);
  });

  $('presetControl').addEventListener('click', async e => {
    const btn = e.target.closest('.seg-btn');
    const ws = currentWorkspace();
    if (!btn || !ws) return;
    const res = await api.updateWorkspaceOptions(ws.id, { preset: btn.dataset.preset });
    state.workspaces = res.state.workspaces;
    renderWorkspaceHeader();
  });

  $('btnAdvancedToggle').addEventListener('click', () => {
    $('advancedDrawer').classList.toggle('hidden');
  });

  $('btnPickRules').addEventListener('click', async () => {
    const ws = currentWorkspace();
    if (!ws) return;
    const res = await api.pickRuleFile();
    if (res.canceled || !res.paths.length) return;
    const merged = [...new Set([...(ws.customRules || []), ...res.paths])];
    const upd = await api.updateWorkspaceOptions(ws.id, { customRules: merged });
    state.workspaces = upd.state.workspaces;
    renderWorkspaceHeader();
  });

  $('btnScan').addEventListener('click', () => {
    const ws = currentWorkspace();
    if (ws) runScan(ws.id);
  });

  $('btnExport').addEventListener('click', e => {
    e.stopPropagation();
    $('exportMenu').classList.toggle('hidden');
  });
  document.addEventListener('click', () => $('exportMenu').classList.add('hidden'));
  $('exportMenu').addEventListener('click', async e => {
    const btn = e.target.closest('button[data-export]');
    const ws = currentWorkspace();
    if (!btn || !ws) return;
    $('exportMenu').classList.add('hidden');
    try {
      const res = await api.exportReport({
        workspaceId: ws.id,
        format: btn.dataset.export,
        hideIgnored: $('chkHideIgnored').checked
      });
      if (!res.canceled && res.savedPath) showToast(`已导出：${res.savedPath.split(/[\\/]/).pop()}`);
    } catch (err) {
      showToast(`导出失败：${err.message || err}`, 3500);
    }
  });

  for (const pill of document.querySelectorAll('.kpi-pill')) {
    pill.addEventListener('click', () => {
      state.activeSev = state.activeSev === pill.dataset.sev ? '' : pill.dataset.sev;
      renderFindingsList();
    });
  }

  $('searchInput').addEventListener('input', () => renderFindingsList());
  $('ruleFilter').addEventListener('change', () => renderFindingsList());
  $('catFilter').addEventListener('change', () => renderFindingsList());
  $('chkHideIgnored').addEventListener('change', () => renderFindingsList());

  $('btnInspReveal').addEventListener('click', () => {
    const ctx = loadCodePreview._lastStep;
    if (ctx?.revealPath) api.revealInFinder(ctx.workspaceId, ctx.revealPath);
  });

  $('btnInspEditor').addEventListener('click', () => {
    const ctx = loadCodePreview._lastStep;
    if (ctx?.revealPath) api.openInEditor(ctx.workspaceId, ctx.revealPath, ctx.step.line);
  });

  $('btnInspCopy').addEventListener('click', async () => {
    const f = state.currentFiltered.find(x => x.fingerprint === state.selectedFindingFp);
    if (!f) return;
    const lines = [
      `[${SEV_LABEL[f.sev] || f.sev}] ${f.name} (${f.cat} · ${getRuleMeta(f.rule).label})`,
      `- 触发位置: ${f.file}:${f.line}`
    ];
    if (f.source) lines.push(`- 污点来源: ${f.source.file ? `${f.source.file}:` : 'L'}${f.source.line} (${f.source.label || ''})`);
    if (f.callsite) lines.push(`- 调用点: ${f.callsite.file}:${f.callsite.line}`);
    lines.push(`- 代码: ${(f.code || '').trim()}`);
    if (f.fix) lines.push(`- 修复建议: ${f.fix}`);
    await navigator.clipboard.writeText(lines.join('\n'));
    showToast('已复制漏洞摘要到剪贴板');
  });

  $('btnInspIgnore').addEventListener('click', async () => {
    const ws = currentWorkspace();
    const f = state.currentFiltered.find(x => x.fingerprint === state.selectedFindingFp);
    if (!ws || !f) return;
    const res = await api.toggleIgnore(ws.id, f.fingerprint);
    state.workspaces = res.state.workspaces;
    renderFindingsList();
  });

  // Keyboard navigation
  document.addEventListener('keydown', e => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (!state.currentFiltered.length) return;
    e.preventDefault();
    const idx = state.currentFiltered.findIndex(f => f.fingerprint === state.selectedFindingFp);
    const nextIdx = e.key === 'ArrowDown'
      ? Math.min(state.currentFiltered.length - 1, idx + 1)
      : Math.max(0, idx - 1);
    state.selectedFindingFp = state.currentFiltered[nextIdx].fingerprint;
    state.selectedStepIdx = 0;
    renderFindingsList();
    const el = $('findingsList').querySelector(`[data-fp="${CSS.escape(state.selectedFindingFp)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  });

  // Drag & Drop folder/ZIP authorization
  window.addEventListener('dragenter', e => {
    e.preventDefault();
    state.dragDepth++;
    $('dropOverlay').classList.remove('hidden');
  });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('dragleave', () => {
    state.dragDepth = Math.max(0, state.dragDepth - 1);
    if (state.dragDepth === 0) $('dropOverlay').classList.add('hidden');
  });
  window.addEventListener('drop', async e => {
    e.preventDefault();
    state.dragDepth = 0;
    $('dropOverlay').classList.add('hidden');
    const files = e.dataTransfer?.files;
    if (!files || !files.length) return;
    const res = await api.authorizeDroppedFiles(files);
    if (!res.added.length) {
      showToast('未识别到有效的本地目录或源码文件');
      return;
    }
    state.workspaces = res.state.workspaces;
    await selectWorkspace(res.added[0].id);
    await runScan(res.added[0].id);
  });

  // Progress listener
  api.onScanProgress(update => {
    if (update.workspaceId !== state.selectedWsId) return;
    const sec = (update.elapsedMs / 1000).toFixed(1);
    $('progressText').textContent = `已扫描 ${update.files} 个文件 · 跳过 ${update.skipped} 个 · ${sec}s`;
    if (update.current_file) $('progressFile').textContent = update.current_file;
  });
}

async function init() {
  bindEvents();
  const boot = await api.bootstrap();
  document.documentElement.setAttribute('data-platform', boot.platform || 'darwin');
  const explorerLabel = boot.platform === 'darwin' ? 'Finder' : '文件目录';
  $('btnInspReveal').textContent = explorerLabel;
  $('btnRevealWs').title = `在${explorerLabel}中显示`;
  state.engineInfo = boot.engineInfo;
  state.workspaces = boot.state.workspaces || [];
  setTheme(boot.state.theme || 'dark');

  $('engineStatus').textContent = `v${boot.engineInfo.version} · ${boot.engineInfo.sum} 规则 · 离线无 LLM`;
  $('welcomePills').innerHTML = [
    '纯本地离线',
    '零 LLM · 零上传',
    `${boot.engineInfo.sum} 条规则 · ${Object.keys(boot.engineInfo.languages).length} 语言`,
    '跨文件污点 + 护栏审计'
  ].map(t => `<span class="pill">${t}</span>`).join('');

  if (state.workspaces.length) {
    await selectWorkspace(state.workspaces[0].id);
  } else {
    renderAll();
  }
}

init().catch(err => {
  showToast(`初始化失败：${err.message || err}`, 5000);
});
