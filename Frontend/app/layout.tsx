import type { Metadata } from 'next';
import { Chivo, Inter } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/layout/Providers';
import { ClientLayout } from '@/components/layout/ClientLayout';

const inter = Inter({ subsets: ['latin'], display: 'swap' });
const chivo = Chivo({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '700', '800'],
  display: 'swap',
  variable: '--font-chivo',
});

export const metadata: Metadata = {
  title: 'Emlak Scraper - Data Art Dashboard',
  description: 'Emlak veri toplama ve görselleştirme platformu',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="tr" suppressHydrationWarning>
      <body className={`${inter.className} ${chivo.variable} pattern-overlay`}>
        <Providers>
          <ClientLayout>{children}</ClientLayout>
        </Providers>
      </body>
    </html>
  );
}
