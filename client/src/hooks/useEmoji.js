/**
 * useEmoji — transient floating emoji reactions.
 *
 * Each reaction is auto-removed once its animation has run. Pending timers are
 * tracked so unmounting mid-animation cannot fire setState on a dead component.
 *
 * @typedef {import('../types').EmojiReaction} EmojiReaction
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import eventBus from '../core/eventBus';
import { config } from '../config';
import { BUS } from '../constants/events';
import { useBusSubscriptions } from './useBusSubscriptions';

/**
 * @returns {{
 *   reactions: EmojiReaction[],
 *   sendEmoji: (emoji: string, senderName: string) => void
 * }}
 */
export function useEmoji() {
  /** @type {[EmojiReaction[], Function]} */
  const [reactions, setReactions] = useState([]);
  /** Timer ids for reactions still animating. */
  const expiryTimersRef = useRef(new Set());

  useBusSubscriptions(() => [
    [BUS.EMOJI_RECEIVED, (reaction) => {
      setReactions((prev) => [...prev, reaction]);

      const timerId = setTimeout(() => {
        expiryTimersRef.current.delete(timerId);
        setReactions((prev) => prev.filter((item) => item.id !== reaction.id));
      }, config.ui.emojiLifetimeMs);

      expiryTimersRef.current.add(timerId);
    }]
  ]);

  // Cancel any in-flight expiry timers when the component goes away.
  useEffect(() => {
    const timers = expiryTimersRef.current;
    return () => {
      timers.forEach((timerId) => clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const sendEmoji = useCallback((emoji, senderName) => {
    eventBus.emit(BUS.EMOJI_SEND, { emoji, senderName });
  }, []);

  return { reactions, sendEmoji };
}
