import type { CSSProperties, ReactNode } from 'react'
import { useInPageTitle } from '../layout/PageHeaderContext'

interface PageHeroProps {
  eyebrow: string
  /** May carry one accent word: `<em className="not-italic text-ink-accent">one</em>`. */
  title: ReactNode
  lead: string
  /** Buttons / controls rendered on the right. */
  actions?: ReactNode
}

/** Entrance stagger step; small enough that the whole hero settles in under half a second. */
const STAGGER_MS = 80
const delay = (step: number): CSSProperties => ({ animationDelay: `${step * STAGGER_MS}ms` })

/**
 * Banner variant of PageHeader for landing pages: themed constellation art behind the page's
 * single h1. The art exists as one composition rendered for light and dark (public/art, from
 * scripts/gen-brand-assets.py); Tailwind's `dark:` variant shows the matching one, so nothing
 * flashes. Like PageHeader it claims the h1 so the Topbar shows only the breadcrumb.
 */
export default function PageHero({ eyebrow, title, lead, actions }: PageHeroProps) {
  useInPageTitle()

  return (
    <header className="relative isolate overflow-hidden rounded-xl border border-border bg-card">
      <img
        src="/art/hero-light.webp"
        alt=""
        aria-hidden
        className="absolute inset-0 -z-20 block h-full w-full object-cover object-right dark:hidden"
      />
      <img
        src="/art/hero-dark.webp"
        alt=""
        aria-hidden
        className="absolute inset-0 -z-20 hidden h-full w-full object-cover object-right dark:block"
      />
      {/* Scrim on the text side keeps the copy at 4.5:1 wherever a thread strays under it. */}
      <span
        aria-hidden
        className="absolute inset-0 -z-10 bg-gradient-to-r from-background via-background/75 to-transparent"
      />
      <div className="flex min-h-[9rem] flex-wrap items-end justify-between gap-x-6 gap-y-4 p-5 sm:min-h-[11rem] sm:p-7">
        <div className="min-w-0 max-w-2xl">
          <p className="eyebrow motion-safe:animate-fade-in-up" style={delay(0)}>
            {eyebrow}
          </p>
          <h1 className="display-title mt-2 motion-safe:animate-fade-in-up" style={delay(1)}>
            {title}
          </h1>
          <p
            className="mt-2 text-sm text-muted-foreground motion-safe:animate-fade-in-up sm:text-[0.95rem]"
            style={delay(2)}
          >
            {lead}
          </p>
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 motion-safe:animate-fade-in-up" style={delay(3)}>
            {actions}
          </div>
        )}
      </div>
    </header>
  )
}
