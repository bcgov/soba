export {};

declare global {
  interface TurnstileRenderOptions {
    sitekey: string;
    action?: string;
    cData?: string;
    language?: string;
    execution?: 'render' | 'execute';
    appearance?: 'always' | 'execute' | 'interaction-only';
    'refresh-expired'?: 'auto' | 'manual' | 'never';
    'response-field'?: boolean;
    size?: 'normal' | 'flexible' | 'compact';
    callback?: (token: string) => void;
    'error-callback'?: (code: string) => void;
    'expired-callback'?: () => void;
    'timeout-callback'?: () => void;
    'before-interactive-callback'?: () => void;
    'after-interactive-callback'?: () => void;
  }
  interface TurnstileApi {
    render(container: HTMLElement, options: TurnstileRenderOptions): string;
    reset(widgetId: string): void;
    remove(widgetId: string): void;
  }
  interface Window {
    turnstile?: TurnstileApi;
    __SOBA_API_BASE_URL?: string;
    /** Set from root layout so client bundles honor runtime `NEXT_PUBLIC_SOBA_FEATURES_ALLOWED` (e.g. Docker). */
    __SOBA_FEATURES_ALLOWED?: string;
    /** Public URL of the designer (staff) app, injected from the server's runtime env. */
    __SOBA_DESIGNER_APP_URL?: string;
    /** Public URL of the forms (submitter) app, injected from the server's runtime env. */
    __SOBA_FORMS_APP_URL?: string;
  }
}
