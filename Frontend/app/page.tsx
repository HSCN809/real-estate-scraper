'use client';

import CountUp from '@/components/ui/CountUp';
import { motion, useReducedMotion } from 'motion/react';
import Link from 'next/link';
import { useState, useMemo } from 'react';
import type { ResultsOverview } from '@/types';
import { useAuth } from '@/contexts/AuthContext';
import { useScraping } from '@/contexts/ScrapingContext';
import { useResults, useResultsOverview, useStats } from '@/lib/api-hooks';
import { colorOf } from '@/lib/categoryColor';
import {
  formatTimeAgo,
  getIstanbulHour,
  istanbulDayStart,
  formatIstanbulDate,
} from '@/lib/datetime';

const PLATFORM_NAME: Record<string, string> = { emlakjet: 'EmlakJet', hepsiemlak: 'HepsiEmlak' };

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';
const panelHead = 'flex items-baseline justify-between gap-3 px-5 py-3.5 border-b-2 border-ink';
const kpiLabel = 'text-xs font-bold tracking-[0.04em] uppercase text-ink-2';

// Sonuç kayıtlarında kategori etiket olarak gelir ("İşyeri"); renk tablosu ASCII id bekler.
const categoryId = (label: string) => label.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function getGreeting(): string {
  const hour = getIstanbulHour();
  if (hour < 6) return 'İyi Geceler';
  if (hour < 12) return 'Günaydın';
  if (hour < 18) return 'İyi Günler';
  return 'İyi Akşamlar';
}


interface ChartDay { label: string; count: number; }

function getChartData(history: ResultsOverview['history']): ChartDay[] {
  const counts = new Map(history.map(({ date, count }) => [date, count]));
  const todayStart = istanbulDayStart(new Date());
  const days: ChartDay[] = [];

  for (let i = 6; i >= 0; i--) {
    const dayStart = new Date(todayStart.getTime() - i * 24 * 60 * 60 * 1000);
    const dayLabel = dayStart.toLocaleDateString('tr-TR', {
      weekday: 'short',
      timeZone: 'Europe/Istanbul',
    });
    const dayCount = counts.get(formatIstanbulDate(dayStart)) ?? 0;

    days.push({ label: dayLabel, count: dayCount });
  }

  return days;
}

