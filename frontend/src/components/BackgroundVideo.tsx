import { useEffect, useRef, useState } from 'react'

const VIDEO_SRC = '/bg/loop3.mp4?v=3'

function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(query).matches
    : false
}

export function BackgroundVideo() {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [reducedMotion, setReducedMotion] = useState(() => matches('(prefers-reduced-motion: reduce)'))
  const [smallScreen, setSmallScreen] = useState(() => matches('(max-width: 640px)'))
  const [failed, setFailed] = useState(false)
  const [saveData, setSaveData] = useState(() => {
    if (typeof navigator === 'undefined') return false
    const connection = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string }
    }).connection
    return Boolean(
      connection?.saveData ||
        connection?.effectiveType === 'slow-2g' ||
        connection?.effectiveType === '2g',
    )
  })

  const skipVideo = reducedMotion || smallScreen || saveData

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    const smallQuery = window.matchMedia('(max-width: 640px)')
    const onReduce = () => setReducedMotion(reduceQuery.matches)
    const onSmall = () => setSmallScreen(smallQuery.matches)
    reduceQuery.addEventListener?.('change', onReduce)
    smallQuery.addEventListener?.('change', onSmall)
    setSaveData((current) => current || Boolean(
      (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData,
    ))
    return () => {
      reduceQuery.removeEventListener?.('change', onReduce)
      smallQuery.removeEventListener?.('change', onSmall)
    }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.setAttribute('autoplay', '')
    video.setAttribute('muted', '')
    video.setAttribute('loop', '')
    video.setAttribute('playsinline', '')
    video.setAttribute('aria-hidden', 'true')
    video.removeAttribute('controls')

    const onMediaError = () => {
      if (video.error || video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
        setFailed(true)
      }
    }
    video.addEventListener('error', onMediaError)

    if (skipVideo || failed) {
      video.pause()
      return () => video.removeEventListener('error', onMediaError)
    }

    let disposed = false
    let interactionBound = false

    const tryPlay = () => {
      if (disposed) return
      video.muted = true
      const promise = video.play()
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {
          if (disposed || interactionBound) return
          interactionBound = true
          const retry = () => {
            if (disposed) return
            const retryPromise = video.play()
            if (retryPromise && typeof retryPromise.catch === 'function') {
              retryPromise.catch(() => {})
            }
            cleanupInteraction()
          }
          const cleanupInteraction = () => {
            window.removeEventListener('pointerdown', retry)
            window.removeEventListener('keydown', retry)
            window.removeEventListener('touchstart', retry)
          }
          window.addEventListener('pointerdown', retry, { once: true })
          window.addEventListener('keydown', retry, { once: true })
          window.addEventListener('touchstart', retry, { once: true })
        })
      }
    }

    tryPlay()

    return () => {
      disposed = true
      video.removeEventListener('error', onMediaError)
    }
  }, [skipVideo, failed])

  return (
    <>
      <div className="bg-poster" data-testid="bg-poster" aria-hidden="true" />
      <video
        ref={videoRef}
        className={`bg-video${skipVideo ? ' bg-video-skipped' : ''}${failed ? ' bg-video-failed' : ''}`}
        data-testid="bg-video"
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        aria-hidden="true"
        tabIndex={-1}
      >
        <source src={VIDEO_SRC} type="video/mp4" />
      </video>
      <div className="bg-scrim" aria-hidden="true" />
    </>
  )
}
