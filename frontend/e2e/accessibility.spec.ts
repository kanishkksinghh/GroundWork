import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

async function expectNoSeriousViolations(page: Page) {
  await page.waitForTimeout(400)
  await page.evaluate(() => document.fonts.ready)
  const results = await new AxeBuilder({ page }).analyze()
  const serious = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  )
  expect(
    serious,
    serious
      .map((violation) => `${violation.id}: ${violation.help} (${violation.nodes.length} nodes)`)
      .join('\n'),
  ).toEqual([])
}

test.describe('dark-mode accessibility', () => {
  test('empty chat has zero serious violations at 1440 and 390', async ({ page }) => {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport)
      await page.goto('/')
      await expect(page.getByTestId('composer-input')).toBeVisible()
      await expect(page.getByTestId('composer-input')).toBeEnabled()
      await expectNoSeriousViolations(page)
    }
  })

  test('chat, evidence, checkpoints, brief and drawer have zero serious violations', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    const composer = page.getByTestId('composer-input')
    await expect(composer).toBeEnabled()
    await composer.fill('A dependency-aware tracker for small startups')
    await composer.press('Enter')
    await expect(page.locator('.bubble-assistant').last()).toContainText('target customer')
    await composer.fill('Startup engineering managers')
    await composer.press('Enter')
    await expect(page.getByRole('button', { name: 'Try the sample' })).toBeVisible()
    await page.getByRole('button', { name: 'Try the sample' }).click()
    await expect(page.getByTestId('evidence-source')).toBeVisible()
    await expectNoSeriousViolations(page)

    await page.getByRole('button', { name: 'Review evidence' }).click()
    await expect(page.getByTestId('review-panel')).toBeVisible()
    await expectNoSeriousViolations(page)

    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByTestId('checkpoint-1')).toBeVisible()
    await expectNoSeriousViolations(page)

    await page.locator('.quote-block').first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')

    const clusterCards = page.getByTestId('cluster-card')
    const clusterCount = await clusterCards.count()
    for (let index = 0; index < clusterCount; index += 1) {
      const card = clusterCards.nth(index)
      await Promise.all([
        page.waitForResponse((response) => response.url().includes('/decision')),
        card.getByRole('button', { name: 'Keep' }).click(),
      ])
    }
    await page.getByTestId('continue-clusters').click()
    await expect(page.getByTestId('checkpoint-2')).toBeVisible()
    await expectNoSeriousViolations(page)

    const assumptionCards = page.getByTestId('assumption-card')
    const assumptionCount = await assumptionCards.count()
    for (let index = 0; index < assumptionCount; index += 1) {
      const card = assumptionCards.nth(index)
      await card.locator('textarea').fill('Supported by the sample evidence')
      await Promise.all([
        page.waitForResponse((response) => response.url().includes('/decision')),
        card.getByRole('button', { name: 'Accept' }).click(),
      ])
    }
    await page.getByTestId('continue-brief').click()
    await expect(page.getByTestId('brief-card')).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})
