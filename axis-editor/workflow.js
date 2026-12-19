import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, rename } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { browserName, openWebStage, validateDownload } from './services.js';
import stageFiles from './stages.cjs';

const root = dirname(import.meta.dirname);
const { artifact, availableStages, stageOutputs } = stageFiles;

class SelectStage extends Error {
  constructor(target, stages) {
    super();
    this.target = target;
    this.stages = stages;
  }
}
const { values: opts } = parseArgs({ options: {
  images: { type: 'string' }, output: { type: 'string' },
  'image-pattern': { type: 'string' }, 'target-height': { type: 'string' },
  'from-zip': { type: 'string' }, 'from-fbx': { type: 'string' }, 'from-vrm': { type: 'string' },
  'until-axis': { type: 'boolean' }, app: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  browser: { type: 'string' },
  'start-stage': { type: 'string' },
}});

function appEvent(event) {
  if (opts.app) console.log('@avatar-event ' + JSON.stringify(event));
}

function stage(id, message) {
  appEvent({ type: 'stage', id, message });
  console.log(message);
}

async function python(script, ...args) {
  const child = spawn('python', [join(root, script), ...args.map(String)], {
    cwd: root, windowsHide: Boolean(opts.app),
    stdio: opts.app ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  let stderr = '';
  if (opts.app) {
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (line.startsWith('@processing ')) {
        appEvent({ type: 'processing-detail', message: line.slice('@processing '.length) });
      } else {
        console.log(line);
      }
    });
    child.stderr.setEncoding('utf8').on('data', (line) => {
      process.stderr.write(line);
      stderr = (stderr + line).slice(-4000);
    });
  }
  let code;
  try {
    [code] = await once(child, 'close');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Pythonを起動できませんでした。PythonのインストールとPATHを確認してください。');
    throw error;
  }
  if (code !== 0) {
    const detail = stderr.trim().split(/\r?\n/).at(-1);
    throw new Error(detail || `${script} が終了コード ${code} を返しました。`);
  }
}

async function pythonOutput(expression, ...args) {
  const child = spawn('python', ['-c', expression, ...args], {
    cwd: root, windowsHide: Boolean(opts.app), env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  let result = '';
  child.stdout.setEncoding('utf8').on('data', (value) => { result += value; });
  child.stderr.pipe(process.stderr);
  let code;
  try {
    [code] = await once(child, 'close');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Pythonを起動できませんでした。PythonのインストールとPATHを確認してください。');
    throw error;
  }
  if (code !== 0) throw new Error(`Pythonの確認に失敗しました (終了コード ${code})。`);
  return result.trim();
}

async function launch(executable, args) {
  const child = spawn(executable, args, { cwd: root, stdio: 'ignore', detached: true });
  try {
    await once(child, 'spawn');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`RealityScanを起動できませんでした: ${executable}`);
    throw error;
  }
  child.unref();
  return child.pid;
}

async function launchScan(executable, file, tool = 'region', model = tool === 'ground' ? 'Avatar70k' : undefined, box) {
  await python('scan_to_avatar.py', '--realityscan', executable, 'close');
  const project = basename(file, extname(file));
  const selection = [...(model ? ['-selectModel', model] : []), ...(box ? ['-setReconstructionRegion', box] : [])];
  const instance = `avatar${randomUUID().slice(0, 8)}`;
  const pid = await launch(executable, ['-setInstanceName', instance, '-load', file, '-selectMaximalComponent', ...selection]);
  appEvent({ type: 'scan', pid, project, solid: Boolean(model) });
  const helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', join(import.meta.dirname, 'open-scan-tool.ps1'),
    '-TargetId', String(pid), '-ProjectName', project, '-Tool', tool, '-DefaultViews',
    ...(model ? ['-Solid', ...(tool === 'region' && model === 'Avatar70k' ? ['-Texture'] : [])] : [])],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
  helper.stdout.pipe(process.stdout, { end: false });
  helper.stderr.pipe(process.stderr, { end: false });
  try {
    const [code] = await once(helper, 'close');
    if (code === 0) return { pid, project, instance, viewReady: true };
  } catch (error) {
    console.warn(error.message);
  }
  console.warn(tool === 'region'
    ? '調整ハンドルが表示されない場合は、RealityScanの3Dビューでボックスの縁をクリックしてください。'
    : 'RealityScanの SCENE 3D / TOOLS で Set Ground Plane を開いてください。');
  return { pid, project, instance, viewReady: false };
}

