import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { Server } from 'socket.io';
import { TEAMS } from './src/data/teams.js';
import { getPlayersForMode } from './src/data/players.js';
import {
  canTeamBid,
  decideBotBid,
  decideBotRtmAction,
  formatMoney,
  getNextBidPrice,
  roundCrores,
  validateJumpBid
} from './src/utils/rules.js';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const VALID_MODES = new Set(['mega', 'mini', 'legends']);
const VALID_REACTIONS = new Set(['🔥', '🔨', '💰', '🤯', '👏', '😂', '⚡', '🏆']);
const TEAM_MAP = new Map(TEAMS.map((t) => [t.id, t]));

interface SeatOwner {
  clientId: string;
  socketIds: Set<string>;
  name: string;
  isHost: boolean;
  connected: boolean;
  joinedAt: number;
}

interface SpectatorEntry {
  clientId: string;
  socketIds: Set<string>;
  name: string;
  connected: boolean;
  joinedAt: number;
}

interface TeamState {
  id: string;
  name: string;
  shortName: string;
  city: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  textColor: string;
  jerseyBg: string;
  logo: string;
  personality: string;
  mini2026Purse: number;
  mini2026Retained: number;
  mini2026Overseas: number;
  startingPurse: number;
  purse: number;
  squad: any[];
  overseasCount: number;
  ownerName: string;
  isBot: boolean;
  rtmCards: number;
  maxRtmCards: number;
}

interface RtmState {
  phase: 'rtm_prompt' | 'rtm_counter' | 'rtm_final';
  playerIndex: number;
  playerId: string;
  winnerTeamId: string;
  rtmTeamId: string;
  originalBid: number;
  counterBid: number | null;
  timer: number;
  maxTimer: number;
}

interface ChatMessage {
  id: string;
  sender: string;
  senderName: string;
  teamId: string | null;
  teamColor: string | null;
  isSpectator?: boolean;
  isSystem?: boolean;
  text: string;
  timestamp: number;
  time: string;
}

interface RoomState {
  code: string;
  visibility: 'public' | 'private';
  gameMode: 'mega' | 'mini' | 'legends';
  modeName: string;
  startingPurse: number;
  bidTimer: number;
  fillBots: boolean;
  rtmEnabled: boolean;
  hostClientId: string;
  hostName: string;
  status: 'waiting' | 'auction' | 'finished';
  claimedTeams: Record<string, SeatOwner>;
  spectators: Record<string, SpectatorEntry>;
  watchlists: Record<string, string[]>;
  teams: TeamState[];
  pool: any[];
  currentIndex: number;
  roundState: 'ready' | 'bidding' | 'rtm_prompt' | 'rtm_counter' | 'rtm_final' | 'sold';
  currentPrice: number;
  highestBidderId: string | null;
  bidHistory: Array<{
    id: string;
    teamId: string;
    team: {
      id: string;
      name: string;
      shortName: string;
      primaryColor: string;
      textColor: string;
    };
    amount: number;
    isJump: boolean;
    timestamp: number;
  }>;
  timer: number;
  maxTimer: number;
  isPaused: boolean;
  callOutText: string;
  rtmState: RtmState | null;
  soldCelebration: {
    player: any;
    winningTeam: any;
    soldPrice: number;
    wasSold: boolean;
    resolutionType?: 'standard' | 'rtm_matched' | 'rtm_counter_won' | 'unsold';
  } | null;
  chatMessages: ChatMessage[];
  typingUsers: Map<
    string,
    { clientId: string; name: string; teamShortName: string | null; timeout: NodeJS.Timeout }
  >;
  tickInterval: NodeJS.Timeout | null;
  botTimeout: NodeJS.Timeout | null;
  createdAt: number;
  lastActivityAt: number;
}

const rooms = new Map<string, RoomState>();

function sanitizeText(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return cleaned ? cleaned.slice(0, maxLen) : fallback;
}

function sanitizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    if (!rooms.has(code)) return code;
  }
  return 'IPL' + Math.floor(100 + Math.random() * 900);
}

function getModeDisplayName(mode: string): string {
  if (mode === 'mini') return 'IPL 2026 Mini Auction';
  if (mode === 'legends') return 'All-Time IPL Legends';
  return 'IPL 2026 Mega Auction';
}

function formatClock(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Now';
  }
}

