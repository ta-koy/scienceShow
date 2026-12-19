const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { stat, readdir, readFile } = require('node:fs/promises');
const { join, dirname, basename, extname, isAbsolute } = require('node:path');
const { createInterface } = require('node:readline');
const { isCapturePhoto } = require('./capture-photos.cjs');
const { availableStages } = require('../stages.cjs');
const { outputPath } = require('./naming.cjs');

const editor = dirname(__dirname);
const root = dirname(editor);
const appId = 'ScienceShow.PhotoToVRM';
const appName = 'Christmas Science Studio';
const appIcon = join(__dirname, 'winter-tree.ico');
const launchArgs = `"${__filename}"`;
const flag = { images: '--images', zip: '--from-zip', fbx: '--from-fbx', vrm: '--from-vrm' };
let win;
let child;
let prompt;
let runnableStages = [];
let scan;
let result;
let activeOutput;
let selectedBrowser = 'edge';
let webUpload;
let uploadCheckpoint;
let stopped = false;
let complete = false;
let quitAfterStop = false;
const webServices = import('../services.js');

function update(event) {
  if (win && !win.isDestroyed()) win.webContents.send('avatar:update', event);
}

function handle(name, fn) {
  ipcMain.handle('avatar:' + name, (event, ...args) => {
    if (event.sender !== win?.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('メイン画面から操作してください。');
    }
    return fn(...args);
  });
}

async function inspect(path) {
  if (!isAbsolute(path)) throw new Error('Windowsのフォルダまたはファイルを指定してください。');
  let info;
  try {
    info = await stat(path);
  } catch {
    throw new Error(`フォルダまたはファイルが見つかりません: ${path}`);
  }
  if (info.isDirectory() && existsSync(join(path, 'workflow.json'))) {
    let data;
    try {
      data = JSON.parse(await readFile(join(path, 'workflow.json'), 'utf8'));
    } catch {
      throw new Error(`作業フォルダの workflow.json を読み込めません: ${path}`);
    }
    return { kind: 'resume', path, name: basename(path), output: path,
      height: data.chosenHeight ?? data.height,
      stages: availableStages(path, data) };
  }
  let kind;
  let count;
  if (info.isDirectory()) {
    const entries = await readdir(path, { withFileTypes: true });
    const photos = entries.filter(isCapturePhoto);
    count = photos.length;
    if (!count) throw new Error('このフォルダの直下に撮影画像がありません。');
    kind = 'images';
  } else {
    kind = extname(path).toLowerCase().slice(1);
    if (!['zip', 'fbx', 'vrm'].includes(kind)) throw new Error('写真フォルダ、ZIP、FBX、VRMを指定してください。');
  }
  const name = basename(path);
  return { kind, path, name, count, stages: availableStages(null, { input: { kind } }),
    output: outputPath(root, path, kind) };
}

