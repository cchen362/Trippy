import { useEffect, useState } from 'react';

/**
 * Opens the day of a date once the trip has been read again: the days a handler holds are those from before its refresh.
 * `select(date, then)`; `then` runs after the day is chosen.
 */
export function useSelectDate(days, setActiveDayId) {
  const [wanted, setWanted] = useState(null);

  useEffect(() => {
    if (!wanted) return;
    const day = days.find((d) => d.date === wanted.date);
    if (day) setActiveDayId(day.id);
    setWanted(null);
    wanted.then?.();
  }, [wanted]);

  return (date, then) => setWanted({ date, then });
}
