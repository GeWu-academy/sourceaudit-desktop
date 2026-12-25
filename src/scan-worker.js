'use strict';

const { parentPort, workerData } = require('node:worker_threads');
const { loadSourceAudit } = require('./engine-bridge');

const controller = new AbortController();

parentPort.on('message', msg => {
  if (msg && msg.type === 'cancel') {
    controller.abort();
  }
});

async function main() {
  const { targets, options, engineRoot } = workerData;
  const { scanner } = loadSourceAudit(engineRoot);
  let lastSent = 0;

  const report = await scanner.scanPaths(targets, {
    ...options,
    signal: controller.signal,
    onProgress(update) {
      const now = Date.now();
      if (update.phase !== 'scanning' || now - lastSent >= 80) {
        lastSent = now;
        parentPort.postMessage({ type: 'progress', update });
      }
    }
  });
  parentPort.postMessage({ type: 'done', report });
}

main()
  .catch(error => {
    parentPort.postMessage({ type: 'error', message: error?.message || String(error) });
  })
  .finally(() => {
    parentPort.close();
  });
