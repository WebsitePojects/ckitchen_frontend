import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { toast } from 'sonner'
import { useSubmitGuard } from '../../hooks/useSubmitGuard'
import { Button } from '../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Input } from '../ui/input'
import { errMsg } from '../users/userShared'

// Mirrors the server's 1..120 trimmed-length rule (PATCH /me/profile and /team/users/:id).
const NAME_MAX = 120

/**
 * Display-name editor shared by My profile (own name) and My team (a report's name).
 * The caller owns the request via `saveName`; it must reject on failure so the error shows inline.
 */
export default function EditNameDialog({
  open,
  currentName,
  onOpenChange,
  title,
  description,
  saveName,
}: {
  open: boolean
  currentName: string
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  saveName: (name: string) => Promise<void>
}) {
  const [name, setName] = useState(currentName)
  const [formError, setFormError] = useState<string | null>(null)
  const { pending, guard } = useSubmitGuard()

  // Re-seed on every open so a cancelled edit does not leak into the next one.
  useEffect(() => {
    if (open) {
      setName(currentName)
      setFormError(null)
    }
  }, [open, currentName])

  const trimmed = name.trim()
  const canSave = trimmed.length > 0 && trimmed !== currentName

  const submit = guard(async () => {
    if (!canSave) return
    setFormError(null)
    try {
      await saveName(trimmed)
      toast.success('Name updated')
      onOpenChange(false)
    } catch (err) {
      setFormError(errMsg(err, 'Could not update the name.'))
    }
  })

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    void submit()
  }

  return (
    // Closing mid-request would let a reopened dialog start a second live request for the same intent.
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <label htmlFor="edit-name-input" className="text-xs font-medium text-muted-foreground">
              Display name
            </label>
            <Input
              id="edit-name-input"
              className="h-11 sm:h-9"
              value={name}
              maxLength={NAME_MAX}
              required
              autoComplete="name"
              disabled={pending}
              onChange={(e) => setName(e.target.value)}
            />
            {formError && (
              <p role="alert" className="text-xs text-danger-text">
                {formError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending || !canSave} className="h-11 w-full sm:h-9 sm:w-auto">
              {pending ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