handle('inspect', inspect);
handle('choose', async (kind) => {
  const options = kind === 'file'
    ? { properties: ['openFile'], filters: [{ name: '3Dモデル', extensions: ['zip', 'fbx', 'vrm'] }] }
    : { properties: ['openDirectory'], title: {
      output: '出力先の親フォルダを選択',
    }[kind] ?? '写真または作業フォルダを選択' };
  const selected = await dialog.showOpenDialog(win, options);
  if (selected.canceled) return null;
  if (kind === 'output') return selected.filePaths[0];
  return inspect(selected.filePaths[0]);
});
handle('run', async (request) => {
  if (child) throw new Error('別の処理が実行中です。');
  const input = await inspect(request.path);
  if (child) throw new Error('別の処理が実行中です。');
  const output = input.kind === 'resume' ? input.path : request.output;
  if (typeof output !== 'string' || !isAbsolute(output)) throw new Error('出力先を指定してください。');
  const { browserName, openWebStage } = await webServices;
  browserName(request.browser);
  const args = [join(editor, 'workflow.js'), '--app', '--output', output, '--browser', request.browser];
  if (request.stage) {
    if (!input.stages.includes(request.stage)) throw new Error('この工程に必要なファイルがまだありません。');
    args.push('--start-stage', request.stage);
  }
  if (input.kind !== 'resume') {
    const height = Number(request.height);
    if (!Number.isFinite(height) || height <= 0) throw new Error('目標身長を入力してください。');
    args.push(flag[input.kind], input.path, '--target-height', String(height));
    if (input.kind === 'images') {
      const files = await readdir(input.path, { withFileTypes: true });
      // Mixed capture folders contain generated textures; filter to the photos counted by inspect().
      if (files.some((file) => file.isFile() && /\.(jpe?g|png|tiff?)$/i.test(file.name)
          && !isCapturePhoto(file))) {
        args.push('--image-pattern', '*');
      }
    }
  }
  if (child) throw new Error('別の処理が実行中です。');
  selectedBrowser = request.browser;
  prompt = scan = result = webUpload = null;
  runnableStages = [];
  stopped = false;
  complete = false;
  activeOutput = output;
  let failed = false;
  const processTask = spawn(process.execPath, args, {
    cwd: root, windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child = processTask;
  const lines = createInterface({ input: processTask.stdout });
  lines.on('line', (line) => {
    const prefix = '@avatar-event ';
    if (!line.startsWith(prefix)) {
      if (line.trim()) update({ type: 'log', message: line });
      return;
    }
    let event;
    try {
      event = JSON.parse(line.slice(prefix.length));
    } catch {
      update({ type: 'log', message: line });
      return;
    }
    if (event.type === 'checkpoint') {
      uploadCheckpoint = event;
      prompt = event.id;
      runnableStages = event.stages;
      webUpload = event.upload;
      win?.flashFrame(true);
    }
    if (event.type === 'scan') scan = event;
    if (event.type === 'result' || event.type === 'mesh-ready') result = event.path;
    if (event.type === 'result') {
      complete = true;
      win?.flashFrame(true);
    }
    if (event.type === 'error') {
      failed = true;
      win?.flashFrame(true);
    }
    update(event);
    if (event.type === 'checkpoint' && event.upload) {
      const isCurrent = () => child === processTask && prompt === event.id && uploadCheckpoint === event;
      openWebStage(selectedBrowser, event.id)
        .catch((error) => {
          if (isCurrent()) update({ type: 'browser-error', message: error.message });
        })
        .then(() => {
          if (isCurrent()) shell.showItemInFolder(event.upload);
        });
    }
  });
  processTask.stderr.setEncoding('utf8').on('data', (data) => update({ type: 'log', message: data.trimEnd() }));
  processTask.stdin.on('error', () => {});
  processTask.on('error', (error) => {
    failed = true;
    update({ type: 'error', message: error.message });
  });
  processTask.on('close', async (code) => {
    const wasStopped = stopped;
    const wasComplete = complete;
    stopped = false;
    child = prompt = scan = webUpload = null;
    runnableStages = [];
    if (code !== 0 && !failed && !wasStopped) update({ type: 'error', message: `処理は終了コード ${code} で止まりました。` });
    const saved = await inspect(output).catch(() => null);
    const reopened = saved?.kind === 'resume' ? saved : null;
    update({ type: 'exit', code, output, stopped: wasStopped, complete: wasComplete,
      hasOutput: existsSync(output), stages: reopened?.stages, height: reopened?.height,
      name: reopened?.name });
    if (quitAfterStop) {
      quitAfterStop = false;
      app.quit();
    }
  });
  return { output };
});

function stopChild() {
  const target = child;
  if (!target) return Promise.resolve();
  stopped = true;
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const killer = spawn('taskkill.exe', ['/pid', String(target.pid), '/T', '/F'], {
      windowsHide: true, stdio: 'ignore',
    });
    killer.once('error', () => {
      try { target.kill(); } catch {}
      finish();
    });
    killer.once('close', finish);
  });
}

handle('stop', async () => {
  if (!child) throw new Error('実行中の処理はありません。');
  await stopChild();
});

