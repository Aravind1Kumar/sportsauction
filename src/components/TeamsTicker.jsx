import React, { useState } from 'react';
import { formatMoney } from '../utils/rules';

function TickerLogo({ team }) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      className="w-7 h-7 rounded-lg flex items-center justify-center font-black text-[10px] shadow shrink-0"
      style={{ backgroundColor: team.primaryColor, color: team.textColor }}
    >
      {team.logo && !failed ? (
        <img
          src={team.logo}
          alt={team.shortName}
          referrerPolicy="no-referrer"
          className="w-full h-full object-contain p-0.5"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{team.shortName}</span>
      )}
    </div>
  );
}

export default function TeamsTicker({
  teams = [],
  highestBidder,
  userTeamId,
  rtmEnabled = true,
  onSelectTeam
}) {
  return (
    <div className="w-full bg-slate-950/95 border-t border-slate-800 py-2.5 px-4 overflow-x-auto">
      <div className="flex items-center gap-2.5 min-w-max mx-auto justify-start xl:justify-center">
        {teams.map((team) => {
          const isUser = team.id === userTeamId;
          const isLeading = highestBidder?.id === team.id;

          return (
            <button
              key={team.id}
              type="button"
              onClick={() => onSelectTeam(team.id)}
              className={`flex items-center gap-2.5 px-3 py-1.5 rounded-xl border transition-colors text-left ${
                isLeading
                  ? 'bg-slate-800 border-emerald-400 shadow-[0_0_16px_rgba(16,185,129,0.22)]'
                  : isUser
                  ? 'bg-slate-900 border-amber-400/80'
                  : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
              }`}
            >
              <TickerLogo team={team} />
              <div className="flex flex-col tabular-nums">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-black text-white">{team.shortName}</span>
                  {isUser && <span className="text-[10px] text-amber-400 font-black">YOU</span>}
                  {isLeading && <span className="text-[10px] text-emerald-400 font-black">BID</span>}
                </div>
                <div className="flex items-center gap-1.5 text-[10px]">
                  <span className="font-extrabold text-amber-400">{formatMoney(team.purse)}</span>
                  <span className="text-slate-400">
                    · {team.squad.length}/25
                    {rtmEnabled ? ` · ${team.rtmCards} RTM` : ''}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
