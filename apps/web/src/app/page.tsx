'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import type { AuthUserDto } from '@replymate/shared';
import { apiFetch } from '@/lib/api-client';

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    apiFetch<AuthUserDto>('/auth/me')
      .then((user) => {
        if (user.role === 'SUPER_ADMIN') {
          router.replace('/admin/tenants');
        } else {
          router.replace('/dashboard');
        }
      })
      .catch(() => {
        router.replace('/login');
      });
  }, [router]);

  return (
    <main className="flex min-h-screen items-center justify-center">
      <div className="text-sm text-muted-foreground">Loading ReplyMate...</div>
    </main>
  );
}
