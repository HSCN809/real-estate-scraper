'use client';

import dynamic from 'next/dynamic';
import { Suspense } from 'react';
import type { PriceSummary, ResultsOverview } from '@/types';

// Loading component
function ChartLoadingSpinner() {
    return (
        <div role="status" className="border-2 border-ink px-5 py-16 text-center font-imar text-sm text-ink-2">
            Grafikler yükleniyor...
        </div>
    );
}

// Lazy load the chart component
const loadResultsChartsInner = () => import('./ResultsChartsInner');

export function preloadResultsCharts(): void {
    void loadResultsChartsInner();
}

const ResultsChartsInner = dynamic(loadResultsChartsInner, {
    loading: () => <ChartLoadingSpinner />,
    ssr: false
});

export interface ResultsChartsProps {
    overview: ResultsOverview;
    priceData?: PriceSummary;
    categoryFilter: string;
    listingTypeFilter: string;
}

export function ResultsCharts({ overview, priceData, categoryFilter, listingTypeFilter }: ResultsChartsProps) {
    return (
        <Suspense fallback={<ChartLoadingSpinner />}>
            <ResultsChartsInner
                overview={overview}
                priceData={priceData}
                categoryFilter={categoryFilter}
                listingTypeFilter={listingTypeFilter}
            />
        </Suspense>
    );
}
