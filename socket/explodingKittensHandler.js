const uuidv4 = () => Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);

// In-memory state for games
const rooms = {}; // roomId -> gameState
const queue = []; // socketIds waiting for a quick match

const CARD_TYPES = {
  EXPLODING_KITTEN: 'EXPLODING_KITTEN',
  DEFUSE: 'DEFUSE',
  ATTACK: 'ATTACK',
  SKIP: 'SKIP',
  FAVOR: 'FAVOR',
  NOPE: 'NOPE',
  SHUFFLE: 'SHUFFLE',
  SEE_THE_FUTURE: 'SEE_THE_FUTURE',
  NORMAL_CAT: 'NORMAL_CAT', // Used as dummy cards
  MIRROR: 'MIRROR',
  DESPAIR: 'DESPAIR',
  ALTER_THE_FUTURE: 'ALTER_THE_FUTURE'
};

// Helper: generate a new deck
function generateDeck(mode = 'standard') {
  const deck = [];
  // Standard 2 player setup:
  for (let i = 0; i < 4; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.ATTACK });
  for (let i = 0; i < 4; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.SKIP });
  for (let i = 0; i < 4; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.FAVOR });
  for (let i = 0; i < 4; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.NOPE });
  for (let i = 0; i < 4; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.SHUFFLE });
  for (let i = 0; i < 4; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.SEE_THE_FUTURE });
  for (let i = 0; i < 15; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.NORMAL_CAT });

  if (mode === 'expansion') {
    for (let i = 0; i < 2; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.MIRROR });
    for (let i = 0; i < 2; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.DESPAIR });
    for (let i = 0; i < 3; i++) deck.push({ id: uuidv4(), type: CARD_TYPES.ALTER_THE_FUTURE });
  }

  return shuffleArray(deck);
}

