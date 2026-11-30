import { useEffect, useState } from 'react';

/** The clock now, in whole Unix seconds: what core takes as `now`. */
export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/** The clock in whole Unix seconds (nowSeconds), ticking every intervalMs. */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const id = setInterval(() => setNow(nowSeconds()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
