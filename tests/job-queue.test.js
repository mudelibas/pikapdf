const test = require('node:test');
const assert = require('node:assert/strict');
const { JobQueue } = require('../src/main/job-queue');

const SETTINGS = { dpi: 150, grayscale: false, stripMetadata: false };
const tick = () => new Promise((r) => setImmediate(r));

/** Fake runner: every call is recorded and resolved/rejected by the test. */
function fakeRunner() {
  const calls = [];
  const run = (inputPath, settings, onProgress, signal) =>
    new Promise((resolve, reject) => {
      calls.push({ inputPath, settings, onProgress, signal, resolve, reject });
    });
  return { calls, run };
}

function makeQueue(opts = {}) {
  const runner = fakeRunner();
  const removed = [];
  const q = new JobQueue({
    concurrency: opts.concurrency ?? 2,
    run: runner.run,
    statSize: () => 1000,
    removeDir: (d) => removed.push(d),
  });
  q.setSettings(SETTINGS);
  return { q, runner, removed };
}

test('never runs more than `concurrency` jobs at once', async () => {
  const { q, runner } = makeQueue({ concurrency: 2 });
  q.add(['/a.pdf', '/b.pdf', '/c.pdf', '/d.pdf']);
  await tick();
  assert.equal(runner.calls.length, 2);
  assert.equal(q.list().filter((j) => j.status === 'running').length, 2);
  runner.calls[0].resolve({ outputPath: '/t1/o.pdf', tempDir: '/t1', size: 400 });
  await tick();
  assert.equal(runner.calls.length, 3);
  assert.equal(q.list().filter((j) => j.status === 'running').length, 2);
});

test('done job exposes sizes; progress updates page/total', async () => {
  const { q, runner } = makeQueue();
  const [job] = q.add(['/a.pdf']);
  await tick();
  runner.calls[0].onProgress({ total: 4 });
  runner.calls[0].onProgress({ page: 2 });
  assert.equal(q.get(job.id).totalPages, 4);
  assert.equal(q.get(job.id).page, 2);
  runner.calls[0].resolve({ outputPath: '/t/o.pdf', tempDir: '/t', size: 400 });
  await tick();
  const v = q.list()[0];
  assert.equal(v.status, 'done');
  assert.equal(v.originalSize, 1000);
  assert.equal(v.compressedSize, 400);
  assert.equal(q.get(job.id).outputPath, '/t/o.pdf');
  assert.equal(v.outputPath, undefined, 'internal fields stay out of JobView');
});

test('output >= original becomes optimized and its temp dir is removed', async () => {
  const { q, runner, removed } = makeQueue();
  const [job] = q.add(['/a.pdf']);
  await tick();
  runner.calls[0].resolve({ outputPath: '/t/o.pdf', tempDir: '/t', size: 1000 });
  await tick();
  assert.equal(q.get(job.id).status, 'optimized');
  assert.equal(q.get(job.id).outputPath, null);
  assert.deepEqual(removed, ['/t']);
});

test('a failing job becomes error and the queue continues', async () => {
  const { q, runner } = makeQueue({ concurrency: 1 });
  const [a, b] = q.add(['/a.pdf', '/b.pdf']);
  await tick();
  runner.calls[0].reject(Object.assign(new Error('pw'), { code: 'ENCRYPTED', detail: 'needs password' }));
  await tick();
  assert.equal(q.get(a.id).status, 'error');
  assert.equal(q.get(a.id).errorCode, 'ENCRYPTED');
  assert.equal(q.get(a.id).errorDetail, 'needs password');
  assert.equal(q.get(b.id).status, 'running');
});

test('adding the same path twice creates one job', () => {
  const { q } = makeQueue();
  q.add(['/a.pdf']);
  const second = q.add(['/a.pdf', '/b.pdf']);
  assert.equal(second.length, 1);
  assert.equal(q.list().length, 2);
});

test('setSettings aborts running work and ignores its late result', async () => {
  const { q, runner, removed } = makeQueue({ concurrency: 1 });
  const [job] = q.add(['/a.pdf']);
  await tick();
  const first = runner.calls[0];
  q.setSettings({ ...SETTINGS, dpi: 72 });
  await tick();
  assert.equal(first.signal.aborted, true);
  assert.equal(runner.calls.length, 2);
  assert.equal(runner.calls[1].settings.dpi, 72);
  first.resolve({ outputPath: '/old/o.pdf', tempDir: '/old', size: 100 });
  await tick();
  assert.equal(q.get(job.id).status, 'running', 'stale result not applied');
  assert.ok(removed.includes('/old'), 'stale temp dir cleaned');
  runner.calls[1].resolve({ outputPath: '/new/o.pdf', tempDir: '/new', size: 200 });
  await tick();
  assert.equal(q.get(job.id).compressedSize, 200);
});

