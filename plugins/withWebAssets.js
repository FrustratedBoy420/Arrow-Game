const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

/**
 * Copies the offline web game (webapp/, built from arrow-game-web with `npm run build:app`)
 * into android/app/src/main/assets/web during `expo prebuild`, so App.tsx can load
 * file:///android_asset/web/index.html.
 */
module.exports = function withWebAssets(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const src = path.join(cfg.modRequest.projectRoot, 'webapp');
      if (!fs.existsSync(path.join(src, 'index.html'))) {
        throw new Error('webapp/index.html is missing. Run `npm run sync:web` first.');
      }
      const dest = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'assets', 'web');
      fs.rmSync(dest, { recursive: true, force: true });
      fs.mkdirSync(dest, { recursive: true });
      fs.cpSync(src, dest, { recursive: true });
      return cfg;
    }
  ]);
};
