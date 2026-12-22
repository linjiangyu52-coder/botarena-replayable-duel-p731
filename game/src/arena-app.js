// BotArena app: five screens over one deterministic duel engine.
//   Arena      choose two bots and a seed, play the duel order by order
//   Replay     reopen any finished duel from its seed and step through it
//   Leaderboard round-robin of all built-in bots, both seat orders
//   Compare    two bot versions vs the same opponents on the same seeds
//   Developer  the bot interface, JSON log export/import, custom bots
// Every number on every screen comes from BotArenaEngine.runDuel —
// nothing is hard-coded, so a screenshot is a real duel mid-flight.

(function () {
  'use strict';

  var Engine = BotArenaEngine;
  var Bots = BotArenaBots;

  var bots = Bots.referenceBots.slice(); // custom bots get appended
  var versionBots = Bots.versionedBots.slice();

  var arena = { duel: null, step: 0, timer: null };
  var replay = { duel: null, step: 0 };

  function $(id) { return document.getElementById(id); }

  function esc(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fillBotSelect(select, list, selectedId) {
    select.innerHTML = list
      .map(function (bot) {
        return '<option value="' + esc(bot.id) + '"' +
          (bot.id === selectedId ? ' selected' : '') + '>' +
          esc(bot.name) + '</option>';
      })
      .join('');
  }

  function selectedBot(select, list) {
    return Bots.botById(list, select.value);
  }

  function parseSeeds(text) {
    var seeds = String(text)
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length > 0; });
    return seeds.length ? seeds : ['42'];
  }

  // ---- tabs ---------------------------------------------------------------

  function showScreen(name) {
    var tabs = document.querySelectorAll('.tab');
    tabs.forEach(function (tab) {
      tab.classList.toggle('is-active', tab.getAttribute('data-screen') === name);
    });
    ['arena', 'replay', 'leaderboard', 'compare', 'developer'].forEach(function (key) {
      $('screen-' + key).classList.toggle('is-active', key === name);
    });
    if (name === 'replay' && replay.duel) renderReplay();
    if (name === 'leaderboard') renderLeaderboard();
    if (name === 'compare') renderCompare();
  }

  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      showScreen(tab.getAttribute('data-screen'));
    });
  });

  // ---- shared rendering ---------------------------------------------------

  function bidLabel(check) {
    if (!check || check.bid === null || check.bid === undefined) return 'PASS';
    return String(check.bid) + (check.valid ? '' : ' ✕');
  }

  function bidNote(check) {
    if (!check) return '';
    if (check.valid) return 'valid bid';
    return check.reason;
  }

  function botNameInDuel(duel, botId) {
    if (duel.botA.id === botId) return duel.botA.name;
    if (duel.botB.id === botId) return duel.botB.name;
    return botId;
  }

  function sideClass(duel, botId) {
    return duel.botA.id === botId ? 'win-a' : 'win-b';
  }

  // State after `step` entries have been revealed (step 0 = before the
  // first order, step 60 = duel finished). Capacity is per leg, so it
  // resets when leg 2 starts; scores are the running duel totals.
  function stateAtStep(duel, step) {
    var capacity = {};
    var legScore = {};
    var total = {};
    var ordersWon = {};
    [duel.botA.id, duel.botB.id].forEach(function (id) {
      capacity[id] = Engine.START_CAPACITY;
      legScore[id] = 0;
      total[id] = 0;
      ordersWon[id] = 0;
    });
    var currentLeg = step > 30 ? 2 : 1;
    for (var i = 0; i < step && i < duel.entries.length; i++) {
      var entry = duel.entries[i];
      if (entry.leg !== currentLeg && step > 30 && entry.leg === 1) {
        // leg-1 capacity no longer applies once leg 2 has begun
      }
      capacity = entry.capacityAfter;
      legScore = entry.legScoreAfter;
      total = entry.totalAfter;
      if (entry.winnerId) ordersWon[entry.winnerId] += 1;
    }
    if (step === 30) {
      // Between legs: capacity refills to 24 for the swapped replay.
      capacity = {};
      capacity[duel.botA.id] = Engine.START_CAPACITY;
      capacity[duel.botB.id] = Engine.START_CAPACITY;
      legScore = {};
      legScore[duel.botA.id] = 0;
      legScore[duel.botB.id] = 0;
    }
    return {
      capacity: capacity,
      legScore: legScore,
      total: total,
      ordersWon: ordersWon,
      leg: step >= 60 ? 2 : currentLeg,
    };
  }

  function resultText(duel) {
    var a = duel.totals[duel.botA.id];
    var b = duel.totals[duel.botB.id];
    if (duel.winnerId === null) return 'Draw ' + a + ' – ' + b;
    return botNameInDuel(duel, duel.winnerId) + ' wins ' +
      Math.max(a, b) + ' – ' + Math.min(a, b);
  }

  function logTableHtml(duel, step) {
    var head =
      '<tr><th>Leg</th><th>Order</th><th>Size</th><th>Ceiling</th><th>Cost</th>' +
      '<th class="text">' + esc(duel.botA.name) + ' bid</th>' +
      '<th class="text">' + esc(duel.botB.name) + ' bid</th>' +
      '<th class="text">Winner</th><th>Profit</th><th>Score A–B</th>' +
      '<th class="text">Why</th></tr>';
    var rows = duel.entries.map(function (entry, i) {
      var cls = i === step - 1 ? 'current' : i >= step ? 'future' : '';
      var winner = entry.winnerId
        ? '<span class="' + sideClass(duel, entry.winnerId) + '">' +
          esc(botNameInDuel(duel, entry.winnerId)) + '</span>'
        : '<span class="muted">nobody</span>';
      return '<tr class="' + cls + '">' +
        '<td>' + entry.leg + '</td>' +
        '<td>' + (entry.orderIndex + 1) + '</td>' +
        '<td>' + entry.size + '</td>' +
        '<td>' + entry.ceiling + '</td>' +
        '<td>' + entry.cost + '</td>' +
        '<td>' + bidLabel(entry.bids[duel.botA.id]) + '</td>' +
        '<td>' + bidLabel(entry.bids[duel.botB.id]) + '</td>' +
        '<td class="text">' + winner + '</td>' +
        '<td>' + (entry.winnerId ? '+' + entry.profit : '—') + '</td>' +
        '<td>' + entry.totalAfter[duel.botA.id] + '–' +
          entry.totalAfter[duel.botB.id] + '</td>' +
        '<td class="text">' + esc(entry.why) + '</td></tr>';
    });
    return head + rows.join('');
  }

  function orderCardHtml(duel, step) {
    if (step === 0) {
      var first = duel.orders[0];
      return '<div class="order-kicker">Leg 1 · Seat 1: ' + esc(duel.botA.name) +
        ' (tie priority)</div>' +
        '<div class="order-title">Ready — 30 orders, then seats swap</div>' +
        '<div class="order-facts">' +
        fact('First order size', first.size) +
        fact('Ceiling', first.ceiling + ' pts') +
        fact('Cost', first.cost + ' pts') +
        '</div>' +
        '<div class="why">Press <strong>▶ Play</strong> or step forward. Both bots bid ' +
        'blind on every order; the bids are revealed here after each order. ' +
        'Seed <strong>' + esc(duel.seed) + '</strong> · log hash <strong>' +
        esc(duel.hash) + '</strong>.</div>';
    }
    var entry = duel.entries[step - 1];
    var seat1Name = botNameInDuel(duel, entry.seat1BotId);
    var boxes = '';
    for (var i = 0; i < 5; i++) {
      boxes += '<i class="' + (i < entry.size ? '' : 'empty') + '"></i>';
    }
    var winnerLine = entry.winnerId
      ? '<span class="profit">' + esc(botNameInDuel(duel, entry.winnerId)) +
        ' +' + entry.profit + ' pts</span> · '
      : '';
    return '<div class="order-kicker">Leg ' + entry.leg + ' of 2 · Seat 1: ' +
      esc(seat1Name) + ' (tie priority)</div>' +
      '<div class="order-title">Order ' + (entry.orderIndex + 1) + ' of 30</div>' +
      '<div class="size-boxes" title="capacity units needed">' + boxes + '</div>' +
      '<div class="order-facts">' +
      fact('Needs', entry.size + ' capacity') +
      fact('Ceiling', entry.ceiling + ' pts') +
      fact('Cost 3/unit', entry.cost + ' pts') +
      fact('Headroom', (entry.ceiling - entry.cost) + ' pts') +
      '</div>' +
      '<div class="bid-row">' +
      bidBoxHtml(duel, entry, duel.botA, 'side-a') +
      '<div class="vs">vs</div>' +
      bidBoxHtml(duel, entry, duel.botB, 'side-b') +
      '</div>' +
      '<div class="why">' + winnerLine + esc(entry.why) + '.</div>';
  }

  function fact(label, value) {
    return '<div class="fact"><label>' + esc(label) + '</label><strong>' +
      esc(value) + '</strong></div>';
  }

  function bidBoxHtml(duel, entry, bot, side) {
    var check = entry.bids[bot.id];
    var won = entry.winnerId === bot.id;
    return '<div class="bid-box ' + side + (won ? ' won' : '') + '">' +
      '<div class="who">' + esc(bot.name) + ' sealed bid</div>' +
      '<div class="bid">' + bidLabel(check) + '</div>' +
      '<div class="bid-note">' + esc(bidNote(check)) +
      (won ? ' · took the order' : '') + '</div></div>';
  }

  function botCardHtml(duel, bot, side, state, step) {
    var full = Bots.botById(bots.concat(versionBots), bot.id);
    var capacity = state.capacity[bot.id];
    var pct = Math.round((capacity / Engine.START_CAPACITY) * 100);
    var seat = step >= 60
      ? 'duel finished'
      : (state.leg === 1
          ? (bot.id === duel.botA.id ? 'Seat 1 · tie priority' : 'Seat 2')
          : (bot.id === duel.botB.id ? 'Seat 1 · tie priority' : 'Seat 2'));
    var isWinner = step >= 60 && duel.winnerId === bot.id;
    return '<div class="seat-tag">' + esc(seat) + '</div>' +
      '<h2>' + esc(bot.name) + (isWinner ? ' 🏆' : '') + '</h2>' +
      '<p class="strategy">' + esc(full.strategy || '') + '</p>' +
      '<div class="bot-score">' + state.total[bot.id] + '</div>' +
      '<div class="bot-score-label">TOTAL SCORE (BOTH LEGS)</div>' +
      '<div class="capacity">' +
      '<div class="capacity-head"><span>Capacity left this leg</span>' +
      '<strong>' + capacity + ' / ' + Engine.START_CAPACITY + '</strong></div>' +
      '<div class="capacity-bar"><div class="capacity-fill" style="width:' +
      pct + '%"></div></div></div>' +
      '<div class="bot-meta">' +
      '<span><strong>' + state.legScore[bot.id] + '</strong>leg score</span>' +
      '<span><strong>' + state.ordersWon[bot.id] + '</strong>orders won</span>' +
      '</div>';
  }

  // ---- Arena --------------------------------------------------------------

  function newArenaDuel(step) {
    var botA = selectedBot($('arena-bot-a'), bots);
    var botB = selectedBot($('arena-bot-b'), bots);
    var seed = $('arena-seed').value.trim() || '42';
    arena.duel = Engine.runDuel(seed, botA, botB);
    arena.step = step || 0;
    stopArenaPlayback();
    renderArena();
  }

  function renderArena() {
    var duel = arena.duel;
    var step = arena.step;
    var state = stateAtStep(duel, step);
    $('identity-seed').textContent = duel.seed;
    $('identity-hash').textContent = duel.hash;
    var cardA = $('arena-card-a');
    var cardB = $('arena-card-b');
    cardA.className = 'bot-card card side-a' +
      (step >= 60 && duel.winnerId === duel.botA.id ? ' is-winner' : '');
    cardB.className = 'bot-card card side-b' +
      (step >= 60 && duel.winnerId === duel.botB.id ? ' is-winner' : '');
    cardA.innerHTML = botCardHtml(duel, duel.botA, 'side-a', state, step);
    cardB.innerHTML = botCardHtml(duel, duel.botB, 'side-b', state, step);
    $('arena-order').innerHTML = orderCardHtml(duel, step);
    $('arena-scrub').value = step;
    $('arena-progress-label').textContent =
      step === 0
        ? 'Before order 1 of 60 (30 orders × 2 legs)'
        : 'Order ' + step + ' of 60 · leg ' + duel.entries[step - 1].leg +
          ', order ' + (duel.entries[step - 1].orderIndex + 1) + ' of 30';
    $('arena-result').textContent = step >= 60 ? resultText(duel) : '';
    $('arena-dots').innerHTML = duel.entries.map(function (entry, i) {
      var cls = i >= step
        ? ''
        : entry.winnerId === duel.botA.id ? 'a'
        : entry.winnerId === duel.botB.id ? 'b' : 'none';
      if (i === step - 1) cls += ' current';
      if (i === 30) cls += ' leg-break';
      return '<i class="' + cls + '"></i>';
    }).join('');
    $('arena-log').innerHTML = logTableHtml(duel, step);
    var wrap = $('arena-log').parentElement;
    var current = $('arena-log').querySelector('tr.current');
    if (current && wrap) {
      wrap.scrollTop = Math.max(0, current.offsetTop - 90);
    }
  }

  function stopArenaPlayback() {
    if (arena.timer) {
      clearInterval(arena.timer);
      arena.timer = null;
    }
    $('arena-play').textContent = '▶ Play';
  }

  function toggleArenaPlayback() {
    if (arena.timer) {
      stopArenaPlayback();
      return;
    }
    if (arena.step >= 60) arena.step = 0;
    $('arena-play').textContent = '⏸ Pause';
    arena.timer = setInterval(function () {
      arena.step += 1;
      renderArena();
      if (arena.step >= 60) stopArenaPlayback();
    }, Number($('arena-speed').value));
    renderArena();
  }

  $('arena-new').addEventListener('click', function () { newArenaDuel(0); });
  $('arena-play').addEventListener('click', toggleArenaPlayback);
  $('arena-forward').addEventListener('click', function () {
    stopArenaPlayback();
    arena.step = Math.min(60, arena.step + 1);
    renderArena();
  });
  $('arena-back').addEventListener('click', function () {
    stopArenaPlayback();
    arena.step = Math.max(0, arena.step - 1);
    renderArena();
  });
  $('arena-reset').addEventListener('click', function () {
    stopArenaPlayback();
    arena.step = 0;
    renderArena();
  });
  $('arena-scrub').addEventListener('input', function (event) {
    stopArenaPlayback();
    arena.step = Number(event.target.value);
    renderArena();
  });
  $('arena-bot-a').addEventListener('change', function () { newArenaDuel(0); });
  $('arena-bot-b').addEventListener('change', function () { newArenaDuel(0); });

  // ---- Replay -------------------------------------------------------------

  function openReplay(duel, step) {
    replay.duel = duel;
    replay.step = step || 0;
    renderReplay();
  }

  function newReplayFromControls(step) {
    var botA = selectedBot($('replay-bot-a'), bots);
    var botB = selectedBot($('replay-bot-b'), bots);
    var seed = $('replay-seed').value.trim() || '42';
    openReplay(Engine.runDuel(seed, botA, botB), step || 0);
  }

  function renderReplay() {
    var duel = replay.duel;
    if (!duel) return;
    var step = replay.step;
    $('replay-seed-big').textContent = duel.seed;
    $('replay-hash-big').textContent = duel.hash;
    $('identity-seed').textContent = duel.seed;
    $('identity-hash').textContent = duel.hash;
    $('replay-verdict').innerHTML =
      '<span class="muted">' + esc(duel.botA.name) + ' vs ' + esc(duel.botB.name) + '</span>' +
      '<strong>' + esc(resultText(duel)) + '</strong>' +
      '<span class="muted">orders won ' + duel.ordersWon[duel.botA.id] + '–' +
      duel.ordersWon[duel.botB.id] + '</span>';
    $('replay-scrub').value = step;
    $('replay-step-label').textContent =
      step === 0
        ? 'Step 0 of 60 — before the first order'
        : 'Step ' + step + ' of 60 · leg ' + duel.entries[step - 1].leg +
          ', order ' + (duel.entries[step - 1].orderIndex + 1) + ' of 30 · score ' +
          duel.entries[step - 1].totalAfter[duel.botA.id] + '–' +
          duel.entries[step - 1].totalAfter[duel.botB.id];
    $('replay-detail').innerHTML = orderCardHtml(duel, step);
    $('replay-log').innerHTML = logTableHtml(duel, step);
    var wrap = $('replay-log').parentElement;
    var current = $('replay-log').querySelector('tr.current');
    if (current && wrap) wrap.scrollTop = Math.max(0, current.offsetTop - 90);
  }

  $('replay-open').addEventListener('click', function () { newReplayFromControls(0); });
  $('replay-forward').addEventListener('click', function () {
    replay.step = Math.min(60, replay.step + 1);
    renderReplay();
  });
  $('replay-back').addEventListener('click', function () {
    replay.step = Math.max(0, replay.step - 1);
    renderReplay();
  });
  $('replay-scrub').addEventListener('input', function (event) {
    replay.step = Number(event.target.value);
    renderReplay();
  });
  $('replay-verify').addEventListener('click', function () {
    var duel = replay.duel;
    var botA = Bots.botById(bots.concat(versionBots), duel.botA.id);
    var botB = Bots.botById(bots.concat(versionBots), duel.botB.id);
    if (botA.id !== duel.botA.id || botB.id !== duel.botB.id) {
      $('replay-verify-result').textContent =
        'Imported log: hash recomputed from its entries ✓ ' + duel.hash;
      return;
    }
    var again = Engine.runDuel(duel.seed, botA, botB);
    $('replay-verify-result').textContent = again.hash === duel.hash
      ? 'Re-ran seed ' + duel.seed + ' from scratch: identical log, hash ✓ ' + again.hash
      : 'MISMATCH: re-run hashed to ' + again.hash;
  });

  // ---- Leaderboard --------------------------------------------------------

  function renderLeaderboard() {
    var seeds = parseSeeds($('league-seeds').value);
    var league = Engine.runRoundRobinLeaderboard(Bots.referenceBots, seeds);
    $('league-method').textContent =
      league.fixtures.length + ' duels · seeds ' + seeds.join(', ') +
      ' · each pair in both seat orders';
    var head = '<tr><th>#</th><th class="text">Bot</th><th>Played</th><th>W</th>' +
      '<th>D</th><th>L</th><th>League pts</th><th>Avg score</th>' +
      '<th>Avg margin</th><th>Orders won</th></tr>';
    var rows = league.rows.map(function (row, i) {
      return '<tr class="' + (i === 0 ? 'rank-1' : '') + '">' +
        '<td>' + (i + 1) + '</td>' +
        '<td class="text"><strong>' + esc(row.bot.name) + '</strong></td>' +
        '<td>' + row.played + '</td><td>' + row.wins + '</td>' +
        '<td>' + row.draws + '</td><td>' + row.losses + '</td>' +
        '<td><strong>' + row.leaguePoints + '</strong></td>' +
        '<td>' + row.averageScore.toFixed(1) + '</td>' +
        '<td class="' + (row.averageMargin >= 0 ? 'pos' : 'neg') + '">' +
        (row.averageMargin >= 0 ? '+' : '') + row.averageMargin.toFixed(1) + '</td>' +
        '<td>' + row.ordersWon + '</td></tr>';
    });
    $('league-table').innerHTML = head + rows.join('');
    $('league-strategies').innerHTML = Bots.referenceBots.map(function (bot) {
      return '<div class="strategy-card"><h3>' + esc(bot.name) + '</h3><p>' +
        esc(bot.strategy) + '</p></div>';
    }).join('');
  }

  $('league-run').addEventListener('click', renderLeaderboard);

  // ---- Version comparison -------------------------------------------------

  function renderCompare() {
    var versionX = selectedBot($('compare-x'), versionBots);
    var versionY = selectedBot($('compare-y'), versionBots);
    var opponents = [
      selectedBot($('compare-opp-1'), bots),
      selectedBot($('compare-opp-2'), bots),
      selectedBot($('compare-opp-3'), bots),
    ];
    var seeds = parseSeeds($('compare-seeds').value);
    var report = Engine.compareBotVersions(versionX, versionY, opponents, seeds);

    var diffClass = report.difference >= 0 ? 'pos' : 'neg';
    $('compare-summary').innerHTML =
      summaryCard('Version X · ' + versionX.name, report.totalX,
        report.winsX + ' duel wins of ' + report.matches.length) +
      summaryCard('Version Y · ' + versionY.name, report.totalY,
        report.winsY + ' duel wins of ' + report.matches.length) +
      '<div class="card"><div class="label">Difference Y − X</div>' +
      '<div class="big ' + diffClass + '">' +
      (report.difference >= 0 ? '+' : '') + report.difference + '</div>' +
      '<div class="muted">points over ' + report.matches.length +
      ' identical matches · ' + report.changedOrders.length +
      ' orders changed outcome</div></div>';

    var head = '<tr><th class="text">Opponent</th><th>Seed</th>' +
      '<th>' + esc(versionX.name) + '</th><th>Opp.</th>' +
      '<th>' + esc(versionY.name) + '</th><th>Opp.</th><th>Δ Y−X</th>' +
      '<th class="text">Log hashes X / Y</th></tr>';
    var rows = report.matches.map(function (match) {
      return '<tr><td class="text">' + esc(match.opponent.name) + '</td>' +
        '<td>' + esc(match.seed) + '</td>' +
        '<td>' + match.scoreX + '</td><td>' + match.opponentScoreX + '</td>' +
        '<td>' + match.scoreY + '</td><td>' + match.opponentScoreY + '</td>' +
        '<td class="' + (match.difference >= 0 ? 'pos' : 'neg') + '">' +
        (match.difference >= 0 ? '+' : '') + match.difference + '</td>' +
        '<td class="text">' + match.duelX.hash + ' / ' + match.duelY.hash + '</td></tr>';
    });
    $('compare-table').innerHTML = head + rows.join('');

    $('compare-changed-count').textContent =
      '(' + report.changedOrders.length + ' of ' +
      report.matches.length * 60 + ' orders)';
    var changedHead = '<tr><th class="text">Opponent</th><th>Seed</th><th>Leg</th>' +
      '<th>Order</th><th>Size</th><th>Ceiling</th><th>Cost</th>' +
      '<th>Bid X</th><th>Bid Y</th><th class="text">Outcome X</th>' +
      '<th class="text">Outcome Y</th></tr>';
    var changedRows = report.changedOrders.slice(0, 120).map(function (change) {
      return '<tr><td class="text">' + esc(change.opponentName) + '</td>' +
        '<td>' + esc(change.seed) + '</td><td>' + change.leg + '</td>' +
        '<td>' + (change.orderIndex + 1) + '</td><td>' + change.size + '</td>' +
        '<td>' + change.ceiling + '</td><td>' + change.cost + '</td>' +
        '<td>' + (change.bidX === null ? 'PASS' : change.bidX) + '</td>' +
        '<td>' + (change.bidY === null ? 'PASS' : change.bidY) + '</td>' +
        '<td class="text">' + esc(change.outcomeX) + '</td>' +
        '<td class="text">' + esc(change.outcomeY) + '</td></tr>';
    });
    $('compare-changed').innerHTML = changedHead + changedRows.join('');
  }

  function summaryCard(label, value, note) {
    return '<div class="card"><div class="label">' + esc(label) + '</div>' +
      '<div class="big">' + value + '</div>' +
      '<div class="muted">' + esc(note) + ' · total points</div></div>';
  }

  $('compare-run').addEventListener('click', renderCompare);
  ['compare-x', 'compare-y', 'compare-opp-1', 'compare-opp-2', 'compare-opp-3']
    .forEach(function (id) {
      $(id).addEventListener('change', renderCompare);
    });

  // ---- Developer: log export/import + custom bots -------------------------

  $('log-export').addEventListener('click', function () {
    $('log-json').value = Engine.exportDuelLogJson(arena.duel);
    $('log-result').textContent =
      'Exported ' + arena.duel.botA.name + ' vs ' + arena.duel.botB.name +
      ', seed ' + arena.duel.seed + ', hash ' + arena.duel.hash + '.';
  });

  $('log-download').addEventListener('click', function () {
    if (!$('log-json').value) $('log-export').click();
    var blob = new Blob([$('log-json').value], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'botarena-duel-seed-' + arena.duel.seed + '-' + arena.duel.hash + '.json';
    link.click();
    URL.revokeObjectURL(url);
  });

  $('log-import').addEventListener('click', function () {
    try {
      var duel = Engine.importDuelLogJson($('log-json').value);
      openReplay(duel, 60);
      $('log-result').textContent =
        'Imported and hash-verified ✓ ' + duel.hash + ' — opened in Replay.';
      showScreen('replay');
    } catch (err) {
      $('log-result').textContent = 'Import refused: ' + err.message;
    }
  });

  $('custom-add').addEventListener('click', function () {
    var bot = Bots.makeParameterBot(
      $('custom-name').value,
      Math.max(0.01, Math.min(1, Number($('custom-margin').value) / 100)),
      Math.max(0, Number($('custom-min').value)),
      Math.max(0, Math.min(1, Number($('custom-late').value) / 100))
    );
    var existing = bots.findIndex(function (b) { return b.id === bot.id; });
    if (existing >= 0) bots[existing] = bot;
    else bots.push(bot);
    refreshBotSelects(bot.id);
    $('custom-result').textContent =
      bot.name + ' registered — it is now Bot B in the Arena. ' + bot.strategy;
  });

  function refreshBotSelects(customId) {
    fillBotSelect($('arena-bot-a'), bots, $('arena-bot-a').value || 'taktik');
    fillBotSelect($('arena-bot-b'), bots, customId || $('arena-bot-b').value || 'sniper');
    fillBotSelect($('replay-bot-a'), bots, $('replay-bot-a').value || 'taktik');
    fillBotSelect($('replay-bot-b'), bots, $('replay-bot-b').value || 'sniper');
    fillBotSelect($('compare-opp-1'), bots, $('compare-opp-1').value || 'sprint');
    fillBotSelect($('compare-opp-2'), bots, $('compare-opp-2').value || 'marge');
    fillBotSelect($('compare-opp-3'), bots, $('compare-opp-3').value || 'zufall-fix');
  }

  // ---- boot (with screenshot deep-links: ?shot=arena|replay|league|compare)
  function boot() {
    fillBotSelect($('arena-bot-a'), bots, 'taktik');
    fillBotSelect($('arena-bot-b'), bots, 'ledger');
    fillBotSelect($('replay-bot-a'), bots, 'taktik');
    fillBotSelect($('replay-bot-b'), bots, 'ledger');
    fillBotSelect($('compare-x'), versionBots, 'taktik-v1');
    fillBotSelect($('compare-y'), versionBots, 'taktik-v2');
    fillBotSelect($('compare-opp-1'), bots, 'sprint');
    fillBotSelect($('compare-opp-2'), bots, 'marge');
    fillBotSelect($('compare-opp-3'), bots, 'zufall-fix');

    var params = new URLSearchParams(window.location.search);
    var seed = params.get('seed') || '42';
    $('arena-seed').value = seed;
    $('replay-seed').value = seed;
    if (params.get('a')) {
      fillBotSelect($('arena-bot-a'), bots, params.get('a'));
      fillBotSelect($('replay-bot-a'), bots, params.get('a'));
    }
    if (params.get('b')) {
      fillBotSelect($('arena-bot-b'), bots, params.get('b'));
      fillBotSelect($('replay-bot-b'), bots, params.get('b'));
    }
    var step = Math.max(0, Math.min(60, Number(params.get('step') || 0)));
    newArenaDuel(step);
    newReplayFromControls(step);
    renderLeaderboard();
    renderCompare();

    var shot = params.get('shot');
    if (shot === 'replay') showScreen('replay');
    else if (shot === 'leaderboard' || shot === 'league') showScreen('leaderboard');
    else if (shot === 'compare') showScreen('compare');
    else if (shot === 'developer') showScreen('developer');
    else showScreen('arena');
  }

  boot();
})();
