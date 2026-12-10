import { Component, type ErrorInfo, type ReactNode } from 'react';
import type { App } from '../app/app';

interface Props {
  app: App;
  children: ReactNode;
}

/** Catches chrome render errors. The board lives outside React, so its data is flushed and kept. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[hands] UI error', error, info.componentStack);
    this.props.app.reportError('runtime', error.message, false);
    void this.props.app.flushPersistence();
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        data-testid="error-fallback"
        role="alert"
        className="fixed inset-0 z-50 grid place-items-center bg-background/90 p-6 text-center"
      >
        <div className="flex max-w-sm flex-col items-center gap-3">
          <h1 className="text-lg font-medium">Something broke in the interface</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Your board and images are saved. Reloading restores everything.
          </p>
          <button
            type="button"
            data-testid="error-reload"
            onClick={() => location.reload()}
            className="mt-2 h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/85"
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}
