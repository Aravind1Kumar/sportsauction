import React, { useState, useEffect } from 'react';
import {
  formatMoney,
  getJumpBidOptions,
  getNextBidIncrement,
  getNextBidPrice,
  roundCrores
} from '../utils/rules';
import GavelAnimation from './GavelAnimation';
import {
  Timer,
  Flame,
  Shield,
  Zap,
  TrendingUp,
  Award,
  AlertCircle,
  Pause,
  Play,
  SkipForward,
  Star,
  Sparkles,
  Eye,
  ArrowUpRight
} from 'lucide-react';

export default function AuctionPodium({
  player,
  teams = [],
  currentPrice,
  highestBidder,
  userTeam,
  isSpectator = false,
  timer,
  maxTimer,
  roundState = 'ready',
  rtmState = null,
  rtmEnabled = true,
  onStartRound,
  isHost = false,
  isPaused = false,
  isStriking = false,
  callOutText = '',
  bidHistory = [],
  onPlaceBid,
  onRtmDecision,
  onTogglePause,
  onPassPlayer,
  watchlist = [],
  onToggleWatchlist,
  upcomingWatchlistPlayers = [],
  bidError = ''
}) {
  const [statsTab, setStatsTab] = useState('ipl');
  const [imgError, setImgError] = useState(false);
  const [customJump, setCustomJump] = useState('');
  const [customCounter, setCustomCounter] = useState('');
  const [localError, setLocalError] = useState('');

  // Reset image error and custom inputs whenever a new player steps onto the block
  useEffect(() => {
    setImgError(false);
    setCustomJump('');
    setCustomCounter('');
    setLocalError('');
  }, [player?.id]);

  // Pre-fill counter-hike input with originalBid + 1 Cr when entering rtm_counter
  useEffect(() => {
    if (rtmState?.phase === 'rtm_counter') {
      const suggested = roundCrores(rtmState.originalBid + 1.0);
      setCustomCounter(suggested.toFixed(2));
      setLocalError('');
    }
  }, [rtmState?.phase, rtmState?.originalBid]);

  if (!player) {
    return (
      <div className="flex flex-col items-center justify-center p-12 bg-slate-900/70 border border-slate-800 rounded-3xl text-center">
        <Award className="w-14 h-14 text-amber-400 mb-3" />
        <h2 className="text-2xl font-black text-white">Auction Complete</h2>
        <p className="text-sm text-slate-400 mt-1.5 max-w-md">
          Every player in this pool has gone under the hammer. Explore Squads and Matchday XI to compare final rosters.
        </p>
      </div>
    );
  }

  const nextIncrement = currentPrice === 0 ? player.basePrice : getNextBidIncrement(currentPrice);
  const nextPrice = getNextBidPrice(currentPrice, player.basePrice);

  const isUserHighestBidder = !isSpectator && highestBidder?.id === userTeam?.id;
  const canUserAfford = userTeam ? userTeam.purse >= nextPrice : false;
  const isOverseasBlocked = Boolean(player.isOverseas && userTeam && userTeam.overseasCount >= 8);
  const isSquadFull = Boolean(userTeam && userTeam.squad.length >= 25);

  const isWatchlisted = watchlist.includes(player.id);
  const prevTeam = player.previousTeamId ? teams.find((t) => t.id === player.previousTeamId) : null;

  const jumpOptions =
    !isSpectator && userTeam && !isUserHighestBidder && roundState === 'bidding' && !isOverseasBlocked && !isSquadFull
      ? getJumpBidOptions(currentPrice, player.basePrice, userTeam.purse)
      : [];

  const safeMax = Math.max(1, maxTimer || 10);
  const timerPercentage = Math.min(100, Math.max(0, (timer / safeMax) * 100));
  const timerColor =
    timer <= 2
      ? 'text-red-400 bg-red-950/60 border-red-500/60'
      : timer <= 4
      ? 'text-amber-400 bg-amber-950/40 border-amber-500/50'
      : 'text-emerald-400 bg-emerald-950/40 border-emerald-500/40';

  const currentStats =
    statsTab === 'ipl'
      ? player.iplStats || player.stats
      : statsTab === 'international'
      ? player.internationalStats || player.stats
      : player.domesticStats || player.stats;

  const leadingColor = highestBidder?.primaryColor || '#EAB308';

  const isRtmPhase =
    rtmState &&
    (roundState === 'rtm_prompt' || roundState === 'rtm_counter' || roundState === 'rtm_final');

  const rtmTeam = rtmState ? teams.find((t) => t.id === rtmState.rtmTeamId) : null;
  const rtmWinnerTeam = rtmState ? teams.find((t) => t.id === rtmState.winnerTeamId) : null;

  const handleCustomJumpSubmit = (e) => {
    e.preventDefault();
    const val = parseFloat(customJump);
    if (Number.isNaN(val)) {
      setLocalError('Enter a numeric amount in Crores (e.g. 6.50).');
      return;
    }
    setLocalError('');
    onPlaceBid(roundCrores(val));
    setCustomJump('');
  };

  const handleCustomCounterSubmit = (e) => {
    e.preventDefault();
    const val = parseFloat(customCounter);
    if (Number.isNaN(val)) {
      setLocalError('Enter a numeric counter-hike in Crores.');
      return;
    }
    setLocalError('');
    onRtmDecision('submit_counter', roundCrores(val));
  };

  const activeError = localError || bidError;

  return (
    <div className="w-full flex flex-col gap-4">
      {/* Target Watchlist Alert Banner */}
      {isWatchlisted && (
        <div className="px-4 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-400/40 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-amber-300 font-bold">
            <Star className="w-4 h-4 fill-amber-400 text-amber-400 shrink-0" />
            <span>Target Alert: {player.name} is on your Watchlist!</span>
          </div>
          <span className="text-slate-400 tabular-nums">
            Base {formatMoney(player.basePrice)}
            {userTeam ? ` · Purse ${formatMoney(userTeam.purse)}` : ''}
          </span>
        </div>
      )}

      {/* Main Broadcast Stage */}
      <div className="w-full grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* LEFT: Official Player Showcase Card */}
        <div
          className="xl:col-span-7 bg-slate-900/95 border rounded-3xl p-5 sm:p-6 relative overflow-hidden"
          style={{
            borderColor: player.tier === 1 ? 'rgba(250, 204, 21, 0.45)' : '#1E293B'
          }}
        >
          {/* Card Header */}
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-800 flex-wrap">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 flex-wrap">
              <span className="text-amber-400 font-extrabold flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 fill-amber-400" />
                <span>{player.set}</span>
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span>{player.role}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span>
                {player.flag} {player.isOverseas ? 'Overseas' : 'Indian'}
              </span>
              {rtmEnabled && prevTeam && (
                <>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="text-amber-300 font-bold">
                    RTM: {prevTeam.shortName} ({prevTeam.rtmCards} left)
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onToggleWatchlist?.(player.id)}
                className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  isWatchlisted
                    ? 'bg-amber-500/15 border-amber-400/50 text-amber-300'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                }`}
                title={isWatchlisted ? 'Remove from Watchlist' : 'Add to Target Watchlist'}
              >
                <Star className={`w-3.5 h-3.5 ${isWatchlisted ? 'fill-amber-400 text-amber-400' : ''}`} />
                <span>{isWatchlisted ? 'Watchlisted' : 'Watchlist'}</span>
              </button>

              {isHost && (
                <>
                  <button
                    type="button"
                    onClick={onTogglePause}
                    className="p-2 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-300 transition-colors border border-slate-800"
                    title={isPaused ? 'Resume Auction' : 'Pause Auction'}
                  >
                    {isPaused ? (
                      <Play className="w-4 h-4 text-amber-400 fill-amber-400" />
                    ) : (
                      <Pause className="w-4 h-4 text-slate-300" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onPassPlayer}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-300 hover:text-white text-xs font-bold transition-colors border border-slate-800 flex items-center gap-1 whitespace-nowrap"
                    title="Mark Unsold / Skip"
                  >
                    <span>Skip</span>
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Player Body */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 mt-5 items-center">
            {/* Portrait */}
            <div className="md:col-span-5 flex flex-col items-center">
              <div className="relative w-48 h-60 sm:w-52 sm:h-64 rounded-2xl overflow-hidden border border-slate-700/80 bg-gradient-to-t from-slate-950 via-slate-900 to-slate-800/80 flex items-end justify-center">
                <div
                  className="absolute inset-0 rounded-full blur-3xl opacity-35 scale-90 transition-colors duration-500"
                  style={{ backgroundColor: leadingColor }}
                />

                {(player.avatarUrl || player.image) && !imgError ? (
                  <img
                    src={player.avatarUrl || player.image}
                    alt={player.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain object-bottom relative z-10 drop-shadow-[0_12px_20px_rgba(0,0,0,0.8)]"
                    onError={() => setImgError(true)}
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center relative z-10 p-4 text-center">
                    <div className="w-20 h-20 rounded-full bg-slate-900 border-2 border-amber-400 flex items-center justify-center font-black text-2xl text-amber-400 mb-2">
                      {player.name
                        .split(' ')
                        .map((n) => n[0])
                        .join('')
                        .slice(0, 3)}
                    </div>
                    <span className="text-sm font-black text-white">{player.name}</span>
                    <span className="text-xs text-amber-400">{player.role}</span>
                  </div>
                )}

                <div className="absolute bottom-0 inset-x-0 p-3 bg-gradient-to-t from-black/95 via-black/75 to-transparent z-20 text-center">
                  <div className="text-[11px] text-amber-400 font-bold">
                    {player.country} {player.flag}
                  </div>
                  <div className="text-lg font-black text-white leading-tight">{player.name}</div>
                </div>
              </div>

              <div className="mt-2.5 text-center text-xs text-slate-400 space-y-0.5">
                <div className="text-slate-300 font-medium">{player.battingStyle}</div>
                {player.bowlingStyle && <div>{player.bowlingStyle}</div>}
              </div>
            </div>

            {/* Career Stats */}
            <div className="md:col-span-7 flex flex-col justify-center">
              <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
                <div className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Career Record</span>
                </div>

                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
                  {[
                    { id: 'ipl', label: 'IPL' },
                    { id: 'international', label: 'Intl' },
                    { id: 'domestic', label: 'T20' }
                  ].map((tabItem) => (
                    <button
                      key={tabItem.id}
                      type="button"
                      onClick={() => setStatsTab(tabItem.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap ${
                        statsTab === tabItem.id
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tabItem.label}
                    </button>
                  ))}
                </div>
              </div>

              <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
                {player.name}
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-1 line-clamp-2">{player.bio}</p>

              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mt-4 tabular-nums">
                <div className="bg-slate-950 border border-slate-800 p-2 rounded-xl text-center">
                  <div className="text-[10px] text-slate-400 font-semibold">Matches</div>
                  <div className="text-base font-black text-white">{currentStats?.matches ?? '-'}</div>
                </div>
                {currentStats?.runs !== undefined && (
                  <div className="bg-slate-950 border border-slate-800 p-2 rounded-xl text-center">
                    <div className="text-[10px] text-slate-400 font-semibold">Runs</div>
                    <div className="text-base font-black text-amber-400">{currentStats.runs}</div>
                  </div>
                )}
                {currentStats?.strikeRate !== undefined && (
                  <div className="bg-slate-950 border border-slate-800 p-2 rounded-xl text-center">
                    <div className="text-[10px] text-slate-400 font-semibold">Strike Rate</div>
                    <div className="text-base font-black text-emerald-400">{currentStats.strikeRate}</div>
                  </div>
                )}
                {currentStats?.avg !== undefined && (
                  <div className="bg-slate-950 border border-slate-800 p-2 rounded-xl text-center">
                    <div className="text-[10px] text-slate-400 font-semibold">Average</div>
                    <div className="text-base font-black text-white">{currentStats.avg}</div>
                  </div>
                )}
                {currentStats?.wickets !== undefined && (
                  <div className="bg-slate-950 border border-slate-800 p-2 rounded-xl text-center">
                    <div className="text-[10px] text-slate-400 font-semibold">Wickets</div>
                    <div className="text-base font-black text-rose-400">{currentStats.wickets}</div>
                  </div>
                )}
                {currentStats?.economy !== undefined && (
                  <div className="bg-slate-950 border border-slate-800 p-2 rounded-xl text-center">
                    <div className="text-[10px] text-slate-400 font-semibold">Economy</div>
                    <div className="text-base font-black text-sky-400">{currentStats.economy}</div>
                  </div>
                )}
                {currentStats?.highScore && (
                  <div className="bg-slate-950 border border-slate-800 p-2 rounded-xl text-center">
                    <div className="text-[10px] text-slate-400 font-semibold">Best</div>
                    <div className="text-base font-black text-white">{currentStats.highScore}</div>
                  </div>
                )}
                {currentStats?.bestBowling && (
                  <div className="bg-slate-950 border border-slate-800 p-2 rounded-xl text-center">
                    <div className="text-[10px] text-slate-400 font-semibold">Best Bowl</div>
                    <div className="text-base font-black text-white">{currentStats.bestBowling}</div>
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3.5 border-t border-slate-800 flex items-center justify-between tabular-nums">
                <div>
                  <span className="text-[11px] text-slate-400 font-semibold block">Base Price</span>
                  <span className="text-lg font-black text-slate-100">{formatMoney(player.basePrice)}</span>
                </div>
                <div className="text-right">
                  <span className="text-[11px] text-slate-400 font-semibold block">Standard Increment</span>
                  <span className="text-base font-extrabold text-amber-400">+{formatMoney(nextIncrement)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Upcoming Watchlist Queue Preview */}
          {upcomingWatchlistPlayers.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center gap-2 overflow-x-auto text-xs">
              <span className="text-amber-400 font-bold flex items-center gap-1 whitespace-nowrap shrink-0">
                <Star className="w-3.5 h-3.5 fill-amber-400" />
                <span>Your Upcoming Targets:</span>
              </span>
              {upcomingWatchlistPlayers.slice(0, 5).map((wp) => (
                <span
                  key={wp.id}
                  className="text-slate-300 bg-slate-950 border border-slate-800 px-2.5 py-0.5 rounded-lg whitespace-nowrap"
                >
                  {wp.name} ({formatMoney(wp.basePrice)})
                </span>
              ))}
            </div>
          )}
        </div>

        {/* RIGHT: Live Auctioneer Gavel, Countdown, Jump Bids & 2-Step RTM Stage */}
        <div className="xl:col-span-5 flex flex-col gap-4">
          <div
            className="bg-slate-900 border-2 rounded-3xl p-5 shadow-2xl transition-colors"
            style={{ borderColor: isRtmPhase ? '#F59E0B' : leadingColor }}
          >
            {/* Timer & Gavel */}
            <div className="flex items-center justify-between mb-3">
              <div className={`px-3.5 py-1.5 rounded-xl border font-black text-xl flex items-center gap-2 tabular-nums ${timerColor}`}>
                <Timer className="w-5 h-5" />
                <span>{isPaused ? 'PAUSED' : `${timer}s`}</span>
              </div>
              <GavelAnimation isStriking={isStriking} callOutText={callOutText} />
            </div>

            <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden mb-4">
              <div
                className={`h-full transition-all duration-700 ease-linear ${
                  timer <= 2 ? 'bg-red-500' : timer <= 4 ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
                style={{ width: `${timerPercentage}%` }}
              />
            </div>

            {/* Current Bid Display */}
            <div className="text-center py-1">
              <div className="text-xs font-semibold text-slate-400">
                {isRtmPhase ? 'Active RTM Valuation' : 'Current Highest Bid'}
              </div>
              <div className="text-3xl sm:text-4xl font-black text-amber-400 tracking-tight tabular-nums mt-0.5">
                {currentPrice === 0 ? 'No Bids Yet' : formatMoney(currentPrice)}
              </div>

              {highestBidder ? (
                <div
                  className="mt-2.5 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl border border-white/15"
                  style={{
                    backgroundColor: highestBidder.primaryColor,
                    color: highestBidder.textColor
                  }}
                >
                  <span className="font-black text-xs">{highestBidder.shortName}</span>
                  <span className="text-xs font-bold">{highestBidder.name}</span>
                  {isUserHighestBidder && (
                    <span className="text-[10px] bg-white text-slate-950 font-black px-1.5 py-0.5 rounded">
                      YOU
                    </span>
                  )}
                </div>
              ) : (
                <div className="mt-2 text-xs text-slate-400">
                  Opening bid starts at <strong className="text-slate-200">{formatMoney(player.basePrice)}</strong>
                </div>
              )}
            </div>

            {/* User Franchise Purse Strip */}
            {!isSpectator && userTeam && (
              <div className="mt-4 p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs tabular-nums">
                <div>
                  <span className="text-slate-400 block">Your Purse ({userTeam.shortName})</span>
                  <span className="font-black text-emerald-400 text-sm">{formatMoney(userTeam.purse)}</span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 block">Squad · Overseas · RTM</span>
                  <span className="font-bold text-white">
                    {userTeam.squad.length}/25 · OS {userTeam.overseasCount}/8
                    {rtmEnabled ? ` · RTM ${userTeam.rtmCards}` : ''}
                  </span>
                </div>
              </div>
            )}

            {activeError && (
              <div className="mt-3 p-2.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{activeError}</span>
              </div>
            )}

            {/* ACTION ZONE: 2-Step RTM Flow OR Standard + Jump Bidding OR Spectator */}
            <div className="mt-4">
              {isRtmPhase ? (
                <div className="p-4 rounded-2xl bg-slate-950 border border-amber-500/40 space-y-3">
                  {/* 2-Step RTM Progress Indicator */}
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className="text-amber-400 flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Right-to-Match (2-Step)</span>
                    </span>
                    <span className="text-slate-400 tabular-nums">
                      Step {roundState === 'rtm_prompt' ? '1' : roundState === 'rtm_counter' ? '2' : '3'} of 3
                    </span>
                  </div>

                  {/* Phase 1: RTM Prompt */}
                  {roundState === 'rtm_prompt' && (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-300 leading-relaxed">
                        <strong className="text-amber-400">{rtmTeam?.name}</strong> can exercise RTM on{' '}
                        <strong className="text-white">{player.name}</strong> at{' '}
                        <strong className="text-emerald-400">{formatMoney(rtmState.originalBid)}</strong> (winning bid by{' '}
                        {rtmWinnerTeam?.shortName}).
                      </p>

                      {!isSpectator && userTeam?.id === rtmState.rtmTeamId ? (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => onRtmDecision('use_rtm')}
                            className="py-3 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-colors"
                          >
                            Use RTM Card
                          </button>
                          <button
                            type="button"
                            onClick={() => onRtmDecision('decline_rtm')}
                            className="py-3 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs transition-colors"
                          >
                            Decline
                          </button>
                        </div>
                      ) : (
                        <div className="text-xs text-amber-300 font-semibold text-center py-2 bg-slate-900 rounded-xl border border-slate-800">
                          Waiting on {rtmTeam?.shortName} to decide ({timer}s)...
                        </div>
                      )}
                    </div>
                  )}

                  {/* Phase 2: Winning Bidder Final Counter-Hike */}
                  {roundState === 'rtm_counter' && (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-300 leading-relaxed">
                        <strong className="text-amber-400">{rtmTeam?.shortName}</strong> invoked RTM!{' '}
                        <strong className="text-white">{rtmWinnerTeam?.name}</strong> gets one final counter-hike offer above{' '}
                        <strong className="text-emerald-400">{formatMoney(rtmState.originalBid)}</strong>.
                      </p>

                      {!isSpectator && userTeam?.id === rtmState.winnerTeamId ? (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-3 gap-1.5">
                            {[0, 0.5, 1.0, 2.0, 3.0].map((hike) => {
                              const target = roundCrores(rtmState.originalBid + hike);
                              if (target > userTeam.purse) return null;
                              return (
                                <button
                                  key={hike}
                                  type="button"
                                  onClick={() => onRtmDecision('submit_counter', target)}
                                  className="py-2 px-2 rounded-xl bg-slate-900 hover:bg-amber-500 hover:text-slate-950 border border-slate-700 text-xs font-bold text-amber-300 transition-colors tabular-nums"
                                >
                                  {hike === 0 ? `Keep ${formatMoney(target)}` : `+${formatMoney(hike)}`}
                                </button>
                              );
                            })}
                          </div>

                          <form onSubmit={handleCustomCounterSubmit} className="flex items-center gap-2">
                            <input
                              type="number"
                              step="0.05"
                              min={rtmState.originalBid}
                              max={userTeam.purse}
                              value={customCounter}
                              onChange={(e) => setCustomCounter(e.target.value)}
                              placeholder="Final Cr"
                              className="flex-1 py-2 px-3 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white font-bold tabular-nums focus:outline-none focus:border-amber-400"
                            />
                            <button
                              type="submit"
                              className="py-2 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs whitespace-nowrap"
                            >
                              Submit Counter
                            </button>
                          </form>
                        </div>
                      ) : (
                        <div className="text-xs text-amber-300 font-semibold text-center py-2 bg-slate-900 rounded-xl border border-slate-800">
                          Waiting on {rtmWinnerTeam?.shortName} to submit final counter-hike ({timer}s)...
                        </div>
                      )}
                    </div>
                  )}

                  {/* Phase 3: RTM Team Final Match or Fold */}
                  {roundState === 'rtm_final' && (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-300 leading-relaxed">
                        <strong className="text-white">{rtmWinnerTeam?.shortName}</strong> set the final price at{' '}
                        <strong className="text-amber-400">
                          {formatMoney(rtmState.counterBid ?? rtmState.originalBid)}
                        </strong>
                        . Does <strong className="text-emerald-400">{rtmTeam?.shortName}</strong> match or fold?
                      </p>

                      {!isSpectator && userTeam?.id === rtmState.rtmTeamId ? (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => onRtmDecision('match_counter')}
                            className="py-3 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs transition-colors tabular-nums"
                          >
                            Match {formatMoney(rtmState.counterBid ?? rtmState.originalBid)}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRtmDecision('fold_counter')}
                            className="py-3 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs transition-colors"
                          >
                            Fold
                          </button>
                        </div>
                      ) : (
                        <div className="text-xs text-amber-300 font-semibold text-center py-2 bg-slate-900 rounded-xl border border-slate-800">
                          Waiting on {rtmTeam?.shortName} to match or fold ({timer}s)...
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : roundState === 'ready' ? (
                isHost ? (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={onStartRound}
                      className="w-full py-3.5 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm rounded-2xl shadow-lg transition-colors flex items-center justify-center gap-2"
                    >
                      <Play className="w-4 h-4 fill-slate-950" />
                      <span>Open Bidding for {player.name}</span>
                    </button>
                    <p className="text-[11px] text-center text-slate-400">
                      Base Price {formatMoney(player.basePrice)} · Review stats and open bidding when ready
                    </p>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 text-center text-xs text-slate-300">
                    Waiting for room host to open bidding for <strong className="text-amber-400">{player.name}</strong>...
                  </div>
                )
              ) : isSpectator ? (
                <div className="p-3.5 rounded-2xl bg-sky-950/30 border border-sky-500/30 text-center text-xs text-sky-200 flex items-center justify-center gap-2 font-semibold">
                  <Eye className="w-4 h-4 text-sky-400" />
                  <span>Spectator View · Live broadcast synced from server</span>
                </div>
              ) : isUserHighestBidder ? (
                <div className="w-full py-3.5 px-4 bg-emerald-500/15 border border-emerald-500/60 text-emerald-300 rounded-2xl text-center font-black text-sm flex items-center justify-center gap-2">
                  <Shield className="w-5 h-5 text-emerald-400" />
                  <span>You Hold the Highest Bid!</span>
                </div>
              ) : !canUserAfford ? (
                <div className="w-full py-3 px-4 bg-rose-950/40 border border-rose-500/40 text-rose-300 rounded-2xl text-center font-bold text-xs flex items-center justify-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400" />
                  <span>Insufficient Purse for {formatMoney(nextPrice)}</span>
                </div>
              ) : isOverseasBlocked ? (
                <div className="w-full py-3 px-4 bg-rose-950/40 border border-rose-500/40 text-rose-300 rounded-2xl text-center font-bold text-xs flex items-center justify-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400" />
                  <span>Overseas Cap (8/8) Reached</span>
                </div>
              ) : isSquadFull ? (
                <div className="w-full py-3 px-4 bg-rose-950/40 border border-rose-500/40 text-rose-300 rounded-2xl text-center font-bold text-xs flex items-center justify-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400" />
                  <span>Squad Limit (25/25) Reached</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {/* Standard Next Bid Button */}
                  <button
                    type="button"
                    onClick={() => onPlaceBid(null)}
                    disabled={isPaused}
                    className="w-full py-3.5 px-4 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-black text-base rounded-2xl shadow-lg transition-colors flex items-center justify-center gap-2 tabular-nums"
                  >
                    <Zap className="w-5 h-5 fill-slate-950" />
                    <span>
                      {currentPrice === 0
                        ? `Open Bid · ${formatMoney(player.basePrice)}`
                        : `Bid ${formatMoney(nextPrice)} (+${formatMoney(nextIncrement)})`}
                    </span>
                  </button>

                  {/* Jump Bid Controls */}
                  {jumpOptions.length > 0 && (
                    <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
                        <span className="flex items-center gap-1 text-amber-400">
                          <ArrowUpRight className="w-3.5 h-3.5" />
                          <span>Jump Bid</span>
                        </span>
                        <span>Skip straight to a higher price</span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5">
                        {jumpOptions.map((opt) => (
                          <button
                            key={opt.amount}
                            type="button"
                            disabled={isPaused}
                            onClick={() => onPlaceBid(opt.amount)}
                            className="py-1.5 px-1 rounded-xl bg-slate-900 hover:bg-amber-500 hover:text-slate-950 border border-slate-700 text-[11px] font-extrabold text-amber-300 transition-colors tabular-nums"
                            title={`Jump directly to ${formatMoney(opt.amount)}`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <form onSubmit={handleCustomJumpSubmit} className="flex items-center gap-1.5">
                        <input
                          type="number"
                          step="0.05"
                          min={nextPrice}
                          max={userTeam?.purse}
                          value={customJump}
                          onChange={(e) => setCustomJump(e.target.value)}
                          placeholder={`Custom Cr (min ${nextPrice.toFixed(2)})`}
                          className="flex-1 py-1.5 px-2.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400 tabular-nums"
                        />
                        <button
                          type="submit"
                          disabled={isPaused || !customJump}
                          className="py-1.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-black text-xs whitespace-nowrap"
                        >
                          Jump
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Live Bidding Feed */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3.5 flex-1 max-h-52 overflow-y-auto">
            <div className="text-xs font-bold text-slate-400 mb-2 flex items-center justify-between">
              <span>Live Bidding Feed</span>
              <span className="text-[11px] text-slate-500 tabular-nums">{bidHistory.length} bids</span>
            </div>
            <div className="space-y-1.5">
              {bidHistory.length === 0 ? (
                <div className="text-xs text-slate-500 text-center py-4">Waiting for opening bid...</div>
              ) : (
                bidHistory.slice(0, 8).map((bid, i) => (
                  <div
                    key={bid.id || i}
                    className="text-xs flex items-center justify-between p-2 rounded-xl bg-slate-950/70 border border-slate-800/70"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-6 h-5 rounded-md flex items-center justify-center font-black text-[10px] shrink-0"
                        style={{
                          backgroundColor: bid.team.primaryColor,
                          color: bid.team.textColor
                        }}
                      >
                        {bid.team.shortName}
                      </span>
                      <span className="font-semibold text-slate-200 truncate">{bid.team.name}</span>
                      {bid.isJump && (
                        <span className="text-[10px] font-black text-amber-400 shrink-0">JUMP</span>
                      )}
                    </div>
                    <span className="font-black text-amber-400 tabular-nums shrink-0 ml-2">
                      {formatMoney(bid.amount)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
