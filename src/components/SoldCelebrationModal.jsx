import React, { useEffect, useState } from 'react';
import confetti from 'canvas-confetti';
import { formatMoney } from '../utils/rules';
import { ArrowRight, Award, AlertCircle, Sparkles } from 'lucide-react';

export default function SoldCelebrationModal({
  player,
  winningTeam,
  soldPrice,
  wasSold = true,
  resolutionType = 'standard',
  isHost = false,
  onClose
}) {
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
    if (!wasSold || !winningTeam) return;

    const c1 = winningTeam.primaryColor;
    const c2 = winningTeam.secondaryColor || '#FFD700';

    confetti({
      particleCount: 90,
      spread: 70,
      origin: { y: 0.6 },
      colors: [c1, c2, '#FFD700', '#FFFFFF']
    });

    const timeout = setTimeout(() => {
      confetti({
        particleCount: 55,
        angle: 60,
        spread: 55,
        origin: { x: 0 },
        colors: [c1, c2, '#FFD700']
      });
      confetti({
        particleCount: 55,
        angle: 120,
        spread: 55,
        origin: { x: 1 },
        colors: [c1, c2, '#FFD700']
      });
    }, 250);

    return () => clearTimeout(timeout);
  }, [wasSold, winningTeam, player?.id]);

  if (!player) return null;

  // UNSOLD Overlay
  if (!wasSold || !winningTeam) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
        <div className="relative w-full max-w-md rounded-3xl overflow-hidden border border-slate-700 bg-slate-950 text-center p-6 sm:p-8 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="w-7 h-7 text-rose-400" />
          </div>
          <div className="text-xs font-extrabold tracking-widest text-rose-400 uppercase">Unsold</div>
          <h2 className="text-3xl font-black text-white mt-1">{player.name}</h2>
          <p className="text-xs text-slate-400 mt-1">
            {player.role} · {player.country} {player.flag} · Base {formatMoney(player.basePrice)}
          </p>

          <div className="mt-6">
            {isHost ? (
              <button
                type="button"
                onClick={onClose}
                className="w-full py-3.5 px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 transition-colors"
              >
                <span>Next Player</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <div className="py-3 px-4 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-400 font-semibold">
                Waiting for host to bring up the next player...
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const stampText =
    resolutionType === 'rtm_matched'
      ? 'RTM MATCHED!'
      : resolutionType === 'rtm_counter_won'
      ? 'COUNTER-HIKE WON!'
      : 'SOLD!';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
      <div
        className="relative w-full max-w-lg rounded-3xl overflow-hidden shadow-2xl border-2 text-center p-6 sm:p-8"
        style={{
          background: 'linear-gradient(180deg, #090D16 0%, #030712 100%)',
          borderColor: winningTeam.primaryColor,
          boxShadow: `0 0 50px ${winningTeam.primaryColor}44`
        }}
      >
        <div
          className="absolute top-0 left-0 right-0 h-2"
          style={{ background: winningTeam.jerseyBg || winningTeam.primaryColor }}
        />

        <div className="inline-flex items-center gap-2 bg-amber-400 text-slate-950 font-black text-2xl sm:text-3xl tracking-wide px-6 py-1.5 rounded-xl mb-4">
          {resolutionType !== 'standard' && <Sparkles className="w-6 h-6" />}
          <span>{stampText}</span>
        </div>

        <div className="text-xs font-semibold text-slate-400 flex items-center justify-center gap-1.5 mb-1">
          <Award className="w-3.5 h-3.5 text-amber-400" />
          <span>
            {player.role} · {player.country} {player.flag}
          </span>
        </div>

        <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight">{player.name}</h2>

        <div className="mt-5 p-4 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-left">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center shadow font-black text-sm p-1.5 shrink-0"
              style={{ backgroundColor: winningTeam.primaryColor, color: winningTeam.textColor }}
            >
              {winningTeam.logo && !logoFailed ? (
                <img
                  src={winningTeam.logo}
                  alt={winningTeam.shortName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <span>{winningTeam.shortName}</span>
              )}
            </div>
            <div>
              <div className="text-[11px] text-slate-400 font-semibold">Signed by</div>
              <div className="text-base font-extrabold text-white">{winningTeam.name}</div>
            </div>
          </div>

          <div className="text-right tabular-nums">
            <div className="text-[11px] text-slate-400 font-semibold">Final Price</div>
            <div className="text-2xl font-black text-amber-400">{formatMoney(soldPrice)}</div>
          </div>
        </div>

        <div className="mt-6">
          {isHost ? (
            <button
              type="button"
              onClick={onClose}
              className="w-full py-3.5 px-6 rounded-xl font-black text-sm flex items-center justify-center gap-2 transition-opacity hover:opacity-90"
              style={{
                backgroundColor: winningTeam.primaryColor,
                color: winningTeam.textColor
              }}
            >
              <span>Continue to Next Player</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <div className="py-3 px-4 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-400 font-semibold">
              Waiting for host to bring up the next player...
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
