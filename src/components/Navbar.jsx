import React from 'react';
import {
  Trophy,
  Users,
  Award,
  Database,
  Volume2,
  VolumeX,
  LogOut,
  MessageSquare,
  Eye
} from 'lucide-react';

export default function Navbar({
  activeTab,
  setActiveTab,
  roomCode,
  room,
  userTeam,
  isSpectator = false,
  muted,
  onToggleMute,
  onLeaveRoom,
  chatOpen,
  onToggleChat,
  unreadChatCount = 0
}) {
  const navItems = [
    { id: 'arena', label: 'Auction Arena', icon: Trophy },
    { id: 'squads', label: 'Squads', icon: Users },
    { id: 'xi', label: 'Matchday XI', icon: Award },
    { id: 'pool', label: 'Player Pool', icon: Database }
  ];

  return (
    <header className="w-full bg-slate-950/95 border-b border-slate-800/90 px-4 sm:px-6 py-3 flex items-center justify-between gap-4 backdrop-blur-xl sticky top-0 z-40">
      {/* Zone 1: Brand & Active Seat */}
      <div className="flex items-center gap-3 min-w-0 shrink-0">
        <div className="w-9 h-9 rounded-xl bg-amber-500 flex items-center justify-center shrink-0">
          <Trophy className="w-5 h-5 text-slate-950 stroke-[2.5]" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span className="text-base font-black tracking-tight text-white">
              Sports <span className="text-amber-400">Auction</span>
            </span>
            <span className="text-xs text-slate-400 font-semibold tabular-nums">
              · {roomCode}
            </span>
          </div>
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5 whitespace-nowrap">
            {isSpectator ? (
              <span className="text-sky-400 font-semibold flex items-center gap-1">
                <Eye className="w-3 h-3" />
                <span>Spectator Mode</span>
              </span>
            ) : userTeam ? (
              <span className="font-semibold text-slate-200 truncate">
                {userTeam.shortName} · {room?.modeName || 'IPL Auction'}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Zone 2: Primary Navigation */}
      <nav className="flex items-center gap-1 bg-slate-900 border border-slate-800 p-1 rounded-xl overflow-x-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Zone 3: War Room Chat, Mute, Leave */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleChat}
          className={`relative px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
            chatOpen
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
              : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
          }`}
          title="Toggle War Room Chat"
        >
          <MessageSquare className="w-4 h-4" />
          <span className="hidden lg:inline">War Room</span>
          {unreadChatCount > 0 && !chatOpen && (
            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-slate-950 text-[10px] font-black flex items-center justify-center tabular-nums">
              {unreadChatCount > 9 ? '9+' : unreadChatCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleMute}
          className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white transition-colors"
          title={muted ? 'Unmute Sound Effects' : 'Mute Sound Effects'}
        >
          {muted ? (
            <VolumeX className="w-4 h-4 text-rose-400" />
          ) : (
            <Volume2 className="w-4 h-4 text-emerald-400" />
          )}
        </button>

        <button
          type="button"
          onClick={onLeaveRoom}
          className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-400 transition-colors"
          title="Leave Room"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
