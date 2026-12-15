import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from '@playwright/test'

const MAX_BYTES = 6 * 1024 * 1024
const bgDir = path.resolve(process.cwd(), 'public', 'bg')
const loop3Path = path.join(bgDir, 'loop3.mp4')

function hasAudioTrack(buffer: Buffer): boolean {
  const text = buffer.toString('latin1')
  for (let index = 0; index < text.length - 20; index += 1) {
    if (text.slice(index, index + 4) === 'hdlr' && text.slice(index + 12, index + 16) === 'soun') {
      return true
    }
  }
  return false
}

test('background video files exist and stay under 6 MB', () => {
  expect(existsSync(loop3Path), 'frontend/public/bg/loop3.mp4 is missing').toBe(true)
  const files = readdirSync(bgDir).filter((name) => /\.(mp4|webm)$/i.test(name))
  expect(files).toContain('loop3.mp4')
  expect(files).not.toContain('loop.mp4')
  expect(files).not.toContain('loop2.mp4')
  for (const file of files) {
    const size = statSync(path.join(bgDir, file)).size
    expect(size, `${file} is ${(size / (1024 * 1024)).toFixed(2)} MB`).toBeLessThan(MAX_BYTES)
  }
})

test('warns about loop3 audio track and looping jump while checking frames', async ({ page }, testInfo) => {
  const buffer = readFileSync(loop3Path)
  if (hasAudioTrack(buffer)) {
    testInfo.annotations.push({
      type: 'warning',
      description: 'loop3.mp4 appears to contain an audio track; the background video should be silent.',
    })
    console.warn('WARNING: loop3.mp4 appears to contain an audio track (soun handler found).')
  }

  await page.goto('/')
  const video = page.getByTestId('bg-video')
  await expect(video).toBeVisible()
  const frames = await video.evaluate(async (element) => {
    const media = element as HTMLVideoElement
    if (media.readyState < 2) {
      await new Promise<void>((resolve) => {
        const done = () => resolve()
        media.addEventListener('loadeddata', done, { once: true })
        setTimeout(done, 10000)
      })
    }
    const grab = (time: number) =>
      new Promise<{ r: number; g: number; b: number }>((resolve) => {
        const onSeeked = () => {
          media.removeEventListener('seeked', onSeeked)
          const canvas = document.createElement('canvas')
          canvas.width = 64
          canvas.height = 36
          const context = canvas.getContext('2d')
          if (!context) {
            resolve({ r: 0, g: 0, b: 0 })
            return
          }
          context.drawImage(media, 0, 0, 64, 36)
          const data = context.getImageData(0, 0, 64, 36).data
          let r = 0
          let g = 0
          let b = 0
          let count = 0
          for (let index = 0; index < data.length; index += 4) {
            r += data[index]
            g += data[index + 1]
            b += data[index + 2]
            count += 1
          }
          resolve({
            r: Math.round(r / count),
            g: Math.round(g / count),
            b: Math.round(b / count),
          })
        }
        media.addEventListener('seeked', onSeeked)
        media.currentTime = time
      })
    const first = await grab(0)
    const last = await grab(Math.max(0, media.duration - 0.05))
    const diff =
      (Math.abs(first.r - last.r) + Math.abs(first.g - last.g) + Math.abs(first.b - last.b)) / 3
    return { first, last, diff }
  })

  if (frames.diff > 20) {
    testInfo.annotations.push({
      type: 'warning',
      description: `loop3.mp4 first and last frames differ noticeably (avg RGB difference ${frames.diff.toFixed(1)}); watch for a loop jump.`,
    })
    console.warn(`WARNING: loop3.mp4 loop jump risk (avg RGB difference ${frames.diff.toFixed(1)}).`)
  }
})
