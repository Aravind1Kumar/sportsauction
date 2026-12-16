import { TEAMS } from '../data/teams.js';
import { getPlayersForMode } from '../data/players.js';
import {
  canTeamBid,
  decideBotBid,
  decideBotRtmAction,
  formatMoney,
  getNextBidPrice,
  roundCrores,
  validateJumpBid
} from './rules.js';

export const VALID_MODES = new Set(['mega', 'mini', 'legends']);
export const VALID_REACTIONS = new Set(['🔥', '🔨', '💰', '🤯', '👏', '😂', '⚡', '🏆']);
export const TEAM_MAP = new Map(TEAMS.map((t) => [t.id, t]));

export function sanitizeText(raw, maxLen, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return cleaned ? cleaned.slice(0, maxLen) : fallback;
}

export function sanitizeRoomCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export function generateRoomCode(existingCodesSet = null) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 25; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    if (!existingCodesSet || !existingCodesSet.has(code)) return code;
  }
  return 'IPL' + Math.floor(100 + Math.random() * 900);
}

export function getModeDisplayName(mode) {
  if (mode === 'mini') return 'IPL 2026 Mini Auction';
  if (mode === 'legends') return 'All-Time IPL Legends';
  return 'IPL 2026 Mega Auction';
}

export function formatClock(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Now';
  }
}

export function createSystemMessage(text) {
  const now = Date.now();
  return {
    id: `sys_${now}_${Math.random().toString(36).slice(2, 8)}`,
    sender: 'Auction Desk',
    senderName: 'Auction Desk',
    teamId: null,
    teamColor: null,
    isSystem: true,
    text,
    timestamp: now,
    time: formatClock(now)
  };
}

export function appendChatMessage(room, msg) {
  room.chatMessages.push(msg);
  if (room.chatMessages.length > 120) {
    room.chatMessages = room.chatMessages.slice(-120);
  }
  room.lastActivityAt = Date.now();
}

export function findClientTeamId(room, clientId) {
  for (const [teamId, owner] of Object.entries(room.claimedTeams)) {
    if (owner.clientId === clientId) return teamId;
  }
  return null;
}

export function getClientDisplayInfo(room, clientId) {
  const teamId = findClientTeamId(room, clientId);
  if (teamId) {
    const seat = room.claimedTeams[teamId];
    const team = TEAM_MAP.get(teamId);
    return {
      name: seat.name,
      teamId,
      teamShortName: team?.shortName || teamId,
      teamColor: team?.primaryColor || '#F59E0B',
      isSpectator: false
    };
  }
  const spec = room.spectators[clientId];
  if (spec) {
    return {
      name: spec.name,
      teamId: null,
      teamShortName: null,
      teamColor: null,
      isSpectator: true
    };
  }
  return null;
}

export function getConnectedCount(room) {
  let count = 0;
  for (const owner of Object.values(room.claimedTeams)) {
    if (owner.connected) count++;
  }
  for (const spec of Object.values(room.spectators)) {
    if (spec.connected) count++;
  }
  return count;
}

export function serializePublicRoomSummary(room) {
  return {
    code: room.code,
    title: room.modeName,
    gameMode: room.gameMode,
    modeName: room.modeName,
    host: room.hostName,
    status: room.status,
    teamsCount: Object.keys(room.claimedTeams).length,
    spectatorCount: Object.values(room.spectators).filter((s) => s.connected).length,
    onlineCount: getConnectedCount(room),
    purse: room.startingPurse,
    timer: room.bidTimer,
    fillBots: room.fillBots,
    rtmEnabled: room.rtmEnabled,
    claimedTeamIds: Object.keys(room.claimedTeams),
    createdAt: room.createdAt
  };
}

