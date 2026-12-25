'use strict';

const SEV_TEXT = { critical: '严重', high: '高危', medium: '中危', low: '低危' };
const RULE_TEXT = {
  awdpplus: '污点追踪',
  'awdpplus-static': '静态特征',
  'awdpplus-lowconf': '低置信提示',
  'sourceaudit-crossfile': '跨文件污点链',
  'sourceaudit-mybatis-xml': 'MyBatis XML',
  'sourceaudit-ext': '结构化检查',
  'sourceaudit-guard-audit': '护栏绕过审计'
};

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function ruleLabel(rule) {
  if (!rule) return '规则命中';
  if (rule.startsWith('custom:')) return `自定义 (${rule.slice(7)})`;
  return RULE_TEXT[rule] || rule;
}

function formatMarkdown(report, workspaceName, ignoredSet = new Set()) {
  const lines = [];
  lines.push(`# SourceAudit 扫描报告：${workspaceName}`);
  lines.push('');
  lines.push(`- **扫描时间**：${new Date().toLocaleString('zh-CN', { hour12: false })}`);
  lines.push(`- **目标路径**：${(report.targets || []).join(', ')}`);
  lines.push(`- **状态**：\`${report.status}\` · 文件数 \`${report.files}\`（跳过 \`${report.skipped}\`）· 耗时 \`${report.elapsed_ms}ms\``);
  lines.push(`- **语言分布**：${report.langStr || '无'}`);
  const s = report.summary || { critical: 0, high: 0, medium: 0, low: 0, total: 0 };
  lines.push(`- **汇总**：严重 ${s.critical} · 高危 ${s.high} · 中危 ${s.medium} · 低危 ${s.low} · 合计 ${s.total}`);
  lines.push('');
  lines.push('> 注：纯本地静态分析，不执行代码、不上传云端、不接入 LLM；结果需结合业务上下文人工复核。');
  lines.push('');

  const visible = (report.findings || []).filter(f => !ignoredSet.has(f.fingerprint));
  if (!visible.length) {
    lines.push('当前筛选条件下未发现问题。');
    return lines.join('\n') + '\n';
  }

  for (let i = 0; i < visible.length; i++) {
    const f = visible[i];
    lines.push(`## ${i + 1}. [${SEV_TEXT[f.sev] || f.sev}] ${f.name} (\`${f.cat}\` · ${ruleLabel(f.rule)})`);
    lines.push(`- **触发位置**：\`${f.file}:${f.line}\``);
    if (f.source) {
      const srcLoc = f.source.file ? `${f.source.file}:${f.source.line}` : `L${f.source.line}`;
      lines.push(`- **污点来源**：\`${srcLoc}\`（${f.source.label || ''}${f.source.varName ? ` · \`${f.source.varName}\`` : ''}）`);
    }
    if (f.callsite) {
      lines.push(`- **跨文件调用点**：\`${f.callsite.file}:${f.callsite.line}\``);
    }
    lines.push(`- **代码行**：\`${(f.code || '').replace(/`/g, '\\`')}\``);
    if (f.fix) lines.push(`- **修复建议**：${f.fix}`);
    lines.push('');
  }
  return lines.join('\n');
}