function createSystemMessage(text: string): ChatMessage {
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

function appendChatMessage(room: RoomState, msg: ChatMessage) {
  room.chatMessages.push(msg);
  if (room.chatMessages.length > 120) {
    room.chatMessages = room.chatMessages.slice(-120);
  }
  room.lastActivityAt = Date.now();
}

function findClientTeamId(room: RoomState, clientId: string): string | null {
  for (const [teamId, owner] of Object.entries(room.claimedTeams)) {
    if (owner.clientId === clientId) return teamId;
  }
  return null;
}

function getClientDisplayInfo(room: RoomState, clientId: string) {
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

function getConnectedCount(room: RoomState): number {
  let count = 0;
  for (const owner of Object.values(room.claimedTeams)) {
    if (owner.connected) count++;
  }
  for (const spec of Object.values(room.spectators)) {
    if (spec.connected) count++;
  }
  return count;
}

function serializePublicRoomSummary(room: RoomState) {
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

function serializeRoom(room: RoomState) {
  const claimedTeams: Record<
    string,
    { clientId: string; name: string; isHost: boolean; connected: boolean }
  > = {};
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

function getPublicRoomsList() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.visibility === 'public' && room.status !== 'finished') {
      list.push(serializePublicRoomSummary(room));
    }
  }
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

function clearRoomTimers(room: RoomState) {
  if (room.tickInterval) {
    clearInterval(room.tickInterval);
    room.tickInterval = null;
  }
  if (room.botTimeout) {
    clearTimeout(room.botTimeout);
    room.botTimeout = null;
  }
}

function initializeTeamsForRoom(room: RoomState): TeamState[] {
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
      ownerName: claimed ? claimed.name : room.fillBots ? `CPU (${t.shortName})` : `Vacant`,
      isBot: !claimed && room.fillBots,
      rtmCards: defaultRtmCards,
      maxRtmCards: defaultRtmCards
    };
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        // Allow same-origin and AI Studio preview iframe origins
        callback(null, true);
      },
      methods: ['GET', 'POST']
    },
    pingInterval: 20000,
    pingTimeout: 25000
  });

  function broadcastPublicRooms() {
    io.to('lobby').emit('lobby:rooms', getPublicRoomsList());
  }

  function broadcastRoomState(room: RoomState) {
    io.to(`room:${room.code}`).emit('room:state', serializeRoom(room));
  }

  function emitAuctionEvent(room: RoomState, event: Record<string, any>) {
    io.to(`room:${room.code}`).emit('auction:event', event);
  }

  function clearTypingForClient(room: RoomState, clientId: string) {
    const existing = room.typingUsers.get(clientId);
    if (existing) {
      clearTimeout(existing.timeout);
      room.typingUsers.delete(clientId);
      io.to(`room:${room.code}`).emit(
        'chat:typing_update',
        Array.from(room.typingUsers.values()).map((u) => ({
          clientId: u.clientId,
          name: u.name,
          teamShortName: u.teamShortName
        }))
      );
    }
  }

  function scheduleBotAction(room: RoomState) {
    if (room.botTimeout) {
      clearTimeout(room.botTimeout);
      room.botTimeout = null;
    }

    if (!room.fillBots || room.isPaused || room.status !== 'auction') return;

    const currentPlayer = room.pool[room.currentIndex];
    if (!currentPlayer) return;

    if (room.roundState === 'bidding') {
      const delay = 1600 + Math.floor(Math.random() * 1900);
      room.botTimeout = setTimeout(() => {
        if (room.roundState !== 'bidding' || room.isPaused || !room.fillBots) return;
        const player = room.pool[room.currentIndex];
        if (!player) return;

        const eligibleBots = room.teams.filter(
          (t) => t.isBot && t.id !== room.highestBidderId
        );
        if (eligibleBots.length === 0) return;

        // Shuffle and find a bot willing to bid
        const shuffled = [...eligibleBots].sort(() => Math.random() - 0.5);
        for (const bot of shuffled) {
          if (decideBotBid(bot, player, room.currentPrice, room.highestBidderId)) {
            executeBid(room, bot.id, null, false);
            break;
          }
        }
      }, delay);
      return;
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
      if (!actingTeam || !actingTeam.isBot) return;

      const delay = 2200 + Math.floor(Math.random() * 1000);
      room.botTimeout = setTimeout(() => {
        if (!room.rtmState || room.isPaused) return;
        const player = room.pool[room.currentIndex];
        if (!player) return;

        const decision = decideBotRtmAction(
          room.rtmState.phase,
          actingTeam,
          player,
          room.rtmState.originalBid,
          room.rtmState.counterBid
        );
        handleRtmDecisionInternal(room, actingTeamId, decision.action, decision.amount);
      }, delay);
    }
  }

  function finalizeSale(
    room: RoomState,
    winningTeam: TeamState,
    soldPrice: number,
    resolutionType: 'standard' | 'rtm_matched' | 'rtm_counter_won' = 'standard'
  ) {
    clearRoomTimers(room);
    const player = room.pool[room.currentIndex];
    if (!player) return;

    const finalPrice = roundCrores(soldPrice);

    // Deduct purse and update squad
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

    emitAuctionEvent(room, {
      type: 'sold',
      playerName: player.name,
      teamShortName: refreshedWinner.shortName,
      soldPrice: finalPrice,
      resolutionType
    });
    broadcastRoomState(room);
  }

  function finalizeUnsold(room: RoomState) {
    clearRoomTimers(room);
    const player = room.pool[room.currentIndex];
    if (!player) return;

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
    emitAuctionEvent(room, { type: 'unsold', playerName: player.name });
    broadcastRoomState(room);
  }

  function startAuthoritativeTick(room: RoomState) {
    if (room.tickInterval) {
      clearInterval(room.tickInterval);
      room.tickInterval = null;
    }

    room.tickInterval = setInterval(() => {
      if (room.isPaused || room.status !== 'auction') return;

      if (room.roundState === 'bidding') {
        if (room.timer <= 1) {
          room.timer = 0;
          const player = room.pool[room.currentIndex];
          const winnerTeam = room.highestBidderId
            ? room.teams.find((t) => t.id === room.highestBidderId)
            : null;

          if (!winnerTeam || !player) {
            finalizeUnsold(room);
            return;
          }

          // Check 2-step Right-to-Match (RTM) eligibility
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
            emitAuctionEvent(room, {
              type: 'rtm_prompt',
              rtmTeamId: rtmTeam.id,
              winnerTeamId: winnerTeam.id
            });
            broadcastRoomState(room);
            scheduleBotAction(room);
            return;
          }

          finalizeSale(room, winnerTeam, room.currentPrice, 'standard');
          return;
        }

        room.timer -= 1;
        if (room.timer === 4) {
          room.callOutText = 'Going once...';
          emitAuctionEvent(room, { type: 'warning', text: 'Going once...' });
        } else if (room.timer === 2) {
          room.callOutText = 'Going twice...';
          emitAuctionEvent(room, { type: 'gavel', text: 'Going twice...' });
        } else if (room.timer === 1) {
          room.callOutText = 'Fair warning!';
          emitAuctionEvent(room, { type: 'warning', text: 'Fair warning!' });
        }
        broadcastRoomState(room);
        return;
      }

      // RTM Phase countdowns
      if (
        room.rtmState &&
        (room.roundState === 'rtm_prompt' ||
          room.roundState === 'rtm_counter' ||
          room.roundState === 'rtm_final')
      ) {
        if (room.rtmState.timer <= 1) {
          const { phase, winnerTeamId, rtmTeamId, originalBid } = room.rtmState;
          if (phase === 'rtm_prompt') {
            handleRtmDecisionInternal(room, rtmTeamId, 'decline_rtm');
          } else if (phase === 'rtm_counter') {
            handleRtmDecisionInternal(room, winnerTeamId, 'submit_counter', originalBid);
          } else if (phase === 'rtm_final') {
            handleRtmDecisionInternal(room, rtmTeamId, 'fold_counter');
          }
          return;
        }
        room.rtmState.timer -= 1;
        room.timer = room.rtmState.timer;
        broadcastRoomState(room);
      }
    }, 1000);
  }

  function executeBid(
    room: RoomState,
    teamId: string,
    jumpAmount: number | null,
    isHuman: boolean
  ): { ok: boolean; error?: string } {
    if (room.status !== 'auction') {
      return { ok: false, error: 'Auction is not live.' };
    }
    if (room.isPaused) {
      return { ok: false, error: 'Auction is paused.' };
    }
    if (room.roundState !== 'bidding') {
      return { ok: false, error: 'Bidding is not open right now.' };
    }

    const player = room.pool[room.currentIndex];
    if (!player) return { ok: false, error: 'No active player on block.' };

    const team = room.teams.find((t) => t.id === teamId);
    if (!team) return { ok: false, error: 'Franchise not found.' };

    if (room.highestBidderId === team.id) {
      return { ok: false, error: 'You already hold the highest bid.' };
    }

    let nextPrice: number;
    let isJump = false;

    if (jumpAmount !== null && jumpAmount !== undefined) {
      const check = validateJumpBid(jumpAmount, room.currentPrice, player.basePrice, team, player);
      if (!check.valid) {
        return { ok: false, error: check.reason };
      }
      nextPrice = check.amount!;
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

    // PlayAuctionGame rule: reset countdown to 5s (or room.bidTimer if shorter) on every bid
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

    emitAuctionEvent(room, {
      type: 'bid',
      teamId: team.id,
      amount: nextPrice,
      isJump
    });
    broadcastRoomState(room);
    scheduleBotAction(room);
    return { ok: true };
  }

  function handleRtmDecisionInternal(
    room: RoomState,
    actingTeamId: string,
    action: string,
    amount?: number
  ): { ok: boolean; error?: string } {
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
        finalizeSale(room, winnerTeam, originalBid, 'standard');
        return { ok: true };
      }
      if (action === 'use_rtm') {
        if (rtmTeam.rtmCards <= 0 || !canTeamBid(rtmTeam, originalBid, player)) {
          finalizeSale(room, winnerTeam, originalBid, 'standard');
          return { ok: false, error: 'Not eligible to exercise RTM.' };
        }
        // Step 2: Original winning bidder gets one final Counter-Hike opportunity!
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
        emitAuctionEvent(room, { type: 'rtm_counter', winnerTeamId, rtmTeamId });
        broadcastRoomState(room);
        scheduleBotAction(room);
        return { ok: true };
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

      // If RTM team cannot even afford the counter hike, winner automatically takes player!
      if (!canTeamBid(rtmTeam, proposed, player)) {
        appendChatMessage(
          room,
          createSystemMessage(
            `💥 ${winnerTeam.shortName} hiked to ${formatMoney(proposed)} — beyond ${rtmTeam.shortName}'s purse!`
          )
        );
        finalizeSale(room, winnerTeam, proposed, 'rtm_counter_won');
        return { ok: true };
      }

      // Step 3: RTM team decides to Match or Fold at the counter price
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
      emitAuctionEvent(room, { type: 'rtm_final', counterBid: proposed, rtmTeamId });
      broadcastRoomState(room);
      scheduleBotAction(room);
      return { ok: true };
    }

    if (phase === 'rtm_final') {
      if (actingTeamId !== rtmTeamId) {
        return { ok: false, error: `Waiting on ${rtmTeam.shortName} to match or fold.` };
      }
      const finalPrice = counterBid ?? originalBid;
      if (action === 'match_counter') {
        if (!canTeamBid(rtmTeam, finalPrice, player)) {
          finalizeSale(room, winnerTeam, finalPrice, 'rtm_counter_won');
          return { ok: false, error: 'Insufficient purse to match counter-hike.' };
        }
        finalizeSale(room, rtmTeam, finalPrice, 'rtm_matched');
        return { ok: true };
      }
      if (action === 'fold_counter') {
        appendChatMessage(
          room,
          createSystemMessage(
            `${rtmTeam.shortName} folded at ${formatMoney(finalPrice)}. ${winnerTeam.shortName} wins ${player.name}!`
          )
        );
        finalizeSale(room, winnerTeam, finalPrice, 'rtm_counter_won');
        return { ok: true };
      }
    }

    return { ok: false, error: 'Invalid RTM state.' };
  }

  function advanceToNextPlayer(room: RoomState) {
    clearRoomTimers(room);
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
      broadcastPublicRooms();
    } else {
      room.roundState = 'ready';
    }
    broadcastRoomState(room);
  }

  function transferHostIfNeeded(room: RoomState) {
    const hostTeamId = findClientTeamId(room, room.hostClientId);
    const hostSeat = hostTeamId ? room.claimedTeams[hostTeamId] : null;
    if (hostSeat && hostSeat.connected) return;

    // Promote first connected human seat owner
    for (const [teamId, seat] of Object.entries(room.claimedTeams)) {
      if (seat.connected) {
        if (hostSeat) hostSeat.isHost = false;
        seat.isHost = true;
        room.hostClientId = seat.clientId;
        room.hostName = seat.name;
        appendChatMessage(
          room,
          createSystemMessage(`👑 ${seat.name} (${teamId}) is now the Room Host.`)
        );
        broadcastPublicRooms();
        return;
      }
    }
  }

  // --- REST API Routes ---
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size, timestamp: Date.now() });
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({ rooms: getPublicRoomsList() });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const code = sanitizeRoomCode(req.params.code);
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    res.json({
      room: {
        ...serializePublicRoomSummary(room),
        claimedTeams: Object.fromEntries(
          Object.entries(room.claimedTeams).map(([tid, seat]) => [
            tid,
            { name: seat.name, isHost: seat.isHost, connected: seat.connected }
          ])
        )
      }
    });
  });

  // --- Socket.IO Authoritative Handlers ---
  io.on('connection', (socket) => {
    let joinedRoomCode: string | null = null;
    let joinedClientId: string | null = null;

    socket.on('lobby:subscribe', () => {
      socket.join('lobby');
      socket.emit('lobby:rooms', getPublicRoomsList());
    });

    socket.on('lobby:unsubscribe', () => {
      socket.leave('lobby');
    });

    socket.on('room:create', (payload, callback) => {
      try {
        const clientId = sanitizeText(payload?.clientId, 64) || `c_${socket.id}`;
        const requestedCode = sanitizeRoomCode(payload?.code);
        const code = requestedCode.length >= 4 ? requestedCode : generateRoomCode();
        if (rooms.has(code)) {
          callback?.({ ok: false, error: `Room code ${code} is already active. Pick another or join it.` });
          return;
        }

        const teamId = sanitizeText(payload?.teamId, 10, 'CSK').toUpperCase();
        if (!TEAM_MAP.has(teamId)) {
          callback?.({ ok: false, error: 'Invalid IPL franchise selected.' });
          return;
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

        const room: RoomState = {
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
              socketIds: new Set([socket.id]),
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

        rooms.set(code, room);
        joinedRoomCode = code;
        joinedClientId = clientId;
        socket.leave('lobby');
        socket.join(`room:${code}`);

        const serialized = serializeRoom(room);
        callback?.({ ok: true, room: serialized, teamId, isSpectator: false });
        broadcastRoomState(room);
        broadcastPublicRooms();
      } catch (err) {
        callback?.({ ok: false, error: 'Failed to create room.' });
      }
    });

    socket.on('room:join', (payload, callback) => {
      try {
        const code = sanitizeRoomCode(payload?.code);
        const room = rooms.get(code);
        if (!room) {
          callback?.({ ok: false, error: `Room ${code || '(empty)'} does not exist or has closed.` });
          return;
        }

        const clientId = sanitizeText(payload?.clientId, 64) || `c_${socket.id}`;
        const ownerName = sanitizeText(payload?.ownerName, 24) || `Owner_${Math.floor(100 + Math.random() * 900)}`;
        const wantSpectator = Boolean(payload?.asSpectator);

        // Check if client already owns a seat (reconnecting!)
        const existingTeamId = findClientTeamId(room, clientId);
        if (existingTeamId) {
          const seat = room.claimedTeams[existingTeamId];
          seat.socketIds.add(socket.id);
          seat.connected = true;
          joinedRoomCode = code;
          joinedClientId = clientId;
          socket.leave('lobby');
          socket.join(`room:${code}`);
          callback?.({ ok: true, room: serializeRoom(room), teamId: existingTeamId, isSpectator: false });
          broadcastRoomState(room);
          return;
        }

        // If joining live auction or explicitly as spectator
        if (wantSpectator || room.status !== 'waiting') {
          if (!room.spectators[clientId]) {
            room.spectators[clientId] = {
              clientId,
              socketIds: new Set([socket.id]),
              name: ownerName,
              connected: true,
              joinedAt: Date.now()
            };
            appendChatMessage(
              room,
              createSystemMessage(`👀 ${ownerName} joined as a Spectator.`)
            );
          } else {
            room.spectators[clientId].socketIds.add(socket.id);
            room.spectators[clientId].connected = true;
          }
          if (!room.watchlists[clientId]) room.watchlists[clientId] = [];

          joinedRoomCode = code;
          joinedClientId = clientId;
          socket.leave('lobby');
          socket.join(`room:${code}`);

          callback?.({ ok: true, room: serializeRoom(room), teamId: null, isSpectator: true });
          broadcastRoomState(room);
          broadcastPublicRooms();
          return;
        }

        // Joining as Franchise Owner in waiting room
        let requestedTeamId = sanitizeText(payload?.teamId, 10, '').toUpperCase();
        if (!TEAM_MAP.has(requestedTeamId) || room.claimedTeams[requestedTeamId]) {
          const openTeam = TEAMS.find((t) => !room.claimedTeams[t.id]);
          if (!openTeam) {
            // Room full -> offer spectator seamlessly
            room.spectators[clientId] = {
              clientId,
              socketIds: new Set([socket.id]),
              name: ownerName,
              connected: true,
              joinedAt: Date.now()
            };
            joinedRoomCode = code;
            joinedClientId = clientId;
            socket.leave('lobby');
            socket.join(`room:${code}`);
            appendChatMessage(
              room,
              createSystemMessage(`👀 All 10 franchises taken — ${ownerName} joined as Spectator.`)
            );
            callback?.({ ok: true, room: serializeRoom(room), teamId: null, isSpectator: true });
            broadcastRoomState(room);
            broadcastPublicRooms();
            return;
          }
          requestedTeamId = openTeam.id;
        }

        room.claimedTeams[requestedTeamId] = {
          clientId,
          socketIds: new Set([socket.id]),
          name: ownerName,
          isHost: false,
          connected: true,
          joinedAt: Date.now()
        };
        delete room.spectators[clientId];
        if (!room.watchlists[clientId]) room.watchlists[clientId] = [];
        room.lastActivityAt = Date.now();

        joinedRoomCode = code;
        joinedClientId = clientId;
        socket.leave('lobby');
        socket.join(`room:${code}`);

        const teamObj = TEAM_MAP.get(requestedTeamId);
        appendChatMessage(
          room,
          createSystemMessage(`🎉 ${ownerName} claimed ${teamObj?.shortName || requestedTeamId}!`)
        );

        callback?.({
          ok: true,
          room: serializeRoom(room),
          teamId: requestedTeamId,
          isSpectator: false
        });
        broadcastRoomState(room);
        broadcastPublicRooms();
      } catch (err) {
        callback?.({ ok: false, error: 'Failed to join room.' });
      }
    });

    socket.on('room:switch_seat', (payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room || room.status !== 'waiting') {
        callback?.({ ok: false, error: 'Seats can only be switched before the auction begins.' });
        return;
      }

      const targetTeamId = payload?.toSpectator
        ? null
        : sanitizeText(payload?.newTeamId, 10, '').toUpperCase();
      const currentTeamId = findClientTeamId(room, joinedClientId);

      // Switch to spectator (not allowed if host is the only franchise owner)
      if (!targetTeamId) {
        if (currentTeamId) {
          const seat = room.claimedTeams[currentTeamId];
          if (seat.isHost && Object.keys(room.claimedTeams).length <= 1) {
            callback?.({ ok: false, error: 'Host must hold a franchise until another player claims one.' });
            return;
          }
          const wasHost = seat.isHost;
          delete room.claimedTeams[currentTeamId];
          room.spectators[joinedClientId] = {
            clientId: joinedClientId,
            socketIds: seat.socketIds,
            name: seat.name,
            connected: true,
            joinedAt: Date.now()
          };
          if (wasHost) transferHostIfNeeded(room);
          appendChatMessage(room, createSystemMessage(`👀 ${seat.name} moved to Spectator mode.`));
          callback?.({ ok: true, teamId: null, isSpectator: true });
          broadcastRoomState(room);
          broadcastPublicRooms();
        }
        return;
      }

      if (!TEAM_MAP.has(targetTeamId)) {
        callback?.({ ok: false, error: 'Invalid franchise.' });
        return;
      }
      if (room.claimedTeams[targetTeamId]) {
        callback?.({ ok: false, error: 'That franchise is already taken.' });
        return;
      }

      let name = 'Owner';
      let isHost = false;
      let socketIds = new Set([socket.id]);

      if (currentTeamId) {
        const oldSeat = room.claimedTeams[currentTeamId];
        name = oldSeat.name;
        isHost = oldSeat.isHost;
        socketIds = oldSeat.socketIds;
        delete room.claimedTeams[currentTeamId];
      } else if (room.spectators[joinedClientId]) {
        const spec = room.spectators[joinedClientId];
        name = spec.name;
        socketIds = spec.socketIds;
        delete room.spectators[joinedClientId];
      }

      room.claimedTeams[targetTeamId] = {
        clientId: joinedClientId,
        socketIds,
        name,
        isHost,
        connected: true,
        joinedAt: Date.now()
      };

      appendChatMessage(
        room,
        createSystemMessage(`🔄 ${name} switched to ${TEAM_MAP.get(targetTeamId)?.shortName || targetTeamId}.`)
      );
      callback?.({ ok: true, teamId: targetTeamId, isSpectator: false });
      broadcastRoomState(room);
      broadcastPublicRooms();
    });

    socket.on('room:update_settings', (payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room) return;
      if (room.hostClientId !== joinedClientId) {
        callback?.({ ok: false, error: 'Only the room host can change settings.' });
        return;
      }
      if (room.status !== 'waiting') {
        callback?.({ ok: false, error: 'Settings are locked after launch.' });
        return;
      }

      if (typeof payload?.fillBots === 'boolean') room.fillBots = payload.fillBots;
      if (typeof payload?.rtmEnabled === 'boolean') room.rtmEnabled = payload.rtmEnabled;
      if (payload?.visibility === 'public' || payload?.visibility === 'private') {
        room.visibility = payload.visibility;
      }

      broadcastRoomState(room);
      broadcastPublicRooms();
      callback?.({ ok: true });
    });

    socket.on('auction:start', (payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room) return;
      if (room.hostClientId !== joinedClientId) {
        callback?.({ ok: false, error: 'Only the host can launch the auction.' });
        return;
      }
      if (room.status !== 'waiting') {
        callback?.({ ok: false, error: 'Auction already started.' });
        return;
      }

      if (typeof payload?.fillBots === 'boolean') room.fillBots = payload.fillBots;
      if (typeof payload?.rtmEnabled === 'boolean') room.rtmEnabled = payload.rtmEnabled;

      const humanCount = Object.keys(room.claimedTeams).length;
      if (humanCount < 2 && !room.fillBots) {
        callback?.({ ok: false, error: 'Need at least 2 human owners or enable CPU rival bots.' });
        return;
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

      emitAuctionEvent(room, { type: 'auction_started' });
      broadcastRoomState(room);
      broadcastPublicRooms();
      callback?.({ ok: true });
    });

    socket.on('auction:open_round', (_payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room || room.status !== 'auction') return;
      if (room.hostClientId !== joinedClientId) {
        callback?.({ ok: false, error: 'Only the host can open bidding.' });
        return;
      }
      if (room.roundState !== 'ready') return;

      room.roundState = 'bidding';
      room.timer = room.bidTimer;
      room.maxTimer = room.bidTimer;
      room.callOutText = 'Bidding Open!';
      room.isPaused = false;

      emitAuctionEvent(room, { type: 'round_opened' });
      broadcastRoomState(room);
      startAuthoritativeTick(room);
      scheduleBotAction(room);
      callback?.({ ok: true });
    });

    socket.on('auction:bid', (payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room) return;

      const ownedTeamId = findClientTeamId(room, joinedClientId);
      if (!ownedTeamId) {
        callback?.({ ok: false, error: 'Spectators cannot place bids.' });
        return;
      }

      const jumpAmount =
        payload?.jumpAmount !== undefined && payload?.jumpAmount !== null
          ? Number(payload.jumpAmount)
          : null;

      const result = executeBid(room, ownedTeamId, jumpAmount, true);
      callback?.(result);
    });

    socket.on('auction:rtm_decision', (payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room) return;

      const ownedTeamId = findClientTeamId(room, joinedClientId);
      if (!ownedTeamId) {
        callback?.({ ok: false, error: 'Spectators cannot respond to RTM.' });
        return;
      }

      const action = sanitizeText(payload?.action, 32);
      const amount = payload?.amount !== undefined ? Number(payload.amount) : undefined;
      const result = handleRtmDecisionInternal(room, ownedTeamId, action, amount);
      callback?.(result);
    });

    socket.on('auction:toggle_pause', (_payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room || room.hostClientId !== joinedClientId) {
        callback?.({ ok: false, error: 'Only the host can pause or resume.' });
        return;
      }
      room.isPaused = !room.isPaused;
      if (!room.isPaused && room.roundState === 'bidding') {
        scheduleBotAction(room);
      }
      broadcastRoomState(room);
      callback?.({ ok: true, isPaused: room.isPaused });
    });

    socket.on('auction:pass_player', (_payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room || room.hostClientId !== joinedClientId) {
        callback?.({ ok: false, error: 'Only the host can skip a player.' });
        return;
      }
      if (room.roundState === 'sold') return;
      finalizeUnsold(room);
      callback?.({ ok: true });
    });

    socket.on('auction:next_player', (_payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room || room.hostClientId !== joinedClientId) {
        callback?.({ ok: false, error: 'Only the host can advance to the next player.' });
        return;
      }
      if (room.roundState !== 'sold') return;
      advanceToNextPlayer(room);
      callback?.({ ok: true });
    });

    socket.on('watchlist:toggle', (payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room) return;
      const playerId = sanitizeText(payload?.playerId, 40);
      if (!playerId) return;

      const list = room.watchlists[joinedClientId] || [];
      const exists = list.includes(playerId);
      const next = exists ? list.filter((id) => id !== playerId) : [...list, playerId];
      room.watchlists[joinedClientId] = next;
      callback?.({ ok: true, watchlist: next });
      // Send updated room state to keep watchlists synced across reconnects
      socket.emit('watchlist:sync', next);
    });

    socket.on('chat:send', (payload, callback) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room) return;

      const text = sanitizeText(payload?.text, 300);
      if (!text) {
        callback?.({ ok: false, error: 'Empty message.' });
        return;
      }

      const info = getClientDisplayInfo(room, joinedClientId);
      if (!info) return;

      clearTypingForClient(room, joinedClientId);

      const now = Date.now();
      const msg: ChatMessage = {
        id: `msg_${now}_${Math.random().toString(36).slice(2, 8)}`,
        sender: info.isSpectator ? `${info.name} (Spectator)` : `${info.name} (${info.teamShortName})`,
        senderName: info.name,
        teamId: info.teamId,
        teamColor: info.teamColor,
        isSpectator: info.isSpectator,
        text,
        timestamp: now,
        time: formatClock(now)
      };

      appendChatMessage(room, msg);
      io.to(`room:${room.code}`).emit('chat:message', msg);
      callback?.({ ok: true, message: msg });
    });

    socket.on('chat:typing', (payload) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room) return;

      const isTyping = Boolean(payload?.isTyping);
      if (!isTyping) {
        clearTypingForClient(room, joinedClientId);
        return;
      }

      const info = getClientDisplayInfo(room, joinedClientId);
      if (!info) return;

      const existing = room.typingUsers.get(joinedClientId);
      if (existing) clearTimeout(existing.timeout);

      const timeout = setTimeout(() => {
        clearTypingForClient(room, joinedClientId!);
      }, 3000);

      room.typingUsers.set(joinedClientId, {
        clientId: joinedClientId,
        name: info.name,
        teamShortName: info.teamShortName,
        timeout
      });

      io.to(`room:${room.code}`).emit(
        'chat:typing_update',
        Array.from(room.typingUsers.values()).map((u) => ({
          clientId: u.clientId,
          name: u.name,
          teamShortName: u.teamShortName
        }))
      );
    });

    socket.on('chat:reaction', (payload) => {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room) return;

      const emoji = typeof payload?.emoji === 'string' ? payload.emoji.trim() : '';
      if (!VALID_REACTIONS.has(emoji)) return;

      const info = getClientDisplayInfo(room, joinedClientId);
      if (!info) return;

      io.to(`room:${room.code}`).emit('chat:reaction', {
        id: `rx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        emoji,
        senderName: info.name,
        teamShortName: info.teamShortName,
        teamColor: info.teamColor,
        timestamp: Date.now()
      });
    });

    function handleLeaveOrDisconnect(isExplicitLeave: boolean) {
      if (!joinedRoomCode || !joinedClientId) return;
      const room = rooms.get(joinedRoomCode);
      const code = joinedRoomCode;
      const cid = joinedClientId;
      joinedRoomCode = null;
      joinedClientId = null;
      socket.leave(`room:${code}`);

      if (!room) return;
      clearTypingForClient(room, cid);

      const teamId = findClientTeamId(room, cid);
      if (teamId) {
        const seat = room.claimedTeams[teamId];
        seat.socketIds.delete(socket.id);
        if (seat.socketIds.size === 0) {
          if (isExplicitLeave && room.status === 'waiting') {
            delete room.claimedTeams[teamId];
            appendChatMessage(
              room,
              createSystemMessage(`${seat.name} (${teamId}) left the lobby.`)
            );
            transferHostIfNeeded(room);
          } else {
            seat.connected = false;
            if (isExplicitLeave) {
              appendChatMessage(
                room,
                createSystemMessage(`${seat.name} (${teamId}) left the room.`)
              );
              transferHostIfNeeded(room);
            }
          }
        }
      } else if (room.spectators[cid]) {
        const spec = room.spectators[cid];
        spec.socketIds.delete(socket.id);
        if (spec.socketIds.size === 0) {
          spec.connected = false;
          if (isExplicitLeave) {
            delete room.spectators[cid];
          }
        }
      }

      // If no one left in waiting room on explicit leave, close it promptly
      if (
        room.status === 'waiting' &&
        Object.keys(room.claimedTeams).length === 0 &&
        Object.values(room.spectators).every((s) => !s.connected)
      ) {
        clearRoomTimers(room);
        rooms.delete(code);
        broadcastPublicRooms();
        return;
      }

      broadcastRoomState(room);
      broadcastPublicRooms();
    }

    socket.on('room:leave', () => {
      handleLeaveOrDisconnect(true);
    });

    socket.on('disconnect', () => {
      handleLeaveOrDisconnect(false);
    });
  });

  // Periodic garbage collection for abandoned rooms (> 20 mins with 0 online clients)
  setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      if (getConnectedCount(room) === 0 && now - room.lastActivityAt > 20 * 60 * 1000) {
        clearRoomTimers(room);
        rooms.delete(code);
        broadcastPublicRooms();
      }
    }
  }, 60 * 1000);

  // --- Frontend Serving (Vite middleware in dev, dist/ static in production) ---
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Sports Auction full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Sports Auction server:', err);
  process.exit(1);
});