export function serializeRoom(room) {
  const claimedTeams = {};
  for (const [teamId, seat] of Object.entries(room.claimedTeams)) {
    claimedTeams[teamId] = {
      clientId: seat.clientId,
      name: seat.name,
      isHost: seat.isHost,
      connected: seat.connected
    };
  }

  const spectators = Object.values(room.spectators)
    .filter((s) => s.connected)
    .map((s) => ({
      clientId: s.clientId,
      name: s.name
    }));

  const highestBidder = room.highestBidderId
    ? room.teams.find((t) => t.id === room.highestBidderId) || null
    : null;

  const typingUsers = Array.from(room.typingUsers.values()).map((u) => ({
    clientId: u.clientId,
    name: u.name,
    teamShortName: u.teamShortName
  }));

  return {
    code: room.code,
    visibility: room.visibility,
    gameMode: room.gameMode,
    modeName: room.modeName,
    startingPurse: room.startingPurse,
    bidTimer: room.bidTimer,
    fillBots: room.fillBots,
    rtmEnabled: room.rtmEnabled,
    hostClientId: room.hostClientId,
    hostName: room.hostName,
    status: room.status,
    claimedTeams,
    spectators,
    humanCount: Object.keys(room.claimedTeams).length,
    spectatorCount: spectators.length,
    onlineCount: getConnectedCount(room),
    teams: room.teams,
    pool: room.pool,
    currentIndex: room.currentIndex,
    roundState: room.roundState,
    currentPrice: room.currentPrice,
    highestBidderId: room.highestBidderId,
    highestBidder: highestBidder
      ? {
          id: highestBidder.id,
          name: highestBidder.name,
          shortName: highestBidder.shortName,
          primaryColor: highestBidder.primaryColor,
          secondaryColor: highestBidder.secondaryColor,
          textColor: highestBidder.textColor,
          logo: highestBidder.logo,
          jerseyBg: highestBidder.jerseyBg
        }
      : null,
    bidHistory: room.bidHistory,
    timer: room.timer,
    maxTimer: room.maxTimer,
    isPaused: room.isPaused,
    callOutText: room.callOutText,
    rtmState: room.rtmState,
    soldCelebration: room.soldCelebration,
    chatMessages: room.chatMessages,
    typingUsers,
    watchlists: room.watchlists
  };
}

export function createRoomState(payload, connectionId = 'local') {
  const clientId = sanitizeText(payload?.clientId, 64) || `c_${connectionId}`;
  const requestedCode = sanitizeRoomCode(payload?.code);
  const code = requestedCode.length >= 4 ? requestedCode : generateRoomCode();
  const teamId = sanitizeText(payload?.teamId, 10, 'CSK').toUpperCase();
  if (!TEAM_MAP.has(teamId)) {
    return { ok: false, error: 'Invalid IPL franchise selected.' };
  }

  const ownerName = sanitizeText(payload?.ownerName, 24, 'Host');
  const visibility = payload?.visibility === 'private' ? 'private' : 'public';
  const gameMode = VALID_MODES.has(payload?.gameMode) ? payload.gameMode : 'mega';
  const startingPurse = [80, 90, 100, 120].includes(Number(payload?.startingPurse))
    ? Number(payload.startingPurse)
    : 120;
  const bidTimer = [5, 8, 10, 15].includes(Number(payload?.bidTimer))
    ? Number(payload.bidTimer)
    : 10;
  const fillBots = Boolean(payload?.fillBots);
  const rtmEnabled = payload?.rtmEnabled !== false;
  const now = Date.now();

  const room = {
    code,
    visibility,
    gameMode,
    modeName: getModeDisplayName(gameMode),
    startingPurse,
    bidTimer,
    fillBots,
    rtmEnabled,
    hostClientId: clientId,
    hostName: ownerName,
    status: 'waiting',
    claimedTeams: {
      [teamId]: {
        clientId,
        socketIds: new Set([connectionId]),
        name: ownerName,
        isHost: true,
        connected: true,
        joinedAt: now
      }
    },
    spectators: {},
    watchlists: { [clientId]: [] },
    teams: [],
    pool: [],
    currentIndex: 0,
    roundState: 'ready',
    currentPrice: 0,
    highestBidderId: null,
    bidHistory: [],
    timer: bidTimer,
    maxTimer: bidTimer,
    isPaused: false,
    callOutText: '',
    rtmState: null,
    soldCelebration: null,
    chatMessages: [
      createSystemMessage(
        `Room ${code} (${getModeDisplayName(gameMode)}) created by ${ownerName} (${teamId}). Share the code or invite link!`
      )
    ],
    typingUsers: new Map(),
    tickInterval: null,
    botTimeout: null,
    createdAt: now,
    lastActivityAt: now
  };

  return { ok: true, room, teamId, clientId };
}

