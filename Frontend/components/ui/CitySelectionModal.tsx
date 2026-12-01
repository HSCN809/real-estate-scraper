'use client';

import React, { startTransition, useState, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import TurkeyMap from 'turkey-map-react';
import { geoMercator, geoPath } from 'd3-geo';
import { X, ChevronLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getDistrictsIndex, getDistrictGeoJSON, type DistrictIndex } from '@/lib/api';
import type { Feature, FeatureCollection, Geometry } from 'geojson';

// GeoJSON cache - Component dışında tutulur, sayfa yenilenene kadar kalır
const geoJsonCache: Record<string, FeatureCollection<Geometry, DistrictProperties>> = {};
const subscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';
// Kısmi seçim taraması (sarı/beyaz -45°) ve zemindeki ince kural deseni
const HATCH_SM = 'repeating-linear-gradient(-45deg, var(--color-konut) 0 3px, #FFFFFF 3px 5px)';
const HATCH_LG = 'repeating-linear-gradient(-45deg, var(--color-konut) 0 5px, #FFFFFF 5px 8px)';
const HATCH_RULE = 'repeating-linear-gradient(45deg, #FFFFFF 0 14px, #EFEFEA 14px 15px)';

interface DistrictProperties {
    feature_name: string;
    feature_id?: number;
    il_feature_name?: string;
    province?: string;
}

// Region definitions
const REGIONS: Record<string, string[]> = {
    'Marmara': ['İstanbul', 'Bursa', 'Kocaeli', 'Balıkesir', 'Tekirdağ', 'Sakarya', 'Edirne', 'Kırklareli', 'Çanakkale', 'Yalova', 'Bilecik'],
    'Ege': ['İzmir', 'Aydın', 'Denizli', 'Muğla', 'Manisa', 'Kütahya', 'Afyonkarahisar', 'Uşak'],
    'Akdeniz': ['Antalya', 'Adana', 'Mersin', 'Hatay', 'Kahramanmaraş', 'Osmaniye', 'Isparta', 'Burdur'],
    'İç Anadolu': ['Ankara', 'Konya', 'Kayseri', 'Eskişehir', 'Sivas', 'Yozgat', 'Aksaray', 'Niğde', 'Nevşehir', 'Kırşehir', 'Kırıkkale', 'Karaman', 'Çankırı'],
    'Karadeniz': ['Samsun', 'Trabzon', 'Ordu', 'Zonguldak', 'Tokat', 'Çorum', 'Amasya', 'Giresun', 'Rize', 'Artvin', 'Sinop', 'Kastamonu', 'Bartın', 'Karabük', 'Düzce', 'Bolu', 'Gümüşhane', 'Bayburt'],
    'Doğu Anadolu': ['Erzurum', 'Malatya', 'Elazığ', 'Van', 'Ağrı', 'Erzincan', 'Kars', 'Iğdır', 'Muş', 'Bitlis', 'Bingöl', 'Tunceli', 'Hakkari', 'Ardahan'],
    'Güneydoğu Anadolu': ['Gaziantep', 'Şanlıurfa', 'Diyarbakır', 'Mardin', 'Batman', 'Siirt', 'Şırnak', 'Adıyaman', 'Kilis'],
};

// City name mapping
const CITY_NAMES: Record<string, string> = {
    'Adana': 'Adana', 'Adiyaman': 'Adıyaman', 'Afyon': 'Afyonkarahisar', 'Agri': 'Ağrı',
    'Aksaray': 'Aksaray', 'Amasya': 'Amasya', 'Ankara': 'Ankara', 'Antalya': 'Antalya',
    'Artvin': 'Artvin', 'Aydin': 'Aydın', 'Balikesir': 'Balıkesir', 'Bartin': 'Bartın',
    'Batman': 'Batman', 'Bayburt': 'Bayburt', 'Bilecik': 'Bilecik', 'Bingol': 'Bingöl',
    'Bitlis': 'Bitlis', 'Bolu': 'Bolu', 'Burdur': 'Burdur', 'Bursa': 'Bursa',
    'Canakkale': 'Çanakkale', 'Cankiri': 'Çankırı', 'Corum': 'Çorum', 'Denizli': 'Denizli',
    'Diyarbakir': 'Diyarbakır', 'Duzce': 'Düzce', 'Edirne': 'Edirne', 'Elazig': 'Elazığ',
    'Erzincan': 'Erzincan', 'Erzurum': 'Erzurum', 'Eskisehir': 'Eskişehir', 'Gaziantep': 'Gaziantep',
    'Giresun': 'Giresun', 'Gumushane': 'Gümüşhane', 'Hakkâri': 'Hakkari', 'Hatay': 'Hatay',
    'Igdir': 'Iğdır', 'Isparta': 'Isparta', 'Istanbul': 'İstanbul', 'Izmir': 'İzmir',
    'Kahramanmaras': 'Kahramanmaraş', 'Karabuk': 'Karabük', 'Karaman': 'Karaman', 'Kars': 'Kars',
    'Kastamonu': 'Kastamonu', 'Kayseri': 'Kayseri', 'Kirikkale': 'Kırıkkale', 'Kirklareli': 'Kırklareli',
    'Kirsehir': 'Kırşehir', 'Kilis': 'Kilis', 'Kocaeli': 'Kocaeli', 'Konya': 'Konya',
    'Kutahya': 'Kütahya', 'Malatya': 'Malatya', 'Manisa': 'Manisa', 'Mardin': 'Mardin',
    'Mersin': 'Mersin', 'Mugla': 'Muğla', 'Mus': 'Muş', 'Nevsehir': 'Nevşehir',
    'Nigde': 'Niğde', 'Ordu': 'Ordu', 'Osmaniye': 'Osmaniye', 'Rize': 'Rize',
    'Sakarya': 'Sakarya', 'Samsun': 'Samsun', 'Siirt': 'Siirt', 'Sinop': 'Sinop',
    'Sivas': 'Sivas', 'Sanliurfa': 'Şanlıurfa', 'Sirnak': 'Şırnak', 'Tekirdag': 'Tekirdağ',
    'Tokat': 'Tokat', 'Trabzon': 'Trabzon', 'Tunceli': 'Tunceli', 'Usak': 'Uşak',
    'Van': 'Van', 'Yalova': 'Yalova', 'Yozgat': 'Yozgat', 'Zonguldak': 'Zonguldak',
    'Ardahan': 'Ardahan',
};

interface CitySelectionModalProps {
    isOpen: boolean;
    onClose: () => void;
    selectedCities: string[];
    onCitiesChange: (cities: string[]) => void;
    selectedDistricts?: Record<string, string[]>;
    onDistrictsChange?: (districts: Record<string, string[]>) => void;
}

export function CitySelectionModal({
    isOpen,
    onClose,
    selectedCities,
    onCitiesChange,
    selectedDistricts = {},
    onDistrictsChange,
}: CitySelectionModalProps) {
    const mounted = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
    const [districtIndex, setDistrictIndex] = useState<DistrictIndex | null>(null);
    const [activeProvince, setActiveProvince] = useState<string | null>(null);
    const [districtGeoData, setDistrictGeoData] = useState<FeatureCollection<Geometry, DistrictProperties> | null>(null);
    const [loadingDistricts, setLoadingDistricts] = useState(false);
    const [hoveredDistrict, setHoveredDistrict] = useState<string | null>(null);
    const [hoveredCity, setHoveredCity] = useState<string | null>(null);
    const cityTooltipRef = useRef<HTMLDivElement | null>(null);
    const districtTooltipRef = useRef<HTMLDivElement | null>(null);
    const [zoomLevel, setZoomLevel] = useState(1);
    const [isExitingDistricts, setIsExitingDistricts] = useState(false);
    const [loadKey, setLoadKey] = useState(0); // Force reload trigger

    // Geçici seçimler - Modal içinde kullanılır, onaylanınca parent'a gönderilir
    const [tempSelectedCities, setTempSelectedCities] = useState<string[]>([]);
    const [tempSelectedDistricts, setTempSelectedDistricts] = useState<Record<string, string[]>>({});

    // Modal açıldığında mevcut seçimleri kopyala
    useEffect(() => {
        if (isOpen) {
            startTransition(() => {
                setTempSelectedCities([...selectedCities]);
                setTempSelectedDistricts({ ...selectedDistricts });
                setActiveProvince(null);
            });
        }
    }, [isOpen, selectedCities, selectedDistricts]);

    // Onaylama - Seçimleri parent'a gönder
    const handleConfirm = () => {
        onCitiesChange(tempSelectedCities);
        onDistrictsChange?.(tempSelectedDistricts);
        onClose();
    };

    // İptal - Geçici seçimleri at, modal'ı kapat
    const handleCancel = () => {
        setTempSelectedCities([...selectedCities]);
        setTempSelectedDistricts({ ...selectedDistricts });
        onClose();
    };

    // Load district index from backend API only when modal opens
    useEffect(() => {
        if (!isOpen || districtIndex) return;
        const loadDistrictIndex = async () => {
            try {
                const data = await getDistrictsIndex();
                setDistrictIndex(data);
            } catch (err) {
                console.error('İlçe index yüklenemedi:', err);
            }
        };
        loadDistrictIndex();
    }, [isOpen, districtIndex]);

    // Load district GeoJSON when province selected (with cache, from backend API)
    useEffect(() => {
        if (!activeProvince || !districtIndex) {
            startTransition(() => setDistrictGeoData(null));
            return;
        }

        // Hemen loading state'ini set et
        startTransition(() => {
            setLoadingDistricts(true);
            setDistrictGeoData(null);
        });

        const loadDistrictGeoJSON = async () => {
            let data: FeatureCollection<Geometry, DistrictProperties>;

            // Cache'de varsa oradan al, yoksa API'den çek
            if (geoJsonCache[activeProvince]) {
                data = geoJsonCache[activeProvince];
            } else {
                try {
                    const fetchedData = await getDistrictGeoJSON(activeProvince);
                    data = fetchedData as FeatureCollection<Geometry, DistrictProperties>;
                    // Cache'e kaydet
                    geoJsonCache[activeProvince] = data;
                } catch (err) {
                    console.error('İlçe GeoJSON yüklenemedi:', err);
                    setLoadingDistricts(false);
                    return;
                }
            }

            setDistrictGeoData(data);
            setLoadingDistricts(false);
        };

        loadDistrictGeoJSON();
    }, [activeProvince, districtIndex, loadKey]);

    const handleCityClick = (cityData: { name: string }) => {
        const turkishName = CITY_NAMES[cityData.name] || cityData.name;

        if (districtIndex && districtIndex[turkishName]) {
            // loadKey'i artır - useEffect'i her zaman tetikle
            setLoadKey(prev => prev + 1);
            setActiveProvince(turkishName);
            setZoomLevel(1); // Reset zoom when entering district view
            if (!tempSelectedCities.includes(turkishName)) {
                setTempSelectedCities([...tempSelectedCities, turkishName]);
            }
        } else {
            if (tempSelectedCities.includes(turkishName)) {
                setTempSelectedCities(tempSelectedCities.filter(c => c !== turkishName));
                // İlgili ilçeleri de temizle
                if (tempSelectedDistricts[turkishName]) {
                    const restDistricts = { ...tempSelectedDistricts };
                    delete restDistricts[turkishName];
                    setTempSelectedDistricts(restDistricts);
                }
            } else {
                setTempSelectedCities([...tempSelectedCities, turkishName]);
            }
        }
    };

    const handleZoomIn = () => setZoomLevel(prev => Math.min(prev + 0.2, 3));
    const handleZoomOut = () => setZoomLevel(prev => Math.max(prev - 0.2, 0.5));
    const handleZoomReset = () => setZoomLevel(1);

    // Geri dön - İlçeler tek tek kaybolsun
    const handleBackToTurkey = async () => {
        if (isExitingDistricts) return;
        setIsExitingDistricts(true);

        // İlçe sayısına göre animasyon süresi (max 800ms)
        const districtCount = districtGeoData?.features.length || 0;
        const exitDuration = Math.min(districtCount * 15, 800);

        await new Promise(resolve => setTimeout(resolve, exitDuration + 200));

        setActiveProvince(null);
        setIsExitingDistricts(false);
    };

    const handleRegionSelect = (region: string) => {
        const regionCities = REGIONS[region] || [];
        const allSelected = regionCities.every(city => tempSelectedCities.includes(city));
        if (allSelected) {
            setTempSelectedCities(tempSelectedCities.filter(city => !regionCities.includes(city)));
            // Kaldırılan şehirlerin ilçelerini de temizle
            const newDistricts = { ...tempSelectedDistricts };
            regionCities.forEach(city => delete newDistricts[city]);
            setTempSelectedDistricts(newDistricts);
        } else {
            setTempSelectedCities([...new Set([...tempSelectedCities, ...regionCities])]);
        }
    };

    const handleSelectAll = () => setTempSelectedCities([...new Set(Object.values(CITY_NAMES))]);
    const handleClearAll = () => { setTempSelectedCities([]); setTempSelectedDistricts({}); };

    const handleDistrictToggle = (districtName: string) => {
        if (!activeProvince) return;
        const current = tempSelectedDistricts[activeProvince] || [];
        const newDistricts = current.includes(districtName)
            ? current.filter(d => d !== districtName)
            : [...current, districtName];
        setTempSelectedDistricts({ ...tempSelectedDistricts, [activeProvince]: newDistricts });

        // ŞEHRİ OTOMATİK SEÇ - İlçe seçildiğinde şehir de seçilsin
        if (newDistricts.length > 0 && !tempSelectedCities.includes(activeProvince)) {
            setTempSelectedCities([...tempSelectedCities, activeProvince]);
        }
    };

    const handleSelectAllDistricts = () => {
        if (!activeProvince || !districtIndex) return;
        setTempSelectedDistricts({ ...tempSelectedDistricts, [activeProvince]: districtIndex[activeProvince]?.districts || [] });
    };

    const handleDeselectAllDistricts = () => {
        if (!activeProvince) return;
        setTempSelectedDistricts({ ...tempSelectedDistricts, [activeProvince]: [] });
    };

    const isRegionFullySelected = (region: string) => (REGIONS[region] || []).every(city => tempSelectedCities.includes(city));
    const isRegionPartiallySelected = (region: string) => (REGIONS[region] || []).some(city => tempSelectedCities.includes(city)) && !isRegionFullySelected(region);

    // Kütüphane fill'i path'e inline yazar; seçim durumu data-sel ile işaretlenir, boyama JSX'teki <style> kuralında
    const cityWrapper = (cityComponent: React.ReactElement<unknown>, cityData: { name: string }) => {
        const turkishName = CITY_NAMES[cityData.name] || cityData.name;
        if (!tempSelectedCities.includes(turkishName)) return cityComponent;
        const districtsSelected = (tempSelectedDistricts[turkishName] || []).length;
        const total = districtIndex?.[turkishName]?.count;
        const partial = districtsSelected > 0 && (total === undefined || districtsSelected < total);
        return React.cloneElement(cityComponent as React.ReactElement<Record<string, string>>, { 'data-sel': partial ? 'partial' : 'full' });
    };

    // District map projection + memoized SVG paths
    const { districtPaths, bounds } = useMemo(() => {
        if (!districtGeoData?.features.length) return { districtPaths: [], bounds: null };
        const width = 491, height = 351, padding = 58;
        let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;

        districtGeoData.features.forEach(feature => {
            const processCoords = (coords: number[]) => {
                minLon = Math.min(minLon, coords[0]); maxLon = Math.max(maxLon, coords[0]);
                minLat = Math.min(minLat, coords[1]); maxLat = Math.max(maxLat, coords[1]);
            };
            if (feature.geometry.type === 'Polygon') feature.geometry.coordinates[0].forEach(processCoords);
            else if (feature.geometry.type === 'MultiPolygon') feature.geometry.coordinates.forEach(p => p[0].forEach(processCoords));
        });

        const scale = Math.min((width - padding * 2) / (maxLon - minLon), (height - padding * 2) / (maxLat - minLat)) * 58.5;
        const projection = geoMercator().center([(minLon + maxLon) / 2, (minLat + maxLat) / 2]).scale(scale).translate([width / 2, height / 2]);
        const generator = geoPath().projection(projection);
        const paths = districtGeoData.features.map((feature, idx) => ({
            name: feature.properties.feature_name || `d-${idx}`,
            d: generator(feature as Feature<Geometry>) || '',
        }));
        return { districtPaths: paths, bounds: { width, height } };
    }, [districtGeoData]);

    const districtList = useMemo(() => {
        if (!districtGeoData) return [];
        return districtGeoData.features.map(f => f.properties.feature_name).filter((n): n is string => !!n).sort((a, b) => a.localeCompare(b, 'tr'));
    }, [districtGeoData]);

    const totalDistrictsSelected = Object.values(tempSelectedDistricts).reduce((sum, d) => sum + d.length, 0);
    const currentProvinceDistricts = useMemo(
        () => (activeProvince ? (tempSelectedDistricts[activeProvince] || []) : []),
        [activeProvince, tempSelectedDistricts]
    );
    const currentProvinceDistrictSet = useMemo(
        () => new Set(currentProvinceDistricts),
        [currentProvinceDistricts]
    );

    if (!mounted) return null;

    return createPortal(
        <AnimatePresence>
            {isOpen && (
                <>
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} className="fixed inset-0 bg-ink/60 z-50 cursor-pointer" />
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
                        <div role="dialog" aria-modal="true" aria-labelledby="city-modal-title" className="pointer-events-auto w-full max-w-6xl h-[90vh] bg-white border-2 border-ink font-imar text-ink tabular-nums flex flex-col overflow-hidden">
                            {/* Kısmi seçim deseni: <pattern> aynı dokümandaki tüm SVG'lerden url(#imar-partial) ile okunur */}
                            <svg width="0" height="0" className="absolute" aria-hidden="true">
                                <defs>
                                    <pattern id="imar-partial" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                                        <rect width="8" height="8" fill="#FFFFFF" />
                                        <rect width="5" height="8" fill="#F2D649" />
                                    </pattern>
                                </defs>
                            </svg>

                            {/* Header - Sabit, değişmiyor */}
                            <div className="flex items-stretch h-[76px] border-b-2 border-ink shrink-0">
                                {activeProvince && (
                                    <button
                                        onClick={handleBackToTurkey}
                                        disabled={isExitingDistricts}
                                        className={cn('flex items-center gap-2 px-[22px] font-bold text-[15px] bg-white border-r-2 border-ink hover:bg-paper-2 disabled:opacity-50 disabled:cursor-not-allowed', FOCUS)}
                                    >
                                        {isExitingDistricts ? (
                                            <>
                                                <motion.span
                                                    aria-hidden="true"
                                                    animate={{ rotate: 360 }}
                                                    transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
                                                >
                                                    ◐
                                                </motion.span>
                                                Çıkılıyor...
                                            </>
                                        ) : (
                                            <><ChevronLeft className="size-4" strokeWidth={2.4} aria-hidden="true" />Türkiye&apos;ye Dön</>
                                        )}
                                    </button>
                                )}
                                <div className="flex items-center gap-4 px-6 flex-1 min-w-0">
                                    <h2 id="city-modal-title" className="text-[28px] font-extrabold tracking-tight">
                                        {activeProvince ? 'İlçe Seçimi' : 'Şehir Seçimi'}
                                        {activeProvince && <span className="font-normal text-ink-2"> · {activeProvince}</span>}
                                    </h2>
                                    <span className="px-2.5 bg-konut border-[1.5px] border-ink font-bold text-sm">
                                        {tempSelectedCities.length} şehir{totalDistrictsSelected > 0 && `, ${totalDistrictsSelected} ilçe`}
                                    </span>
                                </div>
                                <button onClick={handleCancel} aria-label="Kapat" className={cn('w-[76px] flex items-center justify-center border-l-2 border-ink hover:bg-paper-2', FOCUS)}>
                                    <X className="size-5" strokeWidth={2.4} aria-hidden="true" />
                                </button>
                            </div>

                            {/* Quick Select - Only show when not in district view */}
                            {!activeProvince && (
                                <div className="flex flex-wrap items-center gap-2 px-7 py-3.5 border-b border-ink shrink-0">
                                    <button onClick={handleSelectAll} className={cn('px-3 py-1.5 bg-ink text-white border-2 border-ink text-sm font-bold', FOCUS)}>
                                        Tümünü Seç
                                    </button>
                                    <button onClick={handleClearAll} className={cn('px-3 py-1.5 bg-white text-ink border-2 border-ink text-sm font-bold hover:bg-paper-2', FOCUS)}>
                                        Temizle
                                    </button>
                                    <span aria-hidden="true" className="w-0.5 h-7 bg-ink mx-2" />
                                    {Object.keys(REGIONS).map(region => {
                                        const full = isRegionFullySelected(region);
                                        const partial = isRegionPartiallySelected(region);
                                        return (
                                            <button
                                                key={region}
                                                onClick={() => handleRegionSelect(region)}
                                                aria-pressed={full ? true : partial ? 'mixed' : false}
                                                className={cn('flex items-center gap-2 px-3 py-1.5 bg-white text-ink border-2 border-ink text-sm font-medium hover:bg-paper-2', FOCUS)}
                                            >
                                                <span
                                                    aria-hidden="true"
                                                    className={cn('size-3 border-[1.5px] border-ink', full ? 'bg-konut' : 'bg-white')}
                                                    style={partial ? { background: HATCH_SM } : undefined}
                                                />
                                                {region}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            {/* Map Container - Tek alan, içerik animasyonla değişiyor */}
                            <div className="flex-1 relative overflow-hidden">
                                <AnimatePresence mode="wait">
                                    {!activeProvince ? (
                                        // TÜRKIYE HARITASI
                                        <motion.div
                                            key="turkey"
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            exit={{ opacity: 0 }}
                                            transition={{ duration: 0.3 }}
                                            className="absolute inset-0 grid grid-cols-[minmax(0,1fr)_230px]"
                                        >
                                            <div
                                                className="flex items-center justify-center p-7 border-r-2 border-ink overflow-hidden"
                                                style={{ background: HATCH_RULE }}
                                                onMouseMove={(e) => {
                                                    if (cityTooltipRef.current) {
                                                        cityTooltipRef.current.style.transform = `translate3d(${e.clientX + 10}px, ${e.clientY + 10}px, 0)`;
                                                        cityTooltipRef.current.style.opacity = '1';
                                                    }
                                                }}
                                                onMouseLeave={() => {
                                                    setHoveredCity(null);
                                                    if (cityTooltipRef.current) {
                                                        cityTooltipRef.current.style.opacity = '0';
                                                    }
                                                }}
                                            >
                                                {/* Kütüphane fill'i inline yazdığı için seçili iller !important ile boyanır */}
                                                <style>{`
                                                    #svg-turkiye-haritasi path { stroke: var(--color-ink); stroke-width: 0.6px; vector-effect: non-scaling-stroke; }
                                                    #svg-turkiye-haritasi g:hover > path { stroke-width: 2px; fill: var(--color-paper-2) !important; }
                                                    #svg-turkiye-haritasi g[data-sel="full"] path { fill: var(--color-konut) !important; }
                                                    #svg-turkiye-haritasi g[data-sel="partial"] path { fill: url(#imar-partial) !important; }
                                                `}</style>
                                                <div className="w-full max-w-4xl cursor-pointer">
                                                    <TurkeyMap
                                                        hoverable
                                                        customStyle={{ idleColor: '#FFFFFF', hoverColor: '#FFFFFF' }}
                                                        onClick={handleCityClick}
                                                        showTooltip={false}
                                                        onHover={(cityData: { name: string }) => {
                                                            const turkishName = CITY_NAMES[cityData.name] || cityData.name;
                                                            setHoveredCity(turkishName);
                                                        }}
                                                        cityWrapper={cityWrapper}
                                                    />
                                                </div>

                                                {/* City Tooltip */}
                                                <div
                                                    ref={cityTooltipRef}
                                                    className="fixed top-0 left-0 pointer-events-none z-50 px-2.5 py-1.5 bg-ink text-white transition-opacity duration-75"
                                                    style={{ opacity: hoveredCity ? 1 : 0, willChange: 'transform' }}
                                                >
                                                    <div className="text-[13px] font-bold whitespace-nowrap">{hoveredCity}</div>
                                                    {hoveredCity && districtIndex?.[hoveredCity] && (
                                                        <div className="text-[11px] font-medium text-konut whitespace-nowrap">tıkla: ilçeleri aç</div>
                                                    )}
                                                </div>
                                            </div>

                                            <aside aria-labelledby="city-legend-title" className="p-5 flex flex-col gap-2.5 overflow-y-auto">
                                                <h3 id="city-legend-title" className="text-sm font-bold mb-1">Lejant</h3>
                                                <div className="flex items-center gap-2.5 text-[13px]"><span aria-hidden="true" className="w-[30px] h-[18px] shrink-0 bg-konut border-[1.5px] border-ink" />Tüm il seçili</div>
                                                <div className="flex items-center gap-2.5 text-[13px]"><span aria-hidden="true" className="w-[30px] h-[18px] shrink-0 border-[1.5px] border-ink" style={{ background: HATCH_LG }} />Bazı ilçeler seçili</div>
                                                <div className="flex items-center gap-2.5 text-[13px]"><span aria-hidden="true" className="w-[30px] h-[18px] shrink-0 bg-white border-[1.5px] border-ink" />Seçilmedi</div>
                                                <div className="flex items-center gap-2.5 text-[13px]"><span aria-hidden="true" className="w-[30px] h-[18px] shrink-0 bg-paper-2 border-2 border-ink" />İmleç üzerinde</div>
                                                <hr className="border-0 border-t border-rule my-2.5" />
                                                <p className="text-[13px] text-ink-2">Bir ile tıklayınca ilçeleri açılır.</p>
                                                <p className="text-[13px] text-ink-2">Hiç il seçmezsen 81 ilin tümü taranır.</p>
                                                {tempSelectedCities.length > 0 && (
                                                    <>
                                                        <hr className="border-0 border-t border-rule my-2.5" />
                                                        <h3 className="text-sm font-bold mb-1">Seçilenler</h3>
                                                        <ul className="flex flex-wrap gap-1.5">
                                                            {tempSelectedCities.map(city => {
                                                                const n = tempSelectedDistricts[city]?.length || 0;
                                                                return <li key={city} className="border border-ink px-2 py-px text-[13px]">{city}{n > 0 && ` · ${n} ilçe`}</li>;
                                                            })}
                                                        </ul>
                                                    </>
                                                )}
                                            </aside>
                                        </motion.div>
                                    ) : (
                                        // İLÇE HARITASI
                                        <motion.div
                                            key="district"
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            exit={{ opacity: 0 }}
                                            transition={{ duration: 0.3 }}
                                            className="absolute inset-0 grid grid-cols-[minmax(0,1fr)_320px]"
                                        >
                                            {/* Harita */}
                                            <div className="flex items-center justify-center p-7 border-r-2 border-ink min-h-0" style={{ background: HATCH_RULE }}>
                                                {loadingDistricts ? (
                                                    <div className="text-center bg-white px-4 py-3" role="status">
                                                        <h3 className="text-xl font-extrabold mb-1">{activeProvince}</h3>
                                                        <p className="text-ink-2 text-sm animate-pulse">
                                                            {districtIndex?.[activeProvince]?.count || '...'} ilçe yükleniyor
                                                        </p>
                                                    </div>
                                                ) : districtPaths.length > 0 && bounds ? (
                                                    <div className="relative w-full h-full flex items-center justify-center">
                                                        <svg
                                                            viewBox={`0 0 ${bounds.width} ${bounds.height}`}
                                                            className="w-full h-full max-h-[60vh]"
                                                            preserveAspectRatio="xMidYMid meet"
                                                            onMouseMove={(e) => {
                                                                if (districtTooltipRef.current) {
                                                                    const rect = e.currentTarget.getBoundingClientRect();
                                                                    districtTooltipRef.current.style.transform = `translate3d(${e.clientX - rect.left + 10}px, ${e.clientY - rect.top + 10}px, 0)`;
                                                                    districtTooltipRef.current.style.opacity = '1';
                                                                }
                                                            }}
                                                            onMouseLeave={() => {
                                                                setHoveredDistrict(null);
                                                                if (districtTooltipRef.current) {
                                                                    districtTooltipRef.current.style.opacity = '0';
                                                                }
                                                            }}
                                                        >
                                                            <g transform={`scale(${zoomLevel})`} style={{ transformOrigin: 'center' }}>
                                                                {districtPaths.map(({ name, d }, idx) => {
                                                                    const isSelected = currentProvinceDistrictSet.has(name);
                                                                    const isHovered = hoveredDistrict === name;
                                                                    const totalFeatures = districtPaths.length;
                                                                    // Çıkışta ters sırada kaybolsun (sondan başa)
                                                                    const exitDelay = (totalFeatures - idx - 1) * 0.015;
                                                                    return (
                                                                        <motion.path
                                                                            key={name}
                                                                            d={d}
                                                                            initial={{ opacity: 0, scale: 0.8 }}
                                                                            animate={isExitingDistricts
                                                                                ? { opacity: 0, scale: 0.5, y: -20 }
                                                                                : { opacity: 1, scale: 1, y: 0 }
                                                                            }
                                                                            transition={isExitingDistricts
                                                                                ? { delay: exitDelay, duration: 0.2 }
                                                                                : { delay: idx * 0.015 }
                                                                            }
                                                                            fill={isSelected ? 'var(--color-konut)' : '#FFFFFF'}
                                                                            stroke="var(--color-ink)"
                                                                            strokeWidth={(isHovered ? 3.5 : 1) / zoomLevel}
                                                                             className={isExitingDistricts ? 'cursor-not-allowed' : 'cursor-pointer'}
                                                                            onClick={() => !isExitingDistricts && handleDistrictToggle(name)}
                                                                            onMouseEnter={() => !isExitingDistricts && setHoveredDistrict(name)}
                                                                            onMouseLeave={() => setHoveredDistrict(null)}
                                                                        />
                                                                    );
                                                                })}
                                                            </g>
                                                        </svg>

                                                        {/* Tooltip - İmleç bitişik */}
                                                        <div
                                                            ref={districtTooltipRef}
                                                            className="absolute top-0 left-0 pointer-events-none z-50 px-2.5 py-1.5 bg-ink text-white transition-opacity duration-75"
                                                            style={{ opacity: hoveredDistrict ? 1 : 0, willChange: 'transform' }}
                                                        >
                                                            <span className="text-[13px] font-bold whitespace-nowrap">
                                                                {hoveredDistrict}
                                                            </span>
                                                        </div>

                                                        {/* Zoom Controls */}
                                                        <div className="absolute top-0 right-0 flex flex-row bg-white border-2 border-ink">
                                                            <button
                                                                onClick={handleZoomOut}
                                                                disabled={zoomLevel <= 0.5}
                                                                className={cn('w-8 h-8 flex items-center justify-center hover:bg-paper-2 font-bold disabled:opacity-40 disabled:cursor-not-allowed', FOCUS)}
                                                                title="Uzaklaştır"
                                                                aria-label="Uzaklaştır"
                                                            >
                                                                −
                                                            </button>
                                                            <button
                                                                onClick={handleZoomReset}
                                                                className={cn('w-8 h-8 flex items-center justify-center border-x-2 border-ink hover:bg-paper-2 text-xs font-bold', FOCUS)}
                                                                title="Sıfırla"
                                                                aria-label="Sıfırla"
                                                            >
                                                                1:1
                                                            </button>
                                                            <button
                                                                onClick={handleZoomIn}
                                                                disabled={zoomLevel >= 3}
                                                                className={cn('w-8 h-8 flex items-center justify-center hover:bg-paper-2 font-bold disabled:opacity-40 disabled:cursor-not-allowed', FOCUS)}
                                                                title="Yakınlaştır"
                                                                aria-label="Yakınlaştır"
                                                            >
                                                                +
                                                            </button>
                                                        </div>
                                                    </div>
                                                ) : null}
                                            </div>

                                            {/* İlçe Listesi */}
                                            <div className="flex flex-col min-h-0">
                                                <div className="flex items-center gap-2 px-[18px] py-3.5 border-b border-ink shrink-0">
                                                    <h3 className="flex-1 text-[15px] font-bold">İlçeler ({districtList.length})</h3>
                                                    <button onClick={handleSelectAllDistricts} className={cn('text-[13px] font-bold px-2.5 py-1 bg-ink text-white border-2 border-ink', FOCUS)}>Tümü</button>
                                                    <button onClick={handleDeselectAllDistricts} className={cn('text-[13px] font-bold px-2.5 py-1 bg-white text-ink border-2 border-ink hover:bg-paper-2', FOCUS)}>Temizle</button>
                                                </div>
                                                <div className="flex-1 overflow-y-auto py-1.5">
                                                    {districtList.map(district => (
                                                        <label key={district} className={cn("flex items-center gap-3 px-[18px] py-[7px] cursor-pointer", currentProvinceDistrictSet.has(district) ? 'bg-highlight font-bold' : 'hover:bg-paper-2')}>
                                                            <input type="checkbox" checked={currentProvinceDistrictSet.has(district)} onChange={() => handleDistrictToggle(district)} className={cn('accent-ink size-[18px] m-0', FOCUS)} />
                                                            <span className="text-sm truncate">{district}</span>
                                                        </label>
                                                    ))}
                                                </div>
                                            </div>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>

                            {/* Footer */}
                            <div className="flex items-stretch h-[72px] border-t-2 border-ink shrink-0">
                                <p className="flex-1 flex items-center px-7 font-bold">
                                    {activeProvince && currentProvinceDistricts.length > 0 && `${currentProvinceDistricts.length} ilçe seçili`}
                                </p>
                                <button onClick={handleCancel} className={cn('w-40 bg-white text-ink border-l-2 border-ink text-[17px] font-bold hover:bg-paper-2', FOCUS)}>İptal</button>
                                <button onClick={handleConfirm} className={cn('w-60 bg-ink text-white text-[17px] font-bold hover:bg-[#33332F]', FOCUS)}>Seçimi Onayla</button>
                            </div>
                        </div>
                    </motion.div>
                </>
            )}
        </AnimatePresence>,
        document.body
    );
}
