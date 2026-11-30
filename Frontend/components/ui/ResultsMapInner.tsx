'use client';

import React, { startTransition, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { MapPin } from 'lucide-react';
import type { ResultsOverview } from '@/types';
import { geoMercator, geoPath } from 'd3-geo';
import SpotlightCard from '@/components/ui/SpotlightCard';
import { GlassCard } from '@/components/ui/GlassCard';
import { motion } from 'motion/react';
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
    if (count >= 1000) return '#059669';
    if (count >= 50) return '#10b981';
    if (count >= 1) return '#6ee7b7';
    return '#334155';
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
    const [isExpanded, setIsExpanded] = useState(false);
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
                setIsExpanded(false);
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
        const h = 450;
        const projection = geoMercator()
            .center([35, 39])
            .scale(2200)
            .translate([w / 2, h / 2]);
        return { pathGenerator: geoPath().projection(projection), width: w, height: h };
    }, []);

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
        if (result) setSelectedCityName(cityName);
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

    const selectedNormalized = selectedCityName ? normalizeCity(selectedCityName) : null;

    const handleCloseCity = useCallback(() => {
        setSelectedCityName(null);
        setIsExpanded(false);
    }, []);

    return (
        <div ref={containerRef} className="flex flex-col gap-6" onMouseMove={handleMouseMove}>
            <div className={selectedCityName && !isExpanded ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start' : 'flex flex-col gap-6'}>
                {/* Harita + Lejant */}
                {(!selectedCityName || !isExpanded) && (
                    <div className={selectedCityName ? 'lg:col-span-5 lg:sticky lg:top-6 flex flex-col gap-4 min-w-0' : 'flex flex-col gap-6 min-w-0'}>
                        <SpotlightCard className={selectedCityName ? 'p-4 md:p-5' : 'p-4 md:p-8 min-h-[600px]'}>
                            <svg viewBox={`0 0 ${width} ${height}`} className="w-full">
                                {provincePaths.map(({ dataName, normalizedName, d }, i) => {
                                    const result = cityDataMap.get(normalizedName);
                                    const isSelected = selectedNormalized === normalizedName;
                                    const fillColor = isSelected
                                        ? '#38bdf8'
                                        : result
                                          ? getColorByCount(result.count || 0)
                                          : '#334155';

                                    return (
                                        <motion.path
                                            key={i}
                                            d={d}
                                            fill={fillColor}
                                            stroke={isSelected ? '#f8fafc' : '#1e293b'}
                                            strokeWidth={isSelected ? 1.4 : 0.5}
                                            className={`${result ? 'cursor-pointer' : 'cursor-not-allowed'} transition-opacity`}
                                            initial={{ opacity: 0.85 }}
                                            whileHover={{ opacity: 0.72, scale: 1.015 }}
                                            transition={{ duration: 0.15 }}
                                            onClick={() => handleCityClick(dataName)}
                                            onMouseEnter={() => {
                                                const count = result?.count || 0;
                                                setHoveredCity(`${dataName}${count > 0 ? ` (${count.toLocaleString('tr-TR')} ilan)` : ''}`);
                                            }}
                                            onMouseLeave={() => setHoveredCity(null)}
                                        />
                                    );
                                })}
                            </svg>
                        </SpotlightCard>

                        <GlassCard variant="default" className="p-3.5">
                            <div className="flex justify-center gap-4 md:gap-6 text-xs sm:text-sm text-gray-400 flex-wrap">
                                <div className="flex items-center gap-2">
                                    <div className="w-3.5 h-3.5 rounded" style={{ backgroundColor: '#334155' }}></div>
                                    <span>Veri Yok</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="w-3.5 h-3.5 rounded" style={{ backgroundColor: '#6ee7b7' }}></div>
                                    <span>1-49 İlan</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="w-3.5 h-3.5 rounded" style={{ backgroundColor: '#10b981' }}></div>
                                    <span>50-999 İlan</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="w-3.5 h-3.5 rounded" style={{ backgroundColor: '#059669' }}></div>
                                    <span>1000+ İlan</span>
                                </div>
                                {selectedCityName && (
                                    <div className="flex items-center gap-2">
                                        <div className="w-3.5 h-3.5 rounded" style={{ backgroundColor: '#38bdf8' }}></div>
                                        <span className="text-slate-200 font-medium">Seçili</span>
                                    </div>
                                )}
                            </div>
                        </GlassCard>
                    </div>
                )}

                {/* Harita Yanı Piyasa Pusulası */}
                {selectedCityName && (
                    <div className={isExpanded ? 'w-full min-w-0' : 'lg:col-span-7 min-w-0'}>
                        <CityCompassPanel
                            cityName={selectedCityName}
                            cityStats={cityStats}
                            loading={statsLoading}
                            errorMessage={statsError}
                            isExpanded={isExpanded}
                            onToggleExpand={() => setIsExpanded(prev => !prev)}
                            onClose={handleCloseCity}
                            activeFilters={activeFilters}
                        />
                    </div>
                )}
            </div>

            {hoveredCity && (
                <motion.div
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    className="fixed pointer-events-none z-50 px-4 py-2 bg-slate-900/95 text-white text-sm rounded-xl shadow-2xl border border-slate-600/50 backdrop-blur-sm"
                    style={{ left: 'var(--tooltip-x, 15px)', top: 'var(--tooltip-y, 15px)' }}
                >
                    <div className="flex items-center gap-2">
                        <MapPin className="w-4 h-4 text-emerald-400" />
                        {hoveredCity}
                    </div>
                </motion.div>
            )}
        </div>
    );
}
