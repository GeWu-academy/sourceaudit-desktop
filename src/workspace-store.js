'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeForCompare, detectTargetKind } = require('./path-guard');

const MAX_RECENT_WORKSPACES = 40;

function findingFingerprint(f) {
  const key = [
    f.file || '',
    f.line || 0,
    f.cat || '',
    f.rule || '',
    (f.code || '').trim().slice(0, 120),
    f.callsite ? `${f.callsite.file || ''}:${f.callsite.line || 0}` : ''
  ].join('|');
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
}

function defaultState() {
  return {
    version: 1,
    theme: 'dark',
    workspaces: []
  };
}

function createWorkspaceStore(filePath) {
  let state = defaultState();

  function load() {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && Array.isArray(parsed.workspaces)) {
          state = {
            version: 1,
            theme: parsed.theme === 'light' ? 'light' : 'dark',
            workspaces: parsed.workspaces
          };
        }
      }
    } catch {
      state = defaultState();
    }
    return state;
  }

  function save() {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  load();

  return {
    getState() {
      return {
        theme: state.theme,
        workspaces: state.workspaces.map(w => ({
          ...w,
          exists: fs.existsSync(w.path)
        }))
      };
    },

    setTheme(theme) {
      state.theme = theme === 'light' ? 'light' : 'dark';
      save();
      return state.theme;
    },

    authorize(rawPath) {
      const normalized = normalizeForCompare(rawPath);
      const kind = detectTargetKind(normalized);
      const existing = state.workspaces.find(w => w.path === normalized);
      if (existing) {
        existing.kind = kind;
        existing.name = path.basename(normalized) || normalized;
        save();
        return existing;
      }
      const entry = {
        id: crypto.randomUUID(),
        path: normalized,
        kind,
        name: path.basename(normalized) || normalized,
        addedAt: new Date().toISOString(),
        lastScanAt: null,
        lastStatus: null,
        lastSummary: null,
        lastFiles: 0,
        lastElapsedMs: 0,
        lastLangStr: '',
        lastFingerprints: [],
        ignoredFingerprints: [],
        customRules: [],
        preset: 'recommended',
        extraExcludes: []
      };
      state.workspaces.unshift(entry);
      if (state.workspaces.length > MAX_RECENT_WORKSPACES) {
        state.workspaces = state.workspaces.slice(0, MAX_RECENT_WORKSPACES);
      }
      save();
      return entry;
    },

    revoke(workspaceId) {
      const before = state.workspaces.length;
      state.workspaces = state.workspaces.filter(w => w.id !== workspaceId);
      if (state.workspaces.length !== before) save();
      return this.getState();
    },

    find(workspaceId) {
      return state.workspaces.find(w => w.id === workspaceId) || null;
    },

    updateOptions(workspaceId, patch) {
      const ws = this.find(workspaceId);
      if (!ws) return null;
      if (typeof patch.preset === 'string') ws.preset = patch.preset;
      if (Array.isArray(patch.extraExcludes)) ws.extraExcludes = patch.extraExcludes.filter(x => typeof x === 'string' && x.trim());
      if (Array.isArray(patch.customRules)) ws.customRules = patch.customRules.filter(x => typeof x === 'string' && x.trim());
      save();
      return ws;
    },

    recordScan(workspaceId, report) {
      const ws = this.find(workspaceId);
      if (!ws) return { newFingerprints: [], resolvedCount: 0, hasBaseline: false };
      const prevSet = new Set(ws.lastFingerprints || []);
      const hasBaseline = Boolean(ws.lastScanAt);
      const currentFps = (report.findings || []).map(findingFingerprint);
      const currentSet = new Set(currentFps);
      const newFingerprints = hasBaseline ? currentFps.filter(fp => !prevSet.has(fp)) : [];
      const resolvedCount = hasBaseline ? [...prevSet].filter(fp => !currentSet.has(fp)).length : 0;

      ws.lastScanAt = new Date().toISOString();
      ws.lastStatus = report.status;
      ws.lastSummary = report.summary;
      ws.lastFiles = report.files;
      ws.lastElapsedMs = report.elapsed_ms;
      ws.lastLangStr = report.langStr;
      ws.lastFingerprints = [...currentSet];
      save();
      return { newFingerprints: [...new Set(newFingerprints)], resolvedCount, hasBaseline };
    },

    toggleIgnore(workspaceId, fingerprint) {
      const ws = this.find(workspaceId);
      if (!ws) return [];
      const set = new Set(ws.ignoredFingerprints || []);
      if (set.has(fingerprint)) set.delete(fingerprint);
      else set.add(fingerprint);
      ws.ignoredFingerprints = [...set];
      save();
      return ws.ignoredFingerprints;
    }
  };
}

module.exports = { createWorkspaceStore, findingFingerprint };
