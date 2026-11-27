/**
 * Popbook Production Frontend Global Error Reporter & Local Ring Buffer (`src/core/errorReporter.ts`).
 *
 * - Captures unhandled JS errors (`window.addEventListener('error')`) and unhandled Promise rejections
 *   (`window.addEventListener('unhandledrejection')`) with deduplication + rate-limiting.
 * - Reports crashes & WebGL/Stage render errors asynchronously to `POST /api/v1/logs/client-error`.
 * - Caches the latest 20 client errors in memory + `sessionStorage` so TeacherAdminConsole can display
 *   them even when running offline.
 */

export type ErrorLogSource = 'vlm' | 'tts' | 'solver_fuse' | 'client_ui' | 'http';
export type ErrorLogLevel = 'ERROR' | 'WARN';

export interface ErrorLogEntry {
  id: string;
  timestamp: string;
  level: ErrorLogLevel;
  source: ErrorLogSource;
  route_or_engine: string;
  code: string;
  message: string;
  stem_preview?: string | null;
  detail?: string | null;
}

export interface ClientErrorPayload {
  level?: ErrorLogLevel;
  route_or_engine?: string;
  code?: string;
  message: string;
  stem_preview?: string;
  detail?: string;
}

const SESSION_STORAGE_KEY = 'popbook_client_error_ring_v1';
const MAX_LOCAL_ERRORS = 20;
const DEDUP_WINDOW_MS = 5000;
const MAX_REPORTS_PER_MINUTE = 15;

let handlersInstalled = false;
const memoryRing: ErrorLogEntry[] = [];
const recentFingerprints = new Map<string, number>();
let minuteWindowStart = 0;
let minuteReportCount = 0;

function redactClientString(raw: string | undefined | null, maxLen: number): string {
  if (!raw) return '';
  return String(raw)
    .replace(/(?:ark|sk)-[A-Za-z0-9_-]{6,}/g, '[REDACTED_KEY]')
    .replace(/(bearer\s+)[A-Za-z0-9._-]{6,}/gi, '$1[REDACTED_KEY]')
    .trim()
    .slice(0, maxLen);
}

function hydrateFromSessionStorage(): void {
  if (memoryRing.length > 0) return;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed.slice(0, MAX_LOCAL_ERRORS)) {
            if (item && typeof item === 'object' && typeof item.id === 'string') {
              memoryRing.push(item as ErrorLogEntry);
            }
          }
        }
      }
    }
  } catch {
    // Ignore restricted sessionStorage errors
  }
}

function persistToSessionStorage(): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(memoryRing));
    }
  } catch {
    // Ignore storage quota / webview privacy errors
  }
}

export function readLocalClientErrors(): ErrorLogEntry[] {
  hydrateFromSessionStorage();
  return [...memoryRing];
}

export function reportClientError(payload: ClientErrorPayload): void {
  try {
    hydrateFromSessionStorage();
    const message = redactClientString(payload.message, 360) || 'Unknown client error';
    const code = redactClientString(payload.code || 'client_runtime_error', 80);
    const routeOrEngine = redactClientString(payload.route_or_engine || 'browser_ui', 80);
    const detail = redactClientString(payload.detail, 1100);
    const stemPreview = redactClientString(payload.stem_preview, 150);

    const now = Date.now();
    const fingerprint = `${code}|${routeOrEngine}|${message.slice(0, 120)}`;
    const prevTs = recentFingerprints.get(fingerprint);
    if (prevTs && now - prevTs < DEDUP_WINDOW_MS) {
      return;
    }
    recentFingerprints.set(fingerprint, now);
    if (recentFingerprints.size > 128) {
      recentFingerprints.clear();
    }

    if (now - minuteWindowStart > 60_000) {
      minuteWindowStart = now;
      minuteReportCount = 0;
    }
    if (minuteReportCount >= MAX_REPORTS_PER_MINUTE) {
      return;
    }
    minuteReportCount += 1;

    const entry: ErrorLogEntry = {
      id: `cli_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      level: payload.level === 'WARN' ? 'WARN' : 'ERROR',
      source: 'client_ui',
      route_or_engine: routeOrEngine,
      code,
      message,
      stem_preview: stemPreview || null,
      detail: detail || null,
    };

    memoryRing.unshift(entry);
    if (memoryRing.length > MAX_LOCAL_ERRORS) {
      memoryRing.length = MAX_LOCAL_ERRORS;
    }
    persistToSessionStorage();

    if (typeof fetch === 'function') {
      void fetch('/api/v1/logs/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          level: entry.level,
          route_or_engine: entry.route_or_engine,
          code: entry.code,
          message: entry.message,
          stem_preview: entry.stem_preview,
          detail: entry.detail,
        }),
        keepalive: true,
      }).catch(() => undefined);
    }
  } catch {
    // Error reporter must NEVER throw
  }
}

export function installGlobalErrorHandlers(): void {
  if (handlersInstalled || typeof window === 'undefined') return;
  handlersInstalled = true;

  window.addEventListener('error', (event: ErrorEvent) => {
    const rawMsg = event.message || (event.error instanceof Error ? event.error.message : '');
    // Ignore benign ResizeObserver loop notifications from browser layout engines
    if (!rawMsg || /ResizeObserver loop/i.test(rawMsg)) return;
    const stack = event.error instanceof Error ? event.error.stack : undefined;
    const loc = event.filename ? `${event.filename}:${event.lineno ?? 0}:${event.colno ?? 0}` : '';
    reportClientError({
      level: 'ERROR',
      code: 'window_uncaught_error',
      route_or_engine: 'window.onerror',
      message: rawMsg,
      detail: [loc, stack].filter(Boolean).join('\n'),
    });
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    if (reason && typeof reason === 'object' && (reason as { name?: string }).name === 'AbortError') {
      return;
    }
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
    const stack = reason instanceof Error ? reason.stack : undefined;
    reportClientError({
      level: 'ERROR',
      code: 'unhandled_promise_rejection',
      route_or_engine: 'window.unhandledrejection',
      message: msg,
      detail: stack,
    });
  });
}
