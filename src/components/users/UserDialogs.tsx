import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { post, patch, put } from '../../lib/api'
import type { OutletSummary } from '../../context/OutletContext'
import { Switch } from '../ui/switch'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { PasswordInput } from '../ui/password-input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import type { InviteLinkInfo } from './InviteLinkDialog'
import { ROLES_V2, ROLE_LABEL } from './roles'
import { ADMIN_USERS_KEY, errMsg } from './userShared'
import type { AdminUser } from './userShared'

/** The "Resend invite" action only makes sense for an active account that never signed in with Clerk. */
export function canResendInvite(u: AdminUser, clerkEnabled: boolean): boolean {
  return clerkEnabled && u.clerkLinked === false && u.status === 'ACTIVE'
}

/**
 * Block/unblock and resend-invite actions shared by the Users table and the profile page.
 * Both are fired from menu items rather than a persistently disabled button, so a ref (not
 * state) is the guard: it is set synchronously and stops a second click landing before the
 * menu unmounts from double-blocking the account or sending two invitations.
 */
export function useUserAccountActions(onInviteLink: (invite: InviteLinkInfo) => void) {
  const queryClient = useQueryClient()
  const blockingIdsRef = useRef<Set<string>>(new Set())
  const invitingIdsRef = useRef<Set<string>>(new Set())

  async function toggleBlock(u: AdminUser) {
    if (blockingIdsRef.current.has(u.id)) return
    blockingIdsRef.current.add(u.id)
    const blocking = u.status === 'ACTIVE'
    try {
      await post(`/admin/users/${u.id}/${blocking ? 'block' : 'unblock'}`)
      toast.success(`${u.name} ${blocking ? 'blocked' : 'unblocked'}`)
      queryClient.invalidateQueries({ queryKey: ADMIN_USERS_KEY })
    } catch (err) {
      toast.error(errMsg(err, `Failed to ${blocking ? 'block' : 'unblock'} user.`))
    } finally {
      blockingIdsRef.current.delete(u.id)
    }
  }

  async function resendInvite(u: AdminUser) {
    if (invitingIdsRef.current.has(u.id)) return
    invitingIdsRef.current.add(u.id)
    try {
      const { data } = await post<{ inviteUrl?: string | null }>(`/admin/users/${u.id}/invite`)
      if (data?.inviteUrl) onInviteLink({ name: u.name, email: u.email, url: data.inviteUrl })
      else toast.success(`Invitation sent to ${u.email}`)
    } catch (err) {
      toast.error(errMsg(err, 'Failed to send the invitation.'))
    } finally {
      invitingIdsRef.current.delete(u.id)
    }
  }

  return { toggleBlock, resendInvite }
}

// ---------------------------------------------------------------------------
// Edit User dialog (name / email / role)
// ---------------------------------------------------------------------------

