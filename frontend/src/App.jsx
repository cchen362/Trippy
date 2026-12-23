import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AiStatusProvider } from './context/AiStatusContext.jsx';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import AiPrompts from './components/ai/AiPrompts.jsx';
import LoadingScreen from './components/common/LoadingScreen.jsx';
import ChunkErrorBoundary from './components/common/ChunkErrorBoundary.jsx';
import RouteScroll from './components/common/RouteScroll.jsx';

const ExpensesTab = lazy(() => import('./pages/ExpensesTab.jsx'));
const LoginPage = lazy(() => import('./pages/LoginPage.jsx'));
const LogisticsTab = lazy(() => import('./pages/LogisticsTab.jsx'));
const MapTab = lazy(() => import('./pages/MapTab.jsx'));
const PlanTab = lazy(() => import('./pages/PlanTab.jsx'));
const ShareViewPage = lazy(() => import('./pages/ShareViewPage.jsx'));
const SetupPage = lazy(() => import('./pages/SetupPage.jsx'));
const TodayTab = lazy(() => import('./pages/TodayTab.jsx'));
const TripIndexRedirect = lazy(() => import('./pages/TripIndexRedirect.jsx'));
const TripPage = lazy(() => import('./pages/TripPage.jsx'));
const TripsHomePage = lazy(() => import('./pages/TripsHomePage.jsx'));

// Plan 42 S-42-12: the shared page is read by someone without an account, so it is routed before
// AuthProvider and never asks the server who is signed in (no /api/auth/* call, no auth-limiter spend).
export function AppRoutes() {
  const location = useLocation();

  if (location.pathname.startsWith('/share/')) {
    return (
      <RouteBoundary resetKey={location.pathname}>
        <Routes>
          <Route path="/share/:token" element={<ShareViewPage />} />
          <Route path="*" element={<Navigate to="/trips" replace />} />
        </Routes>
      </RouteBoundary>
    );
  }

  return (
    <AuthProvider>
      <SignedInRoutes />
    </AuthProvider>
  );
}

function SignedInRoutes() {
  const { user, needsSetup, loading } = useAuth();
  const location = useLocation();

  let content;

  if (loading) {
    return <LoadingScreen label="Opening Trippy..." />;
  } else if (needsSetup) {
    content = <SetupPage />;
  } else if (!user) {
    content = <LoginPage />;
  } else {
    content = (
      <Routes>
        <Route path="/" element={<Navigate to="/trips" replace />} />
        <Route path="/trips" element={<TripsHomePage />} />
        <Route path="/trips/:tripId" element={<TripPage />}>
          <Route index element={<TripIndexRedirect />} />
          <Route path="today" element={<TodayTab />} />
          <Route path="plan" element={<PlanTab />} />
          <Route path="logistics" element={<LogisticsTab />} />
          <Route path="map" element={<MapTab />} />
          <Route path="expenses" element={<ExpensesTab />} />
        </Route>
        <Route path="*" element={<Navigate to="/trips" replace />} />
      </Routes>
    );
  }

  const page = <RouteBoundary resetKey={location.pathname}>{content}</RouteBoundary>;
  if (!user || needsSetup) return page;

  // Keyed by the person: one person's AI state is never shown to the next one who signs in (D-43-2, Plan 43).
  return (
    <AiStatusProvider key={user.id}>
      {page}
      <AiPrompts userId={user.id} />
    </AiStatusProvider>
  );
}

function RouteBoundary({ resetKey, children }) {
  return (
    <ChunkErrorBoundary variant="full" resetKey={resetKey}>
      <Suspense fallback={<LoadingScreen label="Opening Trippy..." />}>
        {children}
      </Suspense>
    </ChunkErrorBoundary>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <RouteScroll />
      <AppRoutes />
    </BrowserRouter>
  );
}
