/**
 * useChat — chat transcript and unread badge state.
 *
 * History lives only here, for the lifetime of the tab: messages travel
 * peer-to-peer and are never persisted, so a reload starts an empty transcript.
 *
 * @typedef {import('../types').ChatMessage} ChatMessage
 */

import { useState, useCallback } from 'react';
import eventBus from '../core/eventBus';
import { BUS } from '../constants/events';
import { useBusSubscriptions } from './useBusSubscriptions';

/**
 * @returns {{
 *   messages: ChatMessage[],
 *   unreadCount: number,
 *   isOpen: boolean,
 *   sendMessage: (text: string, senderName: string) => void,
 *   openChat: () => void,
 *   closeChat: () => void,
 *   toggleChat: () => void
 * }}
 */
export function useChat() {
  /** @type {[ChatMessage[], Function]} */
  const [messages, setMessages] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);

  useBusSubscriptions(() => [
    [BUS.CHAT_RECEIVED, (message) => {
      setMessages((prev) => [...prev, message]);
      // Locally echoed messages are already visible to their author.
      if (!message.isLocal) setUnreadCount((prev) => prev + 1);
    }]
  ]);

  const sendMessage = useCallback((text, senderName) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    eventBus.emit(BUS.CHAT_SEND, { text: trimmed, senderName });
  }, []);

  const openChat = useCallback(() => {
    setIsOpen(true);
    setUnreadCount(0);
  }, []);

  const closeChat = useCallback(() => setIsOpen(false), []);

  const toggleChat = useCallback(() => {
    setIsOpen((prev) => {
      if (!prev) setUnreadCount(0);
      return !prev;
    });
  }, []);

  return { messages, unreadCount, isOpen, sendMessage, openChat, closeChat, toggleChat };
}
