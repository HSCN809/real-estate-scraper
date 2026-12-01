'use client';

import dynamic from 'next/dynamic';
import { Suspense } from 'react';
import type { ResultsOverview } from '@/types';

// Loading component
function MapLoadingSkeleton() {
    return (
        <div
            role="status"
            className="border-2 border-ink bg-white py-20 text-center font-imar text-sm text-ink-2"
        >
            Harita yükleniyor...
        </div>
    );
}

// Lazy load the heavy D3-geo component
const loadResultsMapInner = () => import('./ResultsMapInner');

export function preloadResultsMap(): void {
    void loadResultsMapInner();
}

const ResultsMapInner = dynamic(loadResultsMapInner, {
    loading: () => <MapLoadingSkeleton />,
    ssr: false
});

interface ResultsMapProps {
    results: ResultsOverview['cities'];
    platformFilter?: string;
    categoryFilter?: string;
    listingTypeFilter?: string;
    subtypeFilter?: string;
}

export function ResultsMap({
    results,
    platformFilter = 'all',
    categoryFilter = 'all',
    listingTypeFilter = 'all',
    subtypeFilter = 'all',
}: ResultsMapProps) {
    return (
        <Suspense fallback={<MapLoadingSkeleton />}>
            <ResultsMapInner
                results={results}
                platformFilter={platformFilter}
                categoryFilter={categoryFilter}
                listingTypeFilter={listingTypeFilter}
                subtypeFilter={subtypeFilter}
            />
        </Suspense>
    );
}