async function captureRegion(executable, scan, path) {
  const pending = `${path}.${randomUUID()}.rsbox`;
  const command = spawn(executable, ['-delegateTo', scan.instance, '-exportReconstructionRegion', pending],
    { windowsHide: true, timeout: 20_000, stdio: 'ignore' });
  const [code] = await once(command, 'close');
  const wait = spawn(executable, ['-waitCompleted', scan.instance],
    { windowsHide: true, timeout: 20_000, stdio: 'ignore' });
  await once(wait, 'close');
  if (code !== 0 || !existsSync(pending)) {
    rmSync(pending, { force: true });
    throw new Error('調整した範囲を書き出せませんでした。床面と再構成範囲を開き直し、RealityScanを開いたまま次へ進んでください。');
  }
  try {
    await saveScanRegion(scan);
    await rename(pending, path);
  } catch (error) {
    rmSync(pending, { force: true });
    throw error;
  }
}

async function saveScanRegion({ pid, project }) {
  const helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', join(import.meta.dirname, 'open-scan-tool.ps1'),
    '-TargetId', String(pid), '-ProjectName', project, '-Tool', 'save'],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 35_000 });
  helper.stderr.pipe(process.stderr, { end: false });
  const [code] = await once(helper, 'close');
  if (code !== 0) throw new Error('RealityScanのプロジェクトを保存できませんでした。Ctrl+Sを押して保存確認を済ませてから再開してください。');
}

