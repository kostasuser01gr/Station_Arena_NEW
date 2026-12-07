// Device-only validation: a response belongs to the identity that initiated it.
export function acceptsPreferenceReceipt(activeProfile: string|null, requestProfile: string, currentRevision: number|null, incomingRevision: number) {
  return activeProfile === requestProfile && Number.isSafeInteger(incomingRevision) &&
    incomingRevision >= 0 && (currentRevision === null || incomingRevision >= currentRevision);
}
