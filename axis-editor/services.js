import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';

const browsers = {
  edge: { name: 'Microsoft Edge', path: ['Microsoft', 'Edge', 'Application', 'msedge.exe'] },
  chrome: { name: 'Google Chrome', path: ['Google', 'Chrome', 'Application', 'chrome.exe'] },
};

const sites = {
  rig: 'https://www.mixamo.com/#/',
  convert: 'https://shapeweld.com/ja/tools/fbx-to-vrm',
};

export function browserName(browser) {
  if (!Object.hasOwn(browsers, browser)) throw new Error('EdgeまたはChromeを選んでください。');
  return browsers[browser].name;
}

export async function openWebStage(browser, stage, ...additionalStages) {
  const name = browserName(browser);
  const stages = [stage, ...additionalStages];
  if (stages.some((id) => !Object.hasOwn(sites, id))) {
    throw new Error('現在は外部サイトを開く工程ではありません。');
  }
  const executable = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map((directory) => join(directory, ...browsers[browser].path))
    .find(existsSync);
  if (!executable) throw new Error(`${name}が見つかりません。ブラウザー設定を確認してください。`);
  const child = spawn(executable, stages.map((id) => sites[id]), { detached: true, stdio: 'ignore' });
  try {
    await once(child, 'spawn');
  } catch {
    throw new Error(`${name}を起動できませんでした。ブラウザー設定を確認してください。`);
  }
  child.unref();
}

export async function validateDownload(path, stage) {
  const signature = stage === 'rig' ? 'Kaydara FBX Binary' : 'glTF';
  if (typeof path !== 'string' || !path.trim()) throw new Error('ダウンロードしたファイルを選んでください。');
  let info;
  try {
    info = await stat(path);
  } catch {
    throw new Error(`ファイルが見つかりません: ${path}`);
  }
  if (!info.isFile()) throw new Error('ダウンロードしたファイルを選んでください。');
  let file;
  try {
    file = await open(path, 'r');
  } catch {
    throw new Error(`ファイルを開けません: ${path}`);
  }
  try {
    const prefix = Buffer.alloc(signature.length);
    const { bytesRead } = await file.read(prefix);
    if (bytesRead !== prefix.length || prefix.toString('ascii') !== signature) {
      throw new Error(stage === 'rig' ? 'MixamoでFBX Binary形式を選んでください。' : '変換したVRMファイルを選んでください。');
    }
  } finally {
    await file.close();
  }
}
