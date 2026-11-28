// High-Performance Hybrid Multiplayer Engine for Sports Auction
// 1. Direct Local WebSocket Relay (/auction-ws on Vite or node server) - 0ms latency, zero rate limits
// 2. WebRTC Peer-to-Peer Data Channels via PeerJS (cross-device over internet)
// 3. BroadcastChannel & LocalStorage fallback (same-browser tabs)

import Peer from 'peerjs';

class MultiplayerManager {
  constructor() {
    this.roomCode = null;
    this.isHost = false;
    this.userTeamId = null;
    this.userName = '';
    this.clientId = 'client_' + Math.random().toString(36).substr(2, 9);
    
    // Transports
    this.channel = null;
    this.localWs = null;
    this.peer = null;
    this.peerConnections = new Set();
    this.hostConn = null;
    
    // Status & Listeners
    this.listeners = new Set();
    this.processedActionKeys = new Set();
    this.heartbeatTimer = null;
  }

  init(roomCode, isHost = false, userTeamId = null, userName = '') {
    this.cleanup();
    this.roomCode = (roomCode || '').toUpperCase().trim();
    this.isHost = isHost;
    this.userTeamId = userTeamId;
    this.userName = userName;

    if (!this.roomCode) return;

    // 1. Local BroadcastChannel (Same-device tabs)
    if (typeof window !== 'undefined' && window.BroadcastChannel) {
      try {
        this.channel = new BroadcastChannel(`sports_auction_${this.roomCode}`);
        this.channel.onmessage = (e) => {
          if (e.data && e.data.senderId !== this.clientId) {
            this.handleIncomingPayload(e.data);
          }
        };
      } catch (e) {}
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', this.handleStorageEvent);
    }

    // 2. Direct Server WebSocket Relay (/auction-ws)
    this.connectLocalWebSocket();

    // 3. WebRTC Peer-to-Peer Relay (Phone <-> PC)
    this.connectPeerJS();
  }

