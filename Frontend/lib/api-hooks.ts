// React Query hooks for API calls
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
    getStats,
    getResults,
    getResultsFilters,
    getResultsOverview,
    getPriceSummary,
    getCategories,
    getSubtypes,
    getTaskStatus,
    getActiveTasks,
    startScrape,
    exportToExcel,
    type TaskStatus
} from './api';
import type { Platform, ResultsFacets, ResultsFilters, ResultsPageParams, ScrapeRequest } from '@/types';

// ==================== Statistics & Data Hooks ====================

export function useStats() {
    return useQuery({
        queryKey: ['stats'],
        queryFn: getStats,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
    });
}

export function useResults(params: ResultsPageParams = {}, enabled = true) {
    return useQuery({
        queryKey: ['results', 'page', params],
        queryFn: ({ signal }) => getResults(params, signal),
        enabled,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
    });
}

export function useResultsFilters(includeOverview: boolean) {
    const queryClient = useQueryClient();
    const bundled = includeOverview
        ? undefined
        : queryClient.getQueryState<ResultsFacets>(['results', 'filters', true]);
    // Both responses contain the same filter options. Keep their original fetch time.
    const reusable = bundled?.isInvalidated ? undefined : bundled;
    return useQuery({
        queryKey: ['results', 'filters', includeOverview],
        queryFn: ({ signal }) => getResultsFilters(signal, includeOverview),
        initialData: reusable?.data,
        initialDataUpdatedAt: reusable?.dataUpdatedAt,
        // Filtre değişince KPI'lar yeni yanıt gelene kadar 0'a düşmesin.
        placeholderData: keepPreviousData,
        staleTime: 30_000,
    });
}

export function useResultsOverview(filters: ResultsFilters = {}, enabled = true) {
    return useQuery({
        queryKey: ['results', 'overview', filters],
        queryFn: ({ signal }) => getResultsOverview(filters, signal),
        enabled,
        staleTime: 30_000,
    });
}

export function usePriceSummary(filters: ResultsFilters, enabled: boolean) {
    return useQuery({
        queryKey: ['results', 'prices', filters],
        queryFn: ({ signal }) => getPriceSummary(filters, signal),
        enabled,
        staleTime: 30_000,
    });
}

export function useCategories() {
    return useQuery({
        queryKey: ['categories'],
        queryFn: getCategories,
        staleTime: 60 * 60 * 1000, // 1 hour - categories rarely change
        refetchOnWindowFocus: false,
    });
}

export function useSubtypes(listingType: string, category: string, platform: string = 'hepsiemlak') {
    return useQuery({
        queryKey: ['subtypes', listingType, category, platform],
        queryFn: () => getSubtypes(listingType, category, platform),
        enabled: !!listingType && !!category,
        staleTime: 60 * 60 * 1000, // 1 hour
        refetchOnWindowFocus: false,
    });
}

// ==================== Scraping Task Hooks ====================

export function useTaskStatus(taskId: string | null) {
    return useQuery({
        queryKey: ['task-status', taskId],
        queryFn: () => getTaskStatus(taskId!),
        enabled: !!taskId,
        refetchInterval: (query) => {
            // Auto-poll while task is still active
            const taskData = query.state.data as TaskStatus | undefined;
            if (taskData?.status === 'queued' || taskData?.status === 'running') {
                return 2000;
            }
            return false;
        },
        staleTime: 1000, // 1 second cache
        refetchOnWindowFocus: false,
    });
}

export function useActiveTasks(enabled: boolean, poll: boolean) {
    return useQuery({
        queryKey: ['active-tasks'],
        queryFn: getActiveTasks,
        enabled,
        refetchInterval: (query) => {
            if (!poll) return false;
            return query.state.data?.active_tasks.length ? 10000 : 15000;
        },
        staleTime: 1000,
        refetchOnWindowFocus: poll,
    });
}

export function useScrapeMutation() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ platform, data }: { platform: Platform; data: ScrapeRequest }) => {
            const result = await startScrape(platform, data);
            return result;
        },
        onSuccess: () => {
            // Invalidate active tasks query when scraping starts
            queryClient.invalidateQueries({ queryKey: ['active-tasks'] });
        },
    });
}


export function useExportToExcelMutation() {
    return useMutation({
        mutationFn: exportToExcel,
    });
}

// ==================== Utility Hooks ====================

export function useInvalidateActiveTasks() {
    const queryClient = useQueryClient();

    return () => {
        queryClient.invalidateQueries({ queryKey: ['active-tasks'] });
    };
}

export function useInvalidateResults() {
    const queryClient = useQueryClient();

    return () => {
        queryClient.invalidateQueries({ queryKey: ['results'] });
        queryClient.invalidateQueries({ queryKey: ['stats'] });
    };
}
