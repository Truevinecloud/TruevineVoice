import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { ADMIN_APP_INFO } from '../lib/app-info';
import { PlatformShell } from './PlatformShell';
import '@truevine/ui/design-tokens.css';
import '@truevine/ui/components.css';
import './globals.css';
import './design-system/tokens.css';
import './platform-shell.css';

export const metadata: Metadata = {
  title: `${ADMIN_APP_INFO.product} - Admin`,
  description: `${ADMIN_APP_INFO.surface} - operations console`,
  icons: { icon: '/admin/favicon.ico' },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <PlatformShell>{children}</PlatformShell>
      </body>
    </html>
  );
}
