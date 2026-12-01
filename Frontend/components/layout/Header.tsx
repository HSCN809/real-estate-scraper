'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Settings, User, LogOut, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useScraping } from '@/contexts/ScrapingContext';
import { useState, useRef, useEffect, memo } from 'react';

// Ana navigasyon öğeleri
const navItems = [
    { href: '/', label: 'Dashboard' },
    { href: '/scraper', label: 'Scraper' },
];

// Sonuçlar alt menü öğeleri
const resultsSubItems = [
    { href: '/results?view=map', label: 'Harita' },
    { href: '/results?view=table', label: 'Tablo' },
    { href: '/results?view=charts', label: 'Grafikler' },
];

// Dropdown menü öğeleri
const dropdownMenuItems = [
    { href: '/profile', label: 'Profil', icon: User },
    { href: '/settings', label: 'Ayarlar', icon: Settings },
];

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

function Header() {
    const pathname = usePathname();
    const { user, logout } = useAuth();
    const { activeTask, isPanelVisible, showPanel } = useScraping();
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [isResultsOpen, setIsResultsOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const resultsRef = useRef<HTMLDivElement>(null);

    const showMiniIndicator = Boolean(activeTask && !isPanelVisible);
    const miniFinished = Boolean(activeTask?.isFinished);
    const miniFailed = activeTask?.status?.status === 'failed';
    const miniCancelled = activeTask?.status?.status === 'cancelled';
    const isResultsActive = pathname.startsWith('/results');

    // Dropdown dışına tıklandığında kapat
    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsDropdownOpen(false);
            }
            if (resultsRef.current && !resultsRef.current.contains(event.target as Node)) {
                setIsResultsOpen(false);
            }
        }

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const isDropdownItemActive = dropdownMenuItems.some(item => pathname === item.href);

    return (
        <header className="fixed top-0 left-0 right-0 h-16 z-50 flex items-stretch pl-10 bg-konut border-b-2 border-ink font-imar text-ink tabular-nums">
            {/* Logo */}
            <Link href="/" className={cn('flex items-center gap-2.5 pr-8', focusRing)}>
                <span className="w-[30px] h-[30px] bg-ink flex items-center justify-center flex-shrink-0">
                    <Home className="w-[18px] h-[18px] text-konut" strokeWidth={2.2} />
                </span>
                <span className="text-xl font-extrabold tracking-tight whitespace-nowrap">Emlak Scraper</span>
            </Link>

            {/* Navigasyon */}
            <nav aria-label="Ana menü" className="flex flex-1">
                {navItems.map((item) => {
                    const isActive = pathname === item.href;

                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            aria-current={isActive ? 'page' : undefined}
                            className={cn(
                                'flex items-center px-[18px] font-medium whitespace-nowrap',
                                focusRing,
                                isActive ? 'bg-ink text-konut' : 'hover:bg-ink/10'
                            )}
                        >
                            {item.label}
                        </Link>
                    );
                })}

                {/* Sonuçlar Dropdown */}
                {/* Fareyle üzerine gelince açılır; tıklama dokunmatik ve klavye için kalır. Liste butona bitişik ve aynı genişlikte. */}
                <div
                    className="relative flex"
                    ref={resultsRef}
                    onMouseEnter={() => setIsResultsOpen(true)}
                    onMouseLeave={() => setIsResultsOpen(false)}
                >
                    <button
                        onClick={() => setIsResultsOpen(!isResultsOpen)}
                        aria-haspopup="menu"
                        aria-expanded={isResultsOpen}
                        className={cn(
                            'flex items-center gap-1.5 px-[18px] font-medium border-x-2',
                            focusRing,
                            isResultsOpen
                                ? 'bg-white border-ink'
                                : cn('border-transparent', isResultsActive ? 'bg-ink text-konut' : 'hover:bg-ink/10')
                        )}
                    >
                        <span className="whitespace-nowrap">Sonuçlar</span>
                        <ChevronDown className={cn('w-3 h-3', isResultsOpen && 'rotate-180')} strokeWidth={2} />
                    </button>

                    {isResultsOpen && (
                        <div className="absolute left-0 top-[calc(100%+2px)] w-full bg-white border-2 border-t-0 border-ink">
                            {resultsSubItems.map((sub) => (
                                <Link
                                    key={sub.href}
                                    href={sub.href}
                                    onClick={() => setIsResultsOpen(false)}
                                    className={cn(
                                        'block px-[18px] py-[11px] font-medium hover:bg-paper-2 border-t border-rule first:border-t-0',
                                        focusRing
                                    )}
                                >
                                    {sub.label}
                                </Link>
                            ))}
                        </div>
                    )}
                </div>
            </nav>

            {/* Mini İlerleme Göstergesi */}
            {showMiniIndicator && activeTask && (
                <button
                    type="button"
                    onClick={showPanel}
                    className={cn('flex items-center gap-2.5 px-[18px] font-bold border-l-2 border-ink hover:bg-ink/10', focusRing)}
                    aria-label="Tarama panelini aç"
                    title="Tıkla, tarama panelini aç"
                >
                    <span
                        aria-hidden="true"
                        className={cn(
                            'w-3 h-3 rounded-full border-2 flex-shrink-0',
                            miniFailed && 'bg-isyeri border-ink',
                            miniCancelled && 'bg-white border-dashed border-ink',
                            miniFinished && !miniFailed && !miniCancelled && 'bg-arsa border-ink',
                            !miniFinished && 'bg-white border-ink'
                        )}
                    />
                    <span
                        aria-hidden="true"
                        className="hidden sm:block w-20 h-2.5 border-2 border-ink bg-[repeating-linear-gradient(45deg,#fff_0_4px,var(--color-rule)_4px_5px)]"
                    >
                        <span
                            className="block h-full bg-ink"
                            style={{ width: `${Math.min(100, Math.max(0, activeTask.status?.progress || 0))}%` }}
                        />
                    </span>
                    <span className="hidden sm:inline">
                        %{Math.round(activeTask.status?.progress || 0)}
                    </span>
                </button>
            )}

            {/* Kullanıcı Bölümü */}
            {user && (
                <div className="relative flex" ref={dropdownRef}>
                    <button
                        onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                        className={cn(
                            'flex items-center gap-2.5 px-4 sm:w-60 border-l-2 border-ink text-left',
                            focusRing,
                            isDropdownOpen ? 'bg-white' : isDropdownItemActive ? 'bg-paper-2' : 'hover:bg-ink/10'
                        )}
                    >
                        <span className="w-[30px] h-[30px] bg-ink text-konut font-extrabold flex items-center justify-center flex-shrink-0">
                            {user.username.charAt(0).toUpperCase()}
                        </span>
                        <span className="hidden sm:flex flex-col flex-1 min-w-0 leading-tight">
                            <span className="text-sm font-bold truncate">{user.username}</span>
                            <span className="text-xs text-ink-2">{user.is_admin ? 'Admin' : 'Kullanıcı'}</span>
                        </span>
                        <ChevronDown className={cn('w-3 h-3 flex-shrink-0', isDropdownOpen && 'rotate-180')} strokeWidth={2} />
                    </button>

                    {/* Açılır Menü */}
                    {isDropdownOpen && (
                        <div className="absolute right-0 top-[calc(100%+2px)] w-60 bg-white border-2 border-t-0 border-ink">
                            {/* Kullanıcı Bilgileri */}
                            <div className="px-4 py-3 border-b border-rule leading-snug">
                                <p className="font-bold truncate">{user.username}</p>
                                <p className="text-[13px] text-ink-2 truncate">{user.email}</p>
                            </div>

                            {/* Menü Öğeleri */}
                            {dropdownMenuItems.map((item) => {
                                const isActive = pathname === item.href;
                                const Icon = item.icon;

                                return (
                                    <Link
                                        key={item.href}
                                        href={item.href}
                                        onClick={() => setIsDropdownOpen(false)}
                                        className={cn(
                                            'flex items-center gap-2.5 px-4 py-[11px] font-medium hover:bg-paper-2',
                                            focusRing,
                                            isActive && 'bg-paper-2'
                                        )}
                                    >
                                        <Icon className="w-4 h-4 flex-shrink-0" strokeWidth={2} />
                                        {item.label}
                                    </Link>
                                );
                            })}

                            {/* Çıkış Butonu */}
                            <button
                                onClick={() => {
                                    setIsDropdownOpen(false);
                                    logout();
                                }}
                                className={cn('w-full flex items-center gap-2.5 px-4 py-[11px] border-t-2 border-ink font-bold text-danger text-left hover:bg-paper-2', focusRing)}
                            >
                                <LogOut className="w-4 h-4 flex-shrink-0" strokeWidth={2} />
                                Çıkış Yap
                            </button>
                        </div>
                    )}
                </div>
            )}
        </header>
    );
}

export default memo(Header);
