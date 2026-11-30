'use client';

import React, { useMemo } from 'react';
import { ArtCard } from '@/components/ui/ArtCard';
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    BarElement,
    Title,
    Tooltip,
    Legend,
    ArcElement,
} from 'chart.js';
import { Bar, Doughnut, Pie } from 'react-chartjs-2';
import type { ResultsChartsProps } from './ResultsCharts';
import { BarChart3, PieChart, TrendingUp, Building2, MapPin, DollarSign, Layers } from 'lucide-react';

// Chart.js bileşenlerini kaydet
ChartJS.register(
    CategoryScale,
    LinearScale,
    BarElement,
    Title,
    Tooltip,
    Legend,
    ArcElement
);

// Grafik renkleri
const COLORS = {
    blue: 'rgba(59, 130, 246, 0.8)',
    blueBg: 'rgba(59, 130, 246, 0.2)',
    emerald: 'rgba(16, 185, 129, 0.8)',
    emeraldBg: 'rgba(16, 185, 129, 0.2)',
    purple: 'rgba(139, 92, 246, 0.8)',
    purpleBg: 'rgba(139, 92, 246, 0.2)',
    amber: 'rgba(245, 158, 11, 0.8)',
    amberBg: 'rgba(245, 158, 11, 0.2)',
    pink: 'rgba(236, 72, 153, 0.8)',
    pinkBg: 'rgba(236, 72, 153, 0.2)',
    cyan: 'rgba(6, 182, 212, 0.8)',
    cyanBg: 'rgba(6, 182, 212, 0.2)',
    orange: 'rgba(249, 115, 22, 0.8)',
    orangeBg: 'rgba(249, 115, 22, 0.2)',
    slate: 'rgba(100, 116, 139, 0.8)',
    slateBg: 'rgba(100, 116, 139, 0.2)',
};

const CHART_PALETTE = [
    COLORS.blue, COLORS.emerald, COLORS.purple, COLORS.amber,
    COLORS.pink, COLORS.cyan, COLORS.orange, COLORS.slate,
    'rgba(34, 197, 94, 0.8)', 'rgba(239, 68, 68, 0.8)'
];

// Ortak grafik seçenekleri
const commonOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
        legend: {
            labels: {
                color: '#94a3b8',
                font: { size: 12 }
            }
        },
        tooltip: {
            backgroundColor: 'rgba(15, 23, 42, 0.9)',
            titleColor: '#f1f5f9',
            bodyColor: '#cbd5e1',
            borderColor: 'rgba(100, 116, 139, 0.3)',
            borderWidth: 1,
        }
    },
    scales: {
        x: {
            ticks: { color: '#64748b' },
            grid: { color: 'rgba(100, 116, 139, 0.1)' }
        },
        y: {
            ticks: { color: '#64748b' },
            grid: { color: 'rgba(100, 116, 139, 0.1)' }
        }
    }
};


function ChartCard({ title, icon: Icon, children, className = '' }: {
    title: string;
    icon: React.ElementType;
    children: React.ReactNode;
    className?: string;
}) {
    return (
        <ArtCard glowColor="blue" className={`h-[360px] flex flex-col ${className}`}>
            <div className="flex items-center gap-3 mb-4">
                <div className="p-2 bg-blue-500/20 rounded-lg">
                    <Icon className="w-5 h-5 text-blue-400" aria-hidden="true" />
                </div>
                <h3 className="text-lg font-bold text-white">{title}</h3>
            </div>
            <div className="flex-1 min-h-0">
                {children}
            </div>
        </ArtCard>
    );
}

