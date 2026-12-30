const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;
const rooms = new Map();
const MAX_QUALIFIERS = 10;

app.use(express.static(__dirname));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

function getRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      hostId: null,
      phase: 'lobby', // lobby | racing | ended
      qualifiers: [],
      players: new Map()
    });
  }
  return rooms.get(roomId);
}

io.on('connection', (socket) => {
  socket.on('host:create', ({ roomId, qualifiers }) => {
    const id = String(roomId || '8888');
    const room = getRoom(id);
    room.hostId = socket.id;
    if (Array.isArray(qualifiers) && qualifiers.length) {
      room.qualifiers = qualifiers.slice(0, MAX_QUALIFIERS);
    }
    socket.join(`host:${id}`);
    socket.emit('host:init', {
      phase: room.phase,
      qualifiers: room.qualifiers,
      players: Array.from(room.players.values())
    });
  });

  socket.on('host:set_qualifiers', ({ roomId, qualifiers }) => {
    const id = String(roomId || '8888');
    const room = getRoom(id);
    if (room.hostId && room.hostId !== socket.id) return;
    room.qualifiers = (Array.isArray(qualifiers) ? qualifiers : []).slice(0, MAX_QUALIFIERS);
    io.to(`room:${id}`).emit('race:qualifiers', room.qualifiers);
  });

  socket.on('host:state', ({ roomId, phase, standings }) => {
    const id = String(roomId || '8888');
    const room = getRoom(id);
    if (room.hostId && room.hostId !== socket.id) return;
    if (phase) room.phase = phase;
    io.to(`room:${id}`).emit('race:state', { phase: room.phase, standings: standings || [] });
  });

  socket.on('host:snapshot', ({ roomId, snapshot }) => {
    const id = String(roomId || '8888');
    io.to(`room:${id}`).emit('race:snapshot', snapshot);
  });

  socket.on('host:player_event', ({ targetId, eventName, payload }) => {
    if (!targetId) return;
    io.to(targetId).emit('player:event', { eventName, payload });
  });

  socket.on('player:join', ({ roomId, name, characterId }) => {
    const id = String(roomId || '8888');
    const room = getRoom(id);
    const cleanName = String(name || '車手').trim().slice(0, 8) || '車手';
    const charIdx = Math.max(0, Math.min(9, Number(characterId) || 0));

    let p = room.players.get(socket.id);
    if (!p) {
      if (room.players.size >= MAX_QUALIFIERS) {
        socket.emit('player:full', { max: MAX_QUALIFIERS });
        return;
      }
      const usedSlots = new Set(Array.from(room.players.values()).map(x => x.slot));
      let slot = 1;
      while (usedSlots.has(slot) && slot <= MAX_QUALIFIERS) slot++;
      p = { id: socket.id, slot, name: cleanName, characterId: charIdx };
      room.players.set(socket.id, p);
    } else {
      p.name = cleanName;
      p.characterId = charIdx;
    }

    socket.join(`room:${id}`);
    socket.emit('player:joined', p);
    if (room.hostId) {
      io.to(room.hostId).emit('host:player_joined', p);
    }
  });

  socket.on('player:pick_char', ({ roomId, characterId }) => {
    const id = String(roomId || '8888');
    const room = getRoom(id);
    const p = room.players.get(socket.id);
    if (!p) return;
    p.characterId = Math.max(0, Math.min(9, Number(characterId) || 0));
    if (room.hostId) {
      io.to(room.hostId).emit('host:player_updated', p);
    }
  });

  socket.on('player:control', ({ roomId, steer, throttle }) => {
    const id = String(roomId || '8888');
    const room = getRoom(id);
    if (!room.hostId) return;
    io.to(room.hostId).emit('host:player_control', {
      id: socket.id,
      steer: Math.max(-1, Math.min(1, Number(steer) || 0)),
      throttle: throttle ? 1 : 0
    });
  });

  socket.on('player:use_item', ({ roomId }) => {
    const id = String(roomId || '8888');
    const room = getRoom(id);
    if (!room.hostId) return;
    io.to(room.hostId).emit('host:player_use_item', { id: socket.id });
  });

  socket.on('disconnect', () => {
    for (const [id, room] of rooms.entries()) {
      if (room.hostId === socket.id) room.hostId = null;
      if (room.players.has(socket.id)) {
        room.players.delete(socket.id);
        if (room.hostId) io.to(room.hostId).emit('host:player_left', { id: socket.id });
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Round 2 3D Kart Brawl server running on port ${PORT}`);
});