import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const Y = new Vector3(0, 1, 0);
const axes = {
  '+X': new Vector3(1, 0, 0), '-X': new Vector3(-1, 0, 0),
  '+Y': Y, '-Y': new Vector3(0, -1, 0),
  '+Z': new Vector3(0, 0, 1), '-Z': new Vector3(0, 0, -1),
};
const allowed = /\.(obj|mtl|png|jpe?g|webp|bmp|gif)$/i;
const byteLimit = 160 * 1024 * 1024;

export function normalizePath(path) {
  const parts = [];
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

export function readZip(bytes) {
  if (bytes.byteLength > byteLimit) throw new Error('ZIPは160 MB以下にしてください。');
  let unpacked = 0;
  const assets = new Map();
  const contents = unzipSync(bytes, {
    filter: ({ name, originalSize }) => {
      if (!allowed.test(name)) return false;
      unpacked += originalSize;
      if (unpacked > byteLimit) throw new Error('展開後の素材は160 MB以下にしてください。');
      return true;
    },
  });
  for (const [path, data] of Object.entries(contents)) {
    const name = normalizePath(path);
    if (assets.has(name)) throw new Error('ZIP内に重複するファイル名があります。');
    assets.set(name, data);
  }
  const objs = [...assets.keys()].filter((name) => /\.obj$/i.test(name));
  if (objs.length !== 1) throw new Error('ZIPにはOBJを1つ入れてください。');
  const objName = objs[0];
  const text = strFromU8(assets.get(objName)).replace(/^\uFEFF/, '');
  const up = /^# Axis editor up: \+Y\s*$/m.test(text) ? '+Y' : '+Z';
  return { assets, objName, text, up };
}

export function orientation(up, yaw, pitch, roll) {
  const origin = new Quaternion().setFromUnitVectors(axes[up], Y);
  const adjustment = new Quaternion().setFromEuler(
    new Euler(...[pitch, yaw, roll].map(MathUtils.degToRad), 'YXZ'),
  );
  return adjustment.multiply(origin);
}

export function facingYaw(currentYaw, direction) {
  const elevationFromVertical = Math.atan2(Math.hypot(direction.x, direction.z), Math.abs(direction.y ?? 0));
  if (elevationFromVertical < 0.001) {
    throw new Error('正面に近い高さから見て、もう一度指定してください。');
  }
  const angle = MathUtils.radToDeg(Math.atan2(direction.x, direction.z));
  return Math.round(MathUtils.euclideanModulo(currentYaw - angle + 180, 360) * 10) / 10 - 180;
}

export function transformObj(text, quaternion, floorOffset) {
  const vector = new Vector3();
  return text.replace(/^([ \t]*)(v|vn)[ \t]+(\S+)[ \t]+(\S+)[ \t]+(\S+)([^\r\n]*)/gm,
    (line, spacing, kind, x, y, z, extra) => {
      const values = [x, y, z].map(Number);
      if (!values.every(Number.isFinite)) throw new Error('OBJに無効な座標があります。');
      vector.set(...values).applyQuaternion(quaternion);
      if (kind === 'v') vector.y += floorOffset;
      const coordinate = vector.toArray().map((value) => Number(value.toPrecision(13))).join(' ');
      return `${spacing}${kind} ${coordinate}${extra}`;
    });
}

export function exportZip(project, quaternion, floorOffset) {
  const files = Object.create(null);
  for (const [name, bytes] of project.assets) files[name] = [bytes, { level: 0 }];
  const obj = transformObj(project.text, quaternion, floorOffset);
  const markedObj = project.up === '+Y' ? obj : `# Axis editor up: +Y\n${obj}`;
  files[project.objName] = [strToU8(markedObj), { level: 6 }];
  return zipSync(files);
}
