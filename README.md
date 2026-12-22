# BotArena — Replayable Sealed-Bid Duel Arena

[![make.fun competition](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/linjiangyu52-coder/botarena-replayable-duel-p731/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/linjiangyu52-coder/botarena-replayable-duel-p731/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

BotArena is a complete browser app where autonomous bot strategies compete in
replayable sealed-bid duels over delivery orders. Watch a duel order by order,
replay a loss move by move from its seed, run a round-robin league of the
built-in bots, and diff two versions of your own bot on identical tasks.

## Open the app

The app is static files under `game/` with no build step and no network
requests. Serve the folder and open it in desktop Chrome:

```sh
cd game
python3 -m http.server 8080
# open http://localhost:8080
```

(Any static file server works; ES modules are not used, so the files also
open directly, but a server is the reliable route.)

## The discipline: sealed-bid delivery orders

- A duel has exactly **30 delivery orders**. Each needs **1–5 capacity
  units** and has a **price ceiling of 8–28 points**.
- Each bot starts each leg with **24 capacity units**.
- On every order both bots see the order size, the price ceiling and their
  own remaining capacity. Each submits one hidden integer bid, or passes.
- A bid is valid only **above the bot's cost (3 points per unit)**, not above
  the ceiling, and only with enough capacity left.
- The **lowest valid bid wins**; equal bids go to the fixed seat priority
  (**Seat 1** of the leg). The winner spends the capacity and earns
  **bid − cost**. An order with no valid bid goes to nobody.
- The same 30 orders are played **twice with the seats swapped**, each bot
  starting again with 24 units. Higher total score wins; equal totals draw.

## Screens

1. **Arena / live duel** — choose Bot A, Bot B and a seed; play, pause, step
   forward and back through all 60 orders with both bids, the winner,
   capacity left and running score visible, plus why each order went the
   way it did.
2. **Replay** — open any finished duel from its seed and step through every
   order. The seed and the 12-digit duel-log hash are shown large, and
   *Verify determinism* re-runs the duel from scratch and compares hashes.
3. **Leaderboard** — round-robin of all six built-in bots (each pair, both
   seat orders, three seeds by default) with wins, draws, losses, league
   points (3 per win, 1 per draw) and average score.
4. **Version comparison** — run bot version X and version Y (Taktik v1 vs
   v2 by default) against the same three opponents on the same seeds; see
   the score difference match by match and every order where the result
   changed.
5. **Developer** — the bot interface, JSON export/import of a full duel log
   (hash-verified on import), and a form to register a parameterised bot.

## Built-in bots (deterministic)

| Bot | Strategy |
| --- | --- |
| Sprint | Bids cost + 1 on everything it can carry — volume over margin. |
| Marge | Bids for margin near the ceiling; loses often, gets paid when it wins. |
| Taktik | Adapts to remaining capacity and orders left; charges when capacity is scarce. |
| Zufall-fix | Seeded pseudo-random bids — unpredictable, yet replays exactly. |
| Sniper | Passes poor orders, snipes rich ones at cost + 2. |
| Ledger | Prices each capacity unit at its later value, shades down late. |

## The bot interface

A bot is a JavaScript object whose `bid(state)` receives the visible state
and returns a bid or pass (`null`):

```js
var myBot = {
  id: 'my-bot',
  name: 'My Bot',
  strategy: 'one line on what it tries',
  bid: function (state) {
    // state: seed, leg, seat, orderIndex, ordersLeft,
    //        size, ceiling, cost, capacityLeft, capacityStart
    if (state.capacityLeft < state.size) return null; // pass
    return state.cost + 2; // hidden integer bid
  }
};
```

Bots must be deterministic: derive any randomness from the state (as
Zufall-fix does), never from `Math.random` or the clock, or the duel stops
replaying from its seed.

## Add a bot

1. Write its `bid(state)` in `game/src/reference-bots.js`.
2. Add it to the `referenceBots` array there — it appears on every screen,
   including the leaderboard and version comparison.
3. Or use the Developer page form to register a parameterised bot at
   runtime (ask % of headroom, minimum margin per unit, late-leg discount).

## Determinism

Orders come from a seeded generator (`game/src/duel-engine.js`) and every
bot is a pure function of the visible state, so the same seed and the same
two bots always produce exactly the same duel log. The log's canonical form
is fingerprinted into the 12-digit hash shown on the Arena and Replay
screens and stored in every exported JSON log.

## Repository layout

- `game/index.html`, `game/styles.css` — the app shell and styling.
- `game/src/duel-engine.js` — orders, bid validation, duel runner, log
  hash, export/import, leaderboard and version comparison.
- `game/src/reference-bots.js` — the bot interface and the six reference
  bots (plus Taktik v1/v2 for version comparison).
- `game/src/arena-app.js` — the five screens.
- `main.ts` — Node 22 program that writes `game/`, `screenshots/` and
  `dossier.json` to `/output` (set `MAKEFUN_OUTPUT_DIR` to run it locally).
- `screenshots/` — real captures of the running app: live duel, replay,
  leaderboard, version comparison.
- `vendor/makefun-game.ts` — make.fun's dossier library, unchanged.

## License

MIT — see `LICENSE`.
