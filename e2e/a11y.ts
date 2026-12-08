import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

/** WCAG 2.2 AA with zero violations (PRD AC-28; rules.md Commands). */
export async function expectAccessible(page: Page, label: string): Promise<void> {
  // Legacy mode runs inside this page; Electron does not support opening a new page.
  const r = await new AxeBuilder({ page })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze()
  const summary = r.violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  )
  expect(summary, `axe on ${label}`).toEqual([])
}
