// BotArena duel engine: deterministic sealed-bid delivery duels.
// Rules implemented exactly as briefed:
//   - a duel is 30 delivery orders, each needing 1..5 capacity units,
//     each with a price ceiling of 8..28 points;
//   - each bot starts each leg with 24 capacity units;
//   - on every order both bots see the order size, the price ceiling and
//     their own remaining capacity, then submit one hidden integer bid
//     or pass (null);
//   - a bid is valid only above the bot's cost (3 points per unit), not
//     above the ceiling, and only with enough capacity left;
//   - the lowest valid bid wins; equal bids go to the fixed seat
//     priority (Seat 1 of the leg); the winner spends the capacity and
//     earns bid minus cost;
//   - the same 30 orders are played twice with the seats swapped, each
//     bot starting again with 24 units; higher total wins, equal draws.
// The same seed and the same two bots always produce the same duel log,
// and duelLogHash() fingerprints that log for the replay screen.

var BotArenaEngine = (function () {
  'use strict';

  var ORDERS_PER_DUEL = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;
  var MIN_ORDER_SIZE = 1;
  var MAX_ORDER_SIZE = 5;
  var MIN_CEILING = 8;
  var MAX_CEILING = 28;

  // --- deterministic randomness -------------------------------------------
  // A small string hash (xmur3-style) turns any seed text into a 32-bit
  // state, and mulberry32 expands it. No Math.random anywhere: a seed
  // fully determines the orders, and seeded bots hash their own context.

  function hashSeedString(text) {
    var h = 1779033703 ^ text.length;
    for (var i = 0; i < text.length; i++) {
      h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function createSeededRandom(seedText) {
    var state = hashSeedString(String(seedText));
    return function nextRandom() {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // A stable pseudo-random fraction for one exact context (used by the
  // seeded-random reference bot, so its bid depends only on what it sees).
  function seededFraction(contextText) {
    var h = hashSeedString(contextText);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }

  // --- orders --------------------------------------------------------------
  // Ceilings stay inside 8..28. They are drawn so that at least one valid
  // bid exists (ceiling above cost): a size-5 order costs 15, so an
  // independent 8..28 draw would strand many large orders with no legal
  // bid at all and teach nothing. The headroom above cost is what the
  // bots actually fight over, so that is the random part.

  function generateDeliveryOrders(seed) {
    var random = createSeededRandom('botarena-orders:' + String(seed));
    var orders = [];
    for (var i = 0; i < ORDERS_PER_DUEL; i++) {
      var size = MIN_ORDER_SIZE + Math.floor(random() * MAX_ORDER_SIZE);
      var cost = size * COST_PER_UNIT;
      var lowestCeiling = Math.max(MIN_CEILING, cost + 1);
      var ceiling =
        lowestCeiling +
        Math.floor(random() * (MAX_CEILING - lowestCeiling + 1));
      orders.push({ index: i, size: size, ceiling: ceiling, cost: cost });
    }
    return orders;
  }

  // --- bid validation ------------------------------------------------------

  function validateBid(bid, order, capacityLeft) {
    if (bid === null || bid === undefined) {
      return { bid: null, valid: false, passed: true, reason: 'passed' };
    }
    if (typeof bid !== 'number' || !isFinite(bid) || Math.floor(bid) !== bid) {
      return { bid: bid, valid: false, passed: false, reason: 'not an integer bid' };
    }
    if (capacityLeft < order.size) {
      return { bid: bid, valid: false, passed: false, reason: 'not enough capacity left' };
    }
    if (bid <= order.cost) {
      return { bid: bid, valid: false, passed: false, reason: 'at or below cost ' + order.cost };
    }
    if (bid > order.ceiling) {
      return { bid: bid, valid: false, passed: false, reason: 'above ceiling ' + order.ceiling };
    }
    return { bid: bid, valid: true, passed: false, reason: 'valid bid' };
  }

  // The visible state a bot receives. Deliberately only what the brief
  // allows it to see: the order, its own capacity, and where it sits.
  function visibleStateForBot(seed, leg, seat, order, capacityLeft) {
    return {
      seed: String(seed),
      leg: leg,
      seat: seat,
      orderIndex: order.index,
      ordersLeft: ORDERS_PER_DUEL - order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost: order.cost,
      capacityLeft: capacityLeft,
      capacityStart: START_CAPACITY,
    };
  }

  function askBotForBid(bot, state) {
    try {
      return bot.bid(state);
    } catch (err) {
      return null;
    }
  }

  // --- one duel ------------------------------------------------------------
  // botA and botB are { id, name, bid(state) }. Leg 1 seats botA in
  // Seat 1 (tie priority) and botB in Seat 2; leg 2 swaps them over the
  // identical order sequence. Every entry records both bids, why the
  // order went the way it did, and the running capacity and score.

  function runDuel(seed, botA, botB) {
    var orders = generateDeliveryOrders(seed);
    var entries = [];
    var totals = {};
    totals[botA.id] = 0;
    totals[botB.id] = 0;
    var ordersWon = {};
    ordersWon[botA.id] = 0;
    ordersWon[botB.id] = 0;

    for (var leg = 1; leg <= 2; leg++) {
      var seat1 = leg === 1 ? botA : botB;
      var seat2 = leg === 1 ? botB : botA;
      var capacity = {};
      capacity[botA.id] = START_CAPACITY;
      capacity[botB.id] = START_CAPACITY;
      var legScore = {};
      legScore[botA.id] = 0;
      legScore[botB.id] = 0;

      for (var i = 0; i < orders.length; i++) {
        var order = orders[i];
        var raw1 = askBotForBid(
          seat1,
          visibleStateForBot(seed, leg, 1, order, capacity[seat1.id])
        );
        var raw2 = askBotForBid(
          seat2,
          visibleStateForBot(seed, leg, 2, order, capacity[seat2.id])
        );
        var check1 = validateBid(raw1, order, capacity[seat1.id]);
        var check2 = validateBid(raw2, order, capacity[seat2.id]);

        var winner = null;
        var why = '';
        if (check1.valid && check2.valid) {
          if (check1.bid < check2.bid) {
            winner = seat1;
            why = seat1.name + ' bid lower (' + check1.bid + ' < ' + check2.bid + ')';
          } else if (check2.bid < check1.bid) {
            winner = seat2;
            why = seat2.name + ' bid lower (' + check2.bid + ' < ' + check1.bid + ')';
          } else {
            winner = seat1;
            why =
              'equal bids at ' + check1.bid +
              ' — fixed seat priority gives the order to Seat 1 (' + seat1.name + ')';
          }
        } else if (check1.valid) {
          winner = seat1;
          why = seat2.name + ' ' + check2.reason + ', so ' + seat1.name + ' takes it unopposed';
        } else if (check2.valid) {
          winner = seat2;
          why = seat1.name + ' ' + check1.reason + ', so ' + seat2.name + ' takes it unopposed';
        } else {
          why = 'no valid bid (' + seat1.name + ' ' + check1.reason +
            '; ' + seat2.name + ' ' + check2.reason + ') — order goes to nobody';
        }

        var profit = 0;
        if (winner) {
          var winningBid = winner === seat1 ? check1.bid : check2.bid;
          profit = winningBid - order.cost;
          capacity[winner.id] -= order.size;
          legScore[winner.id] += profit;
          totals[winner.id] += profit;
          ordersWon[winner.id] += 1;
        }

        var bids = {};
        bids[seat1.id] = check1;
        bids[seat2.id] = check2;
        var capacityAfter = {};
        capacityAfter[botA.id] = capacity[botA.id];
        capacityAfter[botB.id] = capacity[botB.id];
        var legScoreAfter = {};
        legScoreAfter[botA.id] = legScore[botA.id];
        legScoreAfter[botB.id] = legScore[botB.id];
        var totalAfter = {};
        totalAfter[botA.id] = totals[botA.id];
        totalAfter[botB.id] = totals[botB.id];

        entries.push({
          leg: leg,
          orderIndex: order.index,
          size: order.size,
          ceiling: order.ceiling,
          cost: order.cost,
          seat1BotId: seat1.id,
          seat2BotId: seat2.id,
          bids: bids,
          winnerId: winner ? winner.id : null,
          profit: profit,
          why: why,
          capacityAfter: capacityAfter,
          legScoreAfter: legScoreAfter,
          totalAfter: totalAfter,
        });
      }
    }

    var winnerId = null;
    if (totals[botA.id] > totals[botB.id]) winnerId = botA.id;
    else if (totals[botB.id] > totals[botA.id]) winnerId = botB.id;

    var duel = {
      format: 'botarena-duel/1',
      seed: String(seed),
      botA: { id: botA.id, name: botA.name },
      botB: { id: botB.id, name: botB.name },
      orders: orders,
      entries: entries,
      totals: totals,
      ordersWon: ordersWon,
      winnerId: winnerId,
    };
    duel.hash = duelLogHash(duel);
    return duel;
  }

  // --- log identity --------------------------------------------------------
  // Canonical JSON of everything that decides the result, fingerprinted
  // with a 53-bit hash rendered as 12 hex digits. Two runs of the same
  // seed and bots must print the same hash; the replay screen shows it
  // big so a screenshot proves which duel it is.

  function canonicalDuelLog(duel) {
    var lines = [
      'botarena-duel/1',
      'seed=' + duel.seed,
      'A=' + duel.botA.id,
      'B=' + duel.botB.id,
    ];
    duel.entries.forEach(function (e) {
      lines.push(
        [
          e.leg,
          e.orderIndex,
          e.size,
          e.ceiling,
          e.seat1BotId,
          bidText(e.bids[e.seat1BotId]),
          bidText(e.bids[e.seat2BotId]),
          e.winnerId || '-',
          e.profit,
          e.why,
        ].join('|')
      );
    });
    lines.push('totals=' + duel.totals[duel.botA.id] + ':' + duel.totals[duel.botB.id]);
    return lines.join('\n');
  }

  function bidText(check) {
    if (!check || check.bid === null || check.bid === undefined) return 'pass';
    return String(check.bid) + (check.valid ? '' : '!');
  }

  function duelLogHash(duel) {
    var text = canonicalDuelLog(duel);
    var h1 = 0xdeadbeef ^ text.length;
    var h2 = 0x41c6ce57 ^ text.length;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var combined = 4294967296 * (2097151 & h2) + (h1 >>> 0);
    var hex = combined.toString(16);
    while (hex.length < 12) hex = '0' + hex;
    return hex.slice(0, 12);
  }

  // --- export / import -----------------------------------------------------

  function exportDuelLogJson(duel) {
    return JSON.stringify(duel, null, 2);
  }

  function importDuelLogJson(text) {
    var duel = JSON.parse(text);
    if (!duel || duel.format !== 'botarena-duel/1') {
      throw new Error('not a botarena-duel/1 log');
    }
    if (!Array.isArray(duel.entries) || duel.entries.length !== ORDERS_PER_DUEL * 2) {
      throw new Error('a duel log holds exactly ' + ORDERS_PER_DUEL * 2 + ' entries');
    }
    if (!duel.botA || !duel.botB || !duel.totals) {
      throw new Error('log is missing its bots or totals');
    }
    var recomputed = duelLogHash(duel);
    if (duel.hash && duel.hash !== recomputed) {
      throw new Error(
        'hash mismatch: log says ' + duel.hash + ', entries hash to ' + recomputed
      );
    }
    duel.hash = recomputed;
    return duel;
  }

  // --- leaderboard ---------------------------------------------------------
  // Round-robin of every built-in bot: each pair meets on each seed in
  // both seat orders (A-vs-B and B-vs-A are separate duels, because seat
  // priority flips with the listing). League points: 3 per win, 1 draw.

  function runRoundRobinLeaderboard(bots, seeds) {
    var table = {};
    bots.forEach(function (bot) {
      table[bot.id] = {
        bot: bot,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        leaguePoints: 0,
        scoreFor: 0,
        scoreAgainst: 0,
        ordersWon: 0,
      };
    });
    var fixtures = [];
    for (var i = 0; i < bots.length; i++) {
      for (var j = 0; j < bots.length; j++) {
        if (i === j) continue;
        seeds.forEach(function (seed) {
          var duel = runDuel(seed, bots[i], bots[j]);
          fixtures.push(duel);
          var rowA = table[bots[i].id];
          var rowB = table[bots[j].id];
          rowA.played += 1;
          rowB.played += 1;
          rowA.scoreFor += duel.totals[bots[i].id];
          rowA.scoreAgainst += duel.totals[bots[j].id];
          rowB.scoreFor += duel.totals[bots[j].id];
          rowB.scoreAgainst += duel.totals[bots[i].id];
          rowA.ordersWon += duel.ordersWon[bots[i].id];
          rowB.ordersWon += duel.ordersWon[bots[j].id];
          if (duel.winnerId === bots[i].id) {
            rowA.wins += 1;
            rowB.losses += 1;
            rowA.leaguePoints += 3;
          } else if (duel.winnerId === bots[j].id) {
            rowB.wins += 1;
            rowA.losses += 1;
            rowB.leaguePoints += 3;
          } else {
            rowA.draws += 1;
            rowB.draws += 1;
            rowA.leaguePoints += 1;
            rowB.leaguePoints += 1;
          }
        });
      }
    }
    var rows = bots.map(function (bot) {
      var row = table[bot.id];
      row.averageScore = row.played ? row.scoreFor / row.played : 0;
      row.averageMargin = row.played
        ? (row.scoreFor - row.scoreAgainst) / row.played
        : 0;
      return row;
    });
    rows.sort(function (a, b) {
      return (
        b.leaguePoints - a.leaguePoints ||
        b.averageMargin - a.averageMargin ||
        b.averageScore - a.averageScore ||
        (a.bot.name < b.bot.name ? -1 : 1)
      );
    });
    return { rows: rows, fixtures: fixtures, seeds: seeds.slice() };
  }

  // --- version comparison --------------------------------------------------
  // Version X and version Y each face the same opponents on the same
  // seeds. A changed order is one where the version bot's outcome
  // (won / lost / nobody, or the profit it banked) differs between the
  // two runs — the exact orders a developer replays after a tweak.

  function outcomeFor(entry, botId) {
    if (entry.winnerId === botId) return 'won +' + entry.profit;
    if (entry.winnerId === null) return 'nobody';
    return 'lost';
  }

  function compareBotVersions(versionX, versionY, opponents, seeds) {
    var matches = [];
    var changedOrders = [];
    var totalX = 0;
    var totalY = 0;
    var winsX = 0;
    var winsY = 0;

    opponents.forEach(function (opponent) {
      seeds.forEach(function (seed) {
        var duelX = runDuel(seed, versionX, opponent);
        var duelY = runDuel(seed, versionY, opponent);
        totalX += duelX.totals[versionX.id];
        totalY += duelY.totals[versionY.id];
        if (duelX.winnerId === versionX.id) winsX += 1;
        if (duelY.winnerId === versionY.id) winsY += 1;
        matches.push({
          opponent: opponent,
          seed: String(seed),
          duelX: duelX,
          duelY: duelY,
          scoreX: duelX.totals[versionX.id],
          scoreY: duelY.totals[versionY.id],
          opponentScoreX: duelX.totals[opponent.id],
          opponentScoreY: duelY.totals[opponent.id],
          difference: duelY.totals[versionY.id] - duelX.totals[versionX.id],
        });
        for (var k = 0; k < duelX.entries.length; k++) {
          var ex = duelX.entries[k];
          var ey = duelY.entries[k];
          var outcomeX = outcomeFor(ex, versionX.id);
          var outcomeY = outcomeFor(ey, versionY.id);
          if (outcomeX !== outcomeY) {
            changedOrders.push({
              opponentName: opponent.name,
              seed: String(seed),
              leg: ex.leg,
              orderIndex: ex.orderIndex,
              size: ex.size,
              ceiling: ex.ceiling,
              cost: ex.cost,
              bidX: ex.bids[versionX.id].bid,
              bidY: ey.bids[versionY.id].bid,
              opponentBidX: ex.bids[opponent.id].bid,
              opponentBidY: ey.bids[opponent.id].bid,
              outcomeX: outcomeX,
              outcomeY: outcomeY,
              whyX: ex.why,
              whyY: ey.why,
            });
          }
        }
      });
    });

    return {
      versionX: versionX,
      versionY: versionY,
      opponents: opponents,
      seeds: seeds.slice(),
      matches: matches,
      changedOrders: changedOrders,
      totalX: totalX,
      totalY: totalY,
      difference: totalY - totalX,
      winsX: winsX,
      winsY: winsY,
    };
  }

  return {
    ORDERS_PER_DUEL: ORDERS_PER_DUEL,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    hashSeedString: hashSeedString,
    createSeededRandom: createSeededRandom,
    seededFraction: seededFraction,
    generateDeliveryOrders: generateDeliveryOrders,
    validateBid: validateBid,
    visibleStateForBot: visibleStateForBot,
    runDuel: runDuel,
    canonicalDuelLog: canonicalDuelLog,
    duelLogHash: duelLogHash,
    exportDuelLogJson: exportDuelLogJson,
    importDuelLogJson: importDuelLogJson,
    runRoundRobinLeaderboard: runRoundRobinLeaderboard,
    compareBotVersions: compareBotVersions,
  };
})();
