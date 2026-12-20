export const offlineAccessDuration = 35 * 24 * 60 * 60 * 1000;

export function offlineAccessVerification(nonce: string, checkedAt = Date.now()) {
  return {nonce, checkedAt, expiresAt: checkedAt + offlineAccessDuration};
}