export function joinRoomSeat(room, payload, connectionId = 'local') {
  const clientId = sanitizeText(payload?.clientId, 64) || `c_${connectionId}`;
  const ownerName =
    sanitizeText(payload?.ownerName, 24) || `Owner_${Math.floor(100 + Math.random() * 900)}`;
  const wantSpectator = Boolean(payload?.asSpectator);

  const existingTeamId = findClientTeamId(room, clientId);
  if (existingTeamId) {
    const seat = room.claimedTeams[existingTeamId];
    seat.socketIds.add(connectionId);
    seat.connected = true;
    return { ok: true, teamId: existingTeamId, isSpectator: false, clientId };
  }

  if (wantSpectator || room.status !== 'waiting') {
    if (!room.spectators[clientId]) {
      room.spectators[clientId] = {
        clientId,
        socketIds: new Set([connectionId]),
        name: ownerName,
        connected: true,
        joinedAt: Date.now()
      };
      appendChatMessage(room, createSystemMessage(`👀 ${ownerName} joined as a Spectator.`));
    } else {
      room.spectators[clientId].socketIds.add(connectionId);
      room.spectators[clientId].connected = true;
    }
    if (!room.watchlists[clientId]) room.watchlists[clientId] = [];
    return { ok: true, teamId: null, isSpectator: true, clientId };
  }

  let requestedTeamId = sanitizeText(payload?.teamId, 10, '').toUpperCase();
  if (!TEAM_MAP.has(requestedTeamId) || room.claimedTeams[requestedTeamId]) {
    const openTeam = TEAMS.find((t) => !room.claimedTeams[t.id]);
    if (!openTeam) {
      room.spectators[clientId] = {
        clientId,
        socketIds: new Set([connectionId]),
        name: ownerName,
        connected: true,
        joinedAt: Date.now()
      };
      if (!room.watchlists[clientId]) room.watchlists[clientId] = [];
      appendChatMessage(
        room,
        createSystemMessage(`👀 All 10 franchises taken — ${ownerName} joined as Spectator.`)
      );
      return { ok: true, teamId: null, isSpectator: true, clientId };
    }
    requestedTeamId = openTeam.id;
  }

  room.claimedTeams[requestedTeamId] = {
    clientId,
    socketIds: new Set([connectionId]),
    name: ownerName,
    isHost: false,
    connected: true,
    joinedAt: Date.now()
  };
  delete room.spectators[clientId];
  if (!room.watchlists[clientId]) room.watchlists[clientId] = [];
  room.lastActivityAt = Date.now();

  const teamObj = TEAM_MAP.get(requestedTeamId);
  appendChatMessage(
    room,
    createSystemMessage(`🎉 ${ownerName} claimed ${teamObj?.shortName || requestedTeamId}!`)
  );
  return { ok: true, teamId: requestedTeamId, isSpectator: false, clientId };
}

