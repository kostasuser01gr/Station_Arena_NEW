// Device/tab-local navigation hint only. The server still authorizes each snapshot.
const key=(id:string)=>'station-arena-open:room-view:'+id;
export function lastRoomViewed(id:string):string|null {
 try { const room=sessionStorage.getItem(key(id));return room&&/^[a-f0-9]{24}$/.test(room)?room:null; } catch{return null}
}
export function rememberRoomViewed(id:string,room:string|null) {
 try {if(room)sessionStorage.setItem(key(id),room);else sessionStorage.removeItem(key(id));}catch{/* No local storage permission does not affect room membership. */}
}