function shuffleArray(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function initGameState(roomId, player1, player2, mode = 'standard') {
  let deck = generateDeck(mode);
  
  // Deal 7 cards to each
  const p1Hand = deck.splice(0, 7);
  const p2Hand = deck.splice(0, 7);

  // Give each 1 Defuse
  p1Hand.push({ id: uuidv4(), type: CARD_TYPES.DEFUSE });
  p2Hand.push({ id: uuidv4(), type: CARD_TYPES.DEFUSE });

  // Add 1 Exploding Kitten and 2 Defuse to deck
  deck.push({ id: uuidv4(), type: CARD_TYPES.EXPLODING_KITTEN });
  deck.push({ id: uuidv4(), type: CARD_TYPES.DEFUSE });
  deck.push({ id: uuidv4(), type: CARD_TYPES.DEFUSE });

  deck = shuffleArray(deck);

  return {
    roomId,
    state: 'PLAYING', // PLAYING, CHALLENGE_NOPE, ACTION_STEAL, DEFUSING, GAME_OVER
    mode: mode,
    deck,
    discardPile: [],
    players: {
      [player1.socketId]: { ...player1, hand: p1Hand },
      [player2.socketId]: { ...player2, hand: p2Hand }
    },
    playerIds: [player1.socketId, player2.socketId],
    turnIndex: 0, // 0 for player1, 1 for player2
    turnsRemaining: 1, // Number of turns current player has to take
    timer: 45,
    pendingAction: null // Used for nope window or defuse placement
  };
}

function emitGameState(io, roomId) {
  const room = rooms[roomId];
  if (!room) return;

  // Mask deck and opponent's hand for each player
  room.playerIds.forEach(pid => {
    let opponentId = room.playerIds.find(id => id !== pid);
    if (!opponentId) opponentId = room.playerIds[0] === pid ? room.playerIds[1] : room.playerIds[0];
    
    const opponent = room.players[opponentId] || {};
    
    const maskedState = {
      roomId: room.roomId,
      state: room.state,
      turnId: room.playerIds[room.turnIndex],
      turnsRemaining: room.turnsRemaining,
      timer: room.timer,
      deckCount: room.deck.length,
      discardPile: room.discardPile,
      pendingAction: room.pendingAction,
      me: {
        id: room.players[pid]?.id,
        socketId: pid,
        name: room.players[pid]?.name,
        avatar: room.players[pid]?.avatar,
        hand: room.players[pid]?.hand,
        despairTurns: room.players[pid]?.despairTurns || 0
      },
      opponent: {
        id: opponent.id,
        socketId: opponentId,
        name: opponent.name,
        avatar: opponent.avatar,
        handCount: opponent.hand ? opponent.hand.length : 0
      }
    };
    io.to(pid).emit('ek:game_state', maskedState);
  });
}

function nextTurn(room) {
  room.turnsRemaining--;
  if (room.turnsRemaining <= 0) {
    const oldPlayerId = room.playerIds[room.turnIndex];
    if (room.players[oldPlayerId]) room.players[oldPlayerId].despairTurns = 0;
    
    room.turnIndex = (room.turnIndex + 1) % 2;
    room.turnsRemaining = 1;
  }
  room.timer = 45;
}

function handleDisconnect(io, socket) {
  // Find room user was in
  for (const roomId in rooms) {
    const room = rooms[roomId];
    if (room.playerIds.includes(socket.id)) {
      room.disconnectTimeouts = room.disconnectTimeouts || {};
      room.disconnectTimeouts[socket.id] = setTimeout(() => {
        if (rooms[roomId]) {
          rooms[roomId].state = 'GAME_OVER';
          io.to(roomId).emit('ek:game_over', { reason: 'disconnect', winner: rooms[roomId].playerIds.find(id => id !== socket.id) });
          delete rooms[roomId];
        }
      }, 30000); // 30 seconds to reconnect
      break;
    }
  }

  // Remove from queue
  const qIdx = queue.findIndex(p => p.socketId === socket.id);
  if (qIdx > -1) queue.splice(qIdx, 1);
}

function executeAction(io, targetRoom, sourceId, cardType) {
  const p = targetRoom.players[sourceId];
  if (!p) return;
  
  if (cardType === CARD_TYPES.ATTACK) {
    const oldPlayerId = targetRoom.playerIds[targetRoom.turnIndex];
    if (targetRoom.players[oldPlayerId]) targetRoom.players[oldPlayerId].despairTurns = 0;

    targetRoom.turnsRemaining = 0;
    targetRoom.turnIndex = (targetRoom.turnIndex + 1) % 2;
    targetRoom.turnsRemaining += 2;
  } else if (cardType === CARD_TYPES.MIRROR) {
    const oldPlayerId = targetRoom.playerIds[targetRoom.turnIndex];
    if (targetRoom.players[oldPlayerId]) targetRoom.players[oldPlayerId].despairTurns = 0;

    const remaining = targetRoom.turnsRemaining;
    targetRoom.turnsRemaining = 0;
    targetRoom.turnIndex = (targetRoom.turnIndex + 1) % 2;
    targetRoom.turnsRemaining = remaining > 1 ? remaining : 1;
  } else if (cardType === CARD_TYPES.SKIP) {
    nextTurn(targetRoom);
  } else if (cardType === CARD_TYPES.SHUFFLE) {
    targetRoom.deck = shuffleArray(targetRoom.deck);
    io.to(targetRoom.roomId).emit('ek:shuffled');
  } else if (cardType === CARD_TYPES.SEE_THE_FUTURE || cardType === CARD_TYPES.ALTER_THE_FUTURE) {
    const top3 = targetRoom.deck.slice(0, 3);
    const s = io.sockets.sockets.get(sourceId);
    if (s) {
      if (cardType === CARD_TYPES.ALTER_THE_FUTURE) {
        targetRoom.state = 'ACTION_ALTER_FUTURE';
        s.emit('ek:alter_future', top3);
      } else {
        s.emit('ek:see_future', top3);
      }
    }
  } else if (cardType === CARD_TYPES.DESPAIR) {
    const oppId = targetRoom.playerIds.find(id => id !== sourceId);
    const opp = targetRoom.players[oppId];
    if (opp) {
      opp.despairTurns = 1;
    }
  } else if (cardType === CARD_TYPES.FAVOR || cardType === '2_CATS') {
    const oppId = targetRoom.playerIds.find(id => id !== sourceId);
    const opp = targetRoom.players[oppId];
    if (opp && opp.hand.length > 0) {
      targetRoom.state = 'ACTION_STEAL';
      targetRoom.pendingAction = {
        type: cardType,
        sourceId: sourceId,
        targetId: oppId
      };
    }
  } else if (cardType === '3_CATS') {
    const oppId = targetRoom.playerIds.find(id => id !== sourceId);
    targetRoom.state = 'ACTION_3_CATS';
    targetRoom.pendingAction = {
      type: cardType,
      sourceId: sourceId,
      targetId: oppId
    };
  }
}

module.exports = function(io, socket) {
  
  socket.on('ek:join_queue', (playerData) => {
    const player = { socketId: socket.id, ...playerData };
    
    // Check if player is already in an active room to RECONNECT them
    for (const roomId in rooms) {
      const room = rooms[roomId];
      const p1Id = room.playerIds[0];
      const p2Id = room.playerIds[1];
      const p1 = room.players[p1Id];
      const p2 = room.players[p2Id];

      if ((p1 && p1.id === playerData.id) || (p2 && p2.id === playerData.id)) {
        if (room.state === 'GAME_OVER') {
          // If the game is over, clean it up and let them join a new queue
          delete rooms[roomId];
          continue;
        }

        let oldSocketId = null;
        if (p1 && p1.id === playerData.id && p1Id === socket.id) oldSocketId = p1Id;
        else if (p2 && p2.id === playerData.id && p2Id === socket.id) oldSocketId = p2Id;
        else if (p1 && p1.id === playerData.id) oldSocketId = p1Id;
        else oldSocketId = p2Id;
        
        if (oldSocketId !== socket.id) {
          socket.join(roomId);
          room.players[socket.id] = { ...room.players[oldSocketId], socketId: socket.id };
          delete room.players[oldSocketId];
          
          room.playerIds[0] = room.playerIds[0] === oldSocketId ? socket.id : room.playerIds[0];
          room.playerIds[1] = room.playerIds[1] === oldSocketId ? socket.id : room.playerIds[1];

          if (room.disconnectTimeouts && room.disconnectTimeouts[oldSocketId]) {
            clearTimeout(room.disconnectTimeouts[oldSocketId]);
            delete room.disconnectTimeouts[oldSocketId];
          }
        } else {
          socket.join(roomId);
        }
        
        socket.emit('ek:match_found', { roomId });
        emitGameState(io, roomId);
        return;
      }
    }
    
    // Prevent double-join from same socket (e.g. React StrictMode)
    const existingIdx = queue.findIndex(p => p.socketId === socket.id);
    if (existingIdx > -1) {
      socket.emit('ek:waiting_in_queue');
      return; // Already in queue
    }
    
    // Simple quick match
    if (queue.length > 0) {
      const opponent = queue.shift();
      const roomId = `room_${uuidv4()}`;
      socket.join(roomId);
      const opponentSocket = io.sockets.sockets.get(opponent.socketId);
      if (opponentSocket) opponentSocket.join(roomId);

      rooms[roomId] = initGameState(roomId, opponent, player);
      
      io.to(roomId).emit('ek:match_found', { roomId });
      emitGameState(io, roomId);
    } else {
      queue.push(player);
      socket.emit('ek:waiting_in_queue');
    }
  });

  socket.on('ek:leave_queue', () => {
    const qIdx = queue.findIndex(p => p.socketId === socket.id);
    if (qIdx > -1) queue.splice(qIdx, 1);
  });

  socket.on('ek:play_cards', ({ roomId, cardIds, targetId }) => {
    const room = rooms[roomId];
    if (!room || room.state !== 'PLAYING') return;

    const currentTurnSocketId = room.playerIds[room.turnIndex];
    const player = room.players[socket.id];
    
    // Validate all cards
    const cardsToPlay = [];
    for (const cid of cardIds) {
       const cardIndex = player.hand.findIndex(c => c.id === cid);
       if (cardIndex === -1) return; // Invalid, card not in hand
       cardsToPlay.push({ index: cardIndex, card: player.hand[cardIndex] });
    }

    if (cardsToPlay.length === 0) return;

    if (cardsToPlay.length === 1) {
       // Single play logic
       const { index, card } = cardsToPlay[0];
       if (card.type === CARD_TYPES.NOPE) return;
       if (socket.id !== currentTurnSocketId) return;

       player.hand.splice(index, 1);
       room.discardPile.push(card);
       io.to(roomId).emit('ek:card_played', { socketId: socket.id, card });

       const actionCards = [CARD_TYPES.ATTACK, CARD_TYPES.SKIP, CARD_TYPES.SHUFFLE, CARD_TYPES.SEE_THE_FUTURE, CARD_TYPES.FAVOR, CARD_TYPES.ALTER_THE_FUTURE, CARD_TYPES.DESPAIR, CARD_TYPES.MIRROR];
       if (actionCards.includes(card.type)) {
         const opponentId = room.playerIds.find(id => id !== socket.id);
         const opponent = room.players[opponentId];
         const hasNope = opponent.hand.some(c => c.type === CARD_TYPES.NOPE);
         if (hasNope) {
           room.state = 'CHALLENGE_NOPE';
           room.pendingAction = {
             type: card.type,
             sourceId: socket.id,
             targetId: opponentId
           };
           io.to(roomId).emit('ek:nope_challenge', {
             actionType: card.type,
             targetId: opponentId,
             expireAt: Date.now() + 5000
           });
           
           room.nopeTimeout = setTimeout(() => {
             const currentRoom = rooms[roomId];
             if (currentRoom && currentRoom.state === 'CHALLENGE_NOPE') {
                currentRoom.state = 'PLAYING';
                currentRoom.pendingAction = null;
                executeAction(io, currentRoom, socket.id, card.type);
                emitGameState(io, roomId);
             }
           }, 5000);
           
           emitGameState(io, roomId);
           return;
         }
       }

       executeAction(io, room, socket.id, card.type);
    } else if (cardsToPlay.length === 2 || cardsToPlay.length === 3) {
       // Combo play logic
       if (socket.id !== currentTurnSocketId) return;
       
       const isAllNormalCats = cardsToPlay.every(c => c.card.type === CARD_TYPES.NORMAL_CAT);
       
       if (isAllNormalCats) {
          const indices = cardsToPlay.map(c => c.index).sort((a, b) => b - a);
          indices.forEach(idx => player.hand.splice(idx, 1));
          
          cardsToPlay.forEach(c => {
            room.discardPile.push(c.card);
            io.to(roomId).emit('ek:card_played', { socketId: socket.id, card: c.card });
          });
           
          const opponentId = room.playerIds.find(id => id !== socket.id);
          const opponent = room.players[opponentId];
          const hasNope = opponent.hand.some(c => c.type === CARD_TYPES.NOPE);
          
          const comboType = cardsToPlay.length === 2 ? '2_CATS' : '3_CATS';
          
          if (hasNope) {
            room.state = 'CHALLENGE_NOPE';
            room.pendingAction = {
              type: comboType,
              sourceId: socket.id,
              targetId: opponentId
            };
            io.to(roomId).emit('ek:nope_challenge', {
              actionType: comboType,
              targetId: opponentId,
              expireAt: Date.now() + 5000
            });
            
            room.nopeTimeout = setTimeout(() => {
              const currentRoom = rooms[roomId];
              if (currentRoom && currentRoom.state === 'CHALLENGE_NOPE') {
                 currentRoom.state = 'PLAYING';
                 currentRoom.pendingAction = null;
                 executeAction(io, currentRoom, socket.id, comboType);
                 emitGameState(io, roomId);
              }
            }, 5000);
            
            emitGameState(io, roomId);
            return;
          }
          
          executeAction(io, room, socket.id, comboType);
       }
    }
    
    emitGameState(io, roomId);
  });

  socket.on('ek:play_nope', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room || room.state !== 'CHALLENGE_NOPE') return;
    
    const player = room.players[socket.id];
    if (!player) return;

    const nopeIndex = player.hand.findIndex(c => c.type === CARD_TYPES.NOPE);
    if (nopeIndex === -1) return; // Should not happen
    
    // Discard NOPE
    const nopeCard = player.hand.splice(nopeIndex, 1)[0];
    room.discardPile.push(nopeCard);
    io.to(roomId).emit('ek:card_played', { socketId: socket.id, card: nopeCard });
    
    // Cancel the pending action and resume PLAYING
    clearTimeout(room.nopeTimeout);
    room.pendingAction = null;
    room.state = 'PLAYING';
    
    emitGameState(io, roomId);
  });

  socket.on('ek:skip_nope', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room || room.state !== 'CHALLENGE_NOPE') return;
    if (!room.pendingAction || socket.id !== room.pendingAction.targetId) return;
    
    clearTimeout(room.nopeTimeout);
    room.state = 'PLAYING';
    
    const actionType = room.pendingAction.type;
    const sourceId = room.pendingAction.sourceId;
    room.pendingAction = null;
    
    executeAction(io, room, sourceId, actionType);
    
    emitGameState(io, roomId);
  });
  
  socket.on('ek:execute_steal', ({ roomId, targetId, cardIndex }) => {
    const room = rooms[roomId];
    if (!room || room.state !== 'ACTION_STEAL') return;
    
    const player = room.players[socket.id];
    if (!player) return;
    
    if (room.pendingAction?.sourceId !== socket.id || room.pendingAction?.targetId !== targetId) return;
    
    const targetPlayer = room.players[targetId];
    if (!targetPlayer) return;
    
    if (cardIndex >= 0 && cardIndex < targetPlayer.hand.length) {
      const stolenCard = targetPlayer.hand.splice(cardIndex, 1)[0];
      player.hand.push(stolenCard);
    }
    
    room.pendingAction = null;
    room.state = 'PLAYING';
    emitGameState(io, roomId);
  });

  socket.on('ek:demand_card', ({ roomId, type }) => {
    const room = rooms[roomId];
    if (!room || room.state !== 'ACTION_3_CATS') return;
    
    const player = room.players[socket.id];
    if (!player) return;
    
    if (room.pendingAction?.sourceId !== socket.id) return;
    
    const targetId = room.pendingAction.targetId;
    const targetPlayer = room.players[targetId];
    if (!targetPlayer) return;
    
    // Check if target has the demanded card type
    const cardIndex = targetPlayer.hand.findIndex(c => c.type === type);
    
    if (cardIndex >= 0) {
      // Steal it
      const stolenCard = targetPlayer.hand.splice(cardIndex, 1)[0];
      player.hand.push(stolenCard);
      // Emit success to both
      io.to(roomId).emit('ek:demand_result', { success: true, type, sourceId: socket.id, targetId });
    } else {
      // Failed to steal
      io.to(roomId).emit('ek:demand_result', { success: false, type, sourceId: socket.id, targetId });
    }
    
    room.pendingAction = null;
    room.state = 'PLAYING';
    emitGameState(io, roomId);
  });

  socket.on('ek:draw_card', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room || room.state !== 'PLAYING') return;

    const currentTurnSocketId = room.playerIds[room.turnIndex];
    if (socket.id !== currentTurnSocketId) return;

    if (room.deck.length === 0) return;

    const drawnCard = room.deck.shift();
    io.to(roomId).emit('ek:player_drew', { socketId: socket.id });

    if (drawnCard.type === CARD_TYPES.EXPLODING_KITTEN) {
      const player = room.players[socket.id];
      if (player.despairTurns > 0) {
        room.state = 'GAME_OVER';
        player.despairTurns = 0;
        io.to(roomId).emit('ek:game_over', { winner: room.playerIds.find(id => id !== socket.id), reason: 'despair_explosion' });
        return;
      }
      
      const defuseIdx = player.hand.findIndex(c => c.type === CARD_TYPES.DEFUSE);
      
      if (defuseIdx > -1) {
        // Has Defuse
        room.state = 'DEFUSING';
        room.pendingAction = { type: 'DEFUSE', kittenCard: drawnCard, defuseIdx };
        io.to(roomId).emit('ek:explode_warning', { socketId: socket.id });
        socket.emit('ek:need_defuse_placement');
      } else {
        // Boom
        room.state = 'GAME_OVER';
        io.to(roomId).emit('ek:game_over', { 
          reason: 'exploded', 
          loser: socket.id, 
          winner: room.playerIds.find(id => id !== socket.id) 
        });
      }
    } else {
      // Normal draw
      room.players[socket.id].hand.push(drawnCard);
      nextTurn(room);
    }

    emitGameState(io, roomId);
  });

  socket.on('ek:place_defuse', ({ roomId, index }) => {
    const room = rooms[roomId];
    if (!room || room.state !== 'DEFUSING') return;
    if (socket.id !== room.playerIds[room.turnIndex]) return;

    const player = room.players[socket.id];
    const { defuseIdx, kittenCard } = room.pendingAction;
    
    // Discard defuse
    const defuseCard = player.hand.splice(defuseIdx, 1)[0];
    room.discardPile.push(defuseCard);

    // Place kitten back
    let targetIdx = parseInt(index) || 0;
    if (targetIdx < 0) targetIdx = 0;
    if (targetIdx > room.deck.length) targetIdx = room.deck.length;

    room.deck.splice(targetIdx, 0, kittenCard);
    
    io.to(roomId).emit('ek:defused', { socketId: socket.id });

    // End turn after defusing
    room.state = 'PLAYING';
    room.pendingAction = null;
    nextTurn(room);

    emitGameState(io, roomId);
  });

  socket.on('ek:surrender', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room || room.state !== 'PLAYING') return;

    room.state = 'GAME_OVER';
    io.to(roomId).emit('ek:game_over', { 
      reason: 'surrender', 
      loser: socket.id, 
      winner: room.playerIds.find(id => id !== socket.id) 
    });
  });

  socket.on('ek:reset_game', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;

    const p1 = room.players[room.playerIds[0]];
    const p2 = room.players[room.playerIds[1]];

    rooms[roomId] = initGameState(roomId, { ...p1 }, { ...p2 }, room.mode);
    emitGameState(io, roomId);
  });

  socket.on('ek:propose_expansion', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;
    const opponentId = room.playerIds.find(id => id !== socket.id);
    io.to(opponentId).emit('ek:expansion_proposed');
  });

  socket.on('ek:accept_expansion', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;
    
    const p1 = room.players[room.playerIds[0]];
    const p2 = room.players[room.playerIds[1]];

    rooms[roomId] = initGameState(roomId, { socketId: p1.socketId, name: p1.name }, { socketId: p2.socketId, name: p2.name }, 'expansion');
    emitGameState(io, roomId);
  });

  socket.on('ek:reject_expansion', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;
    const opponentId = room.playerIds.find(id => id !== socket.id);
    io.to(opponentId).emit('ek:expansion_rejected');
  });

  socket.on('ek:submit_alter_future', ({ roomId, rearrangedCards }) => {
    const room = rooms[roomId];
    if (!room || room.state !== 'ACTION_ALTER_FUTURE') return;
    const player = room.players[socket.id];
    if (!player) return;

    const count = rearrangedCards.length;
    room.deck.splice(0, count);
    room.deck.unshift(...rearrangedCards);

    room.state = 'PLAYING';
    emitGameState(io, roomId);
  });

  socket.on('disconnect', () => {
    handleDisconnect(io, socket);
  });
};
