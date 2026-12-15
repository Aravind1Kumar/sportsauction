import React, { useState } from 'react';
import { Award, UserCheck, X } from 'lucide-react';
import { formatMoney } from '../utils/rules';

function XIPlayerAvatar({ player }) {
  const [failed, setFailed] = useState(false);
  if ((player.avatarUrl || player.image) && !failed) {
    return (
      <img
        src={player.avatarUrl || player.image}
        alt={player.name}
        referrerPolicy="no-referrer"
        className="w-9 h-9 rounded-lg object-cover bg-slate-900 border border-slate-800 shrink-0"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className="w-9 h-9 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center font-black text-xs text-amber-400 shrink-0">
      {player.name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)}
    </div>
  );
}

export default function PlayingXIAnalyzer({ teams = [], userTeam, onClose }) {
  const [selectedId, setSelectedId] = useState(userTeam?.id || teams[0]?.id);
  const activeTeam = teams.find((t) => t.id === selectedId) || userTeam || teams[0];
  if (!activeTeam) return null;

  const squad = activeTeam.squad || [];

  const selectOptimalXI = () => {
    const selected = [];
    let overseasCount = 0;

    const canAdd = (player) => {
      if (selected.find((p) => p.id === player.id)) return false;
      if (player.isOverseas && overseasCount >= 4) return false;
      return true;
    };

    const addPlayer = (player) => {
      selected.push(player);
      if (player.isOverseas) overseasCount++;
    };

    const keepers = [...squad.filter((p) => p.role === 'Wicket-Keeper')].sort(
      (a, b) => (b.stats?.runs || 0) - (a.stats?.runs || 0)
    );
    for (const k of keepers) {
      if (canAdd(k)) {
        addPlayer(k);
        break;
      }
    }

    const batters = [...squad.filter((p) => p.role === 'Batter')].sort(
      (a, b) => (b.stats?.runs || 0) - (a.stats?.runs || 0)
    );
    for (const b of batters) {
      if (selected.length < 5 && canAdd(b)) addPlayer(b);
    }

    const allrounders = [...squad.filter((p) => p.role === 'All-Rounder')].sort(
      (a, b) =>
        (b.stats?.wickets || 0) +
        (b.stats?.runs || 0) / 50 -
        ((a.stats?.wickets || 0) + (a.stats?.runs || 0) / 50)
    );
    for (const ar of allrounders) {
      if (selected.length < 7 && canAdd(ar)) addPlayer(ar);
    }

    const bowlers = [...squad.filter((p) => p.role === 'Bowler')].sort(
      (a, b) => (b.stats?.wickets || 0) - (a.stats?.wickets || 0)
    );
    for (const bow of bowlers) {
      if (selected.length < 11 && canAdd(bow)) addPlayer(bow);
    }

    for (const rem of squad) {
      if (selected.length < 11 && canAdd(rem)) addPlayer(rem);
    }

    return selected;
  };

  const xi = selectOptimalXI();
  const totalRuns = squad.reduce((acc, p) => acc + (p.stats?.runs || 0), 0);
  const totalWickets = squad.reduce((acc, p) => acc + (p.stats?.wickets || 0), 0);
  const battingPower = squad.length === 0 ? 0 : Math.min(99, Math.round(45 + totalRuns / 260));
  const bowlingDepth = squad.length === 0 ? 0 : Math.min(99, Math.round(45 + totalWickets / 12));
  const balanceScore = squad.length === 0 ? 0 : Math.round((battingPower + bowlingDepth) / 2);

  return (
    <div className="w-full bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl flex flex-col overflow-hidden min-h-[540px]">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/80">
        <div className="flex items-center gap-3">
          <Award className="w-5 h-5 text-amber-400" />
          <div>
            <h2 className="text-lg font-black text-white">Matchday Playing XI Analyzer</h2>
            <p className="text-xs text-slate-400">
              Auto-balanced starting XI enforcing the 4-overseas IPL match rule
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

      {/* Franchise Selector */}
      {teams.length > 1 && (
        <div className="flex items-center gap-2 px-6 py-3 border-b border-slate-800 overflow-x-auto bg-slate-950/40">
          {teams.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSelectedId(t.id)}
              className={`px-3 py-1.5 rounded-xl font-bold text-xs whitespace-nowrap border transition-colors shrink-0 ${
                t.id === activeTeam.id
                  ? 'border-amber-400 bg-slate-800 text-white'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
            >
              {t.shortName} ({t.squad.length})
            </button>
          ))}
        </div>
      )}

      {/* Metrics */}
      <div className="grid grid-cols-3 gap-3 p-5 bg-slate-950/40 border-b border-slate-800 tabular-nums">
        <div className="bg-slate-900 border border-slate-800 p-3.5 rounded-2xl text-center">
          <span className="text-xs text-slate-400 font-semibold block mb-1">Batting Strength</span>
          <div className="text-2xl font-black text-emerald-400">
            {battingPower} <span className="text-xs text-slate-500">/ 100</span>
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 p-3.5 rounded-2xl text-center">
          <span className="text-xs text-slate-400 font-semibold block mb-1">Bowling Depth</span>
          <div className="text-2xl font-black text-rose-400">
            {bowlingDepth} <span className="text-xs text-slate-500">/ 100</span>
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 p-3.5 rounded-2xl text-center">
          <span className="text-xs text-slate-400 font-semibold block mb-1">Squad Balance</span>
          <div className="text-2xl font-black text-amber-400">
            {balanceScore} <span className="text-xs text-slate-500">/ 100</span>
          </div>
        </div>
      </div>

      {/* XI List */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-extrabold text-white flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-emerald-400" />
            <span>
              {activeTeam.name} Best XI ({xi.length}/11)
            </span>
          </h3>
          <span className="text-xs text-sky-300 font-bold tabular-nums">
            Overseas in XI: {xi.filter((p) => p.isOverseas).length}/4
          </span>
        </div>

        {xi.length === 0 ? (
          <div className="text-center py-12 text-slate-500 text-sm">
            No players signed yet for {activeTeam.shortName}.
          </div>
        ) : (
          <div className="space-y-2">
            {xi.map((player, idx) => (
              <div
                key={player.id}
                className="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-6 h-6 rounded-full bg-slate-800 text-slate-300 font-black text-xs flex items-center justify-center tabular-nums shrink-0">
                    {idx + 1}
                  </span>
                  <XIPlayerAvatar player={player} />
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">
                      {player.name} {player.isOverseas ? player.flag : ''}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {player.role} {player.retained ? '· Retained' : ''}
                    </div>
                  </div>
                </div>
                <div className="text-right tabular-nums shrink-0 ml-2">
                  <span className="text-xs font-bold text-amber-400">
                    {player.retained ? 'Retained' : formatMoney(player.soldPrice)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
