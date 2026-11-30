# ArrowVerse (Android app)

Version 2 of the app is a thin Expo shell around the web game (`arrow-game-web`).
The UI and every game mechanic come from the web build, so the app and the website stay identical.

## How it works

- `webapp/` holds the offline web bundle, built from `arrow-game-web` with `npm run build:app`
  (hash routing, relative asset paths, no service worker or install prompts).
- `plugins/withWebAssets.js` copies `webapp/` into `android/app/src/main/assets/web` during prebuild.
- `App.tsx` loads `file:///android_asset/web/index.html` in a WebView and bridges share, clipboard,
  vibration, external links, the back button, deep links (`arrowversemultiplayer://join/CODE`)
  and the status bar colour.
- `src/legacyMigration.ts` moves progress from the old React Native app (v1.x AsyncStorage) into the
  web store on the first launch after the update.

## Update the game

```bash
npm run sync:web          # builds ../arrow-game-web in app mode and refreshes webapp/
```

Commit `webapp/` afterwards: EAS builds only see committed files.

## Build

```bash
npm run build:aab         # Play Store bundle (EAS production profile, package com.app.arrow_verse)
npm run build:apk         # installable APK for testing (EAS preview profile)
```
