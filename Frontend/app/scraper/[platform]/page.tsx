import { redirect } from 'next/navigation';

// Eski platform adresleri tek sayfalık scraper'a yönlenir.
export default async function PlatformRedirect({ params }: { params: Promise<{ platform: string }> }) {
    const { platform } = await params;
    redirect(`/scraper?platform=${encodeURIComponent(platform)}`);
}
