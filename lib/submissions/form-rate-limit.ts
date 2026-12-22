import 'server-only';
import { formDelivery } from '@/config/form-delivery';

/**
 * Best-effort limit per visitor address, kept in memory per server instance.
 * Addresses are not stored anywhere else.
 */
const attempts = new Map<string, { count: number; resetAt: number }>();

export function resetFormRateLimit(): void {
  attempts.clear();
}

export function allowFormAttempt(address: string, now = Date.now()): boolean {
  const { windowMs, maxAttempts } = formDelivery.rateLimit;
  if (attempts.size > 5000) {
    for (const [key, entry] of attempts) {
      if (entry.resetAt <= now) attempts.delete(key);
    }
  }
  const entry = attempts.get(address);
  if (!entry || entry.resetAt <= now) {
    attempts.set(address, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= maxAttempts;
}
