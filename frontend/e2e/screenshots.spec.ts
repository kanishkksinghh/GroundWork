import { expect, test, type Page } from '@playwright/test'

import { makeDocx, makePdf, makeXlsx } from './fixtures'

async function waitReady(page: Page) {
  await expect(page.getByTestId('composer-input')).toBeEnabled()
  await expect(page.locator('.bubble-assistant').first()).toContainText('startup idea')
  await page.waitForTimeout(400)
}

test('captures dark-only screenshots at 1440px and 390px', async ({ browser }) => {
  const widths = [1440, 390]

  for (const width of widths) {
    const context = await browser.newContext({
      viewport: { width, height: width === 1440 ? 900 : 844 },
    })
    const page = await context.newPage()

    // 1. Empty chat + fixed transparent header close-up.
    await page.goto('/')
    await waitReady(page)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: `e2e/screenshots/empty-${width}-dark.png` })
    await page.screenshot({
      path: `e2e/screenshots/header-${width}-dark.png`,
      clip: { x: 0, y: 0, width, height: 120 },
    })

    // 2. Long idea: counter visible while typing, collapsed bubble after sending.
    const composer = page.getByTestId('composer-input')
    await composer.fill('Long discovery note. '.repeat(400))
    await expect(page.getByTestId('idea-counter')).toContainText('/ 10,000')
    await page.screenshot({ path: `e2e/screenshots/long-idea-typing-${width}-dark.png` })
    await composer.press('Enter')
    await expect(page.locator('.bubble-user').last()).toContainText('Show more')
    await page.waitForTimeout(400)
    await page.screenshot({ path: `e2e/screenshots/long-idea-${width}-dark.png` })

    // 3. Attached PDF, DOCX and XLSX with metadata + sheet/column chips.
    await page.goto('/')
    await waitReady(page)
    const composer2 = page.getByTestId('composer-input')
    await composer2.fill('A dependency-aware tracker')
    await composer2.press('Enter')
    await expect(page.locator('.bubble-assistant').last()).toContainText('target customer')
    await composer2.fill('Startup engineering managers')
    await composer2.press('Enter')
    await expect(page.getByRole('button', { name: 'Try the sample' })).toBeVisible()
    const pdf = makePdf(['Customers struggle with manual onboarding and reporting.'])
    const docx = await makeDocx(['Interview notes', 'Teams waste hours chasing status updates.'])
    const xlsx = await makeXlsx({
      Feedback: [
        ['Name', 'Score', 'Feedback', 'Notes'],
        ['Alice', '1', 'The dashboard is intuitive.', 'Follow up needed'],
      ],
      Interviews: [['Person', 'Comment'], ['Bob', 'Setup was fast.']],
    })
    await page.getByTestId('file-input').setInputFiles([
      { name: 'feedback.pdf', mimeType: 'application/pdf', buffer: pdf },
      {
        name: 'interview.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: docx,
      },
      {
        name: 'survey.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: xlsx,
      },
    ])
    await expect(page.getByTestId('evidence-source')).toHaveCount(3)
    await page.waitForTimeout(600)
    await page.screenshot({ path: `e2e/screenshots/attachments-${width}-dark.png` })
    await context.close()
  }
})
