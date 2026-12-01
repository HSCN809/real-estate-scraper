'use client';

import React, { useMemo } from 'react';
import { BarChart3 } from 'lucide-react';
import { colorOf } from '@/lib/categoryColor';
import type { ResultsChartsProps } from './ResultsCharts';

const HATCH = 'repeating-linear-gradient(-45deg, var(--color-konut) 0 8px, #fff 8px 11px)';

const categoryId = (label: string) => label.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const fmtCount = (n: number) => n.toLocaleString('tr-TR');
const formatPrice = (price: number) => {
    if (price >= 1000000) return (price / 1000000).toFixed(1) + 'M';
    if (price >= 1000) return (price / 1000).toFixed(0) + 'K';
    return price.toFixed(0);
};

const platformFill = (name: string) => {
    const n = name.toLowerCase();
    if (n.includes('emlakjet')) return 'var(--color-ink)';
    if (n.includes('hepsi')) return '#fff';
    return 'var(--color-paper-2)';
};

interface Row { name: string; value: number; label: string; fill?: string }

function Card({ title, sub, className = '', children }: {
    title: string;
    sub?: string;
    className?: string;
    children: React.ReactNode;
}) {
    return (
        <section className={`border-2 border-ink min-w-0 ${className}`}>
            <div className="flex flex-wrap items-baseline gap-x-3 px-5 py-3 border-b-2 border-ink">
                <h2 className="text-base font-bold">
                    {title}
                    {sub && <span className="font-normal text-ink-2"> · {sub}</span>}
                </h2>
            </div>
            <div className="px-5 py-[18px]">{children}</div>
        </section>
    );
}

// Değerler görünür metin satırı olduğu için çubuklar ayrıca etiketlenmez.
function HBars({ rows }: { rows: Row[] }) {
    const max = Math.max(...rows.map((r) => r.value), 1);
    return (
        <div>
            {rows.map((r) => (
                <div key={r.name} className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-center gap-2.5 py-[5px] text-sm">
                    <span className="font-medium truncate" title={r.name}>{r.name}</span>
                    <span className="h-[18px] border-l-2 border-ink">
                        <span
                            className="block h-full border-[1.5px] border-l-0 border-ink box-border bg-konut"
                            style={{ width: `${(r.value / max) * 100}%`, ...(r.fill ? { background: r.fill } : {}) }}
                        />
                    </span>
                    <span className="text-right font-bold">{r.label}</span>
                </div>
            ))}
        </div>
    );
}

// Çubuk dekoratif; veriyi alttaki lejant listesi taşır.
function StackedBar({ items }: { items: { name: string; value: number; fill: string }[] }) {
    const total = items.reduce((s, i) => s + i.value, 0);
    return (
        <>
            <div className="flex h-10 border-2 border-ink" aria-hidden="true">
                {items.filter((i) => i.value > 0).map((i, idx) => (
                    <span
                        key={i.name}
                        className={idx > 0 ? 'border-l-2 border-ink' : ''}
                        style={{ width: `${(i.value / total) * 100}%`, background: i.fill }}
                    />
                ))}
            </div>
            <ul className="mt-3.5 m-0 p-0 list-none">
                {items.map((i) => (
                    <li key={i.name} className="flex items-center gap-2.5 py-[7px] border-b border-rule text-sm">
                        <span aria-hidden="true" className="w-3.5 h-3.5 shrink-0 border-[1.5px] border-ink" style={{ background: i.fill }} />
                        <span className="flex-1 min-w-0 font-medium truncate">{i.name}</span>
                        <b>{fmtCount(i.value)}</b>
                        <span className="w-11 text-right text-ink-2">%{total ? Math.round((i.value / total) * 100) : 0}</span>
                    </li>
                ))}
            </ul>
        </>
    );
}

