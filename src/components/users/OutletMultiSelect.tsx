import { useMemo, useState } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import type { OutletSummary } from '../../context/OutletContext'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Input } from '../ui/input'

/** Lists longer than this focus the search box on open; shorter ones skip it so phones do not pop the keyboard. */
const AUTOFOCUS_SEARCH_THRESHOLD = 8

/**
 * Outlet picker used by the New User and join-link forms.
 *
 * It is a modal, not a dropdown, because people usually pick several outlets and a menu
 * closes after every pick. Edits go to a local draft so Cancel/Escape can undo them;
 * the parent only sees the result when Done is pressed.
 */
export default function OutletMultiSelect({
  outlets,
  selected,
  onChange,
  disabled,
}: {
  outlets: OutletSummary[]
  selected: string[]
  onChange: (ids: string[]) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string[]>([])
  const [query, setQuery] = useState('')

  const trimmedQuery = query.trim()
  const visible = useMemo(() => {
    const needle = trimmedQuery.toLowerCase()
    if (!needle) return outlets
    return outlets.filter(
      (o) => o.name.toLowerCase().includes(needle) || o.code.toLowerCase().includes(needle),
    )
  }, [outlets, trimmedQuery])

  const allVisibleSelected = visible.every((o) => draft.includes(o.id))
  const noneVisibleSelected = visible.every((o) => !draft.includes(o.id))

  function openPicker() {
    setDraft(selected)
    setQuery('')
    setOpen(true)
  }

  function toggle(id: string) {
    setDraft((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  function selectVisible() {
    setDraft((prev) => {
      const next = new Set(prev)
      visible.forEach((o) => next.add(o.id))
      return [...next]
    })
  }

  function clearVisible() {
    const visibleIds = new Set(visible.map((o) => o.id))
    setDraft((prev) => prev.filter((id) => !visibleIds.has(id)))
  }

  function done() {
    // Emit in outlet order, not click order, so the stored list is stable.
    onChange(outlets.filter((o) => draft.includes(o.id)).map((o) => o.id))
    setOpen(false)
  }

  const selectedOutlets = outlets.filter((o) => selected.includes(o.id))
  const label =
    outlets.length === 0
      ? 'No outlets configured'
      : selected.length === 0
        ? 'No outlet access'
        : selected.length === outlets.length
          ? 'All outlets'
          : selectedOutlets.length > 0 && selectedOutlets.length <= 2
            ? selectedOutlets.map((o) => o.name).join(', ')
            : `${selected.length} outlet${selected.length === 1 ? '' : 's'}`

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="w-full justify-between font-normal"
        aria-haspopup="dialog"
        disabled={disabled || outlets.length === 0}
        onClick={openPicker}
      >
        <span className="truncate">{label}</span>
        <ChevronRight className="h-4 w-4 opacity-60" aria-hidden />
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-md">
          <DialogHeader className="px-5 pt-5 pb-3">
            <DialogTitle>Outlet access</DialogTitle>
            <DialogDescription>Choose which outlets this person can see.</DialogDescription>
          </DialogHeader>

          <div className="relative px-5 pb-3">
            <Search
              className="pointer-events-none absolute left-8 top-2.5 h-4 w-4 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              className="pl-9"
              placeholder="Search by name or code"
              aria-label="Search outlets"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus={outlets.length > AUTOFOCUS_SEARCH_THRESHOLD}
            />
          </div>

          <div className="flex items-center gap-2 px-5 pb-2">
            <span className="text-xs text-muted-foreground">
              {draft.length} of {outlets.length} selected
            </span>
            <div className="ml-auto flex gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={visible.length === 0 || allVisibleSelected}
                onClick={selectVisible}
              >
                Select all
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={visible.length === 0 || noneVisibleSelected}
                onClick={clearVisible}
              >
                Clear
              </Button>
            </div>
          </div>

          <ul role="list" className="min-h-0 flex-1 overflow-y-auto border-y border-border px-2 py-1">
            {visible.length === 0 ? (
              <li className="px-3 py-4 text-sm text-muted-foreground">
                No outlet matches "{trimmedQuery}".
              </li>
            ) : (
              visible.map((o) => {
                const checked = draft.includes(o.id)
                return (
                  <li key={o.id}>
                    <label
                      className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md px-3 py-2 hover:bg-accent ${
                        checked ? 'bg-accent/60' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0 accent-primary"
                        checked={checked}
                        onChange={() => toggle(o.id)}
                      />
                      <span className="text-sm text-foreground">{o.name}</span>
                      <span className="ml-auto text-xs text-muted-foreground">{o.code}</span>
                    </label>
                  </li>
                )
              })
            )}
          </ul>

          <DialogFooter className="gap-2 px-5 py-3 sm:space-x-0">
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="button" className="w-full sm:w-auto" onClick={done}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