export function initializeTeamsForRoom(room) {
  const isMini = room.gameMode === 'mini';
  const defaultRtmCards = room.rtmEnabled ? (isMini ? 1 : 2) : 0;

  return TEAMS.map((t) => {
    const claimed = room.claimedTeams[t.id];
    const teamPurse = isMini ? t.mini2026Purse : room.startingPurse;
    const initialRetained = isMini ? t.mini2026Retained : 0;
    const initialOverseas = isMini ? t.mini2026Overseas : 0;

    const retainedSquad = isMini
      ? Array.from({ length: initialRetained }, (_, i) => ({
          id: `ret_${t.id}_${i}`,
          name: `${t.shortName} Retained #${i + 1}`,
          role:
            i % 4 === 0
              ? 'Wicket-Keeper'
              : i % 3 === 0
              ? 'All-Rounder'
              : i % 2 === 0
              ? 'Bowler'
              : 'Batter',
          isOverseas: i < initialOverseas,
          country: i < initialOverseas ? 'Overseas' : 'India',
          flag: i < initialOverseas ? '🌍' : '🇮🇳',
          soldPrice: 0,
          retained: true,
          stats: { matches: 50, runs: 1200, wickets: 25 }
        }))
      : [];

    return {
      ...t,
      startingPurse: teamPurse,
      purse: teamPurse,
      squad: retainedSquad,
      overseasCount: initialOverseas,
      ownerName: claimed ? claimed.name : room.fillBots ? `CPU (${t.shortName})` : 'Vacant',
      isBot: !claimed && room.fillBots,
      rtmCards: defaultRtmCards,
      maxRtmCards: defaultRtmCards
    };
  });
}

export function startAuctionState(room, payload) {
  if (typeof payload?.fillBots === 'boolean') room.fillBots = payload.fillBots;
  if (typeof payload?.rtmEnabled === 'boolean') room.rtmEnabled = payload.rtmEnabled;

  const humanCount = Object.keys(room.claimedTeams).length;
  if (humanCount < 2 && !room.fillBots) {
    return { ok: false, error: 'Need at least 2 human owners or enable CPU rival bots.' };
  }

  room.teams = initializeTeamsForRoom(room);
  room.pool = getPlayersForMode(room.gameMode);
  room.currentIndex = 0;
  room.currentPrice = 0;
  room.highestBidderId = null;
  room.bidHistory = [];
  room.timer = room.bidTimer;
  room.maxTimer = room.bidTimer;
  room.isPaused = false;
  room.callOutText = '';
  room.rtmState = null;
  room.soldCelebration = null;
  room.status = 'auction';
  room.roundState = 'ready';

  appendChatMessage(
    room,
    createSystemMessage(
      `🏏 The ${room.modeName} is LIVE! ${room.fillBots ? 'CPU rival bots are active.' : 'Human owners only.'} ${room.rtmEnabled ? '2-Step RTM counter-hikes enabled.' : ''}`
    )
  );
  return { ok: true };
}