export default function ResultsChartsInner({ overview, priceData, categoryFilter, listingTypeFilter }: ResultsChartsProps) {
    const showPriceCharts = categoryFilter !== 'all' && listingTypeFilter !== 'all';

    const { cityRows, platformItems, listingItems, categoryItems } = useMemo(() => ({
        cityRows: overview.cities.slice(0, 10).map(({ city, count }) => ({ name: city, value: count, label: fmtCount(count) })),
        platformItems: Object.entries(overview.platforms).map(([name, value]) => ({ name, value, fill: platformFill(name) })),
        listingItems: Object.entries(overview.listing_types).map(([name, value]) => ({
            name,
            value,
            fill: categoryId(name).includes('kira') ? HATCH : 'var(--color-konut)',
        })),
        categoryItems: Object.entries(overview.categories).map(([name, value]) => ({ name, value, fill: colorOf(categoryId(name)) })),
    }), [overview]);

    const { cityPriceRows, bins, platformPriceRows } = useMemo(() => {
        const money = (v: number) => '₺' + formatPrice(Math.round(v));
        return {
            cityPriceRows: (priceData?.cities ?? []).map(({ city, avg_price }) => ({ name: city, value: avg_price, label: money(avg_price) })),
            bins: priceData?.histogram ?? [],
            platformPriceRows: (priceData?.platforms ?? []).map(({ platform, avg_price }) => ({
                name: platform,
                value: avg_price,
                label: money(avg_price),
                fill: platformFill(platform),
            })),
        };
    }, [priceData]);

    if (overview.cities.length === 0) {
        return (
            <div className="text-center py-20 text-ink-2 font-imar">
                <BarChart3 className="w-16 h-16 mx-auto mb-4 opacity-50" aria-hidden="true" />
                <p>Grafik oluşturmak için veri bulunamadı</p>
            </div>
        );
    }

    const maxBin = Math.max(...bins.map((b) => b.count), 1);

    return (
        <div className="font-imar tabular-nums text-ink grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card title="Şehir bazlı ilan dağılımı" sub="ilk 10">
                <HBars rows={cityRows} />
            </Card>

            <div className="flex flex-col gap-6 min-w-0">
                <Card title="Platform karşılaştırması">
                    <StackedBar items={platformItems} />
                </Card>
                <Card title="Satılık ve kiralık">
                    <StackedBar items={listingItems} />
                </Card>
            </div>

            <Card title="Kategori dağılımı" className="lg:col-span-2">
                <StackedBar items={categoryItems} />
            </Card>

            {showPriceCharts ? (
                <>
                    <div className="lg:col-span-2 border-b-2 border-ink pb-2">
                        <h2 className="text-[22px] font-extrabold leading-tight">Fiyat grafikleri</h2>
                    </div>

                    <Card title="Şehir bazlı ortalama fiyat" className="lg:col-span-2">
                        <HBars rows={cityPriceRows} />
                    </Card>

                    <Card title="Fiyat aralığı dağılımı">
                        <div className="flex items-end gap-1 h-[200px] border-b-2 border-l-2 border-ink px-1">
                            {bins.map((b) => (
                                <div
                                    key={`${b.min}-${b.max}`}
                                    className={`flex-1 min-w-0 border-[1.5px] border-b-0 border-ink ${b.count === maxBin ? 'bg-ink' : 'bg-konut'}`}
                                    style={{ height: `${(b.count / maxBin) * 100}%` }}
                                    title={`₺${formatPrice(b.min)} - ₺${formatPrice(b.max)}: ${fmtCount(b.count)}`}
                                >
                                    <span className="sr-only">₺{formatPrice(b.min)} - ₺{formatPrice(b.max)}: {fmtCount(b.count)} ilan</span>
                                </div>
                            ))}
                        </div>
                        {bins.length > 0 && (
                            <div className="flex justify-between mt-2 text-xs font-bold text-ink-2">
                                <span>₺{formatPrice(bins[0].min)}</span>
                                <span>₺{formatPrice(bins[bins.length - 1].max)}</span>
                            </div>
                        )}
                    </Card>

                    <Card title="Platform fiyat karşılaştırması" sub="ortalama">
                        <HBars rows={platformPriceRows} />
                    </Card>
                </>
            ) : (
                <p className="lg:col-span-2 m-0 border-2 border-ink px-5 py-4 text-sm text-center">
                    Fiyat grafikleri için <b>Kategori</b> ve <b>İlan Tipi</b> filtresi seçin
                </p>
            )}
        </div>
    );
}
