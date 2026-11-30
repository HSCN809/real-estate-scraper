'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { geoMercator, geoPath } from 'd3-geo';
import { Building2, Loader2, MapPin, X } from 'lucide-react';
import { getDistrictGeoJSON } from '@/lib/api';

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
    cityGeoFeature: GeoJSON.Feature | null;
    cityStats: CityAnalyticsData | null;
    loading: boolean;
    errorMessage: string | null;
    onClose: () => void;
    activeFilters: string[];
}

type DistrictMetric = 'median_price' | 'median_price_per_m2' | 'count';

const districtGeoCache = new Map<string, GeoJSON.FeatureCollection>();

const normalizeKey = (text: string): string =>
    text
        .replace(/İ/g, 'i')
        .replace(/I/g, 'i')
        .replace(/Ş/g, 's')
        .replace(/ş/g, 's')
        .replace(/Ğ/g, 'g')
        .replace(/ğ/g, 'g')
        .replace(/Ü/g, 'u')
        .replace(/ü/g, 'u')
        .replace(/Ö/g, 'o')
        .replace(/ö/g, 'o')
        .replace(/Ç/g, 'c')
        .replace(/ç/g, 'c')
        .toLowerCase()
        .trim();

// GeoJSON ilçe adları "Amasya Merkez", DB kayıtları "Merkez" olduğu için ortak anahtar üret
const toDistrictKey = (name: string): string => {
    const key = normalizeKey(name);
    if (key === 'merkez' || key.endsWith(' merkez')) return 'merkez';
    return key;
};

