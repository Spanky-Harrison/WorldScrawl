// One wait for a side call. The caller owns the timer. A late answer is dropped here,
// even when the provider cannot abort the request.

/**
 * Race `promise` against `timeout` ms and an optional abort `signal`. The promise's own rejection is returned, not thrown.
 * A `timeout` that is 0, null or not finite sets no timer (the caller waits for the answer or an abort). An aborted signal
 * answers {aborted: true}; the promise's late answer is dropped.
 */
export function ownedCall(promise, timeout, signal = null) {
    let timer, onAbort;
    const settled = Promise.resolve(promise).then(raw => ({ raw }), error => ({ error }));
    const racers = [settled];
    if (Number.isFinite(timeout) && timeout > 0) racers.push(new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), timeout); }));
    if (signal) racers.push(new Promise(resolve => {
        if (signal.aborted) return resolve({ aborted: true });
        onAbort = () => resolve({ aborted: true });
        signal.addEventListener('abort', onAbort, { once: true });
    }));
    return Promise.race(racers).finally(() => { clearTimeout(timer); if (signal && onAbort) signal.removeEventListener('abort', onAbort); });
}

/** Plain words for a timeout of `ms` ("3 minutes", "45 seconds"), for the failure a card shows. */
export const timeoutText = ms => {
    const min = Math.round(ms / 60000);
    return ms >= 60000 ? `${min} minute${min === 1 ? '' : 's'}` : `${Math.round(ms / 1000)} seconds`;
};
