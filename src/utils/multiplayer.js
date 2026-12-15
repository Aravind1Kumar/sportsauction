import { io } from 'socket.io-client';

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

class SocketMultiplayerClient {
  constructor() {
    this.clientId = getOrCreateClientId();
    this.socket = null;
    this.connected = false;
    this.activeSession = null; // { code, ownerName, teamId, asSpectator }
    this.lobbySubscribed = false;

    this.roomStateListeners = new Set();
    this.lobbyListeners = new Set();
    this.auctionEventListeners = new Set();
    this.chatListeners = new Set();
    this.typingListeners = new Set();
    this.reactionListeners = new Set();
    this.watchlistListeners = new Set();
    this.statusListeners = new Set();
  }

  ensureSocket() {
    if (this.socket) return this.socket;

    this.socket = io({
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

      // Seamlessly rejoin active room after transient disconnect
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
      this.connected = false;
      this.notifyStatus();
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
    this.notify(this.statusListeners, this.connected);
  }

  emitAck(event, payload = {}, timeoutMs = 8000) {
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

  // --- Lobby & Discovery ---
  subscribeLobby(cb) {
    const socket = this.ensureSocket();
    this.lobbyListeners.add(cb);
    this.lobbySubscribed = true;
    socket.emit('lobby:subscribe');

    // Immediate REST bootstrap so rooms render even before first WS push
    fetch('/api/rooms')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.rooms) cb(data.rooms);
      })
      .catch(() => {});

    return () => {
      this.lobbyListeners.delete(cb);
      if (this.lobbyListeners.size === 0) {
        this.lobbySubscribed = false;
        if (this.socket?.connected) {
          this.socket.emit('lobby:unsubscribe');
        }
      }
    };
  }

  async fetchRoomPreview(code) {
    const clean = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 4) return null;
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(clean)}`);
      if (!res.ok) return null;
      const data = await res.json();
      return data?.room || null;
    } catch {
      return null;
    }
  }

  // --- Room Lifecycle ---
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
    const res = await this.emitAck('room:create', {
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
    });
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

  async joinRoom({ code, teamId, ownerName, asSpectator = false }) {
    const res = await this.emitAck('room:join', {
      clientId: this.clientId,
      code,
      teamId,
      ownerName,
      asSpectator
    });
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
    if (this.socket?.connected) {
      this.socket.emit('room:leave');
    }
  }

  async switchSeat({ newTeamId = null, toSpectator = false }) {
    const res = await this.emitAck('room:switch_seat', { newTeamId, toSpectator });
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
    return this.emitAck('room:update_settings', settings);
  }

  // --- Auction Controls ---
  startAuction({ fillBots, rtmEnabled }) {
    return this.emitAck('auction:start', { fillBots, rtmEnabled });
  }

  openRound() {
    return this.emitAck('auction:open_round', {});
  }

  placeBid(jumpAmount = null) {
    return this.emitAck('auction:bid', { jumpAmount });
  }

  submitRtmDecision(action, amount) {
    return this.emitAck('auction:rtm_decision', { action, amount });
  }

  togglePause() {
    return this.emitAck('auction:toggle_pause', {});
  }

  passPlayer() {
    return this.emitAck('auction:pass_player', {});
  }

  nextPlayer() {
    return this.emitAck('auction:next_player', {});
  }

  toggleWatchlist(playerId) {
    return this.emitAck('watchlist:toggle', { playerId });
  }

  // --- Live War Room Chat, Typing, Reactions ---
  sendChat(text) {
    return this.emitAck('chat:send', { text });
  }

  sendTyping(isTyping) {
    const socket = this.ensureSocket();
    if (socket.connected) {
      socket.emit('chat:typing', { isTyping: Boolean(isTyping) });
    }
  }

  sendReaction(emoji) {
    const socket = this.ensureSocket();
    if (socket.connected) {
      socket.emit('chat:reaction', { emoji });
    }
  }

  // --- Subscriptions ---
  get isConnected() {
    return this.connected;
  }

  subscribeStatus(cb) {
    this.ensureSocket();
    this.statusListeners.add(cb);
    cb(this.connected);
    return () => this.statusListeners.delete(cb);
  }

  onRoomState(cb) {
    this.ensureSocket();
    this.roomStateListeners.add(cb);
    return () => this.roomStateListeners.delete(cb);
  }

  onAuctionEvent(cb) {
    this.ensureSocket();
    this.auctionEventListeners.add(cb);
    return () => this.auctionEventListeners.delete(cb);
  }

  onChatMessage(cb) {
    this.ensureSocket();
    this.chatListeners.add(cb);
    return () => this.chatListeners.delete(cb);
  }

  onTypingUpdate(cb) {
    this.ensureSocket();
    this.typingListeners.add(cb);
    return () => this.typingListeners.delete(cb);
  }

  onReaction(cb) {
    this.ensureSocket();
    this.reactionListeners.add(cb);
    return () => this.reactionListeners.delete(cb);
  }

  onWatchlistSync(cb) {
    this.ensureSocket();
    this.watchlistListeners.add(cb);
    return () => this.watchlistListeners.delete(cb);
  }
}

export const multiplayer = new SocketMultiplayerClient();
