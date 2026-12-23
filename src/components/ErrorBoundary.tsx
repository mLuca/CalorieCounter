import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import i18n from '../i18n';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Leaves the broken view; when omitted, the recovery button reloads the app instead */
  onRecover?: () => void;
  /** Children are rendered again once this value changes after an error */
  resetKey?: string;
}

/**
 * Shows a recovery screen instead of a blank page when rendering (or an effect) throws.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.hasError && previous.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleRecover = () => {
    if (this.props.onRecover) {
      this.props.onRecover();
    } else {
      window.location.assign(import.meta.env.BASE_URL);
    }
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div
        role="alert"
        className="flex min-h-dvh flex-col items-center justify-center bg-slate-50 px-6 text-center text-slate-900 dark:bg-slate-950 dark:text-slate-100"
      >
        <AlertTriangle className="h-10 w-10 text-amber-500" />
        <h1 className="mt-4 text-lg font-semibold">{i18n.t('crash.title')}</h1>
        <p className="mt-1.5 max-w-sm text-sm text-slate-600 dark:text-slate-400">
          {i18n.t('crash.message')}
        </p>
        <button
          type="button"
          onClick={this.handleRecover}
          className="mt-6 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
        >
          {i18n.t(this.props.onRecover ? 'crash.backToOverview' : 'crash.reload')}
        </button>
      </div>
    );
  }
}

/**
 * Boundary around the routed pages. It sits below `AppProvider`, so the unlocked session
 * survives and the user can continue from the daily overview without signing in again.
 */
export function RouteErrorBoundary({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <ErrorBoundary
      resetKey={location.key}
      onRecover={() => navigate('/', { replace: true })}
    >
      {children}
    </ErrorBoundary>
  );
}
