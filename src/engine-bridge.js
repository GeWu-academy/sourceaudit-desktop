'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function isEngineDir(dir) {
  return Boolean(dir)
    && fs.existsSync(path.join(dir, 'lib', 'scanner.js'))
    && fs.existsSync(path.join(dir, 'lib', 'engine.js'));
}

function resolveFromInstalledBinary() {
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
        const root = path.resolve(path.dirname(real), '..');
        if (isEngineDir(root)) return root;
      } catch {}
    }
  }
  return null;
}

// 解析本地 sourceaudit 引擎目录：支持显式传入、环境变量、打包资源目录、随包目录、同级源码目录、node_modules 及 PATH 软链。
function resolveEngineRoot(explicitRoot = null) {
  const candidates = [
    explicitRoot,
    process.env.SOURCEAUDIT_HOME,
    process.resourcesPath ? path.join(process.resourcesPath, 'sourceaudit') : null,
    path.resolve(__dirname, '../vendor/sourceaudit'),
    path.resolve(__dirname, '../../sourceaudit'),
    path.resolve(__dirname, '../node_modules/sourceaudit'),
    resolveFromInstalledBinary()
  ].filter(Boolean);

  for (const dir of candidates) {
    if (isEngineDir(dir)) return dir;
  }
  throw new Error('未找到 sourceaudit 核心引擎目录；请克隆 GeWu-academy/sourceaudit 到同级目录或设置环境变量 SOURCEAUDIT_HOME');
}

function loadSourceAudit(explicitRoot = null) {
  const root = resolveEngineRoot(explicitRoot);
  const scanner = require(path.join(root, 'lib', 'scanner.js'));
  const engineMod = require(path.join(root, 'lib', 'engine.js'));
  const zipReader = require(path.join(root, 'lib', 'zip-reader.js'));
  const pkg = require(path.join(root, 'package.json'));
  const engine = scanner.getEngine();
  const engineStats = engineMod.stats(engine);
  return {
    root,
    pkg,
    scanner,
    engine,
    stats: engineStats,
    zipReader
  };
}

module.exports = { resolveEngineRoot, loadSourceAudit };
