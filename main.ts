// BotArena entry program (Node 22, standard library only).
//
// The app itself is the static site under game/ — open game/index.html
// through any static file server and it plays offline, no build step:
// five screens (Arena, Replay, Leaderboard, Version comparison,
// Developer) over one deterministic sealed-bid duel engine.
//
// This program hands the entry in. It copies game/ and screenshots/
// beside this file into /output and writes /output/dossier.json with
// make.fun's vendored buildDossier, byte for byte as the gate rebuilds
// it. The program runs twice in the grader and both runs must write
// the same bytes, so nothing here reads the clock or the network.
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Preflight: fail loudly here rather than handing in a broken entry.
// The brief wants the app under game/ with index.html at its root and
// 3 to 4 screenshots (live duel, replay, leaderboard, comparison),
// each at most 256 KiB.
const indexHtml = join(here, 'game', 'index.html');
if (!existsSync(indexHtml)) {
  throw new Error('BotArena: game/index.html is missing');
}
const screenshotsDir = join(here, 'screenshots');
const screenshots = existsSync(screenshotsDir)
  ? readdirSync(screenshotsDir).filter((name) => !name.startsWith('.')).sort()
  : [];
if (screenshots.length < 3 || screenshots.length > 4) {
  throw new Error(
    'BotArena: screenshots/ must hold 3 to 4 images, found ' + screenshots.length,
  );
}
for (const name of screenshots) {
  const bytes = statSync(join(screenshotsDir, name)).size;
  if (bytes > 262144) {
    throw new Error('BotArena: screenshots/' + name + ' is ' + bytes + ' bytes (max 262144)');
  }
}

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
cpSync(screenshotsDir, join(out, 'screenshots'), { recursive: true });

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const dossier = buildDossier(out, caps);
writeFileSync(join(out, 'dossier.json'), dossier);
console.log(
  'BotArena: wrote game/, screenshots/ (' +
    screenshots.join(', ') +
    ') and dossier.json (' +
    Buffer.byteLength(dossier) +
    ' bytes) to ' +
    out,
);
