/**
 * useLocalStream — exposes the local camera/mic stream to React.
 *
 * Acquisition is triggered explicitly rather than on mount, so the browser's
 * permission prompt appears at a moment the UI controls.
 */

import { useState, useCallback } from 'react';
import webrtcManager from '../core/webrtc';
import { BUS } from '../constants/events';
import { useBusSubscriptions } from './useBusSubscriptions';

/**
 * @returns {{
 *   localStream: MediaStream|null,
 *   mediaError: string|null,
 *   acquire: (constraints?: MediaStreamConstraints) => Promise<MediaStream|null>
 * }}
 */
export function useLocalStream() {
  const [localStream, setLocalStream] = useState(/** @type {MediaStream|null} */ (null));
  const [mediaError, setMediaError] = useState(/** @type {string|null} */ (null));

  useBusSubscriptions(() => [
    [BUS.MEDIA_LOCAL_STREAM_READY, ({ stream }) => setLocalStream(stream)],
    [BUS.MEDIA_ERROR, ({ error }) => setMediaError(error)]
  ]);

  const acquire = useCallback(
    (constraints) => webrtcManager.acquireLocalStream(constraints),
    []
  );

  return { localStream, mediaError, acquire };
}
