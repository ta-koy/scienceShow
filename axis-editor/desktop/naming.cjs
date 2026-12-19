const { existsSync } = require('node:fs');
const { basename, extname, join } = require('node:path');

function localTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `T${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function outputPath(root, inputPath, kind, date = new Date(), exists = existsSync) {
  const name = basename(inputPath);
  // Folder names such as "photos.v2" must keep their dots; only file inputs drop an extension.
  const base = kind === 'images' ? name : basename(name, extname(name));
  const prefix = `${base}-${localTimestamp(date)}`;
  let candidate = join(root, 'output', prefix);
  for (let index = 2; exists(candidate); index++) candidate = join(root, 'output', `${prefix}-${index}`);
  return candidate;
}

module.exports = { localTimestamp, outputPath };
