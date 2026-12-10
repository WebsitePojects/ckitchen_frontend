import { PLATFORM_NAME } from '../../lib/branding'
import { cn } from '../../lib/utils'

/**
 * Orion mark: an orbit ring (currentColor) with the three belt stars of the Orion
 * constellation on its diagonal (accent). Inline SVG so it inherits theme colour and
 * needs no asset request; the same geometry is the favicon (public/ck-icon.svg).
 */
function OrionMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden>
      {/* Orbit = the "O"; frames the mark. */}
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.4" opacity="0.4" />
      {/* Orion's belt as three linked stars — reads at once as the constellation and as
          multiple outlets wired into one. Centre star largest for a clear focal point. */}
      <path d="M8 16 L12 12 L16 8" className="stroke-ink-accent" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="16" r="1.55" className="fill-ink-accent" />
      <circle cx="12" cy="12" r="2.15" className="fill-ink-accent" />
      <circle cx="16" cy="8" r="1.55" className="fill-ink-accent" />
    </svg>
  )
}

/** Product mark + name. One component so the sidebar, top bar and auth pages never disagree. */
export default function Wordmark({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-foreground', className)}>
      <OrionMark className="h-6 w-6 shrink-0" />
      {!compact && (
        <span className="font-display text-ws-section font-semibold uppercase leading-none tracking-[0.14em]">
          {PLATFORM_NAME}
        </span>
      )}
    </span>
  )
}
