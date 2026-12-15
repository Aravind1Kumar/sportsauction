import React, { useState, useEffect, useRef } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';

const QUICK_REACTIONS = ['🔥', '🔨', '💰', '🤯', '👏', '😂'];

export default function WarRoomChat({
  messages = [],
  typingUsers = [],
  recentReactions = [],
  currentClientId,
  onSendMessage,
  onTypingChange,
  onSendReaction,
  title = 'War Room Chat',
  compact = false,
  onClose = null
}) {
  const [inputText, setInputText] = useState('');
  const endRef = useRef(null);
  const typingTimerRef = useRef(null);
  const isTypingRef = useRef(false);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (isTypingRef.current && onTypingChange) {
        onTypingChange(false);
      }
    };
  }, [onTypingChange]);

  const handleInputChange = (e) => {
    const val = e.target.value;
    setInputText(val);

    if (!onTypingChange) return;
    if (val.trim().length > 0) {
      if (!isTypingRef.current) {
        isTypingRef.current = true;
        onTypingChange(true);
      }
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => {
        isTypingRef.current = false;
        onTypingChange(false);
      }, 2200);
    } else if (isTypingRef.current) {
      isTypingRef.current = false;
      onTypingChange(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed) return;
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    if (isTypingRef.current && onTypingChange) {
      isTypingRef.current = false;
      onTypingChange(false);
    }
    onSendMessage?.(trimmed);
    setInputText('');
  };

  const otherTypers = typingUsers.filter((u) => u.clientId !== currentClientId);
  const typingLabel =
    otherTypers.length === 1
      ? `${otherTypers[0].name}${otherTypers[0].teamShortName ? ` (${otherTypers[0].teamShortName})` : ''} is typing...`
      : otherTypers.length === 2
      ? `${otherTypers[0].name} and ${otherTypers[1].name} are typing...`
      : otherTypers.length > 2
      ? `${otherTypers.length} people are typing...`
      : '';

  return (
    <div
      className={`bg-slate-900 border border-slate-800 rounded-2xl flex flex-col overflow-hidden relative ${
        compact ? 'h-[360px]' : 'h-full min-h-[380px] max-h-[600px]'
      }`}
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between bg-slate-950/70 shrink-0">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-amber-400" />
          <span className="text-xs font-extrabold tracking-wide text-white">{title}</span>
          <span className="text-[11px] text-slate-400 tabular-nums">· {messages.length}</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            aria-label="Close chat"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Live Floating Reaction Strip */}
      {recentReactions.length > 0 && (
        <div className="px-3 py-1.5 border-b border-slate-800/70 bg-slate-950/50 flex items-center gap-2 overflow-x-auto shrink-0">
          {recentReactions.slice(-5).map((rx) => (
            <div
              key={rx.id}
              className="flex items-center gap-1.5 text-[11px] text-slate-300 bg-slate-900 border border-slate-800 px-2 py-0.5 rounded-lg whitespace-nowrap animate-fadeIn"
            >
              <span className="text-sm">{rx.emoji}</span>
              <span className="font-semibold text-slate-200">{rx.teamShortName || rx.senderName}</span>
            </div>
          ))}
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {messages.length === 0 ? (
          <div className="text-xs text-slate-500 text-center py-8">
            No messages yet. Say hello to the room!
          </div>
        ) : (
          messages.map((msg, idx) => (
            <div
              key={msg.id || idx}
              className={`text-xs p-2.5 rounded-xl border ${
                msg.isSystem
                  ? 'bg-slate-950/50 border-slate-800/60 text-slate-300'
                  : 'bg-slate-950 border-slate-800/90 text-slate-100'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] mb-0.5">
                <span
                  className="font-bold truncate"
                  style={{
                    color: msg.isSystem ? '#94A3B8' : msg.teamColor || '#FBBF24'
                  }}
                >
                  {msg.sender}
                </span>
                <span className="text-[10px] text-slate-500 shrink-0 tabular-nums">{msg.time}</span>
              </div>
              <div className="text-slate-200 leading-relaxed break-words">{msg.text}</div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {/* Typing Indicator */}
      <div className="px-3.5 h-5 flex items-center text-[11px] text-amber-400/90 bg-slate-950/30 shrink-0">
        {typingLabel && <span className="truncate">{typingLabel}</span>}
      </div>

      {/* Quick Reactions Bar */}
      <div className="px-3 py-2 border-t border-slate-800/80 bg-slate-950/60 flex items-center justify-between gap-1 shrink-0">
        {QUICK_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => onSendReaction?.(emoji)}
            className="flex-1 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-sm transition-transform active:scale-90"
            title={`Send ${emoji} reaction`}
          >
            {emoji}
          </button>
        ))}
      </div>

      {/* Input Form */}
      <form onSubmit={handleSubmit} className="p-2.5 border-t border-slate-800 bg-slate-950 flex items-center gap-2 shrink-0">
        <input
          type="text"
          maxLength={300}
          placeholder="Message the war room..."
          value={inputText}
          onChange={handleInputChange}
          className="flex-1 py-2 px-3 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
        />
        <button
          type="submit"
          disabled={!inputText.trim()}
          className="p-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 transition-colors shrink-0"
          aria-label="Send message"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
