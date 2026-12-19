import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { Vector3 } from 'three';
import { exportZip, facingYaw, orientation, readZip } from './model.js';

test('front selection rotates the view azimuth onto +Z and rejects a top view', () => {
  const yaw = facingYaw(20, new Vector3(1, 0.1, 0));
  const front = new Vector3(1, 0, 0).applyQuaternion(orientation('+Y', yaw - 20, 0, 0));
  assert.ok(front.distanceTo(new Vector3(0, 0, 1)) < 1e-10);
  assert.throws(() => facingYaw(0, new Vector3(0, 100, 0.01)), /正面/);
});

test('RealityScan ZIP preserves textures, topology and scale after rotation', () => {
  const source = readZip(zipSync({
    'mesh.obj': strToU8('mtllib mesh.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl avatar\nf 1/1 2/2 3/3\n'),
    'mesh.mtl': strToU8('newmtl avatar\nmap_Kd texture.png\n'),
    'texture.png': new Uint8Array([1, 2, 3]),
  }));
  const output = readZip(exportZip(source, orientation('+Z', 41, -4, 7), 24));
  assert.equal(output.up, '+Y');
  assert.equal(output.assets.size, 3);
  for (const [name, bytes] of output.assets) {
    if (name !== source.objName) assert.deepEqual(bytes, source.assets.get(name));
  }
  const topology = (text) => text.match(/^(f|vt) .+$/gm);
  assert.deepEqual(topology(output.text), topology(source.text));
  const firstTwo = (text) => text.match(/^v .+$/gm).slice(0, 2).map((line) =>
    new Vector3(...line.split(/\s+/).slice(1, 4).map(Number)));
  const [a, b] = firstTwo(source.text);
  const [c, d] = firstTwo(output.text);
  assert.ok(Math.abs(a.distanceTo(b) - c.distanceTo(d)) < 1e-8);
});
