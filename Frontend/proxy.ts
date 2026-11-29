import { NextRequest, NextResponse } from 'next/server';

const PUBLIC_ROUTES = new Set(['/login', '/register', '/homepage']);

export function proxy(request: NextRequest) {
    const { pathname } = request.nextUrl;
    const hasSession =
        request.cookies.has('session_token') || request.cookies.has('refresh_token');
    const isPublic = PUBLIC_ROUTES.has(pathname);

    if (!hasSession && !isPublic) {
        return NextResponse.redirect(new URL('/homepage', request.url));
    }

    if (hasSession && isPublic) {
        return NextResponse.redirect(new URL('/', request.url));
    }

    return NextResponse.next();
}

export const config = {
    matcher: [
        '/((?!_next/static|_next/image|favicon.ico|districts|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|json|geojson)$).*)',
    ],
};
