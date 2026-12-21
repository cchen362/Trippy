// Plan 41 W2: the clock Today reads. In production it is the real time. In development a browser can be
// put at any moment of a trip by setting localStorage['trippy.todayClock'] to an instant with an offset,
// for example 2027-01-23T19:30+08:00. The override sits wholly behind import.meta.env.DEV, so Vite
// removes it, and its key, from the production bundle.

const WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/;

// A date for an ISO instant that names its offset; null for anything else (a bare local time would be
// read in the device's zone, which is the thing the override exists to avoid).
export function parseClockOverride(value) {
  if (typeof value !== 'string' || !WITH_OFFSET.test(value.trim())) return null;
  const parsed = new Date(value.trim());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

let reportedBadOverride = false;

export function todayNow() {
  if (import.meta.env.DEV) {
    const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem('trippy.todayClock');
    if (stored) {
      const parsed = parseClockOverride(stored);
      if (parsed) return parsed;
      if (!reportedBadOverride) {
        reportedBadOverride = true;
        console.error(`trippy.todayClock is not an ISO instant with an offset (got "${stored}"); using the real time.`);
      }
    }
  }
  return new Date();
}