export default function ResultsChartsInner({ overview, priceData, categoryFilter, listingTypeFilter }: ResultsChartsProps) {
    const showPriceCharts = categoryFilter !== 'all' && listingTypeFilter !== 'all';

    const { cityDistributionData, platformData, listingTypeData, categoryData } = useMemo(() => {
        const topCities = overview.cities.slice(0, 10);
        return {
            cityDistributionData: {
                labels: topCities.map(({ city }) => city),
                datasets: [{
                    label: 'İlan Sayısı',
                    data: topCities.map(({ count }) => count),
                    backgroundColor: CHART_PALETTE,
                    borderColor: CHART_PALETTE.map(c => c.replace('0.8', '1')),
                    borderWidth: 1,
                }],
            },
            platformData: {
                labels: Object.keys(overview.platforms),
                datasets: [{
                    data: Object.values(overview.platforms),
                    backgroundColor: [COLORS.purple, COLORS.blue, COLORS.emerald],
                    borderColor: ['rgba(139, 92, 246, 1)', 'rgba(59, 130, 246, 1)', 'rgba(16, 185, 129, 1)'],
                    borderWidth: 2,
                }],
            },
            listingTypeData: {
                labels: Object.keys(overview.listing_types),
                datasets: [{
                    data: Object.values(overview.listing_types),
                    backgroundColor: [COLORS.amber, COLORS.orange, COLORS.slate],
                    borderColor: ['rgba(245, 158, 11, 1)', 'rgba(249, 115, 22, 1)', 'rgba(100, 116, 139, 1)'],
                    borderWidth: 2,
                }],
            },
            categoryData: {
                labels: Object.keys(overview.categories),
                datasets: [{
                    data: Object.values(overview.categories),
                    backgroundColor: [COLORS.emerald, COLORS.cyan, COLORS.purple, COLORS.pink],
                    borderColor: ['rgba(16, 185, 129, 1)', 'rgba(6, 182, 212, 1)', 'rgba(139, 92, 246, 1)', 'rgba(236, 72, 153, 1)'],
                    borderWidth: 2,
                }],
            },
        };
    }, [overview]);

    const { cityPriceData, priceHistogramData, platformPriceData } = useMemo(() => {
        const cities = priceData?.cities ?? [];
        const bins = priceData?.histogram ?? [];
        const platforms = priceData?.platforms ?? [];
        const formatPrice = (price: number) => {
            if (price >= 1000000) return (price / 1000000).toFixed(1) + 'M';
            if (price >= 1000) return (price / 1000).toFixed(0) + 'K';
            return price.toFixed(0);
        };
        return {
            cityPriceData: {
                labels: cities.map(({ city }) => city),
                datasets: [{
                    label: 'Ortalama Fiyat (₺)',
                    data: cities.map(({ avg_price }) => Math.round(avg_price)),
                    backgroundColor: COLORS.emeraldBg,
                    borderColor: COLORS.emerald,
                    borderWidth: 2,
                }],
            },
            priceHistogramData: {
                labels: bins.map(({ min, max }) => formatPrice(min) + ' - ' + formatPrice(max)),
                datasets: [{
                    label: 'İlan Sayısı',
                    data: bins.map(({ count }) => count),
                    backgroundColor: COLORS.purpleBg,
                    borderColor: COLORS.purple,
                    borderWidth: 2,
                }],
            },
            platformPriceData: {
                labels: platforms.map(({ platform }) => platform),
                datasets: [{
                    label: 'Ortalama Fiyat (₺)',
                    data: platforms.map(({ avg_price }) => Math.round(avg_price)),
                    backgroundColor: [COLORS.purple, COLORS.blue, COLORS.emerald],
                    borderColor: ['rgba(139, 92, 246, 1)', 'rgba(59, 130, 246, 1)', 'rgba(16, 185, 129, 1)'],
                    borderWidth: 2,
                }],
            },
        };
    }, [priceData]);

    // Pasta grafik seçenekleri
    const pieOptions = {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: {
                position: 'bottom' as const,
                labels: {
                    color: '#94a3b8',
                    font: { size: 11 },
                    padding: 15,
                }
            },
            tooltip: commonOptions.plugins.tooltip
        }
    };

    // Yatay çubuk grafik seçenekleri
    const horizontalBarOptions = {
        ...commonOptions,
        indexAxis: 'y' as const,
        plugins: {
            ...commonOptions.plugins,
            legend: { display: false }
        }
    };

    if (overview.cities.length === 0) {
        return (
            <div className="text-center py-20 text-gray-400">
                <BarChart3 className="w-16 h-16 mx-auto mb-4 opacity-50" />
                <p>Grafik oluşturmak için veri bulunamadı</p>
            </div>
        );
    }

    const barOptions = {
        ...commonOptions,
        plugins: { ...commonOptions.plugins, legend: { display: false } }
    };

    return (
        <div className="grid gap-6 lg:grid-cols-2">
            <ChartCard title="Şehir Bazlı İlan Dağılımı" icon={MapPin}>
                <Bar data={cityDistributionData} options={horizontalBarOptions} />
            </ChartCard>

            <ChartCard title="Platform Karşılaştırması" icon={Building2}>
                <Doughnut data={platformData} options={pieOptions} />
            </ChartCard>

            <ChartCard title="Satılık vs Kiralık" icon={Layers}>
                <Pie data={listingTypeData} options={pieOptions} />
            </ChartCard>

            <ChartCard title="Kategori Dağılımı" icon={PieChart}>
                <Doughnut data={categoryData} options={pieOptions} />
            </ChartCard>

            {showPriceCharts ? (
                <>
                    <ChartCard title="Şehir Bazlı Ortalama Fiyat" icon={DollarSign} className="lg:col-span-2">
                        <Bar data={cityPriceData} options={horizontalBarOptions} />
                    </ChartCard>

                    <ChartCard title="Fiyat Aralığı Dağılımı" icon={BarChart3}>
                        <Bar data={priceHistogramData} options={barOptions} />
                    </ChartCard>

                    <ChartCard title="Platform Fiyat Karşılaştırması" icon={TrendingUp}>
                        <Bar data={platformPriceData} options={barOptions} />
                    </ChartCard>
                </>
            ) : (
                <ArtCard glowColor="blue" className="lg:col-span-2 flex flex-col sm:flex-row items-center justify-center gap-3 py-6 text-center">
                    <DollarSign className="w-6 h-6 text-gray-500 shrink-0" aria-hidden="true" />
                    <p className="text-gray-400 text-sm">
                        Fiyat grafikleri için <span className="text-amber-400">Kategori</span> ve <span className="text-amber-400">İlan Tipi</span> filtresi seçin
                    </p>
                </ArtCard>
            )}
        </div>
    );
}
