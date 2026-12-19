const test = require('node:test');
const assert = require('node:assert/strict');
const { isCapturePhoto } = require('./capture-photos.cjs');

test('isCapturePhoto accepts photos but skips generated mesh textures', () => {
  const file = (name) => ({ name, isFile: () => true });
  assert.equal(isCapturePhoto(file('100.jpg')), true);
  assert.equal(isCapturePhoto(file('100.JPEG')), true);
  assert.equal(isCapturePhoto(file('100.png')), true);
  assert.equal(isCapturePhoto(file('mesh_Model_5_u0_v0_diffuse.jpeg')), false);
  assert.equal(isCapturePhoto(file('mesh_Model.jpg')), false);
  assert.equal(isCapturePhoto(file('notes.txt')), false);
});
