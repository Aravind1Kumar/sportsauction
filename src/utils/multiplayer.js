// High-Reliability, Triple-Redundant Real-Time Multiplayer Engine for Sports Auction
// Transports:
// 1. Native MQTT 3.1.1 over WebSockets (Zero dependency, high throughput, zero rate limits)
// 2. Fixed Cloud Push Relay (ntfy.sh text/plain fallback)
// 3. Local BroadcastChannel + LocalStorage (Instant zero-latency tab-to-tab sync)

class MiniMqtt {
  static encodeLength(len) {
    const bytes = [];
    do {
      let b = len % 128;
      len = Math.floor(len / 128);
      if (len > 0) b = b | 0x80;
      bytes.push(b);
    } while (len > 0);
    return bytes;
  }

  static encodeString(str) {
    const utf8 = new TextEncoder().encode(str);
    return [utf8.length >> 8, utf8.length & 0xff, ...utf8];
  }

  static createConnect(clientId) {
    const payload = [
      0x00, 0x04, 0x4D, 0x51, 0x54, 0x54, // 'MQTT'
      0x04, // 3.1.1
      0x02, // Clean Session
      0x00, 0x3C, // Keep alive 60s
      ...this.encodeString(clientId)
    ];
    return new Uint8Array([0x10, ...this.encodeLength(payload.length), ...payload]);
  }

  static createSubscribe(topic, packetId = 1) {
    const payload = [
      (packetId >> 8) & 0xff, packetId & 0xff,
      ...this.encodeString(topic),
      0x00 // QoS 0
    ];
    return new Uint8Array([0x82, ...this.encodeLength(payload.length), ...payload]);
  }

  static createPublish(topic, message) {
    const topicBytes = this.encodeString(topic);
    const msgBytes = new TextEncoder().encode(message);
    const payload = [...topicBytes, ...msgBytes];
    return new Uint8Array([0x30, ...this.encodeLength(payload.length), ...payload]);
  }

  static createPing() {
    return new Uint8Array([0xC0, 0x00]);
  }

  static decode(buf) {
    const bytes = new Uint8Array(buf);
    if (!bytes.length) return null;
    const packetType = (bytes[0] >> 4) & 0x0f;
    if (packetType === 2) { // CONNACK
      return { type: 'CONNACK', returnCode: bytes[3] };
    }
    if (packetType === 9) { // SUBACK
      return { type: 'SUBACK' };
    }
    if (packetType === 13) { // PINGRESP
      return { type: 'PINGRESP' };
    }
    if (packetType === 3) { // PUBLISH
      let idx = 1;
      let multiplier = 1;
      let remLen = 0;
      while (idx < bytes.length) {
        const b = bytes[idx++];
        remLen += (b & 0x7f) * multiplier;
        multiplier *= 128;
        if ((b & 0x80) === 0) break;
      }
      const topicLen = (bytes[idx] << 8) | bytes[idx + 1];
      idx += 2;
      const topic = new TextDecoder().decode(bytes.subarray(idx, idx + topicLen));
      idx += topicLen;
      const qos = (bytes[0] & 0x06) >> 1;
      if (qos > 0) idx += 2; // skip packet id
      const message = new TextDecoder().decode(bytes.subarray(idx));
      return { type: 'PUBLISH', topic, message };
    }
    return null;
  }
}

class MultiplayerManager {
  constructor() {
    this.roomCode = null;
    this.isHost = false;
    this.userTeamId = null;
    this.userName = '';
    this.clientId = 'client_' + Math.random().toString(36).substr(2, 9);

    this.channel = null;
    this.mqttWs = null;
    this.ntfyWs = null;
    this.isMqttConnected = false;
    this.isNtfyConnected = false;
    this.outboxQueue = [];
    this.listeners = new Set();
    this.statusListeners = new Set();
    this.processedActionKeys = new Set();
    
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.pingTimer = null;
  }

