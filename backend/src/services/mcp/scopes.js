// Plan 45 §2, rules 2 and 3 (D-45-9): the three scopes and their words, once. The Integrations panel shows this list and a
// sign-in screen will show the same one, so what a person agrees to cannot differ. What each allows is settled: change a
// sentence when a tool changes, never widen a scope without an owner ruling. trips:write covers the file a new booking was
// read from, because apply_draft hands out that upload itself; documents:write is for a booking already saved.
export const SCOPE_LIST = Object.freeze([
  {
    name: 'trips:read',
    title: 'Read your trips',
    sentence: 'Your own trips and those shared with you: the plan, bookings with their references, saved places, costs, and what booking documents say.',
  },
  {
    name: 'trips:write',
    title: 'Change your trips',
    sentence: 'Create a trip, and add, change or remove bookings and stops. Every change starts as a preview and is saved only when that preview is applied.',
  },
  {
    name: 'documents:write',
    title: 'Add documents',
    sentence: 'Attach a screenshot or PDF to a booking that is already in Trippy.',
  },
].map(Object.freeze));

export const SCOPES = Object.freeze(SCOPE_LIST.map((scope) => scope.name));