async function importFile(source, destination) {
  const partial = destination + '.partial';
  try {
    await copyFile(source, partial);
    await rename(partial, destination);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

async function main() {
  if (opts.help) {
    console.log('npm run workflow -- --images <画像フォルダ> --output <出力フォルダ> [--image-pattern "*.jpg"] [--target-height 160]');
    console.log('既存ファイルから開始: --from-zip <ZIP> / --from-fbx <FBX> / --from-vrm <VRM>');
    console.log('ブラウザーを指定: --browser edge または --browser chrome');
    return;
  }
  if (!opts.output) throw new Error('--output で作業フォルダを指定してください。');
  const entries = Object.entries({
    images: opts.images, zip: opts['from-zip'], fbx: opts['from-fbx'], vrm: opts['from-vrm'],
  }).filter(([, path]) => path);
  if (entries.length > 1) throw new Error('開始地点は1つだけ指定してください。');
  const directory = resolve(opts.output);
  const stateFile = join(directory, 'workflow.json');
  let previous = {};
  if (existsSync(stateFile)) {
    try {
      previous = JSON.parse(readFileSync(stateFile, 'utf8'));
    } catch {
      throw new Error(`作業フォルダの workflow.json を読み込めません: ${stateFile}`);
    }
  }
  const entry = entries[0];
  const input = entry ? { kind: entry[0], path: resolve(entry[1]) } : previous.input;
  const height = Number(opts['target-height'] ?? previous.height ?? 160);
  const browser = opts.browser ?? previous.browser ?? 'edge';
  browserName(browser);
  const pattern = opts['image-pattern'] ?? previous.pattern;
  if (!input) throw new Error('--images、--from-zip、--from-fbx、--from-vrm を指定してください。');
  let inputInfo = null;
  try {
    inputInfo = statSync(input.path);
  } catch {
    // Reported below with a message that matches the input kind.
  }
  if (!inputInfo || (input.kind === 'images' ? !inputInfo.isDirectory() : !inputInfo.isFile())) {
    throw new Error(input.kind === 'images'
      ? `画像フォルダが見つかりません: ${input.path}`
      : `入力ファイルが見つかりません: ${input.path}`);
  }
  if (!Number.isFinite(height) || height <= 0) throw new Error('目標身長は正の数値で指定してください。');
  if (previous.input && (JSON.stringify(previous.input) !== JSON.stringify(input)
      || previous.height !== height || previous.pattern !== pattern)) {
    throw new Error('入力や条件を変更する場合は、新しい --output を指定してください。');
  }
  if (opts['until-axis'] && !['images', 'zip'].includes(input.kind)) {
    throw new Error('--until-axis は画像かOBJのZIPから開始する場合に使えます。');
  }
  mkdirSync(directory, { recursive: true });
  const config = { ...previous, input, height, pattern, browser };
  const store = () => {
    writeFileSync(stateFile + '.partial', JSON.stringify(config, null, 2));
    renameSync(stateFile + '.partial', stateFile);
  };
  const file = (key) => artifact(directory, config, key);
  const selectStage = (target, available, newRun = false) => {
    if (!available.includes(target)) throw new Error('この工程に必要なファイルがまだありません。');
    if (!newRun) {
      const revision = randomUUID().slice(0, 12);
      config.revisions ??= {};
      for (const key of stageOutputs[target]) config.revisions[key] = revision;
    }
    if (target === 'align' || target === 'region') delete config.regionReady;
    if (target === 'align') delete config.previewReady;
    if (target === 'build') config.regionReady = true;
    if (['align', 'region', 'build', 'refine', 'measure'].includes(target)) {
      delete config.scanMeasuredHeight;
      delete config.chosenHeight;
    }
    store();
  };
  let target = opts['start-stage'];
  if (target) selectStage(target, availableStages(directory, config), !previous.input);
  else store();
  if (existsSync(file('vrm'))) {
    appEvent({ type: 'result', path: file('vrm') });
    console.log(`完了済み: ${file('vrm')}`);
    return;
  }
  if (!opts['until-axis']) await pythonOutput('import numpy');

  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const checkpoint = async (message, id, upload, hasPreview) => {
    const stages = availableStages(directory, config, id);
    appEvent({ type: 'checkpoint', id, message, upload, hasPreview, stages });
    const answer = await terminal.question(opts.app ? '' : `\n${message}\n> `);
    if (opts.app && answer.startsWith(':stage:')) throw new SelectStage(answer.slice(7), stages);
    return answer;
  };
  const webDownload = async (id, message, upload, destination) => {
    if (!opts.app) {
      await openWebStage(browser, id);
      console.log(`アップロードするファイル: ${upload}`);
    }
    for (;;) {
      const path = (await checkpoint(message, id, upload)).trim().replace(/^"(.*)"$/, '$1');
      try {
        await validateDownload(path, id);
        await importFile(path, destination);
        return;
      } catch (error) {
        console.error(error.message);
      }
    }
  };
  const runSteps = async () => {
    const project = file('project');
    const regionProject = file('region');
    const regionBox = `${regionProject}.rsbox`;
    const model = file('model');
    const refinement = file('refinement');
    const refined = file('refined');
    const refinedBox = `${refinement}.rsbox`;
    const axisProject = file('axes');
    const oriented = file('oriented');
    const fbx = file('fbx');
    const raw = file('raw');
    const vrm = file('vrm');
    if (input.kind === 'vrm' && !existsSync(raw)) await importFile(input.path, raw);
    if (input.kind === 'fbx' && !existsSync(fbx)) await importFile(input.path, fbx);
    if (!existsSync(raw) && !existsSync(fbx)) {
      if (!existsSync(oriented)) {
        if (input.kind === 'zip') {
          if (target !== 'rig') {
            await checkpoint('正面と上下を調整済みのMixamo用ZIPを使います。確認したら次へ進んでください。', 'axis');
          }
          await importFile(input.path, oriented);
        } else {
          const app = await pythonOutput('from scan_to_avatar import find_realityscan; print(find_realityscan())');
          if (!existsSync(project)) {
            stage('align', '写真を整列し、点群の密度から床面と再構成範囲の初期位置を合わせています。');
            const options = pattern ? ['--image-pattern', pattern] : [];
            await python('scan_to_avatar.py', 'align', input.path, project, '--initial-region', ...options);
          }
          if (!existsSync(model)) {
            if (!config.regionReady) {
              if (!existsSync(regionProject)) {
                stage('region', '範囲調整用のプロジェクトを別に保存しています。');
                await python('scan_to_avatar.py', 'copy-project', project, regionProject);
              }
              stage('region', 'RealityScanの範囲指定を開いています。');
              const scan = await launchScan(app, regionProject);
              try {
                await checkpoint('整列済みの点群で床面と大まかな範囲を調整してください。RealityScanを開いたまま次へ進むと保存します。', 'region');
              } catch (error) {
                if (error instanceof SelectStage && error.target === 'build') await captureRegion(app, scan, regionBox);
                throw error;
              }
              await captureRegion(app, scan, regionBox);
              config.regionReady = true;
              store();
            }
            stage('build', 'メッシュ生成・簡略化・テクスチャ生成を実行しています。');
            const buildSource = existsSync(regionProject) ? regionProject : project;
            if (existsSync(regionProject) && !existsSync(regionBox)) {
              throw new Error('調整した範囲が保存されていません。「床面と再構成範囲」から調整し直してください。');
            }
            await python('scan_to_avatar.py', 'build', buildSource, model,
              ...(existsSync(regionBox) ? ['--region-file', regionBox] : []));
          }
          if (!existsSync(refined) && !config.scanMeasuredHeight && (target !== 'measure' || existsSync(refinedBox))) {
            if (!existsSync(refinement)) {
              stage('refine', '生成済みメッシュの微調整用プロジェクトを作成しています。');
              await python('scan_to_avatar.py', 'copy-project', model, refinement);
            }
            if (!existsSync(refinedBox)) {
              const scan = await launchScan(app, refinement, 'region', 'Avatar70k',
                existsSync(regionBox) ? regionBox : undefined);
              await checkpoint('生成したメッシュを見ながら床面と範囲を微調整してください。次へ進むと、既存のテクスチャを保ったままメッシュを切り抜きます。',
                'refine', undefined, true);
              await captureRegion(app, scan, refinedBox);
            }
            stage('refine', '生成済みのメッシュを微調整した範囲で切り抜いています。');
            await python('scan_to_avatar.py', 'crop', refinement, refined, '--region-file', refinedBox);
          }
          const measurementModel = existsSync(refined) ? refined : model;
          const measurementBox = existsSync(refined) && existsSync(refinedBox) ? refinedBox
            : existsSync(regionBox) ? regionBox : undefined;
          appEvent({ type: 'mesh-ready', path: measurementModel });
          if (!config.scanMeasuredHeight) {
            if (!existsSync(axisProject)) {
              stage('measure', '身長と正面の調整用プロジェクトを別に保存しています。');
              await python('scan_to_avatar.py', 'copy-project', measurementModel, axisProject);
            }
            stage('measure', 'RealityScanで身長測定と正面合わせを開いています。');
            const scan = await launchScan(app, axisProject, 'ground', 'Avatar70k', measurementBox);
            const instructions = 'RealityScanの Set Ground Plane で頭を +Z、顔を -Y に向けます。F4（Define Distance）で靴底と頭頂を測り、プロジェクトを保存して、表示された距離の数値を入力してください。';
            const viewInstructions = `身長は面表示のメッシュで測定してください。点群が表示されている場合は「メッシュを面表示」を押してください。 ${instructions}`;
            let measured;
            do {
              const answer = await checkpoint(viewInstructions, 'measure');
              measured = Number(answer.trim());
            } while (!Number.isFinite(measured) || measured <= 0);
            await saveScanRegion(scan);
            config.scanMeasuredHeight = measured;
            store();
          }
          const scratch = join(directory, `export-work-${Date.now()}`);
          stage('export', 'RealityScanで向きとスケールを反映し、Mixamo用ZIPを書き出しています。');
          try {
            await python('scan_to_avatar.py', 'export', existsSync(axisProject) ? axisProject : measurementModel, scratch,
              '--measured-height', config.scanMeasuredHeight, '--target-height', config.chosenHeight ?? height, '--y-up');
            await rename(join(scratch, 'mixamo.zip'), oriented);
          } finally {
            rmSync(scratch, { recursive: true, force: true });
          }
        }
      }
      if (opts['until-axis']) {
        appEvent({ type: 'result', path: oriented });
        console.log(`調整済みZIP: ${oriented}`);
        return;
      }
      await webDownload('rig',
        '表示されたZIPをMixamoにアップロードし、リグを確定してください。Tポーズ、With Skin、FBX Binaryでダウンロードし、そのFBXを選んでください。',
        oriented, fbx);
    }
    if (!existsSync(raw)) {
      await webDownload('convert',
        '表示されたFBXをShapeweldにアップロードし、変換後にダウンロードしたVRMを選んでください。',
        fbx, raw);
    }
    const partial = `${vrm}.${Date.now()}.partial`;
    stage('final', 'VRMの身長を測定し、目標身長に補正しています。');
    try {
      await python('normalize_vrm.py', raw, partial, config.chosenHeight ?? height);
      await rename(partial, vrm);
    } catch (error) {
      rmSync(partial, { force: true });
      throw error;
    }
    appEvent({ type: 'result', path: vrm });
    console.log(`完成: ${vrm}`);
  };
  try {
    for (;;) {
      try {
        await runSteps();
        return;
      } catch (error) {
        if (!(error instanceof SelectStage)) throw error;
        target = error.target;
        selectStage(target, error.stages);
      }
    }
  } finally {
    terminal.close();
  }
}

main().catch((error) => {
  appEvent({ type: 'error', message: error.message });
  console.error(error.message);
  console.error('同じ --output を指定すると、保存済みの工程から再開できます。');
  process.exitCode = 1;
});
