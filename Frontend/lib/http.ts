export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1';

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const REFRESH_SKIP_PATHS = ['/auth/login', '/auth/register', '/auth/refresh'];

let refreshPromise: Promise<boolean> | null = null;

export function getCsrfToken(): string | null {
    if (typeof document === 'undefined') return null;
    const prefix = 'csrf_token=';
    for (const part of document.cookie.split(';')) {
        const trimmed = part.trim();
        if (trimmed.startsWith(prefix)) {
            return decodeURIComponent(trimmed.slice(prefix.length));
        }
    }
    return null;
}

async function refreshAccessSession(): Promise<boolean> {
    if (!refreshPromise) {
        refreshPromise = (async () => {
            try {
                const headers = new Headers();
                const csrf = getCsrfToken();
                if (csrf) {
                    headers.set('X-CSRF-Token', csrf);
                }
                const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
                    method: 'POST',
                    credentials: 'include',
                    headers,
                });
                return response.ok;
            } catch {
                return false;
            } finally {
                refreshPromise = null;
            }
        })();
    }
    return refreshPromise;
}

function shouldSkipRefresh(input: RequestInfo | URL): boolean {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return REFRESH_SKIP_PATHS.some((path) => url.includes(path));
}

function buildRequestInit(init?: RequestInit): RequestInit {
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    if (MUTATION_METHODS.has(method)) {
        const csrf = getCsrfToken();
        if (csrf && !headers.has('X-CSRF-Token')) {
            headers.set('X-CSRF-Token', csrf);
        }
    }
    return {
        ...init,
        method,
        credentials: 'include',
        headers,
    };
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const response = await fetch(input, buildRequestInit(init));
    if (response.status !== 401 || shouldSkipRefresh(input)) {
        return response;
    }

    const refreshed = await refreshAccessSession();
    if (!refreshed) {
        return response;
    }

    return fetch(input, buildRequestInit(init));
}
