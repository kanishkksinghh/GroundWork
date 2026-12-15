import { expect, test, type Page } from '@playwright/test'

import { makeDocx, makePdf, makeXlsx } from './fixtures'

async function sendText(page: Page, text: string) {
  const composer = page.getByTestId('composer-input')
  await composer.fill(text)
  await composer.press('Enter')
}

async function reachEvidence(page: Page) {
  await page.goto('/')
  await expect(page.locator('.bubble-assistant').first()).toContainText('startup idea')
  await expect(page.getByTestId('composer-input')).toBeEnabled()
  await sendText(page, 'A dependency-aware tracker for small startups')
  await expect(page.locator('.bubble-assistant').last()).toContainText('target customer')
  await sendText(page, 'Startup engineering managers')
  await expect(page.locator('.bubble-assistant').last()).toContainText('add evidence')
  await expect(page.getByRole('button', { name: 'Try the sample' })).toBeVisible()
}

async function reachReview(page: Page) {
  await reachEvidence(page)
  await page.getByRole('button', { name: 'Try the sample' }).click()
  await expect(page.getByTestId('evidence-source').filter({ hasText: 'Sample Customer Feedback' })).toBeVisible()
  await page.getByRole('button', { name: 'Review evidence' }).click()
  await expect(page.getByTestId('review-panel')).toBeVisible()
}

function runIdFromUrl(page: Page): string {
  const value = new URL(page.url()).searchParams.get('run')
  expect(value).toBeTruthy()
  return value as string
}

