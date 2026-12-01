'use client';

import React, { startTransition, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import type { ResultsOverview } from '@/types';
import { geoMercator, geoPath } from 'd3-geo';
import CityCompassPanel, { type CityAnalyticsData } from '@/components/ui/CityCompassPanel';

// GeoJSON adresi
const GEOJSON_URL = 'https://raw.githubusercontent.com/alpers/Turkey-Maps-GeoJSON/master/tr-cities.json';
let cachedGeoFeatures: GeoFeature[] | null = null;
let geoFetchPromise: Promise<GeoFeature[]> | null = null;

function loadGeoFeatures(): Promise<GeoFeature[]> {
    if (cachedGeoFeatures) return Promise.resolve(cachedGeoFeatures);
    if (!geoFetchPromise) {
        geoFetchPromise = fetch(GEOJSON_URL)
            .then(res => res.json())
            .then(data => {
                const features: GeoFeature[] = data.features || [];
                cachedGeoFeatures = features;
                return features;
            })
            .catch(err => {
                geoFetchPromise = null;
                throw err;
            });
    }
    return geoFetchPromise;
}

// GeoJSON şehir adlarını veri kaynağı adlarına eşleştirme
const CITY_NAME_MAP: Record<string, string> = {
    'Afyon': 'Afyonkarahisar',
    'Nevsehir': 'Nevşehir',
    'Içel': 'Mersin',
    'Kirsehir': 'Kırşehir',
    'Kirikkale': 'Kırıkkale',
    'Kirklareli': 'Kırklareli',
    'Karabuk': 'Karabük',
    'Sanliurfa': 'Şanlıurfa',
    'Usak': 'Uşak',
    'Mugla': 'Muğla',
    'Igdir': 'Iğdır',
    'Agri': 'Ağrı',
    'Gumushane': 'Gümüşhane',
    'Duzce': 'Düzce',
    'Cankiri': 'Çankırı',
    'Canakkale': 'Çanakkale',
    'Corum': 'Çorum',
    'Eskisehir': 'Eskişehir',
    'Tekirdag': 'Tekirdağ',
    'Sirnak': 'Şırnak',
    'Mus': 'Muş',
    'Nigde': 'Niğde',
    'Isparta': 'Isparta',
    'Bolu': 'Bolu',
};

// İlan sayısına göre renk belirleme
const getColorByCount = (count: number): string => {
    if (count >= 1000) return 'var(--color-konut-deep)';
    if (count >= 50) return 'var(--color-konut)';
    if (count >= 1) return 'var(--color-highlight)';
    return '#FFFFFF';
};

interface GeoFeature {
    type: string;
    properties: { name: string; number: number };
    geometry: GeoJSON.Geometry;
}

interface ResultsMapProps {
    results: ResultsOverview['cities'];
    platformFilter?: string;
    categoryFilter?: string;
    listingTypeFilter?: string;
    subtypeFilter?: string;
}

export default function ResultsMapInner({
    results,
    platformFilter = 'all',
    categoryFilter = 'all',
    listingTypeFilter = 'all',
    subtypeFilter = 'all',
}: ResultsMapProps) {
    const [selectedCityName, setSelectedCityName] = useState<string | null>(null);
    const [hoveredCity, setHoveredCity] = useState<string | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [geoData, setGeoData] = useState<GeoFeature[]>(() => cachedGeoFeatures || []);
    const [cityStats, setCityStats] = useState<CityAnalyticsData | null>(null);
    const [statsLoading, setStatsLoading] = useState(false);
    const [statsError, setStatsError] = useState<string | null>(null);

    // GeoJSON yükle
    useEffect(() => {
        if (cachedGeoFeatures) return;
        let cancelled = false;
        loadGeoFeatures()
            .then(features => {
                if (!cancelled) setGeoData(features);
            })
            .catch(err => console.error('GeoJSON yüklenemedi:', err));
        return () => {
            cancelled = true;
        };
    }, []);

    // Escape tuşu ile seçili şehri kapat
    useEffect(() => {
        if (!selectedCityName) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setSelectedCityName(null);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [selectedCityName]);

    // Türkçe karakterleri ASCII'ye çevir (helper function)
    const normalizeTurkish = (text: string) => {
        return text
            .replace(/İ/g, 'i').replace(/I/g, 'i')
            .replace(/Ş/g, 's').replace(/ş/g, 's')
            .replace(/Ğ/g, 'g').replace(/ğ/g, 'g')
            .replace(/Ü/g, 'u').replace(/ü/g, 'u')
            .replace(/Ö/g, 'o').replace(/ö/g, 'o')
            .replace(/Ç/g, 'c').replace(/ç/g, 'c')
            .toLowerCase();
    };

    // Şehir seçildiğinde o şehrin tüm ilçe verilerini aggregated olarak yükle
    useEffect(() => {
        if (!selectedCityName) return;

        const controller = new AbortController();
        startTransition(() => {
            setStatsLoading(true);
            setStatsError(null);
            setCityStats(null);
        });

        const cityNameNormalized = normalizeTurkish(selectedCityName);
        const params = new URLSearchParams();
        if (platformFilter !== 'all') params.set('platform', platformFilter);
        if (categoryFilter !== 'all') params.set('category', categoryFilter);
        if (listingTypeFilter !== 'all') params.set('listing_type', listingTypeFilter);
        if (subtypeFilter !== 'all') params.set('subtype', subtypeFilter);
        const query = params.toString();
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1';

        fetch(`${apiBase}/analytics/city/${encodeURIComponent(cityNameNormalized)}${query ? `?${query}` : ''}`, {
            credentials: 'include',
            signal: controller.signal,
        })
            .then(res => {
                if (!res.ok) {
                    throw new Error(`HTTP ${res.status}`);
                }
                return res.json();
            })
            .then(data => {
                if (!controller.signal.aborted) {
                    setCityStats(data);
                }
            })
            .catch(err => {
                if (err instanceof DOMException && err.name === 'AbortError') return;
                console.error('City stats yüklenemedi:', err);
                if (!controller.signal.aborted) {
                    setStatsError('Şehir istatistikleri alınırken bağlantı hatası oluştu.');
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) {
                    setStatsLoading(false);
                }
            });

        return () => controller.abort();
    }, [selectedCityName, platformFilter, categoryFilter, listingTypeFilter, subtypeFilter]);

    // Türkçe karakterleri normalize et
    const normalizeCity = (name: string): string => {
        return name.toLowerCase()
            .replace(/ı/g, 'i')
            .replace(/ğ/g, 'g')
            .replace(/ü/g, 'u')
            .replace(/ş/g, 's')
            .replace(/ö/g, 'o')
            .replace(/ç/g, 'c');
    };

    // Şehir verilerini map'e dönüştür (aynı şehir için count'ları topla)
    const cityDataMap = useMemo(() => {
        const map = new Map<string, ResultsOverview['cities'][number]>();
        results.forEach(result => {
            if (result.city) {
                const normalizedCity = normalizeCity(result.city);
                const existing = map.get(normalizedCity);
                if (existing) {
                    // Aynı şehir için count'ları topla
                    map.set(normalizedCity, {
                        ...existing,
                        count: (existing.count || 0) + (result.count || 0)
                    });
                } else {
                    map.set(normalizedCity, result);
                }
            }
        });
        return map;
    }, [results]);

    // SVG projeksiyon
    const { pathGenerator, width, height } = useMemo(() => {
        const w = 900;
        const h = 400;
        const collection = { type: 'FeatureCollection', features: geoData } as GeoJSON.FeatureCollection;
        const projection = geoMercator().fitExtent([[8, 8], [w - 8, h - 8]], collection);
        return { pathGenerator: geoPath().projection(projection), width: w, height: h };
    }, [geoData]);

    const provincePaths = useMemo(
        () =>
            geoData.map(feature => {
                const geoName = feature.properties.name;
                const dataName = CITY_NAME_MAP[geoName] || geoName;
                return {
                    dataName,
                    normalizedName: normalizeCity(dataName),
                    d: pathGenerator(feature.geometry) || '',
                };
            }),
        [geoData, pathGenerator],
    );

    const handleCityClick = useCallback((cityName: string) => {
        const result = cityDataMap.get(normalizeCity(cityName));
        if (!result) return;
        // Modal ilk karede eski/boş veriyle değil, iskeletle açılsın (effect sonradan çalışır).
        setCityStats(null);
        setStatsError(null);
        setStatsLoading(true);
        setSelectedCityName(cityName);
    }, [cityDataMap]);

    const handleMouseMove = useCallback((e: React.MouseEvent) => {
        if (containerRef.current) {
            containerRef.current.style.setProperty('--tooltip-x', `${e.clientX + 15}px`);
            containerRef.current.style.setProperty('--tooltip-y', `${e.clientY + 15}px`);
        }
    }, []);

    const activeFilters = useMemo(() => {
        return [listingTypeFilter, categoryFilter, subtypeFilter, platformFilter].filter(
            (val): val is string => Boolean(val && val !== 'all')
        );
    }, [listingTypeFilter, categoryFilter, subtypeFilter, platformFilter]);

    const selectedCityGeoFeature = useMemo<GeoJSON.Feature | null>(() => {
        if (!selectedCityName) return null;
        const target = normalizeCity(selectedCityName);
        const match = geoData.find(feature => {
            const dataName = CITY_NAME_MAP[feature.properties.name] || feature.properties.name;
            return normalizeCity(dataName) === target;
        });
        if (!match) return null;
        return {
            type: 'Feature',
            properties: match.properties,
            geometry: match.geometry,
        };
    }, [geoData, selectedCityName]);

    const handleCloseCity = useCallback(() => {
        setSelectedCityName(null);
    }, []);

    const hoveredCount = hoveredCity ? cityDataMap.get(normalizeCity(hoveredCity))?.count || 0 : 0;

    return (
        <div ref={containerRef} className="font-imar tabular-nums text-ink" onMouseMove={handleMouseMove}>
            <section className="border-2 border-ink bg-white">
                <div className="flex flex-wrap items-baseline gap-x-3 border-b-2 border-ink px-4 py-3 md:px-6">
                    <h2 className="text-lg font-extrabold">İl dağılımı</h2>
                    <span className="text-sm text-ink-2">· toplam ilan sayısına göre</span>
                </div>
                <div className="p-4 md:p-6">
                    <svg viewBox={`0 0 ${width} ${height}`} className="mx-auto w-full max-w-5xl">
                        {provincePaths.map(({ dataName, normalizedName, d }, i) => {
                            const result = cityDataMap.get(normalizedName);
                            const fillColor = !result
                                ? '#FFFFFF'
                                : hoveredCity === dataName
                                  ? 'var(--color-ink)'
                                  : getColorByCount(result.count || 0);

                            return (
                                <path
                                    key={i}
                                    d={d}
                                    fill={fillColor}
                                    stroke="var(--color-ink)"
                                    strokeWidth={0.6}
                                    vectorEffect="non-scaling-stroke"
                                    className={result ? 'cursor-pointer' : 'cursor-not-allowed'}
                                    onClick={() => handleCityClick(dataName)}
                                    onMouseEnter={() => setHoveredCity(dataName)}
                                    onMouseLeave={() => setHoveredCity(null)}
                                />
                            );
                        })}
                    </svg>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-rule px-4 py-3 text-sm md:px-6">
                    <p className="text-ink-2">
                        Veri olmayan iller seçilemez. İl detayı için haritada bir ile tıklayın.
                    </p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        {[
                            ['#FFFFFF', 'Veri yok'],
                            ['var(--color-highlight)', '1–49'],
                            ['var(--color-konut)', '50–999'],
                            ['var(--color-konut-deep)', '1000+'],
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
            </section>

            {hoveredCity && (
                <div
                    className="pointer-events-none fixed z-50 bg-ink px-3 py-2 text-sm"
                    style={{ left: 'var(--tooltip-x, 15px)', top: 'var(--tooltip-y, 15px)' }}
                >
                    <div className="font-bold text-white">{hoveredCity}</div>
                    <div className="text-konut">
                        {hoveredCount > 0
                            ? `${hoveredCount.toLocaleString('tr-TR')} ilan · tıkla: il detayı`
                            : 'Veri yok'}
                    </div>
                </div>
            )}

            {selectedCityName && (
                <CityCompassPanel
                    cityName={selectedCityName}
                    cityGeoFeature={selectedCityGeoFeature}
                    cityStats={cityStats}
                    loading={statsLoading}
                    errorMessage={statsError}
                    onClose={handleCloseCity}
                    activeFilters={activeFilters}
                />
            )}
        </div>
    );
}
