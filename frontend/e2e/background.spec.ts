import { expect, test } from '@playwright/test'

test.describe('looping background video', () => {
  test('plays /bg/loop3.mp4 with accessible attributes and no old video request', async ({ page }) => {
    const requests: string[] = []
    const videoResponses: Array<{ url: string; status: number; contentType: string }> = []
    page.on('request', (request) => requests.push(request.url()))
    page.on('response', (response) => {
      const url = response.url()
      if (url.includes('/bg/')) {
        videoResponses.push({
          url,
          status: response.status(),
          contentType: response.headers()['content-type'] ?? '',
        })
      }
    })

    await page.goto('/')
    const video = page.getByTestId('bg-video')
    await expect(video).toBeVisible()
    await expect(video).toHaveAttribute('autoplay', '')
    await expect(video).toHaveAttribute('muted', '')
    await expect(video).toHaveAttribute('loop', '')
    await expect(video).toHaveAttribute('playsinline', '')
    await expect(video).toHaveAttribute('preload', 'metadata')
    await expect(video).toHaveAttribute('aria-hidden', 'true')
    await expect(video).not.toHaveAttribute('controls', /.*/)

    const sources = await video.locator('source').evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('src') ?? ''),
    )
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatch(/^\/bg\/loop3\.mp4(\?v=3)?$/)

    await expect
      .poll(async () => video.evaluate((element) => (element as HTMLVideoElement).paused), {
        timeout: 15_000,
      })
      .toBe(false)

    const state = await video.evaluate((element) => {
      const media = element as HTMLVideoElement
      return { muted: media.muted, loop: media.loop, controls: media.controls }
    })
    expect(state).toEqual({ muted: true, loop: true, controls: false })

    const loop3 = videoResponses.find((response) => response.url.includes('/bg/loop3.mp4'))
    expect(loop3).toBeTruthy()
    expect([200, 206]).toContain(loop3?.status)
    expect(loop3?.contentType).toMatch(/^video\//)
    const direct = await page.request.get('/bg/loop3.mp4?v=3')
    expect(direct.status()).toBe(200)
    expect(direct.headers()['content-type'] ?? '').toMatch(/^video\//)

    const oldVideoRequests = requests.filter((url) => /\/bg\/loop2?\.mp4(\?|$)/.test(url))
    expect(oldVideoRequests).toEqual([])
  })

  test('pauses and shows the poster under reduced motion', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce' })
    const page = await context.newPage()
    await page.goto('/')
    const video = page.getByTestId('bg-video')
    await expect(video).toBeAttached()
    await expect(video).toHaveClass(/bg-video-skipped/)
    await page.waitForTimeout(500)
    expect(await video.evaluate((element) => (element as HTMLVideoElement).paused)).toBe(true)
    await expect(page.getByTestId('bg-poster')).toBeVisible()
    await context.close()
  })

  test('skips the video on small screens and keeps the poster', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    const video = page.getByTestId('bg-video')
    await expect(video).toHaveClass(/bg-video-skipped/)
    expect(await video.evaluate((element) => (element as HTMLVideoElement).paused)).toBe(true)
    await expect(page.getByTestId('bg-poster')).toBeVisible()
  })

  test('a failed video load leaves the app usable', async ({ page }) => {
    await page.route('**/bg/**', (route) => route.abort())
    await page.goto('/')
    await expect(page.getByRole('link', { name: 'Groundwork home' })).toBeVisible()
    const input = page.getByTestId('composer-input')
    await input.fill('An idea that still works without video')
    await input.press('Enter')
    await expect(
      page.locator('.bubble-user').filter({ hasText: 'An idea that still works without video' }),
    ).toBeVisible()
    await expect(page.locator('.bubble-assistant').last()).toContainText('target customer')
  })
})
