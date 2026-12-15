import { expect, test, type Page } from '@playwright/test'

test.describe('typography, header and dark-only shell', () => {
  test('self-hosts Poppins for UI and makes no Google Fonts requests', async ({ page }) => {
    const fontRequests: string[] = []
    page.on('request', (request) => {
      const url = request.url()
      if (url.includes('fonts.googleapis.com') || url.includes('fonts.gstatic.com')) {
        fontRequests.push(url)
      }
    })

    await page.goto('/')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('composer-input')).toBeVisible()

    const family = async (locator: ReturnType<Page['locator']>) =>
      locator.evaluate((element) => getComputedStyle(element).fontFamily)

    for (const locator of [
      page.locator('body'),
      page.getByRole('button', { name: 'AI used' }),
      page.locator('input').first(),
      page.getByTestId('composer-input'),
    ]) {
      const value = await family(locator)
      expect(value.replace(/^["']/, '').toLowerCase()).toMatch(/^poppins/)
    }

    expect(fontRequests).toEqual([])
  })

  test('wordmark is bold uppercase, Neue Montreal-first with fallback, and fixed top-left', async ({ page }) => {
    await page.goto('/')
    const wordmark = page.getByRole('link', { name: 'Groundwork home' })
    await expect(wordmark).toHaveText('GROUNDWORK')
    const styles = await wordmark.evaluate((element) => {
      const computed = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      const header = document.querySelector('.site-header')
      const headerStyle = header ? getComputedStyle(header) : null
      return {
        weight: computed.fontWeight,
        transform: computed.textTransform,
        fontFamily: computed.fontFamily,
        x: rect.x,
        y: rect.y,
        headerBackground: headerStyle?.backgroundColor,
        headerBorder: headerStyle?.borderTopWidth,
        headerShadow: headerStyle?.boxShadow,
        headerBackdrop: headerStyle?.backdropFilter,
        headerPointerEvents: headerStyle?.pointerEvents,
        wordmarkPointerEvents: computed.pointerEvents,
      }
    })
    expect(styles.weight).toBe('700')
    expect(styles.transform).toBe('uppercase')
    expect(styles.fontFamily.toLowerCase()).toMatch(/^["']?neue montreal/)
    expect(styles.fontFamily.toLowerCase()).toContain('poppins')
    expect(styles.x).toBeGreaterThanOrEqual(20)
    expect(styles.x).toBeLessThanOrEqual(40)
    expect(styles.y).toBeGreaterThanOrEqual(20)
    expect(styles.y).toBeLessThanOrEqual(40)
    expect(styles.headerBackground).toBe('rgba(0, 0, 0, 0)')
    expect(styles.headerBorder).toBe('0px')
    expect(styles.headerShadow).toBe('none')
    expect(styles.headerBackdrop).toBe('none')
    expect(styles.headerPointerEvents).toBe('none')
    expect(styles.wordmarkPointerEvents).toBe('auto')
    await expect(page.locator('.site-header')).toHaveCSS('position', 'fixed')
    await expect(page.getByRole('button', { name: 'AI used' })).toHaveCSS('pointer-events', 'auto')
  })

  test('has no theme toggle and stays dark under a light OS preference', async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: 'light' })
    const page = await context.newPage()
    await page.goto('/')
    await expect(page.getByTestId('composer-input')).toBeVisible()
    await expect(page.getByRole('button', { name: /theme/i })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /light|dark/i })).toHaveCount(0)
    const info = await page.evaluate(() => {
      const root = document.documentElement
      return {
        colorScheme: getComputedStyle(root).colorScheme,
        dataTheme: root.dataset.theme ?? null,
        themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
        colorSchemeMeta: document.querySelector('meta[name="color-scheme"]')?.getAttribute('content'),
        htmlBackground: getComputedStyle(root).backgroundColor,
      }
    })
    expect(info.colorScheme).toContain('dark')
    expect(info.dataTheme).toBeNull()
    expect(info.themeColor).toBe('#0b1513')
    expect(info.colorSchemeMeta).toBe('dark')
    expect(info.htmlBackground).toBe('rgb(11, 21, 19)')
    await context.close()
  })
})
