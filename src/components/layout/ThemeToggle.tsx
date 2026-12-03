import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useEffect, useState } from 'react'
import { cn } from '../../lib/utils'

type DocumentWithTransitions = Document & {
  startViewTransition?: (update: () => void) => unknown
}

/** Where the reveal circle grows from. Defaults to the top-right (toggle/menu corner). */
type Origin = { x: number; y: number }

/**
 * Applies a theme with an expanding-circle reveal that grows from `origin` (the control the
 * user clicked), via the View Transitions API — the new theme wipes over the old one.
 * Instant when the browser lacks View Transitions or the user prefers reduced motion.
 */
export function useThemeSwitch() {
  const { theme, resolvedTheme, setTheme } = useTheme()

  function switchTo(next: 'light' | 'dark' | 'system', origin?: Origin) {
    const resolvedNext =
      next === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : next
    const apply = () => {
      // Set the class ourselves so the new frame is ready inside the transition callback;
      // next-themes then persists the choice and re-applies the same class (a no-op).
      document.documentElement.classList.toggle('dark', resolvedNext === 'dark')
      setTheme(next)
    }

    const doc = document as DocumentWithTransitions
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!doc.startViewTransition || reduced || resolvedNext === resolvedTheme) {
      apply()
      return
    }
    // Seed the reveal circle: centre = click point, radius = farthest viewport corner so it
    // covers the screen. index.css reads these vars in the ::view-transition-new keyframes.
    const x = origin?.x ?? window.innerWidth - 48
    const y = origin?.y ?? 48
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
    const root = document.documentElement.style
    root.setProperty('--theme-x', `${x}px`)
    root.setProperty('--theme-y', `${y}px`)
    root.setProperty('--theme-r', `${r}px`)
    doc.startViewTransition(apply)
  }

  return { theme, resolvedTheme, switchTo }
}

/** Centre point of the event's element — the reveal origin for a clicked control. */
export function eventOrigin(e: { currentTarget: HTMLElement }): Origin {
  const r = e.currentTarget.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

/** One-click light/dark switch for the header (Light/Dark/System lives in the person menu). */
export default function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, switchTo } = useThemeSwitch()
  // next-themes resolves the theme after mount; render a stable icon until then.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const isDark = mounted && resolvedTheme === 'dark'

  return (
    <button
      type="button"
      onClick={(e) => switchTo(isDark ? 'light' : 'dark', eventOrigin(e))}
      className={cn(
        'grid h-ws-control w-ws-control place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground',
        className,
      )}
      data-testid="theme-toggle"
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      {isDark ? <Moon className="h-[18px] w-[18px]" aria-hidden /> : <Sun className="h-[18px] w-[18px]" aria-hidden />}
    </button>
  )
}
