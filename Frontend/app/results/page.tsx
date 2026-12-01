'use client';

import { ResultsMap, preloadResultsMap } from '@/components/ui/ResultsMap';
import { ResultsCharts, preloadResultsCharts } from '@/components/ui/ResultsCharts';
import { Download, RefreshCw, Trash2, Eye, X, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useEffect, useState, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { API_BASE_URL, exportToExcel } from '@/lib/api';
import { apiFetch } from '@/lib/http';
import { usePriceSummary, useResults, useResultsFilters, useResultsOverview } from '@/lib/api-hooks';
import { ScrapeResult } from '@/types';
import { SearchableDropdown } from '@/components/ui/SearchableDropdown';
import { useToast } from '@/components/ui/Toast';
import { formatAppDateTime, formatIstanbulDate } from '@/lib/datetime';
import { colorOf } from '@/lib/categoryColor';


const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

// 'İşyeri' / 'Devremülk' görünen adlarını colorOf'un beklediği 'isyeri' / 'devremulk' anahtarına indirger.
const categoryKey = (name?: string) => (name ?? '').toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '');

// Zenginleştirilmiş veri tipi
interface RichResult extends ScrapeResult {
    city?: string;
    listing_type?: string;
    file_size_mb?: number;
}


interface PreviewData {
    data: Array<Record<string, unknown>>;
    showing: number;
    total: number;
}

interface ClearResultsResponse {
    status?: string;
    detail?: string;
    message?: string;
}

