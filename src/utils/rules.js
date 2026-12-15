// Exact tiered bid increment formula from playauctiongame.com client bundle (58d6d8a9e103ab07.js)
// Stored in Lakhs:
// < 100L (< 1.00 Cr): +5L (0.05 Cr)
// 100L - 199L (1.00 - 1.99 Cr): +10L (0.10 Cr)
// 200L - 499L (2.00 - 4.99 Cr): +20L (0.20 Cr)
// >= 500L (>= 5.00 Cr): +25L (0.25 Cr)
export function getNextBidIncrement(currentPrice) {
  const priceInLakhs = Math.round(currentPrice * 100);

  if (priceInLakhs < 100) {
    return 0.05; // +5 Lakhs
  } else if (priceInLakhs < 200) {
    return 0.10; // +10 Lakhs
  } else if (priceInLakhs < 500) {
    return 0.20; // +20 Lakhs
  } else {
    return 0.25; // +25 Lakhs
  }
}

export function roundCrores(amount) {
  return Math.round(Number(amount || 0) * 100) / 100;
}

export function getNextBidPrice(currentPrice, basePrice) {
  if (!currentPrice || currentPrice <= 0) {
    return roundCrores(basePrice);
  }
  return roundCrores(currentPrice + getNextBidIncrement(currentPrice));
}

export function getJumpBidOptions(currentPrice, basePrice, maxPurse) {
  const minNext = getNextBidPrice(currentPrice, basePrice);
  const anchor = currentPrice > 0 ? currentPrice : basePrice;
  const rawSteps = [0.5, 1.0, 2.0, 5.0];
  const seen = new Set();
  const options = [];

  for (const step of rawSteps) {
    const candidate = roundCrores(anchor + step);
    // Must strictly exceed standard next increment and fit in remaining purse
    if (candidate > minNext && candidate <= maxPurse && !seen.has(candidate)) {
      seen.add(candidate);
      options.push({
        label: `+${formatMoney(step)}`,
        amount: candidate,
        delta: step
      });
    }
  }
  return options;
}

export function validateJumpBid(targetAmount, currentPrice, basePrice, team, player) {
  const numeric = roundCrores(targetAmount);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return { valid: false, reason: 'Enter a valid bid amount.' };
  }
  const minNext = getNextBidPrice(currentPrice, basePrice);
  if (numeric < minNext) {
    return { valid: false, reason: `Bid must be at least ${formatMoney(minNext)}.` };
  }
  // Enforce clean 5-lakh increments
  const lakhs = Math.round(numeric * 100);
  if (lakhs % 5 !== 0) {
    return { valid: false, reason: 'Jump bids must be in ₹5 L (0.05 Cr) increments.' };
  }
  if (!canTeamBid(team, numeric, player)) {
    if (!team) return { valid: false, reason: 'No active franchise.' };
    if (player.isOverseas && team.overseasCount >= 8) {
      return { valid: false, reason: 'Overseas cap (8/8) reached.' };
    }
    if (team.squad.length >= 25) {
      return { valid: false, reason: 'Squad limit (25/25) reached.' };
    }
    return { valid: false, reason: `Insufficient purse (${formatMoney(team.purse)} left).` };
  }
  return { valid: true, amount: numeric };
}

export function formatMoney(amountInCrores) {
  if (amountInCrores === null || amountInCrores === undefined || Number.isNaN(Number(amountInCrores))) {
    return '₹0.00 Cr';
  }
  const num = Number(amountInCrores);
  const priceInLakhs = Math.round(num * 100);
  if (priceInLakhs < 100) {
    return `₹${priceInLakhs} L`;
  }
  return `₹${num.toFixed(2)} Cr`;
}

// playauctiongame.com enforces:
// 1. squad.length < team.maxSquad (default 25)
// 2. if isOverseas, team.overseasCount < 8
// 3. nextBid <= team.purse (teams can spend down to full purse without artificial reserves)
export function canTeamBid(team, nextPrice, player) {
  if (!team || !player) return false;

  if (player.isOverseas && team.overseasCount >= 8) {
    return false;
  }

  if (team.squad.length >= 25) {
    return false;
  }

  if (roundCrores(nextPrice) > roundCrores(team.purse)) {
    return false;
  }

  return true;
}

export function evaluateBotValuation(botTeam, player) {
  let valuation = player.basePrice * (player.tier === 1 ? 4.2 : 2.2);

  const role = player.role;
  const roleCount = botTeam.squad.filter(p => p.role === role).length;

  if (role === 'Wicket-Keeper' && roleCount >= 2) valuation *= 0.6;
  if (role === 'Bowler' && roleCount < 5) valuation *= 1.3;
  if (role === 'Batter' && roleCount < 5) valuation *= 1.3;
  if (role === 'All-Rounder' && roleCount < 4) valuation *= 1.35;

  if (player.isOverseas && botTeam.overseasCount >= 6) {
    valuation *= 0.7;
  }

  // Slight franchise affinity if previous team
  if (player.previousTeamId === botTeam.id) {
    valuation *= 1.18;
  }

  return roundCrores(Math.min(valuation, botTeam.purse));
}

export function decideBotBid(botTeam, player, currentPrice, currentBidderId) {
  if (!botTeam || currentBidderId === botTeam.id) return false;

  const nextPrice = getNextBidPrice(currentPrice, player.basePrice);
  if (!canTeamBid(botTeam, nextPrice, player)) return false;

  const valuation = evaluateBotValuation(botTeam, player);
  return nextPrice <= valuation;
}

export function decideBotRtmAction(phase, team, player, originalBid, counterBid) {
  const valuation = evaluateBotValuation(team, player);

  if (phase === 'rtm_prompt') {
    const willing = originalBid <= valuation * 1.1 && canTeamBid(team, originalBid, player);
    return { action: willing ? 'use_rtm' : 'decline_rtm' };
  }

  if (phase === 'rtm_counter') {
    // Winning bidder chooses whether to hike above originalBid
    const headroom = valuation - originalBid;
    if (headroom >= 1.0 && canTeamBid(team, roundCrores(originalBid + 1.0), player)) {
      const hikeStep = headroom >= 2.5 ? 2.0 : 1.0;
      const counterAmount = roundCrores(Math.min(team.purse, originalBid + hikeStep));
      return { action: 'submit_counter', amount: counterAmount };
    }
    return { action: 'submit_counter', amount: originalBid };
  }

  if (phase === 'rtm_final') {
    const targetPrice = counterBid ?? originalBid;
    const willing = targetPrice <= valuation * 1.15 && canTeamBid(team, targetPrice, player);
    return { action: willing ? 'match_counter' : 'fold_counter' };
  }

  return { action: 'decline_rtm' };
}
