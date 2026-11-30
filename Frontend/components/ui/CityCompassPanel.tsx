'use client';

import React, { useMemo, useState } from 'react';
import { Building2, Maximize2, Minimize2, X } from 'lucide-react';

export interface CityDistrictStat {
    name: string;
    count: number;
    share_pct: number;
    median_price: number;
    median_price_per_m2: number | null;
}

export interface CityHistogramBin {
    range: string;
    count: number;
    percentage: number;
    is_peak: boolean;
    is_tail: boolean;
}

export interface CityRoomStat {
    room_type: string;
    count: number;
    share_pct: number;
    median_price: number;
}

export interface CityAnalyticsData {
    city?: string;
    error?: string;
    stats: {
        count: number;
        mean: number;
        std: number;
        min: number;
        q25: number;
        median: number;
        q75: number;
        max: number;
    } | null;
    price_ranges: Array<{
        range: string;
        count: number;
        percentage: number;
    }>;
    histogram?: CityHistogramBin[];
    district_stats?: CityDistrictStat[];
    room_stats?: CityRoomStat[];
    platform_counts?: Record<string, number>;
    median_price_per_m2?: number | null;
    m2_sample_count?: number;
    outlier_count?: number;
    outlier_threshold?: number | null;
    total_listings: number;
    districts?: string[];
}

interface CityCompassPanelProps {
    cityName: string;
    cityStats: CityAnalyticsData | null;
    loading: boolean;
    errorMessage: string | null;
    isExpanded: boolean;
    onToggleExpand: () => void;
    onClose: () => void;
    activeFilters: string[];
}

type DistrictMetric = 'median_price' | 'median_price_per_m2' | 'count';
type DetailTab = 'districts' | 'histogram' | 'rooms';

