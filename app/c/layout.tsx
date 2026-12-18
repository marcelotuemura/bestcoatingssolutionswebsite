import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Best Coatings Solutions',
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
};

/** Customer document pages: their own minimal document shell. */
export default function CustomerLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {/* Utilities on a wrapper: the global body colours are unlayered CSS. */}
        <div className="min-h-screen bg-[#f4f6f8] text-[#0a1a2f] [font-variant-numeric:tabular-nums] antialiased [color-scheme:light]">
          {children}
        </div>
      </body>
    </html>
  );
}