export function EditUserDialog({
  target,
  onOpenChange,
  onSaved,
}: {
  target: AdminUser | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (target) {
      setName(target.name)
      setEmail(target.email)
      setRole(target.role)
      setFormError(null)
    }
  }, [target])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (!target) return
    if (!name.trim() || !email.trim() || !role) {
      setFormError('Name, email, and role are required.')
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      await patch(`/admin/users/${target.id}`, { name: name.trim(), email: email.trim(), role })
      toast.success(`${name.trim()} updated`)
      onOpenChange(false)
      onSaved()
    } catch (err) {
      setFormError(errMsg(err, 'Failed to update user.'))
    } finally {
      setSubmitting(false)
    }
  }

  // A stray legacy (v1) role on the target user won't be in ROLES_V2 — surface
  // it anyway so the select shows the user's actual current role.
  const roleOptions = target && !ROLES_V2.includes(target.role) ? [target.role, ...ROLES_V2] : ROLES_V2

  return (
    <Dialog open={target != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit User</DialogTitle>
        </DialogHeader>
        {target && (
          <form onSubmit={handleSubmit} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} disabled={submitting} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Email</label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={submitting} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Role</label>
              <Select value={role} onValueChange={setRole} disabled={submitting}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roleOptions.map((r) => (
                    <SelectItem key={r} value={r}>
                      {ROLE_LABEL[r] ?? r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {formError && <p className="text-xs text-danger-text">{formError}</p>}
            <DialogFooter>
              <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                {submitting ? 'Saving…' : 'Save Changes'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Reset Password dialog
// ---------------------------------------------------------------------------

export function ResetPasswordDialog({
  target,
  onOpenChange,
}: {
  target: AdminUser | null
  onOpenChange: (open: boolean) => void
}) {
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (target) {
      setPassword('')
      setFormError(null)
    }
  }, [target])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (!target) return
    if (password.length < 8) {
      setFormError('Password must be at least 8 characters.')
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      await post(`/admin/users/${target.id}/reset-password`, { password })
      toast.success(`Password reset for ${target.name}`, { description: 'They have been signed out of every active session.' })
      setPassword('')
      onOpenChange(false)
    } catch (err) {
      setFormError(errMsg(err, 'Failed to reset password.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={target != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Reset Password</DialogTitle>
        </DialogHeader>
        {target && (
          <form onSubmit={handleSubmit} className="space-y-4 pt-2">
            <p className="text-xs text-muted-foreground">
              Setting a new password for <span className="text-foreground">{target.email}</span> immediately signs
              them out of all active sessions.
            </p>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">New password</label>
              <PasswordInput
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submitting}
                placeholder="Min. 8 characters"
                autoComplete="new-password"
              />
            </div>
            {formError && <p className="text-xs text-danger-text">{formError}</p>}
            <DialogFooter>
              <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                {submitting ? 'Resetting…' : 'Reset Password'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Outlet Access dialog
// ---------------------------------------------------------------------------

export function OutletAccessDialog({
  target,
  outlets,
  onOpenChange,
  onSaved,
}: {
  target: AdminUser | null
  outlets: OutletSummary[]
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [selected, setSelected] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (target) {
      setSelected(target.outletIds)
      setFormError(null)
    }
  }, [target])

  async function handleSave() {
    if (submitting) return
    if (!target) return
    setSubmitting(true)
    setFormError(null)
    try {
      await put(`/admin/users/${target.id}/outlets`, { outlet_ids: selected })
      toast.success(`Outlet access updated for ${target.name}`)
      onOpenChange(false)
      onSaved()
    } catch (err) {
      setFormError(errMsg(err, 'Failed to update outlet access.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={target != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Outlet Access</DialogTitle>
        </DialogHeader>
        {target && (
          <div className="space-y-4 pt-2">
            <p className="text-xs text-muted-foreground">
              Outlets <span className="text-foreground">{target.name}</span> may act in.
            </p>
            <div className="max-h-64 space-y-1 overflow-y-auto rounded-md border border-border p-2">
              {outlets.length === 0 && <p className="px-1 py-2 text-xs text-muted-foreground">No outlets configured.</p>}
              {outlets.map((o) => {
                const checked = selected.includes(o.id)
                return (
                  <label
                    key={o.id}
                    className="flex cursor-pointer items-center justify-between gap-3 rounded px-2 py-1.5 hover:bg-card/40"
                  >
                    <span className="text-sm text-foreground">
                      {o.name} <span className="text-xs text-muted-foreground">({o.code})</span>
                    </span>
                    <Switch
                      checked={checked}
                      disabled={submitting}
                      onCheckedChange={(v) =>
                        setSelected((prev) => (v ? [...prev, o.id] : prev.filter((id) => id !== o.id)))
                      }
                    />
                  </label>
                )
              })}
            </div>
            {formError && <p className="text-xs text-danger-text">{formError}</p>}
            <DialogFooter>
              <Button onClick={handleSave} disabled={submitting} className="w-full sm:w-auto">
                {submitting ? 'Saving…' : 'Save Access'}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