const formatPrice = (price: number): string => {
    if (price >= 1_000_000) return `${(price / 1_000_000).toFixed(2)}M`;
    if (price >= 1_000) return `${(price / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
    return Math.round(price).toLocaleString('tr-TR');
};

const formatFullTRY = (price: number): string => `${Math.round(price).toLocaleString('tr-TR')} ₺`;

const getDistrictFeatureName = (feature: GeoJSON.Feature): string => {
    const props = (feature.properties || {}) as Record<string, unknown>;
    return String(props.feature_name || props.name || props.ilce || '');
};

export default function CityCompassPanel({
    cityName,
    cityGeoFeature,
    cityStats,
    loading,
    errorMessage,
    onClose,
    activeFilters,
}: CityCompassPanelProps) {
    const [districtMetric, setDistrictMetric] = useState<DistrictMetric>('median_price');
    const [hoveredDistrictKey, setHoveredDistrictKey] = useState<string | null>(null);
    const [fetchedGeo, setFetchedGeo] = useState<{
        city: string;
        geo: GeoJSON.FeatureCollection | null;
    } | null>(null);

    const cachedGeo = districtGeoCache.get(cityName) ?? null;
    const districtGeo = cachedGeo ?? (fetchedGeo?.city === cityName ? fetchedGeo.geo : null);
    const geoLoading = !cachedGeo && fetchedGeo?.city !== cityName;

    useEffect(() => {
        if (districtGeoCache.has(cityName)) return;
        let cancelled = false;
        getDistrictGeoJSON(cityName)
            .then((collection) => {
                districtGeoCache.set(cityName, collection);
                if (!cancelled) {
                    setFetchedGeo({ city: cityName, geo: collection });
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setFetchedGeo({ city: cityName, geo: null });
                }
            });
        return () => {
            cancelled = true;
        };
    }, [cityName]);

    const stats = cityStats?.stats ?? null;
    const outlierThreshold = cityStats?.outlier_threshold ?? null;
    const rawDistrictStats = cityStats?.district_stats;
    const rawRoomStats = cityStats?.room_stats;
    const rawHistogram = cityStats?.histogram;
    const rawPriceRanges = cityStats?.price_ranges;
    const rawPlatformCounts = cityStats?.platform_counts;
    const rawDistrictNames = cityStats?.districts;

    const districtStats = useMemo(() => rawDistrictStats ?? [], [rawDistrictStats]);
    const roomStats = useMemo(() => rawRoomStats ?? [], [rawRoomStats]);

    const histogram: CityHistogramBin[] = useMemo(() => {
        if (rawHistogram && rawHistogram.length > 0) {
            return rawHistogram;
        }
        return (rawPriceRanges ?? []).map((r) => ({
            range: r.range,
            count: r.count,
            percentage: r.percentage,
            is_peak: false,
            is_tail: false,
        }));
    }, [rawHistogram, rawPriceRanges]);

    const districtByKey = useMemo(() => {
        const map = new Map<string, CityDistrictStat>();
        for (const item of districtStats) {
            map.set(toDistrictKey(item.name), item);
        }
        return map;
    }, [districtStats]);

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

    const mapPaths = useMemo(() => {
        const mapW = 420;
        const mapH = 340;
        if (districtGeo && districtGeo.features.length > 0) {
            const projection = geoMercator().fitExtent(
                [
                    [16, 16],
                    [mapW - 16, mapH - 16],
                ],
                districtGeo
            );
            const pathGen = geoPath().projection(projection);
            return districtGeo.features.map((feature, index) => {
                const name = getDistrictFeatureName(feature);
                return {
                    id: String(feature.id ?? `${name}-${index}`),
                    name,
                    key: toDistrictKey(name),
                    d: pathGen(feature) || '',
                };
            });
        }
        if (cityGeoFeature) {
            const singleCollection: GeoJSON.FeatureCollection = {
                type: 'FeatureCollection',
                features: [cityGeoFeature],
            };
            const projection = geoMercator().fitExtent(
                [
                    [28, 28],
                    [mapW - 28, mapH - 28],
                ],
                singleCollection
            );
            const pathGen = geoPath().projection(projection);
            return [
                {
                    id: cityName,
                    name: cityName,
                    key: normalizeKey(cityName),
                    d: pathGen(cityGeoFeature) || '',
                },
            ];
        }
        return [];
    }, [districtGeo, cityGeoFeature, cityName]);

    const iqrGeometry = useMemo(() => {
        if (!stats) return null;
        const scaleMin = stats.min;
        const scaleMax =
            outlierThreshold && outlierThreshold > stats.min ? outlierThreshold : stats.max;
        const span = Math.max(1, scaleMax - scaleMin);
        const clampPct = (v: number) => Math.max(0, Math.min(100, ((v - scaleMin) / span) * 100));
        const q1Pct = clampPct(stats.q25);
        const q3Pct = clampPct(stats.q75);
        const medPct = clampPct(stats.median);
        return {
            q1Pct,
            iqrWidth: Math.max(2, q3Pct - q1Pct),
            medPct,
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

    const activeDistrictCount = rawDistrictNames?.length || districtStats.length;

    const platformSummary = useMemo(() => {
        const entries = Object.entries(rawPlatformCounts ?? {});
        if (entries.length === 0) return null;
        const labelMap: Record<string, string> = {
            hepsiemlak: 'HepsiEmlak',
            emlakjet: 'Emlakjet',
        };
        return entries
            .map(([k, v]) => `${labelMap[k] || k}: ${v.toLocaleString('tr-TR')}`)
            .join(' · ');
    }, [rawPlatformCounts]);

    const hoveredDistrictStat = hoveredDistrictKey ? districtByKey.get(hoveredDistrictKey) : null;
    const hoveredMapFeatureName = useMemo(() => {
        if (!hoveredDistrictKey) return null;
        return mapPaths.find((p) => p.key === hoveredDistrictKey)?.name ?? hoveredDistrictStat?.name ?? null;
    }, [hoveredDistrictKey, mapPaths, hoveredDistrictStat]);

    const getDistrictFill = (key: string): string => {
        if (hoveredDistrictKey === key) return '#38bdf8';
        const match = districtByKey.get(key);
        if (!match) return '#1e293b';
        const val = match[districtMetric];
        if (val === null || val <= 0) return '#334155';
        const ratio = val / maxDistrictVal;
        if (ratio >= 0.72) return '#059669';
        if (ratio >= 0.4) return '#10b981';
        return '#34d399';
    };

    const metricTitle =
        districtMetric === 'median_price'
            ? 'Medyan Kira/Fiyat'
            : districtMetric === 'median_price_per_m2'
              ? 'Birim ₺/m²'
              : 'İlan Hacmi';

    if (typeof document === 'undefined') return null;

    return createPortal(
        <div
            className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 lg:p-8"
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-label={`${cityName} piyasa istatistikleri`}
        >
            <div
                className="w-full max-w-6xl max-h-[90vh] lg:h-[84vh] rounded-2xl bg-slate-900 border border-white/10 shadow-2xl overflow-hidden flex flex-col text-slate-100"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Modal Top Header */}
                <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-white/10">
                    <div className="flex items-center gap-3.5 min-w-0">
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

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Modalı kapat"
                        className="w-9 h-9 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-white/10 flex items-center justify-center transition-colors"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                {/* Split Modal Body: Left Fixed District Map + Right Scrollable Charts */}
                <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-y-auto lg:overflow-hidden">
                    {/* Left: District Map */}
                    <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-white/10 p-5 flex flex-col justify-between gap-4 bg-slate-950/40 min-h-[280px] lg:min-h-0">
                        <div className="flex items-center justify-between gap-2">
                            <div>
                                <h3 className="text-sm font-semibold text-white">İlçe Haritası</h3>
                                <p className="text-xs text-slate-400">Renk ölçeği: {metricTitle}</p>
                            </div>
                            {districtGeo && (
                                <span className="text-xs text-slate-400 tabular-nums">
                                    {districtGeo.features.length} ilçe
                                </span>
                            )}
                        </div>

                        <div className="flex-1 min-h-[200px] flex items-center justify-center">
                            {geoLoading ? (
                                <div
                                    role="status"
                                    className="flex flex-col items-center gap-3 text-sm text-slate-400"
                                >
                                    <Loader2 className="w-7 h-7 animate-spin text-sky-400" aria-hidden="true" />
                                    İlçe haritası yükleniyor...
                                </div>
                            ) : mapPaths.length > 0 ? (
                                <svg
                                    viewBox="0 0 420 340"
                                    className="w-full h-auto max-h-[340px]"
                                    role="img"
                                    aria-label={`${cityName} ilçe dağılım haritası`}
                                >
                                    {mapPaths.map((item) => (
                                        <path
                                            key={item.id}
                                            d={item.d}
                                            fill={districtGeo ? getDistrictFill(item.key) : '#059669'}
                                            stroke={hoveredDistrictKey === item.key ? '#f8fafc' : '#0f172a'}
                                            strokeWidth={hoveredDistrictKey === item.key ? 1.8 : 0.8}
                                            className="transition-colors duration-150 cursor-pointer"
                                            onMouseEnter={() => setHoveredDistrictKey(item.key)}
                                            onMouseLeave={() => setHoveredDistrictKey(null)}
                                        />
                                    ))}
                                </svg>
                            ) : (
                                <p className="text-xs text-slate-400">İlçe sınır verisi yüklenemedi.</p>
                            )}
                        </div>

                        {/* Interactive District Readout Strip + Legend */}
                        <div className="space-y-3 pt-3 border-t border-white/10">
                            <div className="flex items-center justify-between gap-2 text-xs min-h-[20px]">
                                {hoveredMapFeatureName ? (
                                    <>
                                        <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300 truncate">
                                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                                            {hoveredMapFeatureName}
                                        </span>
                                        <span className="text-slate-300 tabular-nums shrink-0">
                                            {hoveredDistrictStat
                                                ? `${hoveredDistrictStat.count.toLocaleString('tr-TR')} ilan · ${formatFullTRY(hoveredDistrictStat.median_price)}${hoveredDistrictStat.median_price_per_m2 ? ` · ${hoveredDistrictStat.median_price_per_m2.toLocaleString('tr-TR')} ₺/m²` : ''}`
                                                : 'Kayıtlı ilan yok'}
                                        </span>
                                    </>
                                ) : (
                                    <span className="text-slate-400">
                                        İlçe detayı için harita veya sağ liste üzerine gelin
                                    </span>
                                )}
                            </div>

                            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3 h-3 rounded-sm bg-slate-800 border border-white/10 inline-block" />
                                    Veri Yok
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3 h-3 rounded-sm bg-emerald-400 inline-block" />
                                    Düşük
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3 h-3 rounded-sm bg-emerald-500 inline-block" />
                                    Orta
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3 h-3 rounded-sm bg-emerald-600 inline-block" />
                                    Yüksek
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <span className="w-3 h-3 rounded-sm bg-sky-400 inline-block" />
                                    Seçili
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* Right: Vertically Scrollable KPIs + All Charts */}
                    <div className="lg:col-span-7 lg:h-full lg:overflow-y-auto min-w-0 divide-y divide-white/10">
                        {loading && (
                            <div className="p-6 space-y-5 animate-pulse">
                                <div className="grid grid-cols-2 gap-4">
                                    {[0, 1, 2, 3].map((idx) => (
                                        <div key={idx} className="h-20 rounded-xl bg-slate-800/70" />
                                    ))}
                                </div>
                                <div className="h-14 rounded-xl bg-slate-800/70" />
                                <div className="space-y-3">
                                    {[0, 1, 2, 3, 4, 5].map((idx) => (
                                        <div key={idx} className="h-6 rounded-lg bg-slate-800/60" />
                                    ))}
                                </div>
                            </div>
                        )}

                        {!loading && (errorMessage || !stats) && (
                            <div className="p-10 text-center space-y-2">
                                <p className="text-sm font-medium text-slate-200">
                                    {errorMessage || cityStats?.error || 'Bu şehir için geçerli fiyat verisi bulunamadı.'}
                                </p>
                                <p className="text-xs text-slate-400">
                                    Haritadan başka bir şehir seçebilir veya filtreleri sıfırlayabilirsiniz.
                                </p>
                            </div>
                        )}

                        {!loading && stats && (
                            <>
                                {/* 4 KPI Grid */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-white/10">
                                    <div className="px-6 py-4 sm:border-b border-white/10">
                                        <div className="text-xs text-slate-400">Ortalama Fiyat</div>
                                        <div className="text-2xl font-bold tabular-nums text-white mt-0.5">
                                            {formatFullTRY(stats.mean)}
                                        </div>
                                        <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                            {skewPercent !== null && Math.abs(skewPercent) >= 15
                                                ? skewPercent > 0
                                                    ? `Medyanın +%${skewPercent} üzerinde`
                                                    : `Medyanın %${Math.abs(skewPercent)} altında`
                                                : 'Dengeli fiyat dağılımı'}
                                        </div>
                                    </div>

                                    <div className="px-6 py-4 sm:border-b border-white/10">
                                        <div className="text-xs text-slate-400">Medyan Fiyat</div>
                                        <div className="text-2xl font-bold tabular-nums text-sky-400 mt-0.5">
                                            {formatFullTRY(stats.median)}
                                        </div>
                                        <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                            {districtStats[0]
                                                ? `En yoğun: ${districtStats[0].name} (%${districtStats[0].share_pct})`
                                                : 'Tipik piyasa değeri'}
                                        </div>
                                    </div>

                                    <div className="px-6 py-4">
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

                                    <div className="px-6 py-4">
                                        <div className="text-xs text-slate-400">Orta %50 Bandı (IQR)</div>
                                        <div className="text-2xl font-bold tabular-nums text-white mt-0.5">
                                            {formatPrice(stats.q25)} – {formatPrice(stats.q75)} ₺
                                        </div>
                                        <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                            Min {formatPrice(stats.min)} · Max {formatPrice(stats.max)} ₺
                                        </div>
                                    </div>
                                </div>

                                {/* IQR Scale Bar */}
                                {iqrGeometry && (
                                    <div className="px-6 py-5 space-y-2.5">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <h3 className="text-sm font-semibold text-white">Çeyrek Aralık Ölçeği (IQR)</h3>
                                            <span className="text-xs text-slate-400 tabular-nums">
                                                Q1 {formatPrice(stats.q25)} · Medyan {formatPrice(stats.median)} · Q3{' '}
                                                {formatPrice(stats.q75)} · Std {formatPrice(stats.std)}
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

                                {/* District Breakdown */}
                                <div className="px-6 py-5 space-y-3.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <h3 className="text-sm font-semibold text-white">
                                            İlçe Sıralaması ({districtStats.length})
                                        </h3>
                                        {districtStats.length > 0 && (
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

                                    {sortedDistricts.length > 0 ? (
                                        <div className="space-y-2">
                                            {sortedDistricts.map((d) => {
                                                const key = toDistrictKey(d.name);
                                                const isActive = hoveredDistrictKey === key;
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
                                                    <div
                                                        key={d.name}
                                                        onMouseEnter={() => setHoveredDistrictKey(key)}
                                                        onMouseLeave={() => setHoveredDistrictKey(null)}
                                                        className={`space-y-1 rounded-lg px-2 py-1 -mx-2 transition-colors cursor-default ${
                                                            isActive ? 'bg-slate-800/80' : ''
                                                        }`}
                                                    >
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
                                                                className={`h-full rounded-full transition-all duration-300 ${
                                                                    isActive ? 'bg-sky-300' : 'bg-sky-400'
                                                                }`}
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

                                {/* Fixed-Step Histogram */}
                                <div className="px-6 py-5 space-y-3.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <h3 className="text-sm font-semibold text-white">Gerçek Fiyat Histogramı</h3>
                                        <span className="text-xs text-slate-400">Sabit fiyat adımları</span>
                                    </div>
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

                                {/* Room Breakdown */}
                                {roomStats.length > 0 && (
                                    <div className="px-6 py-5 space-y-3.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <h3 className="text-sm font-semibold text-white">
                                                Oda Sayısı Bazlı Arz &amp; Medyan Fiyat
                                            </h3>
                                            <span className="text-xs text-slate-400 tabular-nums">
                                                {roomStats.length} kategori
                                            </span>
                                        </div>
                                        <div className="space-y-2.5">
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

                                {/* Footer */}
                                {platformSummary && (
                                    <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                                        <span>Kaynaklar: {platformSummary}</span>
                                        <span className="tabular-nums">
                                            {cityStats?.outlier_count
                                                ? `Üst segment oranı %${((cityStats.outlier_count / Math.max(1, stats.count)) * 100).toFixed(1)}`
                                                : 'Normal dağılım'}
                                        </span>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}
