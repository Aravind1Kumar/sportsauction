import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { Server } from 'socket.io';
import {
  TEAM_MAP,
  VALID_REACTIONS,
  advanceRoomToNextPlayer,
  appendChatMessage,
  createRoomState,
  createSystemMessage,
  executeBid,
  finalizeSaleState,
  finalizeUnsoldState,
  findClientTeamId,
  formatClock,
  generateRoomCode,
  getClientDisplayInfo,
  getConnectedCount,
  handleRtmDecisionState,
  joinRoomSeat,
  pickBotAction,
  sanitizeRoomCode,
  sanitizeText,
  serializePublicRoomSummary,
  serializeRoom,
  startAuctionState,
  stepRoomSecond
} from './src/utils/auctionEngine.js';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

type RoomState = any;

const rooms = new Map<string, RoomState>();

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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // Allow cross-origin requests on /api/* (for optional VITE_SERVER_URL deployments on Vercel)
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: (_origin, callback) => {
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

  function emitAuctionEvent(room: RoomState, event: Record<string, any> | null) {
    if (!event) return;
    io.to(`room:${room.code}`).emit('auction:event', event);
  }

  function clearTypingForClient(room: RoomState, clientId: string) {
    const existing = room.typingUsers.get(clientId);
    if (existing) {
      clearTimeout(existing.timeout);
      room.typingUsers.delete(clientId);
      io.to(`room:${room.code}`).emit(
        'chat:typing_update',
        Array.from(room.typingUsers.values()).map((u: any) => ({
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
    const isRtmPhase =
      room.roundState === 'rtm_prompt' ||
      room.roundState === 'rtm_counter' ||
      room.roundState === 'rtm_final';
    if (room.roundState !== 'bidding' && !isRtmPhase) return;

    const delay = isRtmPhase
      ? 2200 + Math.floor(Math.random() * 1000)
      : 1600 + Math.floor(Math.random() * 1900);

    room.botTimeout = setTimeout(() => {
      const action = pickBotAction(room);
      if (!action) return;

      if (action.kind === 'bid') {
        const res = executeBid(room, action.teamId, null, false);
        if (res.ok) {
          emitAuctionEvent(room, res.event || null);
          broadcastRoomState(room);
          scheduleBotAction(room);
        }
        return;
      }

      if (action.kind === 'rtm') {
        const res = handleRtmDecisionState(
          room,
          action.teamId,
          action.decision.action,
          action.decision.amount
        );
        if (res.finalized) {
          clearRoomTimers(room);
        }
        emitAuctionEvent(room, res.event || null);
        broadcastRoomState(room);
        if (!res.finalized) {
          scheduleBotAction(room);
        }
      }
    }, delay);
  }

  function startAuthoritativeTick(room: RoomState) {
    if (room.tickInterval) {
      clearInterval(room.tickInterval);
      room.tickInterval = null;
    }

    room.tickInterval = setInterval(() => {
      const step = stepRoomSecond(room);
      if (!step) return;

      if (step.stopTimers) {
        clearRoomTimers(room);
      }
      if (step.event) {
        emitAuctionEvent(room, step.event);
      }
      broadcastRoomState(room);
      if (step.scheduleBot) {
        scheduleBotAction(room);
      }
    }, 1000);
  }

  function transferHostIfNeeded(room: RoomState) {
    const hostTeamId = findClientTeamId(room, room.hostClientId);
    const hostSeat = hostTeamId ? room.claimedTeams[hostTeamId] : null;
    if (hostSeat && hostSeat.connected) return;

    for (const [teamId, seat] of Object.entries<any>(room.claimedTeams)) {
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
          Object.entries<any>(room.claimedTeams).map(([tid, seat]) => [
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
        const requestedCode = sanitizeRoomCode(payload?.code);
        const code = requestedCode.length >= 4 ? requestedCode : generateRoomCode(rooms);
        if (rooms.has(code)) {
          callback?.({
            ok: false,
            error: `Room code ${code} is already active. Pick another or join it.`
          });
          return;
        }

        const created = createRoomState({ ...payload, code }, socket.id);
        if (!created.ok) {
          callback?.({ ok: false, error: created.error });
          return;
        }

        const { room, teamId, clientId } = created;
        rooms.set(code, room);
        joinedRoomCode = code;
        joinedClientId = clientId;
        socket.leave('lobby');
        socket.join(`room:${code}`);

        const serialized = serializeRoom(room);
        callback?.({ ok: true, room: serialized, teamId, isSpectator: false });
        broadcastRoomState(room);
        broadcastPublicRooms();
      } catch {
        callback?.({ ok: false, error: 'Failed to create room.' });
      }
    });

    socket.on('room:join', (payload, callback) => {
      try {
        const code = sanitizeRoomCode(payload?.code);
        const room = rooms.get(code);
        if (!room) {
          callback?.({
            ok: false,
            error: `Room ${code || '(empty)'} does not exist or has closed.`
          });
          return;
        }

        const joined = joinRoomSeat(room, payload, socket.id);
        if (!joined.ok) {
          callback?.({ ok: false, error: 'Failed to join room.' });
          return;
        }

        joinedRoomCode = code;
        joinedClientId = joined.clientId;
        socket.leave('lobby');
        socket.join(`room:${code}`);

        callback?.({
          ok: true,
          room: serializeRoom(room),
          teamId: joined.teamId,
          isSpectator: joined.isSpectator
        });
        broadcastRoomState(room);
        broadcastPublicRooms();
      } catch {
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

      if (!targetTeamId) {
        if (currentTeamId) {
          const seat = room.claimedTeams[currentTeamId];
          if (seat.isHost && Object.keys(room.claimedTeams).length <= 1) {
            callback?.({
              ok: false,
              error: 'Host must hold a franchise until another player claims one.'
            });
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
        createSystemMessage(
          `🔄 ${name} switched to ${TEAM_MAP.get(targetTeamId)?.shortName || targetTeamId}.`
        )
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

      const res = startAuctionState(room, payload);
      if (!res.ok) {
        callback?.(res);
        return;
      }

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
      if (result.ok) {
        emitAuctionEvent(room, result.event || null);
        broadcastRoomState(room);
        scheduleBotAction(room);
      }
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
      const result = handleRtmDecisionState(room, ownedTeamId, action, amount);
      if (result.finalized) {
        clearRoomTimers(room);
      }
      if (result.event) {
        emitAuctionEvent(room, result.event);
      }
      if (result.ok || result.finalized) {
        broadcastRoomState(room);
        if (!result.finalized) {
          scheduleBotAction(room);
        }
      }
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
      clearRoomTimers(room);
      const evt = finalizeUnsoldState(room);
      emitAuctionEvent(room, evt);
      broadcastRoomState(room);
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
      clearRoomTimers(room);
      const finished = advanceRoomToNextPlayer(room);
      broadcastRoomState(room);
      if (finished) broadcastPublicRooms();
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
      const next = exists ? list.filter((id: string) => id !== playerId) : [...list, playerId];
      room.watchlists[joinedClientId] = next;
      callback?.({ ok: true, watchlist: next });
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
      const msg = {
        id: `msg_${now}_${Math.random().toString(36).slice(2, 8)}`,
        sender: info.isSpectator
          ? `${info.name} (Spectator)`
          : `${info.name} (${info.teamShortName})`,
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
        Array.from(room.typingUsers.values()).map((u: any) => ({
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

      if (
        room.status === 'waiting' &&
        Object.keys(room.claimedTeams).length === 0 &&
        Object.values<any>(room.spectators).every((s) => !s.connected)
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
