import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

// A screen you go to opens at its top; Back or Forward returns a screen to where you
// left it. BrowserRouter does neither (only React Router's data routers ship
// <ScrollRestoration>), so the window kept the previous screen's scroll: Logistics
// scrolled down, tap Plan, and Plan opened part-way down with its day picker hidden
// under the top bar. Renders nothing.
export default function RouteScroll() {
  const { key, pathname } = useLocation();
  const navigationType = useNavigationType();
  const positions = useRef(new Map());
  const currentKey = useRef(key);
  const previousPath = useRef(pathname);

  // The browser's own restoration would fight this one on Back and Forward.
  useEffect(() => {
    const { history } = window;
    if (!('scrollRestoration' in history)) return undefined;
    const before = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    return () => { history.scrollRestoration = before; };
  }, []);

  // Remember each history entry's scroll as the user scrolls, so it is known before
  // the next screen renders and the browser clamps the window to its height.
  useEffect(() => {
    const record = () => positions.current.set(currentKey.current, window.scrollY);
    window.addEventListener('scroll', record, { passive: true });
    return () => window.removeEventListener('scroll', record);
  }, []);

  useLayoutEffect(() => {
    if (currentKey.current === key) return;
    currentKey.current = key;
    const pathChanged = previousPath.current !== pathname;
    previousPath.current = pathname;

    const saved = positions.current.get(key);
    if (navigationType === 'POP' && saved !== undefined) {
      window.scrollTo(0, saved);
    } else if (pathChanged) {
      window.scrollTo(0, 0);
    }
  }, [key, pathname, navigationType]);

  return null;
}
