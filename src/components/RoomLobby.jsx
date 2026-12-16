import React, { useState, useEffect } from 'react';
import { TEAMS } from '../data/teams';
import { formatMoney } from '../utils/rules';
import { multiplayer } from '../utils/multiplayer';
import {
  Trophy,
  Shield,
  Users,
  Settings,
  CheckCircle2,
  PlusCircle,
  LogIn,
  Globe,
  Lock,
  RotateCcw,
  Eye,
  Bot,
  Sparkles,
  AlertCircle,
  RefreshCw
} from 'lucide-react';

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let res = '';
  for (let i = 0; i < 6; i++) {
    res += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return res;
}

function TeamLogoBox({ team, size = 'md' }) {
  const [failed, setFailed] = useState(false);
  const dims =
    size === 'lg'
      ? 'w-14 h-14 rounded-2xl text-lg p-2'
      : size === 'sm'
      ? 'w-7 h-7 rounded-lg text-[10px] p-1'
      : 'w-11 h-11 rounded-xl text-xs p-1.5';

  return (
    <div
      className={`${dims} flex items-center justify-center font-black shadow-md shrink-0`}
      style={{ backgroundColor: team.primaryColor, color: team.textColor }}
    >
      {team.logo && !failed ? (
        <img
          src={team.logo}
          alt={team.shortName}
          referrerPolicy="no-referrer"
          className="w-full h-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{team.shortName}</span>
      )}
    </div>
  );
}

