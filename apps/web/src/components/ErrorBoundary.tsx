import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';
import i18n from '../i18n';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || '' };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled React render error:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  override render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div
        role="alert"
        className="min-h-[60vh] flex items-center justify-center p-6 bg-[var(--bg-app)]"
      >
        <div className="surface-card max-w-md w-full p-6 text-center space-y-4">
          <div className="mx-auto w-11 h-11 rounded-full bg-red-500/10 text-red-600 flex items-center justify-center">
            <AlertTriangle size={22} />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-semibold">{i18n.t('errorBoundary.title')}</h1>
            <p className="text-xs text-[var(--text-secondary)]">
              {i18n.t('errorBoundary.description')}
            </p>
            {this.state.message && (
              <p className="text-[11px] font-mono text-red-600 break-words pt-2">
                {this.state.message}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={this.handleReload}
            className="btn-primary inline-flex items-center gap-1.5 text-xs"
          >
            <RotateCw size={13} />
            {i18n.t('errorBoundary.reload')}
          </button>
        </div>
      </div>
    );
  }
}
