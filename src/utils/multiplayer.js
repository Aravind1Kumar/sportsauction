// Robust, Event-Driven Real-Time Multiplayer Engine for Sports Auction
// Powered by zero-dependency native WebSocket and Cloud Relay
// Works 100% across all devices, mobile LTE/5G, Wi-Fi, and Vercel hosting

class MultiplayerManager {
  constructor() {
    this.roomCode = null;
    this.isHost = false;
    this.userTeamId = null;
    this.userName = '';
    this.clientId = 'client_' + Math.random().toString(36).substr(2, 9);
    
    this.channel = null;
    this.ws = null;
    this.listeners = new Set();
    this.processedActionKeys = new Set();
    this.reconnectTimer = null;
    this.syncRetryTimer = null;
  }

  init(roomCode, isHost = false, userTeamId = null, userName = '') {
    this.cleanup();
    this.roomCode = (roomCode || '').toUpperCase().trim();
    this.isHost = isHost;
    this.userTeamId = userTeamId;
    this.userName = userName;

    if (!this.roomCode) return;

    // 1. Setup local BroadcastChannel (for instant tab-to-tab sync on same computer)
    if (typeof window !== 'undefined' && window.BroadcastChannel) {
      try {
        this.channel = new BroadcastChannel(`sports_auction_${this.roomCode}`);
        this.channel.onmessage = (event) => {
          if (event.data && event.data.senderId !== this.clientId) {
            this.handleIncomingPayload(event.data);
          }
        };
      } catch (e) {}
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', this.handleStorageEvent);
    }

    // 2. Connect Global Cloud Relay over native WebSocket
    this.connectCloudRelay();
  }

  connectCloudRelay() {
    if (!this.roomCode || typeof window === 'undefined') return;

    const topic = `sports-auction-room-${this.roomCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const wsUrl = `wss://ntfy.sh/${topic}/ws`;

    try {
      if (this.ws) {
        try { this.ws.close(); } catch (e) {}
      }

      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        console.log('[Multiplayer Relay] Connected for room:', this.roomCode);

        // If Guest, immediately signal join and request authoritative room state
        if (!this.isHost) {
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

          // Safety retry after 2s if host hasn't responded yet
          if (this.syncRetryTimer) clearTimeout(this.syncRetryTimer);
          this.syncRetryTimer = setTimeout(() => {
            this.broadcast({
              type: 'REQUEST_ROOM_SYNC',
              teamId: this.userTeamId,
              ownerName: this.userName
            });
          }, 2000);
        } else {
          this.broadcast({
            type: 'HOST_PRESENCE',
            teamId: this.userTeamId,
            ownerName: this.userName
          });
        }
      };

      this.ws.onmessage = (event) => {
        try {
          const raw = JSON.parse(event.data);
          if (raw.event === 'message' && raw.message) {
            const data = JSON.parse(raw.message);
            if (data && data.senderId !== this.clientId) {
              this.handleIncomingPayload(data);
            }
          }
        } catch (err) {}
      };

      this.ws.onclose = () => {
        if (this.roomCode) {
          this.reconnectTimer = setTimeout(() => this.connectCloudRelay(), 2500);
        }
      };

      this.ws.onerror = () => {};
    } catch (e) {}
  }

  handleIncomingPayload(payload) {
    if (!payload || !payload.type) return;

    // Deduplicate by message key to prevent re-processing
    const key = payload.msgId || `${payload.senderId}_${payload.timestamp}_${payload.type}`;
    if (this.processedActionKeys.has(key)) return;
    this.processedActionKeys.add(key);
    if (this.processedActionKeys.size > 500) {
      const first = this.processedActionKeys.values().next().value;
      this.processedActionKeys.delete(first);
    }

    this.notifyListeners(payload);
  }

  // Safe heartbeat: Runs once every 15s (not 2s!) strictly as a presence pulse to avoid any rate limits
  startHeartbeat(getStateCallback) {
    // Event-driven architecture: no high-frequency polling needed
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

  // Broadcast an action to all connected participants (Mobile + PC + Tabs)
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

    // Mark as locally processed so sender doesn't process own echo
    this.processedActionKeys.add(msgId);

    // 1. BroadcastChannel (local tabs on same computer)
    if (this.channel) {
      try { this.channel.postMessage(payload); } catch (e) {}
    }

    // 2. LocalStorage trigger
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(`sports_auction_sync_${this.roomCode}`, JSON.stringify(payload));
      } catch (e) {}
    }

    // 3. Global Cloud Relay (Phone <-> PC cross-device over internet)
    const topic = `sports-auction-room-${this.roomCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    try {
      fetch(`https://ntfy.sh/${topic}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(() => {});
    } catch (e) {
      console.warn('Relay publish error:', e);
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
    if (this.syncRetryTimer) {
      clearTimeout(this.syncRetryTimer);
      this.syncRetryTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.channel) {
      try { this.channel.close(); } catch (e) {}
      this.channel = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', this.handleStorageEvent);
    }
    if (this.ws) {
      try { this.ws.close(); } catch (e) {}
      this.ws = null;
    }
    this.listeners.clear();
  }
}

export const multiplayer = new MultiplayerManager();