test.describe('chat intake and checkpoints', () => {
  test('runs the sample flow, supports Enter and Shift+Enter, restores on refresh and enforces both checkpoints', async ({ page }) => {
    await reachEvidence(page)
    await page.getByRole('button', { name: 'Try the sample' }).click()
    await expect(page.getByTestId('evidence-source').filter({ hasText: 'Sample Customer Feedback' })).toBeVisible()
    await expect(page.getByTestId('source-list')).toContainText('chars extracted')
    await expect(page.getByTestId('source-list')).toContainText('PII masked')
    await expect(page.getByTestId('source-list')).toContainText('No injection flags')

    await page.getByRole('button', { name: 'Review evidence' }).click()
    await expect(page.getByTestId('review-panel')).toBeVisible()
    await expect(page.locator('.bubble-assistant').last()).toContainText('Start mining?')
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.locator('.bubble-assistant').filter({ hasText: 'Mining the evidence now' })).toBeVisible()
    await expect(page.getByTestId('checkpoint-1')).toBeVisible()
    const runId = runIdFromUrl(page)

    await expect(page.getByRole('log')).toContainText('Read 1 evidence chunk')
    await expect(page.getByRole('log')).toContainText('Verified 3 quote')

    const firstQuote = page.locator('.quote-block').first()
    await firstQuote.click()
    const dialog = page.getByRole('dialog', { name: /Sample Customer Feedback/ })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('mark').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    const earlyAssumptions = await page.request.post(`/api/runs/${runId}/generate-assumptions`)
    expect(earlyAssumptions.status()).toBe(400)
    expect(await earlyAssumptions.json()).toMatchObject({ detail: 'No kept clusters' })
    await expect(page.getByTestId('continue-clusters')).toBeDisabled()

    await page.reload()
    await expect(page.getByRole('log')).toContainText('A dependency-aware tracker for small startups')
    await expect(page.getByRole('log')).toContainText('Startup engineering managers')
    await expect(page.getByRole('log')).toContainText('Sample Customer Feedback')
    await expect(page.getByTestId('checkpoint-1')).toBeVisible()
    await expect(page.getByRole('log')).toContainText('Read 1 evidence chunk')
    await expect(page.getByTestId('continue-clusters')).toBeDisabled()

    const clusterCards = page.getByTestId('cluster-card')
    const clusterCount = await clusterCards.count()
    expect(clusterCount).toBeGreaterThan(0)
    for (let index = 0; index < clusterCount; index += 1) {
      const card = clusterCards.nth(index)
      await Promise.all([
        page.waitForResponse((response) => response.url().includes('/decision')),
        card.getByRole('button', { name: 'Keep' }).click(),
      ])
      await expect(card.getByText('kept', { exact: true })).toBeVisible()
    }
    await expect(page.getByTestId('continue-clusters')).toBeEnabled()
    await page.getByTestId('continue-clusters').click()
    await expect(page.getByTestId('checkpoint-2')).toBeVisible()

    const earlyBrief = await page.request.post(`/api/runs/${runId}/brief`)
    expect(earlyBrief.status()).toBe(400)
    expect(await earlyBrief.json()).toMatchObject({ detail: 'Not all assumptions decided' })
    await expect(page.getByTestId('continue-brief')).toBeDisabled()

    const assumptionCards = page.getByTestId('assumption-card')
    const assumptionCount = await assumptionCards.count()
    expect(assumptionCount).toBeGreaterThan(0)
    for (let index = 0; index < assumptionCount; index += 1) {
      const card = assumptionCards.nth(index)
      await card.locator('textarea').fill('Supported by the sample evidence')
      await Promise.all([
        page.waitForResponse((response) => response.url().includes('/decision')),
        card.getByRole('button', { name: 'Accept' }).click(),
      ])
      await expect(card.getByText('accepted', { exact: true })).toBeVisible()
    }
    await expect(page.getByTestId('continue-brief')).toBeEnabled()
    await page.getByTestId('continue-brief').click()
    await expect(page.getByTestId('brief-card')).toBeVisible()
    await expect(page.getByTestId('brief-card')).toContainText('Validation Brief')
    await page.getByRole('tab', { name: /Decision log/ }).click()
    await expect(page.getByTestId('brief-card')).toContainText('Checkpoint')
    await expect(page.getByRole('link', { name: 'Groundwork home' })).toBeVisible()
  })

  test('Enter sends, Shift+Enter adds a newline, and composer keeps focus', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('log')).toHaveAttribute('aria-live', 'polite')
    const composer = page.getByTestId('composer-input')
    await expect(composer).toBeEnabled()
    await sendText(page, 'Idea sent with Enter')
    await expect(page.locator('.bubble-assistant').last()).toContainText('target customer')
    await expect(composer).toBeFocused()

    await composer.fill('line one')
    await composer.press('Shift+Enter')
    await composer.type('line two')
    await expect(composer).toHaveValue('line one\nline two')
    await expect(page.locator('.bubble-user')).toHaveCount(1)
    await composer.press('Enter')
    await expect(
      page.locator('.bubble-user').filter({ hasText: /line one\s+line two/ }),
    ).toBeVisible()
  })

  test('exposes the config-driven idea counter, accepts 10k paste quickly and shows exactly one error for 10,001', async ({ page }) => {
    await page.goto('/')
    const composer = page.getByTestId('composer-input')
    await expect(composer).toBeEnabled()

    await composer.fill('a'.repeat(7999))
    await expect(page.getByTestId('idea-counter')).toHaveCount(0)
    await composer.fill('a'.repeat(8000))
    await expect(page.getByTestId('idea-counter')).toContainText('8,000 / 10,000')
    await composer.fill('a'.repeat(9550))
    await expect(page.getByTestId('idea-counter')).toHaveClass(/composer-counter-warning/)
    await composer.fill('a'.repeat(10001))
    await expect(page.getByTestId('idea-counter')).toContainText('10,001 / 10,000')

    const started = Date.now()
    await composer.fill('b'.repeat(10000))
    expect(Date.now() - started).toBeLessThan(3000)
    await expect(composer).toHaveValue('b'.repeat(10000))

    await composer.fill('c'.repeat(10001))
    await composer.press('Enter')
    await expect(page.locator('.bubble-error')).toHaveCount(1)
    await expect(page.locator('.bubble-error')).toContainText('10,000')
    await page.waitForTimeout(350)
    await expect(page.locator('.bubble-error')).toHaveCount(1)

    await composer.fill('d'.repeat(10000))
    await composer.press('Enter')
    await expect(page.locator('.bubble-assistant').last()).toContainText('target customer')
  })

  test('collapses and expands long user messages while keeping the full text', async ({ page }) => {
    await page.goto('/')
    const composer = page.getByTestId('composer-input')
    await expect(composer).toBeEnabled()
    const longIdea = `${'Detailed customer discovery notes. '.repeat(80)}FINAL-MARKER`
    expect(longIdea.length).toBeGreaterThan(600)
    await composer.fill(longIdea)
    await composer.press('Enter')
    const userBubble = page.locator('.bubble-user').last()
    await expect(userBubble).toContainText('Show more')
    await expect(userBubble).not.toContainText('FINAL-MARKER')
    await userBubble.getByRole('button', { name: 'Show more' }).click()
    await expect(userBubble).toContainText('FINAL-MARKER')
    await expect(userBubble.getByRole('button', { name: 'Show less' })).toBeVisible()
    await userBubble.getByRole('button', { name: 'Show less' }).click()
    await expect(userBubble).not.toContainText('FINAL-MARKER')
  })

  test('file input accepts only PDF, Word and Excel and rejects disallowed files clearly', async ({ page }) => {
    await reachEvidence(page)
    const fileInput = page.getByTestId('file-input')
    await expect(fileInput).toHaveAttribute('accept', '.pdf,.docx,.doc,.xlsx,.xls')
    await expect(fileInput).toHaveAttribute('multiple', '')
    await fileInput.setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not allowed'),
    })
    await expect(page.locator('.bubble-error').last()).toContainText('Attach only .pdf, .docx, .doc, .xlsx or .xls')
  })

  test('attaches a DOCX and shows file metadata and source controls', async ({ page }) => {
    await reachEvidence(page)
    const docx = await makeDocx([
      'Customer interview',
      'Customers struggle with manual status updates. Contact test@example.com.',
    ])
    await page.getByTestId('file-input').setInputFiles({
      name: 'interview.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: docx,
    })
    const source = page.getByTestId('evidence-source').filter({ hasText: 'interview.docx' })
    await expect(source).toBeVisible()
    await expect(source).toContainText('DOCX')
    await expect(source).toContainText('chars extracted')
    await expect(source).toContainText('PII masked')
    await expect(source.getByRole('button', { name: 'Remove' })).toBeVisible()
    await page.getByRole('button', { name: 'Review evidence' }).click()
    await expect(page.getByTestId('review-panel')).toContainText('interview.docx')
  })

  test('uploads PDF, DOCX and XLSX together, uses sheet/column chips and starts mining', async ({ page }) => {
    await reachEvidence(page)
    const pdf = makePdf(['Customer feedback: onboarding is slow and reporting is confusing.'])
    const docx = await makeDocx([
      'Interview notes',
      'Teams waste hours chasing status updates. Reach me at pdf@example.com.',
    ])
    const xlsx = await makeXlsx({
      Feedback: [
        ['Name', 'Score', 'Feedback', 'Notes'],
        ['Alice', '1', 'Loved the dashboard.', 'Follow up needed'],
        ['Bob', '2', 'Export is confusing.', 'Second call booked'],
      ],
      Interviews: [
        ['Person', 'Comment'],
        ['Cara', 'Setup was fast.'],
      ],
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
    const sources = page.getByTestId('evidence-source')
    await expect(sources).toHaveCount(3)
    await expect(sources.filter({ hasText: 'feedback.pdf' })).toContainText('PDF')
    await expect(sources.filter({ hasText: 'feedback.pdf' })).toContainText('1 page read')
    await expect(sources.filter({ hasText: 'interview.docx' })).toContainText('DOCX')
    const xlsxCard = sources.filter({ hasText: 'survey.xlsx' })
    await expect(xlsxCard).toContainText('XLSX')
    await expect(xlsxCard).toContainText('2 sheets read')

    const runId = runIdFromUrl(page)
    await expect(xlsxCard.getByRole('button', { name: 'Interviews' })).toBeVisible()
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('/evidence/file')),
      xlsxCard.getByRole('button', { name: 'Notes', exact: true }).click(),
    ])
    await expect(page.locator('.bubble-assistant').filter({ hasText: 'Updated "survey.xlsx"' })).toBeVisible()
    const state = await (await page.request.get(`/api/runs/${runId}/state`)).json()
    const xlsxState = state.evidence.find((entry: any) => entry.source.title === 'survey.xlsx')
    expect(xlsxState.meta.selected_columns_by_sheet.Feedback).toEqual(['Name', 'Feedback'])

    await Promise.all([
      page.waitForResponse((response) => response.url().includes('/evidence/file')),
      page.getByTestId('evidence-source').filter({ hasText: 'survey.xlsx' }).getByRole('button', { name: 'Interviews' }).click(),
    ])
    await expect.poll(async () => {
      const current = await (await page.request.get(`/api/runs/${runId}/state`)).json()
      const entry = current.evidence.find((item: any) => item.source.title === 'survey.xlsx')
      return entry?.meta.selected_sheets
    }).toEqual(['Interviews'])

    await page.getByRole('button', { name: 'Review evidence' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.locator('.bubble-assistant').filter({ hasText: 'Mining the evidence now' })).toBeVisible()
    await expect(page.getByTestId('checkpoint-1')).toBeVisible()
    await expect(page.locator('.bubble-assistant').last()).toContainText('Mining is complete')
  })

  test('edits idea and customer back and forth from review', async ({ page }) => {
    await reachReview(page)
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('button', { name: 'Edit idea' }).click()
    await sendText(page, 'A simpler dependency tracker')
    await expect(page.getByTestId('review-panel')).toContainText('A simpler dependency tracker')
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('button', { name: 'Edit customer' }).click()
    await sendText(page, 'Indie developers')
    await expect(page.getByTestId('review-panel')).toContainText('Indie developers')
    await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible()
  })

  test('shows an assistant error with a Retry chip and retries mining', async ({ page }) => {
    await reachReview(page)
    let failOnce = true
    await page.route('**/api/runs/*/mine', async (route) => {
      if (failOnce) {
        failOnce = false
        await route.fulfill({
          status: 429,
          contentType: 'application/json',
          headers: { 'retry-after': '3' },
          body: JSON.stringify({ detail: 'Free models are busy' }),
        })
      } else {
        await route.continue()
      }
    })
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.locator('.bubble-error')).toContainText('Retrying in 3s')
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByTestId('checkpoint-1')).toBeVisible()
  })

  test('offers Use as idea and Add as evidence chips for ideas over 2,000 characters', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('composer-input')).toBeEnabled()
    const longPaste = 'Customers complain about manual onboarding every week. '.repeat(45)
    expect(longPaste.length).toBeGreaterThan(2000)
    await sendText(page, longPaste)
    await expect(page.getByRole('button', { name: 'Use as idea' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add as evidence' })).toBeVisible()
    await page.getByRole('button', { name: 'Add as evidence' }).click()
    await expect(page.locator('.bubble-assistant').last()).toContainText('startup idea')
    await sendText(page, 'Automated customer onboarding')
    await expect(page.locator('.bubble-assistant').last()).toContainText('target customer')
    await sendText(page, 'B2B SaaS onboarding leads')
    await expect(page.getByTestId('evidence-source')).toHaveCount(1)
    await expect(page.getByTestId('source-list')).toContainText('Pasted evidence')
    await expect(page.getByTestId('source-list')).toContainText('2,475 chars extracted')
  })

  test('allows continuing to assumptions when all clusters are rejected', async ({ page }) => {
    await reachReview(page)
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByTestId('checkpoint-1')).toBeVisible()

    const clusterCards = page.getByTestId('cluster-card')
    const clusterCount = await clusterCards.count()
    expect(clusterCount).toBeGreaterThan(0)
    for (let index = 0; index < clusterCount; index += 1) {
      const card = clusterCards.nth(index)
      await Promise.all([
        page.waitForResponse((response) => response.url().includes('/decision')),
        card.getByRole('button', { name: 'Reject' }).click(),
      ])
      await expect(card.getByText('rejected', { exact: true })).toBeVisible()
    }

    await expect(page.getByTestId('continue-clusters')).toBeEnabled()
    await page.getByTestId('continue-clusters').click()
    await expect(page.getByTestId('checkpoint-2')).toBeVisible()
    await expect(page.getByTestId('assumption-card').first()).toBeVisible()
  })
})