test('setSettings re-runs finished unsaved jobs but not saved ones', async () => {
  const { q, runner, removed } = makeQueue({ concurrency: 2 });
  const [a, b] = q.add(['/a.pdf', '/b.pdf']);
  await tick();
  runner.calls[0].resolve({ outputPath: '/ta/o.pdf', tempDir: '/ta', size: 100 });
  runner.calls[1].resolve({ outputPath: '/tb/o.pdf', tempDir: '/tb', size: 100 });
  await tick();
  q.markSaved(b.id, '/out/b-pikapdf.pdf');
  q.setSettings({ ...SETTINGS, grayscale: true });
  await tick();
  assert.equal(runner.calls.length, 3);
  assert.equal(runner.calls[2].inputPath, '/a.pdf');
  assert.ok(removed.includes('/ta'), 'old output of re-run job removed');
  assert.equal(q.get(b.id).savedPath, '/out/b-pikapdf.pdf');
  assert.equal(q.get(b.id).status, 'done');
});

test('remove() aborts a running job, emits removed, cleans late result', async () => {
  const { q, runner, removed } = makeQueue();
  const [job] = q.add(['/a.pdf']);
  await tick();
  const ids = [];
  q.on('removed', (id) => ids.push(id));
  q.remove(job.id);
  assert.equal(runner.calls[0].signal.aborted, true);
  assert.deepEqual(ids, [job.id]);
  assert.equal(q.get(job.id), undefined);
  runner.calls[0].resolve({ outputPath: '/late/o.pdf', tempDir: '/late', size: 100 });
  await tick();
  assert.ok(removed.includes('/late'));
  assert.equal(q.list().length, 0);
});

test('aborted runner rejection does not mark the job as error', async () => {
  const { q, runner } = makeQueue({ concurrency: 1 });
  const [job] = q.add(['/a.pdf']);
  await tick();
  q.setSettings({ ...SETTINGS, dpi: 300 });
  runner.calls[0].reject(Object.assign(new Error('aborted'), { code: 'ABORTED' }));
  await tick();
  assert.equal(q.get(job.id).status, 'running');
});

test('emits update events with JobView', async () => {
  const { q } = makeQueue();
  const seen = [];
  q.on('update', (v) => seen.push(v.status));
  q.add(['/a.pdf']);
  await tick();
  assert.deepEqual(seen.slice(0, 2), ['queued', 'running']);
});

test('clear() and dispose() abort everything and remove temp dirs', async () => {
  const { q, runner, removed } = makeQueue({ concurrency: 2 });
  q.add(['/a.pdf', '/b.pdf']);
  await tick();
  runner.calls[0].resolve({ outputPath: '/ta/o.pdf', tempDir: '/ta', size: 100 });
  await tick();
  q.clear();
  assert.equal(q.list().length, 0);
  assert.ok(removed.includes('/ta'));
  assert.equal(runner.calls[1].signal.aborted, true);
  q.add(['/c.pdf']);
  await tick();
  q.dispose();
  assert.equal(runner.calls.at(-1).signal.aborted, true);
});

test('dispose() waits for aborted runs to settle and removes finished temp dirs', async () => {
  const removed = [];
  let settled = false;
  const q = new JobQueue({
    concurrency: 2,
    run: (p, s, onProgress, signal) => p === '/a.pdf'
      ? Promise.resolve({ outputPath: '/ta/o.pdf', tempDir: '/ta', size: 100 })
      : new Promise((_, reject) => signal.addEventListener('abort', () =>
          setTimeout(() => { settled = true; reject(Object.assign(new Error('x'), { code: 'ABORTED' })); }, 20))),
    statSize: () => 1000,
    removeDir: (d) => removed.push(d),
  });
  q.setSettings(SETTINGS);
  q.add(['/a.pdf', '/b.pdf']);
  await tick(); await tick();
  await q.dispose(1000);
  assert.equal(settled, true, 'waited for the killed process');
  assert.ok(removed.includes('/ta'));
});
