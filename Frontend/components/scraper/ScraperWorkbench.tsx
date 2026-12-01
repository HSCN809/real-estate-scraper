'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { Chivo } from 'next/font/google';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useScraping } from '@/contexts/ScrapingContext';
import { clearScrapeCheckpoint, getResultsOverview, getScrapeCheckpointStatus, startScrape, type Subtype } from '@/lib/api';
import { useCategories, useSubtypes } from '@/lib/api-hooks';
import type { ListingType, Platform } from '@/types';

const CitySelectionModal = dynamic(
    () => import('@/components/ui/CitySelectionModal').then((m) => m.CitySelectionModal),
    { ssr: false },
);

const chivo = Chivo({ subsets: ['latin', 'latin-ext'], weight: ['400', '500', '700', '800'] });

const PLATFORMS: { id: Platform; name: string }[] = [
    { id: 'emlakjet', name: 'EmlakJet' },
    { id: 'hepsiemlak', name: 'HepsiEmlak' },
];

// İmar planı lejantı: her kategori ailesi kendi imar rengini taşır (kat_karsiligi_arsa arsa, devren_isyeri işyeri gibi).
const CATEGORY_COLOR: [string, string][] = [
    ['arsa', '#6DAA4F'],
    ['isyeri', '#D9473A'],
    ['turistik', '#E8893A'],
    ['devremulk', '#8E6FB5'],
    ['konut', '#F2D649'],
    ['gunluk', '#F2D649'],
];
const colorOf = (id: string) => CATEGORY_COLOR.find(([key]) => id.includes(key))?.[1] ?? '#B8B8B0';

// Tazelik tarama sıklığıyla çizilir: dolu = taze, sık tarama = yaşlanıyor, seyrek = eski, boş = hiç.
type Freshness = 'fresh' | 'aging' | 'stale' | 'never';
const FRESHNESS_LABEL: Record<Freshness, string> = {
    fresh: 'Dolu: 7 günden yeni',
    aging: 'Sık tarama: 30 güne kadar',
    stale: 'Seyrek tarama: daha eski',
    never: 'Boş: hiç taranmadı',
};
function hatch(color: string, freshness: Freshness): string {
    if (freshness === 'fresh') return color;
    if (freshness === 'aging') return `repeating-linear-gradient(-45deg, ${color} 0 10px, #fff 10px 13px)`;
    if (freshness === 'stale') return `repeating-linear-gradient(-45deg, ${color} 0 4px, #fff 4px 12px)`;
    return '#fff repeating-linear-gradient(45deg, transparent 0 14px, #D6D6D0 14px 15px)';
}
function freshnessOf(date: Date | null): Freshness {
    if (!date) return 'never';
    const days = (Date.now() - date.getTime()) / 86_400_000;
    return days <= 7 ? 'fresh' : days <= 30 ? 'aging' : 'stale';
}

const STATUS_COPY: Record<string, { title: string; dot: string }> = {
    queued: { title: 'Sırada bekliyor', dot: '#B8B8B0' },
    running: { title: 'Tarama sürüyor', dot: '#F2D649' },
    completed: { title: 'Tamamlandı', dot: '#6DAA4F' },
    failed: { title: 'Başarısız', dot: '#D9473A' },
    cancelled: { title: 'İptal edildi', dot: '#B8B8B0' },
};

// Worker log satırlarını okunur etiketlere çevirir: bot engeli, zaman aşımı, sayfa kayıt özeti, yoksa seviye.
const LOG_TAGS: [RegExp, string, string][] = [
    [/engellendi|blocked|cloudflare|challenge|captcha/i, 'BOT', '#B5352A'],
    [/time ?out|timed out|zaman aşımı/i, 'TIMEOUT', '#B5352A'],
    [/yeni, .*g[uü]ncellendi/i, 'KAYIT', '#3B6E22'],
];
const LEVEL_TAG = { error: ['ERROR', '#B5352A'], warning: ['WARN', '#8A5A00'], info: ['INFO', '#5A5A55'] } as const;
const LEADING_EMOJI = /^[\p{Extended_Pictographic}\uFE0F\s]+/u;
function logTag(entry: { text: string; level: 'info' | 'warning' | 'error' }) {
    const hit = LOG_TAGS.find(([re]) => re.test(entry.text));
    const [label, color] = hit ? [hit[1], hit[2]] : LEVEL_TAG[entry.level];
    return { label, color };
}