function formatHtml(report, workspaceName, ignoredSet = new Set()) {
  const s = report.summary || { critical: 0, high: 0, medium: 0, low: 0, total: 0 };
  const visible = (report.findings || []).filter(f => !ignoredSet.has(f.fingerprint));
  const rows = visible.map(f => {
    const srcText = f.source
      ? `${f.source.file ? `${f.source.file}:` : 'L'}${f.source.line} (${f.source.label || ''})`
      : '—';
    const callText = f.callsite ? `${f.callsite.file}:${f.callsite.line}` : '—';
    return `<tr data-sev="${escHtml(f.sev)}" data-cat="${escHtml(f.cat)}">
      <td><span class="sev sev-${escHtml(f.sev)}">${escHtml(SEV_TEXT[f.sev] || f.sev)}</span></td>
      <td><div class="title">${escHtml(f.name)}</div><div class="meta">${escHtml(f.cat)} · ${escHtml(ruleLabel(f.rule))}</div></td>
      <td class="mono">${escHtml(f.file)}:${escHtml(f.line)}</td>
      <td class="mono">${escHtml(srcText)}${f.callsite ? `<br><span class="meta">via ${escHtml(callText)}</span>` : ''}</td>
      <td><pre>${escHtml(f.code || '')}</pre><div class="fix">${escHtml(f.fix || '')}</div></td>
    </tr>`;
  }).join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>SourceAudit 报告 - ${escHtml(workspaceName)}</title>
<style>
  body { margin: 0; font: 13px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif; background: #0d0f12; color: #e6e9ef; padding: 28px; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  .sub { color: #94a3b8; margin-bottom: 18px; }
  .cards { display: flex; gap: 10px; margin-bottom: 18px; flex-wrap: wrap; }
  .card { background: #161920; border: 1px solid #262b36; border-radius: 10px; padding: 10px 16px; min-width: 90px; }
  .card b { display: block; font-size: 20px; }
  .toolbar { display: flex; gap: 8px; margin-bottom: 14px; }
  input, select { background: #161920; color: #e6e9ef; border: 1px solid #2a3140; border-radius: 8px; padding: 6px 10px; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; background: #13161c; border-radius: 10px; overflow: hidden; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #232834; vertical-align: top; }
  th { background: #181c24; color: #94a3b8; font-weight: 600; font-size: 12px; }
  .sev { display: inline-block; padding: 2px 8px; border-radius: 999px; font-weight: 600; font-size: 11px; }
  .sev-critical { background: rgba(239,68,68,.2); color: #fca5a5; }
  .sev-high { background: rgba(249,115,22,.2); color: #fdba74; }
  .sev-medium { background: rgba(234,179,8,.2); color: #fde047; }
  .sev-low { background: rgba(59,130,246,.2); color: #93c5fd; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; word-break: break-all; }
  .title { font-weight: 600; }
  .meta { color: #94a3b8; font-size: 11px; margin-top: 2px; }
  pre { margin: 0 0 4px; background: #0b0d10; padding: 6px 8px; border-radius: 6px; white-space: pre-wrap; word-break: break-all; font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; }
  .fix { color: #a7f3d0; font-size: 12px; }
</style>
</head>
<body>
  <h1>SourceAudit 静态审计报告 · ${escHtml(workspaceName)}</h1>
  <div class="sub">状态: ${escHtml(report.status)} · ${escHtml(report.files)} 文件（跳过 ${escHtml(report.skipped)}）· ${escHtml(report.elapsed_ms)}ms · ${escHtml(report.langStr || '')}</div>
  <div class="cards">
    <div class="card">严重<b>${s.critical}</b></div>
    <div class="card">高危<b>${s.high}</b></div>
    <div class="card">中危<b>${s.medium}</b></div>
    <div class="card">低危<b>${s.low}</b></div>
    <div class="card">可见条目<b>${visible.length}</b></div>
  </div>
  <div class="toolbar">
    <select id="sevFilter"><option value="">全部级别</option><option value="critical">严重</option><option value="high">高危</option><option value="medium">中危</option><option value="low">低危</option></select>
    <input id="q" placeholder="搜索文件名 / 漏洞 / 代码..." style="min-width:260px" />
  </div>
  <table>
    <thead><tr><th>级别</th><th>漏洞 / 规则</th><th>位置</th><th>污点来源</th><th>代码与建议</th></tr></thead>
    <tbody id="tbody">${rows || '<tr><td colspan="5">当前筛选条件下未发现问题。</td></tr>'}</tbody>
  </table>
<script>
const sevEl = document.getElementById('sevFilter');
const qEl = document.getElementById('q');
function apply() {
  const sev = sevEl.value, q = qEl.value.toLowerCase();
  for (const tr of document.querySelectorAll('#tbody tr[data-sev]')) {
    const okSev = !sev || tr.dataset.sev === sev;
    const okQ = !q || tr.textContent.toLowerCase().includes(q);
    tr.style.display = (okSev && okQ) ? '' : 'none';
  }
}
sevEl.onchange = apply; qEl.oninput = apply;
</script>
</body>
</html>`;
}

module.exports = { formatMarkdown, formatHtml, ruleLabel, SEV_TEXT };
