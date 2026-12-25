'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const TARGET_DIR = path.resolve(__dirname, '../vendor/sourceaudit');
const COPY_ITEMS = [
  'package.json',
  'LICENSE',
  'bin',
  'lib',
  'engine',
  path.join('docs', 'custom-rules.example.json')
];

function isEngineDir(dir) {
  return Boolean(dir)
    && fs.existsSync(path.join(dir, 'lib', 'scanner.js'))
    && fs.existsSync(path.join(dir, 'lib', 'engine.js'));
}

function findExternalEngine() {
  const candidates = [
    process.env.SOURCEAUDIT_HOME,
    path.resolve(__dirname, '../../sourceaudit'),
    path.resolve(__dirname, '../node_modules/sourceaudit')
  ].filter(Boolean);

  const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const extraDirs = process.platform === 'win32'
    ? []
    : [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  const names = process.platform === 'win32' ? ['sourceaudit.cmd', 'sourceaudit'] : ['sourceaudit'];
  for (const dir of [...new Set([...pathEntries, ...extraDirs])]) {
    for (const name of names) {
      const binPath = path.join(dir, name);
      if (!fs.existsSync(binPath)) continue;
      try {
        const real = fs.realpathSync(binPath);
        candidates.push(path.resolve(path.dirname(real), '..'));
      } catch {}
    }
  }

  for (const dir of candidates) {
    if (path.resolve(dir) !== TARGET_DIR && isEngineDir(dir)) return dir;
  }
  if (isEngineDir(TARGET_DIR)) return TARGET_DIR;
  throw new Error('未找到 sourceaudit 核心引擎目录；请克隆 GeWu-academy/sourceaudit 到同级目录或设置 SOURCEAUDIT_HOME');
}

function main() {
  const srcRoot = findExternalEngine();
  if (path.resolve(srcRoot) === TARGET_DIR) {
    console.log(`prepare-engine: using existing bundled engine at ${TARGET_DIR}`);
    return;
  }

  // 验证上游引擎完整性，防止打包损坏副本。
  const engineJs = path.join(srcRoot, 'engine', 'awdpplus.js');
  const engineMeta = JSON.parse(fs.readFileSync(path.join(srcRoot, 'engine', 'ENGINE.json'), 'utf8'));
  const actualSha = crypto.createHash('sha256').update(fs.readFileSync(engineJs)).digest('hex');
  if (actualSha !== engineMeta.source_sha256) {
    throw new Error(`engine/awdpplus.js SHA-256 不一致：${actualSha} !== ${engineMeta.source_sha256}`);
  }

  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  fs.mkdirSync(TARGET_DIR, { recursive: true });

  for (const rel of COPY_ITEMS) {
    const from = path.join(srcRoot, rel);
    const to = path.join(TARGET_DIR, rel);
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true });
  }

  console.log(`prepare-engine: bundled sourceaudit from ${srcRoot} -> ${TARGET_DIR} (sha256 ${actualSha.slice(0, 12)})`);
}

main();