  init(roomCode, isHost = false, userTeamId = null, userName = '') {
    this.cleanup();
    this.roomCode = (roomCode || '').toUpperCase().trim();
    this.isHost = isHost;
    this.userTeamId = userTeamId;
    this.userName = userName;

    if (!this.roomCode) return;

    // 1. Local BroadcastChannel (instant sync between browser tabs on same machine)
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

    // 2. Connect Primary Cloud Relay (MQTT over WebSocket)
    this.connectMqttRelay();

    // 3. Connect Redundant Secondary Relay (ntfy.sh push)
    this.connectNtfyRelay();
  }

  get topic() {
    return `sports-auction-room-${(this.roomCode || '').toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  }

  get mqttTopic() {
    return `sportsauction/v1/${(this.roomCode || '').toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  }

  connectMqttRelay() {
    if (!this.roomCode || typeof window === 'undefined') return;

    const brokers = [
      'wss://broker.emqx.io:8084/mqtt',
      'wss://broker.hivemq.com:8884/mqtt'
    ];
    const brokerUrl = brokers[0];

    try {
      if (this.mqttWs) {
        try { this.mqttWs.close(); } catch (e) {}
      }

      this.mqttWs = new WebSocket(brokerUrl, ['mqtt']);
      this.mqttWs.binaryType = 'arraybuffer';

      this.mqttWs.onopen = () => {
        // Send MQTT CONNECT
        try {
          this.mqttWs.send(MiniMqtt.createConnect(this.clientId));
        } catch (e) {}
      };

      this.mqttWs.onmessage = (event) => {
        try {
          const decoded = MiniMqtt.decode(event.data);
          if (!decoded) return;

          if (decoded.type === 'CONNACK') {
            this.isMqttConnected = true;
            this.notifyStatusListeners();
            // Subscribe to room topic
            this.mqttWs.send(MiniMqtt.createSubscribe(this.mqttTopic));
            
            // Start 25s keepalive ping
            if (this.pingTimer) clearInterval(this.pingTimer);
            this.pingTimer = setInterval(() => {
              if (this.mqttWs && this.mqttWs.readyState === WebSocket.OPEN) {
                try { this.mqttWs.send(MiniMqtt.createPing()); } catch (e) {}
              }
            }, 25000);

            // Flush any pending broadcasts
            this.flushOutbox();

            // Announce presence / join
            this.sendInitialPresence();
          } else if (decoded.type === 'PUBLISH') {
            if (decoded.message) {
              const data = JSON.parse(decoded.message);
              if (data && data.senderId !== this.clientId) {
                this.handleIncomingPayload(data);
              }
            }
          }
        } catch (e) {}
      };

      this.mqttWs.onclose = () => {
        this.isMqttConnected = false;
        this.notifyStatusListeners();
        if (this.pingTimer) clearInterval(this.pingTimer);
        if (this.roomCode) {
          setTimeout(() => this.connectMqttRelay(), 3000);
        }
      };

      this.mqttWs.onerror = () => {};
    } catch (e) {}
  }

  connectNtfyRelay() {
    if (!this.roomCode || typeof window === 'undefined') return;

    const wsUrl = `wss://ntfy.sh/${this.topic}/ws`;

    try {
      if (this.ntfyWs) {
        try { this.ntfyWs.close(); } catch (e) {}
      }

      this.ntfyWs = new WebSocket(wsUrl);

      this.ntfyWs.onopen = () => {
        this.isNtfyConnected = true;
        this.notifyStatusListeners();
        this.sendInitialPresence();
      };

      this.ntfyWs.onmessage = (event) => {
        try {
          const raw = JSON.parse(event.data);
          if (raw.event === 'message' && raw.message) {
            let data = null;
            try {
              data = JSON.parse(raw.message);
            } catch (e) {
              data = raw.message;
            }
            if (data && typeof data === 'object' && data.senderId !== this.clientId) {
              this.handleIncomingPayload(data);
            }
          }
        } catch (err) {}
      };

      this.ntfyWs.onclose = () => {
        this.isNtfyConnected = false;
        this.notifyStatusListeners();
        if (this.roomCode) {
          setTimeout(() => this.connectNtfyRelay(), 4000);
        }
      };

      this.ntfyWs.onerror = () => {};
    } catch (e) {}
  }

  sendInitialPresence() {
    if (!this.roomCode) return;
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
    } else {
      this.broadcast({
        type: 'HOST_PRESENCE',
        teamId: this.userTeamId,
        ownerName: this.userName
      });
    }
  }

