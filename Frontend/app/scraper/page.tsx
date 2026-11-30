import { ScraperWorkbench } from '@/components/scraper/ScraperWorkbench';

export default async function ScraperPage({ searchParams }: { searchParams: Promise<{ platform?: string | string[] }> }) {
    const { platform } = await searchParams;
    return <ScraperWorkbench initialPlatform={platform === 'hepsiemlak' ? 'hepsiemlak' : 'emlakjet'} />;
}
