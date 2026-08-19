/**
 * PeerRegistry — bookkeeping for everything held per remote peer.
 *
 * In a mesh call each participant keeps one RTCPeerConnection, one
 * RTCDataChannel and one video RTCRtpSender per *other* participant. Three
 * parallel Maps kept in sync by hand is how peers leak; centralising them here
 * means `delete(remoteId)` cannot forget one.
 */

class PeerRegistry {
  constructor() {
    /** @type {Map<string, RTCPeerConnection>} */
    this._connections = new Map();
    /** @type {Map<string, RTCDataChannel>} */
    this._dataChannels = new Map();
    /**
     * Video senders, retained so screen sharing can swap the outgoing track
     * with `replaceTrack()` — which avoids a full SDP renegotiation.
     * @type {Map<string, RTCRtpSender>}
     */
    this._videoSenders = new Map();
  }

  /** @param {string} remoteId @param {RTCPeerConnection} pc @returns {void} */
  setConnection(remoteId, pc) {
    this._connections.set(remoteId, pc);
  }

  /** @param {string} remoteId @returns {RTCPeerConnection|undefined} */
  getConnection(remoteId) {
    return this._connections.get(remoteId);
  }

  /** @returns {string[]} Ids of every tracked peer. */
  get peerIds() {
    return [...this._connections.keys()];
  }

  /** @param {string} remoteId @param {RTCDataChannel} channel @returns {void} */
  setDataChannel(remoteId, channel) {
    this._dataChannels.set(remoteId, channel);
  }

  /** @param {string} remoteId @returns {void} */
  deleteDataChannel(remoteId) {
    this._dataChannels.delete(remoteId);
  }

  /** @returns {RTCDataChannel[]} Every tracked channel, open or not. */
  get dataChannels() {
    return [...this._dataChannels.values()];
  }

  /** @param {string} remoteId @param {RTCRtpSender} sender @returns {void} */
  setVideoSender(remoteId, sender) {
    this._videoSenders.set(remoteId, sender);
  }

  /** @param {string} remoteId @returns {RTCRtpSender|undefined} */
  getVideoSender(remoteId) {
    return this._videoSenders.get(remoteId);
  }

  /** @returns {RTCRtpSender[]} Video senders across all peers. */
  get videoSenders() {
    return [...this._videoSenders.values()];
  }

  /**
   * Forget every record for a peer. Does not close the connection — that is the
   * caller's job, so teardown order stays explicit.
   *
   * @param {string} remoteId
   * @returns {void}
   */
  delete(remoteId) {
    this._connections.delete(remoteId);
    this._dataChannels.delete(remoteId);
    this._videoSenders.delete(remoteId);
  }
}

export default PeerRegistry;
