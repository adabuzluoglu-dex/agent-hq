// One more processor core for our own AI's learning: it reads its share of a
// batch and leaves its gradients where the main thread (mind.js) adds them up.
import { parentPort, workerData } from 'node:worker_threads';
import { Net } from './net.js';

const { cfg, p, g, data } = workerData;
const net = new Net(cfg, { arrays: { p: new Float32Array(p), g: new Float32Array(g) } });
const tokens = new Uint16Array(data); // (token numbers fit in 16 bits)

parentPort.on('message', ({ offsets, T, scale }) => {
  net.g.fill(0);
  let loss = 0;
  for (const at of offsets) loss += net.sequence(tokens.subarray(at, at + T), tokens.subarray(at + 1, at + T + 1), T, { scale });
  parentPort.postMessage({ loss });
});
