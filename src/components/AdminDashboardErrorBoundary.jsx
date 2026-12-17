import { Component } from 'react';

function formatError(error) {
  if (!error) return 'Unknown error';
  if (typeof error === 'string') return error;
  const message = error.message || String(error);
  const stack = error.stack ? `\n\n${error.stack}` : '';
  return `${message}${stack}`;
}

class ReactErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[admin-dashboard] render error', error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (error) {
      return (
        <AdminDashboardFatal
          title="Admin dashboard crashed"
          detail={formatError(error)}
          onRetry={() => {
            this.setState({ error: null });
            window.location.reload();
          }}
        />
      );
    }
    return this.props.children;
  }
}

function AdminDashboardFatal({ title, detail, onRetry }) {
  return (
    <section className="portal-shell">
      <div className="portal-wrap">
        <div className="portal-card portal-login-card admin-fatal-card">
          <span className="section-label">Alldent PDR</span>
          <h2>{title}</h2>
          <p className="muted">
            Something went wrong while loading the admin dashboard in this app. Details below can be shared with support.
          </p>
          <pre className="admin-fatal-trace">{detail}</pre>
          <button type="button" className="button primary" style={{ width: '100%' }} onClick={onRetry}>
            Retry
          </button>
        </div>
      </div>
    </section>
  );
}

/** Wraps the admin dashboard with React and global error fallbacks (esp. Capacitor WKWebView). */
export default function AdminDashboardErrorBoundary({ children }) {
  return (
    <ReactErrorBoundary>
      <AdminDashboardMountGuard>{children}</AdminDashboardMountGuard>
    </ReactErrorBoundary>
  );
}

function AdminDashboardMountGuard({ children }) {
  return (
    <GlobalErrorCatcher>
      {children}
    </GlobalErrorCatcher>
  );
}

class GlobalErrorCatcher extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  componentDidMount() {
    document.documentElement.classList.remove('no-admin-hydrated');
    const fallback = document.getElementById('admin-ssr-fallback');
    if (fallback) fallback.hidden = true;

    this.onWindowError = (event) => {
      if (this.state.error) return;
      const err = event.error || new Error(event.message || 'Uncaught error');
      console.error('[admin-dashboard] window error', err);
      this.setState({ error: err });
      event.preventDefault();
    };

    this.onRejection = (event) => {
      if (this.state.error) return;
      const reason = event.reason;
      const err = reason instanceof Error ? reason : new Error(formatError(reason));
      console.error('[admin-dashboard] unhandled rejection', reason);
      this.setState({ error: err });
      event.preventDefault();
    };

    window.addEventListener('error', this.onWindowError);
    window.addEventListener('unhandledrejection', this.onRejection);
  }

  componentWillUnmount() {
    window.removeEventListener('error', this.onWindowError);
    window.removeEventListener('unhandledrejection', this.onRejection);
  }

  render() {
    const { error } = this.state;
    if (error) {
      return (
        <AdminDashboardFatal
          title="Admin dashboard error"
          detail={formatError(error)}
          onRetry={() => window.location.reload()}
        />
      );
    }
    return this.props.children;
  }
}