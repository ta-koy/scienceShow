const { existsSync } = require('node:fs');
const { basename, extname, join } = require('node:path');

const files = {
  project: 'aligned.rsproj',
  preview: 'adjustment-preview.rsproj',
  region: 'region-adjustment.rsproj',
  model: 'mesh.rsproj',
  refinement: 'mesh-region-adjustment.rsproj',
  refined: 'mesh-refined.rsproj',
  axes: 'axis-adjustment.rsproj',
  oriented: 'mixamo-aligned.zip',
  fbx: 'mixamo.fbx',
  raw: 'shapeweld.vrm',
  vrm: 'avatar.vrm',
};

const stageOutputs = {
  align: ['project', 'preview', 'region', 'model', 'refinement', 'refined', 'axes', 'oriented', 'fbx', 'raw', 'vrm'],
  region: ['region', 'model', 'refinement', 'refined', 'axes', 'oriented', 'fbx', 'raw', 'vrm'],
  build: ['model', 'refinement', 'refined', 'axes', 'oriented', 'fbx', 'raw', 'vrm'],
  refine: ['refinement', 'refined', 'axes', 'oriented', 'fbx', 'raw', 'vrm'],
  measure: ['axes', 'oriented', 'fbx', 'raw', 'vrm'],
  rig: ['fbx', 'raw', 'vrm'],
  convert: ['raw', 'vrm'],
};

function artifact(directory, config, key) {
  const name = files[key];
  const revision = config.revisions?.[key];
  const extension = extname(name);
  return join(directory, revision ? `${basename(name, extension)}-${revision}${extension}` : name);
}

function availableStages(directory, config, checkpoint) {
  const kind = config.input?.kind;
  const has = (key) => Boolean(directory && existsSync(artifact(directory, config, key)));
  const stages = [];
  if (kind === 'images') {
    stages.push('align');
    if (has('project')) {
      stages.push('region');
      if (config.regionReady || has('model') || checkpoint === 'region') stages.push('build');
    }
    if (has('model')) stages.push('refine');
    if (has('refined') || (has('model') && config.scanMeasuredHeight)) stages.push('measure');
  }
  if (kind === 'zip' || has('oriented')) stages.push('rig');
  if (['fbx', 'vrm'].includes(kind) || has('fbx')) stages.push('convert');
  return stages.filter((stage) => stage !== checkpoint);
}

module.exports = { artifact, availableStages, stageOutputs };
