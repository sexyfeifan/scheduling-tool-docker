import { test as base, expect } from '@playwright/test';

// Exercise the application, local assets and canvas without depending on
// availability of third-party fonts. The UI has a built-in fallback stack.
const test = base.extend({
  localFontsOnly: [async ({ context }, use) => {
    await context.route(/^https:\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com|fonts\.loli\.net|gstatic\.loli\.net)\//,
      route => route.abort());
    await use();
  }, { auto: true }]
});

export { test, expect };
