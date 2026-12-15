import React, { useState } from 'react';
import { formatMoney } from '../utils/rules';
import { X, Trophy, Search, CheckCircle, AlertCircle, Clock, Award, Star } from 'lucide-react';

function PlayerAvatar({ player }) {
  const [failed, setFailed] = useState(false);
  if ((player.avatarUrl || player.image) && !failed) {
    return (
      <img
        src={player.avatarUrl || player.image}
        alt={player.name}
        referrerPolicy="no-referrer"
        className="w-11 h-11 rounded-xl object-cover bg-slate-900 border border-slate-800 shrink-0"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className="w-11 h-11 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center font-black text-xs text-amber-400 shrink-0">
      {player.name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)}
    </div>
  );
}

export default function PlayersPoolModal({
  upcomingPlayers = [],
  soldPlayers = [],
  unsoldPlayers = [],
  watchlist = [],
  onToggleWatchlist,
  onClose
}) {
  const [activeTab, setActiveTab] = useState('upcoming');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');

  const allPlayers = [...upcomingPlayers, ...soldPlayers, ...unsoldPlayers];
  const watchlistedPlayers = allPlayers.filter((p) => watchlist.includes(p.id));

  const filterList = (list) => {
    return list.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(search.toLowerCase()) ||
        p.country.toLowerCase().includes(search.toLowerCase()) ||
        (p.previousTeamId || '').toLowerCase().includes(search.toLowerCase());
      const matchesRole = roleFilter === 'All' || p.role === roleFilter;
      return matchesSearch && matchesRole;
    });
  };

  const sortedLeaderboard = [...soldPlayers].sort(
    (a, b) => (b.soldPrice || 0) - (a.soldPrice || 0)
  );

  return (
    <div className="w-full bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl flex flex-col overflow-hidden min-h-[540px]">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/80">
        <div className="flex items-center gap-3">
          <Trophy className="w-5 h-5 text-amber-400" />
          <div>
            <h2 className="text-lg font-black text-white">Player Pool & Target Watchlist</h2>
            <p className="text-xs text-slate-400">
              Star targets to get instant alerts when they step onto the auction block
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Tabs & Filters */}
      <div className="px-6 py-3 border-b border-slate-800 bg-slate-950/40 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'upcoming', label: `Upcoming (${upcomingPlayers.length})`, icon: Clock },
            { id: 'watchlist', label: `Watchlist (${watchlistedPlayers.length})`, icon: Star },
            { id: 'sold', label: `Sold (${soldPlayers.length})`, icon: CheckCircle },
            { id: 'unsold', label: `Unsold (${unsoldPlayers.length})`, icon: AlertCircle },
            { id: 'leaderboard', label: 'Top Buys', icon: Award }
          ].map((tabItem) => {
            const Icon = tabItem.icon;
            const active = activeTab === tabItem.id;
            return (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => setActiveTab(tabItem.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  active
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-800/80 text-slate-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tabItem.label}</span>
              </button>
            );
          })}
        </div>

        {activeTab !== 'leaderboard' && (
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search player, country, RTM..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400 w-48 sm:w-56"
              />
            </div>

            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="py-1.5 px-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-amber-400 font-semibold"
            >
              <option value="All">All Roles</option>
              <option value="Batter">Batters</option>
              <option value="Bowler">Bowlers</option>
              <option value="All-Rounder">All-Rounders</option>
              <option value="Wicket-Keeper">Wicket-Keepers</option>
            </select>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5">
        {activeTab === 'leaderboard' ? (
          <div className="space-y-2.5">
            {sortedLeaderboard.length === 0 ? (
              <div className="text-center py-14 text-slate-500 text-sm">
                No players sold yet. Start bidding to populate the Top Buys leaderboard.
              </div>
            ) : (
              sortedLeaderboard.slice(0, 20).map((player, idx) => (
                <div
                  key={player.id}
                  className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800"
                >
                  <div className="flex items-center gap-3.5">
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center font-black text-xs tabular-nums ${
                        idx === 0
                          ? 'bg-amber-400 text-slate-950'
                          : idx === 1
                          ? 'bg-slate-300 text-slate-950'
                          : idx === 2
                          ? 'bg-amber-700 text-white'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      #{idx + 1}
                    </div>
                    <PlayerAvatar player={player} />
                    <div>
                      <div className="text-sm font-extrabold text-white">
                        {player.name} <span className="text-xs">{player.flag}</span>
                      </div>
                      <div className="text-xs text-slate-400">
                        {player.role} · Signed by{' '}
                        <strong className="text-amber-400">{player.soldToTeam?.name}</strong>
                      </div>
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="text-base font-black text-amber-400">
                      {formatMoney(player.soldPrice)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          (() => {
            const rawList =
              activeTab === 'upcoming'
                ? upcomingPlayers
                : activeTab === 'watchlist'
                ? watchlistedPlayers
                : activeTab === 'sold'
                ? soldPlayers
                : unsoldPlayers;
            const filtered = filterList(rawList);

            if (filtered.length === 0) {
              return (
                <div className="text-center py-14 text-slate-500 text-sm">
                  {activeTab === 'watchlist'
                    ? 'Your watchlist is empty. Click the star on any player to track them.'
                    : 'No players match the current filter.'}
                </div>
              );
            }

            return (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {filtered.map((p) => {
                  const starred = watchlist.includes(p.id);
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between p-3.5 rounded-2xl bg-slate-950/70 border transition-colors ${
                        starred ? 'border-amber-500/40' : 'border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <PlayerAvatar player={p} />
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-white truncate">
                            {p.name} <span className="text-xs">{p.flag}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {p.role} · {p.set}
                            {p.previousTeamId ? ` · Prev ${p.previousTeamId}` : ''}
                          </div>
                          <div className="text-[11px] text-amber-400 font-semibold tabular-nums">
                            Base {formatMoney(p.basePrice)}
                            {p.sold ? ` · Sold ${formatMoney(p.soldPrice)} (${p.soldToTeam?.shortName})` : ''}
                            {p.unsold ? ' · Unsold' : ''}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onToggleWatchlist?.(p.id)}
                        className={`p-2 rounded-xl border transition-colors shrink-0 ml-2 ${
                          starred
                            ? 'bg-amber-500/15 border-amber-400/50 text-amber-400'
                            : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-amber-300'
                        }`}
                        title={starred ? 'Remove from Watchlist' : 'Add to Target Watchlist'}
                      >
                        <Star className={`w-4 h-4 ${starred ? 'fill-amber-400' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })()
        )}
      </div>
    </div>
  );
}
