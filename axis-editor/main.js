import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { strFromU8 } from 'fflate';
import { exportZip, facingYaw, normalizePath, orientation, readZip } from './model.js';
import './style.css';

const el = (id) => document.getElementById(id);
const canvas = el('canvas');
const viewer = canvas.parentElement;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(37, 1, 0.001, 1000);
const viewingDirections = {
  front: new THREE.Vector3(0, 0, 1),
  side: new THREE.Vector3(1, 0, 0),
  top: new THREE.Vector3(0, 1, 0),
};
const panes = [...canvas.querySelectorAll('[data-camera]')].map((element) => {
  const name = element.dataset.camera;
  const viewCamera = name === 'free' ? camera : new THREE.OrthographicCamera();
  if (name === 'top') viewCamera.up.set(0, 0, -1);
  return { name, element, camera: viewCamera, viewport: null };
});
const freePane = panes.find((pane) => pane.name === 'free');
const state = { angles: { yaw: 0, pitch: 0, roll: 0 }, project: null, model: null, urls: [], loadId: 0 };
const workflowToken = new URLSearchParams(location.search).get('workflow');
const workflowUrl = /^[a-f0-9]{48}$/.test(workflowToken ?? '') ? `/workflow/${workflowToken}/model` : null;
const measuring = Boolean(workflowUrl && new URLSearchParams(location.search).get('mode') === 'measure');
const markers = new THREE.Group();
const points = [];
const raycaster = new THREE.Raycaster();
let pointerStart;
let renderer;
let orbit;
let grid;
let axes;
let framing = { distance: 5, height: 0 };
let floorOffset = 0;
let modelSize = new THREE.Vector3(1.5, 1.5, 1.5);
let modelHeight = 0;

function status(message, error = false) {
  el('status').textContent = message;
  el('status').classList.toggle('error', error);
}

for (const [name, title] of Object.entries({ yaw: '正面の回転（Y）', pitch: '前後の傾き（X）', roll: '左右の傾き（Z）' })) {
  const row = document.createElement('div');
  row.className = 'angle';
  row.innerHTML = `<label for="${name}-range">${title}</label>
    <input type="range" id="${name}-range" min="-180" max="180" step="0.1" value="0">
    <input type="number" id="${name}-number" aria-label="${title}・度" min="-180" max="180" step="0.1" value="0">`;
  el('angles').append(row);
  el(`${name}-range`).addEventListener('input', (event) => setAngle(name, event.target.valueAsNumber));
  const number = el(`${name}-number`);
  number.addEventListener('input', () => {
    if (number.validity.valid && Number.isFinite(number.valueAsNumber)) {
      setAngle(name, number.valueAsNumber, false);
    }
  });
  number.addEventListener('change', () => setAngle(name, Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : state.angles[name]));
}

function setAngle(name, degrees, syncNumber = true) {
  const value = THREE.MathUtils.clamp(degrees, -180, 180);
  state.angles[name] = value;
  el(`${name}-range`).value = value;
  if (syncNumber) el(`${name}-number`).value = value;
  updateModel();
}

function updateModel(fit = false) {
  if (!state.model) return;
  const { yaw, pitch, roll } = state.angles;
  state.model.quaternion.copy(orientation(el('up').value, yaw, pitch, roll));
  state.model.position.set(0, 0, 0);
  const bounds = new THREE.Box3().setFromObject(state.model, true);
  const center = bounds.getCenter(new THREE.Vector3());
  floorOffset = el('floor').checked ? -bounds.min.y : 0;
  // X/Z are centered only in the preview. OBJ export retains the model's origin.
  state.model.position.set(-center.x, floorOffset, -center.z);
  modelSize = bounds.getSize(new THREE.Vector3());
  modelHeight = center.y + floorOffset;
  updateFixedViews();
  if (!fit) return;
  fitFreeView();
}

function fitFreeView() {
  if (!state.model) return;
  const radius = modelSize.length() / 2;
  const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
  const limiting = Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect));
  framing = { distance: radius / Math.sin(limiting) * 1.08, height: modelHeight };
  camera.near = radius / 1000;
  camera.far = Math.max(radius * 500, Math.abs(framing.height) * 2);
  camera.updateProjectionMatrix();
  grid.scale.setScalar(radius * 2.6);
  axes.scale.setScalar(radius * 0.48);
  goToView('fit');
}

function updateFixedViews() {
  const target = new THREE.Vector3(0, modelHeight, 0);
  const radius = modelSize.length() / 2;
  for (const pane of panes) {
    if (pane === freePane || !pane.viewport) continue;
    const { name, camera: viewCamera, viewport } = pane;
    const aspect = viewport.width / viewport.height;
    const width = name === 'side' ? modelSize.z : modelSize.x;
    const height = name === 'top' ? modelSize.z : modelSize.y;
    const halfHeight = Math.max(height, width / aspect) * 0.58;
    Object.assign(viewCamera, {
      left: -halfHeight * aspect, right: halfHeight * aspect, top: halfHeight, bottom: -halfHeight,
      near: radius / 1000, far: radius * 12,
    });
    viewCamera.position.copy(target).addScaledVector(viewingDirections[name], radius * 5);
    viewCamera.lookAt(target);
    viewCamera.updateMatrixWorld();
    viewCamera.updateProjectionMatrix();
  }
}

