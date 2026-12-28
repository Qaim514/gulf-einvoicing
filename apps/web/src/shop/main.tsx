import '@fontsource/alexandria/500.css';
import '@fontsource/alexandria/600.css';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '../styles.css';
import './shop.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ShopApp } from './ShopApp';
import { Till } from './till';

// Keeps this page itself on the computer, so it also opens without internet. The development
// server builds each file when it is asked for, so it cannot do this.
if (import.meta.env.PROD) void navigator.serviceWorker?.register('/shop/worker.js', { scope: '/shop/' });
// Asks the browser not to clear our data when the disk is full.
void navigator.storage?.persist();

const root = createRoot(document.getElementById('root')!);
Till.open('/api').then(
  (till) =>
    root.render(
      <StrictMode>
        <ShopApp till={till} />
      </StrictMode>,
    ),
  () =>
    root.render(
      <p className="notice bad start-problem">
        This browser does not let the page save anything, so it cannot sell. Do not use a private window.
      </p>,
    ),
);