export function executeBid(room, teamId, jumpAmount, isHuman) {
  if (room.status !== 'auction') return { ok: false, error: 'Auction is not live.' };
  if (room.isPaused) return { ok: false, error: 'Auction is paused.' };
  if (room.roundState !== 'bidding') return { ok: false, error: 'Bidding is not open right now.' };

  const player = room.pool[room.currentIndex];
  if (!player) return { ok: false, error: 'No active player on block.' };

  const team = room.teams.find((t) => t.id === teamId);
  if (!team) return { ok: false, error: 'Franchise not found.' };

  if (room.highestBidderId === team.id) {
    return { ok: false, error: 'You already hold the highest bid.' };
  }

  let nextPrice;
  let isJump = false;

  if (jumpAmount !== null && jumpAmount !== undefined) {
    const check = validateJumpBid(jumpAmount, room.currentPrice, player.basePrice, team, player);
    if (!check.valid) return { ok: false, error: check.reason };
    nextPrice = check.amount;
    const stdNext = getNextBidPrice(room.currentPrice, player.basePrice);
    isJump = nextPrice > stdNext;
  } else {
    nextPrice = getNextBidPrice(room.currentPrice, player.basePrice);
    if (!canTeamBid(team, nextPrice, player)) {
      return { ok: false, error: 'Purse, squad size, or overseas cap prevents this bid.' };
    }
  }

  room.currentPrice = nextPrice;
  room.highestBidderId = team.id;
  room.bidHistory.unshift({
    id: `bid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    teamId: team.id,
    team: {
      id: team.id,
      name: team.name,
      shortName: team.shortName,
      primaryColor: team.primaryColor,
      textColor: team.textColor
    },
    amount: nextPrice,
    isJump,
    timestamp: Date.now()
  });
  if (room.bidHistory.length > 30) {
    room.bidHistory = room.bidHistory.slice(0, 30);
  }

  const resetSec = Math.min(room.bidTimer, 5);
  room.timer = resetSec;
  room.maxTimer = room.bidTimer;
  room.callOutText = isJump ? `JUMP BID • ${team.shortName}!` : '';
  room.lastActivityAt = Date.now();

  if (isJump && isHuman) {
    appendChatMessage(
      room,
      createSystemMessage(
        `⚡ JUMP BID! ${team.shortName} leaped to ${formatMoney(nextPrice)} for ${player.name}!`
      )
    );
  }

  return {
    ok: true,
    event: { type: 'bid', teamId: team.id, amount: nextPrice, isJump }
  };
}

export function finalizeSaleState(room, winningTeam, soldPrice, resolutionType = 'standard') {
  const player = room.pool[room.currentIndex];
  if (!player) return null;

  const finalPrice = roundCrores(soldPrice);

  room.teams = room.teams.map((t) => {
    if (t.id === winningTeam.id) {
      const updatedRtm =
        resolutionType === 'rtm_matched' ? Math.max(0, t.rtmCards - 1) : t.rtmCards;
      return {
        ...t,
        purse: roundCrores(Math.max(0, t.purse - finalPrice)),
        squad: [
          ...t.squad,
          {
            ...player,
            soldPrice: finalPrice,
            soldToTeam: {
              id: t.id,
              name: t.name,
              shortName: t.shortName,
              primaryColor: t.primaryColor,
              textColor: t.textColor
            }
          }
        ],
        overseasCount: player.isOverseas ? t.overseasCount + 1 : t.overseasCount,
        rtmCards: updatedRtm
      };
    }
    return t;
  });

  const refreshedWinner = room.teams.find((t) => t.id === winningTeam.id) || winningTeam;

  room.pool = room.pool.map((p, idx) =>
    idx === room.currentIndex
      ? {
          ...p,
          sold: true,
          unsold: false,
          soldPrice: finalPrice,
          soldToTeam: {
            id: refreshedWinner.id,
            name: refreshedWinner.name,
            shortName: refreshedWinner.shortName,
            primaryColor: refreshedWinner.primaryColor,
            textColor: refreshedWinner.textColor
          },
          resolutionType
        }
      : p
  );

  room.roundState = 'sold';
  room.rtmState = null;
  room.timer = 0;
  room.callOutText = resolutionType === 'rtm_matched' ? 'RTM MATCHED!' : 'SOLD!';
  room.soldCelebration = {
    player: room.pool[room.currentIndex],
    winningTeam: refreshedWinner,
    soldPrice: finalPrice,
    wasSold: true,
    resolutionType
  };

  const note =
    resolutionType === 'rtm_matched'
      ? `🃏 ${refreshedWinner.shortName} exercised RTM to sign ${player.name} for ${formatMoney(finalPrice)}!`
      : resolutionType === 'rtm_counter_won'
      ? `🔨 ${refreshedWinner.shortName} won the RTM counter-hike for ${player.name} at ${formatMoney(finalPrice)}!`
      : `🔨 SOLD! ${player.name} joins ${refreshedWinner.shortName} for ${formatMoney(finalPrice)}.`;
  appendChatMessage(room, createSystemMessage(note));

  return {
    type: 'sold',
    playerName: player.name,
    teamShortName: refreshedWinner.shortName,
    soldPrice: finalPrice,
    resolutionType
  };
}

export function finalizeUnsoldState(room) {
  const player = room.pool[room.currentIndex];
  if (!player) return null;

  room.pool = room.pool.map((p, idx) =>
    idx === room.currentIndex ? { ...p, unsold: true, sold: false } : p
  );
  room.roundState = 'sold';
  room.rtmState = null;
  room.timer = 0;
  room.callOutText = 'UNSOLD';
  room.soldCelebration = {
    player: room.pool[room.currentIndex],
    winningTeam: null,
    soldPrice: 0,
    wasSold: false,
    resolutionType: 'unsold'
  };

  appendChatMessage(room, createSystemMessage(`❌ ${player.name} went UNSOLD.`));
  return { type: 'unsold', playerName: player.name };
}

export function handleRtmDecisionState(room, actingTeamId, action, amount) {
  if (!room.rtmState) return { ok: false, error: 'No active RTM flow.' };
  const player = room.pool[room.currentIndex];
  if (!player) return { ok: false, error: 'No player on block.' };

  const { phase, winnerTeamId, rtmTeamId, originalBid, counterBid } = room.rtmState;
  const winnerTeam = room.teams.find((t) => t.id === winnerTeamId);
  const rtmTeam = room.teams.find((t) => t.id === rtmTeamId);
  if (!winnerTeam || !rtmTeam) return { ok: false, error: 'Franchise missing.' };

  if (phase === 'rtm_prompt') {
    if (actingTeamId !== rtmTeamId) {
      return { ok: false, error: `Waiting on ${rtmTeam.shortName} for RTM decision.` };
    }
    if (action === 'decline_rtm') {
      appendChatMessage(
        room,
        createSystemMessage(`${rtmTeam.shortName} declined RTM for ${player.name}.`)
      );
      const evt = finalizeSaleState(room, winnerTeam, originalBid, 'standard');
      return { ok: true, finalized: true, event: evt };
    }
    if (action === 'use_rtm') {
      if (rtmTeam.rtmCards <= 0 || !canTeamBid(rtmTeam, originalBid, player)) {
        const evt = finalizeSaleState(room, winnerTeam, originalBid, 'standard');
        return { ok: false, finalized: true, error: 'Not eligible to exercise RTM.', event: evt };
      }
      room.roundState = 'rtm_counter';
      room.timer = 15;
      room.maxTimer = 15;
      room.callOutText = `${winnerTeam.shortName} Counter-Hike`;
      room.rtmState = {
        ...room.rtmState,
        phase: 'rtm_counter',
        timer: 15,
        maxTimer: 15
      };
      appendChatMessage(
        room,
        createSystemMessage(
          `🃏 ${rtmTeam.shortName} invoked RTM! ${winnerTeam.shortName} now has one final chance to submit a Counter-Hike price.`
        )
      );
      return { ok: true, finalized: false, event: { type: 'rtm_counter', winnerTeamId, rtmTeamId } };
    }
    return { ok: false, error: 'Invalid RTM action.' };
  }

  if (phase === 'rtm_counter') {
    if (actingTeamId !== winnerTeamId) {
      return { ok: false, error: `Waiting on ${winnerTeam.shortName} for counter-hike.` };
    }
    if (action !== 'submit_counter') {
      return { ok: false, error: 'Expected counter-hike submission.' };
    }

    const proposed = roundCrores(amount ?? originalBid);
    if (!Number.isFinite(proposed) || proposed < originalBid) {
      return { ok: false, error: `Counter price must be at least ${formatMoney(originalBid)}.` };
    }
    const lakhs = Math.round(proposed * 100);
    if (lakhs % 5 !== 0) {
      return { ok: false, error: 'Counter price must be in ₹5 L (0.05 Cr) increments.' };
    }
    if (proposed > winnerTeam.purse) {
      return { ok: false, error: `Exceeds ${winnerTeam.shortName}'s remaining purse.` };
    }

    if (!canTeamBid(rtmTeam, proposed, player)) {
      appendChatMessage(
        room,
        createSystemMessage(
          `💥 ${winnerTeam.shortName} hiked to ${formatMoney(proposed)} — beyond ${rtmTeam.shortName}'s purse!`
        )
      );
      const evt = finalizeSaleState(room, winnerTeam, proposed, 'rtm_counter_won');
      return { ok: true, finalized: true, event: evt };
    }

    room.roundState = 'rtm_final';
    room.timer = 15;
    room.maxTimer = 15;
    room.currentPrice = proposed;
    room.callOutText = `${rtmTeam.shortName}: Match ${formatMoney(proposed)}?`;
    room.rtmState = {
      ...room.rtmState,
      phase: 'rtm_final',
      counterBid: proposed,
      timer: 15,
      maxTimer: 15
    };

    const hikeNote =
      proposed > originalBid
        ? `🔥 ${winnerTeam.shortName} countered with ${formatMoney(proposed)}! ${rtmTeam.shortName} must match or fold.`
        : `${winnerTeam.shortName} held steady at ${formatMoney(proposed)}. ${rtmTeam.shortName} to confirm RTM match!`;
    appendChatMessage(room, createSystemMessage(hikeNote));
    return {
      ok: true,
      finalized: false,
      event: { type: 'rtm_final', counterBid: proposed, rtmTeamId }
    };
  }

  if (phase === 'rtm_final') {
    if (actingTeamId !== rtmTeamId) {
      return { ok: false, error: `Waiting on ${rtmTeam.shortName} to match or fold.` };
    }
    const finalPrice = counterBid ?? originalBid;
    if (action === 'match_counter') {
      if (!canTeamBid(rtmTeam, finalPrice, player)) {
        const evt = finalizeSaleState(room, winnerTeam, finalPrice, 'rtm_counter_won');
        return { ok: false, finalized: true, error: 'Insufficient purse to match counter-hike.', event: evt };
      }
      const evt = finalizeSaleState(room, rtmTeam, finalPrice, 'rtm_matched');
      return { ok: true, finalized: true, event: evt };
    }
    if (action === 'fold_counter') {
      appendChatMessage(
        room,
        createSystemMessage(
          `${rtmTeam.shortName} folded at ${formatMoney(finalPrice)}. ${winnerTeam.shortName} wins ${player.name}!`
        )
      );
      const evt = finalizeSaleState(room, winnerTeam, finalPrice, 'rtm_counter_won');
      return { ok: true, finalized: true, event: evt };
    }
  }

  return { ok: false, error: 'Invalid RTM state.' };
}

