import React, { useState, useEffect, useRef } from 'react';
import { sounds } from './utils/audio';
import { multiplayer } from './utils/multiplayer';

import RoomLobby from './components/RoomLobby';
import WaitingRoom from './components/WaitingRoom';
import Navbar from './components/Navbar';
import AuctionPodium from './components/AuctionPodium';
import TeamsTicker from './components/TeamsTicker';
import SquadsModal from './components/SquadsModal';
import PlayingXIAnalyzer from './components/PlayingXIAnalyzer';
import PlayersPoolModal from './components/PlayersPoolModal';
import SoldCelebrationModal from './components/SoldCelebrationModal';
import WarRoomChat from './components/WarRoomChat';

export default function App() {
  const [initialRoomCode, setInitialRoomCode] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const code = urlParams.get('room');
      if (code) return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (window.location.hash) {
        const match = window.location.hash.match(/room[=/]([A-Za-z0-9]+)/);
        if (match) return match[1].toUpperCase().replace(/[^A-Z0-9]/g, '');
      }
    } catch {
      // ignore URL parse error
    }
    return '';
  });

  // Authoritative server room state (null while in lobby)
  const [room, setRoom] = useState(null);
  const [serverConnected, setServerConnected] = useState(multiplayer.isConnected);
  const [transportMode, setTransportMode] = useState(multiplayer.mode);
  const [lobbyError, setLobbyError] = useState('');
  const [actionError, setActionError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Local client UI state
  const [activeTab, setActiveTab] = useState('arena');
  const [selectedSquadTeamId, setSelectedSquadTeamId] = useState(null);
  const [muted, setMuted] = useState(false);
  const [isStriking, setIsStriking] = useState(false);

  // Real-time chat, typing, reactions, watchlist
  const [chatMessages, setChatMessages] = useState([]);
  const [typingUsers, setTypingUsers] = useState([]);
  const [recentReactions, setRecentReactions] = useState([]);
  const [watchlist, setWatchlist] = useState([]);
  const [chatOpen, setChatOpen] = useState(true);
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;

  const clientId = multiplayer.clientId;

  // Derived seat & role from authoritative server state
  const userTeamId = room?.claimedTeams
    ? Object.entries(room.claimedTeams).find(([, seat]) => seat.clientId === clientId)?.[0] || null
    : null;
  const isHost = Boolean(room && room.hostClientId === clientId);
  const isSpectator = Boolean(room && !userTeamId);
  const screen = !room ? 'lobby' : room.status === 'waiting' ? 'waiting' : 'auction';

  // Keep URL query param synced with room code
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (room?.code) {
        if (url.searchParams.get('room') !== room.code) {
          url.searchParams.set('room', room.code);
          window.history.replaceState({}, '', url.toString());
        }
      }
    } catch {
      // ignore
    }
  }, [room?.code]);

  // Subscribe to Socket.IO / P2P authoritative state streams
  useEffect(() => {
    const unsubStatus = multiplayer.subscribeStatus((status) => {
      if (typeof status === 'boolean') {
        setServerConnected(status);
      } else if (status) {
        setServerConnected(Boolean(status.connected));
        if (status.mode) setTransportMode(status.mode);
      }
    });

    const unsubRoom = multiplayer.onRoomState((nextRoom) => {
      setRoom(nextRoom);
      if (Array.isArray(nextRoom.chatMessages)) {
        setChatMessages(nextRoom.chatMessages);
      }
      if (Array.isArray(nextRoom.typingUsers)) {
        setTypingUsers(nextRoom.typingUsers);
      }
      if (nextRoom.watchlists && Array.isArray(nextRoom.watchlists[clientId])) {
        setWatchlist(nextRoom.watchlists[clientId]);
      }
    });

    const unsubChat = multiplayer.onChatMessage((msg) => {
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
      if (!chatOpenRef.current && !msg.isSystem) {
        setUnreadChatCount((c) => c + 1);
      }
    });

    const unsubTyping = multiplayer.onTypingUpdate((list) => {
      setTypingUsers(list);
    });

    const unsubReaction = multiplayer.onReaction((rx) => {
      setRecentReactions((prev) => [...prev.slice(-14), rx]);
      setTimeout(() => {
        setRecentReactions((prev) => prev.filter((item) => item.id !== rx.id));
      }, 6500);
    });

    const unsubWatchlist = multiplayer.onWatchlistSync((list) => {
      setWatchlist(list);
    });

    const unsubEvent = multiplayer.onAuctionEvent((evt) => {
      if (!evt?.type) return;
      if (evt.type === 'bid') {
        sounds.playBidSound();
        setIsStriking(true);
        setTimeout(() => setIsStriking(false), 400);
      } else if (evt.type === 'round_opened' || evt.type === 'auction_started' || evt.type === 'gavel') {
        sounds.playGavelStrike();
        setIsStriking(true);
        setTimeout(() => setIsStriking(false), 420);
      } else if (evt.type === 'warning') {
        sounds.playTimerWarning();
      } else if (evt.type === 'rtm_prompt' || evt.type === 'rtm_counter' || evt.type === 'rtm_final') {
        sounds.playTimerWarning();
      } else if (evt.type === 'sold') {
        sounds.playSoldFanfare();
      } else if (evt.type === 'unsold') {
        sounds.playUnsoldTone();
      }
    });

    return () => {
      unsubStatus();
      unsubRoom();
      unsubChat();
      unsubTyping();
      unsubReaction();
      unsubWatchlist();
      unsubEvent();
    };
  }, [clientId]);

  const showTempActionError = (msg) => {
    setActionError(msg);
    setTimeout(() => {
      setActionError((prev) => (prev === msg ? '' : prev));
    }, 4000);
  };

  // --- Room Actions ---
  const handleCreateRoom = async (opts) => {
    setLobbyError('');
    setIsSubmitting(true);
    const res = await multiplayer.createRoom(opts);
    setIsSubmitting(false);
    if (!res.ok) {
      setLobbyError(res.error || 'Could not create room.');
      return;
    }
    setRoom(res.room);
    setChatMessages(res.room.chatMessages || []);
    setWatchlist(res.room.watchlists?.[clientId] || []);
    setActiveTab('arena');
  };

  const handleJoinRoom = async (opts) => {
    setLobbyError('');
    setIsSubmitting(true);
    const res = await multiplayer.joinRoom(opts);
    setIsSubmitting(false);
    if (!res.ok) {
      setLobbyError(res.error || 'Could not join room.');
      return;
    }
    setRoom(res.room);
    setChatMessages(res.room.chatMessages || []);
    setWatchlist(res.room.watchlists?.[clientId] || []);
    setActiveTab('arena');
  };

  const handleLeaveRoom = () => {
    multiplayer.leaveRoom();
    setRoom(null);
    setChatMessages([]);
    setTypingUsers([]);
    setRecentReactions([]);
    setWatchlist([]);
    setUnreadChatCount(0);
    setLobbyError('');
    setActionError('');
    setInitialRoomCode('');
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('room');
        window.history.replaceState({}, '', url.toString());
      } catch {
        // ignore
      }
    }
  };

  const handleSwitchSeat = async (opts) => {
    const res = await multiplayer.switchSeat(opts);
    if (!res.ok && res.error) showTempActionError(res.error);
  };

  const handleUpdateSettings = async (settings) => {
    const res = await multiplayer.updateSettings(settings);
    if (!res.ok && res.error) showTempActionError(res.error);
  };

  const handleStartAuction = async (opts) => {
    const res = await multiplayer.startAuction(opts);
    if (!res.ok && res.error) showTempActionError(res.error);
  };

  const handleOpenRound = async () => {
    const res = await multiplayer.openRound();
    if (!res.ok && res.error) showTempActionError(res.error);
  };

  const handlePlaceBid = async (jumpAmount = null) => {
    const res = await multiplayer.placeBid(jumpAmount);
    if (!res.ok && res.error) showTempActionError(res.error);
  };

  const handleRtmDecision = async (action, amount) => {
    const res = await multiplayer.submitRtmDecision(action, amount);
    if (!res.ok && res.error) showTempActionError(res.error);
  };

  const handleTogglePause = async () => {
    const res = await multiplayer.togglePause();
    if (!res.ok && res.error) showTempActionError(res.error);
  };

  const handlePassPlayer = async () => {
    const res = await multiplayer.passPlayer();
    if (!res.ok && res.error) showTempActionError(res.error);
  };

  const handleNextPlayer = async () => {
    const res = await multiplayer.nextPlayer();
    if (!res.ok && res.error) showTempActionError(res.error);
  };

  const handleToggleWatchlist = async (playerId) => {
    const res = await multiplayer.toggleWatchlist(playerId);
    if (res.ok && Array.isArray(res.watchlist)) {
      setWatchlist(res.watchlist);
    }
  };

  const handleSendChat = async (text) => {
    await multiplayer.sendChat(text);
  };

  const handleTypingChange = (isTyping) => {
    multiplayer.sendTyping(isTyping);
  };

  const handleSendReaction = (emoji) => {
    multiplayer.sendReaction(emoji);
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    sounds.setMuted(nextMuted);
  };

  const handleToggleChat = () => {
    setChatOpen((prev) => {
      const next = !prev;
      if (next) setUnreadChatCount(0);
      return next;
    });
  };

  // SCREEN 1: LOBBY
  if (screen === 'lobby') {
    return (
      <RoomLobby
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        initialRoomCode={initialRoomCode}
        serverConnected={serverConnected}
        transportMode={transportMode}
        errorMessage={lobbyError}
        isSubmitting={isSubmitting}
      />
    );
  }

  // SCREEN 2: WAITING ROOM
  if (screen === 'waiting') {
    return (
      <WaitingRoom
        room={room}
        userTeamId={userTeamId}
        isSpectator={isSpectator}
        isHost={isHost}
        currentClientId={clientId}
        serverConnected={serverConnected}
        transportMode={transportMode}
        chatMessages={chatMessages}
        typingUsers={typingUsers}
        recentReactions={recentReactions}
        onSendMessage={handleSendChat}
        onTypingChange={handleTypingChange}
        onSendReaction={handleSendReaction}
        onSwitchSeat={handleSwitchSeat}
        onUpdateSettings={handleUpdateSettings}
        onStartAuction={handleStartAuction}
        onLeaveRoom={handleLeaveRoom}
        actionError={actionError}
      />
    );
  }

  // SCREEN 3: LIVE AUCTION ARENA
  const teams = room.teams || [];
  const pool = room.pool || [];
  const currentIndex = room.currentIndex || 0;
  const currentPlayer = pool[currentIndex] || null;
  const userTeam = userTeamId ? teams.find((t) => t.id === userTeamId) || null : null;

  const upcomingPlayers = pool.filter((p, idx) => idx >= currentIndex && !p.sold && !p.unsold);
  const soldPlayers = pool.filter((p) => p.sold);
  const unsoldPlayers = pool.filter((p) => p.unsold);
  const upcomingWatchlistPlayers = pool.filter(
    (p, idx) => idx > currentIndex && !p.sold && !p.unsold && watchlist.includes(p.id)
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between selection:bg-amber-500 selection:text-black">
      <Navbar
        roomCode={room.code}
        room={room}
        userTeam={userTeam}
        isSpectator={isSpectator}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        muted={muted}
        onToggleMute={handleToggleMute}
        onLeaveRoom={handleLeaveRoom}
        chatOpen={chatOpen}
        onToggleChat={handleToggleChat}
        unreadChatCount={unreadChatCount}
      />

      {/* Main Workspace: Arena / Tabs + Docked Live War Room Chat */}
      <main className="max-w-[1440px] mx-auto w-full p-3 sm:p-5 flex-1">
        <div className={`grid grid-cols-1 gap-5 ${chatOpen ? 'lg:grid-cols-12' : ''}`}>
          <div className={chatOpen ? 'lg:col-span-9' : 'w-full'}>
            {activeTab === 'arena' && (
              <AuctionPodium
                player={currentPlayer}
                teams={teams}
                currentPrice={room.currentPrice}
                highestBidder={room.highestBidder}
                userTeam={userTeam}
                isSpectator={isSpectator}
                timer={room.timer}
                maxTimer={room.maxTimer}
                roundState={room.roundState}
                rtmState={room.rtmState}
                rtmEnabled={room.rtmEnabled}
                onStartRound={handleOpenRound}
                isHost={isHost}
                isPaused={room.isPaused}
                isStriking={isStriking}
                callOutText={room.callOutText}
                bidHistory={room.bidHistory || []}
                onPlaceBid={handlePlaceBid}
                onRtmDecision={handleRtmDecision}
                onTogglePause={handleTogglePause}
                onPassPlayer={handlePassPlayer}
                watchlist={watchlist}
                onToggleWatchlist={handleToggleWatchlist}
                upcomingWatchlistPlayers={upcomingWatchlistPlayers}
                bidError={actionError}
              />
            )}

            {activeTab === 'pool' && (
              <PlayersPoolModal
                upcomingPlayers={upcomingPlayers}
                soldPlayers={soldPlayers}
                unsoldPlayers={unsoldPlayers}
                watchlist={watchlist}
                onToggleWatchlist={handleToggleWatchlist}
                onClose={() => setActiveTab('arena')}
              />
            )}

            {activeTab === 'squads' && (
              <SquadsModal
                teams={teams}
                userTeamId={userTeamId}
                initialTeamId={selectedSquadTeamId || userTeamId || teams[0]?.id}
                rtmEnabled={room.rtmEnabled}
                onClose={() => setActiveTab('arena')}
              />
            )}

            {activeTab === 'xi' && (
              <PlayingXIAnalyzer
                teams={teams}
                userTeam={userTeam}
                onClose={() => setActiveTab('arena')}
              />
            )}
          </div>

          {/* Live War Room Chat Panel */}
          {chatOpen && (
            <aside className="lg:col-span-3">
              <WarRoomChat
                title="Live War Room"
                messages={chatMessages}
                typingUsers={typingUsers}
                recentReactions={recentReactions}
                currentClientId={clientId}
                onSendMessage={handleSendChat}
                onTypingChange={handleTypingChange}
                onSendReaction={handleSendReaction}
                onClose={() => setChatOpen(false)}
              />
            </aside>
          )}
        </div>
      </main>

      <TeamsTicker
        teams={teams}
        highestBidder={room.highestBidder}
        userTeamId={userTeamId}
        rtmEnabled={room.rtmEnabled}
        onSelectTeam={(teamId) => {
          setSelectedSquadTeamId(teamId);
          setActiveTab('squads');
        }}
      />

      {/* Sold / Unsold / RTM Resolution Celebration */}
      {room.soldCelebration && (
        <SoldCelebrationModal
          player={room.soldCelebration.player}
          winningTeam={room.soldCelebration.winningTeam}
          soldPrice={room.soldCelebration.soldPrice}
          wasSold={room.soldCelebration.wasSold}
          resolutionType={room.soldCelebration.resolutionType}
          isHost={isHost}
          onClose={handleNextPlayer}
        />
      )}
    </div>
  );
}
