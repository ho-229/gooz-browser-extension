import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  vite: () => ({ plugins: [tailwindcss()] }),
  modules: ['@wxt-dev/module-react'],
  manifestVersion: 3,
  manifest: {
    name: 'gooz',
    description: '__MSG_description__',
    default_locale: 'en',
    permissions: ['storage', 'activeTab', 'scripting', 'notifications'],
    optional_host_permissions: ['http://*/*'],
    action: { default_title: '__MSG_openDashboard__' },
  },
});
