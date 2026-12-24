import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary, RouteErrorBoundary } from './components/ErrorBoundary';
import { AppProvider, useApp, type AppProviderProps } from './context/AppContext';
import { AddMealPage } from './pages/AddMealPage';
import { AuthPage } from './pages/AuthPage';
import { CalendarPage } from './pages/CalendarPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { DailyTrackingPage } from './pages/DailyTrackingPage';
import { DeleteProfilePage } from './pages/DeleteProfilePage';
import { FavoritesPage } from './pages/FavoritesPage';
import { FoodPortionPage } from './pages/FoodPortionPage';
import { RestoreBackupPage } from './pages/RestoreBackupPage';
import { SettingsPage } from './pages/SettingsPage';
import { toDateKey } from './utils/dates';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, isInitializing } = useApp();

  if (isInitializing) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        ...
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/auth" replace />;
  }

  return <>{children}</>;
}

/**
 * Application route tree. Extracted separately from `BrowserRouter` so tests can
 * render `AppRoutes` inside `MemoryRouter` with deterministic initial routes.
 */
export function AppRoutes() {
  const { session, isInitializing, today, pendingBiometricSetup } = useApp();

  if (isInitializing) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        ...
      </div>
    );
  }

  const todayPath = `/day/${toDateKey(today)}`;

  return (
    <RouteErrorBoundary>
      <Routes>
        <Route
          path="/auth"
          element={
            session && !pendingBiometricSetup ? <Navigate to={todayPath} replace /> : <AuthPage />
          }
        />
        <Route
          path="/switch-user"
          // Without a profile to switch from, e.g. after the automatic lock, this is a sign-in
          element={session ? <AuthPage switchMode /> : <Navigate to="/auth" replace />}
        />
        <Route path="/restore" element={<RestoreBackupPage />} />
        <Route
          path="/day/:dateKey"
          element={
            <RequireAuth>
              <DailyTrackingPage />
            </RequireAuth>
          }
        />
        <Route
          path="/day/:dateKey/meal/:mealId"
          element={
            <RequireAuth>
              <AddMealPage />
            </RequireAuth>
          }
        />
        <Route
          path="/day/:dateKey/meal/:mealId/portion/:portionId"
          element={
            <RequireAuth>
              <FoodPortionPage />
            </RequireAuth>
          }
        />
        <Route
          path="/favorites"
          element={
            <RequireAuth>
              <FavoritesPage />
            </RequireAuth>
          }
        />
        <Route
          path="/favorites/:favoriteId"
          element={
            <RequireAuth>
              <AddMealPage mode="favorite" />
            </RequireAuth>
          }
        />
        <Route
          path="/favorites/:favoriteId/portion/:portionId"
          element={
            <RequireAuth>
              <FoodPortionPage mode="favorite" />
            </RequireAuth>
          }
        />
        <Route
          path="/calendar"
          element={
            <RequireAuth>
              <CalendarPage />
            </RequireAuth>
          }
        />
        <Route
          path="/settings"
          element={
            <RequireAuth>
              <SettingsPage />
            </RequireAuth>
          }
        />
        <Route
          path="/settings/password"
          element={
            <RequireAuth>
              <ChangePasswordPage />
            </RequireAuth>
          }
        />
        <Route
          path="/settings/delete"
          element={
            <RequireAuth>
              <DeleteProfilePage />
            </RequireAuth>
          }
        />
        <Route
          path="*"
          element={<Navigate to={session ? todayPath : '/auth'} replace />}
        />
      </Routes>
    </RouteErrorBoundary>
  );
}

export function App(props: Omit<AppProviderProps, 'children'> = {}) {
  return (
    <ErrorBoundary>
      <AppProvider {...props}>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AppProvider>
    </ErrorBoundary>
  );
}

export default App;