const LAST_KEY = 'scraper:last-settings';
interface LastSettings {
    platform: Platform;
    listingType: ListingType;
    category: string;
    subtype: Subtype | null;
    cities: string[];
    districts: Record<string, string[]>;
    maxPages: number;
    scrapeAllPages: boolean;
    savedAt: string;
}
function readLast(): string | null {
    try {
        return localStorage.getItem(LAST_KEY);
    } catch {
        return null;
    }
}
function subscribeStorage(onChange: () => void) {
    window.addEventListener('storage', onChange);
    return () => window.removeEventListener('storage', onChange);
}

const pageLimits = (platform: Platform) => ({
    min: Number(platform === 'emlakjet' ? process.env.NEXT_PUBLIC_EMLAKJET_MIN_PAGES : process.env.NEXT_PUBLIC_HEPSIEMLAK_MIN_PAGES) || 1,
    max: Number(platform === 'emlakjet' ? process.env.NEXT_PUBLIC_EMLAKJET_MAX_PAGES : process.env.NEXT_PUBLIC_HEPSIEMLAK_MAX_PAGES) || 1,
});

const fieldLabel = 'block text-[13px] font-medium text-[#5A5A55] mb-1.5';
const control =
    'w-full appearance-none rounded-none border-2 border-[#1A1A1A] bg-white px-3 py-2 text-[15px] text-[#1A1A1A] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1A1A1A]';
const chevron =
    "bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' fill='none' stroke='%231A1A1A' stroke-width='2'%3E%3Cpath d='M2 4l4 4 4-4'/%3E%3C/svg%3E\")] bg-[length:12px] bg-[right_12px_center] bg-no-repeat pr-9";
const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1A1A1A]';

