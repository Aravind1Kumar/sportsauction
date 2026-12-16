import { io } from 'socket.io-client';
import { Peer } from 'peerjs';
import {
  TEAM_MAP,
  VALID_REACTIONS,
  advanceRoomToNextPlayer,
  appendChatMessage,
  createRoomState,
  createSystemMessage,
  executeBid,
  finalizeUnsoldState,
  findClientTeamId,
  formatClock,
  getClientDisplayInfo,
  handleRtmDecisionState,
  joinRoomSeat,
  pickBotAction,
  sanitizeRoomCode,
  sanitizeText,
  serializePublicRoomSummary,
  serializeRoom,
  startAuctionState,
  stepRoomSecond
} from './auctionEngine.js';

const PUBLIC_ROOMS_STORAGE_KEY = 'sports_auction_public_rooms_v1';
const LOBBY_CHANNEL_NAME = 'sports_auction_lobby_v1';
const PEER_PREFIX = 'sportsauction-v1-';

function getOrCreateClientId() {
  if (typeof window === 'undefined') {
    return 'client_' + Math.random().toString(36).slice(2, 11);
  }
  try {
    const existing = window.sessionStorage.getItem('sports_auction_client_id');
    if (existing) return existing;
    const generated = 'cid_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
    window.sessionStorage.setItem('sports_auction_client_id', generated);
    return generated;
  } catch {
    return 'cid_' + Math.random().toString(36).slice(2, 11);
  }
}

function getConfiguredServerUrl() {
  try {
    const raw = import.meta.env?.VITE_SERVER_URL;
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim().replace(/\/+$/, '');
    }
  } catch {
    // ignore
  }
  return '';
}

function readLocalPublicRooms() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PUBLIC_ROOMS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    // Keep only active rooms updated in the last 45 seconds
    const fresh = parsed.filter(
      (r) => r && r.code && r.status !== 'finished' && now - (r.updatedAt || r.createdAt || 0) < 45000
    );
    if (fresh.length !== parsed.length) {
      window.localStorage.setItem(PUBLIC_ROOMS_STORAGE_KEY, JSON.stringify(fresh));
    }
    return fresh.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch {
    return [];
  }
}

