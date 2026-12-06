import { useEffect, useRef, useState } from 'react'

interface TaglineRevealProps {
  text: string
}

/**
 * Word-by-word scroll reveal section (B11).
 * Words start at 30% opacity and illuminate in reading order via IntersectionObserver.
 * Respects prefers-reduced-motion by showing full contrast immediately.
 */
export function TaglineReveal({ text }: TaglineRevealProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const words = text.split(' ')
  const [revealedCount, setRevealedCount] = useState(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? words.length
      : 0,
  )

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return
    }

    const el = containerRef.current
    if (!el) return

    let timer: ReturnType<typeof setInterval> | null = null

    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            timer = setInterval(() => {
              setRevealedCount(prev => {
                if (prev >= words.length) {
                  if (timer) clearInterval(timer)
                  return prev
                }
                return prev + 1
              })
            }, 65)
            observer.disconnect()
          }
        }
      },
      { threshold: 0.35 },
    )

    observer.observe(el)

    return () => {
      observer.disconnect()
      if (timer) clearInterval(timer)
    }
  }, [words.length])

  return (
    <section
      ref={containerRef}
      aria-label="Core value proposition"
      className="my-12 md:my-16 rounded-2xl border border-[#1E3A8A] bg-white px-6 py-10 md:px-12 md:py-16 shadow-[4px_4px_0px_#1E3A8A]"
    >
      <p className="heading-3 max-w-[680px] text-[#0F172A]">
        {words.map((word, idx) => {
          const active = idx < revealedCount
          return (
            <span
              key={`${word}-${idx}`}
              className={`inline-block mr-2 transition-opacity duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                active ? 'opacity-100' : 'opacity-30'
              }`}
            >
              {word}
            </span>
          )
        })}
      </p>
    </section>
  )
}
