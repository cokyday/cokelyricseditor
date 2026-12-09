import React, { useState, useRef, useEffect } from 'react';
import { formatSeconds, parseFormattedSeconds } from '../utils/audioHelpers';

interface InlineEditableTimeProps {
  value: number;
  onCommit: (newSeconds: number) => void;
  className?: string;
  inputClassName?: string;
  title?: string;
  disabled?: boolean;
}

export const InlineEditableTime: React.FC<InlineEditableTimeProps> = ({
  value,
  onCommit,
  className = '',
  inputClassName = '',
  title = 'Click to edit time (MM:SS.xx or seconds)',
  disabled = false,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const startEditing = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled) return;
    setDraft(formatSeconds(value));
    setIsEditing(true);
  };

  const commit = () => {
    setIsEditing(false);
    const parsed = parseFormattedSeconds(draft);
    if (parsed !== null && !isNaN(parsed) && parsed >= 0) {
      if (Math.abs(parsed - value) >= 0.001) {
        onCommit(parsed);
      }
    }
  };

  const cancel = () => {
    setIsEditing(false);
    setDraft(formatSeconds(value));
  };

  if (isEditing) {
    return (
      <input
        ref={inputRef}
        type="text"
        value={draft}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancel();
          }
        }}
        className={`w-[68px] bg-zinc-950 text-white font-mono text-[11px] font-bold px-1.5 py-0.5 rounded border border-pink-500/70 focus:outline-none focus:ring-1 focus:ring-pink-400 text-center ${inputClassName}`}
        aria-label="Edit timestamp"
      />
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={startEditing}
      onMouseDown={(e) => e.stopPropagation()}
      className={`font-mono font-bold hover:underline decoration-dotted underline-offset-2 rounded px-1 py-0.5 transition-colors ${
        disabled ? 'cursor-default opacity-60' : 'cursor-pointer hover:bg-zinc-800/80'
      } ${className}`}
      title={title}
    >
      {formatSeconds(value)}
    </button>
  );
};
