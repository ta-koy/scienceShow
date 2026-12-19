const test = require('node:test');
const assert = require('node:assert/strict');
const { localTimestamp, outputPath } = require('./naming.cjs');

test('localTimestamp uses the local clock instead of UTC', () => {
  const date = new Date(2026, 11, 19, 11, 5, 9);
  assert.equal(localTimestamp(date), '20261219T110509');
});

test('outputPath keeps folder names with dots and strips only file extensions', () => {
  const date = new Date(2026, 11, 19, 11, 5, 9);
  const root = 'C:\\scienceShow';
  assert.equal(outputPath(root, 'C:\\capture\\photos.v2', 'images', date, () => false),
    'C:\\scienceShow\\output\\photos.v2-20261219T110509');
  assert.equal(outputPath(root, 'C:\\input\\T-Pose (1).fbx', 'fbx', date, () => false),
    'C:\\scienceShow\\output\\T-Pose (1)-20261219T110509');
});

test('outputPath avoids reusing an existing output folder', () => {
  const date = new Date(2026, 11, 19, 11, 5, 9);
  const taken = new Set(['C:\\scienceShow\\output\\run-20261219T110509', 'C:\\scienceShow\\output\\run-20261219T110509-2']);
  assert.equal(outputPath('C:\\scienceShow', 'C:\\photos\\run', 'images', date, (path) => taken.has(path)),
    'C:\\scienceShow\\output\\run-20261219T110509-3');
});