export default function ResultsPage() {
    const searchParams = useSearchParams();
    const viewParam = searchParams.get('view') as 'map' | 'table' | 'charts' | null;

    const viewMode = viewParam === 'table' || viewParam === 'charts' ? viewParam : 'map';
    const queryClient = useQueryClient();
    const toast = useToast();
    const [clearing, setClearing] = useState(false);

    useEffect(() => {
        if (viewMode === 'map') {
            preloadResultsMap();
        } else if (viewMode === 'charts') {
            preloadResultsCharts();
        }
    }, [viewMode]);
    const [showClearConfirm, setShowClearConfirm] = useState(false);

    // Filtreler
    const [platformFilter, setPlatformFilter] = useState<string>('all');
    const [categoryFilter, setCategoryFilter] = useState<string>('all');
    const [listingTypeFilter, setListingTypeFilter] = useState<string>('all');
    const [subtypeFilter, setSubtypeFilter] = useState<string>('all');

    // Tablo görünümü için şehir/ilçe filtreleri
    const [cityFilter, setCityFilter] = useState<string[]>([]);
    const [districtFilter, setDistrictFilter] = useState<string[]>([]);
    const [cityDropdownOpen, setCityDropdownOpen] = useState(false);
    const [districtDropdownOpen, setDistrictDropdownOpen] = useState(false);

    // Tablo görünümü için sayfalama
    const [requestedPage, setCurrentPage] = useState(1);
    const itemsPerPage = 20;

    // Dışarı tıklama algılama ref'leri
    const cityDropdownRef = useRef<HTMLDivElement>(null);
    const districtDropdownRef = useRef<HTMLDivElement>(null);

    // Şehir/ilçe dropdown arama durumları
    const [citySearch, setCitySearch] = useState('');
    const [districtSearch, setDistrictSearch] = useState('');

    // Önizleme Modalı
    const [previewData, setPreviewData] = useState<PreviewData | null>(null);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [previewFile, setPreviewFile] = useState<string | null>(null);

    const [exporting, setExporting] = useState(false);
    const filters = {
        platform: platformFilter,
        category: categoryFilter,
        listing_type: listingTypeFilter,
        subtype: subtypeFilter,
    };
    const tableView = viewMode === 'table';
    const hasOverviewFilters = Object.values(filters).some(value => value !== 'all');
    const showPrices = viewMode === 'charts' && categoryFilter !== 'all' && listingTypeFilter !== 'all';
    const pageQuery = useResults(
        { ...filters, city: cityFilter, district: districtFilter, page: requestedPage, limit: itemsPerPage },
        tableView,
    );
    const overviewQuery = useResultsOverview(filters, !tableView && hasOverviewFilters);
    const priceQuery = usePriceSummary(filters, showPrices);
    const facetsQuery = useResultsFilters(!tableView && !hasOverviewFilters);
    const activeResults = tableView ? pageQuery : hasOverviewFilters ? overviewQuery : facetsQuery;
    const loading = activeResults.isPending || facetsQuery.isPending || (showPrices && priceQuery.isPending);
    const error = activeResults.isError || facetsQuery.isError || (showPrices && priceQuery.isError)
        ? 'Veriler alınırken bir hata oluştu'
        : null;

    const fetchResults = () => Promise.all([
        queryClient.invalidateQueries({ queryKey: ['results'] }),
        queryClient.invalidateQueries({ queryKey: ['stats'] }),
    ]);

    const clearResults = async () => {
        try {
            setClearing(true);
            const res = await apiFetch(`${API_BASE_URL}/clear-results`, {
                method: 'DELETE',
            });
            const payload = await res.json().catch(() => ({} as ClearResultsResponse));
            if (!res.ok || payload?.status === 'error') {
                throw new Error(payload?.detail || payload?.message || 'Toplu temizleme başarısız');
            }

            setCurrentPage(1);
            setShowClearConfirm(false);
            await fetchResults();
        } catch (err) {
            console.error('Clear failed:', err);
            toast.error('Sonuçlar temizlenemedi', err instanceof Error ? err.message : undefined);
        } finally {
            setClearing(false);
        }
    };

    const deleteResult = async (result: RichResult) => {
        const desc = `${result.city || 'Bilinmiyor'} - ${result.platform} ${result.category} (${result.count} ilan)`;
        if (!confirm(`"${desc}" grubunu silmek istediğinize emin misiniz?`)) return;

        try {
            const params = new URLSearchParams();
            if (result.platform) params.append('platform', result.platform);
            if (result.category) params.append('kategori', result.category);
            if (result.listing_type) params.append('ilan_tipi', result.listing_type);
            if (result.city) params.append('city', result.city);
            if (result.district) params.append('district', result.district);
            if (result.subtype) params.append('alt_kategori', result.subtype);

            const res = await apiFetch(`${API_BASE_URL}/listings/group?${params}`, {
                method: 'DELETE',
            });
            if (res.ok) await fetchResults();
        } catch (err) {
            console.error('Delete failed:', err);
        }
    };

    // Preview için seçilen result
    const [previewResult, setPreviewResult] = useState<RichResult | null>(null);

    const openPreview = async (result: RichResult) => {
        setPreviewResult(result);
        setPreviewFile(result.city || 'Preview'); // Sadece başlık için
        setPreviewLoading(true);
        try {
            // Veritabanından filtrelenmiş önizleme çek
            const params = new URLSearchParams();
            if (result.platform) {
                const platformMap: Record<string, string> = { 'HepsiEmlak': 'hepsiemlak', 'Emlakjet': 'emlakjet' };
                params.append('platform', platformMap[result.platform] || result.platform.toLowerCase());
            }
            if (result.category) {
                const categoryMap: Record<string, string> = { 'Konut': 'konut', 'Arsa': 'arsa', 'İşyeri': 'isyeri', 'Devremülk': 'devremulk' };
                params.append('kategori', categoryMap[result.category] || result.category.toLowerCase());
            }
            if (result.listing_type) {
                const typeMap: Record<string, string> = { 'Satılık': 'satilik', 'Kiralık': 'kiralik' };
                params.append('ilan_tipi', typeMap[result.listing_type] || result.listing_type.toLowerCase());
            }
            if (result.city) params.append('city', result.city);
            if (result.district) params.append('district', result.district);
            params.append('limit', '20');

            const res = await apiFetch(`${API_BASE_URL}/listings/preview?${params}`);
            const data = await res.json();
            setPreviewData(data);
        } catch (err) {
            console.error('Preview failed:', err);
        } finally {
            setPreviewLoading(false);
        }
    };

    // Excel export fonksiyonu
    const downloadExcel = async (result: RichResult) => {
        try {
            const params: Record<string, string> = {};
            if (result.platform) {
                const platformMap: Record<string, string> = { 'HepsiEmlak': 'hepsiemlak', 'Emlakjet': 'emlakjet' };
                params.platform = platformMap[result.platform] || result.platform.toLowerCase();
            }
            if (result.category) {
                const categoryMap: Record<string, string> = { 'Konut': 'konut', 'Arsa': 'arsa', 'İşyeri': 'isyeri', 'Devremülk': 'devremulk' };
                params.kategori = categoryMap[result.category] || result.category.toLowerCase();
            }
            if (result.listing_type) {
                const typeMap: Record<string, string> = { 'Satılık': 'satilik', 'Kiralık': 'kiralik' };
                params.ilan_tipi = typeMap[result.listing_type] || result.listing_type.toLowerCase();
            }
            if (result.city) params.city = result.city;
            if (result.district) params.district = result.district;

            const blob = await exportToExcel(params);
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${result.city || result.platform}_${result.category}_export.xlsx`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);
        } catch (err) {
            console.error('Export failed:', err);
        }
    };


    // Dışarı tıklayınca dropdown'ları kapat
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (cityDropdownRef.current && !cityDropdownRef.current.contains(event.target as Node)) {
                setCityDropdownOpen(false);
            }
            if (districtDropdownRef.current && !districtDropdownRef.current.contains(event.target as Node)) {
                setDistrictDropdownOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const resultPage = pageQuery.data;
    const facets = facetsQuery.data;
    const overview = hasOverviewFilters ? overviewQuery.data : facets?.overview;
    const totalFiles = facets?.total_groups ?? 0;
    const totalRecords = facets?.total_listings ?? 0;
    const latestDate = facets?.last_scrape || '-';
    const platforms = facets?.platforms ?? [];
    const categories = facets?.categories ?? [];
    const listingTypes = facets?.listing_types ?? [];
    const subtypes = facets?.subtypes ?? [];
    const locations = facets?.locations ?? {};
    const cities = Object.keys(locations).sort();
    const uniqueCities = cities.length;
    const districts = [...new Set((cityFilter.length ? cityFilter : cities).flatMap(city => locations[city] ?? []))].sort();

    // Şehir filtresi değişince ilçe filtresini temizle
    const handleCityFilterChange = (city: string) => {
        setCityFilter(prev => {
            if (prev.includes(city)) {
                return prev.filter(c => c !== city);
            } else {
                return [...prev, city];
            }
        });
        setDistrictFilter([]); // Clear district filter when city changes
    };

    const handleDistrictFilterChange = (district: string) => {
        setDistrictFilter(prev => {
            if (prev.includes(district)) {
                return prev.filter(d => d !== district);
            } else {
                return [...prev, district];
            }
        });
    };

    const toggleAllCities = () => {
        if (cityFilter.length === cities.length) {
            setCityFilter([]);
        } else {
            setCityFilter([...cities]);
        }
        setDistrictFilter([]);
    };

    const toggleAllDistricts = () => {
        if (districtFilter.length === districts.length) {
            setDistrictFilter([]);
        } else {
            setDistrictFilter([...districts]);
        }
    };

    const currentPage = resultPage?.page ?? requestedPage;
    const filteredTotal = resultPage?.total ?? 0;
    const totalPages = resultPage?.pages ?? 0;
    const startIndex = (currentPage - 1) * itemsPerPage;
    const paginatedResults = resultPage?.items ?? [];

    // Filtreler değişince 1. sayfaya dön
    const handleCityFilterChangeWithReset = (city: string) => {
        handleCityFilterChange(city);
        setCurrentPage(1);
    };

    const handleDistrictFilterChangeWithReset = (district: string) => {
        handleDistrictFilterChange(district);
        setCurrentPage(1);
    };

    const toggleAllCitiesWithReset = () => {
        toggleAllCities();
        setCurrentPage(1);
    };

    const toggleAllDistrictsWithReset = () => {
        toggleAllDistricts();
        setCurrentPage(1);
    };

    // isPending yalnızca ilk yüklemede true; Yenile'nin arka plan refetch'i isFetching ile görünür.
    const refreshing = activeResults.isFetching || facetsQuery.isFetching;

    const exportAll = async () => {
        setExporting(true);
        try {
            // Görüntülenen adları DB değerlerine eşle
            const platformMap: Record<string, string> = { 'HepsiEmlak': 'hepsiemlak', 'Emlakjet': 'emlakjet' };
            const categoryMap: Record<string, string> = { 'Konut': 'konut', 'Arsa': 'arsa', 'İşyeri': 'isyeri' };
            const listingMap: Record<string, string> = { 'Satılık': 'satilik', 'Kiralık': 'kiralik' };

            const blob = await exportToExcel({
                platform: platformMap[platformFilter] || (platformFilter !== 'all' ? platformFilter : undefined),
                kategori: categoryMap[categoryFilter] || (categoryFilter !== 'all' ? categoryFilter : undefined),
                ilan_tipi: listingMap[listingTypeFilter] || (listingTypeFilter !== 'all' ? listingTypeFilter : undefined),
                city: cityFilter.length === 1 ? cityFilter[0] : undefined,
            });

            // Dosyayı indir
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `export_${formatIstanbulDate(new Date())}.xlsx`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);
        } catch (err) {
            toast.error("Excel'e aktarılamadı", err instanceof Error ? err.message : undefined);
        } finally {
            setExporting(false);
        }
    };

    const closePreview = () => { setPreviewFile(null); setPreviewResult(null); };

    const tableHead = 'px-3.5 py-2.5 text-xs font-bold uppercase tracking-[0.04em] text-ink-2 border-b-2 border-ink';
    const iconBtn = `inline-flex h-8 w-8 items-center justify-center border-[1.5px] bg-white ${focusRing}`;
    const pageBtn = `inline-flex h-9 min-w-9 items-center justify-center border-2 border-ink px-2 sm:h-10 sm:min-w-10 sm:px-3 text-sm font-bold disabled:cursor-not-allowed disabled:bg-paper-2 disabled:text-ink-2 ${focusRing}`;
    const pageLi = '-ml-[2px] first:ml-0';
    const dropdownTrigger = (open: boolean) =>
        `flex min-h-11 w-full items-center justify-between gap-2 border-2 border-ink px-3.5 text-[15px] disabled:cursor-not-allowed disabled:text-ink-2 ${open ? 'bg-highlight' : 'bg-white'} ${focusRing}`;
    const dropdownPopup = 'absolute left-0 right-0 top-full -mt-[2px] z-50 border-2 border-ink bg-white';
    const dropdownSearch = 'w-full border-b border-rule px-3.5 py-2.5 text-[15px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink';
    const dropdownRow = 'flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[15px] hover:bg-paper-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink';
    const checkbox = (checked: boolean) => (
        <span aria-hidden="true" className={`inline-flex h-4 w-4 shrink-0 items-center justify-center border-2 border-ink ${checked ? 'bg-ink' : 'bg-white'}`}>
            {checked && (
                <svg className="h-2.5 w-2.5 text-konut" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path d="M1.5 5l2.5 2.5 4.5-5" />
                </svg>
            )}
        </span>
    );
    const clearBtn = `min-h-11 border-2 border-danger px-3 text-xs font-bold text-danger ${focusRing}`;
    const actionBtn = `inline-flex min-h-10 items-center gap-2 border-2 border-ink px-4 text-sm font-bold disabled:opacity-60 ${focusRing}`;

    return (
        <div className="min-h-[calc(100vh-4rem)] bg-white text-ink font-imar tabular-nums">
            <section className="mx-auto flex max-w-[1280px] flex-col gap-5 px-4 py-7 sm:px-6 lg:px-10" aria-labelledby="results-title">
                <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <p className="text-xs font-bold uppercase tracking-[0.04em] text-ink-2">Son tarama: {latestDate}</p>
                        <h1 id="results-title" className="mt-0.5 text-[40px] font-extrabold leading-[1.05] tracking-[-0.02em]">Sonuçlar</h1>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                        <nav className="flex border-2 border-ink" aria-label="Görünüm">
                            {([['map', 'Harita'], ['table', 'Tablo'], ['charts', 'Grafikler']] as const).map(([mode, label]) => (
                                <Link
                                    key={mode}
                                    href={`/results?view=${mode}`}
                                    aria-current={viewMode === mode ? 'page' : undefined}
                                    className={`flex min-h-10 items-center px-5 text-sm font-bold ${viewMode === mode ? 'bg-ink text-konut' : ''} ${focusRing}`}
                                >
                                    {label}
                                </Link>
                            ))}
                        </nav>

                        <nav className="flex flex-wrap items-center gap-3" aria-label="Sayfa kontrolleri">
                            <button
                                type="button"
                                onClick={fetchResults}
                                disabled={refreshing}
                                className={actionBtn}
                                title="Yenile"
                                aria-label="Verileri yenile"
                            >
                                <RefreshCw className={`h-4 w-4 ${refreshing ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
                                Yenile
                            </button>

                            <button
                                type="button"
                                onClick={exportAll}
                                disabled={exporting}
                                className={`${actionBtn} bg-konut`}
                                title="Excel'e Aktar"
                                aria-label="Excel'e aktar"
                            >
                                <Download className="h-4 w-4" aria-hidden="true" />
                                Excel
                            </button>

                            {totalFiles > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setShowClearConfirm(true)}
                                    className={`${actionBtn} border-danger text-danger`}
                                    title="Sonuçları Temizle"
                                    aria-label="Sonuçları temizle"
                                >
                                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                                    Temizle
                                </button>
                            )}
                        </nav>
                    </div>
                </div>

                <form
                    className="m-0 grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-[2px] border-2 border-ink bg-ink"
                    role="search"
                    aria-label="Veri filtreleri"
                    onSubmit={(e) => e.preventDefault()}
                >
                    <SearchableDropdown
                        id="platform-filter"
                        label="Platform"
                        value={platformFilter}
                        onChange={(value) => { setPlatformFilter(value); setCurrentPage(1); }}
                        options={platforms}
                    />
                    <SearchableDropdown
                        id="listing-type-filter"
                        label="İlan Tipi"
                        value={listingTypeFilter}
                        onChange={(value) => { setListingTypeFilter(value); setCurrentPage(1); }}
                        options={listingTypes}
                    />
                    <SearchableDropdown
                        id="category-filter"
                        label="Kategori"
                        value={categoryFilter}
                        onChange={(value) => { setCategoryFilter(value); setCurrentPage(1); }}
                        options={categories}
                    />
                    {subtypes.length > 0 && (
                        <SearchableDropdown
                            id="subtype-filter"
                            label="Alt Kategori"
                            value={subtypeFilter}
                            onChange={(value) => { setSubtypeFilter(value); setCurrentPage(1); }}
                            options={subtypes}
                        />
                    )}
                </form>

                {/* Son tarama tarihi üstteki eyebrow'da; burada tekrarlanırsa e2e getByText iki eşleşme bulur. */}
                <section aria-label="Özet istatistikler">
                    <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-[2px] border-2 border-ink bg-ink">
                        <div className="flex items-baseline justify-between gap-3 bg-white px-5 py-3.5">
                            <dt className="text-xs font-bold uppercase tracking-[0.04em] text-ink-2">Toplam İlan</dt>
                            <dd className="m-0 text-[28px] font-extrabold leading-none tracking-[-0.02em]" aria-label={`Toplam ilan sayısı: ${totalRecords.toLocaleString()}`}>
                                {totalRecords.toLocaleString('tr-TR')}
                            </dd>
                        </div>
                        <div className="flex items-baseline justify-between gap-3 bg-white px-5 py-3.5">
                            <dt className="text-xs font-bold uppercase tracking-[0.04em] text-ink-2">Şehir</dt>
                            <dd className="m-0 text-[28px] font-extrabold leading-none tracking-[-0.02em]">{uniqueCities.toLocaleString('tr-TR')}</dd>
                        </div>
                        <div className="flex items-baseline justify-between gap-3 bg-white px-5 py-3.5">
                            <dt className="text-xs font-bold uppercase tracking-[0.04em] text-ink-2">Dosya</dt>
                            <dd className="m-0 text-[28px] font-extrabold leading-none tracking-[-0.02em]">{totalFiles.toLocaleString('tr-TR')}</dd>
                        </div>
                    </dl>
                </section>

                <main className="min-h-[400px]" aria-live="polite">
                    {loading ? (
                        <p className="border-2 border-ink px-5 py-16 text-center font-bold">Veriler yükleniyor...</p>
                    ) : error ? (
                        <div className="mx-auto flex max-w-lg flex-col items-center gap-4 border-2 border-danger px-5 py-12 text-center">
                            <h3 className="text-xl font-extrabold text-danger">Veri Alınamadı</h3>
                            <p className="text-ink-2">{error}</p>
                            <button type="button" onClick={fetchResults} className={`${actionBtn} border-danger text-danger`}>
                                Tekrar Dene
                            </button>
                        </div>
                    ) : totalFiles === 0 || (!tableView && !overview?.cities.length) ? (
                        <div className="flex flex-col items-center gap-2 border-2 border-ink px-5 py-16 text-center">
                            <h3 className="text-2xl font-extrabold">Henüz Sonuç Yok</h3>
                            <p className="text-ink-2">Yeni bir tarama başlatarak emlak verilerini toplamaya başlayın.</p>
                        </div>
                    ) : viewMode === 'map' ? (
                        <figure className="m-0" aria-label="Sonuçlar haritası">
                            <ResultsMap
                                results={overview?.cities ?? []}
                                platformFilter={platformFilter}
                                categoryFilter={categoryFilter}
                                listingTypeFilter={listingTypeFilter}
                                subtypeFilter={subtypeFilter}
                            />
                        </figure>
                    ) : viewMode === 'charts' ? (
                        <figure className="m-0" aria-label="Sonuç grafikleri">
                            {overview && (
                                <ResultsCharts
                                    overview={overview}
                                    priceData={priceQuery.data}
                                    categoryFilter={categoryFilter}
                                    listingTypeFilter={listingTypeFilter}
                                />
                            )}
                        </figure>
                    ) : (
                        <section className="border-2 border-ink" aria-label="Tablo görünümü">
                            <form
                                className="m-0 flex flex-wrap items-start gap-3 border-b-2 border-ink px-5 py-4"
                                role="search"
                                aria-label="Konum filtreleri"
                                onSubmit={(e) => e.preventDefault()}
                            >
                                <div className="relative flex-[1_1_260px]" ref={cityDropdownRef}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setCityDropdownOpen(!cityDropdownOpen);
                                            setDistrictDropdownOpen(false);
                                            if (!cityDropdownOpen) setCitySearch('');
                                        }}
                                        className={dropdownTrigger(cityDropdownOpen)}
                                    >
                                        <span>
                                            <span className="mr-2 text-xs font-bold uppercase tracking-[0.04em] text-ink-2">İl</span>
                                            <b>
                                                {cityFilter.length === 0 ? 'İl Seçin' :
                                                 cityFilter.length === cities.length ? 'Tüm İller' :
                                                 `${cityFilter.length} İl Seçili`}
                                            </b>
                                        </span>
                                        <ChevronDown className={`h-3 w-3 shrink-0 ${cityDropdownOpen ? 'rotate-180' : ''}`} strokeWidth={3} aria-hidden="true" />
                                    </button>

                                    {cityDropdownOpen && (
                                        <div className={dropdownPopup}>
                                            <input
                                                type="text"
                                                value={citySearch}
                                                onChange={(e) => setCitySearch(e.target.value)}
                                                placeholder="İl ara..."
                                                className={dropdownSearch}
                                                onClick={(e) => e.stopPropagation()}
                                            />

                                            <div className="max-h-64 overflow-y-auto">
                                                <button
                                                    type="button"
                                                    onClick={toggleAllCitiesWithReset}
                                                    className={`${dropdownRow} border-b border-rule bg-paper-2 text-[13px] font-bold`}
                                                >
                                                    {checkbox(cityFilter.length === cities.length)}
                                                    Tümünü Seç
                                                </button>

                                                {cities.filter(city => city.toLowerCase().includes(citySearch.toLowerCase())).length > 0 ? (
                                                    cities.filter(city => city.toLowerCase().includes(citySearch.toLowerCase())).map(city => (
                                                        <button
                                                            type="button"
                                                            key={city}
                                                            onClick={() => handleCityFilterChangeWithReset(city)}
                                                            className={`${dropdownRow} ${cityFilter.includes(city) ? 'bg-highlight' : ''}`}
                                                        >
                                                            {checkbox(cityFilter.includes(city))}
                                                            {city}
                                                        </button>
                                                    ))
                                                ) : (
                                                    <div className="px-3.5 py-3 text-center text-[15px] text-ink-2">Sonuç bulunamadı</div>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {cityFilter.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setCityFilter([]);
                                            setDistrictFilter([]);
                                            setCurrentPage(1);
                                        }}
                                        className={clearBtn}
                                        aria-label="Şehir filtresini temizle"
                                    >
                                        Temizle
                                    </button>
                                )}

                                <div className="relative flex-[1_1_260px]" ref={districtDropdownRef}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (cityFilter.length > 0 && districts.length > 0) {
                                                setDistrictDropdownOpen(!districtDropdownOpen);
                                                setCityDropdownOpen(false);
                                                if (!districtDropdownOpen) setDistrictSearch('');
                                            }
                                        }}
                                        disabled={cityFilter.length === 0 || districts.length === 0}
                                        className={dropdownTrigger(districtDropdownOpen)}
                                    >
                                        <span>
                                            <span className="mr-2 text-xs font-bold uppercase tracking-[0.04em] text-ink-2">İlçe</span>
                                            <b>
                                                {cityFilter.length === 0 ? 'Önce İl Seçin' :
                                                 districts.length === 0 ? 'İlçe Yok' :
                                                 districtFilter.length === 0 ? 'İlçe Seçin' :
                                                 districtFilter.length === districts.length ? 'Tüm İlçeler' :
                                                 `${districtFilter.length} İlçe Seçili`}
                                            </b>
                                        </span>
                                        <ChevronDown className={`h-3 w-3 shrink-0 ${districtDropdownOpen ? 'rotate-180' : ''}`} strokeWidth={3} aria-hidden="true" />
                                    </button>

                                    {districtDropdownOpen && districts.length > 0 && (
                                        <div className={dropdownPopup}>
                                            <input
                                                type="text"
                                                value={districtSearch}
                                                onChange={(e) => setDistrictSearch(e.target.value)}
                                                placeholder="İlçe ara..."
                                                className={dropdownSearch}
                                                onClick={(e) => e.stopPropagation()}
                                            />

                                            <div className="max-h-64 overflow-y-auto">
                                                <button
                                                    type="button"
                                                    onClick={toggleAllDistrictsWithReset}
                                                    className={`${dropdownRow} border-b border-rule bg-paper-2 text-[13px] font-bold`}
                                                >
                                                    {checkbox(districtFilter.length === districts.length)}
                                                    Tümünü Seç
                                                </button>

                                                {districts.filter(district => district.toLowerCase().includes(districtSearch.toLowerCase())).length > 0 ? (
                                                    districts.filter(district => district.toLowerCase().includes(districtSearch.toLowerCase())).map(district => (
                                                        <button
                                                            type="button"
                                                            key={district}
                                                            onClick={() => handleDistrictFilterChangeWithReset(district)}
                                                            className={`${dropdownRow} ${districtFilter.includes(district) ? 'bg-highlight' : ''}`}
                                                        >
                                                            {checkbox(districtFilter.includes(district))}
                                                            {district}
                                                        </button>
                                                    ))
                                                ) : (
                                                    <div className="px-3.5 py-3 text-center text-[15px] text-ink-2">Sonuç bulunamadı</div>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {districtFilter.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDistrictFilter([]);
                                            setCurrentPage(1);
                                        }}
                                        className={clearBtn}
                                        aria-label="İlçe filtresini temizle"
                                    >
                                        Temizle
                                    </button>
                                )}
                            </form>

                            <div className="overflow-x-auto">
                                <table className="w-full border-collapse text-sm">
                                    <thead>
                                        <tr>
                                            <th scope="col" className={`${tableHead} text-left`}>Şehir</th>
                                            <th scope="col" className={`${tableHead} text-left`}>İlçe</th>
                                            <th scope="col" className={`${tableHead} text-left`}>Platform</th>
                                            <th scope="col" className={`${tableHead} text-left`}>Kategori</th>
                                            <th scope="col" className={`${tableHead} text-left`}>Alt Kategori</th>
                                            <th scope="col" className={`${tableHead} text-left`}>Tür</th>
                                            <th scope="col" className={`${tableHead} text-right`}>İlan</th>
                                            <th scope="col" className={`${tableHead} text-left`}>Tarih</th>
                                            <th scope="col" className={`${tableHead} text-right`}>İşlem</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {paginatedResults.length === 0 && (
                                            <tr><td colSpan={9} className="py-8 text-center text-ink-2">Filtrelere uyan sonuç yok.</td></tr>
                                        )}
                                        {paginatedResults.map((result) => (
                                            <tr key={result.id} className="border-b border-rule hover:bg-paper-2">
                                                <td className="px-3.5 py-2.5 font-bold">{result.city || 'Bilinmiyor'}</td>
                                                <td className="px-3.5 py-2.5">{result.district || <span className="text-ink-2">-</span>}</td>
                                                <td className="px-3.5 py-2.5">
                                                    <span className={`border-[1.5px] border-ink px-1.5 py-0.5 text-xs font-bold ${result.platform === 'Emlakjet' ? 'bg-ink text-white' : ''}`}>
                                                        {result.platform}
                                                    </span>
                                                </td>
                                                <td className="px-3.5 py-2.5">
                                                    <span className="inline-flex items-center gap-2">
                                                        <span
                                                            aria-hidden="true"
                                                            className="inline-block h-3.5 w-3.5 shrink-0 border-[1.5px] border-ink"
                                                            style={{ background: colorOf(categoryKey(result.category)) }}
                                                        />
                                                        {result.category}
                                                    </span>
                                                </td>
                                                <td className="px-3.5 py-2.5 text-ink-2">{result.subtype || '-'}</td>
                                                <td className="px-3.5 py-2.5">{result.listing_type || '-'}</td>
                                                <td className="px-3.5 py-2.5 text-right font-bold">{(result.count || 0).toLocaleString()}</td>
                                                <td className="px-3.5 py-2.5 text-ink-2">{formatAppDateTime(result.date_iso || result.date)}</td>
                                                <td className="px-3.5 py-2.5 text-right">
                                                    <div className="inline-flex gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => openPreview(result)}
                                                            className={`${iconBtn} border-ink`}
                                                            title="Önizle"
                                                            aria-label="Önizle"
                                                        >
                                                            <Eye className="h-4 w-4" aria-hidden="true" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => downloadExcel(result)}
                                                            className={`${iconBtn} border-ink`}
                                                            title="Excel İndir"
                                                            aria-label="Excel İndir"
                                                        >
                                                            <Download className="h-4 w-4" aria-hidden="true" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => deleteResult(result)}
                                                            className={`${iconBtn} border-danger text-danger`}
                                                            title="Sil"
                                                            aria-label="Sil"
                                                        >
                                                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {totalPages > 1 && (
                                <nav className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink px-3 py-3 sm:px-5" aria-label="Sayfa navigasyonu">
                                    <p className="text-sm text-ink-2" aria-live="polite">
                                        Toplam {filteredTotal} kayıttan {startIndex + 1}-{startIndex + paginatedResults.length} arası gösteriliyor
                                    </p>
                                    <ul className="m-0 flex flex-wrap list-none items-center p-0" role="list">
                                        <li className={pageLi}>
                                            <button type="button" onClick={() => setCurrentPage(1)} disabled={currentPage === 1} className={pageBtn} aria-label="İlk sayfa">
                                                <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        </li>
                                        <li className={pageLi}>
                                            <button type="button" onClick={() => setCurrentPage(Math.max(1, currentPage - 1))} disabled={currentPage === 1} className={pageBtn} aria-label="Önceki sayfa">
                                                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        </li>

                                        {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                                            let pageNum;
                                            if (totalPages <= 5) {
                                                pageNum = i + 1;
                                            } else if (currentPage <= 3) {
                                                pageNum = i + 1;
                                            } else if (currentPage >= totalPages - 2) {
                                                pageNum = totalPages - 4 + i;
                                            } else {
                                                pageNum = currentPage - 2 + i;
                                            }
                                            return (
                                                <li key={pageNum} className={pageLi}>
                                                    <button
                                                        type="button"
                                                        onClick={() => setCurrentPage(pageNum)}
                                                        className={`${pageBtn} ${currentPage === pageNum ? 'bg-ink text-konut' : ''}`}
                                                        aria-label={`Sayfa ${pageNum}`}
                                                        aria-current={currentPage === pageNum ? 'page' : undefined}
                                                    >
                                                        {pageNum}
                                                    </button>
                                                </li>
                                            );
                                        })}

                                        <li className={pageLi}>
                                            <button type="button" onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))} disabled={currentPage === totalPages} className={pageBtn} aria-label="Sonraki sayfa">
                                                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        </li>
                                        <li className={pageLi}>
                                            <button type="button" onClick={() => setCurrentPage(totalPages)} disabled={currentPage === totalPages} className={pageBtn} aria-label="Son sayfa">
                                                <ChevronsRight className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        </li>
                                    </ul>
                                </nav>
                            )}
                        </section>
                    )}
                </main>

                {/* Temizleme Onay Modalı */}
                {showClearConfirm && (
                    <div
                        className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-4"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="clear-dialog-title"
                        aria-describedby="clear-dialog-description"
                    >
                        <article className="flex w-full max-w-md flex-col border-2 border-ink bg-white">
                            <header className="border-b-2 border-ink px-5 py-4">
                                <h2 id="clear-dialog-title" className="text-lg font-extrabold">Sonuçları Temizle</h2>
                                <p className="text-sm font-bold text-danger">Bu işlem geri alınamaz!</p>
                            </header>
                            <p id="clear-dialog-description" className="px-5 py-5">
                                Tüm tarama sonuçları ({totalFiles} dosya, {totalRecords} ilan) kalıcı olarak silinecek.
                            </p>
                            <footer className="flex gap-3 border-t-2 border-ink px-5 py-4">
                                <button type="button" onClick={() => setShowClearConfirm(false)} className={`${actionBtn} flex-1 justify-center`}>
                                    İptal
                                </button>
                                <button
                                    type="button"
                                    onClick={clearResults}
                                    disabled={clearing}
                                    className={`${actionBtn} flex-1 justify-center border-danger bg-danger text-white`}
                                >
                                    {clearing ? <RefreshCw className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
                                    {clearing ? 'Siliniyor...' : 'Evet, Sil'}
                                </button>
                            </footer>
                        </article>
                    </div>
                )}

                {/* Önizleme Modalı */}
                {previewFile && (
                    <div
                        className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-4"
                        onClick={closePreview}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="preview-dialog-title"
                    >
                        <article className="flex max-h-[80vh] w-full max-w-5xl flex-col overflow-hidden border-2 border-ink bg-white" onClick={(e) => e.stopPropagation()}>
                            <header className="flex items-stretch justify-between border-b-2 border-ink">
                                <div className="px-5 py-4">
                                    <h2 id="preview-dialog-title" className="text-lg font-extrabold">Veri Önizleme</h2>
                                    <p className="text-sm text-ink-2">
                                        {previewResult ? `${previewResult.city || ''} - ${previewResult.platform} - ${previewResult.category}` : previewFile}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={closePreview}
                                    className={`flex w-14 items-center justify-center border-l-2 border-ink ${focusRing}`}
                                    aria-label="Önizlemeyi kapat"
                                >
                                    <X className="h-5 w-5" aria-hidden="true" />
                                </button>
                            </header>

                            <section className="flex-1 overflow-auto p-4" aria-label="Önizleme içeriği">
                                {previewLoading ? (
                                    <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
                                        <span className="font-bold">Yükleniyor...</span>
                                    </div>
                                ) : previewData !== null && previewData.data.length > 0 ? (
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-sm" aria-label="Önizleme verileri">
                                            <thead>
                                                <tr>
                                                    {Object.keys(previewData.data[0]).slice(0, 8).map((key) => (
                                                        <th key={key} scope="col" className={`${tableHead} whitespace-nowrap text-left`}>
                                                            {key}
                                                        </th>
                                                    ))}
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {previewData.data.map((row, idx) => (
                                                    <tr key={idx} className="border-b border-rule">
                                                        {Object.values(row).slice(0, 8).map((val, cidx) => (
                                                            <td key={cidx} className="max-w-[200px] truncate px-3.5 py-2">
                                                                {String(val || '-')}
                                                            </td>
                                                        ))}
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                        <p className="mt-4 text-center text-sm text-ink-2" aria-live="polite">
                                            {previewData.showing} / {previewData.total} kayıt gösteriliyor
                                        </p>
                                    </div>
                                ) : (
                                    <p className="py-12 text-center text-ink-2">Veri bulunamadı</p>
                                )}
                            </section>

                            <footer className="flex justify-end gap-3 border-t-2 border-ink px-5 py-4">
                                <button type="button" onClick={closePreview} className={actionBtn}>
                                    Kapat
                                </button>
                                <button
                                    type="button"
                                    onClick={() => previewResult && downloadExcel(previewResult)}
                                    className={`${actionBtn} bg-konut`}
                                >
                                    <Download className="h-4 w-4" aria-hidden="true" />
                                    Tümünü İndir
                                </button>
                            </footer>
                        </article>
                    </div>
                )}
            </section>
        </div>
    );
}