function goToView(view) {
  if (!orbit || !state.model) return;
  const directions = { front: [0, 0, 1], side: [1, 0, 0], top: [0, 1, 0.0001], fit: [0.35, 0.12, 1] };
  orbit.target.set(0, framing.height, 0);
  camera.position.copy(orbit.target).add(
    new THREE.Vector3(...directions[view]).normalize().multiplyScalar(framing.distance),
  );
  orbit.update();
}

function initializeViewer() {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  canvas.prepend(renderer.domElement);
  camera.position.set(2, 1.4, 4);
  orbit = new OrbitControls(camera, freePane.element);
  orbit.enableDamping = true;
  orbit.update();
  grid = new THREE.GridHelper(1, 20, 0x638470, 0x344c3e);
  axes = new THREE.AxesHelper(1);
  scene.add(grid, axes, new THREE.HemisphereLight(0xffffff, 0xcbd9ce, 2.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(2, 4, 3);
  scene.add(sun);
  new ResizeObserver(() => {
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth || !clientHeight) return;
    renderer.setSize(clientWidth, clientHeight, false);
    const bounds = canvas.getBoundingClientRect();
    for (const pane of panes) {
      const rect = pane.element.getBoundingClientRect();
      const x = Math.round(rect.left - bounds.left);
      const y = Math.round(bounds.bottom - rect.bottom);
      pane.viewport = {
        x, y, width: Math.round(rect.right - bounds.left) - x,
        height: Math.round(bounds.bottom - rect.top) - y,
      };
    }
    camera.aspect = freePane.viewport.width / freePane.viewport.height;
    camera.updateProjectionMatrix();
    updateFixedViews();
  }).observe(canvas);
  renderer.setScissorTest(true);
  renderer.setAnimationLoop(() => {
    orbit.update();
    for (const pane of panes) {
      if (!pane.viewport) continue;
      const { x, y, width, height } = pane.viewport;
      renderer.setViewport(x, y, width, height);
      renderer.setScissor(x, y, width, height);
      renderer.render(scene, pane.camera);
    }
  });
  if (measuring) {
    scene.add(markers);
    for (const pane of panes) {
      pane.element.addEventListener('pointerdown', (event) => {
        pointerStart = event.button === 0 && !event.target.closest('button')
          ? { x: event.clientX, y: event.clientY, pane } : null;
      });
      pane.element.addEventListener('pointerup', (event) => pickPoint(event, pane));
    }
  }
}
try {
  initializeViewer();
} catch {
  status('3Dプレビューを開始できませんでした。WebGLを利用できるブラウザーで開いてください。', true);
}

function disposeModel(model, urls) {
  const materials = new Set();
  model?.traverse((child) => {
    child.geometry?.dispose();
    for (const material of [child.material].flat()) {
      if (material) materials.add(material);
    }
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
    material.dispose();
  }
  for (const url of urls) URL.revokeObjectURL(url);
}

function parseModel(project, urls) {
  const textures = new Map();
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((path) => {
    const name = normalizePath(path);
    const data = project.assets.get(name);
    if (!data || !/\.(png|jpe?g|webp|bmp|gif)$/i.test(name)) {
      return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/5DcAAAAASUVORK5CYII=';
    }
    if (!textures.has(name)) {
      const url = URL.createObjectURL(new Blob([data]));
      textures.set(name, url);
      urls.push(url);
    }
    return textures.get(name);
  });
  const loader = new OBJLoader(manager);
  const mtl = /^mtllib[ \t]+(.+)$/m.exec(project.text)?.[1].trim();
  if (mtl) {
    const base = project.objName.slice(0, project.objName.lastIndexOf('/') + 1);
    const path = normalizePath(base + mtl);
    const bytes = project.assets.get(path);
    if (!bytes) throw new Error(`参照先のMTLがZIPにありません。 ${mtl}`);
    const materials = new MTLLoader(manager).parse(strFromU8(bytes), path.slice(0, path.lastIndexOf('/') + 1));
    loader.setMaterials(materials);
  }
  return loader.parse(project.text);
}

async function loadZip(name, source) {
  if (!renderer) return;
  const request = ++state.loadId;
  status('モデルを読み込んでいます…');
  el('download').disabled = true;
  el('settings').disabled = true;
  let model;
  const urls = [];
  try {
    const bytes = await source();
    if (request !== state.loadId) return;
    const project = readZip(new Uint8Array(bytes));
    model = parseModel(project, urls);
    const bounds = new THREE.Box3().setFromObject(model);
    const diagonal = bounds.getSize(new THREE.Vector3()).length();
    if (!Number.isFinite(diagonal) || diagonal === 0 || !model.children.some((child) => child.isMesh)) {
      throw new Error('OBJに表示できるメッシュがありません。');
    }
    if (state.model) scene.remove(state.model);
    disposeModel(state.model, state.urls);
    Object.assign(state, { project, model, urls, name });
    scene.add(model);
    el('filename').textContent = name;
    el('filename').parentElement.classList.add('loaded');
    el('empty').hidden = true;
    reset();
    status(measuring ? 'メッシュ上の足先と頭頂を選択してください。' : '向きを調整して、ZIPを保存できます。');
  } catch (error) {
    disposeModel(model, urls);
    status(`読み込みに失敗しました。 ${error.message}`, true);
  } finally {
    if (request === state.loadId) {
      el('download').disabled = !state.model || measuring;
      el('settings').disabled = !state.model;
    }
  }
}

function reset() {
  el('up').value = state.project.up;
  el('floor').checked = true;
  for (const name of Object.keys(state.angles)) {
    state.angles[name] = 0;
    el(`${name}-range`).value = 0;
    el(`${name}-number`).value = 0;
  }
  updateModel(true);
}

function openFile(file) {
  if (workflowUrl) return;
  if (!file) return;
  if (!/\.zip$/i.test(file.name)) {
    status('OBJ一式をまとめたZIPを選んでください。', true);
    return;
  }
  loadZip(file.name, () => {
    if (file.size > 160 * 1024 * 1024) throw new Error('ZIPは160 MB以下にしてください。');
    return file.arrayBuffer();
  });
}
el('file').addEventListener('change', (event) => {
  openFile(event.target.files[0]);
  event.target.value = '';
});
viewer.addEventListener('dragover', (event) => {
  event.preventDefault();
  viewer.classList.add('dragging');
});
viewer.addEventListener('dragleave', (event) => {
  if (!viewer.contains(event.relatedTarget)) viewer.classList.remove('dragging');
});
viewer.addEventListener('drop', (event) => {
  event.preventDefault();
  viewer.classList.remove('dragging');
  openFile(event.dataTransfer.files[0]);
});
el('fit').addEventListener('click', fitFreeView);
el('up').addEventListener('change', () => updateModel(true));
el('floor').addEventListener('change', () => updateModel(true));
el('reset').addEventListener('click', reset);
el('use-view').addEventListener('click', () => {
  try {
    setAngle('yaw', facingYaw(state.angles.yaw, camera.position.clone().sub(orbit.target)));
    goToView('front');
    status('この向きを正面として設定しました。');
  } catch (error) {
    status(error.message, true);
  }
});

function pickPoint(event, pane) {
  const start = pointerStart;
  pointerStart = null;
  if (!start || start.pane !== pane || !state.model || points.length === 2
      || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
  const bounds = pane.element.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(
    (event.clientX - bounds.left) / bounds.width * 2 - 1,
    1 - (event.clientY - bounds.top) / bounds.height * 2,
  ), pane.camera);
  const hit = raycaster.intersectObject(state.model, true)[0];
  if (!hit) return;
  points.push(hit.point);
  const marker = new THREE.Mesh(
    new THREE.SphereGeometry(framing.distance * 0.003, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xa6efc2, depthTest: false }),
  );
  marker.position.copy(hit.point);
  markers.add(marker);
  if (points.length === 1) {
    el('distance').textContent = '頭頂を選択';
  } else {
    const distance = points[0].distanceTo(points[1]);
    el('distance').textContent = `測定値 ${distance.toFixed(4)}`;
    el('download').disabled = distance <= 0;
  }
}

el('clear-points').addEventListener('click', () => {
  points.length = 0;
  disposeModel(markers, []);
  markers.clear();
  el('distance').textContent = '足先を選択';
  el('download').disabled = true;
});

el('download').addEventListener('click', async () => {
  el('download').disabled = true;
  try {
    const bytes = measuring
      ? JSON.stringify({ height: points[0].distanceTo(points[1]) })
      : exportZip(state.project, state.model.quaternion, floorOffset);
    if (workflowUrl) {
      const response = await fetch(workflowUrl, {
        method: 'POST', headers: { 'Content-Type': measuring ? 'application/json' : 'application/zip' }, body: bytes,
      });
      if (!response.ok) throw new Error(await response.text());
      status('入力を保存しました。自動処理を再開します。');
      el('settings').disabled = true;
      return;
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = state.name.replace(/\.zip$/i, '_aligned.zip');
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    status(`${link.download} を出力しました。`);
  } catch (error) {
    status(`ZIPの出力に失敗しました。 ${error.message}`, true);
  }
  el('download').disabled = false;
});

if (workflowUrl) {
  el('file').parentElement.hidden = true;
  el('settings').hidden = measuring;
  el('measurement').hidden = !measuring;
  el('download').textContent = measuring ? '測定値を確定して次へ' : '向きを確定して次へ';
  loadZip('mixamo.zip', async () => {
    const response = await fetch(workflowUrl);
    if (!response.ok) throw new Error('処理中のモデルを取得できませんでした。');
    return response.arrayBuffer();
  });
}
