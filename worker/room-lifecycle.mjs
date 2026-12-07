// D1 owns room lifetime. Reads, reconnects and individual browser sleep never mutate it.
export const ROOM_IDLE_MS=24*60*60*1000;
export const roomExpiresAt=r=>Math.max(r.created,r.deadline)+ROOM_IDLE_MS;
export const liveRoomSql=(prefix='')=>`MAX(${prefix}created,${prefix}deadline)>=?`;
