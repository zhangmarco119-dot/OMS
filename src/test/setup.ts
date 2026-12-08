import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';

import { clearQueryCache } from '../lib/queryCache';

afterEach(() => {
  clearQueryCache();
});
