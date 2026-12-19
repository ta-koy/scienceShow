const $ = (id) => document.getElementById(id);
const steps = [...document.querySelectorAll('#steps li')];
const drop = $('drop');
const state = { selection: null, running: false, savedOutput: null, stages: [], checkpoint: false, complete: false };
const groups = { axis: 'rig', export: 'measure', final: 'convert' };
const browser = $('browser');
browser.value = localStorage.getItem('avatar-browser') === 'chrome' ? 'chrome' : 'edge';

function error(message) {
  $('selection-error').textContent = message || '';
  $('selection-error').hidden = !message;
}

function controls() {
  const { selection, running } = state;
  drop.disabled = $('file').disabled = running;
  $('output').readOnly = running || selection?.kind === 'resume';
  $('height').readOnly = running || selection?.kind === 'resume';
  $('output-pick').disabled = running || selection?.kind === 'resume' || !selection;
  $('start').disabled = running || !selection || state.complete;
  $('stop').hidden = !running;
  for (const row of steps) {
    row.firstElementChild.disabled = !selection || (running && !state.checkpoint)
      || !state.stages.includes(row.dataset.step);
  }
}

function select(selection) {
  if (!selection) return;
  state.selection = selection;
  state.savedOutput = null;
  state.stages = selection.stages;
  state.checkpoint = false;
  state.complete = false;
  $('drop-title').textContent = selection.name;
  $('drop-hint').textContent = selection.kind === 'resume'
    ? '前回の処理を再開'
    : selection.count ? `撮影画像 ${selection.count}枚` : selection.kind.toUpperCase() + 'から開始';
  drop.title = selection.path;
  $('output').value = selection.output;
  $('height').value = selection.height ?? 160;
  $('start').textContent = selection.kind === 'resume' ? '処理を再開' : '処理を開始';
  $('status').textContent = '入力を受け付けました。出力先を確認して開始してください。';
  $('reveal').hidden = true;
  steps.forEach((row) => { row.className = ''; row.firstElementChild.removeAttribute('aria-current'); });
  error();
  controls();
}

async function action(work) {
  try {
    error();
    await work();
  } catch (cause) {
    error(cause.message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
  }
}

drop.addEventListener('click', () => action(async () => select(await avatar.choose('folder'))));
$('file').addEventListener('click', () => action(async () => select(await avatar.choose('file'))));
$('output-pick').addEventListener('click', () => action(async () => {
  const parent = await avatar.choose('output');
  if (parent) $('output').value = parent.replace(/[\\/]+$/, '') + '\\' + state.selection.output.split(/[\\/]/).at(-1);
}));
window.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (!state.running && event.dataTransfer.types.includes('Files')) drop.classList.add('dragging');
});
window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) drop.classList.remove('dragging');
});
window.addEventListener('drop', (event) => {
  event.preventDefault();
  drop.classList.remove('dragging');
  if (state.running) return;
  const files = event.dataTransfer.files;
  if (files.length !== 1) {
    error('フォルダまたはモデルファイルを1つドロップしてください。');
    return;
  }
  action(async () => select(await avatar.acceptDrop(files[0])));
});

async function start(stage) {
  state.running = true;
  state.complete = false;
  controls();
  $('log').textContent = '';
  $('status').textContent = '処理を開始しています…';
  $('reveal').hidden = true;
  try {
    await avatar.run({
      path: (stage && state.savedOutput) || state.selection.path,
      output: $('output').value.trim(), height: $('height').value, browser: browser.value, stage,
    });
  } catch (cause) {
    state.running = false;
    $('status').textContent = '開始できませんでした。';
    controls();
    throw cause;
  }
}
$('start').addEventListener('click', () => action(() => start()));
$('stop').addEventListener('click', () => action(() => avatar.stop()));
for (const row of steps) {
  row.firstElementChild.addEventListener('click', () => action(async () => {
    if (!state.running) {
      await start(row.dataset.step);
      return;
    }
    await checkpointAction(async () => {
      state.checkpoint = false;
      try {
        await avatar.selectStage(row.dataset.step);
      } catch (cause) {
        state.checkpoint = true;
        throw cause;
      }
    });
  }));
}
browser.addEventListener('change', () => {
  localStorage.setItem('avatar-browser', browser.value);
  action(() => avatar.browser(browser.value, !$('web-tools').hidden));
});
$('open-web').addEventListener('click', () => action(() => avatar.browser(browser.value, true)));
$('show-upload').addEventListener('click', () => action(() => avatar.showUpload()));
async function checkpointAction(task) {
  $('next').disabled = true;
  steps.forEach((row) => { row.firstElementChild.disabled = true; });
  try {
    await task();
  } finally {
    $('next').disabled = false;
    controls();
  }
}
for (const button of document.querySelectorAll('[data-scan]')) {
  button.addEventListener('click', () => action(async () => {
    button.disabled = true;
    try {
      await avatar.openScanTool(button.dataset.scan);
    } finally {
      button.disabled = false;
    }
  }));
}
$('reveal').addEventListener('click', () => action(() => avatar.reveal()));
$('checkpoint').addEventListener('submit', (event) => {
  event.preventDefault();
  action(() => checkpointAction(() => {
    const field = $('measured-height');
    return avatar.continue(field.disabled ? undefined : field.valueAsNumber);
  }));
});

