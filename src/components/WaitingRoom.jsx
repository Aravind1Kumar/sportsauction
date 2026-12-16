import React, { useState } from 'react';
import { TEAMS } from '../data/teams';
import { formatMoney } from '../utils/rules';
import WarRoomChat from './WarRoomChat';
import {
  Copy,
  Check,
  Users,
  Crown,
  Play,
  Bot,
  ArrowLeft,
  Shield,
  Eye,
  Sparkles,
  Share2,
  Globe,
  Lock
} from 'lucide-react';

function FranchiseAvatar({ team }) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      className="w-11 h-11 rounded-xl flex items-center justify-center p-1 shadow shrink-0 font-black text-xs"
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

export default function WaitingRoom({
  room,
  userTeamId,
  isSpectator,
  isHost,
  currentClientId,
  serverConnected,
  transportMode = 'checking',
  chatMessages,
  typingUsers,
  recentReactions,
  onSendMessage,
  onTypingChange,
  onSendReaction,
  onSwitchSeat,
  onUpdateSettings,
  onStartAuction,
  onLeaveRoom,
  actionError = ''
}) {
  const [copiedType, setCopiedType] = useState(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const inviteLink = `${origin}${pathname}?room=${room.code}`;

  const copyText = (text, label) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedType(label);
    setTimeout(() => setCopiedType(null), 2000);
  };

  const humanPlayersCount = room.claimedTeams ? Object.keys(room.claimedTeams).length : 0;
  const spectators = room.spectators || [];
  const fillBots = Boolean(room.fillBots);
  const rtmEnabled = room.rtmEnabled !== false;
  const isMini = room.gameMode === 'mini';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between">
      {/* Sticky Lobby Header */}
      <header className="px-4 sm:px-6 py-4 bg-slate-900/95 border-b border-slate-800 backdrop-blur-xl sticky top-0 z-40 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onLeaveRoom}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
            title="Leave Room"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xl font-black text-white tracking-tight">
                Room <span className="text-amber-400 tabular-nums">{room.code}</span>
              </span>
              <span className="text-xs text-slate-400 font-semibold">
                · {room.modeName || 'IPL 2026 Mega Auction'}
              </span>
              <span className="text-xs font-semibold flex items-center gap-1 text-slate-400">
                <span>·</span>
                <span className={transportMode === 'p2p' || serverConnected ? 'text-emerald-400' : 'text-amber-400'}>
                  {transportMode === 'p2p'
                    ? isHost
                      ? 'Direct P2P Host'
                      : 'Connected to Host'
                    : serverConnected
                    ? 'Connected'
                    : 'Reconnecting...'}
                </span>
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              {humanPlayersCount}/10 franchises claimed
              {spectators.length > 0 ? ` · ${spectators.length} spectators` : ''}
              {' · '}
              {isMini ? 'Official 2026 Mini Purses' : `Purse ${formatMoney(room.startingPurse || 120)}`}
              {' · '}
              {room.bidTimer || 10}s timer
            </p>
          </div>
        </div>

        {/* Share & Invite Actions (no window.open) */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => copyText(room.code, 'code')}
            className="px-3.5 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 font-bold text-xs flex items-center gap-1.5 border border-amber-500/30 transition-colors whitespace-nowrap"
          >
            {copiedType === 'code' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4 text-amber-400" />}
            <span>{copiedType === 'code' ? 'Code Copied' : `Code: ${room.code}`}</span>
          </button>

          <button
            type="button"
            onClick={() => copyText(inviteLink, 'link')}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center gap-1.5 border border-slate-700 transition-colors whitespace-nowrap"
          >
            {copiedType === 'link' ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4 text-amber-400" />}
            <span>{copiedType === 'link' ? 'Invite Link Copied' : 'Copy Invite Link'}</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto w-full p-4 sm:p-6 flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT (8 cols): 10 IPL Franchise Seats + Spectators */}
        <div className="lg:col-span-8 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Shield className="w-5 h-5 text-amber-400" />
              <span>Franchise Table ({humanPlayersCount}/10 Claimed)</span>
            </h2>
            {!isSpectator && !isHost && (
              <button
                type="button"
                onClick={() => onSwitchSeat({ toSpectator: true })}
                className="text-xs font-semibold text-sky-400 hover:text-sky-300 flex items-center gap-1.5"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Switch to Spectator</span>
              </button>
            )}
          </div>

          {actionError && (
            <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 font-semibold">
              {actionError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {TEAMS.map((team) => {
              const claimedBy = room.claimedTeams?.[team.id] || null;
              const isUserTeam = !isSpectator && team.id === userTeamId;
              const isClaimed = Boolean(claimedBy);

              return (
                <div
                  key={team.id}
                  className={`p-3.5 rounded-2xl border transition-colors flex items-center justify-between gap-3 ${
                    isUserTeam
                      ? 'bg-slate-900 border-amber-400 shadow-[0_0_20px_rgba(250,204,21,0.18)]'
                      : isClaimed
                      ? 'bg-slate-900/80 border-slate-800'
                      : 'bg-slate-950/70 border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FranchiseAvatar team={team} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-extrabold text-white truncate">{team.name}</span>
                        {isUserTeam && (
                          <span className="text-[10px] font-black text-amber-400 shrink-0">YOU</span>
                        )}
                      </div>
                      <div className="text-xs mt-0.5 flex items-center gap-1.5 flex-wrap">
                        {isClaimed ? (
                          <span className="text-emerald-400 font-bold flex items-center gap-1">
                            {claimedBy.isHost && <Crown className="w-3 h-3 text-amber-400" />}
                            <span>{claimedBy.name}</span>
                            {!claimedBy.connected && (
                              <span className="text-amber-400 font-normal">· Reconnecting</span>
                            )}
                          </span>
                        ) : fillBots ? (
                          <span className="text-cyan-400/90 flex items-center gap-1 font-medium">
                            <Bot className="w-3 h-3" />
                            <span>CPU Rival Bot</span>
                          </span>
                        ) : (
                          <span className="text-slate-500">Open Seat</span>
                        )}
                        {isMini && (
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            · {formatMoney(team.mini2026Purse)} · {team.mini2026Retained}R
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {!isUserTeam && !isClaimed && (
                      <button
                        type="button"
                        onClick={() => onSwitchSeat({ newTeamId: team.id })}
                        className="py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 transition-colors border border-slate-700 whitespace-nowrap"
                      >
                        Claim
                      </button>
                    )}
                    {!isUserTeam && isClaimed && (
                      <span className="text-[11px] text-slate-500 font-semibold">Taken</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Spectators Strip */}
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Eye className="w-4 h-4 text-sky-400" />
              <span className="font-bold text-white">Spectators ({spectators.length})</span>
              {spectators.length > 0 ? (
                <span className="text-slate-400">
                  · {spectators.map((s) => s.name).join(', ')}
                </span>
              ) : (
                <span className="text-slate-500">· Anyone can watch live even after the auction starts</span>
              )}
            </div>
            {isSpectator && (
              <span className="text-xs font-bold text-sky-400">You are in Spectator Mode</span>
            )}
          </div>
        </div>

        {/* RIGHT (4 cols): Host Launch Controls + War Room Chat */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <h3 className="text-sm font-extrabold text-white mb-3 flex items-center gap-2">
              <Play className="w-4 h-4 text-amber-400" />
              <span>Auction Controls</span>
            </h3>

            {/* Room Settings (Editable by Host, Read-only for Guests) */}
            <div className="space-y-2.5 mb-4">
              <label
                className={`p-3 bg-slate-950 rounded-xl border border-slate-800 flex items-center justify-between gap-2 ${
                  isHost ? 'cursor-pointer' : 'opacity-80'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Bot className="w-4 h-4 text-cyan-400 shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-white">CPU Rival Bots</div>
                    <div className="text-[11px] text-slate-400">Auto-bid for unclaimed franchises</div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={fillBots}
                  onChange={(e) => onUpdateSettings({ fillBots: e.target.checked })}
                  className="w-4 h-4 accent-amber-400 cursor-pointer disabled:cursor-not-allowed"
                />
              </label>

              <label
                className={`p-3 bg-slate-950 rounded-xl border border-slate-800 flex items-center justify-between gap-2 ${
                  isHost ? 'cursor-pointer' : 'opacity-80'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-white">2-Step Right-to-Match (RTM)</div>
                    <div className="text-[11px] text-slate-400">Previous franchise claim + counter-hike</div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={rtmEnabled}
                  onChange={(e) => onUpdateSettings({ rtmEnabled: e.target.checked })}
                  className="w-4 h-4 accent-amber-400 cursor-pointer disabled:cursor-not-allowed"
                />
              </label>

              {isHost && (
                <div className="p-2.5 bg-slate-950 rounded-xl border border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-400 font-semibold flex items-center gap-1.5">
                    {room.visibility === 'public' ? (
                      <Globe className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>Listing: {room.visibility === 'public' ? 'Public' : 'Private'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        visibility: room.visibility === 'public' ? 'private' : 'public'
                      })
                    }
                    className="text-amber-400 hover:text-amber-300 font-bold"
                  >
                    Switch
                  </button>
                </div>
              )}
            </div>

            {isHost ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={humanPlayersCount < 2 && !fillBots}
                  onClick={() => onStartAuction({ fillBots, rtmEnabled })}
                  className={`w-full py-3.5 px-4 font-black text-sm rounded-xl transition-colors flex items-center justify-center gap-2 ${
                    humanPlayersCount >= 2 || fillBots
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer shadow-lg'
                      : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
                  }`}
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    {humanPlayersCount >= 2
                      ? `Start Auction (${humanPlayersCount} Owners)`
                      : fillBots
                      ? 'Start Auction with CPU Bots'
                      : `Need 2 Owners or Enable Bots (${humanPlayersCount}/2)`}
                  </span>
                </button>
                {humanPlayersCount < 2 && !fillBots && (
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Invite a friend with code <strong className="text-amber-400">{room.code}</strong> or toggle <strong className="text-cyan-400">CPU Rival Bots</strong> to start solo right away.
                  </p>
                )}
              </div>
            ) : (
              <div className="p-3.5 bg-slate-950 rounded-xl border border-slate-800 text-center text-xs text-slate-300 space-y-1">
                <div className="font-bold text-amber-400 flex items-center justify-center gap-1.5">
                  <Users className="w-4 h-4" />
                  <span>Waiting for Host ({room.hostName})</span>
                </div>
                <p className="text-[11px] text-slate-400">
                  The auction arena will open automatically for everyone when the host starts.
                </p>
              </div>
            )}
          </div>

          {/* Live War Room Chat */}
          <WarRoomChat
            title="Lobby War Room"
            messages={chatMessages}
            typingUsers={typingUsers}
            recentReactions={recentReactions}
            currentClientId={currentClientId}
            onSendMessage={onSendMessage}
            onTypingChange={onTypingChange}
            onSendReaction={onSendReaction}
            compact
          />
        </div>
      </main>
    </div>
  );
}
