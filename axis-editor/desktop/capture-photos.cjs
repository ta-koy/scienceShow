const photoPattern = /\.(jpe?g|png|tiff?)$/i;

function isCapturePhoto(file) {
  return file.isFile() && photoPattern.test(file.name) && !/_diffuse\.|^mesh_/i.test(file.name);
}

module.exports = { isCapturePhoto };
