'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Search, FileText, Settings, User, LogOut, ChevronDown, Loader2, Map, List, BarChart3, CheckCircle2, XCircle, Ban } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useScraping } from '@/contexts/ScrapingContext';
import { useState, useRef, useEffect, memo } from 'react';

// Ana navigasyon öğeleri
const navItems = [
    { href: '/', label: 'Dashboard', icon: Home },
    { href: '/scraper', label: 'Scraper', icon: Search },
];

// Sonuçlar alt menü öğeleri
const resultsSubItems = [
    { href: '/results?view=map', label: 'Harita', icon: Map },
    { href: '/results?view=table', label: 'Tablo', icon: List },
    { href: '/results?view=charts', label: 'Grafikler', icon: BarChart3 },
];

// Dropdown menü öğeleri
const dropdownMenuItems = [
    { href: '/profile', label: 'Profil', icon: User },
    { href: '/settings', label: 'Ayarlar', icon: Settings },
];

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
        <header className="fixed top-0 left-0 right-0 h-16 z-50 border-b border-white/10 backdrop-blur-xl bg-black/80">
            <div className="h-full max-w-7xl mx-auto px-6 flex items-center">
                {/* Logo */}
                <Link href="/" className="flex items-center gap-3 mr-12">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 flex items-center justify-center flex-shrink-0 shadow-lg shadow-sky-500/25">
                        <Home className="w-5 h-5 text-white" />
                    </div>
                    <span className="text-xl font-bold bg-gradient-to-r from-slate-100 to-slate-300 bg-clip-text text-transparent whitespace-nowrap">
                        Emlak Scraper
                    </span>
                </Link>

                {/* Navigasyon */}
                <nav className="flex items-center gap-1 flex-1">
                    {navItems.map((item) => {
                        const isActive = pathname === item.href;
                        const Icon = item.icon;

                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                className={cn(
                                    'flex items-center gap-2 px-4 py-2.5 rounded-lg transition-all duration-200 group',
                                    isActive
                                        ? 'bg-sky-500/15 text-sky-400'
                                        : 'text-gray-400 hover:text-white hover:bg-white/10'
                                )}
                            >
                                <Icon className={cn(
                                    'w-[18px] h-[18px] flex-shrink-0 transition-colors',
                                    isActive ? 'text-sky-400' : 'text-gray-500 group-hover:text-gray-300'
                                )} />
                                <span className={cn(
                                    'text-sm font-medium whitespace-nowrap',
                                    isActive ? 'text-white' : ''
                                )}>
                                    {item.label}
                                </span>
                            </Link>
                        );
                    })}

                    {/* Sonuçlar Dropdown */}
                    {/* Fareyle üzerine gelince açılır; tıklama dokunmatik ve klavye için kalır. Liste butona bitişik ve aynı genişlikte. */}
                    <div
                        className="relative"
                        ref={resultsRef}
                        onMouseEnter={() => setIsResultsOpen(true)}
                        onMouseLeave={() => setIsResultsOpen(false)}
                    >
                        <button
                            onClick={() => setIsResultsOpen(!isResultsOpen)}
                            aria-haspopup="menu"
                            aria-expanded={isResultsOpen}
                            className={cn(
                                'flex items-center gap-2 px-4 py-2.5 rounded-lg transition-all duration-200 group',
                                isResultsOpen && 'rounded-b-none',
                                isResultsActive
                                    ? 'bg-sky-500/15 text-sky-400'
                                    : 'text-gray-400 hover:text-white hover:bg-white/10'
                            )}
                        >
                            <FileText className={cn(
                                'w-[18px] h-[18px] flex-shrink-0 transition-colors',
                                isResultsActive ? 'text-sky-400' : 'text-gray-500 group-hover:text-gray-300'
                            )} />
                            <span className={cn(
                                'text-sm font-medium whitespace-nowrap',
                                isResultsActive ? 'text-white' : ''
                            )}>
                                Sonuçlar
                            </span>
                            <ChevronDown className={cn(
                                'w-3.5 h-3.5 transition-transform duration-200',
                                isResultsOpen && 'rotate-180',
                                isResultsActive ? 'text-sky-400' : 'text-gray-500'
                            )} />
                        </button>

                        {isResultsOpen && (
                            <div className="absolute left-0 top-full w-full rounded-b-xl border border-white/10 backdrop-blur-xl bg-black/95 shadow-2xl shadow-black/50 overflow-hidden p-1.5">
                                {resultsSubItems.map((sub) => {
                                    const SubIcon = sub.icon;
                                    return (
                                        <Link
                                            key={sub.href}
                                            href={sub.href}
                                            onClick={() => setIsResultsOpen(false)}
                                            className="flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200 text-gray-300 hover:text-white hover:bg-white/10"
                                        >
                                            <SubIcon className="w-4 h-4 text-gray-500" />
                                            <span className="text-sm font-medium">{sub.label}</span>
                                        </Link>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </nav>

                {/* Mini İlerleme Göstergesi */}
                {showMiniIndicator && activeTask && (
                    <button
                        type="button"
                        onClick={showPanel}
                        className={cn(
                            'flex items-center gap-2 px-3 py-1.5 mr-3 rounded-lg border transition-all text-sm font-medium',
                            miniFailed && 'bg-red-500/20 border-red-500/30 text-red-300 hover:bg-red-500/30',
                            miniCancelled && 'bg-amber-500/20 border-amber-500/30 text-amber-300 hover:bg-amber-500/30',
                            miniFinished && !miniFailed && !miniCancelled && 'bg-green-500/20 border-green-500/30 text-green-300 hover:bg-green-500/30',
                            !miniFinished && 'bg-blue-500/20 border-blue-500/30 text-blue-400 hover:bg-blue-500/30',
                        )}
                        aria-label="Tarama panelini aç"
                        title="Tıkla, tarama panelini aç"
                    >
                        {miniFailed ? (
                            <XCircle className="w-4 h-4" />
                        ) : miniCancelled ? (
                            <Ban className="w-4 h-4" />
                        ) : miniFinished ? (
                            <CheckCircle2 className="w-4 h-4" />
                        ) : (
                            <Loader2 className="w-4 h-4 animate-spin" />
                        )}
                        <span className="hidden sm:inline">
                            %{Math.round(activeTask.status?.progress || 0)}
                        </span>
                    </button>
                )}

                {/* Kullanıcı Bölümü */}
                {user && (
                    <div className="relative" ref={dropdownRef}>
                        <button
                            onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                            className={cn(
                                'flex items-center gap-3 px-3 py-2 rounded-xl transition-all duration-200',
                                'hover:bg-white/10',
                                isDropdownOpen && 'bg-white/10',
                                isDropdownItemActive && 'ring-2 ring-sky-500/50'
                            )}
                        >
                            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center flex-shrink-0 ring-2 ring-white/20">
                                <span className="text-white text-sm font-bold">
                                    {user.username.charAt(0).toUpperCase()}
                                </span>
                            </div>
                            <div className="text-left hidden sm:block">
                                <p className="text-sm font-medium text-white leading-tight">
                                    {user.username}
                                </p>
                                <p className="text-xs text-gray-500 leading-tight">
                                    {user.is_admin ? 'Admin' : 'Kullanıcı'}
                                </p>
                            </div>
                            <ChevronDown className={cn(
                                'w-4 h-4 text-gray-400 transition-transform duration-200',
                                isDropdownOpen && 'rotate-180'
                            )} />
                        </button>

                        {/* Açılır Menü */}
                        {isDropdownOpen && (
                            <div className="absolute right-0 top-full w-72 rounded-xl border border-white/10 backdrop-blur-xl bg-black/95 shadow-2xl shadow-black/50 overflow-hidden">
                                {/* Kullanıcı Bilgileri */}
                                <div className="px-4 py-4 bg-gradient-to-r from-white/5 to-white/10 border-b border-white/10">
                                    <div className="flex items-center gap-3">
                                        <div className="w-12 h-12 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center flex-shrink-0 ring-2 ring-white/20">
                                            <span className="text-white text-lg font-bold">
                                                {user.username.charAt(0).toUpperCase()}
                                            </span>
                                        </div>
                                        <div className="overflow-hidden flex-1">
                                            <p className="text-base font-semibold text-white truncate">
                                                {user.username}
                                            </p>
                                            <p className="text-sm text-gray-400 truncate">
                                                {user.email}
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                {/* Menü Öğeleri */}
                                <div className="p-2">
                                    {dropdownMenuItems.map((item) => {
                                        const isActive = pathname === item.href;
                                        const Icon = item.icon;

                                        return (
                                            <Link
                                                key={item.href}
                                                href={item.href}
                                                onClick={() => setIsDropdownOpen(false)}
                                                className={cn(
                                                    'flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200',
                                                    isActive
                                                        ? 'bg-sky-500/15 text-sky-400'
                                                        : 'text-gray-300 hover:text-white hover:bg-white/10'
                                                )}
                                            >
                                                <Icon className={cn(
                                                    'w-5 h-5 flex-shrink-0',
                                                    isActive ? 'text-sky-400' : 'text-gray-500'
                                                )} />
                                                <span className="text-sm font-medium">{item.label}</span>
                                            </Link>
                                        );
                                    })}
                                </div>

                                {/* Ayırıcı */}
                                <div className="border-t border-white/10 mx-2" />

                                {/* Çıkış Butonu */}
                                <div className="p-2">
                                    <button
                                        onClick={() => {
                                            setIsDropdownOpen(false);
                                            logout();
                                        }}
                                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200 text-red-400 hover:text-red-300 hover:bg-red-500/15"
                                    >
                                        <LogOut className="w-5 h-5 flex-shrink-0" />
                                        <span className="text-sm font-medium">Çıkış Yap</span>
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </header>
    );
}

export default memo(Header);