export default function RoomLobby({
  onCreateRoom,
  onJoinRoom,
  initialRoomCode = '',
  serverConnected = false,
  transportMode = 'checking',
  errorMessage = '',
  isSubmitting = false
}) {
  const [tab, setTab] = useState(initialRoomCode ? 'join' : 'create');
  const [selectedTeamId, setSelectedTeamId] = useState(initialRoomCode ? 'MI' : 'CSK');
  const [ownerName, setOwnerName] = useState(() => (initialRoomCode ? '' : 'Host'));
  const [roomCode, setRoomCode] = useState(() => generateRoomCode());
  const [joinCode, setJoinCode] = useState(initialRoomCode || '');
  const [visibility, setVisibility] = useState('public');
  const [startingPurse, setStartingPurse] = useState(120.0);
  const [bidTimer, setBidTimer] = useState(10);
  const [gameMode, setGameMode] = useState('mega'); // 'mega' | 'mini' | 'legends'
  const [fillBots, setFillBots] = useState(false);
  const [rtmEnabled, setRtmEnabled] = useState(true);
  const [joinAsSpectator, setJoinAsSpectator] = useState(false);

  // Live server-backed public rooms & join room preview
  const [publicRooms, setPublicRooms] = useState([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [roomPreview, setRoomPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewChecked, setPreviewChecked] = useState(false);

  useEffect(() => {
    const unsub = multiplayer.subscribeLobby((rooms) => {
      setPublicRooms(rooms);
      setLoadingRooms(false);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (initialRoomCode) {
      setJoinCode(initialRoomCode);
      setTab('join');
      if (ownerName === 'Host') setOwnerName('');
    }
  }, [initialRoomCode]);

  // Live lookup of target room code from authoritative server
  useEffect(() => {
    const clean = joinCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 4) {
      setRoomPreview(null);
      setPreviewChecked(false);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    const timer = setTimeout(async () => {
      const preview = await multiplayer.fetchRoomPreview(clean);
      if (cancelled) return;
      setRoomPreview(preview);
      setPreviewChecked(true);
      setPreviewLoading(false);

      if (preview?.claimedTeams) {
        if (preview.claimedTeams[selectedTeamId]) {
          const open = TEAMS.find((t) => !preview.claimedTeams[t.id]);
          if (open) setSelectedTeamId(open.id);
        }
        if (preview.status === 'auction') {
          setJoinAsSpectator(true);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [joinCode]);

  const activeTeam = TEAMS.find((t) => t.id === selectedTeamId) || TEAMS[0];

  const handleCreate = () => {
    onCreateRoom({
      code: roomCode.toUpperCase().replace(/[^A-Z0-9]/g, '') || generateRoomCode(),
      teamId: selectedTeamId,
      ownerName: ownerName.trim() || 'Host',
      visibility,
      startingPurse,
      bidTimer,
      gameMode,
      fillBots,
      rtmEnabled
    });
  };

  const handleJoin = (targetCode, forceSpectator = false) => {
    const code = (targetCode || joinCode).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return;

    const fallbackName = `Player_${Math.floor(100 + Math.random() * 900)}`;
    const finalName = ownerName.trim() || fallbackName;
    const asSpectator = forceSpectator || joinAsSpectator;

    let finalTeamId = selectedTeamId;
    if (!asSpectator && roomPreview?.code === code && roomPreview?.claimedTeams?.[finalTeamId]) {
      const open = TEAMS.find((t) => !roomPreview.claimedTeams[t.id]);
      if (open) finalTeamId = open.id;
    }

    onJoinRoom({
      code,
      teamId: asSpectator ? null : finalTeamId,
      ownerName: finalName,
      asSpectator
    });
  };

  const refreshPublicRooms = async () => {
    setLoadingRooms(true);
    try {
      const rooms = await multiplayer.fetchPublicRooms();
      setPublicRooms(rooms || []);
    } catch {
      // ignore
    } finally {
      setLoadingRooms(false);
    }
  };

  const statusText =
    transportMode === 'p2p'
      ? 'Direct P2P Relay Ready'
      : transportMode === 'socketio'
      ? serverConnected
        ? 'Live Server Connected'
        : 'Reconnecting to Server...'
      : 'Connecting...';
  const statusPositive = transportMode === 'p2p' || serverConnected;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between relative overflow-hidden">
      <div className="absolute top-0 left-1/4 w-96 h-96 bg-amber-500/10 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-blue-600/10 rounded-full blur-[140px] pointer-events-none" />

      {/* Top Header */}
      <header className="px-6 py-6 text-center border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md relative z-10">
        <div className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-400 mb-2">
          <Trophy className="w-4 h-4 text-amber-400" />
          <span className="text-amber-400 font-bold">IPL Multiplayer Auction Simulator</span>
          <span aria-hidden="true">·</span>
          <span className={statusPositive ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
            {statusText}
          </span>
        </div>

        <h1 className="text-4xl sm:text-5xl font-black tracking-tight text-white [text-wrap:balance]">
          Sports <span className="text-amber-400">Auction</span>
        </h1>
        <p className="text-sm text-slate-400 mt-1.5 max-w-xl mx-auto">
          Create or join real-time IPL auction rooms with jump bids, 2-step Right-to-Match counter-hikes, target watchlists, and live war room chat.
        </p>

        {/* Segmented Mode Tabs */}
        <div className="mt-5 inline-flex items-center gap-1.5 p-1.5 rounded-2xl bg-slate-900 border border-slate-800">
          <button
            type="button"
            onClick={() => {
              setTab('create');
              if (!ownerName || ownerName.startsWith('Player_')) setOwnerName('Host');
            }}
            className={`px-4 sm:px-5 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              tab === 'create'
                ? 'bg-amber-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <PlusCircle className="w-4 h-4" />
            <span>Create Room</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('join');
              if (ownerName === 'Host') setOwnerName('');
            }}
            className={`px-4 sm:px-5 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              tab === 'join'
                ? 'bg-amber-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <LogIn className="w-4 h-4" />
            <span>Join with Code</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('browse')}
            className={`px-4 sm:px-5 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              tab === 'browse'
                ? 'bg-amber-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Globe className="w-4 h-4" />
            <span>Public Rooms ({publicRooms.length})</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto w-full p-4 sm:p-8 flex-1 flex flex-col justify-center relative z-10">
        {errorMessage && (
          <div className="mb-5 p-3.5 rounded-2xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-2.5 max-w-3xl mx-auto w-full">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* TAB 1: CREATE ROOM */}
        {tab === 'create' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left: Franchise Picker (7 cols) */}
            <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-3xl p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-lg font-extrabold text-white flex items-center gap-2">
                      <Shield className="w-5 h-5 text-amber-400" />
                      <span>Select Your Franchise</span>
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {gameMode === 'mini'
                        ? 'IPL 2026 Mini Auction purses and retained counts shown below'
                        : 'Pick which of the 10 IPL franchises you will manage as Host'}
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-slate-400 tabular-nums">10 IPL Teams</span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {TEAMS.map((team) => {
                    const isSelected = team.id === selectedTeamId;
                    return (
                      <button
                        key={team.id}
                        type="button"
                        onClick={() => setSelectedTeamId(team.id)}
                        className={`relative p-3 rounded-2xl border text-center transition-all flex flex-col items-center gap-1.5 ${
                          isSelected
                            ? 'border-amber-400 bg-slate-800/90 shadow-[0_0_20px_rgba(250,204,21,0.2)]'
                            : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                        }`}
                      >
                        <TeamLogoBox team={team} />
                        <span className="text-xs font-extrabold text-white">{team.shortName}</span>
                        {gameMode === 'mini' && (
                          <span className="text-[10px] font-bold text-amber-400 tabular-nums">
                            {formatMoney(team.mini2026Purse)} · {team.mini2026Retained}R
                          </span>
                        )}
                        {isSelected && (
                          <div className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center shadow">
                            <CheckCircle2 className="w-3.5 h-3.5 stroke-[3]" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Active Franchise Summary */}
              <div
                className="mt-6 p-4 rounded-2xl border border-slate-700/80 flex items-center justify-between gap-4 flex-wrap"
                style={{
                  background: `linear-gradient(135deg, ${activeTeam.primaryColor}22 0%, #090D16 100%)`
                }}
              >
                <div className="flex items-center gap-4">
                  <TeamLogoBox team={activeTeam} size="lg" />
                  <div>
                    <h3 className="text-base font-extrabold text-white">{activeTeam.name}</h3>
                    <p className="text-xs text-slate-300 mt-0.5 max-w-md">{activeTeam.personality}</p>
                  </div>
                </div>
                {gameMode === 'mini' && (
                  <div className="text-right text-xs tabular-nums">
                    <div className="text-slate-400">2026 Mini Purse</div>
                    <div className="text-base font-black text-amber-400">
                      {formatMoney(activeTeam.mini2026Purse)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {activeTeam.mini2026Retained} Retained · {activeTeam.mini2026Overseas} OS
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right: Room Parameters (5 cols) */}
            <div className="lg:col-span-5 bg-slate-900/90 border border-slate-800 rounded-3xl p-6 flex flex-col justify-between">
              <div className="space-y-4">
                <h2 className="text-lg font-extrabold text-white flex items-center gap-2">
                  <Settings className="w-5 h-5 text-amber-400" />
                  <span>Room Setup</span>
                </h2>

                {/* Room Code & Host Name */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-slate-400">Room Code</label>
                      <button
                        type="button"
                        onClick={() => setRoomCode(generateRoomCode())}
                        className="text-[11px] text-amber-400 hover:text-amber-300 flex items-center gap-1 font-semibold"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>New</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={roomCode}
                      onChange={(e) => setRoomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                      maxLength={8}
                      className="w-full py-2.5 px-3 rounded-xl bg-slate-950 border border-slate-800 text-amber-400 font-black text-sm tracking-widest focus:outline-none focus:border-amber-400 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-400 block mb-1">Your Name</label>
                    <input
                      type="text"
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      maxLength={24}
                      placeholder="Host name"
                      className="w-full py-2.5 px-3 rounded-xl bg-slate-950 border border-slate-800 text-white font-semibold text-sm focus:outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                {/* Auction Mode: Mega / Mini / Legends */}
                <div>
                  <label className="text-xs font-semibold text-slate-400 block mb-1.5">Auction Mode</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'mega', label: 'Mega 2026' },
                      { id: 'mini', label: 'Mini 2026' },
                      { id: 'legends', label: 'Legends' }
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setGameMode(m.id)}
                        className={`py-2 px-2 rounded-xl font-bold text-xs border transition-colors whitespace-nowrap ${
                          gameMode === m.id
                            ? 'bg-amber-500 text-slate-950 border-amber-400'
                            : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Starting Purse (hidden/info for Mini since Mini uses real 2026 franchise purses) */}
                {gameMode !== 'mini' ? (
                  <div>
                    <label className="text-xs font-semibold text-slate-400 block mb-1.5">Starting Purse</label>
                    <div className="grid grid-cols-2 gap-2">
                      {[120, 100].map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setStartingPurse(val)}
                          className={`py-2 px-3 rounded-xl font-bold text-xs border transition-colors tabular-nums ${
                            startingPurse === val
                              ? 'bg-amber-500 text-slate-950 border-amber-400'
                              : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          ₹{val}.00 Cr
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300">
                    Each franchise starts with its real <strong className="text-amber-400">IPL 2026 Mini Auction</strong> purse and retained player count (e.g. KKR ₹64.30 Cr, CSK ₹43.40 Cr, MI ₹2.75 Cr).
                  </div>
                )}

                {/* Bid Timer & Room Visibility */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-slate-400 block mb-1.5">Opening Timer</label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[5, 8, 10, 15].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setBidTimer(sec)}
                          className={`py-2 rounded-xl font-bold text-xs border transition-colors tabular-nums ${
                            bidTimer === sec
                              ? 'bg-amber-500 text-slate-950 border-amber-400'
                              : 'bg-slate-950 text-slate-300 border-slate-800'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-400 block mb-1.5">Visibility</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setVisibility('public')}
                        className={`py-2 px-2 rounded-xl font-bold text-xs border flex items-center justify-center gap-1 transition-colors ${
                          visibility === 'public'
                            ? 'bg-amber-500 text-slate-950 border-amber-400'
                            : 'bg-slate-950 text-slate-300 border-slate-800'
                        }`}
                      >
                        <Globe className="w-3.5 h-3.5" />
                        <span>Public</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisibility('private')}
                        className={`py-2 px-2 rounded-xl font-bold text-xs border flex items-center justify-center gap-1 transition-colors ${
                          visibility === 'private'
                            ? 'bg-amber-500 text-slate-950 border-amber-400'
                            : 'bg-slate-950 text-slate-300 border-slate-800'
                        }`}
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Private</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Feature Toggles: CPU Bots & 2-Step RTM */}
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
                    <div className="flex items-center gap-2 min-w-0">
                      <Bot className="w-4 h-4 text-cyan-400 shrink-0" />
                      <span className="text-xs font-semibold text-slate-200 truncate">CPU Rival Bots</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={fillBots}
                      onChange={(e) => setFillBots(e.target.checked)}
                      className="w-4 h-4 accent-amber-400 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
                    <div className="flex items-center gap-2 min-w-0">
                      <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-xs font-semibold text-slate-200 truncate">2-Step RTM</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={rtmEnabled}
                      onChange={(e) => setRtmEnabled(e.target.checked)}
                      className="w-4 h-4 accent-amber-400 cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleCreate}
                className="mt-5 w-full py-3.5 px-6 rounded-2xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-sm tracking-wide transition-colors flex items-center justify-center gap-2 shadow-lg"
              >
                <PlusCircle className="w-5 h-5" />
                <span>{isSubmitting ? 'Creating Room...' : 'Create Room & Open Lobby'}</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: JOIN WITH CODE */}
        {tab === 'join' && (
          <div className="max-w-xl mx-auto w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
            {initialRoomCode && (
              <div className="mb-5 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3">
                <Users className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-slate-300">
                  <strong className="text-amber-300 block mb-0.5">Direct Room Invite</strong>
                  You were invited to room <span className="text-amber-400 font-bold">{initialRoomCode}</span>. Pick your franchise or join as a spectator below.
                </div>
              </div>
            )}

            <h2 className="text-2xl font-black text-white text-center mb-1">Join Auction Room</h2>
            <p className="text-xs text-slate-400 text-center mb-6">
              Enter a live room code to claim a franchise seat or watch as a spectator
            </p>

            {/* Room Code */}
            <div className="mb-4">
              <label className="text-xs font-semibold text-slate-400 block mb-1.5">Room Code</label>
              <input
                type="text"
                placeholder="e.g. 8AB3SC"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                maxLength={8}
                className="w-full py-3 px-4 rounded-2xl bg-slate-950 border border-slate-700 text-amber-400 font-black text-2xl tracking-widest text-center focus:outline-none focus:border-amber-400 tabular-nums"
              />
              {previewLoading && (
                <p className="text-[11px] text-slate-400 mt-1.5 text-center">Checking room status...</p>
              )}
              {!previewLoading && previewChecked && !roomPreview && joinCode.length >= 4 && (
                <p
                  className={`text-[11px] mt-1.5 text-center ${
                    transportMode === 'p2p' ? 'text-slate-400' : 'text-rose-400'
                  }`}
                >
                  {transportMode === 'p2p'
                    ? `Click Join below to connect directly to host room ${joinCode} via peer relay.`
                    : `No active room found with code ${joinCode}. Check the code or create a new room.`}
                </p>
              )}
              {roomPreview && (
                <div className="mt-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
                  <span className="font-bold text-white">{roomPreview.modeName}</span>
                  <span className="text-slate-400 tabular-nums">
                    {roomPreview.teamsCount}/10 seats · {roomPreview.status === 'auction' ? 'Auction Live' : 'Lobby Open'}
                  </span>
                </div>
              )}
            </div>

            {/* Nickname */}
            <div className="mb-4">
              <label className="text-xs font-semibold text-slate-400 block mb-1.5">Your Nickname</label>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                maxLength={24}
                placeholder="Enter your name"
                className="w-full py-2.5 px-4 rounded-xl bg-slate-950 border border-slate-800 text-white font-semibold text-sm focus:outline-none focus:border-amber-400"
              />
            </div>

            {/* Role: Franchise Owner vs Spectator */}
            <div className="mb-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={roomPreview?.status === 'auction'}
                onClick={() => setJoinAsSpectator(false)}
                className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                  !joinAsSpectator && roomPreview?.status !== 'auction'
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-slate-950 text-slate-400 border-slate-800 disabled:opacity-40'
                }`}
              >
                <Shield className="w-4 h-4" />
                <span>Franchise Owner</span>
              </button>
              <button
                type="button"
                onClick={() => setJoinAsSpectator(true)}
                className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                  joinAsSpectator || roomPreview?.status === 'auction'
                    ? 'bg-sky-500 text-slate-950 border-sky-400'
                    : 'bg-slate-950 text-slate-400 border-slate-800'
                }`}
              >
                <Eye className="w-4 h-4" />
                <span>Spectator Mode</span>
              </button>
            </div>

            {/* Franchise Grid (when joining as owner) */}
            {!joinAsSpectator && roomPreview?.status !== 'auction' && (
              <div className="mb-5">
                <div className="flex items-center justify-between mb-2 text-xs">
                  <span className="font-semibold text-slate-400">Select Franchise</span>
                  {roomPreview?.claimedTeams && (
                    <span className="text-amber-400 tabular-nums">
                      {Object.keys(roomPreview.claimedTeams).length}/10 claimed
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {TEAMS.map((t) => {
                    const claimedInfo = roomPreview?.claimedTeams?.[t.id];
                    const isClaimed = Boolean(claimedInfo);
                    const isSelected = selectedTeamId === t.id;

                    return (
                      <button
                        key={t.id}
                        type="button"
                        disabled={isClaimed}
                        onClick={() => setSelectedTeamId(t.id)}
                        className={`p-2 rounded-xl border flex flex-col items-center gap-1 transition-colors ${
                          isClaimed
                            ? 'opacity-40 cursor-not-allowed bg-slate-950 border-slate-800 text-slate-500'
                            : isSelected
                            ? 'border-amber-400 bg-slate-800 text-white'
                            : 'bg-slate-950 border-slate-800 hover:border-slate-700 text-slate-300'
                        }`}
                      >
                        <TeamLogoBox team={t} size="sm" />
                        <span className="text-[10px] font-bold truncate max-w-full">
                          {isClaimed ? claimedInfo.name : t.shortName}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={isSubmitting || !joinCode.trim()}
              onClick={() => handleJoin()}
              className="w-full py-3.5 px-6 rounded-2xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-sm transition-colors flex items-center justify-center gap-2"
            >
              {joinAsSpectator || roomPreview?.status === 'auction' ? (
                <>
                  <Eye className="w-5 h-5" />
                  <span>{isSubmitting ? 'Joining...' : 'Watch Live as Spectator'}</span>
                </>
              ) : (
                <>
                  <LogIn className="w-5 h-5" />
                  <span>{isSubmitting ? 'Joining...' : 'Join Room & Enter Lobby'}</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* TAB 3: LIVE PUBLIC ROOMS */}
        {tab === 'browse' && (
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="text-xl font-black text-white flex items-center gap-2">
                  <Globe className="w-5 h-5 text-amber-400" />
                  <span>Live Public Auction Rooms</span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {transportMode === 'p2p'
                    ? 'Active public rooms in this browser (share your room code or invite link for friends across devices)'
                    : 'Real-time directory synced directly from the auction server'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  maxLength={24}
                  placeholder="Your nickname"
                  className="py-2 px-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-amber-400 w-40"
                />
                <button
                  type="button"
                  onClick={refreshPublicRooms}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                  title="Refresh public rooms"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingRooms ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {loadingRooms ? (
              <div className="py-12 text-center text-xs text-slate-400">Loading active public rooms...</div>
            ) : publicRooms.length === 0 ? (
              <div className="py-14 text-center border border-dashed border-slate-800 rounded-2xl bg-slate-950/50">
                <Globe className="w-10 h-10 text-slate-600 mx-auto mb-3" />
                <h3 className="text-base font-bold text-white">No Public Rooms Open Right Now</h3>
                <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                  Create a public auction room to appear here instantly for friends and other players to join or spectate.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('create')}
                  className="mt-4 py-2.5 px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-colors"
                >
                  Create a Public Room
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {publicRooms.map((r) => {
                  const isLive = r.status === 'auction';
                  const seatsFull = r.teamsCount >= 10;
                  return (
                    <div
                      key={r.code}
                      className="flex flex-wrap items-center justify-between p-4 rounded-2xl bg-slate-950 border border-slate-800 hover:border-slate-700 transition-colors gap-4"
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="px-3 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 font-black text-amber-400 text-sm tracking-wider tabular-nums">
                          {r.code}
                        </div>
                        <div className="min-w-0">
                          <div className="text-base font-extrabold text-white flex items-center gap-2 flex-wrap">
                            <span>{r.modeName}</span>
                            <span
                              className={`text-xs font-semibold ${
                                isLive ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              · {isLive ? 'Auction Live' : 'Lobby Open'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-2 tabular-nums">
                            <span>
                              Host: <strong className="text-slate-200">{r.host}</strong>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{r.teamsCount}/10 Franchises</span>
                            {r.spectatorCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{r.spectatorCount} Watching</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>
                              {r.gameMode === 'mini' ? '2026 Mini Purses' : `Purse ${formatMoney(r.purse)}`}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{r.timer}s timer</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleJoin(r.code, true)}
                          className="py-2 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Spectate</span>
                        </button>
                        {!isLive && !seatsFull && (
                          <button
                            type="button"
                            onClick={() => handleJoin(r.code, false)}
                            className="py-2 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-colors whitespace-nowrap"
                          >
                            Join Room
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="py-4 text-center text-xs text-slate-500 border-t border-slate-900 bg-slate-950 relative z-10">
        Sports Auction · Real-Time Multiplayer IPL Simulator
      </footer>
    </div>
  );
}
