import React from 'react';
import { buildKanjiRubySegments } from '../utils/japaneseRuby';

interface KanjiRubyTextProps {
  text: string;
  furigana?: string;
  className?: string;
  rtClassName?: string;
  style?: React.CSSProperties;
}

/**
 * Renders Japanese text with `<rt>` Furigana strictly anchored ONLY above
 * Kanji characters (never above okurigana, hiragana, katakana, or English).
 * Handles multi-Kanji words cleanly (e.g. "砕[くだ]け散[ち]った", "青春[せいしゅん]").
 */
export const KanjiRubyText: React.FC<KanjiRubyTextProps> = React.memo(({
  text,
  furigana,
  className = '',
  rtClassName = 'text-[10px] font-mono font-bold text-pink-400 leading-none select-none',
  style,
}) => {
  const segments = buildKanjiRubySegments(text, furigana);

  return (
    <span className="inline-flex flex-wrap items-end justify-center leading-none" style={style}>
      {segments.map((seg, idx) =>
        seg.rt ? (
          <ruby key={idx} className="inline-flex flex-col-reverse items-center justify-end">
            <span className={className}>{seg.text}</span>
            <rt className={rtClassName}>{seg.rt}</rt>
          </ruby>
        ) : (
          <span key={idx} className={className}>
            {seg.text}
          </span>
        )
      )}
    </span>
  );
});

KanjiRubyText.displayName = 'KanjiRubyText';