function upsertLocalPublicRoom(summary) {
  if (typeof window === 'undefined') return;
  try {
    const existing = readLocalPublicRooms().filter((r) => r.code !== summary.code);
    const next = [{ ...summary, updatedAt: Date.now() }, ...existing];
    window.localStorage.setItem(PUBLIC_ROOMS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function removeLocalPublicRoom(code) {
  if (typeof window === 'undefined') return;
  try {
    const next = readLocalPublicRooms().filter((r) => r.code !== code);
    window.localStorage.setItem(PUBLIC_ROOMS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

class MultiplayerClient {
  constructor() {
    this.clientId = getOrCreateClientId();
    this.serverBaseUrl = getConfiguredServerUrl();
    this.transportMode = 'checking'; // 'checking' | 'socketio' | 'p2p'
    this.connected = false;
    this.socket = null;
    this.activeSession = null; // { code, ownerName, teamId, asSpectator }
    this.lobbySubscribed = false;

    // P2P Fallback state (used on static hosts like Vercel when no backend is present)
    this.p2pRole = null; // 'host' | 'guest' | null
    this.p2pHostRoom = null;
    this.p2pHostPeer = null;
    this.p2pHostConns = new Map(); // connId -> DataConnection
    this.p2pConnClientMap = new Map(); // connKey -> clientId
    this.p2pChannel = null; // BroadcastChannel for same-browser tabs
    this.p2pLobbyChannel = null;
    this.p2pHeartbeatInterval = null;
    this.p2pGuestPeer = null;
    this.p2pGuestConn = null;
    this.p2pGuestTransport = null; // 'peer' | 'bc' | null
    this.p2pPendingRpcs = new Map(); // rpcId -> { resolve, timer }

    // Listeners
    this.roomStateListeners = new Set();
    this.lobbyListeners = new Set();
    this.auctionEventListeners = new Set();
    this.chatListeners = new Set();
    this.typingListeners = new Set();
    this.reactionListeners = new Set();
    this.watchlistListeners = new Set();
    this.statusListeners = new Set();

    this.readyPromise = this.probeTransport();

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => {
        if (this.p2pRole === 'host' && this.p2pHostRoom) {
          removeLocalPublicRoom(this.p2pHostRoom.code);
          this.notifyLocalLobbyChannel();
        }
      });
    }
  }

  async probeTransport() {
    if (typeof window === 'undefined') {
      this.transportMode = 'socketio';
      return 'socketio';
    }

    const healthUrl = `${this.serverBaseUrl}/api/health`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = setTimeout(() => {
      controller?.abort();
    }, 2400);

    try {
      const res = await fetch(healthUrl, {
        method: 'GET',
        signal: controller?.signal,
        headers: { Accept: 'application/json' }
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.ok) {
          this.transportMode = 'socketio';
          this.ensureSocket();
          this.notifyStatus();
          return 'socketio';
        }
      }
    } catch {
      clearTimeout(timeoutId);
    }

    // No Socket.IO / Express backend available (e.g. static Vercel deployment) -> activate P2P mode
    this.transportMode = 'p2p';
    this.connected = true;
    this.initP2pLobbyListeners();
    this.notifyStatus();
    return 'p2p';
  }

  initP2pLobbyListeners() {
    if (typeof window === 'undefined') return;
    if (!this.p2pLobbyChannel && typeof BroadcastChannel !== 'undefined') {
      try {
        this.p2pLobbyChannel = new BroadcastChannel(LOBBY_CHANNEL_NAME);
        this.p2pLobbyChannel.onmessage = () => {
          if (this.lobbySubscribed && this.transportMode === 'p2p') {
            this.notify(this.lobbyListeners, readLocalPublicRooms());
          }
        };
      } catch {
        // ignore
      }
    }
    window.addEventListener('storage', (e) => {
      if (e.key === PUBLIC_ROOMS_STORAGE_KEY && this.lobbySubscribed && this.transportMode === 'p2p') {
        this.notify(this.lobbyListeners, readLocalPublicRooms());
      }
    });
  }

  notifyLocalLobbyChannel() {
    if (this.p2pLobbyChannel) {
      try {
        this.p2pLobbyChannel.postMessage({ updatedAt: Date.now() });
      } catch {
        // ignore
      }
    }
    if (this.lobbySubscribed && this.transportMode === 'p2p') {
      this.notify(this.lobbyListeners, readLocalPublicRooms());
    }
  }

  // --- Socket.IO Initialization ---
  ensureSocket() {
    if (this.socket) return this.socket;

    const targetUrl = this.serverBaseUrl || undefined;
    this.socket = io(targetUrl, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 4000
    });

    this.socket.on('connect', () => {
      this.connected = true;
      this.notifyStatus();

      if (this.lobbySubscribed && !this.activeSession) {
        this.socket.emit('lobby:subscribe');
      }

      if (this.activeSession) {
        const { code, ownerName, teamId, asSpectator } = this.activeSession;
        this.socket.emit(
          'room:join',
          {
            code,
            clientId: this.clientId,
            ownerName,
            teamId,
            asSpectator
          },
          (res) => {
            if (res?.ok && res.room) {
              this.notify(this.roomStateListeners, res.room);
            }
          }
        );
      }
    });

    this.socket.on('disconnect', () => {
      if (this.transportMode === 'socketio') {
        this.connected = false;
        this.notifyStatus();
      }
    });

    this.socket.on('lobby:rooms', (rooms) => {
      this.notify(this.lobbyListeners, Array.isArray(rooms) ? rooms : []);
    });

    this.socket.on('room:state', (room) => {
      this.notify(this.roomStateListeners, room);
    });

    this.socket.on('auction:event', (evt) => {
      this.notify(this.auctionEventListeners, evt);
    });

    this.socket.on('chat:message', (msg) => {
      this.notify(this.chatListeners, msg);
    });

    this.socket.on('chat:typing_update', (typingList) => {
      this.notify(this.typingListeners, Array.isArray(typingList) ? typingList : []);
    });

    this.socket.on('chat:reaction', (rx) => {
      this.notify(this.reactionListeners, rx);
    });

    this.socket.on('watchlist:sync', (list) => {
      this.notify(this.watchlistListeners, Array.isArray(list) ? list : []);
    });

    return this.socket;
  }

  notify(set, payload) {
    set.forEach((cb) => {
      try {
        cb(payload);
      } catch (err) {
        console.error('Multiplayer listener error:', err);
      }
    });
  }

  notifyStatus() {
    this.notify(this.statusListeners, {
      connected: this.connected,
      mode: this.transportMode
    });
  }

  emitSocketAck(event, payload = {}, timeoutMs = 8000) {
    const socket = this.ensureSocket();
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({ ok: false, error: 'Server timed out. Please try again.' });
        }
      }, timeoutMs);

      socket.emit(event, payload, (response) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(response || { ok: false, error: 'No response from server.' });
        }
      });
    });
  }

  // =========================================================================
  // P2P FALLBACK HOST ENGINE (Used when hosted on static Vercel without Node)
  // =========================================================================

  clearP2pRoomTimers(room) {
    if (!room) return;
    if (room.tickInterval) {
      clearInterval(room.tickInterval);
      room.tickInterval = null;
    }
    if (room.botTimeout) {
      clearTimeout(room.botTimeout);
      room.botTimeout = null;
    }
  }

  cleanupP2p() {
    if (this.p2pHeartbeatInterval) {
      clearInterval(this.p2pHeartbeatInterval);
      this.p2pHeartbeatInterval = null;
    }
    if (this.p2pHostRoom) {
      this.clearP2pRoomTimers(this.p2pHostRoom);
      for (const entry of this.p2pHostRoom.typingUsers.values()) {
        clearTimeout(entry.timeout);
      }
      if (this.p2pHostRoom.visibility === 'public') {
        removeLocalPublicRoom(this.p2pHostRoom.code);
        this.notifyLocalLobbyChannel();
      }
      this.p2pHostRoom = null;
    }
    for (const conn of this.p2pHostConns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.p2pHostConns.clear();
    this.p2pConnClientMap.clear();

    if (this.p2pHostPeer) {
      try {
        this.p2pHostPeer.destroy();
      } catch {
        // ignore
      }
      this.p2pHostPeer = null;
    }

    if (this.p2pGuestConn) {
      try {
        this.p2pGuestConn.close();
      } catch {
        // ignore
      }
      this.p2pGuestConn = null;
    }
    if (this.p2pGuestPeer) {
      try {
        this.p2pGuestPeer.destroy();
      } catch {
        // ignore
      }
      this.p2pGuestPeer = null;
    }
    if (this.p2pChannel) {
      try {
        this.p2pChannel.close();
      } catch {
        // ignore
      }
      this.p2pChannel = null;
    }
    for (const pending of this.p2pPendingRpcs.values()) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: 'Connection closed.' });
    }
    this.p2pPendingRpcs.clear();
    this.p2pGuestTransport = null;
    this.p2pRole = null;
  }

  p2pHostBroadcastPacket(packet) {
    // 1. Local host UI listeners
    if (packet.type === 'room:state') {
      this.notify(this.roomStateListeners, packet.payload);
    } else if (packet.type === 'auction:event') {
      this.notify(this.auctionEventListeners, packet.payload);
    } else if (packet.type === 'chat:message') {
      this.notify(this.chatListeners, packet.payload);
    } else if (packet.type === 'chat:typing_update') {
      this.notify(this.typingListeners, packet.payload);
    } else if (packet.type === 'chat:reaction') {
      this.notify(this.reactionListeners, packet.payload);
    }

    // 2. Same-browser tabs via BroadcastChannel
    if (this.p2pChannel) {
      try {
        this.p2pChannel.postMessage(packet);
      } catch {
        // ignore
      }
    }

    // 3. Cross-device guests via PeerJS WebRTC DataConnections
    for (const conn of this.p2pHostConns.values()) {
      if (conn.open) {
        try {
          conn.send(packet);
        } catch {
          // ignore
        }
      }
    }
  }

  p2pHostBroadcastRoom() {
    if (!this.p2pHostRoom) return;
    const serialized = serializeRoom(this.p2pHostRoom);
    this.p2pHostBroadcastPacket({ type: 'room:state', payload: serialized });
    this.syncP2pPublicListing();
  }

  p2pHostEmitEvent(evt) {
    if (!evt) return;
    this.p2pHostBroadcastPacket({ type: 'auction:event', payload: evt });
  }

  syncP2pPublicListing() {
    const room = this.p2pHostRoom;
    if (!room) return;
    if (room.visibility === 'public' && room.status !== 'finished') {
      upsertLocalPublicRoom(serializePublicRoomSummary(room));
    } else {
      removeLocalPublicRoom(room.code);
    }
    this.notifyLocalLobbyChannel();
  }

  p2pClearTypingForClient(room, clientId) {
    const existing = room.typingUsers.get(clientId);
    if (existing) {
      clearTimeout(existing.timeout);
      room.typingUsers.delete(clientId);
      const list = Array.from(room.typingUsers.values()).map((u) => ({
        clientId: u.clientId,
        name: u.name,
        teamShortName: u.teamShortName
      }));
      this.p2pHostBroadcastPacket({ type: 'chat:typing_update', payload: list });
    }
  }

  p2pScheduleBotAction(room) {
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
      if (this.p2pHostRoom !== room) return;
      const action = pickBotAction(room);
      if (!action) return;

      if (action.kind === 'bid') {
        const res = executeBid(room, action.teamId, null, false);
        if (res.ok) {
          this.p2pHostEmitEvent(res.event);
          this.p2pHostBroadcastRoom();
          this.p2pScheduleBotAction(room);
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
          this.clearP2pRoomTimers(room);
        }
        this.p2pHostEmitEvent(res.event);
        this.p2pHostBroadcastRoom();
        if (!res.finalized) {
          this.p2pScheduleBotAction(room);
        }
      }
    }, delay);
  }

  p2pStartAuthoritativeTick(room) {
    if (room.tickInterval) {
      clearInterval(room.tickInterval);
      room.tickInterval = null;
    }

    room.tickInterval = setInterval(() => {
      if (this.p2pHostRoom !== room) {
        clearInterval(room.tickInterval);
        return;
      }
      const step = stepRoomSecond(room);
      if (!step) return;

      if (step.stopTimers) {
        this.clearP2pRoomTimers(room);
      }
      if (step.event) {
        this.p2pHostEmitEvent(step.event);
      }
      this.p2pHostBroadcastRoom();
      if (step.scheduleBot) {
        this.p2pScheduleBotAction(room);
      }
    }, 1000);
  }

  p2pHostHandleRpc(event, payload = {}, actorClientId, connKey = 'local') {
    const room = this.p2pHostRoom;
    if (!room) return { ok: false, error: 'Room has closed.' };

    if (event === 'room:join') {
      const code = sanitizeRoomCode(payload?.code);
      if (code !== room.code) {
        return { ok: false, error: `Room ${code} does not match host room.` };
      }
      const joined = joinRoomSeat(room, { ...payload, clientId: actorClientId }, connKey);
      if (!joined.ok) return { ok: false, error: 'Failed to join room.' };

      this.p2pConnClientMap.set(connKey, joined.clientId);
      this.p2pHostBroadcastRoom();
      return {
        ok: true,
        room: serializeRoom(room),
        teamId: joined.teamId,
        isSpectator: joined.isSpectator
      };
    }

    if (event === 'room:switch_seat') {
      if (room.status !== 'waiting') {
        return { ok: false, error: 'Seats can only be switched before the auction begins.' };
      }
      const targetTeamId = payload?.toSpectator
        ? null
        : sanitizeText(payload?.newTeamId, 10, '').toUpperCase();
      const currentTeamId = findClientTeamId(room, actorClientId);

      if (!targetTeamId) {
        if (currentTeamId) {
          const seat = room.claimedTeams[currentTeamId];
          if (seat.isHost && Object.keys(room.claimedTeams).length <= 1) {
            return { ok: false, error: 'Host must hold a franchise until another player claims one.' };
          }
          delete room.claimedTeams[currentTeamId];
          room.spectators[actorClientId] = {
            clientId: actorClientId,
            socketIds: seat.socketIds,
            name: seat.name,
            connected: true,
            joinedAt: Date.now()
          };
          appendChatMessage(room, createSystemMessage(`👀 ${seat.name} moved to Spectator mode.`));
          this.p2pHostBroadcastRoom();
          return { ok: true, teamId: null, isSpectator: true };
        }
        return { ok: false, error: 'Already in spectator mode.' };
      }

      if (!TEAM_MAP.has(targetTeamId)) return { ok: false, error: 'Invalid franchise.' };
      if (room.claimedTeams[targetTeamId]) return { ok: false, error: 'That franchise is already taken.' };

      let name = 'Owner';
      let isHost = false;
      let socketIds = new Set([connKey]);

      if (currentTeamId) {
        const oldSeat = room.claimedTeams[currentTeamId];
        name = oldSeat.name;
        isHost = oldSeat.isHost;
        socketIds = oldSeat.socketIds;
        delete room.claimedTeams[currentTeamId];
      } else if (room.spectators[actorClientId]) {
        const spec = room.spectators[actorClientId];
        name = spec.name;
        socketIds = spec.socketIds;
        delete room.spectators[actorClientId];
      }

      room.claimedTeams[targetTeamId] = {
        clientId: actorClientId,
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
      this.p2pHostBroadcastRoom();
      return { ok: true, teamId: targetTeamId, isSpectator: false };
    }

    if (event === 'room:update_settings') {
      if (room.hostClientId !== actorClientId) {
        return { ok: false, error: 'Only the room host can change settings.' };
      }
      if (room.status !== 'waiting') {
        return { ok: false, error: 'Settings are locked after launch.' };
      }
      if (typeof payload?.fillBots === 'boolean') room.fillBots = payload.fillBots;
      if (typeof payload?.rtmEnabled === 'boolean') room.rtmEnabled = payload.rtmEnabled;
      if (payload?.visibility === 'public' || payload?.visibility === 'private') {
        room.visibility = payload.visibility;
      }
      this.p2pHostBroadcastRoom();
      return { ok: true };
    }

    if (event === 'auction:start') {
      if (room.hostClientId !== actorClientId) {
        return { ok: false, error: 'Only the host can launch the auction.' };
      }
      if (room.status !== 'waiting') {
        return { ok: false, error: 'Auction already started.' };
      }
      const res = startAuctionState(room, payload);
      if (!res.ok) return res;
      this.p2pHostEmitEvent({ type: 'auction_started' });
      this.p2pHostBroadcastRoom();
      return { ok: true };
    }

    if (event === 'auction:open_round') {
      if (room.hostClientId !== actorClientId) {
        return { ok: false, error: 'Only the host can open bidding.' };
      }
      if (room.status !== 'auction' || room.roundState !== 'ready') {
        return { ok: false, error: 'Round cannot be opened right now.' };
      }
      room.roundState = 'bidding';
      room.timer = room.bidTimer;
      room.maxTimer = room.bidTimer;
      room.callOutText = 'Bidding Open!';
      room.isPaused = false;
      this.p2pHostEmitEvent({ type: 'round_opened' });
      this.p2pHostBroadcastRoom();
      this.p2pStartAuthoritativeTick(room);
      this.p2pScheduleBotAction(room);
      return { ok: true };
    }

    if (event === 'auction:bid') {
      const ownedTeamId = findClientTeamId(room, actorClientId);
      if (!ownedTeamId) return { ok: false, error: 'Spectators cannot place bids.' };
      const jumpAmount =
        payload?.jumpAmount !== undefined && payload?.jumpAmount !== null
          ? Number(payload.jumpAmount)
          : null;
      const result = executeBid(room, ownedTeamId, jumpAmount, true);
      if (result.ok) {
        this.p2pHostEmitEvent(result.event);
        this.p2pHostBroadcastRoom();
        this.p2pScheduleBotAction(room);
      }
      return result;
    }

    if (event === 'auction:rtm_decision') {
      const ownedTeamId = findClientTeamId(room, actorClientId);
      if (!ownedTeamId) return { ok: false, error: 'Spectators cannot respond to RTM.' };
      const action = sanitizeText(payload?.action, 32);
      const amount = payload?.amount !== undefined ? Number(payload.amount) : undefined;
      const result = handleRtmDecisionState(room, ownedTeamId, action, amount);
      if (result.finalized) {
        this.clearP2pRoomTimers(room);
      }
      if (result.event) {
        this.p2pHostEmitEvent(result.event);
      }
      if (result.ok || result.finalized) {
        this.p2pHostBroadcastRoom();
        if (!result.finalized) {
          this.p2pScheduleBotAction(room);
        }
      }
      return result;
    }

    if (event === 'auction:toggle_pause') {
      if (room.hostClientId !== actorClientId) {
        return { ok: false, error: 'Only the host can pause or resume.' };
      }
      room.isPaused = !room.isPaused;
      if (!room.isPaused && room.roundState === 'bidding') {
        this.p2pScheduleBotAction(room);
      }
      this.p2pHostBroadcastRoom();
      return { ok: true, isPaused: room.isPaused };
    }

    if (event === 'auction:pass_player') {
      if (room.hostClientId !== actorClientId) {
        return { ok: false, error: 'Only the host can skip a player.' };
      }
      if (room.roundState === 'sold') return { ok: true };
      this.clearP2pRoomTimers(room);
      const evt = finalizeUnsoldState(room);
      this.p2pHostEmitEvent(evt);
      this.p2pHostBroadcastRoom();
      return { ok: true };
    }

    if (event === 'auction:next_player') {
      if (room.hostClientId !== actorClientId) {
        return { ok: false, error: 'Only the host can advance to the next player.' };
      }
      if (room.roundState !== 'sold') return { ok: true };
      this.clearP2pRoomTimers(room);
      advanceRoomToNextPlayer(room);
      this.p2pHostBroadcastRoom();
      return { ok: true };
    }

    if (event === 'watchlist:toggle') {
      const playerId = sanitizeText(payload?.playerId, 40);
      if (!playerId) return { ok: false, error: 'Invalid player ID.' };
      const list = room.watchlists[actorClientId] || [];
      const exists = list.includes(playerId);
      const next = exists ? list.filter((id) => id !== playerId) : [...list, playerId];
      room.watchlists[actorClientId] = next;
      return { ok: true, watchlist: next };
    }

    if (event === 'chat:send') {
      const text = sanitizeText(payload?.text, 300);
      if (!text) return { ok: false, error: 'Empty message.' };
      const info = getClientDisplayInfo(room, actorClientId);
      if (!info) return { ok: false, error: 'Participant not found.' };

      this.p2pClearTypingForClient(room, actorClientId);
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
      this.p2pHostBroadcastPacket({ type: 'chat:message', payload: msg });
      return { ok: true, message: msg };
    }

    if (event === 'chat:typing') {
      const isTyping = Boolean(payload?.isTyping);
      if (!isTyping) {
        this.p2pClearTypingForClient(room, actorClientId);
        return { ok: true };
      }
      const info = getClientDisplayInfo(room, actorClientId);
      if (!info) return { ok: false };

      const existing = room.typingUsers.get(actorClientId);
      if (existing) clearTimeout(existing.timeout);
      const timeout = setTimeout(() => {
        if (this.p2pHostRoom === room) {
          this.p2pClearTypingForClient(room, actorClientId);
        }
      }, 3000);

      room.typingUsers.set(actorClientId, {
        clientId: actorClientId,
        name: info.name,
        teamShortName: info.teamShortName,
        timeout
      });

      const list = Array.from(room.typingUsers.values()).map((u) => ({
        clientId: u.clientId,
        name: u.name,
        teamShortName: u.teamShortName
      }));
      this.p2pHostBroadcastPacket({ type: 'chat:typing_update', payload: list });
      return { ok: true };
    }

    if (event === 'chat:reaction') {
      const emoji = typeof payload?.emoji === 'string' ? payload.emoji.trim() : '';
      if (!VALID_REACTIONS.has(emoji)) return { ok: false };
      const info = getClientDisplayInfo(room, actorClientId);
      if (!info) return { ok: false };

      this.p2pHostBroadcastPacket({
        type: 'chat:reaction',
        payload: {
          id: `rx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          emoji,
          senderName: info.name,
          teamShortName: info.teamShortName,
          teamColor: info.teamColor,
          timestamp: Date.now()
        }
      });
      return { ok: true };
    }

    if (event === 'room:leave') {
      this.p2pClearTypingForClient(room, actorClientId);
      const teamId = findClientTeamId(room, actorClientId);
      if (teamId) {
        const seat = room.claimedTeams[teamId];
        if (room.status === 'waiting') {
          delete room.claimedTeams[teamId];
          appendChatMessage(room, createSystemMessage(`${seat.name} (${teamId}) left the lobby.`));
        } else {
          seat.connected = false;
          appendChatMessage(room, createSystemMessage(`${seat.name} (${teamId}) left the room.`));
        }
      } else if (room.spectators[actorClientId]) {
        delete room.spectators[actorClientId];
      }
      this.p2pHostBroadcastRoom();
      return { ok: true };
    }

    return { ok: false, error: 'Unknown action.' };
  }

  startP2pHostListeners(room) {
    // 1. Same-browser BroadcastChannel (fast local multi-tab)
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.p2pChannel = new BroadcastChannel(`sports_auction_v1_${room.code}`);
        this.p2pChannel.onmessage = (e) => {
          const data = e.data;
          if (!data || this.p2pHostRoom !== room) return;
          if (data.type === 'rpc') {
            const response = this.p2pHostHandleRpc(
              data.event,
              data.payload,
              data.clientId,
              `bc_${data.clientId}`
            );
            this.p2pChannel?.postMessage({
              type: 'rpc_reply',
              rpcId: data.rpcId,
              targetClientId: data.clientId,
              response
            });
          } else if (data.type === 'preview_ping') {
            this.p2pChannel?.postMessage({
              type: 'preview_pong',
              requestId: data.requestId,
              preview: {
                ...serializePublicRoomSummary(room),
                claimedTeams: Object.fromEntries(
                  Object.entries(room.claimedTeams).map(([tid, seat]) => [
                    tid,
                    { name: seat.name, isHost: seat.isHost, connected: seat.connected }
                  ])
                )
              }
            });
          }
        };
      } catch {
        // ignore BroadcastChannel failures
      }
    }

    // 2. Cross-device PeerJS WebRTC DataChannels
    try {
      const peer = new Peer(`${PEER_PREFIX}${room.code}`);
      this.p2pHostPeer = peer;

      peer.on('connection', (conn) => {
        const connKey = conn.peer || `conn_${Math.random().toString(36).slice(2, 8)}`;
        this.p2pHostConns.set(connKey, conn);

        conn.on('data', (data) => {
          if (!data || this.p2pHostRoom !== room) return;
          if (data.type === 'rpc') {
            const response = this.p2pHostHandleRpc(
              data.event,
              data.payload,
              data.clientId,
              connKey
            );
            try {
              conn.send({
                type: 'rpc_reply',
                rpcId: data.rpcId,
                targetClientId: data.clientId,
                response
              });
            } catch {
              // ignore
            }
          }
        });

        conn.on('close', () => {
          this.p2pHostConns.delete(connKey);
          const cid = this.p2pConnClientMap.get(connKey);
          this.p2pConnClientMap.delete(connKey);
          if (cid && this.p2pHostRoom === room) {
            const tid = findClientTeamId(room, cid);
            if (tid && room.claimedTeams[tid]) {
              room.claimedTeams[tid].connected = false;
              this.p2pHostBroadcastRoom();
            } else if (room.spectators[cid]) {
              room.spectators[cid].connected = false;
              this.p2pHostBroadcastRoom();
            }
          }
        });
      });

      peer.on('error', () => {
        // Non-fatal: same-browser BroadcastChannel + solo bots still work even if WebRTC signaling is blocked
      });
    } catch {
      // ignore PeerJS init errors
    }

    // 3. Keep public directory heartbeat fresh in localStorage
    this.syncP2pPublicListing();
    this.p2pHeartbeatInterval = setInterval(() => {
      this.syncP2pPublicListing();
    }, 5000);
  }

  sendP2pGuestRpc(event, payload = {}, timeoutMs = 8000) {
    if (this.p2pRole === 'host') {
      return Promise.resolve(this.p2pHostHandleRpc(event, payload, this.clientId, 'host'));
    }

    return new Promise((resolve) => {
      const rpcId = `rpc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        this.p2pPendingRpcs.delete(rpcId);
        resolve({ ok: false, error: 'Host did not respond. Please verify the room is still open.' });
      }, timeoutMs);

      this.p2pPendingRpcs.set(rpcId, { resolve, timer });
      const packet = {
        type: 'rpc',
        rpcId,
        clientId: this.clientId,
        event,
        payload
      };

      if (this.p2pGuestTransport === 'bc' && this.p2pChannel) {
        this.p2pChannel.postMessage(packet);
      } else if (this.p2pGuestConn?.open) {
        this.p2pGuestConn.send(packet);
      } else {
        clearTimeout(timer);
        this.p2pPendingRpcs.delete(rpcId);
        resolve({ ok: false, error: 'Not connected to room host.' });
      }
    });
  }

  handleP2pGuestIncoming(data) {
    if (!data) return;
    if (data.type === 'rpc_reply' && data.targetClientId === this.clientId) {
      const pending = this.p2pPendingRpcs.get(data.rpcId);
      if (pending) {
        clearTimeout(pending.timer);
        this.p2pPendingRpcs.delete(data.rpcId);
        pending.resolve(data.response || { ok: false });
      }
      return;
    }
    if (data.type === 'room:state') {
      this.notify(this.roomStateListeners, data.payload);
    } else if (data.type === 'auction:event') {
      this.notify(this.auctionEventListeners, data.payload);
    } else if (data.type === 'chat:message') {
      this.notify(this.chatListeners, data.payload);
    } else if (data.type === 'chat:typing_update') {
      this.notify(this.typingListeners, Array.isArray(data.payload) ? data.payload : []);
    } else if (data.type === 'chat:reaction') {
      this.notify(this.reactionListeners, data.payload);
    }
  }

  async connectAndJoinP2pRoom(joinPayload) {
    const code = sanitizeRoomCode(joinPayload?.code);
    if (code.length < 4) {
      return { ok: false, error: 'Please enter a valid 4–8 character room code.' };
    }

    this.cleanupP2p();
    this.p2pRole = 'guest';

    // Try fast BroadcastChannel first (works instantly for tabs in same browser), AND PeerJS concurrently
    const bcAttempt = new Promise((resolve) => {
      if (typeof BroadcastChannel === 'undefined') {
        resolve(null);
        return;
      }
      try {
        const bc = new BroadcastChannel(`sports_auction_v1_${code}`);
        this.p2pChannel = bc;
        const rpcId = `join_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        let done = false;

        const timer = setTimeout(() => {
          if (!done) {
            done = true;
            resolve(null);
          }
        }, 450);

        bc.onmessage = (e) => {
          const data = e.data;
          if (!data) return;
          if (data.type === 'rpc_reply' && data.rpcId === rpcId && data.targetClientId === this.clientId && !done) {
            done = true;
            clearTimeout(timer);
            this.p2pGuestTransport = 'bc';
            resolve(data.response);
            return;
          }
          if (this.p2pGuestTransport === 'bc') {
            this.handleP2pGuestIncoming(data);
          }
        };

        bc.postMessage({
          type: 'rpc',
          rpcId,
          clientId: this.clientId,
          event: 'room:join',
          payload: { ...joinPayload, code, clientId: this.clientId }
        });
      } catch {
        resolve(null);
      }
    });

    const bcResult = await bcAttempt;
    if (bcResult?.ok) {
      return bcResult;
    }

    // Fallback to cross-device WebRTC via PeerJS
    return new Promise((resolve) => {
      let settled = false;
      const overallTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.cleanupP2p();
          resolve({
            ok: false,
            error: `Could not reach Room ${code}. Ensure the host lobby is still open and the code is correct.`
          });
        }
      }, 9000);

      const finish = (res) => {
        if (!settled) {
          settled = true;
          clearTimeout(overallTimer);
          if (!res?.ok) {
            this.cleanupP2p();
          }
          resolve(res);
        }
      };

      try {
        const peer = new Peer();
        this.p2pGuestPeer = peer;

        peer.on('open', () => {
          const conn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
          this.p2pGuestConn = conn;

          conn.on('open', () => {
            this.p2pGuestTransport = 'peer';
            const rpcId = `join_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            this.p2pPendingRpcs.set(rpcId, {
              resolve: (res) => finish(res),
              timer: setTimeout(() => {
                finish({ ok: false, error: `Room ${code} host timed out.` });
              }, 6000)
            });

            conn.send({
              type: 'rpc',
              rpcId,
              clientId: this.clientId,
              event: 'room:join',
              payload: { ...joinPayload, code, clientId: this.clientId }
            });
          });

          conn.on('data', (data) => {
            this.handleP2pGuestIncoming(data);
          });

          conn.on('error', () => {
            finish({ ok: false, error: `Room ${code} is unavailable.` });
          });

          conn.on('close', () => {
            if (!settled) {
              finish({ ok: false, error: `Disconnected from Room ${code}.` });
            }
          });
        });

        peer.on('error', (err) => {
          const msg =
            err?.type === 'peer-unavailable'
              ? `Room ${code} does not exist or the host closed it.`
              : `Could not connect to Room ${code}.`;
          finish({ ok: false, error: msg });
        });
      } catch {
        finish({ ok: false, error: `Failed to initialize connection to Room ${code}.` });
      }
    });
  }

  // =========================================================================
  // UNIFIED PUBLIC API (Socket.IO Server OR Vercel P2P Fallback)
  // =========================================================================

  async fetchPublicRooms() {
    await this.readyPromise;
    if (this.transportMode === 'socketio') {
      try {
        const res = await fetch(`${this.serverBaseUrl}/api/rooms`);
        if (res.ok) {
          const data = await res.json();
          return Array.isArray(data?.rooms) ? data.rooms : [];
        }
      } catch {
        // ignore
      }
      return [];
    }
    return readLocalPublicRooms();
  }

  subscribeLobby(cb) {
    this.lobbyListeners.add(cb);
    this.lobbySubscribed = true;

    this.readyPromise.then((mode) => {
      if (!this.lobbySubscribed) return;
      if (mode === 'socketio') {
        const socket = this.ensureSocket();
        socket.emit('lobby:subscribe');
        this.fetchPublicRooms().then((rooms) => {
          if (this.lobbySubscribed) cb(rooms);
        });
      } else {
        this.initP2pLobbyListeners();
        cb(readLocalPublicRooms());
      }
    });

    return () => {
      this.lobbyListeners.delete(cb);
      if (this.lobbyListeners.size === 0) {
        this.lobbySubscribed = false;
        if (this.transportMode === 'socketio' && this.socket?.connected) {
          this.socket.emit('lobby:unsubscribe');
        }
      }
    };
  }

  async fetchRoomPreview(code) {
    const clean = sanitizeRoomCode(code);
    if (clean.length < 4) return null;
    await this.readyPromise;

    if (this.transportMode === 'socketio') {
      try {
        const res = await fetch(`${this.serverBaseUrl}/api/rooms/${encodeURIComponent(clean)}`);
        if (!res.ok) return null;
        const data = await res.json();
        return data?.room || null;
      } catch {
        return null;
      }
    }

    // In P2P mode, check same-browser BroadcastChannel first, then localStorage
    if (typeof BroadcastChannel !== 'undefined') {
      const bcPreview = await new Promise((resolve) => {
        let settled = false;
        try {
          const bc = new BroadcastChannel(`sports_auction_v1_${clean}`);
          const requestId = `prv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const t = setTimeout(() => {
            if (!settled) {
              settled = true;
              bc.close();
              resolve(null);
            }
          }, 220);
          bc.onmessage = (e) => {
            if (e.data?.type === 'preview_pong' && e.data?.requestId === requestId && !settled) {
              settled = true;
              clearTimeout(t);
              bc.close();
              resolve(e.data.preview || null);
            }
          };
          bc.postMessage({ type: 'preview_ping', requestId });
        } catch {
          resolve(null);
        }
      });
      if (bcPreview) return bcPreview;
    }

    return readLocalPublicRooms().find((r) => r.code === clean) || null;
  }

  async createRoom({
    code,
    teamId,
    ownerName,
    visibility,
    startingPurse,
    bidTimer,
    gameMode,
    fillBots = false,
    rtmEnabled = true
  }) {
    await this.readyPromise;

    const payload = {
      clientId: this.clientId,
      code,
      teamId,
      ownerName,
      visibility,
      startingPurse,
      bidTimer,
      gameMode,
      fillBots,
      rtmEnabled
    };

    if (this.transportMode === 'socketio') {
      const res = await this.emitSocketAck('room:create', payload);
      if (res.ok && res.room) {
        this.activeSession = {
          code: res.room.code,
          ownerName,
          teamId: res.teamId,
          asSpectator: false
        };
      }
      return res;
    }

    // P2P Fallback Host creation (works seamlessly on static Vercel deployments)
    this.cleanupP2p();
    const created = createRoomState(payload, 'host');
    if (!created.ok) return created;

    const { room, teamId: assignedTeamId } = created;
    this.p2pRole = 'host';
    this.p2pHostRoom = room;
    this.activeSession = {
      code: room.code,
      ownerName,
      teamId: assignedTeamId,
      asSpectator: false
    };

    this.startP2pHostListeners(room);
    const serialized = serializeRoom(room);
    return { ok: true, room: serialized, teamId: assignedTeamId, isSpectator: false };
  }

  async joinRoom({ code, teamId, ownerName, asSpectator = false }) {
    await this.readyPromise;

    const payload = {
      clientId: this.clientId,
      code,
      teamId,
      ownerName,
      asSpectator
    };

    if (this.transportMode === 'socketio') {
      const res = await this.emitSocketAck('room:join', payload);
      if (res.ok && res.room) {
        this.activeSession = {
          code: res.room.code,
          ownerName,
          teamId: res.teamId,
          asSpectator: Boolean(res.isSpectator)
        };
      }
      return res;
    }

    // If somehow rejoining a room hosted by this exact tab
    if (this.p2pRole === 'host' && this.p2pHostRoom?.code === sanitizeRoomCode(code)) {
      const res = this.p2pHostHandleRpc('room:join', payload, this.clientId, 'host');
      return res;
    }

    const res = await this.connectAndJoinP2pRoom(payload);
    if (res.ok && res.room) {
      this.activeSession = {
        code: res.room.code,
        ownerName,
        teamId: res.teamId,
        asSpectator: Boolean(res.isSpectator)
      };
    }
    return res;
  }

  leaveRoom() {
    this.activeSession = null;
    if (this.transportMode === 'socketio') {
      if (this.socket?.connected) {
        this.socket.emit('room:leave');
      }
      return;
    }
    if (this.p2pRole === 'guest') {
      this.sendP2pGuestRpc('room:leave', {}, 1500).catch(() => {});
    }
    this.cleanupP2p();
  }

  async switchSeat({ newTeamId = null, toSpectator = false }) {
    const res =
      this.transportMode === 'socketio'
        ? await this.emitSocketAck('room:switch_seat', { newTeamId, toSpectator })
        : await this.sendP2pGuestRpc('room:switch_seat', { newTeamId, toSpectator });

    if (res.ok && this.activeSession) {
      this.activeSession = {
        ...this.activeSession,
        teamId: res.teamId,
        asSpectator: Boolean(res.isSpectator)
      };
    }
    return res;
  }

  updateSettings(settings) {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('room:update_settings', settings)
      : this.sendP2pGuestRpc('room:update_settings', settings);
  }

  // --- Auction Controls ---
  startAuction({ fillBots, rtmEnabled }) {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('auction:start', { fillBots, rtmEnabled })
      : this.sendP2pGuestRpc('auction:start', { fillBots, rtmEnabled });
  }

  openRound() {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('auction:open_round', {})
      : this.sendP2pGuestRpc('auction:open_round', {});
  }

  placeBid(jumpAmount = null) {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('auction:bid', { jumpAmount })
      : this.sendP2pGuestRpc('auction:bid', { jumpAmount });
  }

  submitRtmDecision(action, amount) {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('auction:rtm_decision', { action, amount })
      : this.sendP2pGuestRpc('auction:rtm_decision', { action, amount });
  }

  togglePause() {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('auction:toggle_pause', {})
      : this.sendP2pGuestRpc('auction:toggle_pause', {});
  }

  passPlayer() {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('auction:pass_player', {})
      : this.sendP2pGuestRpc('auction:pass_player', {});
  }

  nextPlayer() {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('auction:next_player', {})
      : this.sendP2pGuestRpc('auction:next_player', {});
  }

  toggleWatchlist(playerId) {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('watchlist:toggle', { playerId })
      : this.sendP2pGuestRpc('watchlist:toggle', { playerId });
  }

  // --- Live War Room Chat, Typing, Reactions ---
  sendChat(text) {
    return this.transportMode === 'socketio'
      ? this.emitSocketAck('chat:send', { text })
      : this.sendP2pGuestRpc('chat:send', { text });
  }

  sendTyping(isTyping) {
    if (this.transportMode === 'socketio') {
      if (this.socket?.connected) {
        this.socket.emit('chat:typing', { isTyping: Boolean(isTyping) });
      }
      return;
    }
    this.sendP2pGuestRpc('chat:typing', { isTyping: Boolean(isTyping) }, 2000).catch(() => {});
  }

  sendReaction(emoji) {
    if (this.transportMode === 'socketio') {
      if (this.socket?.connected) {
        this.socket.emit('chat:reaction', { emoji });
      }
      return;
    }
    this.sendP2pGuestRpc('chat:reaction', { emoji }, 2000).catch(() => {});
  }

  // --- Subscriptions ---
  get isConnected() {
    return this.connected;
  }

  get mode() {
    return this.transportMode;
  }

  subscribeStatus(cb) {
    this.statusListeners.add(cb);
    cb({ connected: this.connected, mode: this.transportMode });
    return () => this.statusListeners.delete(cb);
  }

  onRoomState(cb) {
    this.roomStateListeners.add(cb);
    return () => this.roomStateListeners.delete(cb);
  }

  onAuctionEvent(cb) {
    this.auctionEventListeners.add(cb);
    return () => this.auctionEventListeners.delete(cb);
  }

  onChatMessage(cb) {
    this.chatListeners.add(cb);
    return () => this.chatListeners.delete(cb);
  }

  onTypingUpdate(cb) {
    this.typingListeners.add(cb);
    return () => this.typingListeners.delete(cb);
  }

  onReaction(cb) {
    this.reactionListeners.add(cb);
    return () => this.reactionListeners.delete(cb);
  }

  onWatchlistSync(cb) {
    this.watchlistListeners.add(cb);
    return () => this.watchlistListeners.delete(cb);
  }
}

export const multiplayer = new MultiplayerClient();
