'use client';

import Header from '@/components/layout/Header';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { ProgressPanel } from '@/components/ui/ProgressModal';
import { ReactNode } from 'react';
import { usePathname } from 'next/navigation';

// Public sayfalar - header olmadan tam ekran gösterilecek
const publicRoutes = ['/login', '/register', '/homepage'];

export function ClientLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const isPublicPage = publicRoutes.includes(pathname);
    const isDashboard = pathname === '/';
    // Scraper sayfası aktif taramayı kendi içinde gösterir; yüzen panel orada tekrar olur.
    const isScraper = pathname === '/scraper';
    // İmar dilindeki sayfalar kendi boşluğunu verir; dış dolgu kenarda koyu şerit bırakır.
    const isFullBleed = isDashboard || isScraper || pathname === '/results';

    // Homepage için AuthGuard olmadan tam ekran
    if (pathname === '/homepage') {
        return <>{children}</>;
    }

    // Auth sayfaları için AuthGuard ile tam ekran (header yok)
    if (isPublicPage) {
        return <AuthGuard>{children}</AuthGuard>;
    }

    // Normal sayfalar için tam layout
    return (
        <AuthGuard>
            {/* Sayfa Konteyneri */}
            <div className="relative isolate">
                {/* Üst Menü */}
                <Header />

                {/* Ana İçerik Alanı */}
                <div className="min-h-screen relative z-10 pt-16">
                    <main className={isFullBleed ? '' : 'p-4 lg:p-6 pt-8'}>
                        {children}
                    </main>
                </div>
            </div>
            {/* Global İlerleme Paneli */}
            {!isScraper && <ProgressPanel />}
        </AuthGuard>
    );
}