handle('continue', async (measurement) => {
  if (!child || !prompt) throw new Error('現在、入力待ちの工程はありません。');
  if (webUpload) {
    const stage = prompt;
    const processTask = child;
    const extension = stage === 'rig' ? 'fbx' : 'vrm';
    const selection = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      defaultPath: app.getPath('downloads'),
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      title: `ダウンロードした${extension.toUpperCase()}を選択`,
    });
    if (selection.canceled || child !== processTask || prompt !== stage) return;
    const path = selection.filePaths[0];
    const { validateDownload } = await webServices;
    await validateDownload(path, stage);
    processTask.stdin.write(`${path}\n`);
    prompt = webUpload = null;
    return;
  }
  if (prompt === 'measure' && (!Number.isFinite(measurement) || measurement <= 0)) {
    throw new Error('正の数値を入力してください。');
  }
  child.stdin.write(prompt === 'measure' ? `${measurement}\n` : '\n');
  prompt = null;
});
handle('select-stage', (stage) => {
  if (!child || !prompt || !runnableStages.includes(stage)) throw new Error('現在はその工程を実行できません。');
  child.stdin.write(`:stage:${stage}\n`);
  prompt = webUpload = null;
  runnableStages = [];
});
handle('browser', async (browser, reopen) => {
  const { browserName, openWebStage } = await webServices;
  browserName(browser);
  selectedBrowser = browser;
  if (reopen && webUpload) await openWebStage(browser, prompt);
});
handle('web-upload', () => {
  if (!webUpload) throw new Error('現在はアップロードを行う工程ではありません。');
  shell.showItemInFolder(webUpload);
});
handle('scan-tool', async (tool) => {
  const allowed = ['region', 'refine'].includes(prompt) ? ['ground', 'region', ...(scan?.solid ? ['mesh'] : [])]
    : prompt === 'measure' ? ['ground', 'mesh'] : [];
  if (!scan || !allowed.includes(tool)) throw new Error('現在の工程ではこのツールを開けません。');
  const helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', join(editor, 'open-scan-tool.ps1'), '-TargetId', String(scan.pid),
    '-ProjectName', scan.project, '-Tool', tool,
    ...(tool === 'region' ? ['-DefaultViews', ...(scan.solid ? ['-Solid'] : [])] : [])],
  { windowsHide: true, stdio: 'ignore', timeout: 30_000 });
  await new Promise((resolve, reject) => {
    helper.once('error', reject);
    helper.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(tool === 'mesh'
        ? 'RealityScanの3Dビューを選択して、SCENE 3D → VIEW → Solid を押してください。'
        : 'RealityScanを前面にし、SCENE 3D → TOOLSから目的のツールを開いてください。'));
    });
  });
});
handle('reveal', async () => {
  if (result) shell.showItemInFolder(result);
  else if (activeOutput && existsSync(activeOutput)) {
    const error = await shell.openPath(activeOutput);
    if (error) throw new Error(error);
  } else throw new Error('表示できるファイルまたは作業フォルダがありません。');
});

app.setAppUserModelId(appId);

function registerStartShortcut() {
  const programs = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const link = join(programs, appName + '.lnk');
  if (existsSync(link)) {
    const previous = shell.readShortcutLink(link);
    if (previous.target === process.execPath && previous.args === launchArgs && previous.cwd === editor &&
        previous.appUserModelId === appId && previous.icon === appIcon && previous.iconIndex === 0) return;
  }
  if (!shell.writeShortcutLink(link, {
    target: process.execPath, args: launchArgs, cwd: editor, description: appName, appUserModelId: appId, icon: appIcon, iconIndex: 0,
  })) throw new Error('スタートメニューのショートカットを作成できませんでした。');
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.whenReady().then(() => {
    try {
      if (process.platform === 'win32') registerStartShortcut();
    } catch (error) {
      console.error(error.message);
    }
    win = new BrowserWindow({
      title: appName, width: 1040, height: 690, minWidth: 720, minHeight: 560,
      icon: join(__dirname, 'winter-tree.png'),
      backgroundColor: '#f7f6f2', autoHideMenuBar: true, show: false,
      webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    if (process.platform === 'win32') {
      win.setAppDetails({
        appId,
        appIconPath: appIcon,
        relaunchCommand: `"${process.execPath}" ${launchArgs}`,
        relaunchDisplayName: appName,
      });
    }
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.on('close', (event) => {
      if (!child) return;
      event.preventDefault();
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question', buttons: ['処理を中止して終了', '処理を続ける'], defaultId: 1, cancelId: 1,
        title: appName, message: '処理を実行中です。中止してアプリを終了しますか？',
        detail: 'RealityScanで保存していない調整は失われます。',
      });
      if (choice === 0) {
        quitAfterStop = true;
        stopChild();
      }
    });
    win.loadFile(join(__dirname, 'index.html'));
    win.show();
  });
  app.on('window-all-closed', () => app.quit());
}
