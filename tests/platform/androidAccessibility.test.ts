import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// RN's TS/web role union is wider than Android's AccessibilityRole.fromValue.
// An unsupported literal throws on the native UI thread, outside React boundaries.
it('only renders roles accepted by the installed Android renderer', () => {
  const kotlin = readFileSync(
    'node_modules/react-native/ReactAndroid/src/main/java/com/facebook/react/uimanager/ReactAccessibilityDelegate.kt', 'utf8',
  );
  const declaration = kotlin.match(/enum class AccessibilityRole\s*\{([^;]+);/)?.[1] ?? '';
  const allowed = new Set(Array.from(declaration.matchAll(/^\s*([A-Z_]+)\s*,?\s*$/gm), m => m[1]));
  expect(allowed.has('BUTTON')).toBe(true);
  const violations: string[] = [];
  for (const root of ['app', 'src']) {
    for (const entry of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!entry.endsWith('.tsx')) continue;
      const file = join(root, entry);
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/\baccessibilityRole\s*=\s*\{?\s*["']([^"']+)["']/g)) {
        if (!allowed.has(match[1]!.toUpperCase())) violations.push(file + ' ' + match[1]);
      }
    }
  }
  expect(violations).toEqual([]);
});
