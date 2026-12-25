'use strict';

const fs = require('node:fs');
const path = require('node:path');

function normalizeForCompare(p) {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function isInsideOrEqual(candidatePath, authorizedRoot) {
  const target = normalizeForCompare(candidatePath);
  const root = normalizeForCompare(authorizedRoot);
  const a = process.platform === 'win32' ? target.toLowerCase() : target;
  const b = process.platform === 'win32' ? root.toLowerCase() : root;
  if (a === b) return true;
  const prefix = b.endsWith(path.sep) ? b : b + path.sep;
  return a.startsWith(prefix);
}

function isPathAuthorized(candidatePath, authorizedEntries) {
  if (!candidatePath || typeof candidatePath !== 'string') return false;
  if (!Array.isArray(authorizedEntries) || !authorizedEntries.length) return false;
  return authorizedEntries.some(entry => entry && entry.path && isInsideOrEqual(candidatePath, entry.path));
}

function detectTargetKind(targetPath) {
  const stat = fs.statSync(targetPath);
  if (stat.isDirectory()) return 'dir';
  if (/\.zip$/i.test(targetPath)) return 'zip';
  return 'file';
}

module.exports = {
  normalizeForCompare,
  isInsideOrEqual,
  isPathAuthorized,
  detectTargetKind
};
