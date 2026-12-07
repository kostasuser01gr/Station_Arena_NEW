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
