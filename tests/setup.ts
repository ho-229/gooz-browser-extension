import { beforeEach, vi } from 'vitest';
// Keep existing error-message assertions independent of the developer's OS locale.
beforeEach(() => { vi.stubGlobal('navigator', { languages: ['zh-CN'], language: 'zh-CN' }); });