export default function Dashboard() {
  const { user } = useAuth();
  const RECENT_ROW_HEIGHT = 64;
  const RECENT_VIEWPORT_HEIGHT = 320;
  const RECENT_OVERSCAN = 4;

  const stats = useStats().data ?? {
    total_scrapes: 0, total_listings: 0, this_week: 0, this_month: 0, last_scrape: '-',
  };
  const results = useResults({ limit: 50 }).data?.items ?? [];
  const overview = useResultsOverview().data;
  const [recentScrollTop, setRecentScrollTop] = useState(0);
  const { activeTasks, startTracking, showPanel } = useScraping();
  const reduceMotion = useReducedMotion();

  const chartData = useMemo(() => getChartData(overview?.history ?? []), [overview]);
  const maxChart = useMemo(() => Math.max(...chartData.map((d) => d.count), 1), [chartData]);
  const recentTotalHeight = results.length * RECENT_ROW_HEIGHT;
  const scrollOffset = Math.min(recentScrollTop, Math.max(0, recentTotalHeight - RECENT_VIEWPORT_HEIGHT));
  const recentStartIndex = Math.max(0, Math.floor(scrollOffset / RECENT_ROW_HEIGHT) - RECENT_OVERSCAN);
  const recentEndIndex = Math.min(
    results.length,
    Math.ceil((scrollOffset + RECENT_VIEWPORT_HEIGHT) / RECENT_ROW_HEIGHT) + RECENT_OVERSCAN
  );
  const visibleRecentResults = results.slice(recentStartIndex, recentEndIndex);

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-white text-ink font-imar tabular-nums">
      <div className="max-w-[1280px] mx-auto px-5 sm:px-10 pt-10 pb-14 flex flex-col gap-8">
        <section className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="text-[32px] sm:text-[44px] font-extrabold leading-[1.05] tracking-[-0.02em]">
              {user ? `${getGreeting()} ${user.username}` : getGreeting()}
            </h1>
            <p className="mt-2.5 text-base text-ink-2">Veri toplama sürecinizi takip edin ve analiz edin.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/scraper"
              className={`bg-ink text-white font-bold text-[17px] px-6 py-[13px] hover:bg-[#33332F] ${focusRing}`}
            >
              Taramaya Başla
            </Link>
            <Link
              href="/results"
              className={`border-2 border-ink font-bold text-[17px] px-[22px] py-[11px] hover:bg-paper-2 ${focusRing}`}
            >
              Sonuçlar
            </Link>
          </div>
        </section>

        {activeTasks.length > 0 && (
          <section aria-labelledby="active-title" className="border-2 border-ink">
            <div className="flex items-center gap-2.5 px-5 py-2.5 border-b border-ink">
              <h2 id="active-title" className={kpiLabel}>Aktif taramalar</h2>
              <span className="bg-ink text-white text-xs font-bold px-[7px]">{activeTasks.length}</span>
            </div>
            <ul className="divide-y divide-rule">
              {activeTasks.map((task, i) => {
                const queued = task.status === 'queued';
                const platformName = task.platform ? PLATFORM_NAME[task.platform] ?? task.platform : '';
                const info = [
                  task.message || 'Tarama devam ediyor...',
                  task.details,
                  !queued && (task.progress > 0 ? `%${Math.round(task.progress)}` : 'Başlatılıyor...'),
                ].filter(Boolean).join(' · ');

                return (
                  <li
                    key={task.task_id || i}
                    className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-5 gap-y-3.5 p-5"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-3.5 rounded-full border-2 border-ink ${queued ? 'bg-[#B8B8B0]' : 'bg-konut'}`}
                    />
                    <div className="min-w-0">
                      <p className="text-xl font-bold">
                        {queued ? 'Sırada' : 'Tarama sürüyor'}{platformName && `: ${platformName}`}
                      </p>
                      <p className="mt-0.5 text-sm text-ink-2">{info}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (task.task_id) {
                          startTracking(task.task_id, task.platform);
                          showPanel();
                        }
                      }}
                      className={`border-2 border-ink px-[18px] py-2 font-bold hover:bg-paper-2 ${focusRing}`}
                    >
                      Paneli aç
                    </button>
                    <div className="col-span-3 h-2.5 border-2 border-ink bg-[repeating-linear-gradient(45deg,transparent_0_5px,var(--color-rule)_5px_6px)]">
                      <div
                        className="h-full border-r-2 border-ink bg-konut motion-safe:transition-[width] motion-safe:duration-700 motion-safe:ease-out"
                        style={{ width: `${Math.min(Math.max(task.progress || 0, 2), 100)}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section
          aria-label="Özet"
          className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-[2px] bg-ink border-2 border-ink"
        >
          {[
            { label: 'Toplam Tarama', value: stats.total_scrapes },
            { label: 'Toplam İlan', value: stats.total_listings },
            { label: 'Bu Ay', value: stats.this_month },
          ].map((stat, i) => (
            <div key={stat.label} className="bg-white px-[22px] py-[18px]">
              <p className={kpiLabel}>{stat.label}</p>
              <div className="mt-2 text-[40px] font-extrabold leading-none tracking-[-0.02em]">
                <CountUp to={stat.value} duration={2} separator="." delay={i * 0.15} />
              </div>
            </div>
          ))}
          <div className="bg-white px-[22px] py-[18px]">
            <p className={kpiLabel}>Son Tarama</p>
            <time className="mt-3.5 block text-2xl font-bold leading-[1.1]">{stats.last_scrape}</time>
          </div>
        </section>

        <div className="flex flex-wrap gap-7">
          <section aria-labelledby="chart-title" className="flex-[1_1_480px] min-w-0 border-2 border-ink flex flex-col">
            <div className={panelHead}>
              <h2 id="chart-title" className="text-base font-bold">
                Tarama Aktivitesi <span className="font-normal text-ink-2">· son 7 gün</span>
              </h2>
            </div>
            <div className="px-5 pt-6 pb-4">
              <div className="h-60 grid grid-cols-7 gap-3.5 items-end border-b-2 border-ink">
                {chartData.map((day, i) => {
                  // Etiket için üstte pay bırakılır; sıfır gün çubuk çizmez.
                  const heightPct = (day.count / maxChart) * 88;
                  return (
                    <div key={i} className="relative h-full">
                      {day.count > 0 && (
                        <>
                          <span
                            className="absolute inset-x-0 text-center text-xs font-medium text-ink-2"
                            style={{ bottom: `calc(${heightPct}% + 4px)` }}
                          >
                            {day.count.toLocaleString('tr-TR')}
                          </span>
                          <motion.div
                            className={`absolute inset-x-0 bottom-0 border-2 border-b-0 border-ink ${i === 6 ? 'bg-ink' : 'bg-konut'}`}
                            initial={{ height: reduceMotion ? `${heightPct}%` : 0 }}
                            whileInView={{ height: `${heightPct}%` }}
                            viewport={{ once: true }}
                            transition={{ duration: reduceMotion ? 0 : 0.8, delay: reduceMotion ? 0 : 0.1 * i, ease: 'easeOut' }}
                          />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="grid grid-cols-7 gap-3.5 pt-2 text-center text-[13px] text-ink-2">
                {chartData.map((day, i) => (
                  <span key={i} className={i === 6 ? 'font-bold text-ink' : ''}>{i === 6 ? 'Bugün' : day.label}</span>
                ))}
              </div>
            </div>
          </section>

          <section aria-labelledby="recent-title" className="flex-[1_1_480px] min-w-0 border-2 border-ink">
            <div className={panelHead}>
              <h2 id="recent-title" className="text-base font-bold">Son Taramalar</h2>
              <span className="text-[13px] text-ink-2">Son yapılan işlemler</span>
            </div>
            {results.length > 0 ? (
              <div
                className="h-[320px] overflow-y-auto"
                onScroll={(e) => setRecentScrollTop(e.currentTarget.scrollTop)}
              >
                <div className="relative" style={{ height: `${recentTotalHeight}px` }}>
                  {visibleRecentResults.map((r, index) => {
                    const rowIndex = recentStartIndex + index;
                    const isJet = r.platform === 'emlakjet';

                    return (
                      <div
                        key={`${r.id}-${rowIndex}`}
                        className="absolute left-0 right-0 grid grid-cols-[96px_minmax(0,1fr)_auto] items-center gap-3.5 px-5 border-b border-rule"
                        style={{ top: `${rowIndex * RECENT_ROW_HEIGHT}px`, height: `${RECENT_ROW_HEIGHT}px` }}
                      >
                        <span className={`border-[1.5px] border-ink px-1.5 py-0.5 text-center text-xs font-bold ${isJet ? 'bg-ink text-white' : ''}`}>
                          {isJet ? 'EmlakJet' : 'HepsiEmlak'}
                        </span>
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="size-3.5 flex-none border-[1.5px] border-ink"
                            style={{ background: colorOf(categoryId(r.category || '')) }}
                          />
                          <span className="truncate">
                            <span className="font-medium">{r.category || '-'}</span>
                            {r.listing_type && <span className="text-ink-2"> · {r.listing_type}</span>}
                          </span>
                        </span>
                        <span className="text-right leading-tight">
                          <b className="font-bold">{(r.count || 0).toLocaleString('tr-TR')} ilan</b>
                          <br />
                          <span className="text-[13px] text-ink-2">{formatTimeAgo(r.date_iso || r.date)}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="py-14 text-center text-sm text-ink-2">Henüz tarama yapılmamış</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
