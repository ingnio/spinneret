import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Catches a failure while drawing a screen. Without it the window would go
 * blank; with it the app says what happened and can be started over. Settings
 * are safe either way, since they are saved as they change.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('The app failed to draw a screen:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="screen error-screen" role="alert">
        <h2>Spinneret ran into a problem</h2>
        <p>
          This screen could not be shown. Anything already captured is safe in its folder, and your settings are
          saved.
        </p>
        <p className="error-detail">{this.state.error.message}</p>
        <button type="button" className="primary-btn" onClick={() => window.location.reload()}>
          Start Over
        </button>
      </div>
    );
  }
}
