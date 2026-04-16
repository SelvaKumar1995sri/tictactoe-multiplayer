const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const rooms = {};

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function checkWinner(board) {
  const WIN_LINES = [
    [0,1,2],[3,4,5],[6,7,8],
    [0,3,6],[1,4,7],[2,5,8],
    [0,4,8],[2,4,6]
  ];
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line: [a, b, c] };
    }
  }
  if (board.every(c => c !== '')) return { winner: 'draw' };
  return null;
}

io.on('connection', (socket) => {
  console.log('Connected:', socket.id);

  socket.on('create-room', () => {
    // Clean up any previous room this socket was in
    leaveCurrentRoom(socket);

    let code;
    do { code = generateRoomCode(); } while (rooms[code]);

    rooms[code] = {
      players: [socket.id],
      symbols: { [socket.id]: 'X' },
      board: Array(9).fill(''),
      current: 'X',
      scores: { X: 0, O: 0, draw: 0 },
      gameActive: false,
      playAgainVotes: new Set()
    };

    socket.join(code);
    socket.roomCode = code;
    socket.emit('room-created', { roomCode: code, symbol: 'X' });
    console.log(`Room created: ${code}`);
  });

  socket.on('join-room', (rawCode) => {
    const code = (rawCode || '').toUpperCase().trim();
    const room = rooms[code];

    if (!room) {
      socket.emit('join-error', 'Room not found. Check the code and try again.');
      return;
    }
    if (room.players.length >= 2) {
      socket.emit('join-error', 'Room is full. Try creating a new room.');
      return;
    }

    leaveCurrentRoom(socket);

    room.players.push(socket.id);
    room.symbols[socket.id] = 'O';
    socket.join(code);
    socket.roomCode = code;
    room.gameActive = true;

    // Tell each player their symbol, then start
    room.players.forEach(pid => {
      io.to(pid).emit('your-symbol', room.symbols[pid]);
    });

    io.to(code).emit('game-start', {
      board: room.board,
      current: room.current,
      scores: room.scores
    });

    console.log(`Player joined room: ${code}`);
  });

  socket.on('make-move', (index) => {
    const code = socket.roomCode;
    const room = rooms[code];
    if (!room || !room.gameActive) return;

    const symbol = room.symbols[socket.id];
    if (!symbol || symbol !== room.current) return;
    if (room.board[index] !== '') return;

    room.board[index] = symbol;
    room.current = symbol === 'X' ? 'O' : 'X';

    const result = checkWinner(room.board);
    if (result) {
      room.gameActive = false;
      if (result.winner === 'draw') room.scores.draw++;
      else room.scores[result.winner]++;
    }

    io.to(code).emit('move-made', {
      index,
      symbol,
      board: room.board,
      current: room.current,
      result,
      scores: room.scores
    });
  });

  socket.on('play-again', () => {
    const code = socket.roomCode;
    const room = rooms[code];
    if (!room) return;

    room.playAgainVotes.add(socket.id);

    if (room.playAgainVotes.size >= 2) {
      room.board = Array(9).fill('');
      room.current = 'X';
      room.gameActive = true;
      room.playAgainVotes = new Set();
      io.to(code).emit('game-reset', {
        board: room.board,
        current: room.current,
        scores: room.scores
      });
    } else {
      socket.emit('waiting-rematch');
      socket.to(code).emit('opponent-wants-rematch');
    }
  });

  socket.on('leave-room', () => {
    leaveCurrentRoom(socket);
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom(socket);
    console.log('Disconnected:', socket.id);
  });

  function leaveCurrentRoom(sock) {
    const code = sock.roomCode;
    if (!code || !rooms[code]) return;

    const room = rooms[code];
    room.players = room.players.filter(p => p !== sock.id);
    delete room.symbols[sock.id];

    if (room.players.length === 0) {
      delete rooms[code];
      console.log(`Room deleted: ${code}`);
    } else {
      room.gameActive = false;
      io.to(code).emit('opponent-disconnected');
    }

    sock.leave(code);
    sock.roomCode = null;
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n  Tic Tac Toe server running!`);
  console.log(`  Open: http://localhost:${PORT}\n`);
});
