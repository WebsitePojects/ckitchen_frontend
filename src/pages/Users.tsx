import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Users as UsersIcon,
  ShieldCheck,
  ShieldOff,
  KeyRound,
  UserCog,
  Check,
  Ban,
  Unlock,
  Lock,
  Timer,
  Globe,
  CalendarClock,
  BellRing,
  MoreVertical,
  Pencil,
  MapPin,
  UserRound,
  Plus,
  Send,
} from 'lucide-react'
import { get, post, put } from '../lib/api'
import { useAuth } from '../auth/AuthContext'
import { hasRole } from '../auth/access'
import { useOutlet } from '../context/OutletContext'
import type { OutletSummary } from '../context/OutletContext'
import { NAV_GROUPS } from '../components/layout/nav-items'
import PageContainer from '../components/layout/PageContainer'
import PageHeader from '../components/common/PageHeader'
import KpiCard from '../components/common/KpiCard'
import KpiRibbon from '../components/common/KpiRibbon'
import EmptyState from '../components/common/EmptyState'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs'
import { Badge } from '../components/ui/badge'
import { Switch } from '../components/ui/switch'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { PasswordInput } from '../components/ui/password-input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table'
import { Avatar, AvatarFallback } from '../components/ui/avatar'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu'
import { cn } from '../lib/utils'
import InviteLinkDialog, { type InviteLinkInfo } from '../components/users/InviteLinkDialog'
import JoinLinksPanel, { CreateJoinLinkDialog } from '../components/users/JoinLinksPanel'
import OutletMultiSelect from '../components/users/OutletMultiSelect'
import { ROLES_V2, ROLE_LABEL } from '../components/users/roles'
import {
  EditUserDialog,
  OutletAccessDialog,
  ResetPasswordDialog,
  canResendInvite,
  useUserAccountActions,
} from '../components/users/UserDialogs'
import {
  ADMIN_USERS_KEY,
  ROLE_CLASS,
  ROLE_CLASS_FALLBACK,
  errMsg,
  fmtLastLogin,
  initials,
} from '../components/users/userShared'
import type { AdminUser } from '../components/users/userShared'

// ---------------------------------------------------------------------------
// Types (AdminUser lives in components/users/userShared.ts)
// ---------------------------------------------------------------------------

interface RbacEntry {
  role: string
  pageKey: string
  allowed: boolean
}

