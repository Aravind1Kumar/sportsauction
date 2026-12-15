import React, { useState, useEffect } from 'react';
import { formatMoney } from '../utils/rules';
import { X, Shield, Users } from 'lucide-react';

function PlayerMiniAvatar({ player }) {
  const [failed, setFailed] = useState(false);
  if ((player.avatarUrl || player.image) && !failed) {
    return (
      <img
        src={player.avatarUrl || player.image}
        alt={player.name}
        referrerPolicy="no-referrer"
        className="w-10 h-10 rounded-lg object-cover bg-slate-800 border border-slate-700 shrink-0"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className="w-10 h-10 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center font-black text-xs text-amber-400 shrink-0">
      {player.name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)}
    </div>
  );
}

export default function SquadsModal({
  teams = [],
  userTeamId,
  initialTeamId,
  rtmEnabled = true,
  onClose
}) {
  const [selectedTeamId, setSelectedTeamId] = useState(
    initialTeamId || userTeamId || teams[0]?.id
  );
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    if (initialTeamId) setSelectedTeamId(initialTeamId);
  }, [initialTeamId]);

  useEffect(() => {
    setLogoFailed(false);
  }, [selectedTeamId]);

  if (!teams.length) return null;

  const activeTeam = teams.find((t) => t.id === selectedTeamId) || teams[0];
  const totalSpent = Math.max(
    0,
    Math.round(((activeTeam.startingPurse ?? 120) - activeTeam.purse) * 100) / 100
  );

  const keepers = activeTeam.squad.filter((p) => p.role === 'Wicket-Keeper');
  const batters = activeTeam.squad.filter((p) => p.role === 'Batter');
  const allrounders = activeTeam.squad.filter((p) => p.role === 'All-Rounder');
  const bowlers = activeTeam.squad.filter((p) => p.role === 'Bowler');

  const roleSections = [
    { title: 'Wicket-Keepers', players: keepers, color: 'text-sky-400' },
    { title: 'Batters', players: batters, color: 'text-emerald-400' },
    { title: 'All-Rounders', players: allrounders, color: 'text-purple-400' },
    { title: 'Bowlers', players: bowlers, color: 'text-rose-400' }
  ];

  return (
    <div className="w-full bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl flex flex-col overflow-hidden min-h-[540px]">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/80">
        <div className="flex items-center gap-3">
          <Users className="w-5 h-5 text-amber-400" />
          <div>
            <h2 className="text-lg font-black text-white">Franchise Squads Directory</h2>
            <p className="text-xs text-slate-400">
              Live purses, RTM cards, retained players, and auction signings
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

      {/* Team Tabs */}
      <div className="flex items-center gap-2 px-6 py-3 border-b border-slate-800 overflow-x-auto bg-slate-950/40">
        {teams.map((t) => {
          const isSelected = t.id === activeTeam.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSelectedTeamId(t.id)}
              className={`px-3.5 py-1.5 rounded-xl font-bold text-xs whitespace-nowrap flex items-center gap-2 border transition-colors tabular-nums shrink-0 ${
                isSelected
                  ? 'border-amber-400 bg-slate-800 text-white'
                  : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              <span
                className="w-4 h-4 rounded flex items-center justify-center text-[9px] font-black"
                style={{ backgroundColor: t.primaryColor, color: t.textColor }}
              >
                {t.shortName[0]}
              </span>
              <span>{t.shortName}</span>
              <span className="text-[11px] text-slate-500">({t.squad.length})</span>
            </button>
          );
        })}
      </div>

      {/* Active Team Hero */}
      <div
        className="p-6 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4"
        style={{
          background: `linear-gradient(135deg, ${activeTeam.primaryColor}22 0%, #0B0F19 100%)`
        }}
      >
        <div className="flex items-center gap-4">
          <div
            className="w-14 h-14 rounded-2xl flex items-center justify-center font-black text-base shadow-lg p-2 border border-white/15 shrink-0"
            style={{ backgroundColor: activeTeam.primaryColor, color: activeTeam.textColor }}
          >
            {activeTeam.logo && !logoFailed ? (
              <img
                src={activeTeam.logo}
                alt={activeTeam.shortName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
                onError={() => setLogoFailed(true)}
              />
            ) : (
              <span>{activeTeam.shortName}</span>
            )}
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-xl font-black text-white">{activeTeam.name}</h3>
              <span className="text-xs text-slate-400 font-semibold">
                · {activeTeam.ownerName}
              </span>
            </div>
            <p className="text-xs text-slate-400 max-w-xl mt-0.5">{activeTeam.personality}</p>
          </div>
        </div>

        <div className="flex items-center gap-6 tabular-nums">
          <div className="text-right">
            <span className="text-[11px] text-slate-400 font-semibold block">Remaining Purse</span>
            <span className="text-xl font-black text-amber-400">{formatMoney(activeTeam.purse)}</span>
          </div>
          <div className="text-right">
            <span className="text-[11px] text-slate-400 font-semibold block">Spent</span>
            <span className="text-lg font-black text-slate-200">{formatMoney(totalSpent)}</span>
          </div>
          <div className="text-right">
            <span className="text-[11px] text-slate-400 font-semibold block">Squad · OS</span>
            <span className="text-lg font-black text-white">
              {activeTeam.squad.length}/25 · {activeTeam.overseasCount}/8
            </span>
            {rtmEnabled && (
              <span className="text-[11px] text-amber-300 block font-semibold">
                RTM Cards: {activeTeam.rtmCards}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Players Grouped by Role */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {activeTeam.squad.length === 0 ? (
          <div className="text-center py-14 text-slate-500">
            <Shield className="w-10 h-10 mx-auto mb-2.5 opacity-40 text-amber-400" />
            <p className="text-sm font-semibold">No players signed yet by {activeTeam.shortName}</p>
          </div>
        ) : (
          roleSections.map((sec) => (
            <div key={sec.title} className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-800/80">
                <h4 className={`text-sm font-black ${sec.color}`}>
                  {sec.title} · {sec.players.length}
                </h4>
              </div>

              {sec.players.length === 0 ? (
                <p className="text-xs text-slate-500 py-1">No players in this role yet.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {sec.players.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between p-3 rounded-xl bg-slate-900 border border-slate-800"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <PlayerMiniAvatar player={p} />
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-white truncate">
                            {p.name} {p.isOverseas ? p.flag : ''}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {p.retained ? 'Retained Slot' : p.role}
                          </div>
                        </div>
                      </div>
                      <div className="text-right tabular-nums shrink-0 ml-2">
                        <div className="text-xs font-black text-amber-400">
                          {p.retained ? 'Retained' : formatMoney(p.soldPrice)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
