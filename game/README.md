# Outbound

An original arrow-escape puzzle for Android and the web. Tap an arrow: if nothing is in front of
it, it slides off the board. Clear every arrow to win. Bumping into another arrow costs one of
three hearts.

## Features

- Login screen (Login placeholder + Play as Guest), welcome gift, 7-day daily reward streak.
- Scrolling world map: winding road, worlds every 20 levels, stars under each level, grows as you scroll.
- Pre-level card with star targets, level banner and fly-in board animation.
- Stars by time: 3 stars under the level's target time, 2 under 1.8x, 1 for finishing.
- Coins: earned from wins (first clear + new stars) and daily rewards; spent on hints (25) and heart refills (40).
- Premium (demo checkout, Rs 49/month, 30 days): unlocks Hard mode (bigger boards, long arrows, 2 hearts),
  double daily rewards, +5 hints. No real payment is taken yet.
- Endless generated levels in both modes; arrows cover every cell; every level solvable by construction
  (tests: normal 1-1000, hard 1-400).
- Candy-style theme (bundled Fredoka font, SVG icons), particles, confetti, synthesised sounds, haptics.
- Progress saved locally; saves from v1.0/1.1 migrate automatically.

## Run

Requires Node 24.22+.

```bash
npm install
npm run dev        # play in the browser (also reachable from a phone on the same Wi-Fi)
npm test           # rules, generator and save-data tests
node e2e/flows.mjs # with `npm run dev` running: plays real levels in Chrome (win/back/home/replay flows)
```

`index.html#level=N` / `#hard=N` opens a level directly (developer shortcut, needs a logged-in save).

## Build the Android APK

Requires JDK 21 and the Android SDK (`ANDROID_HOME`).

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=$HOME/Library/Android/sdk
npm run android:apk
# -> android/app/build/outputs/apk/debug/app-debug.apk
```

To ship an update that installs over the old one, raise `versionCode` in
`android/app/build.gradle` and keep signing with the same key (`~/.android/debug.keystore` for
debug builds; back it up). The debug APK is signed with a local debug key: fine for installing on your own phones, not for
the Play Store. A Play release needs your own release keystore and `./gradlew bundleRelease`.

## Layout

| Path | Purpose |
|---|---|
| `src/core/` | Types, deterministic RNG |
| `src/game/board.ts` | Game rules: blocking, moving, removal |
| `src/game/generator.ts` | Level generator and difficulty curve |
| `src/game/solver.ts` | Exact solvability check |
| `src/render/boardView.ts` | Canvas drawing, animation, touch input |
| `src/platform/` | Sound, haptics |
| `src/state/` | Save format + migration, economy rules (stars, coins, daily reward, premium) |
| `src/ui/` | Map, popups helpers, effects |
| `src/main.ts` | Screens and game flow |
| `e2e/flows.mjs` | Browser tests of the full player journey |
| `art/` | Icon sources |
| `android/` | Capacitor Android project |