export function advanceRoomToNextPlayer(room) {
  room.soldCelebration = null;
  room.rtmState = null;
  room.currentPrice = 0;
  room.highestBidderId = null;
  room.bidHistory = [];
  room.callOutText = '';
  room.timer = room.bidTimer;
  room.maxTimer = room.bidTimer;
  room.currentIndex += 1;

  if (room.currentIndex >= room.pool.length) {
    room.status = 'finished';
    room.roundState = 'ready';
    appendChatMessage(
      room,
      createSystemMessage('🏆 Auction complete! Review all franchise squads and Matchday XIs.')
    );
    return true;
  }
  room.roundState = 'ready';
  return false;
}

export function stepRoomSecond(room) {
  if (room.isPaused || room.status !== 'auction') return null;

  if (room.roundState === 'bidding') {
    if (room.timer <= 1) {
      room.timer = 0;
      const player = room.pool[room.currentIndex];
      const winnerTeam = room.highestBidderId
        ? room.teams.find((t) => t.id === room.highestBidderId)
        : null;

      if (!winnerTeam || !player) {
        const evt = finalizeUnsoldState(room);
        return { stopTimers: true, event: evt };
      }

      const prevTeamId = player.previousTeamId;
      const rtmTeam =
        room.rtmEnabled && prevTeamId && prevTeamId !== winnerTeam.id
          ? room.teams.find((t) => t.id === prevTeamId)
          : null;

      const rtmTeamIsActive =
        rtmTeam &&
        (Boolean(room.claimedTeams[rtmTeam.id]) || (room.fillBots && rtmTeam.isBot));

      if (
        rtmTeam &&
        rtmTeamIsActive &&
        rtmTeam.rtmCards > 0 &&
        canTeamBid(rtmTeam, room.currentPrice, player)
      ) {
        room.roundState = 'rtm_prompt';
        room.timer = 15;
        room.maxTimer = 15;
        room.callOutText = `RTM Available for ${rtmTeam.shortName}`;
        room.rtmState = {
          phase: 'rtm_prompt',
          playerIndex: room.currentIndex,
          playerId: player.id,
          winnerTeamId: winnerTeam.id,
          rtmTeamId: rtmTeam.id,
          originalBid: room.currentPrice,
          counterBid: null,
          timer: 15,
          maxTimer: 15
        };

        appendChatMessage(
          room,
          createSystemMessage(
            `🃏 RTM Alert! ${rtmTeam.shortName} can use Right-to-Match for ${player.name} (highest bid ${formatMoney(room.currentPrice)} by ${winnerTeam.shortName}).`
          )
        );
        return {
          scheduleBot: true,
          event: { type: 'rtm_prompt', rtmTeamId: rtmTeam.id, winnerTeamId: winnerTeam.id }
        };
      }

      const evt = finalizeSaleState(room, winnerTeam, room.currentPrice, 'standard');
      return { stopTimers: true, event: evt };
    }

    room.timer -= 1;
    let event = null;
    if (room.timer === 4) {
      room.callOutText = 'Going once...';
      event = { type: 'warning', text: 'Going once...' };
    } else if (room.timer === 2) {
      room.callOutText = 'Going twice...';
      event = { type: 'gavel', text: 'Going twice...' };
    } else if (room.timer === 1) {
      room.callOutText = 'Fair warning!';
      event = { type: 'warning', text: 'Fair warning!' };
    }
    return { event };
  }

  if (
    room.rtmState &&
    (room.roundState === 'rtm_prompt' ||
      room.roundState === 'rtm_counter' ||
      room.roundState === 'rtm_final')
  ) {
    if (room.rtmState.timer <= 1) {
      const { phase, winnerTeamId, rtmTeamId, originalBid } = room.rtmState;
      let res;
      if (phase === 'rtm_prompt') {
        res = handleRtmDecisionState(room, rtmTeamId, 'decline_rtm');
      } else if (phase === 'rtm_counter') {
        res = handleRtmDecisionState(room, winnerTeamId, 'submit_counter', originalBid);
      } else {
        res = handleRtmDecisionState(room, rtmTeamId, 'fold_counter');
      }
      return {
        stopTimers: Boolean(res?.finalized),
        scheduleBot: !res?.finalized,
        event: res?.event || null
      };
    }
    room.rtmState.timer -= 1;
    room.timer = room.rtmState.timer;
    return { event: null };
  }

  return null;
}

