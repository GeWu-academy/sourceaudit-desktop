'use strict';

const path = require('node:path');
const { execFileSync } = require('node:child_process');

// macOS 在 identity: null 时 electron-builder 会跳过重签，导致替换了 Info.plist/图标/资源后的
// Electron 原始签名失效（Apple Silicon 直接报“已损坏”）。这里在生成 dmg/zip 前补做标准 ad-hoc 签名并严格校验。
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  console.log(`after-pack: ad-hoc signing ${appPath}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
};
