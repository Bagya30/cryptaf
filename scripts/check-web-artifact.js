const fs = require('node:fs');
const path = require('node:path');

function validateWebArtifact(root) {
  if (!fs.statSync(path.join(root, 'index.html')).isFile() ||
      !fs.statSync(path.join(root, 'main.dart.js')).isFile()) {
    throw new Error('A Flutter Web artifact is required.');
  }

  function checkDirectory(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const filename = path.join(directory, entry.name);
      if (entry.isSymbolicLink() || /^(?:\.env(?:\.|$)|\.secret(?:\.|$))/i.test(entry.name) ||
          /\.(?:pem|key|p12)$/i.test(entry.name)) {
        throw new Error('Forbidden web artifact entry: ' + path.relative(root, filename));
      }
      if (entry.isDirectory()) {
        checkDirectory(filename);
      } else if (entry.name === 'app_config.txt') {
        const config = fs.readFileSync(filename, 'utf8');
        if (config.split(/\r?\n/).some((line) => line.trim() && !line.trim().startsWith('#'))) {
          throw new Error('Bundled app_config.txt must contain comments only.');
        }
      } else if (entry.name.endsWith('.json') && fs.statSync(filename).size < 1024 * 1024) {
        const config = fs.readFileSync(filename, 'utf8');
        if (/"(?:private_key|client_secret|MASTER_APP_KEY|CLOUDINARY_API_SECRET|GEMINI_API_KEY)"\s*:/.test(config)) {
          throw new Error('Forbidden runtime configuration in ' + path.relative(root, filename));
        }
      }
    }
  }
  checkDirectory(root);
}

if (require.main === module) {
  if (process.argv.length !== 3) throw new Error('Usage: node scripts/check-web-artifact.js <artifact directory>');
  validateWebArtifact(process.argv[2]);
  console.log('Flutter Web artifact configuration checks passed.');
}

module.exports = { validateWebArtifact };
