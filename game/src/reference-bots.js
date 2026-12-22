// BotArena reference bots and the bot interface they all implement.
//
// THE BOT INTERFACE
// -----------------
// A bot is a plain JavaScript object with an id, a name, a one-line
// strategy note, and a bid function:
//
//   var myBot = {
//     id: 'my-bot',
//     name: 'My Bot',
//     strategy: 'what it tries to do, in one line',
//     bid: function (state) { return state.cost + 2; }  // or null to pass
//   };
//
// bid(state) receives only what a bot may see on that order:
//   state.seed          the duel seed (string)
//   state.leg           1 or 2 (the order sequence is played twice)
//   state.seat          1 or 2 (Seat 1 wins equal bids, fixed priority)
//   state.orderIndex    0..29 within the leg
//   state.ordersLeft    orders remaining in this leg, this one included
//   state.size          capacity units the order needs (1..5)
//   state.ceiling       price ceiling in points (8..28)
//   state.cost          the bot's cost: 3 points per unit
//   state.capacityLeft  the bot's own remaining capacity (starts at 24)
//   state.capacityStart capacity at the start of the leg (24)
//
// It returns one hidden integer bid, or null to pass. A bid is valid
// only above cost, not above the ceiling, and only with enough
// capacity left; anything else is recorded as no valid bid. Bots must
// be deterministic: same state, same bid, every run. A bot that wants
// randomness derives it from the state (see zufallFixBid) — never from
// Math.random or the clock, or its duels stop replaying.
//
// To add a bot: write its bid function here, add it to referenceBots
// below, and it appears in every screen. The Developer page can also
// register a parameterised bot at runtime without editing files.

