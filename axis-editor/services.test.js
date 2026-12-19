import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserName, openWebStage, validateDownload } from './services.js';

test('browserName accepts Edge and Chrome only', () => {
  assert.equal(browserName('edge'), 'Microsoft Edge');
  assert.equal(browserName('chrome'), 'Google Chrome');
  assert.throws(() => browserName('firefox'), /EdgeまたはChrome/);
});

test('web stage helpers reject unknown stages before launching anything', async () => {
  await assert.rejects(openWebStage('edge', 'missing'), /外部サイトを開く工程ではありません/);
});

test('validateDownload explains missing files, wrong formats and accepts valid headers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'science-show-services-'));
  try {
    await assert.rejects(validateDownload('', 'rig'), /ファイルを選んでください/);
    await assert.rejects(validateDownload(join(directory, 'missing.fbx'), 'rig'), /ファイルが見つかりません/);
    await assert.rejects(validateDownload(directory, 'rig'), /ファイルを選んでください/);

    const text = join(directory, 'text.fbx');
    await writeFile(text, 'not a binary model');
    await assert.rejects(validateDownload(text, 'rig'), /FBX Binary形式/);
    await assert.rejects(validateDownload(text, 'convert'), /VRMファイル/);

    const fbx = join(directory, 'rig.fbx');
    const vrm = join(directory, 'avatar.vrm');
    await writeFile(fbx, 'Kaydara FBX Binary  \x00\x1a\x00');
    await writeFile(vrm, 'glTF\x02\x00\x00\x00');
    await validateDownload(fbx, 'rig');
    await validateDownload(vrm, 'convert');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