  connectLocalWebSocket() {
    if (typeof window === 'undefined' || !window.location) return;
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/auction-ws`;
      this.localWs = new WebSocket(wsUrl);

      this.localWs.onopen = () => {
        console.log('[Multiplayer] Connected to server relay for room:', this.roomCode);
        this.localWs.send(JSON.stringify({
          type: 'SUBSCRIBE_ROOM',
          roomCode: this.roomCode
        }));

        if (!this.isHost) {
          // Announce presence immediately
          this.broadcast({
            type: 'PLAYER_JOINED',
            teamId: this.userTeamId,
            ownerName: this.userName
          });
          this.broadcast({
            type: 'REQUEST_ROOM_SYNC',
            teamId: this.userTeamId,
            ownerName: this.userName
          });
        }
      };

      this.localWs.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          if (data && data.senderId !== this.clientId) {
            this.handleIncomingPayload(data);
          }
        } catch (err) {}
      };

      this.localWs.onerror = () => {
        // Expected if hosted on static CDN without WebSocket server
      };
    } catch (e) {}
  }

  connectPeerJS() {
    if (typeof window === 'undefined') return;

    const peerRoomId = `sports-auction-${this.roomCode.toLowerCase()}`;

    try {
      if (this.isHost) {
        // Host creates the authoritative room peer ID
        this.peer = new Peer(peerRoomId, {
          debug: 1,
          config: {
            iceServers: [
              { urls: 'stun:stun.l.google.com:19302' },
              { urls: 'stun:global.stun.twilio.com:3478' }
            ]
          }
        });

        this.peer.on('open', (id) => {
          console.log('[WebRTC Host] Ready on room peer ID:', id);
        });

        this.peer.on('connection', (conn) => {
          console.log('[WebRTC Host] Guest connected:', conn.peer);
          this.peerConnections.add(conn);

          conn.on('data', (data) => {
            this.handleIncomingPayload(data);
            // Re-broadcast to all other guests
            this.peerConnections.forEach((other) => {
              if (other !== conn && other.open) {
                try { other.send(data); } catch (e) {}
              }
            });
          });

          conn.on('close', () => {
            this.peerConnections.delete(conn);
          });
        });

        this.peer.on('error', (err) => {
          console.warn('[WebRTC Host Notice]:', err.type);
        });
      } else {
        // Guest connects directly to Host
        this.peer = new Peer({
          debug: 1,
          config: {
            iceServers: [
              { urls: 'stun:stun.l.google.com:19302' },
              { urls: 'stun:global.stun.twilio.com:3478' }
            ]
          }
        });

        this.peer.on('open', () => {
          console.log('[WebRTC Guest] Connecting to Host:', peerRoomId);
          const conn = this.peer.connect(peerRoomId, { reliable: true });
          this.hostConn = conn;

          conn.on('open', () => {
            console.log('[WebRTC Guest] Connected to Host!');
            conn.send({
              type: 'PLAYER_JOINED',
              teamId: this.userTeamId,
              ownerName: this.userName,
              roomCode: this.roomCode,
              senderId: this.clientId
            });
            conn.send({
              type: 'REQUEST_ROOM_SYNC',
              teamId: this.userTeamId,
              ownerName: this.userName,
              roomCode: this.roomCode,
              senderId: this.clientId
            });
          });

          conn.on('data', (data) => {
            this.handleIncomingPayload(data);
          });

          conn.on('error', (err) => {
            console.warn('[WebRTC Guest Conn Error]:', err);
          });
        });

        this.peer.on('error', (err) => {
          console.warn('[WebRTC Guest Notice]:', err.type);
        });
      }
    } catch (e) {
      console.warn('PeerJS init error:', e);
    }
  }

  handleIncomingPayload(payload) {
    if (!payload || !payload.type) return;

    // Deduplicate by message key to prevent re-processing from multiple transports
    const key = payload.msgId || `${payload.senderId}_${payload.timestamp}_${payload.type}`;
    if (this.processedActionKeys.has(key)) return;
    this.processedActionKeys.add(key);
    if (this.processedActionKeys.size > 500) {
      const first = this.processedActionKeys.values().next().value;
      this.processedActionKeys.delete(first);
    }

    this.notifyListeners(payload);
  }

  // Start two-way continuous heartbeat
  startHeartbeat(getStateCallback) {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);

    this.heartbeatTimer = setInterval(() => {
      if (!this.roomCode) return;
      try {
        const state = getStateCallback ? getStateCallback() : null;
        if (this.isHost && state) {
          this.broadcast({
            type: 'HOST_HEARTBEAT',
            room: state.room,
            screen: state.screen,
            roundState: state.roundState,
            currentPrice: state.currentPrice,
            highestBidder: state.highestBidder
          });
        } else if (!this.isHost) {
          this.broadcast({
            type: 'GUEST_HEARTBEAT',
            teamId: this.userTeamId,
            ownerName: this.userName
          });
        }
      } catch (e) {}
    }, 2000);
  }

  handleStorageEvent = (e) => {
    if (e.key === `sports_auction_sync_${this.roomCode}` && e.newValue) {
      try {
        const payload = JSON.parse(e.newValue);
        if (payload && payload.senderId !== this.clientId) {
          this.handleIncomingPayload(payload);
        }
      } catch (err) {}
    }
  };

  // Broadcast an action to all connected participants across all transports
  broadcast(action) {
    if (!this.roomCode) return;

    const msgId = 'msg_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now();
    const payload = {
      ...action,
      msgId,
      roomCode: this.roomCode,
      senderId: this.clientId,
      senderTeamId: this.userTeamId,
      senderName: this.userName,
      timestamp: Date.now()
    };

    // Mark as locally processed so we never re-process our own message
    this.processedActionKeys.add(msgId);

    // Transport 1: Local server WebSocket (Instant local Wi-Fi / LAN)
    if (this.localWs && this.localWs.readyState === 1) {
      try {
        this.localWs.send(JSON.stringify(payload));
      } catch (e) {}
    }

    // Transport 2: WebRTC PeerJS
    if (this.isHost) {
      this.peerConnections.forEach((conn) => {
        if (conn && conn.open) {
          try { conn.send(payload); } catch (e) {}
        }
      });
    } else if (this.hostConn && this.hostConn.open) {
      try { this.hostConn.send(payload); } catch (e) {}
    }

    // Transport 3: BroadcastChannel (Same computer browser tabs)
    if (this.channel) {
      try { this.channel.postMessage(payload); } catch (e) {}
    }

    // Transport 4: LocalStorage trigger
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(`sports_auction_sync_${this.roomCode}`, JSON.stringify(payload));
      } catch (e) {}
    }
  }

  subscribe(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  notifyListeners(data) {
    this.listeners.forEach(cb => {
      try {
        cb(data);
      } catch (e) {
        console.error('Multiplayer callback error:', e);
      }
    });
  }

  saveRoomSnapshot(roomData) {
    if (!this.roomCode || typeof window === 'undefined') return;
    try {
      localStorage.setItem(`sports_auction_room_${this.roomCode}`, JSON.stringify(roomData));
    } catch (e) {}
  }

  getRoomSnapshot(code) {
    if (!code || typeof window === 'undefined') return null;
    try {
      const data = localStorage.getItem(`sports_auction_room_${code.toUpperCase().trim()}`);
      return data ? JSON.parse(data) : null;
    } catch (e) {
      return null;
    }
  }

  cleanup() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.channel) {
      try { this.channel.close(); } catch (e) {}
      this.channel = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', this.handleStorageEvent);
    }
    if (this.localWs) {
      try { this.localWs.close(); } catch (e) {}
      this.localWs = null;
    }
    if (this.hostConn) {
      try { this.hostConn.close(); } catch (e) {}
      this.hostConn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch (e) {}
      this.peer = null;
    }
    this.peerConnections.clear();
    this.listeners.clear();
  }
}

export const multiplayer = new MultiplayerManager();