export function pickBotAction(room) {
  if (!room.fillBots || room.isPaused || room.status !== 'auction') return null;
  const player = room.pool[room.currentIndex];
  if (!player) return null;

  if (room.roundState === 'bidding') {
    const eligibleBots = room.teams.filter(
      (t) => t.isBot && t.id !== room.highestBidderId
    );
    if (eligibleBots.length === 0) return null;
    const shuffled = [...eligibleBots].sort(() => Math.random() - 0.5);
    for (const bot of shuffled) {
      if (decideBotBid(bot, player, room.currentPrice, room.highestBidderId)) {
        return { kind: 'bid', teamId: bot.id };
      }
    }
    return null;
  }

  if (
    room.rtmState &&
    (room.roundState === 'rtm_prompt' ||
      room.roundState === 'rtm_counter' ||
      room.roundState === 'rtm_final')
  ) {
    const actingTeamId =
      room.roundState === 'rtm_counter'
        ? room.rtmState.winnerTeamId
        : room.rtmState.rtmTeamId;
    const actingTeam = room.teams.find((t) => t.id === actingTeamId);
    if (!actingTeam || !actingTeam.isBot) return null;

    const decision = decideBotRtmAction(
      room.rtmState.phase,
      actingTeam,
      player,
      room.rtmState.originalBid,
      room.rtmState.counterBid
    );
    return { kind: 'rtm', teamId: actingTeamId, decision };
  }

  return null;
}
