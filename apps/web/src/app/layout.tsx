import type { Metadata, Viewport } from 'next';
// SF Pro is used on Apple devices; self-hosted Inter is the fallback elsewhere
import '@fontsource-variable/inter';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ryzels',
  description: 'AI assistant that answers your customers on WhatsApp, captures leads and hands off to your team.',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F5F5F7' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
};

// Applies the saved theme before first paint to avoid a light/dark flash
const themeScript = `(function(){try{var t=localStorage.getItem('ryzels-theme')||'system';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);var f=localStorage.getItem('ryzels-effects')||'auto';var n=navigator,lite=f==='lite'||(f==='auto'&&((n.hardwareConcurrency&&n.hardwareConcurrency<=4)||(n.deviceMemory&&n.deviceMemory<=4)));document.documentElement.classList.toggle('fx-lite',!!lite);}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen font-sans antialiased">
        <div className="ambient" aria-hidden="true">
          <span />
        </div>
        {children}
      </body>
    </html>
  );
}