var BotArenaBots = (function () {
  'use strict';

  function headroom(state) {
    return state.ceiling - state.cost;
  }

  function canTake(state) {
    return state.capacityLeft >= state.size && headroom(state) >= 1;
  }

  // Sprint: bids the lowest legal price (cost + 1) on everything it can
  // carry. Wins almost every contested order, banks 1 point each, and
  // burns its 24 capacity early — volume over margin.
  function sprintBid(state) {
    if (!canTake(state)) return null;
    return state.cost + 1;
  }

  // Marge: bids for margin. Asks for most of the headroom and accepts
  // losing to anyone cheaper; when it wins, the order pays properly.
  function margeBid(state) {
    if (!canTake(state)) return null;
    // Thin headroom is not worth scarce capacity early in the leg.
    if (headroom(state) < state.size * 1.5 && state.ordersLeft > 6) return null;
    var ask = state.cost + Math.max(1, Math.round(headroom(state) * 0.78));
    return Math.min(state.ceiling, ask);
  }

  // Taktik: adapts to remaining capacity and orders left. Capacity is
  // the scarce resource: 24 units over 30 orders averaging 3 units. If
  // capacity is plentiful for the orders remaining, bid low and take
  // the work; if it is scarce, charge for it or let small-margin
  // orders go. Late in the leg, leftover capacity is worthless, so
  // the ask collapses toward cost + 1.
  function taktikBidWith(state, baseFraction, scarcityWeight, lateDiscount) {
    if (!canTake(state)) return null;
    var fairShare = state.capacityLeft / Math.max(1, state.ordersLeft);
    // fairShare ~0.8 means capacity exactly matches the average order
    // flow; below it capacity is scarce, above it there is slack.
    var scarcity = Math.max(0, Math.min(1, 1 - fairShare / 1.6));
    var marginPerUnit = headroom(state) / state.size;
    if (marginPerUnit < 1.8 && state.ordersLeft > 8 && fairShare < 1.2) {
      return null; // keep capacity for a better-paying order later
    }
    if (scarcity > 0.55 && marginPerUnit < 2.4 && state.ordersLeft > 6) {
      return null; // capacity is scarce: only rich orders earn it
    }
    var fraction = baseFraction + scarcityWeight * scarcity;
    if (state.ordersLeft <= 5) fraction *= lateDiscount;
    var ask = state.cost + Math.max(1, Math.round(headroom(state) * fraction));
    return Math.min(state.ceiling, ask);
  }

  function taktikBid(state) {
    return taktikBidWith(state, 0.38, 0.45, 0.45);
  }

  // Two frozen versions of Taktik for the version-comparison screen:
  // v1 charged hard whenever capacity looked scarce and often priced
  // itself out; v2 is the current, gentler curve. Comparing them on
  // identical seeds shows exactly which orders the tweak flipped.
  function taktikV1Bid(state) {
    return taktikBidWith(state, 0.12, 0.85, 0.8);
  }

  function taktikV2Bid(state) {
    return taktikBidWith(state, 0.38, 0.45, 0.45);
  }

  // Zufall-fix: seeded pseudo-random. The fraction comes from hashing
  // the visible state, so the bid is unpredictable-looking yet the
  // duel replays bit for bit from its seed.
  function zufallFixBid(state) {
    if (!canTake(state)) return null;
    var fraction = BotArenaEngine.seededFraction(
      [
        'zufall-fix',
        state.seed,
        state.leg,
        state.seat,
        state.orderIndex,
        state.capacityLeft,
      ].join(':')
    );
    if (fraction < 0.2) return null;
    var ask = state.cost + 1 + Math.floor(fraction * headroom(state));
    return Math.min(state.ceiling, ask);
  }

  // Sniper: only fires on rich orders (at least 2 points of headroom
  // per unit) and then bids cost + 2 to take them off the volume bots.
  // Starves quietly on a poor seed; devastating on a rich one.
  function sniperBid(state) {
    if (!canTake(state)) return null;
    if (headroom(state) < state.size * 2.5) return null;
    return Math.min(state.ceiling, state.cost + 2);
  }

  // Ledger: prices capacity like an accountant. It estimates what a
  // unit of capacity earns later (roughly 2 points) and bids so the
  // margin per unit clears that bar, shading down as the leg runs out
  // and unsold capacity loses its value.
  function ledgerBid(state) {
    if (!canTake(state)) return null;
    var urgency = state.ordersLeft <= 4 ? 0.4 : state.ordersLeft <= 10 ? 0.75 : 1;
    var targetMargin = Math.ceil(state.size * 2.0 * urgency);
    if (headroom(state) < targetMargin) {
      // Not worth the capacity — unless the leg is nearly over.
      if (state.ordersLeft > 3) return null;
      return state.cost + 1;
    }
    return Math.min(state.ceiling, state.cost + targetMargin);
  }

  var referenceBots = [
    {
      id: 'sprint',
      name: 'Sprint',
      strategy: 'Bids cost + 1 on everything it can carry — wins volume, banks 1 point an order.',
      bid: sprintBid,
    },
    {
      id: 'marge',
      name: 'Marge',
      strategy: 'Bids for margin near the ceiling; loses often, gets paid when it wins.',
      bid: margeBid,
    },
    {
      id: 'taktik',
      name: 'Taktik',
      strategy: 'Adapts to remaining capacity and orders left; charges when capacity is scarce.',
      bid: taktikBid,
    },
    {
      id: 'zufall-fix',
      name: 'Zufall-fix',
      strategy: 'Seeded pseudo-random bids — unpredictable, yet replays exactly from the seed.',
      bid: zufallFixBid,
    },
    {
      id: 'sniper',
      name: 'Sniper',
      strategy: 'Passes poor orders, snipes rich ones at cost + 2.',
      bid: sniperBid,
    },
    {
      id: 'ledger',
      name: 'Ledger',
      strategy: 'Prices each capacity unit at its later value and shades down late in the leg.',
      bid: ledgerBid,
    },
  ];

  // Versioned bots for the comparison screen: the two Taktik curves
  // plus every reference bot, so any pair can be diffed.
  var versionedBots = [
    {
      id: 'taktik-v1',
      name: 'Taktik v1',
      strategy: 'Old curve: opened near cost and only charged when capacity ran scarce.',
      bid: taktikV1Bid,
    },
    {
      id: 'taktik-v2',
      name: 'Taktik v2',
      strategy: 'Current curve: firmer opening ask, scarcity pricing, late-leg discount.',
      bid: taktikV2Bid,
    },
  ].concat(referenceBots);

  function botById(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return list[0];
  }

  // A parameterised bot for the Developer page: register a strategy by
  // numbers (margin fraction of headroom, minimum margin per unit to
  // bother, late-leg discount) with no code evaluation anywhere.
  function makeParameterBot(name, marginFraction, minMarginPerUnit, lateDiscount) {
    var cleanName = String(name || 'Custom bot').slice(0, 32);
    return {
      id: 'custom-' + cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name: cleanName,
      strategy:
        'Custom: asks ' + Math.round(marginFraction * 100) +
        '% of headroom, needs ' + minMarginPerUnit + ' margin/unit.',
      bid: function customBotBid(state) {
        if (!canTake(state)) return null;
        if (headroom(state) / state.size < minMarginPerUnit && state.ordersLeft > 4) {
          return null;
        }
        var fraction = marginFraction;
        if (state.ordersLeft <= 5) fraction *= lateDiscount;
        var ask = state.cost + Math.max(1, Math.round(headroom(state) * fraction));
        return Math.min(state.ceiling, ask);
      },
    };
  }

  return {
    referenceBots: referenceBots,
    versionedBots: versionedBots,
    botById: botById,
    makeParameterBot: makeParameterBot,
    sprintBid: sprintBid,
    margeBid: margeBid,
    taktikBid: taktikBid,
    taktikV1Bid: taktikV1Bid,
    taktikV2Bid: taktikV2Bid,
    zufallFixBid: zufallFixBid,
    sniperBid: sniperBid,
    ledgerBid: ledgerBid,
  };
})();
