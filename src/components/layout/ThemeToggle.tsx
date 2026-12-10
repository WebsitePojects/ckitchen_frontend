import { useTheme } from 'next-themes'
import { useEffect, useId, useState } from 'react'
import { cn } from '../../lib/utils'
import { wipeTheme, type WipeOrigin } from '../../lib/theme-wipe'
import '../../styles/theme-wipe.css'

/**
 * Applies a theme with a liquid wipe that spreads from `origin` (the control the user clicked).
 * Defaults to the top-right (toggle/menu corner). Instant when the browser lacks View
 * Transitions or the user prefers reduced motion.
 */
export function useThemeSwitch() {
  const { theme, resolvedTheme, setTheme } = useTheme()

  function switchTo(next: 'light' | 'dark' | 'system', origin?: WipeOrigin) {
    const resolvedNext =
      next === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : next
    const apply = () => {
      // next-themes flips the class in an effect, after the view-transition snapshot is taken.
      // Flip it here so the new frame is already themed; next-themes then persists the choice
      // and re-applies the same class (a no-op).
      document.documentElement.classList.toggle('dark', resolvedNext === 'dark')
      setTheme(next)
    }

    if (resolvedNext === resolvedTheme) apply()
    else wipeTheme(apply, origin)
  }

  return { theme, resolvedTheme, switchTo }
}

/** Centre point of the event's element — the wipe origin for a clicked control. */
export function eventOrigin(e: { currentTarget: HTMLElement }): WipeOrigin {
  const r = e.currentTarget.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

const SUN_RAYS = Array.from({ length: 8 }, (_, index) => (index * Math.PI) / 4)

/** One-click light/dark switch: a sun that turns anticlockwise into a crescent moon, and back. */
export default function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, switchTo } = useThemeSwitch()
  // The toggle renders in the header and on the auth page; a shared mask id would collide.
  const maskId = useId()
  // next-themes resolves the theme after mount; render a stable icon until then.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const isDark = mounted && resolvedTheme === 'dark'

  return (
    <button
      type="button"
      onClick={(e) => switchTo(isDark ? 'light' : 'dark', eventOrigin(e))}
      className={cn(
        'orion-theme-toggle grid h-ws-control w-ws-control place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-ink-accent',
        className,
      )}
      data-testid="theme-toggle"
      data-dark={isDark}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        className="h-[22px] w-[22px]"
        aria-hidden="true"
      >
        <mask id={maskId}>
          <rect x="-12" y="-12" width="48" height="48" fill="white" stroke="none" />
          <circle className="moon-cut" cx="12" cy="12" r="4.2" fill="black" stroke="none" />
        </mask>
        <circle
          className="sun-core"
          cx="12"
          cy="12"
          r="4.4"
          fill="currentColor"
          stroke="none"
          mask={`url(#${maskId})`}
        />
        <g className="sun-rays">
          {SUN_RAYS.map((angle) => (
            <line
              key={angle}
              x1={12 + Math.cos(angle) * 7.6}
              y1={12 + Math.sin(angle) * 7.6}
              x2={12 + Math.cos(angle) * 9.8}
              y2={12 + Math.sin(angle) * 9.8}
            />
          ))}
        </g>
      </svg>
    </button>
  )
}