  handleIncomingPayload(payload) {
    if (!payload || !payload.type) return;

    // Deduplicate by message id or hash
    const key = payload.msgId || `${payload.senderId}_${payload.timestamp}_${payload.type}`;
    if (this.processedActionKeys.has(key)) return;
    this.processedActionKeys.add(key);
    if (this.processedActionKeys.size > 500) {
      const first = this.processedActionKeys.values().next().value;
      this.processedActionKeys.delete(first);
    }

    this.notifyListeners(payload);
  }

  // Periodic state synchronization
  startHeartbeat(getStateCallback) {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);

    this.heartbeatTimer = setInterval(() => {
      if (!this.roomCode) return;
      const state = getStateCallback ? getStateCallback() : null;
      if (!state) return;

      if (this.isHost) {
        // Host broadcasts authoritative state every 3s
        if (state.room) {
          this.broadcast({
            type: 'HOST_HEARTBEAT',
            room: state.room,
            screen: state.screen,
            roundState: state.roundState,
            currentPrice: state.currentPrice,
            highestBidder: state.highestBidder
          });
        }
      } else {
        // Guest sends gentle sync pulse if still in waiting room
        if (state.screen === 'waiting') {
          this.broadcast({
            type: 'REQUEST_ROOM_SYNC',
            teamId: this.userTeamId,
            ownerName: this.userName
          });
        }
      }
    }, 3000);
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

  flushOutbox() {
    if (!this.outboxQueue.length) return;
    const pending = [...this.outboxQueue];
    this.outboxQueue = [];
    pending.forEach(action => this.broadcast(action));
  }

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

    // Mark locally so we never process our own echo
    this.processedActionKeys.add(msgId);

    // 1. BroadcastChannel (Local browser tabs)
    if (this.channel) {
      try { this.channel.postMessage(payload); } catch (e) {}
    }

    // 2. LocalStorage trigger
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(`sports_auction_sync_${this.roomCode}`, JSON.stringify(payload));
      } catch (e) {}
    }

    const jsonString = JSON.stringify(payload);

    // 3. Primary: Send via MQTT over WebSocket
    let sentMqtt = false;
    if (this.mqttWs && this.mqttWs.readyState === WebSocket.OPEN && this.isMqttConnected) {
      try {
        this.mqttWs.send(MiniMqtt.createPublish(this.mqttTopic, jsonString));
        sentMqtt = true;
      } catch (e) {}
    }

    // If socket is still connecting, buffer to outbox
    if (!sentMqtt && (!this.mqttWs || this.mqttWs.readyState === WebSocket.CONNECTING)) {
      this.outboxQueue.push(action);
    }

    // 4. Secondary: Send via ntfy.sh (Guaranteed text/plain, never 400 Bad Request)
    try {
      fetch(`https://ntfy.sh/${this.topic}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: jsonString
      }).catch(() => {});
    } catch (e) {}
  }

  get isConnected() {
    return this.isMqttConnected || this.isNtfyConnected;
  }

  subscribeStatus(callback) {
    this.statusListeners.add(callback);
    callback(this.isConnected);
    return () => this.statusListeners.delete(callback);
  }

  notifyStatusListeners() {
    const status = this.isConnected;
    this.statusListeners.forEach(cb => {
      try { cb(status); } catch (e) {}
    });
  }

  subscribe(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  notifyListeners(data) {
    this.listeners.forEach(cb => {
      try { cb(data); } catch (e) {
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
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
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
    if (this.mqttWs) {
      try { this.mqttWs.close(); } catch (e) {}
      this.mqttWs = null;
    }
    if (this.ntfyWs) {
      try { this.ntfyWs.close(); } catch (e) {}
      this.ntfyWs = null;
    }
    this.isMqttConnected = false;
    this.isNtfyConnected = false;
    this.outboxQueue = [];
    this.listeners.clear();
    this.statusListeners.clear();
  }
}

export const multiplayer = new MultiplayerManager();