function progress(id) {
  const current = steps.findIndex((row) => row.dataset.step === (groups[id] ?? id));
  steps.forEach((row, index) => {
    row.className = index === current ? 'current' : index < current ? 'done' : '';
    if (index === current) row.firstElementChild.setAttribute('aria-current', 'step');
    else row.firstElementChild.removeAttribute('aria-current');
  });
}

avatar.onUpdate((event) => {
  if (event.type === 'processing-detail') {
    $('status').textContent = event.message;
    return;
  }
  if (event.type === 'log') {
    $('log').textContent = ($('log').textContent + event.message + '\n').slice(-24000);
    return;
  }
  if (event.type === 'stage' || event.type === 'checkpoint') {
    progress(event.id);
    $('status').textContent = event.message;
    const isCheckpoint = event.type === 'checkpoint';
    state.checkpoint = isCheckpoint;
    state.stages = event.stages ?? [];
    const measuring = isCheckpoint && event.id === 'measure';
    const settingRegion = isCheckpoint && ['region', 'refine'].includes(event.id);
    $('web-tools').hidden = !isCheckpoint || !event.upload;
    $('next').textContent = event.upload ? (event.id === 'rig' ? 'FBXを選ぶ' : 'VRMを選ぶ') : '次へ進む';
    $('measurement-input').hidden = !measuring;
    $('measured-height').disabled = !measuring;
    $('measured-height').required = measuring;
    if (measuring) $('measured-height').value = '';
    $('scan-tools').hidden = !settingRegion && !measuring;
    document.querySelector('[data-scan="region"]').hidden = !settingRegion;
    document.querySelector('[data-scan="mesh"]').hidden = !measuring && !(settingRegion && event.hasPreview);
    $('checkpoint').hidden = !isCheckpoint;
    controls();
  } else if (event.type === 'mesh-ready') {
    $('reveal').textContent = '生成したメッシュの保存先を表示';
    $('reveal').hidden = false;
  } else if (event.type === 'result') {
    state.complete = true;
    state.checkpoint = false;
    $('checkpoint').hidden = $('scan-tools').hidden = $('web-tools').hidden = true;
    steps.forEach((row) => {
      row.className = 'done';
      row.firstElementChild.removeAttribute('aria-current');
    });
    error();
    $('status').textContent = 'VRMが完成しました。';
    $('start').textContent = '処理が完了しました';
    $('reveal').textContent = '完成ファイルを表示';
    $('reveal').hidden = false;
  } else if (event.type === 'browser-error') {
    error(event.message);
  } else if (event.type === 'error') {
    $('status').textContent = '途中で停止しました。作業フォルダから再開できます。';
    error(event.message);
  } else if (event.type === 'exit') {
    state.running = false;
    state.checkpoint = false;
    state.savedOutput = event.stages ? event.output : null;
    state.stages = event.stages ?? state.selection?.stages ?? [];
    state.complete = Boolean(event.complete && event.stages);
    $('checkpoint').hidden = $('scan-tools').hidden = $('web-tools').hidden = true;
    if (event.stages) {
      const name = event.name ?? '作業フォルダ';
      state.selection = {
        kind: 'resume', path: event.output, output: event.output, name,
        height: event.height, stages: event.stages,
      };
      $('drop-title').textContent = name;
      $('drop-hint').textContent = state.complete ? '処理が完了した作業フォルダ' : '前回の処理を再開';
      drop.title = event.output;
      $('output').value = event.output;
      if (event.height != null) $('height').value = event.height;
    }
    if (event.stopped) {
      error();
      $('status').textContent = '処理を中止しました。作業フォルダから再開できます。';
      $('reveal').textContent = '作業フォルダを開く';
      $('reveal').hidden = !event.hasOutput;
      $('start').textContent = '処理を再開';
    } else if (event.code !== 0) {
      $('reveal').textContent = '作業フォルダを開く';
      $('reveal').hidden = !(event.hasOutput || state.savedOutput);
      if (event.stages) $('start').textContent = '処理を再開';
    } else if (state.complete) {
      $('start').textContent = '処理が完了しました';
    } else if (event.stages) {
      $('start').textContent = '処理を再開';
    }
    controls();
  }
});
controls();
