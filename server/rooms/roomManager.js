/**
 * RoomManager — authoritative in-memory registry of rooms and participants.
 *
 * This is the ONLY place room state lives. It is deliberately storage-agnostic:
 * swapping the two Maps for Redis (required once the server runs more than one
 * instance) means reimplementing this class and nothing else.
 *
 * @typedef {import('../types').Participant} Participant
 * @typedef {import('../types').PeerInfo} PeerInfo
 */

class RoomManager {
  constructor() {
    /**
     * roomId → (socketId → participant metadata).
     * @type {Map<string, Map<string, Participant>>}
     */
    this._rooms = new Map();

    /**
     * Reverse index socketId → roomId, so `getRoomBySocket` is O(1) instead of
     * scanning every room on every disconnect.
     * @type {Map<string, string>}
     */
    this._socketToRoom = new Map();
  }

  /**
   * Add a participant, creating the room if it does not exist.
   *
   * Returns the peers that were **already** in the room, which is exactly the
   * set the joiner must send WebRTC offers to.
   *
   * @param {string} roomId
   * @param {string} socketId
   * @param {string} displayName
   * @returns {PeerInfo[]} Peers present before this join (empty for the first joiner).
   */
  join(roomId, socketId, displayName) {
    const room = this._ensureRoom(roomId);
    const existingPeers = this.listPeers(roomId);

    room.set(socketId, { displayName });
    this._socketToRoom.set(socketId, roomId);

    return existingPeers;
  }

  /**
   * Remove a participant, deleting the room once it is empty.
   *
   * @param {string} roomId
   * @param {string} socketId
   * @returns {boolean} `true` if the room still has participants afterwards.
   */
  leave(roomId, socketId) {
    const room = this._rooms.get(roomId);
    this._socketToRoom.delete(socketId);

    if (!room) return false;

    room.delete(socketId);
    if (room.size === 0) {
      this._rooms.delete(roomId);
      return false;
    }
    return true;
  }

  /**
   * Look up which room a socket belongs to.
   *
   * A socket is tracked in exactly one room; a second `join` re-points the index
   * at the newer room (the client never does this).
   *
   * @param {string} socketId
   * @returns {string|null} The room id, or `null` if the socket is in no room.
   */
  getRoomBySocket(socketId) {
    return this._socketToRoom.get(socketId) ?? null;
  }

  /**
   * @param {string} roomId
   * @returns {number} Current participant count (0 for an unknown room).
   */
  getParticipantCount(roomId) {
    return this._rooms.get(roomId)?.size ?? 0;
  }

  /**
   * @param {string} roomId
   * @returns {PeerInfo[]} Every participant currently in the room.
   */
  listPeers(roomId) {
    const room = this._rooms.get(roomId);
    if (!room) return [];
    return Array.from(room, ([socketId, meta]) => ({
      socketId,
      displayName: meta.displayName
    }));
  }

  /** @returns {{ rooms: number, participants: number }} Snapshot for health checks. */
  getStats() {
    let participants = 0;
    for (const room of this._rooms.values()) participants += room.size;
    return { rooms: this._rooms.size, participants };
  }

  /**
   * Fetch a room's participant map, creating it on first use.
   * @param {string} roomId
   * @returns {Map<string, Participant>}
   */
  _ensureRoom(roomId) {
    let room = this._rooms.get(roomId);
    if (!room) {
      room = new Map();
      this._rooms.set(roomId, room);
    }
    return room;
  }
}

module.exports = { RoomManager };
