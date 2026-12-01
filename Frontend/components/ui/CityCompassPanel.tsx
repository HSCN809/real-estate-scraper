'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { geoMercator, geoPath } from 'd3-geo';
import { Loader2, X } from 'lucide-react';
import { getDistrictGeoJSON } from '@/lib/api';
import { CATEGORY_COLOR, colorOf } from '@/lib/categoryColor';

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
        if (hoveredDistrictKey === key) return 'var(--color-ink)';
        const match = districtByKey.get(key);
        if (!match) return '#FFFFFF';
        const val = match[districtMetric];
        if (val === null || val <= 0) return '#FFFFFF';
        const ratio = val / maxDistrictVal;
        if (ratio >= 0.72) return 'var(--color-konut-deep)';
        if (ratio >= 0.4) return 'var(--color-konut)';
        return 'var(--color-highlight)';
    };

    const metricTitle =
        districtMetric === 'median_price'
            ? 'Medyan Kira/Fiyat'
            : districtMetric === 'median_price_per_m2'
              ? 'Birim ₺/m²'
              : 'İlan Hacmi';

    if (typeof document === 'undefined') return null;

    const hatch = `repeating-linear-gradient(-45deg, var(--color-konut) 0 8px, #FFFFFF 8px 11px)`;
    const eyebrow = 'text-xs font-bold uppercase tracking-[0.04em] text-ink-2';
    const sectionHead = 'mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1';
    const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

    return createPortal(
        <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/55 p-3 sm:p-6"
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-label={`${cityName} piyasa istatistikleri`}
        >
            <div
                className="flex max-h-full w-full max-w-[1240px] flex-col overflow-hidden border-2 border-ink bg-white font-imar tabular-nums text-ink"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex shrink-0 items-stretch border-b-2 border-ink">
                    <div className="min-w-0 flex-1 px-4 py-4 sm:px-6">
                        <div className="flex flex-wrap items-baseline gap-3">
                            <h2 className="text-[30px] font-extrabold leading-tight tracking-[-0.02em]">{cityName}</h2>
                            {activeFilters.map((label) => (
                                <span
                                    key={label}
                                    className="inline-flex items-center gap-1.5 border-[1.5px] border-ink px-2 py-0.5 text-xs font-bold"
                                >
                                    {CATEGORY_COLOR.some(([key]) => label.includes(key)) && (
                                        <span
                                            aria-hidden="true"
                                            className="inline-block size-2.5 shrink-0 border-[1.5px] border-ink"
                                            style={{ backgroundColor: colorOf(label) }}
                                        />
                                    )}
                                    {label}
                                </span>
                            ))}
                        </div>
                        <p className="mt-1 text-ink-2">
                            {loading
                                ? 'Şehir istatistikleri hesaplanıyor...'
                                : `${activeDistrictCount} aktif ilçede ${(cityStats?.total_listings ?? 0).toLocaleString('tr-TR')} ilan${top3Share !== null && districtStats.length > 3 ? ` · İlk 3 ilçe arzın %${top3Share}'i` : ''}`}
                        </p>
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Modalı kapat"
                        className={`flex w-14 shrink-0 items-center justify-center border-l-2 border-ink hover:bg-highlight sm:w-[76px] ${focusRing}`}
                    >
                        <X className="size-5" strokeWidth={2.4} aria-hidden="true" />
                    </button>
                </div>

                <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[440px_minmax(0,1fr)]">
                    {/* Left: District Map */}
                    <div className="flex flex-col gap-3.5 border-b-2 border-ink p-5 lg:border-b-0 lg:border-r-2">
                        <div className="flex items-baseline justify-between gap-3">
                            <h3 className="text-sm font-bold">İlçe haritası</h3>
                            {districtGeo && (
                                <span className="text-[13px] text-ink-2">{districtGeo.features.length} ilçe</span>
                            )}
                        </div>
                        <p className="-mt-2 text-[13px] text-ink-2">Renk ölçeği: {metricTitle}</p>

                        <div
                            className="flex min-h-[200px] items-center justify-center border border-rule"
                            style={{
                                backgroundImage:
                                    'repeating-linear-gradient(45deg, #FFFFFF 0 14px, var(--color-paper-2) 14px 15px)',
                            }}
                        >
                            {geoLoading ? (
                                <div role="status" className="flex flex-col items-center gap-3 text-sm text-ink-2">
                                    <Loader2 className="size-7 animate-spin text-ink" aria-hidden="true" />
                                    İlçe haritası yükleniyor...
                                </div>
                            ) : mapPaths.length > 0 ? (
                                <svg
                                    viewBox="0 0 420 340"
                                    className="block h-auto max-h-[340px] w-full"
                                    role="img"
                                    aria-label={`${cityName} ilçe dağılım haritası`}
                                >
                                    {mapPaths.map((item) => (
                                        <path
                                            key={item.id}
                                            d={item.d}
                                            fill={districtGeo ? getDistrictFill(item.key) : 'var(--color-konut)'}
                                            stroke="var(--color-ink)"
                                            strokeWidth={hoveredDistrictKey === item.key ? 1.5 : 0.6}
                                            vectorEffect="non-scaling-stroke"
                                            className="cursor-pointer"
                                            onMouseEnter={() => setHoveredDistrictKey(item.key)}
                                            onMouseLeave={() => setHoveredDistrictKey(null)}
                                        />
                                    ))}
                                </svg>
                            ) : (
                                <p className="p-4 text-xs text-ink-2">İlçe sınır verisi yüklenemedi.</p>
                            )}
                        </div>

                        <div className="min-h-[58px] border-2 border-ink bg-paper-2 px-3.5 py-2.5">
                            {hoveredMapFeatureName ? (
                                <>
                                    <p className="font-bold">{hoveredMapFeatureName}</p>
                                    <p className="mt-0.5 text-sm text-ink-2">
                                        {hoveredDistrictStat
                                            ? `${hoveredDistrictStat.count.toLocaleString('tr-TR')} ilan · ${formatFullTRY(hoveredDistrictStat.median_price)}${hoveredDistrictStat.median_price_per_m2 ? ` · ${hoveredDistrictStat.median_price_per_m2.toLocaleString('tr-TR')} ₺/m²` : ''}`
                                            : 'Kayıtlı ilan yok'}
                                    </p>
                                </>
                            ) : (
                                <p className="text-sm text-ink-2">
                                    İlçe detayı için harita veya sağ liste üzerine gelin
                                </p>
                            )}
                        </div>

                        <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-[13px]">
                            {[
                                ['#FFFFFF', 'Veri yok'],
                                ['var(--color-highlight)', 'Düşük'],
                                ['var(--color-konut)', 'Orta'],
                                ['var(--color-konut-deep)', 'Yüksek'],
                                ['var(--color-ink)', 'Seçili'],
                            ].map(([color, label]) => (
                                <span key={label} className="inline-flex items-center gap-1.5">
                                    <span
                                        aria-hidden="true"
                                        className="inline-block size-3.5 shrink-0 border-[1.5px] border-ink"
                                        style={{ backgroundColor: color }}
                                    />
                                    {label}
                                </span>
                            ))}
                        </div>
                    </div>

                    {/* Right: KPIs + charts */}
                    <div className="flex min-w-0 flex-col gap-[22px] px-4 py-5 sm:px-6">
                        {loading && (
                            <div className="animate-pulse space-y-5">
                                <div className="grid grid-cols-2 gap-[2px] border-2 border-ink bg-ink">
                                    {[0, 1, 2, 3].map((idx) => (
                                        <div key={idx} className="h-20 bg-paper-2" />
                                    ))}
                                </div>
                                <div className="h-14 bg-paper-2" />
                                <div className="space-y-3">
                                    {[0, 1, 2, 3, 4, 5].map((idx) => (
                                        <div key={idx} className="h-6 bg-paper-2" />
                                    ))}
                                </div>
                            </div>
                        )}

                        {!loading && (errorMessage || !stats) && (
                            <div className="space-y-2 p-6 text-center sm:p-10">
                                <p className="font-bold">
                                    {errorMessage || cityStats?.error || 'Bu şehir için geçerli fiyat verisi bulunamadı.'}
                                </p>
                                <p className="text-sm text-ink-2">
                                    Haritadan başka bir şehir seçebilir veya filtreleri sıfırlayabilirsiniz.
                                </p>
                            </div>
                        )}

                        {!loading && stats && (
                            <>
                                <div className="grid grid-cols-1 gap-[2px] border-2 border-ink bg-ink sm:grid-cols-2">
                                    {[
                                        {
                                            label: 'Ortalama fiyat',
                                            value: formatFullTRY(stats.mean),
                                            sub:
                                                skewPercent !== null && Math.abs(skewPercent) >= 15
                                                    ? skewPercent > 0
                                                        ? `Medyanın +%${skewPercent} üzerinde`
                                                        : `Medyanın %${Math.abs(skewPercent)} altında`
                                                    : 'Dengeli fiyat dağılımı',
                                        },
                                        {
                                            label: 'Medyan fiyat',
                                            value: formatFullTRY(stats.median),
                                            sub: districtStats[0]
                                                ? `En yoğun: ${districtStats[0].name} (%${districtStats[0].share_pct})`
                                                : 'Tipik piyasa değeri',
                                        },
                                        {
                                            label: 'Medyan birim fiyat',
                                            value: cityStats?.median_price_per_m2
                                                ? `${cityStats.median_price_per_m2.toLocaleString('tr-TR')} ₺/m²`
                                                : 'Veri yok',
                                            sub: cityStats?.m2_sample_count
                                                ? `${cityStats.m2_sample_count.toLocaleString('tr-TR')} ilan m² bilgili`
                                                : 'm² bilgisi bulunamadı',
                                        },
                                        {
                                            label: 'Orta %50 bandı (IQR)',
                                            value: `${formatPrice(stats.q25)} – ${formatPrice(stats.q75)} ₺`,
                                            sub: `Min ${formatPrice(stats.min)} · Max ${formatPrice(stats.max)} ₺`,
                                        },
                                    ].map((kpi) => (
                                        <div key={kpi.label} className="min-w-0 bg-white px-[18px] py-3.5">
                                            <p className={eyebrow}>{kpi.label}</p>
                                            <p className="mt-1.5 break-words text-[26px] font-extrabold leading-none tracking-[-0.02em]">
                                                {kpi.value}
                                            </p>
                                            <p className="mt-1.5 text-[13px] text-ink-2">{kpi.sub}</p>
                                        </div>
                                    ))}
                                </div>

                                {iqrGeometry && (
                                    <div>
                                        <div className={sectionHead}>
                                            <h3 className="text-sm font-bold">Çeyrek aralık ölçeği (IQR)</h3>
                                            <span className="text-[13px] text-ink-2">
                                                {cityStats?.outlier_count && cityStats?.outlier_threshold
                                                    ? `${formatPrice(cityStats.outlier_threshold)}+ (${cityStats.outlier_count} üst segment)`
                                                    : `Max: ${formatPrice(stats.max)} ₺`}
                                            </span>
                                        </div>
                                        <div className="relative h-[34px] border-b-2 border-ink">
                                            <div
                                                className="absolute left-0 top-4 h-0.5 bg-ink"
                                                style={{ right: cityStats?.outlier_count ? '8%' : 0 }}
                                            />
                                            <div
                                                className="absolute top-1.5 box-border h-[22px] border-2 border-ink bg-konut"
                                                style={{
                                                    left: `${iqrGeometry.q1Pct}%`,
                                                    width: `${iqrGeometry.iqrWidth}%`,
                                                }}
                                            />
                                            <div
                                                className="absolute top-0.5 h-[30px] w-[3px] bg-ink"
                                                style={{ left: `${iqrGeometry.medPct}%` }}
                                            />
                                            {cityStats?.outlier_count ? (
                                                <div
                                                    className="absolute right-0 top-1.5 box-border h-[22px] w-[8%] border-2 border-ink"
                                                    style={{ backgroundImage: hatch }}
                                                />
                                            ) : null}
                                        </div>
                                        <p className="mt-1.5 text-[13px] text-ink-2">
                                            Q1 {formatPrice(stats.q25)} · Medyan {formatPrice(stats.median)} · Q3{' '}
                                            {formatPrice(stats.q75)} · Std {formatPrice(stats.std)}
                                        </p>
                                        <div className="mt-1 flex justify-between gap-2 text-[13px] text-ink-2">
                                            <span>Min: {formatPrice(stats.min)} ₺</span>
                                            <span className="font-bold text-ink">
                                                Medyan: {formatFullTRY(stats.median)}
                                            </span>
                                        </div>
                                    </div>
                                )}

                                <div>
                                    <div className={sectionHead}>
                                        <h3 className="text-sm font-bold">İlçe sıralaması ({districtStats.length})</h3>
                                        {districtStats.length > 0 && (
                                            <div className="flex border-2 border-ink" role="group" aria-label="İlçe sıralama metriği">
                                                {(
                                                    [
                                                        { key: 'median_price', label: 'Medyan ₺' },
                                                        { key: 'median_price_per_m2', label: '₺/m²' },
                                                        { key: 'count', label: 'İlan' },
                                                    ] as const
                                                ).map((opt, i) => (
                                                    <button
                                                        key={opt.key}
                                                        type="button"
                                                        aria-pressed={districtMetric === opt.key}
                                                        onClick={() => setDistrictMetric(opt.key)}
                                                        className={`px-3 py-1 text-[13px] font-bold ${i > 0 ? 'border-l-2 border-ink' : ''} ${focusRing} ${
                                                            districtMetric === opt.key
                                                                ? 'bg-ink text-konut'
                                                                : 'bg-white text-ink hover:bg-highlight'
                                                        }`}
                                                    >
                                                        {opt.label}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    {sortedDistricts.length > 0 ? (
                                        <div>
                                            {sortedDistricts.map((d, rank) => {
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
                                                        className={`grid cursor-default grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 border-b border-rule py-1.5 text-sm sm:grid-cols-[1.5rem_minmax(0,9rem)_minmax(0,1fr)_7rem] ${
                                                            isActive ? 'bg-highlight' : ''
                                                        }`}
                                                    >
                                                        <span className="font-bold text-ink-2">{rank + 1}</span>
                                                        <span className="truncate font-medium">
                                                            {d.name} <span className="font-normal text-ink-2">({subInfo})</span>
                                                        </span>
                                                        <span className="shrink-0 text-right font-bold sm:order-last">
                                                            {rightLabel}
                                                        </span>
                                                        <span className="col-span-2 col-start-2 block h-3 border-[1.5px] border-ink sm:col-span-1 sm:col-start-auto">
                                                            <span
                                                                className="block h-full bg-konut"
                                                                style={{ width: `${pct}%` }}
                                                            />
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <p className="text-sm text-ink-2">İlçe kırılımı verisi bulunamadı.</p>
                                    )}
                                </div>

                                <div>
                                    <div className={sectionHead}>
                                        <h3 className="text-sm font-bold">Gerçek fiyat histogramı</h3>
                                        <span className="text-[13px] text-ink-2">Sabit fiyat adımları</span>
                                    </div>
                                    <div className="space-y-2">
                                        {histogram.map((bin, idx) => {
                                            const width = Math.max(4, Math.round((bin.percentage / maxHistPct) * 100));
                                            const tail = bin.is_tail && !bin.is_peak;
                                            return (
                                                <div key={`${bin.range}-${idx}`} className="flex items-center gap-3 text-xs">
                                                    <div className="w-28 shrink-0 truncate text-ink-2 sm:w-32" title={bin.range}>
                                                        {bin.range}
                                                    </div>
                                                    <div className="h-5 flex-1">
                                                        <div
                                                            className={`h-full border-[1.5px] border-ink ${bin.is_peak ? 'bg-ink' : 'bg-konut'}`}
                                                            style={{
                                                                width: `${width}%`,
                                                                ...(tail ? { backgroundImage: hatch } : {}),
                                                            }}
                                                        />
                                                    </div>
                                                    <div className="w-24 shrink-0 text-right">
                                                        <span className="font-bold">{bin.count.toLocaleString('tr-TR')}</span>
                                                        <span className="ml-1 text-ink-2">(%{bin.percentage})</span>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <p className="mt-1.5 text-xs text-ink-2">Siyah: en yoğun aralık · taralı: üst segment</p>
                                </div>

                                {roomStats.length > 0 && (
                                    <div>
                                        <div className={sectionHead}>
                                            <h3 className="text-sm font-bold">Oda sayısı bazlı arz &amp; medyan fiyat</h3>
                                            <span className="text-[13px] text-ink-2">{roomStats.length} kategori</span>
                                        </div>
                                        {roomStats.map((room) => (
                                            <div
                                                key={room.room_type}
                                                className="flex justify-between gap-3 border-b border-rule py-1.5 text-sm"
                                            >
                                                <b>{room.room_type}</b>
                                                <span>
                                                    {room.count.toLocaleString('tr-TR')} · {formatFullTRY(room.median_price)}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>

                {!loading && stats && platformSummary && (
                    <div className="flex shrink-0 flex-wrap justify-between gap-3 border-t-2 border-ink px-4 py-2.5 text-[13px] text-ink-2 sm:px-6">
                        <span>Kaynaklar: {platformSummary}</span>
                        <span>
                            {cityStats?.outlier_count
                                ? `Üst segment oranı %${((cityStats.outlier_count / Math.max(1, stats.count)) * 100).toFixed(1)}`
                                : 'Normal dağılım'}
                        </span>
                    </div>
                )}
            </div>
        </div>,
        document.body
    );
}
