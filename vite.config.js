import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { WebSocketServer } from 'ws';

function auctionWebSocketPlugin() {
  return {
    name: 'auction-websocket',
    configureServer(server) {
      if (!server.httpServer) return;

      const wss = new WebSocketServer({ noServer: true });
      const rooms = new Map(); // roomCode -> Set of ws clients

      server.httpServer.on('upgrade', (request, socket, head) => {
        try {
          const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
          if (url.pathname === '/auction-ws') {
            wss.handleUpgrade(request, socket, head, (ws) => {
              wss.emit('connection', ws, request);
            });
          }
        } catch (e) {}
      });

      wss.on('connection', (ws) => {
        let currentRoom = null;

        ws.on('message', (message) => {
          try {
            const data = JSON.parse(message.toString());
            if (data.type === 'SUBSCRIBE_ROOM') {
              currentRoom = (data.roomCode || '').toUpperCase().trim();
              if (currentRoom) {
                if (!rooms.has(currentRoom)) rooms.set(currentRoom, new Set());
                rooms.get(currentRoom).add(ws);
              }
              return;
            }

            // Route action to all other clients in the same room
            const targetRoom = (data.roomCode || currentRoom || '').toUpperCase().trim();
            if (targetRoom && rooms.has(targetRoom)) {
              rooms.get(targetRoom).forEach((client) => {
                if (client !== ws && client.readyState === 1) {
                  client.send(message.toString());
                }
              });
            }
          } catch (e) {}
        });

        ws.on('close', () => {
          if (currentRoom && rooms.has(currentRoom)) {
            rooms.get(currentRoom).delete(ws);
            if (rooms.get(currentRoom).size === 0) {
              rooms.delete(currentRoom);
            }
          }
        });
      });
    }
  };
}

export default defineConfig({
  plugins: [react(), auctionWebSocketPlugin()],
  base: './',
  server: {
    port: 3000,
    host: true
  }
});
