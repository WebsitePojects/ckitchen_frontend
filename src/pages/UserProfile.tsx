import { useState } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Ban,
  ChevronLeft,
  KeyRound,
  MapPin,
  MoreVertical,
  Pencil,
  Send,
  Unlock,
  UserX,
} from 'lucide-react'
import { get } from '../lib/api'
import { cn } from '../lib/utils'
import { useAuth } from '../auth/AuthContext'
import { normalizeRole, ROLE_LANDING } from '../auth/access'
import { usePermissions } from '../context/PermissionsContext'
import { useOutlet } from '../context/OutletContext'
import PageContainer from '../components/layout/PageContainer'
import { useInPageTitle } from '../components/layout/PageHeaderContext'
import EmptyState from '../components/common/EmptyState'
import InviteLinkDialog, { type InviteLinkInfo } from '../components/users/InviteLinkDialog'
import UserActivityPanel from '../components/users/UserActivityPanel'
import UserPerformancePanel from '../components/users/UserPerformancePanel'
import {
  EditUserDialog,
  OutletAccessDialog,
  ResetPasswordDialog,
  canResendInvite,
  useUserAccountActions,
} from '../components/users/UserDialogs'
import { ROLE_LABEL, roleSeesAllOutlets } from '../components/users/roles'
import {
  ADMIN_USERS_KEY,
  ROLE_CLASS,
  ROLE_CLASS_FALLBACK,
  errMsg,
  fmtLastLogin,
  initials,
} from '../components/users/userShared'
import type { AdminUser } from '../components/users/userShared'
import { Avatar, AvatarFallback } from '../components/ui/avatar'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu'
import { Skeleton } from '../components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs'

const TABS = ['overview', 'performance', 'activity'] as const
type ProfileTab = (typeof TABS)[number]

function parseTab(raw: string | null): ProfileTab {
  return TABS.find((t) => t === raw) ?? 'overview'
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
}

function BackLink() {
  return (
    <Link
      to="/users"
      className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground sm:min-h-0"
    >
      <ChevronLeft className="h-4 w-4" /> Users &amp; Roles
    </Link>
  )
}

/** Which header action is mid-request; one at a time so a double tap cannot fire twice. */
type PendingAction = 'block' | 'invite' | null

