export type DeviceMode = "NORMAL" | "ECONOMY" | "OFFLINE";

export function optionalRefreshMode(online: boolean, saveData: boolean, pressured: boolean): DeviceMode {
  return !online ? "OFFLINE" : saveData || pressured ? "ECONOMY" : "NORMAL";
}

// Scope: optional read-only settings refreshes on one authenticated tab.
// No timers, retries, persistence, mutations or effect on the multiplayer channel.
export function optionalRefreshGovernor(now: () => number) {
  let last = Number.NEGATIVE_INFINITY;
  let delayUntil = Number.NEGATIVE_INFINITY;
  let pressure = 0;
  let inFlight = false;
  return {
    tryStart(online: boolean, visible: boolean, saveData: boolean) {
      const t = now();
      const mode = optionalRefreshMode(online, saveData, t < delayUntil);
      const interval = mode === "ECONOMY" ? 120_000 : 30_000;
      if (mode === "OFFLINE" || !visible || inFlight || t < delayUntil || t - last < interval) return false;
      inFlight = true;
      last = t;
      return true;
    },
    finish(status?: number) {
      if (!inFlight) return;
      inFlight = false;
      if (status === 429 || status === 503) {
        pressure = Math.min(4, pressure + 1);
        delayUntil = now() + Math.min(600_000, 120_000 * (2 ** (pressure - 1)));
      } else if (status === 200) {
        pressure = 0;
        delayUntil = Number.NEGATIVE_INFINITY;
      }
    },
  };
}

export function deviceRequestsDataSaving(value: Navigator): boolean {
  return (value as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData === true;
}

// Legacy fallback only: healthy WebSocket rooms never invoke this governor.
export function roomFallbackGovernor(now:()=>number,jitter:()=>number=()=>0){
 // The first foreground refresh must not wait an entire idle interval.
 let due=now()+5000,pending=false,failures=0;
 return {
  delay(){return Math.max(0,due-now())},
  tryStart(online:boolean,visible:boolean){
   if(!online||!visible||pending||now()<due)return false;
   pending=true;return true;
  },
  finish(active:boolean,pressure?:{retryAfterMs?:number}){
   if(!pending)return;
   pending=false;
   if(!pressure){failures=0;due=now()+(active?5000:10000);return}
   failures=Math.min(5,failures+1);
   const hint=Number.isFinite(pressure.retryAfterMs)?Math.max(0,pressure.retryAfterMs??0):0;
   const offset=Math.max(0,Math.min(999,jitter()));
   due=now()+Math.max(hint,Math.min(120000,10000*2**(failures-1))+offset);
  }
 };
}