export function ScraperWorkbench({ initialPlatform }: { initialPlatform: Platform }) {
    const [platform, setPlatform] = useState<Platform>(initialPlatform);
    const [listingType, setListingType] = useState<ListingType>('satilik');
    const [category, setCategory] = useState('konut');
    const [selectedSubtype, setSelectedSubtype] = useState<Subtype | null>(null);
    const [selectedCities, setSelectedCities] = useState<string[]>([]);
    const [selectedDistricts, setSelectedDistricts] = useState<Record<string, string[]>>({});
    const [maxPages, setMaxPages] = useState(() => pageLimits(initialPlatform).max);
    const [scrapeAllPages, setScrapeAllPages] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isClearingCheckpoint, setIsClearingCheckpoint] = useState(false);
    const [modeOverride, setModeOverride] = useState<{ scopeKey: string; mode: 'resume' | 'fresh' } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isMapOpen, setIsMapOpen] = useState(false);
    const queryClient = useQueryClient();
    const { startTracking, stopTracking, cancelActiveTask, isCancelling, activeTask } = useScraping();

    const limits = pageLimits(platform);
    const { data: categoriesResponse, isLoading: categoriesLoading } = useCategories();
    const categories = useMemo(
        () => categoriesResponse?.[platform]?.[listingType] ?? [],
        [categoriesResponse, platform, listingType],
    );
    // Seçili kategori bu platform/tipte yoksa ilkine düş.
    const activeCategory =
        categories.length > 0 && !categories.some((c) => c.id === category) ? categories[0].id : category;
    const { data: subtypesResponse, isLoading: subtypesLoading } = useSubtypes(listingType, activeCategory, platform);
    const subtypes = subtypesResponse?.subtypes ?? [];

    const lastRaw = useSyncExternalStore(subscribeStorage, readLast, () => null);
    const last = useMemo<LastSettings | null>(() => {
        try {
            return lastRaw ? (JSON.parse(lastRaw) as LastSettings) : null;
        } catch {
            return null;
        }
    }, [lastRaw]);

    const resetSubtype = () => setSelectedSubtype(null);
    const running = activeTask?.isFinished === false;

    const checkpointPayload = useMemo(
        () => ({
            platform,
            listing_type: listingType,
            category: activeCategory,
            subtype_path: selectedSubtype?.path || undefined,
            cities: selectedCities.length ? selectedCities : undefined,
            districts: Object.keys(selectedDistricts).length ? selectedDistricts : undefined,
        }),
        [platform, listingType, activeCategory, selectedSubtype?.path, selectedCities, selectedDistricts],
    );
    const scopeKey = useMemo(() => JSON.stringify(checkpointPayload), [checkpointPayload]);
    const checkpointQueryKey = useMemo(() => ['scrape-checkpoint', checkpointPayload] as const, [checkpointPayload]);
    const { data: checkpoint } = useQuery({
        queryKey: checkpointQueryKey,
        queryFn: ({ signal }) => getScrapeCheckpointStatus(checkpointPayload, signal),
        enabled: !categoriesLoading && Boolean(activeCategory),
        staleTime: 10_000,
    });
    const hasCheckpoint = Boolean(checkpoint?.has_checkpoint);
    const effectiveMode: 'resume' | 'fresh' = !hasCheckpoint
        ? 'fresh'
        : modeOverride?.scopeKey === scopeKey
          ? modeOverride.mode
          : 'resume';

    const handleClearCheckpoint = async () => {
        setIsClearingCheckpoint(true);
        setError(null);
        try {
            await clearScrapeCheckpoint(checkpointPayload);
            setModeOverride(null);
            await queryClient.invalidateQueries({ queryKey: checkpointQueryKey });
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Checkpoint temizlenemedi');
        } finally {
            setIsClearingCheckpoint(false);
        }
    };

    const applyLast = (s: LastSettings) => {
        setPlatform(s.platform);
        setListingType(s.listingType);
        setCategory(s.category);
        setSelectedSubtype(s.subtype);
        setSelectedCities(s.cities);
        setSelectedDistricts(s.districts);
        setMaxPages(s.maxPages);
        setScrapeAllPages(s.scrapeAllPages);
    };

    const removeCity = (city: string) => {
        setSelectedCities(selectedCities.filter((c) => c !== city));
        const rest = { ...selectedDistricts };
        delete rest[city];
        setSelectedDistricts(rest);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsSubmitting(true);
        setError(null);
        const pages = Math.min(limits.max, maxPages || limits.max);
        try {
            const response = await startScrape(platform, {
                category: activeCategory,
                listing_type: listingType,
                subtype: selectedSubtype?.id,
                subtype_path: selectedSubtype?.path,
                cities: selectedCities,
                districts: selectedDistricts,
                ...(scrapeAllPages ? {} : { max_pages: pages }),
                resume: effectiveMode === 'resume',
            });
            if (response.task_id) startTracking(response.task_id, platform);
            setModeOverride(null);
            void queryClient.invalidateQueries({ queryKey: checkpointQueryKey });
            const saved: LastSettings = {
                platform, listingType, category: activeCategory, subtype: selectedSubtype,
                cities: selectedCities, districts: selectedDistricts, maxPages: pages, scrapeAllPages,
                savedAt: new Date().toISOString(),
            };
            try {
                localStorage.setItem(LAST_KEY, JSON.stringify(saved));
                window.dispatchEvent(new StorageEvent('storage', { key: LAST_KEY }));
            } catch {
                // Depolama kapalıysa yalnızca "son ayarlar" kısayolu çalışmaz.
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Bilinmeyen hata');
        } finally {
            setIsSubmitting(false);
        }
    };

    const districtCount = Object.values(selectedDistricts).reduce((n, d) => n + d.length, 0);
    const platformName = (id?: string) => PLATFORMS.find((p) => p.id === id)?.name ?? id ?? '';
    const lastSummary = last
        ? [
              new Date(last.savedAt).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' }),
              platformName(last.platform),
              `${last.listingType === 'kiralik' ? 'Kiralık' : 'Satılık'} ${categoriesResponse?.[last.platform]?.[last.listingType]?.find((c) => c.id === last.category)?.name ?? last.category}`,
              last.cities.length ? `${last.cities.length} il` : '81 il',
          ].join(' · ')
        : null;

    return (
        <div className={`${chivo.className} min-h-[calc(100vh-4rem)] bg-white text-[#1A1A1A] tabular-nums selection:bg-[#F2D649] selection:text-[#1A1A1A]`}>
            <div className="grid lg:grid-cols-[440px_1fr] min-h-[calc(100vh-4rem)]">
                <form onSubmit={handleSubmit} aria-labelledby="scrape-title" className="flex flex-col gap-[18px] px-6 py-8 lg:px-9 border-b-2 lg:border-b-0 lg:border-r-2 border-[#1A1A1A]">
                    <h1 id="scrape-title" className="text-[34px] leading-[1.05] font-extrabold tracking-[-0.02em]">Yeni tarama</h1>

                    <fieldset>
                        <legend className={fieldLabel}>Platform</legend>
                        <div className="flex border-2 border-[#1A1A1A]">
                            {PLATFORMS.map((p) => (
                                <button
                                    key={p.id}
                                    type="button"
                                    aria-pressed={platform === p.id}
                                    onClick={() => { setPlatform(p.id); resetSubtype(); }}
                                    className={`flex-1 py-2 font-medium transition-colors ${focusRing} ${platform === p.id ? 'bg-[#1A1A1A] text-white' : 'hover:bg-[#F4F4EF]'}`}
                                >
                                    {p.name}
                                </button>
                            ))}
                        </div>
                    </fieldset>

                    <div className="grid grid-cols-2 gap-3.5">
                        <div>
                            <label htmlFor="listing-type" className={fieldLabel}>İlan tipi</label>
                            <select id="listing-type" value={listingType} onChange={(e) => { setListingType(e.target.value as ListingType); resetSubtype(); }} className={`${control} ${chevron}`}>
                                <option value="satilik">Satılık</option>
                                <option value="kiralik">Kiralık</option>
                            </select>
                        </div>
                        <div>
                            <label htmlFor="category" className={fieldLabel}>Kategori</label>
                            <div className="relative">
                                <span aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 border-[1.5px] border-[#1A1A1A]" style={{ background: colorOf(activeCategory) }} />
                                <select id="category" value={activeCategory} disabled={categoriesLoading || categories.length === 0} onChange={(e) => { setCategory(e.target.value); resetSubtype(); }} className={`${control} ${chevron} pl-8`}>
                                    {categoriesLoading && <option>Yükleniyor…</option>}
                                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </select>
                            </div>
                        </div>
                    </div>

                    <div>
                        <label htmlFor="subtype" className={fieldLabel}>Alt kategori</label>
                        <select
                            id="subtype"
                            value={selectedSubtype?.id ?? ''}
                            disabled={subtypesLoading}
                            onChange={(e) => setSelectedSubtype(subtypes.find((s) => s.id === e.target.value) ?? null)}
                            className={`${control} ${chevron}`}
                        >
                            <option value="">{subtypesLoading ? 'Alt kategoriler yükleniyor…' : subtypes.length ? 'Tümü' : 'Alt kategori yok, tümü taranır'}</option>
                            {subtypes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                    </div>

                    <div>
                        <span className={fieldLabel}>Bölge</span>
                        <div className="border-2 border-dashed border-[#1A1A1A] px-3 py-2.5">
                            <div className="flex items-center justify-between gap-3">
                                <span>
                                    {selectedCities.length ? (
                                        <><b className="font-bold">{selectedCities.length} il</b>{districtCount ? `, ${districtCount} ilçe` : ''}</>
                                    ) : (
                                        <><b className="font-bold">81 il</b>, tümü</>
                                    )}
                                </span>
                                <button type="button" onClick={() => setIsMapOpen(true)} className={`font-medium underline underline-offset-4 decoration-2 hover:decoration-[#F2D649] ${focusRing}`}>
                                    Haritadan Şehir Seç
                                </button>
                            </div>
                            {selectedCities.length > 0 && (
                                <ul className="mt-2.5 flex flex-wrap gap-1.5">
                                    {selectedCities.map((city) => (
                                        <li key={city} className="inline-flex items-center gap-1 border border-[#1A1A1A] pl-2 pr-1 py-0.5 text-[13px]">
                                            {city}
                                            {selectedDistricts[city]?.length ? <span className="text-[#5A5A55]">· {selectedDistricts[city].length} ilçe</span> : null}
                                            <button type="button" onClick={() => removeCity(city)} aria-label={`${city} kaldır`} className={`p-0.5 hover:bg-[#F4F4EF] ${focusRing}`}>
                                                <X className="size-3.5" aria-hidden="true" />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3.5 items-end">
                        <div>
                            <label htmlFor="max-pages" className={fieldLabel}>Maksimum sayfa</label>
                            <input
                                id="max-pages"
                                type="number"
                                min={limits.min}
                                max={limits.max}
                                value={maxPages || ''}
                                disabled={scrapeAllPages}
                                onChange={(e) => {
                                    const n = parseInt(e.target.value, 10);
                                    setMaxPages(e.target.value === '' ? 0 : Math.min(limits.max, Math.max(limits.min, n || limits.max)));
                                }}
                                onBlur={() => { if (!maxPages) setMaxPages(limits.min); }}
                                className={control}
                            />
                        </div>
                        <label className="flex items-center gap-2 py-2.5 cursor-pointer">
                            <input type="checkbox" checked={scrapeAllPages} onChange={(e) => setScrapeAllPages(e.target.checked)} className="size-4 accent-[#1A1A1A]" />
                            Tüm sayfaları tara
                        </label>
                    </div>

                    {last && lastSummary && (
                        <button type="button" onClick={() => applyLast(last)} className={`self-start text-left text-sm underline underline-offset-4 decoration-2 hover:decoration-[#F2D649] ${focusRing}`}>
                            Son ayarları yükle: {lastSummary}
                        </button>
                    )}

                    <fieldset>
                        <legend className={fieldLabel}>Tarama modu</legend>
                        <div className="flex border-2 border-[#1A1A1A]">
                            <button
                                type="button"
                                aria-pressed={effectiveMode === 'fresh'}
                                onClick={() => setModeOverride({ scopeKey, mode: 'fresh' })}
                                className={`flex-1 py-2 text-sm font-medium transition-colors ${focusRing} ${effectiveMode === 'fresh' ? 'bg-[#1A1A1A] text-white' : 'hover:bg-[#F4F4EF]'}`}
                            >
                                Baştan Tara
                            </button>
                            <button
                                type="button"
                                aria-pressed={effectiveMode === 'resume'}
                                disabled={!hasCheckpoint}
                                onClick={() => setModeOverride({ scopeKey, mode: 'resume' })}
                                className={`flex-1 border-l-2 border-[#1A1A1A] py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${focusRing} ${effectiveMode === 'resume' ? 'bg-[#1A1A1A] text-white' : 'hover:bg-[#F4F4EF]'}`}
                            >
                                Kaldığı Yerden
                            </button>
                        </div>
                        {hasCheckpoint && checkpoint ? (
                            <div className="mt-2 flex items-center justify-between gap-2 border-2 border-[#1A1A1A] bg-[#FBF5D2] px-3 py-2 text-[13px]">
                                <span>
                                    <b className="font-bold">Yarım kalan:</b>{' '}
                                    {checkpoint.total_districts > 0
                                        ? `${checkpoint.completed_districts}/${checkpoint.total_districts} ilçe`
                                        : `${checkpoint.completed_cities}/${checkpoint.total_cities} il`}
                                </span>
                                <button
                                    type="button"
                                    onClick={handleClearCheckpoint}
                                    disabled={isClearingCheckpoint || running}
                                    className={`font-medium underline underline-offset-4 decoration-2 hover:decoration-[#D9473A] disabled:opacity-50 ${focusRing}`}
                                >
                                    {isClearingCheckpoint ? 'Temizleniyor…' : 'Temizle'}
                                </button>
                            </div>
                        ) : (
                            <p className="mt-1.5 text-[12px] text-[#5A5A55]">
                                Bu kapsamda yarım kalan tarama yok; veriler silinmeden güncellenir.
                            </p>
                        )}
                    </fieldset>

                    <div className="mt-auto flex flex-col gap-2.5">
                        {error && (
                            <p role="alert" className="border-2 border-[#D9473A] px-3 py-2.5 text-sm">
                                <b className="font-bold">Tarama başlatılamadı.</b> {error}
                            </p>
                        )}
                        <button
                            type="submit"
                            disabled={isSubmitting || running}
                            className={`bg-[#1A1A1A] py-[15px] text-lg font-bold text-white transition-colors hover:bg-[#33332F] disabled:cursor-not-allowed disabled:bg-[#8A8A85] ${focusRing}`}
                        >
                            {isSubmitting ? 'Başlatılıyor…' : 'Taramayı Başlat'}
                        </button>
                        {running && <p className="text-sm text-[#5A5A55]">Bir tarama sürüyor. Bitince yenisini başlatabilirsin.</p>}
                    </div>
                </form>

                <div className="grid grid-rows-[auto_1fr]">
                    <TaskStrip
                        task={activeTask}
                        platformName={platformName(activeTask?.status?.platform ?? activeTask?.platform)}
                        isCancelling={isCancelling}
                        onCancel={cancelActiveTask}
                        onDismiss={stopTracking}
                    />
                    <FreshnessPlan platform={platform} categoriesResponse={categoriesResponse} />
                </div>
            </div>

            <CitySelectionModal
                isOpen={isMapOpen}
                onClose={() => setIsMapOpen(false)}
                selectedCities={selectedCities}
                onCitiesChange={setSelectedCities}
                selectedDistricts={selectedDistricts}
                onDistrictsChange={setSelectedDistricts}
            />
        </div>
    );
}

type ScrapingValue = ReturnType<typeof useScraping>;

function TaskStrip({ task, platformName, isCancelling, onCancel, onDismiss }: {
    task: ScrapingValue['activeTask'];
    platformName: string;
    isCancelling: boolean;
    onCancel: () => void;
    onDismiss: () => void;
}) {
    const [logsOpen, setLogsOpen] = useState(false);
    if (!task) {
        return (
            <section aria-label="Aktif tarama" className="px-6 lg:px-9 py-[22px] border-b-2 border-[#1A1A1A] text-[#5A5A55]">
                Şu an çalışan tarama yok.
            </section>
        );
    }
    const status = task.status?.status ?? 'queued';
    const copy = STATUS_COPY[status] ?? STATUS_COPY.queued;
    const progress = Math.max(0, Math.min(100, Math.round(task.status?.progress ?? 0)));
    const started = task.status?.started_at
        ? new Date(task.status.started_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
        : null;
    const logs = [...task.logs].reverse();
    return (
        // Fareyle üzerine gelince (ya da klavyeyle odaklanınca) worker logları şeridin hemen altında, aynı genişlikte açılır.
        <div
            className={`relative ${focusRing}`}
            tabIndex={0}
            aria-describedby={logsOpen ? 'task-logs' : undefined}
            onMouseEnter={() => setLogsOpen(true)}
            onMouseLeave={() => setLogsOpen(false)}
            onFocus={() => setLogsOpen(true)}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setLogsOpen(false); }}
        >
            <section aria-label="Aktif tarama" aria-live="polite" className="grid grid-cols-[auto_1fr_auto] items-center gap-x-5 gap-y-3 px-6 lg:px-9 py-[22px] border-b-2 border-[#1A1A1A]">
                <span aria-hidden="true" className="size-3.5 rounded-full border-2 border-[#1A1A1A]" style={{ background: copy.dot }} />
                <div className="min-w-0">
                    <h2 className="text-xl font-bold">{copy.title}{platformName ? `: ${platformName}` : ''}</h2>
                    <p className="truncate text-sm text-[#5A5A55]">
                        {[task.status?.message, `%${progress}`, started && `başlangıç ${started}`].filter(Boolean).join(' · ')}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    {task.isFinished ? (
                        <button type="button" onClick={onDismiss} className={`border-2 border-[#1A1A1A] px-[18px] py-2 font-bold hover:bg-[#F4F4EF] ${focusRing}`}>Kapat</button>
                    ) : (
                        <button type="button" onClick={onCancel} disabled={isCancelling} className={`border-2 border-[#D9473A] px-[18px] py-2 font-bold text-[#B5352A] hover:bg-[#FBEAE8] disabled:opacity-60 ${focusRing}`}>
                            {isCancelling ? 'Durduruluyor…' : 'Durdur'}
                        </button>
                    )}
                </div>
                <div
                    role="progressbar"
                    aria-valuenow={progress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="İlerleme"
                    className="col-span-3 h-2.5 border-2 border-[#1A1A1A] bg-[repeating-linear-gradient(45deg,transparent_0_5px,#D6D6D0_5px_6px)]"
                >
                    <div className="h-full border-r-2 border-[#1A1A1A] bg-[#F2D649] motion-safe:transition-[width] motion-safe:duration-700 motion-safe:ease-out" style={{ width: `${progress}%` }} />
                </div>
            </section>
            {logsOpen && (
                <div id="task-logs" className="absolute left-0 top-full z-20 flex w-full max-h-80 flex-col-reverse overflow-y-auto border-b-2 border-[#1A1A1A] bg-white px-6 lg:px-9 py-3 font-mono text-[13px] leading-6 shadow-[0_16px_32px_-12px_rgba(26,26,26,0.35)]">
                    {/* Ters sıra + column-reverse: en yeni satır altta kalır ve kaydırma kendiliğinden en altta durur. */}
                    {logs.length === 0 ? (
                        <p className="text-[#5A5A55]">Henüz log yok.</p>
                    ) : (
                        logs.map((entry, i) => {
                            const tag = logTag(entry);
                            return (
                                <p key={`${i}-${entry.text}`} className={`whitespace-pre-wrap break-words ${i === 0 ? 'bg-[#FBF5D2]' : ''}`}>
                                    <span className="inline-block w-[8ch] font-bold" style={{ color: tag.color }}>{tag.label}</span>
                                    <span style={entry.level === 'error' ? { color: tag.color } : undefined}>{entry.text.replace(LEADING_EMOJI, '')}</span>
                                </p>
                            );
                        })
                    )}
                </div>
            )}
        </div>
    );
}

function FreshnessPlan({ platform, categoriesResponse }: { platform: Platform; categoriesResponse: ReturnType<typeof useCategories>['data'] }) {
    const platformName = PLATFORMS.find((p) => p.id === platform)?.name ?? platform;
    // Kategori listesi satılık ve kiralık için ayrı gelir; kutucuk başına tekilleştir.
    const cats = [...(categoriesResponse?.[platform]?.satilik ?? []), ...(categoriesResponse?.[platform]?.kiralik ?? [])]
        .filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i);
    // Oturum tablosu eksik tutulduğu için tazelik doğrudan ilanlardan okunur: sayı ve son eklenme günü.
    const overviews = useQueries({
        queries: cats.map((c) => ({
            queryKey: ['results', 'overview', { platform, category: c.id }],
            queryFn: ({ signal }: { signal: AbortSignal }) => getResultsOverview({ platform, category: c.id }, signal),
            staleTime: 60_000,
        })),
    });
    const loading = !categoriesResponse || overviews.some((q) => q.isPending);
    const failed = overviews.some((q) => q.isError);

    return (
        <section aria-labelledby="fresh-title" className="grid xl:grid-cols-[1fr_220px] gap-7 px-6 lg:px-9 py-6">
            <div>
                <h2 id="fresh-title" className="mb-3 text-sm font-bold">Kayıtlı ilanlar: {platformName}</h2>
                {failed ? (
                    <p role="alert" className="border-2 border-[#D9473A] px-3 py-2.5 text-sm">Kayıtlı ilan bilgisi alınamadı. Sayfayı yenileyip tekrar dene.</p>
                ) : loading ? (
                    <p className="border-2 border-[#1A1A1A] px-3 py-10 text-center text-sm text-[#5A5A55]">Kayıtlı ilanlar yükleniyor…</p>
                ) : (
                    <ul className="grid grid-cols-2 md:grid-cols-4 border-2 border-[#1A1A1A]">
                        {cats.map((c, i) => {
                            const overview = overviews[i]?.data;
                            const count = Object.values(overview?.categories ?? {}).reduce((n, v) => n + v, 0);
                            const lastDay = overview?.history.reduce((max, h) => (h.date > max ? h.date : max), '');
                            const date = count && lastDay ? new Date(`${lastDay}T00:00:00`) : null;
                            const freshness = freshnessOf(date);
                            return (
                                <li
                                    key={c.id}
                                    title={FRESHNESS_LABEL[freshness]}
                                    className="-mb-px flex min-h-[130px] flex-col justify-between border-b border-r border-[#1A1A1A] p-3 [&:nth-child(2n)]:border-r-0 md:[&:nth-child(2n)]:border-r md:[&:nth-child(4n)]:border-r-0"
                                    style={{ background: hatch(colorOf(c.id), freshness) }}
                                >
                                    <span className="self-start border border-[#1A1A1A] bg-white px-1.5 py-px text-[13px]">{c.name}</span>
                                    <div className="flex flex-col items-start gap-1">
                                        <b className="bg-white px-1.5 text-[26px] font-extrabold leading-tight tracking-[-0.02em]">{count.toLocaleString('tr-TR')}</b>
                                        <span className="border border-[#1A1A1A] bg-white px-1.5 py-px text-[13px] font-medium">
                                            {date ? date.toLocaleDateString('tr-TR') : 'Hiç taranmadı'}
                                        </span>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}
                <p className="mt-2 text-[13px] text-[#5A5A55]">Sayı veritabanındaki toplam ilandır; tarih o kategoriye son ilan eklenen gündür.</p>
            </div>

            <aside aria-label="Lejant" className="text-[13px]">
                <h3 className="mb-3 text-sm font-bold">Lejant</h3>
                <ul className="space-y-2">
                    {[['konut', 'Konut'], ['arsa', 'Arsa'], ['isyeri', 'İşyeri'], ['turistik_tesis', 'Turistik Tesis'], ['devremulk', 'Devremülk']].map(([id, name]) => (
                        <li key={id} className="flex items-center gap-2.5">
                            <i aria-hidden="true" className="h-[18px] w-[30px] border-[1.5px] border-[#1A1A1A]" style={{ background: colorOf(id) }} />{name}
                        </li>
                    ))}
                </ul>
                <hr className="my-3.5 border-[#D6D6D0]" />
                <ul className="space-y-2">
                    {(Object.keys(FRESHNESS_LABEL) as Freshness[]).map((f) => (
                        <li key={f} className="flex items-center gap-2.5">
                            <i aria-hidden="true" className="h-[18px] w-[30px] shrink-0 border-[1.5px] border-[#1A1A1A]" style={{ background: hatch('#8A8A85', f) }} />{FRESHNESS_LABEL[f]}
                        </li>
                    ))}
                </ul>
            </aside>
        </section>
    );
}
