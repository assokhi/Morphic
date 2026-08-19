/**
 * useScreenShare — reflects screen-share state into React.
 *
 * State is derived from bus events rather than from the toggle call, so the
 * flag stays correct when the browser's own "Stop sharing" bar ends the capture.
 */

import { useState, useCallback } from 'react';
import eventBus from '../core/eventBus';
import { BUS } from '../constants/events';
import { useBusSubscriptions } from './useBusSubscriptions';

/**
 * @returns {{ isSharing: boolean, toggleScreenShare: () => void }}
 */
export function useScreenShare() {
  const [isSharing, setIsSharing] = useState(false);

  useBusSubscriptions(() => [
    [BUS.SCREENSHARE_STARTED, () => setIsSharing(true)],
    [BUS.SCREENSHARE_STOPPED, () => setIsSharing(false)]
  ]);

  const toggleScreenShare = useCallback(() => eventBus.emit(BUS.UI_TOGGLE_SCREENSHARE), []);

  return { isSharing, toggleScreenShare };
}
