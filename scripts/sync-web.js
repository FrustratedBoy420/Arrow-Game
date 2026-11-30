/**
 * Builds the web game in app mode and copies it into webapp/.
 * Usage: npm run sync:web            (expects ../arrow-game-web)
 *        WEB_DIR=path npm run sync:web
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const webDir = path.resolve(process.env.WEB_DIR || path.join(__dirname, '..', '..', 'arrow-game-web'));
const out = path.join(webDir, 'dist-app');
const dest = path.join(__dirname, '..', 'webapp');

execSync('npm run build:app', { cwd: webDir, stdio: 'inherit' });
fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(out, dest, { recursive: true });
fs.rmSync(path.join(dest, 'sw.js'), { force: true }); // the app never registers a service worker
console.log(`webapp/ updated from ${out}`);
