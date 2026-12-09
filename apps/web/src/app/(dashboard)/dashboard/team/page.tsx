'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function TeamRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/dashboard/settings#team');
  }, [router]);

  return (
    <div className="py-12 text-center text-sm text-muted-foreground">
      Opening your team…
    </div>
  );
}
