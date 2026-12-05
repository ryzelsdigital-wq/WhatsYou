import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ReplyMate — AI WhatsApp Sales & Support Agent',
  description: 'Multi-tenant AI-powered WhatsApp customer service and lead management platform.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
