/**
 * Plugin registry — the list of optional features loaded at startup.
 *
 * Adding a feature means writing a plugin and appending it here; removing one
 * means deleting a line. The core never references these modules directly.
 */

import chatPlugin from './chatPlugin';
import emojiPlugin from './emojiPlugin';
import screenSharePlugin from './screenSharePlugin';

/**
 * Plugins registered on mount, in order.
 * @type {import('../types').Plugin[]}
 */
export const defaultPlugins = [screenSharePlugin, chatPlugin, emojiPlugin];

export { chatPlugin, emojiPlugin, screenSharePlugin };
export { createDataChannelPlugin } from './createDataChannelPlugin';