const formatPrice = (price: number): string => {
    if (price >= 1_000_000) return `${(price / 1_000_000).toFixed(2)}M`;
    if (price >= 1_000) return `${(price / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
    return Math.round(price).toLocaleString('tr-TR');
};

const formatFullTRY = (price: number): string => `${Math.round(price).toLocaleString('tr-TR')} ₺`;

export default function CityCompassPanel({
    cityName,
    cityStats,
    loading,
    errorMessage,
    isExpanded,
    onToggleExpand,
    onClose,
    activeFilters,
}: CityCompassPanelProps) {
    const [districtMetric, setDistrictMetric] = useState<DistrictMetric>('median_price');
    const [detailTab, setDetailTab] = useState<DetailTab>('districts');

    const stats = cityStats?.stats ?? null;
    const outlierThreshold = cityStats?.outlier_threshold;
    const districtStats = useMemo(() => cityStats?.district_stats ?? [], [cityStats?.district_stats]);
    const roomStats = useMemo(() => cityStats?.room_stats ?? [], [cityStats?.room_stats]);
    const histogram: CityHistogramBin[] = useMemo(() => {
        if (cityStats?.histogram && cityStats.histogram.length > 0) {
            return cityStats.histogram;
        }
        return (cityStats?.price_ranges ?? []).map((r) => ({
            range: r.range,
            count: r.count,
            percentage: r.percentage,
            is_peak: false,
            is_tail: false,
        }));
    }, [cityStats]);

    const sortedDistricts = useMemo(() => {
        const list = [...districtStats];
        list.sort((a, b) => (b[districtMetric] ?? -1) - (a[districtMetric] ?? -1));
        return list;
    }, [districtStats, districtMetric]);

    const maxDistrictVal = useMemo(() => {
        const vals = sortedDistricts.map((d) => d[districtMetric] ?? 0);
        return Math.max(1, ...vals);
    }, [sortedDistricts, districtMetric]);

    const maxHistPct = useMemo(
        () => Math.max(1, ...histogram.map((h) => h.percentage)),
        [histogram]
    );

    const maxRoomCount = useMemo(
        () => Math.max(1, ...roomStats.map((r) => r.count)),
        [roomStats]
    );

    // Compute IQR scale geometry against Tukey upper bound so outliers do not crush the box
    const iqrGeometry = useMemo(() => {
        if (!stats) return null;
        const scaleMin = stats.min;
        const scaleMax =
            outlierThreshold && outlierThreshold > stats.min
                ? outlierThreshold
                : stats.max;
        const span = Math.max(1, scaleMax - scaleMin);
        const clampPct = (v: number) => Math.max(0, Math.min(100, ((v - scaleMin) / span) * 100));
        const q1Pct = clampPct(stats.q25);
        const q3Pct = clampPct(stats.q75);
        const medPct = clampPct(stats.median);
        return {
            q1Pct,
            iqrWidth: Math.max(2, q3Pct - q1Pct),
            medPct,
            scaleMax,
        };
    }, [stats, outlierThreshold]);

    const skewPercent = useMemo(() => {
        if (!stats || stats.median <= 0) return null;
        return Math.round(((stats.mean - stats.median) / stats.median) * 100);
    }, [stats]);

    const top3Share = useMemo(() => {
        if (districtStats.length === 0) return null;
        return Math.round(districtStats.slice(0, 3).reduce((acc, d) => acc + d.share_pct, 0));
    }, [districtStats]);

    const activeDistrictCount = cityStats?.districts?.length || districtStats.length;

    const platformSummary = useMemo(() => {
        const entries = Object.entries(cityStats?.platform_counts ?? {});
        if (entries.length === 0) return null;
        const labelMap: Record<string, string> = {
            hepsiemlak: 'HepsiEmlak',
            emlakjet: 'Emlakjet',
        };
        return entries.map(([k, v]) => `${labelMap[k] || k}: ${v.toLocaleString('tr-TR')}`).join(' · ');
    }, [cityStats?.platform_counts]);

    const showDistrictsBlock = isExpanded || detailTab === 'districts';
    const showHistogramBlock = isExpanded || detailTab === 'histogram';
    const showRoomsBlock = (isExpanded || detailTab === 'rooms') && roomStats.length > 0;

    return (
        <div
            className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4 lg:static lg:z-auto lg:bg-transparent lg:backdrop-blur-none lg:block lg:p-0"
            onClick={onClose}
            role="dialog"
            aria-modal="false"
            aria-label={`${cityName} şehir istatistikleri`}
        >
            <div
                className="w-full max-w-2xl lg:max-w-none max-h-[88vh] lg:max-h-none overflow-y-auto lg:overflow-visible rounded-2xl bg-slate-900/95 border border-white/10 shadow-2xl text-slate-100"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-white/10">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-slate-800 border border-white/10 flex items-center justify-center shrink-0">
                            <Building2 className="w-5 h-5 text-sky-400" />
                        </div>
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-xl font-bold tracking-tight text-white">{cityName}</h2>
                                {activeFilters.map((label) => (
                                    <span
                                        key={label}
                                        className="px-2 py-0.5 text-xs font-medium rounded-md bg-slate-800 text-slate-300 border border-white/10"
                                    >
                                        {label}
                                    </span>
                                ))}
                            </div>
                            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                {loading
                                    ? 'Şehir istatistikleri hesaplanıyor...'
                                    : `${activeDistrictCount} aktif ilçede ${(cityStats?.total_listings ?? 0).toLocaleString('tr-TR')} ilan${top3Share !== null && districtStats.length > 3 ? ` · İlk 3 ilçe arzın %${top3Share}'i` : ''}`}
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={onToggleExpand}
                            className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 transition-colors"
                            title={isExpanded ? 'Harita yanına dön' : 'Tam genişlikte göster'}
                        >
                            {isExpanded ? (
                                <>
                                    <Minimize2 className="w-3.5 h-3.5" />
                                    Haritaya Dön
                                </>
                            ) : (
                                <>
                                    <Maximize2 className="w-3.5 h-3.5" />
                                    Genişlet
                                </>
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Paneli kapat"
                            className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white border border-white/10 flex items-center justify-center transition-colors"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </div>
                </div>

                {/* Loading Skeleton */}
                {loading && (
                    <div className="p-6 space-y-5 animate-pulse">
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                            {[0, 1, 2, 3].map((idx) => (
                                <div key={idx} className="h-20 rounded-xl bg-slate-800/70" />
                            ))}
                        </div>
                        <div className="h-14 rounded-xl bg-slate-800/70" />
                        <div className="space-y-2.5">
                            {[0, 1, 2, 3, 4].map((idx) => (
                                <div key={idx} className="h-6 rounded-lg bg-slate-800/60" />
                            ))}
                        </div>
                    </div>
                )}

                {/* Error / Empty State */}
                {!loading && (errorMessage || !stats) && (
                    <div className="p-8 text-center space-y-2">
                        <p className="text-sm font-medium text-slate-200">
                            {errorMessage || cityStats?.error || 'Bu şehir için geçerli fiyat verisi bulunamadı.'}
                        </p>
                        <p className="text-xs text-slate-400">
                            Haritadan başka bir şehir seçebilir veya üst filtreleri sıfırlayabilirsiniz.
                        </p>
                    </div>
                )}

                {/* Main Content */}
                {!loading && stats && (
                    <>
                        {/* 4-KPI Strip */}
                        <div
                            className={`grid grid-cols-1 sm:grid-cols-2 ${isExpanded ? 'lg:grid-cols-4' : ''} divide-y sm:divide-y-0 sm:divide-x divide-white/10 border-b border-white/10`}
                        >
                            <div className={`px-5 py-3.5 ${!isExpanded ? 'sm:border-b border-white/10' : ''}`}>
                                <div className="text-xs text-slate-400">Toplam İlan</div>
                                <div className="text-2xl font-bold tabular-nums text-white mt-0.5">
                                    {cityStats!.total_listings.toLocaleString('tr-TR')}
                                </div>
                                <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                    {activeDistrictCount} aktif ilçe
                                    {districtStats[0] ? ` · ${districtStats[0].name} %${districtStats[0].share_pct}` : ''}
                                </div>
                            </div>

                            <div className={`px-5 py-3.5 ${!isExpanded ? 'sm:border-b border-white/10' : ''}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs text-slate-400">Medyan Fiyat</span>
                                    <span className="text-xs font-medium text-amber-400 tabular-nums">
                                        Ort: {formatPrice(stats.mean)} ₺
                                    </span>
                                </div>
                                <div className="text-2xl font-bold tabular-nums text-sky-400 mt-0.5">
                                    {formatFullTRY(stats.median)}
                                </div>
                                <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                    {skewPercent !== null && Math.abs(skewPercent) >= 15
                                        ? `Uç ilanlar ortalamayı ${skewPercent > 0 ? '+' : ''}%${skewPercent} etkiliyor`
                                        : 'Dengeli fiyat dağılımı'}
                                </div>
                            </div>

                            <div className="px-5 py-3.5">
                                <div className="text-xs text-slate-400">Medyan Birim Fiyat</div>
                                <div className="text-2xl font-bold tabular-nums text-emerald-400 mt-0.5">
                                    {cityStats?.median_price_per_m2
                                        ? `${cityStats.median_price_per_m2.toLocaleString('tr-TR')} ₺/m²`
                                        : 'Veri yok'}
                                </div>
                                <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                    {cityStats?.m2_sample_count
                                        ? `${cityStats.m2_sample_count.toLocaleString('tr-TR')} ilan m² bilgili`
                                        : 'm² bilgisi bulunamadı'}
                                </div>
                            </div>

                            <div className="px-5 py-3.5">
                                <div className="text-xs text-slate-400">Orta %50 Bandı (IQR)</div>
                                <div className="text-2xl font-bold tabular-nums text-white mt-0.5">
                                    {formatPrice(stats.q25)} – {formatPrice(stats.q75)} ₺
                                </div>
                                <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                    Min {formatPrice(stats.min)} · Max {formatPrice(stats.max)} ₺
                                </div>
                            </div>
                        </div>

                        <div className="p-5 space-y-5">
                            {/* IQR Range Scale */}
                            {iqrGeometry && (
                                <div className="space-y-2 pb-4 border-b border-white/10">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <h3 className="text-sm font-semibold text-white">Çeyrek Aralık Ölçeği (IQR)</h3>
                                        <span className="text-xs text-slate-400 tabular-nums">
                                            Q1 {formatPrice(stats.q25)} · Medyan {formatPrice(stats.median)} · Q3 {formatPrice(stats.q75)} · Std {formatPrice(stats.std)}
                                        </span>
                                    </div>
                                    <div className="pt-1">
                                        <div className="h-3 rounded-full bg-slate-800 relative">
                                            <div
                                                className="absolute inset-y-0 rounded-full bg-sky-500/80"
                                                style={{
                                                    left: `${iqrGeometry.q1Pct}%`,
                                                    width: `${iqrGeometry.iqrWidth}%`,
                                                }}
                                            />
                                            <div
                                                className="absolute -top-1 -bottom-1 w-1 rounded-full bg-emerald-400"
                                                style={{ left: `${iqrGeometry.medPct}%` }}
                                            />
                                        </div>
                                        <div className="flex justify-between text-xs text-slate-400 tabular-nums mt-2 gap-2">
                                            <span>Min: {formatPrice(stats.min)} ₺</span>
                                            <span className="text-slate-200 font-medium">
                                                Medyan: {formatFullTRY(stats.median)}
                                            </span>
                                            <span>
                                                {cityStats?.outlier_count && cityStats?.outlier_threshold
                                                    ? `${formatPrice(cityStats.outlier_threshold)}+ (${cityStats.outlier_count} üst segment)`
                                                    : `Max: ${formatPrice(stats.max)} ₺`}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* Subview Tabs (Split Mode) + District Metric Switcher */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                {!isExpanded ? (
                                    <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Şehir detay sekmeleri">
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={detailTab === 'districts'}
                                            onClick={() => setDetailTab('districts')}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                                                detailTab === 'districts'
                                                    ? 'bg-sky-500 text-slate-950 border-sky-400 font-semibold'
                                                    : 'bg-slate-800 text-slate-300 border-white/10 hover:bg-slate-700'
                                            }`}
                                        >
                                            İlçe Sıralaması ({districtStats.length})
                                        </button>
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={detailTab === 'histogram'}
                                            onClick={() => setDetailTab('histogram')}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                                                detailTab === 'histogram'
                                                    ? 'bg-sky-500 text-slate-950 border-sky-400 font-semibold'
                                                    : 'bg-slate-800 text-slate-300 border-white/10 hover:bg-slate-700'
                                            }`}
                                        >
                                            Fiyat Histogramı
                                        </button>
                                        {roomStats.length > 0 && (
                                            <button
                                                type="button"
                                                role="tab"
                                                aria-selected={detailTab === 'rooms'}
                                                onClick={() => setDetailTab('rooms')}
                                                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                                                    detailTab === 'rooms'
                                                        ? 'bg-sky-500 text-slate-950 border-sky-400 font-semibold'
                                                        : 'bg-slate-800 text-slate-300 border-white/10 hover:bg-slate-700'
                                                }`}
                                            >
                                                Oda Dağılımı ({roomStats.length})
                                            </button>
                                        )}
                                    </div>
                                ) : (
                                    <span className="text-xs text-slate-400">İlçeler, histogram ve oda kırılımı</span>
                                )}

                                {(isExpanded || detailTab === 'districts') && districtStats.length > 0 && (
                                    <div className="flex gap-1" role="group" aria-label="İlçe sıralama metriği">
                                        {(
                                            [
                                                { key: 'median_price', label: 'Medyan ₺' },
                                                { key: 'median_price_per_m2', label: '₺/m²' },
                                                { key: 'count', label: 'İlan' },
                                            ] as const
                                        ).map((opt) => (
                                            <button
                                                key={opt.key}
                                                type="button"
                                                aria-pressed={districtMetric === opt.key}
                                                onClick={() => setDistrictMetric(opt.key)}
                                                className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                                                    districtMetric === opt.key
                                                        ? 'bg-emerald-500 text-slate-950 border-emerald-400 font-semibold'
                                                        : 'bg-slate-800 text-slate-300 border-white/10 hover:bg-slate-700'
                                                }`}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Charts Body */}
                            <div className={`grid grid-cols-1 ${isExpanded ? 'lg:grid-cols-2' : ''} gap-6`}>
                                {showDistrictsBlock && (
                                    <div className="space-y-3 min-w-0">
                                        {isExpanded && (
                                            <h3 className="text-sm font-semibold text-white">İlçe Sıralaması</h3>
                                        )}
                                        {sortedDistricts.length > 0 ? (
                                            <div className="space-y-2.5">
                                                {sortedDistricts.map((d) => {
                                                    const rawVal = d[districtMetric];
                                                    const pct =
                                                        rawVal !== null
                                                            ? Math.max(4, Math.round((rawVal / maxDistrictVal) * 100))
                                                            : 0;
                                                    const rightLabel =
                                                        districtMetric === 'median_price'
                                                            ? formatFullTRY(d.median_price)
                                                            : districtMetric === 'median_price_per_m2'
                                                              ? d.median_price_per_m2 !== null
                                                                  ? `${d.median_price_per_m2.toLocaleString('tr-TR')} ₺/m²`
                                                                  : 'Veri yok'
                                                              : `${d.count.toLocaleString('tr-TR')} ilan`;
                                                    const subInfo =
                                                        districtMetric === 'count'
                                                            ? formatFullTRY(d.median_price)
                                                            : `${d.count.toLocaleString('tr-TR')} ilan`;

                                                    return (
                                                        <div key={d.name} className="space-y-1">
                                                            <div className="flex items-center justify-between gap-2 text-xs">
                                                                <span className="font-medium text-slate-200 truncate">
                                                                    {d.name}{' '}
                                                                    <span className="text-slate-400 font-normal">
                                                                        ({subInfo})
                                                                    </span>
                                                                </span>
                                                                <span className="font-semibold text-white tabular-nums shrink-0">
                                                                    {rightLabel}
                                                                </span>
                                                            </div>
                                                            <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
                                                                <div
                                                                    className="h-full rounded-full bg-sky-400 transition-all duration-300"
                                                                    style={{ width: `${pct}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        ) : (
                                            <p className="text-xs text-slate-400">İlçe kırılımı verisi bulunamadı.</p>
                                        )}
                                    </div>
                                )}

                                {showHistogramBlock && (
                                    <div className="space-y-3 min-w-0">
                                        {isExpanded && (
                                            <div className="flex items-center justify-between gap-2">
                                                <h3 className="text-sm font-semibold text-white">Gerçek Fiyat Histogramı</h3>
                                                <span className="text-xs text-slate-400">Sabit fiyat adımları</span>
                                            </div>
                                        )}
                                        <div className="space-y-2.5">
                                            {histogram.map((bin, idx) => {
                                                const width = Math.max(4, Math.round((bin.percentage / maxHistPct) * 100));
                                                const barColor = bin.is_peak
                                                    ? 'bg-emerald-400'
                                                    : bin.is_tail
                                                      ? 'bg-amber-400/80'
                                                      : 'bg-sky-500/80';
                                                return (
                                                    <div key={`${bin.range}-${idx}`} className="flex items-center gap-3 text-xs">
                                                        <div
                                                            className="w-28 sm:w-32 shrink-0 text-slate-400 truncate tabular-nums"
                                                            title={bin.range}
                                                        >
                                                            {bin.range}
                                                        </div>
                                                        <div className="flex-1 h-5 rounded-md bg-slate-800 overflow-hidden">
                                                            <div
                                                                className={`h-full rounded-md ${barColor} transition-all duration-300`}
                                                                style={{ width: `${width}%` }}
                                                            />
                                                        </div>
                                                        <div className="w-24 text-right tabular-nums shrink-0">
                                                            <span className="font-semibold text-white">
                                                                {bin.count.toLocaleString('tr-TR')}
                                                            </span>
                                                            <span className="text-slate-400 ml-1">(%{bin.percentage})</span>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {showRoomsBlock && (
                                    <div
                                        className={`space-y-3 min-w-0 ${
                                            isExpanded ? 'lg:col-span-2 pt-4 border-t border-white/10' : ''
                                        }`}
                                    >
                                        {isExpanded && (
                                            <h3 className="text-sm font-semibold text-white">
                                                Oda Sayısı Bazlı Arz &amp; Medyan Fiyat
                                            </h3>
                                        )}
                                        <div className={`grid grid-cols-1 ${isExpanded ? 'md:grid-cols-2' : ''} gap-x-6 gap-y-2.5`}>
                                            {roomStats.map((room) => {
                                                const w = Math.max(5, Math.round((room.count / maxRoomCount) * 100));
                                                return (
                                                    <div key={room.room_type} className="flex items-center gap-3 text-xs">
                                                        <div className="w-16 shrink-0 font-medium text-slate-200 truncate">
                                                            {room.room_type}
                                                        </div>
                                                        <div className="flex-1 h-4 rounded bg-slate-800 overflow-hidden">
                                                            <div
                                                                className="h-full rounded bg-indigo-400"
                                                                style={{ width: `${w}%` }}
                                                            />
                                                        </div>
                                                        <div className="w-32 text-right tabular-nums shrink-0 text-slate-200">
                                                            <span className="font-semibold">
                                                                {room.count.toLocaleString('tr-TR')}
                                                            </span>
                                                            <span className="text-slate-400">
                                                                {' '}
                                                                · {formatFullTRY(room.median_price)}
                                                            </span>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Footer */}
                            {platformSummary && (
                                <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                                    <span>Kaynaklar: {platformSummary}</span>
                                    <span className="tabular-nums">
                                        {cityStats?.outlier_count
                                            ? `Üst segment oranı %${((cityStats.outlier_count / Math.max(1, stats.count)) * 100).toFixed(1)}`
                                            : 'Normal dağılım'}
                                    </span>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