interface RbacResponse {
  roles: string[]
  pages: string[]
  entries: RbacEntry[]
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SECURITY_CONTROLS = [
  { id: '2fa', icon: ShieldCheck, label: 'Two-Factor Authentication (2FA)', desc: 'Require a second factor at login.', on: false },
  { id: 'timeout', icon: Timer, label: 'Session Timeout', desc: 'Auto sign-out after inactivity.', on: true },
  { id: 'ip', icon: Globe, label: 'Restrict IP Access', desc: 'Allow sign-in only from approved networks.', on: false },
  { id: 'expiry', icon: CalendarClock, label: 'Password Expiry', desc: 'Force a password reset every 90 days.', on: false },
  { id: 'alerts', icon: BellRing, label: 'Login Alerts', desc: 'Notify on sign-in from a new device.', on: true },
]

// Pages OWNER must always retain access to — mirrors the backend's fail-closed
// guard (ckitchen_backend src/modules/admin/rbac-defaults.ts OWNER_PROTECTED_PAGES).
// Rendered locked-on in the matrix regardless of what the (possibly empty,
// not-yet-seeded) entries array says.
const OWNER_PROTECTED_PAGES: readonly string[] = ['/users', '/settings']

// Readable page labels — reuse the sidebar's nav labels where a page has one;
// fall back to a title-cased path segment for matrix-only pages (e.g. '/tv',
// which is deliberately not in the nav — see nav-items.ts).
const NAV_LABELS: Record<string, string> = Object.fromEntries(
  NAV_GROUPS.flatMap((g) => g.items.map((i) => [i.to, i.label] as const)),
)
const EXTRA_PAGE_LABELS: Record<string, string> = { '/tv': 'TV Display Board' }

function pageLabel(pageKey: string): string {
  if (pageKey === '/') return 'Dashboard'
  return (
    NAV_LABELS[pageKey] ??
    EXTRA_PAGE_LABELS[pageKey] ??
    pageKey
      .replace(/^\//, '')
      .replace(/-/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
  )
}

// ---------------------------------------------------------------------------
// New User dialog
// ---------------------------------------------------------------------------

function CreateUserDialog({
  outlets,
  onCreated,
  onInviteLink,
}: {
  outlets: OutletSummary[]
  onCreated: () => void
  onInviteLink: (invite: InviteLinkInfo) => void
}) {
  // With Clerk sign-in, staff get an email invitation and sign in with Google or email,
  // so no password is needed; without it, the owner still sets one.
  const { clerkEnabled } = useAuth()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<string>('OUTLET_MANAGER')
  const [password, setPassword] = useState('')
  const [outletIds, setOutletIds] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  function reset() {
    setName('')
    setEmail('')
    setRole('OUTLET_MANAGER')
    setPassword('')
    setOutletIds([])
    setFormError(null)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    const needsPassword = !clerkEnabled || password.length > 0
    if (!name.trim() || !email.trim() || !role || (needsPassword && password.length < 8)) {
      setFormError(
        clerkEnabled
          ? 'Name, email and role are required (a password, if you set one, needs 8+ characters).'
          : 'Name, email, role, and an 8+ character password are required.',
      )
      return
    }
    setFormError(null)
    setSubmitting(true)
    try {
      const { data } = await post<{ invitation?: 'sent' | 'failed' | 'not_configured'; inviteUrl?: string | null }>('/admin/users', {
        name: name.trim(),
        email: email.trim(),
        role,
        ...(password ? { password } : {}),
        outlet_ids: outletIds,
      })
      if (data?.invitation === 'sent' && data.inviteUrl) {
        onInviteLink({ name: name.trim(), email: email.trim(), url: data.inviteUrl })
      } else if (data?.invitation === 'sent') {
        toast.success(`${name.trim()} added`, { description: `Invitation emailed to ${email.trim()}.` })
      } else if (data?.invitation === 'failed') {
        toast.warning(`${name.trim()} added, but the invitation email failed`, {
          description: 'Use "Resend invite" from their row in a moment.',
        })
      } else {
        toast.success(`${name.trim()} created`)
      }
      setOpen(false)
      reset()
      onCreated()
    } catch (err) {
      setFormError(errMsg(err, 'Failed to create user.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) reset()
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant={clerkEnabled ? 'outline' : 'default'} className="gap-1.5">
          <Plus className="h-4 w-4" />
          {clerkEnabled ? 'Add by email' : 'New User'}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New User</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} disabled={submitting} placeholder="e.g. Juan dela Cruz" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Email</label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={submitting} placeholder="name@company.com" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Role</label>
            <Select value={role} onValueChange={setRole} disabled={submitting}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES_V2.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r] ?? r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Password{clerkEnabled ? ' (optional)' : ''}
            </label>
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              placeholder={clerkEnabled ? 'Leave blank: they sign in with Google or email' : 'Min. 8 characters'}
              autoComplete="new-password"
            />
            {clerkEnabled && (
              <p className="text-[11px] text-muted-foreground">
                They'll get an email invitation. Only set a password for IT break-glass accounts.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Outlet access</label>
            <OutletMultiSelect outlets={outlets} selected={outletIds} onChange={setOutletIds} disabled={submitting} />
          </div>
          {formError && <p className="text-xs text-danger-text">{formError}</p>}
          <DialogFooter>
            <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
              {submitting ? 'Creating…' : 'Create User'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Permissions Matrix tab (Task 2 — real RBAC editor)
// ---------------------------------------------------------------------------

function PermissionsMatrix() {
  const queryClient = useQueryClient()
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'rbac'],
    queryFn: async () => (await get<RbacResponse>('/admin/rbac')).data,
  })

  const allowedMap = useMemo(() => {
    const m = new Map<string, boolean>()
    for (const e of data?.entries ?? []) m.set(`${e.role}|${e.pageKey}`, e.allowed)
    return m
  }, [data])

  // Per-cell in-flight guard — each Switch had no pending state at all, so a
  // rapid double-toggle on one cell could fire two overlapping PUTs and race
  // the optimistic-update/rollback below. Set<string> keyed by "role|pageKey".
  const [pendingCells, setPendingCells] = useState<Set<string>>(new Set())

  async function toggle(role: string, pageKey: string, next: boolean) {
    const cellKey = `${role}|${pageKey}`
    let alreadyPending = false
    setPendingCells(prev => {
      if (prev.has(cellKey)) {
        alreadyPending = true
        return prev
      }
      return new Set(prev).add(cellKey)
    })
    if (alreadyPending) return

    const previous = queryClient.getQueryData<RbacResponse>(['admin', 'rbac'])

    // Optimistic update
    queryClient.setQueryData<RbacResponse>(['admin', 'rbac'], (old) => {
      if (!old) return old
      const exists = old.entries.some((e) => e.role === role && e.pageKey === pageKey)
      const entries = exists
        ? old.entries.map((e) => (e.role === role && e.pageKey === pageKey ? { ...e, allowed: next } : e))
        : [...old.entries, { role, pageKey, allowed: next }]
      return { ...old, entries }
    })

    try {
      // NOTE: the live backend (ckitchen_backend src/modules/admin/routes.ts
      // rbacPutSchema) validates the request body as a bare array of entries,
      // NOT `{ entries: [...] }` — matched here against the actual route, not
      // the (differently-shaped) spec draft.
      const res = await put<RbacResponse>('/admin/rbac', [{ role, pageKey, allowed: next }])
      queryClient.setQueryData(['admin', 'rbac'], res.data)
    } catch (err) {
      queryClient.setQueryData(['admin', 'rbac'], previous)
      toast.error(errMsg(err, 'Failed to update permission.'))
    } finally {
      setPendingCells(prev => {
        const nextSet = new Set(prev)
        nextSet.delete(cellKey)
        return nextSet
      })
    }
  }

  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <CardTitle className="text-base text-foreground">Permissions Matrix</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto px-0">
        {isLoading ? (
          <p className="p-6 text-sm text-muted-foreground">Loading permissions…</p>
        ) : error ? (
          <p className="p-6 text-sm text-danger-text">{errMsg(error, 'Failed to load the permissions matrix.')}</p>
        ) : !data ? null : (
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="min-w-[10rem]">Page</TableHead>
                {data.roles.map((r) => (
                  <TableHead key={r} className="text-center text-xs">
                    {ROLE_LABEL[r] ?? r}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.pages.map((p) => (
                <TableRow key={p} className="border-border">
                  <TableCell className="font-medium text-foreground">
                    {pageLabel(p)}
                    <span className="block font-mono text-[10px] text-muted-foreground">{p}</span>
                  </TableCell>
                  {data.roles.map((r) => {
                    const locked = r === 'OWNER' && OWNER_PROTECTED_PAGES.includes(p)
                    const checked = locked ? true : allowedMap.get(`${r}|${p}`) ?? false
                    const cellPending = pendingCells.has(`${r}|${p}`)
                    return (
                      <TableCell key={r} className="text-center">
                        <Switch
                          checked={checked}
                          disabled={locked || cellPending}
                          onCheckedChange={(v) => toggle(r, p, v)}
                          aria-label={`${ROLE_LABEL[r] ?? r} — ${pageLabel(p)}`}
                        />
                      </TableCell>
                    )
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      {data && data.entries.length === 0 && (
        <p className="px-6 pb-4 text-xs text-muted-foreground">
          No permissions have been saved yet — every switch below defaults to off (except OWNER's locked admin
          pages) until you toggle and save one.
        </p>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Users page
// ---------------------------------------------------------------------------

export default function Users() {
  const { user, clerkEnabled } = useAuth()
  const isOwner = hasRole(user?.role, ['OWNER'])
  const { outlets } = useOutlet()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()

  const {
    data: users = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ADMIN_USERS_KEY,
    queryFn: async () => (await get<AdminUser[]>('/admin/users')).data,
    enabled: isOwner,
  })

  const [editTarget, setEditTarget] = useState<AdminUser | null>(null)
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null)
  const [outletTarget, setOutletTarget] = useState<AdminUser | null>(null)

  const [security, setSecurity] = useState(() =>
    Object.fromEntries(SECURITY_CONTROLS.map((c) => [c.id, c.on])) as Record<string, boolean>,
  )

  function invalidateUsers() {
    queryClient.invalidateQueries({ queryKey: ADMIN_USERS_KEY })
  }

  // Private sign-up link from the last invite, shown once in InviteLinkDialog.
  const [inviteLink, setInviteLink] = useState<InviteLinkInfo | null>(null)
  const { toggleBlock, resendInvite } = useUserAccountActions(setInviteLink)

  const kpi = useMemo(
    () => ({
      total: users.length,
      active: users.filter((u) => u.status === 'ACTIVE').length,
      blocked: users.filter((u) => u.status === 'BLOCKED').length,
      roles: new Set(users.map((u) => u.role)).size,
    }),
    [users],
  )

  // Non-OWNER: denied state, mirrors AuditTrail.tsx's !canView pattern. The
  // backend gates every /admin/* route to OWNER anyway (403), so there is
  // nothing useful to fetch/render for anyone else.
  if (!isOwner) {
    return (
      <PageContainer>
        <PageHeader title="Users & Roles" subtitle="Accounts, permissions and security controls" />
        <EmptyState
          icon={ShieldOff}
          title="OWNER access required"
          description="Only OWNER accounts can manage users, roles, and permissions."
        />
      </PageContainer>
    )
  }

  return (
    <PageContainer>
      <PageHeader
        title="Users & Roles"
        subtitle="Accounts, permissions and security controls"
        actions={
          <div className="flex flex-wrap gap-2">
            {clerkEnabled && <CreateJoinLinkDialog outlets={outlets} />}
            <CreateUserDialog outlets={outlets} onCreated={invalidateUsers} onInviteLink={setInviteLink} />
          </div>
        }
      />

      <KpiRibbon loading={isLoading}>
        <KpiCard icon={UsersIcon} label="Total Users" value={kpi.total} />
        <KpiCard icon={Check} label="Active" value={kpi.active} />
        <KpiCard icon={Ban} label="Blocked" value={kpi.blocked} />
        <KpiCard icon={UserCog} label="Roles" value={kpi.roles} />
      </KpiRibbon>

      <Tabs defaultValue={searchParams.get('tab') === 'matrix' ? 'matrix' : 'users'} className="w-full">
        <TabsList className="bg-card">
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="matrix">Permissions Matrix</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
        </TabsList>

        {/* Users */}
        <TabsContent value="users" className="mt-4 space-y-4">
          {clerkEnabled && <JoinLinksPanel />}
          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-base text-foreground">Team</CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              {isLoading ? (
                <p className="p-6 text-sm text-muted-foreground">Loading users…</p>
              ) : error ? (
                <p className="p-6 text-sm text-danger-text">{errMsg(error, 'Failed to load users.')}</p>
              ) : users.length === 0 ? (
                <EmptyState icon={UsersIcon} title="No users yet" description="Create the first account with New User." />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="border-border hover:bg-transparent">
                      <TableHead>Name</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Last login</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {users.map((u) => {
                      const isYou = user?.id === u.id
                      const active = u.status === 'ACTIVE'
                      return (
                        <TableRow key={u.id} className="border-border">
                          <TableCell>
                            <div className="flex items-center gap-3">
                              <Avatar className="h-8 w-8">
                                <AvatarFallback className="bg-emerald-500/15 text-xs font-semibold text-ink-accent">
                                  {initials(u.name)}
                                </AvatarFallback>
                              </Avatar>
                              <span className="font-medium text-foreground">
                                <Link to={`/users/${u.id}`} className="hover:underline">
                                  {u.name}
                                </Link>
                                {isYou && <span className="ml-2 text-xs text-ink-accent">(you)</span>}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{u.email}</TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={ROLE_CLASS[u.role] ?? ROLE_CLASS_FALLBACK}
                            >
                              {ROLE_LABEL[u.role] ?? u.role}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <span className={cn('inline-flex items-center gap-1.5 text-sm', active ? 'text-ink-accent' : 'text-danger-text')}>
                              <span className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-emerald-400' : 'bg-red-400')} />
                              {active ? 'Active' : 'Blocked'}
                            </span>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{fmtLastLogin(u.lastLoginAt)}</TableCell>
                          <TableCell>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8">
                                  <MoreVertical className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem asChild>
                                  <Link to={`/users/${u.id}`}>
                                    <UserRound className="h-3.5 w-3.5" /> View profile
                                  </Link>
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setEditTarget(u)}>
                                  <Pencil className="h-3.5 w-3.5" /> Edit
                                </DropdownMenuItem>
                                {canResendInvite(u, clerkEnabled) && (
                                  <DropdownMenuItem onClick={() => void resendInvite(u)}>
                                    <Send className="h-3.5 w-3.5" /> Resend invite
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem onClick={() => setResetTarget(u)}>
                                  <KeyRound className="h-3.5 w-3.5" /> Reset password
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setOutletTarget(u)}>
                                  <MapPin className="h-3.5 w-3.5" /> Outlet access
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onClick={() => void toggleBlock(u)}
                                  className={active ? 'text-danger-text focus:text-danger-text' : 'text-ink-accent focus:text-ink-accent'}
                                >
                                  {active ? (
                                    <>
                                      <Ban className="h-3.5 w-3.5" /> Block
                                    </>
                                  ) : (
                                    <>
                                      <Unlock className="h-3.5 w-3.5" /> Unblock
                                    </>
                                  )}
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Permissions matrix */}
        <TabsContent value="matrix" className="mt-4">
          <PermissionsMatrix />
        </TabsContent>

        {/* Security */}
        <TabsContent value="security" className="mt-4">
          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base text-foreground">
                <Lock className="h-4 w-4 text-emerald-500" /> Security Controls
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              {SECURITY_CONTROLS.map((c) => {
                const Icon = c.icon
                return (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-4 rounded-lg border border-transparent px-2 py-3 hover:border-border hover:bg-card/40"
                  >
                    <div className="flex items-start gap-3">
                      <Icon className="mt-0.5 h-5 w-5 text-muted-foreground" />
                      <div>
                        <p className="text-sm font-medium text-foreground">{c.label}</p>
                        <p className="text-xs text-muted-foreground">{c.desc}</p>
                      </div>
                    </div>
                    <Switch
                      checked={security[c.id]}
                      onCheckedChange={(v) => setSecurity((s) => ({ ...s, [c.id]: v }))}
                    />
                  </div>
                )
              })}
              <p className="px-2 pt-2 text-xs text-muted-foreground">
                Security controls are presentational in the prototype.
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <EditUserDialog target={editTarget} onOpenChange={(o) => !o && setEditTarget(null)} onSaved={invalidateUsers} />
      <ResetPasswordDialog target={resetTarget} onOpenChange={(o) => !o && setResetTarget(null)} />
      <OutletAccessDialog
        target={outletTarget}
        outlets={outlets}
        onOpenChange={(o) => !o && setOutletTarget(null)}
        onSaved={invalidateUsers}
      />
      <InviteLinkDialog invite={inviteLink} onClose={() => setInviteLink(null)} />
    </PageContainer>
  )
}