export default function UserProfile() {
  const { id } = useParams<{ id: string }>()
  const { user, clerkEnabled } = useAuth()
  const { canAccessPage } = usePermissions()
  const { outlets, loading: outletsLoading } = useOutlet()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  useInPageTitle()

  // Route sits OUTSIDE <RequireAccess> (it matches the raw '/users/<uuid>' pathname against
  // page keys the RBAC matrix never stores), so the page self-gates on the parent '/users'
  // key, exactly like EmployeeProfile does for '/employees'.
  const allowed = !!user && canAccessPage('/users')

  // No GET-one-user endpoint: read the same list the Users page caches and pick by id.
  // A workspace has tens of users, so sharing that one request is cheaper than a new route.
  const { data: users, isPending, error, refetch } = useQuery({
    queryKey: ADMIN_USERS_KEY,
    queryFn: async () => (await get<AdminUser[]>('/admin/users')).data,
    enabled: allowed,
  })

  const [editTarget, setEditTarget] = useState<AdminUser | null>(null)
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null)
  const [outletTarget, setOutletTarget] = useState<AdminUser | null>(null)
  const [inviteLink, setInviteLink] = useState<InviteLinkInfo | null>(null)
  const [pending, setPending] = useState<PendingAction>(null)
  const { toggleBlock, resendInvite } = useUserAccountActions(setInviteLink)

  if (!user) return null
  if (!allowed) {
    const landing = ROLE_LANDING[normalizeRole(user.role)] ?? '/'
    return <Navigate to={landing} replace />
  }

  const target = users?.find((u) => u.id === id) ?? null
  const tab = parseTab(searchParams.get('tab'))

  function invalidateUsers() {
    queryClient.invalidateQueries({ queryKey: ADMIN_USERS_KEY })
  }

  async function runAction(kind: Exclude<PendingAction, null>, fn: () => Promise<void>) {
    if (pending) return
    setPending(kind)
    try {
      await fn()
    } finally {
      setPending(null)
    }
  }

  if (isPending) {
    return (
      <PageContainer>
        <BackLink />
        <h1 className="sr-only">User profile</h1>
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </PageContainer>
    )
  }

  if (error) {
    return (
      <PageContainer>
        <BackLink />
        <h1 className="sr-only">User profile</h1>
        <EmptyState
          icon={UserX}
          title="Could not load this user"
          description={errMsg(error, 'Failed to load users.')}
          action={
            <Button variant="outline" className="h-11 sm:h-9" onClick={() => void refetch()}>
              Retry
            </Button>
          }
        />
      </PageContainer>
    )
  }

  if (!target) {
    return (
      <PageContainer>
        <BackLink />
        <h1 className="sr-only">User not found</h1>
        <EmptyState
          icon={UserX}
          title="User not found"
          description="This user may have been removed, or the link is stale."
          action={
            <Button asChild variant="outline" className="h-11 sm:h-9">
              <Link to="/users">Back to Users &amp; Roles</Link>
            </Button>
          }
        />
      </PageContainer>
    )
  }

  const active = target.status === 'ACTIVE'
  const isYou = user.id === target.id
  const showResend = canResendInvite(target, clerkEnabled)
  const blockLabel = active ? 'Block' : 'Unblock'
  const BlockIcon = active ? Ban : Unlock
  const blockClass = active ? 'text-danger-text focus:text-danger-text' : 'text-ink-accent focus:text-ink-accent'
  const outletNameById = new Map(outlets.map((o) => [o.id, o.name]))

  return (
    <PageContainer>
      <BackLink />

      <Card className="border-border bg-card">
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-6">
          <div className="flex min-w-0 items-start gap-4">
            <Avatar className="h-14 w-14 shrink-0">
              <AvatarFallback className="bg-emerald-500/15 text-lg font-semibold text-ink-accent">
                {initials(target.name)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 space-y-1.5">
              <h1 className="break-words text-xl font-semibold text-foreground">
                {target.name}
                {isYou && <span className="ml-2 text-xs font-normal text-ink-accent">(you)</span>}
              </h1>
              {isYou && (
                <Link
                  to="/profile"
                  className="inline-flex min-h-11 items-center text-xs text-ink-accent underline-offset-4 hover:underline sm:min-h-0"
                >
                  Open My profile
                </Link>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className={ROLE_CLASS[target.role] ?? ROLE_CLASS_FALLBACK}>
                  {ROLE_LABEL[target.role] ?? target.role}
                </Badge>
                <span className={cn('inline-flex items-center gap-1.5 text-sm', active ? 'text-ink-accent' : 'text-danger-text')}>
                  <span className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-emerald-400' : 'bg-red-400')} />
                  {active ? 'Active' : 'Blocked'}
                </span>
              </div>
              <p className="break-all text-sm text-muted-foreground">{target.email}</p>
              <p className="text-xs text-muted-foreground">
                Last login {fmtLastLogin(target.lastLoginAt)} · Created {fmtDate(target.createdAt)}
              </p>
              {target.employee && (
                <Link
                  to={`/employees/${target.employee.id}`}
                  className="inline-flex min-h-11 items-center text-sm text-ink-accent underline-offset-4 hover:underline sm:min-h-0"
                >
                  Employee record: {target.employee.fullName}
                </Link>
              )}
            </div>
          </div>

          {/* Phones: one Actions menu (tap targets stay >= 44px). >= sm: inline buttons. */}
          <div className="sm:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="h-11 w-full gap-2" disabled={pending !== null}>
                  <MoreVertical className="h-4 w-4" /> Actions
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem className="min-h-11" onClick={() => setEditTarget(target)}>
                  <Pencil className="h-3.5 w-3.5" /> Edit details
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-11" onClick={() => setOutletTarget(target)}>
                  <MapPin className="h-3.5 w-3.5" /> Outlet access
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-11" onClick={() => setResetTarget(target)}>
                  <KeyRound className="h-3.5 w-3.5" /> Reset password
                </DropdownMenuItem>
                {showResend && (
                  <DropdownMenuItem className="min-h-11" onClick={() => void runAction('invite', () => resendInvite(target))}>
                    <Send className="h-3.5 w-3.5" /> Resend invite
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className={cn('min-h-11', blockClass)}
                  disabled={isYou}
                  onClick={() => void runAction('block', () => toggleBlock(target))}
                >
                  <BlockIcon className="h-3.5 w-3.5" /> {blockLabel}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="hidden flex-wrap justify-end gap-2 sm:flex">
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditTarget(target)}>
              <Pencil className="h-3.5 w-3.5" /> Edit details
            </Button>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setOutletTarget(target)}>
              <MapPin className="h-3.5 w-3.5" /> Outlet access
            </Button>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setResetTarget(target)}>
              <KeyRound className="h-3.5 w-3.5" /> Reset password
            </Button>
            {showResend && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                disabled={pending !== null}
                onClick={() => void runAction('invite', () => resendInvite(target))}
              >
                <Send className="h-3.5 w-3.5" /> {pending === 'invite' ? 'Sending…' : 'Resend invite'}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className={cn('gap-1.5', active ? 'text-danger-text' : 'text-ink-accent')}
              // The server refuses self-block (409 SELF_ACTION); disabling avoids a guaranteed error.
              disabled={pending !== null || isYou}
              title={isYou ? 'You cannot block your own account' : undefined}
              onClick={() => void runAction('block', () => toggleBlock(target))}
            >
              <BlockIcon className="h-3.5 w-3.5" />
              {pending === 'block' ? (active ? 'Blocking…' : 'Unblocking…') : blockLabel}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Tabs
        value={tab}
        // replace: switching tabs should not pile up history entries; the param keeps reload/share working.
        onValueChange={(v) => setSearchParams(v === 'overview' ? {} : { tab: v }, { replace: true })}
        className="w-full"
      >
        <TabsList className="h-11 w-full justify-start bg-card sm:h-9 sm:w-auto">
          <TabsTrigger value="overview" className="min-h-9 flex-1 sm:flex-none">Overview</TabsTrigger>
          <TabsTrigger value="performance" className="min-h-9 flex-1 sm:flex-none">Performance</TabsTrigger>
          <TabsTrigger value="activity" className="min-h-9 flex-1 sm:flex-none">Activity</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-base text-foreground">Outlet access</CardTitle>
            </CardHeader>
            <CardContent>
              {roleSeesAllOutlets(target.role) ? (
                <p className="text-sm text-muted-foreground">
                  {ROLE_LABEL[target.role] ?? target.role} accounts see every outlet.
                </p>
              ) : outletsLoading ? (
                <Skeleton className="h-7 w-48" />
              ) : target.outletIds.length === 0 ? (
                <p className="text-sm text-muted-foreground">No outlets assigned.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {target.outletIds.map((oid) => (
                    <Badge key={oid} variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-ink-accent">
                      {outletNameById.get(oid) ?? oid}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="performance" className="mt-4">
          <UserPerformancePanel userId={target.id} outlets={outlets} />
        </TabsContent>

        <TabsContent value="activity" className="mt-4">
          <UserActivityPanel userId={target.id} />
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
