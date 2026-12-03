import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { History, Pencil, UserX } from 'lucide-react'
import { get, patch } from '../lib/api'
import { cn } from '../lib/utils'
import { useAuth } from '../auth/AuthContext'
import { usePermissions } from '../context/PermissionsContext'
import PageContainer from '../components/layout/PageContainer'
import { useInPageTitle } from '../components/layout/PageHeaderContext'
import EmptyState from '../components/common/EmptyState'
import EditNameDialog from '../components/profile/EditNameDialog'
import {
  MY_ACTIVITY_KEY,
  MY_PROFILE_KEY,
  type MyActivityRow,
  type MyProfileData,
} from '../components/profile/myProfileShared'
import { ROLE_LABEL, roleSeesAllOutlets } from '../components/users/roles'
import { ROLE_CLASS, ROLE_CLASS_FALLBACK, errMsg, fmtLastLogin, initials } from '../components/users/userShared'
import { Avatar, AvatarFallback, AvatarImage } from '../components/ui/avatar'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Skeleton } from '../components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs'

const TABS = ['overview', 'activity'] as const
type ProfileTab = (typeof TABS)[number]

function parseTab(raw: string | null): ProfileTab {
  return TABS.find((t) => t === raw) ?? 'overview'
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
}

function fmtActivityTime(iso: string): string {
  return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function ActionTag({ action }: { action: string }) {
  return (
    <span className="inline-block break-all rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-ink-accent">
      {action}
    </span>
  )
}

/** The signed-in person's own audited actions. Cards on phones, table from `sm`. */
function MyActivityPanel() {
  const { data: rows, isPending, error, refetch } = useQuery({
    queryKey: MY_ACTIVITY_KEY,
    queryFn: async () => (await get<MyActivityRow[]>('/me/activity', { params: { limit: 100 } })).data,
  })

  if (isPending && !error) {
    return (
      <div className="space-y-2" aria-busy="true">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    )
  }
  if (error) {
    return (
      <EmptyState
        icon={History}
        title="Could not load your activity"
        description={errMsg(error, 'Failed to load activity.')}
        action={
          <Button variant="outline" className="h-11 sm:h-9" onClick={() => void refetch()}>
            Retry
          </Button>
        }
      />
    )
  }
  if (!rows || rows.length === 0) {
    return <EmptyState icon={History} title="No activity yet" description="Your audited actions will appear here." />
  }

  return (
    <>
      <ul className="space-y-2 sm:hidden">
        {rows.map((r) => (
          <li key={r.id} className="rounded-lg border border-border bg-card/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ActionTag action={r.action} />
              <span className="text-xs tabular-nums text-muted-foreground">{fmtActivityTime(r.createdAt)}</span>
            </div>
            <p className="mt-1.5 break-words text-sm text-muted-foreground">{r.description ?? '—'}</p>
          </li>
        ))}
      </ul>
      <div className="hidden sm:block">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="whitespace-nowrap">Time</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Description</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} className="border-border align-top">
                <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                  {fmtActivityTime(r.createdAt)}
                </TableCell>
                <TableCell>
                  <ActionTag action={r.action} />
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">{r.description ?? '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  )
}

/** "My profile": every signed-in role sees its own account and can change its own display name. */
export default function MyProfile() {
  const { updateUserName } = useAuth()
  const { canAccessPage } = usePermissions()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [editOpen, setEditOpen] = useState(false)
  useInPageTitle()

  const { data: profile, isPending, error, refetch } = useQuery({
    queryKey: MY_PROFILE_KEY,
    queryFn: async () => (await get<MyProfileData>('/me/profile')).data,
  })

  const tab = parseTab(searchParams.get('tab'))

  if (isPending && !error) {
    return (
      <PageContainer>
        <h1 className="sr-only">My profile</h1>
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </PageContainer>
    )
  }

  if (error || !profile) {
    return (
      <PageContainer>
        <h1 className="sr-only">My profile</h1>
        <EmptyState
          icon={UserX}
          title="Could not load your profile"
          description={errMsg(error, 'Failed to load your profile.')}
          action={
            <Button variant="outline" className="h-11 sm:h-9" onClick={() => void refetch()}>
              Retry
            </Button>
          }
        />
      </PageContainer>
    )
  }

  const active = profile.status === 'ACTIVE'
  const roleName = ROLE_LABEL[profile.role] ?? profile.role
  const employee = profile.employee
  // A role without Employees access would be bounced by the target page, so show text instead of a dead link.
  const canOpenEmployee = canAccessPage('/employees')

  async function saveName(name: string) {
    const { data } = await patch<MyProfileData>('/me/profile', { name })
    queryClient.setQueryData(MY_PROFILE_KEY, data)
    updateUserName(data.name)
  }

  return (
    <PageContainer>
      <Card className="border-border bg-card">
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-6">
          <div className="flex min-w-0 items-start gap-4">
            <Avatar className="h-14 w-14 shrink-0">
              {employee?.photoUrl && <AvatarImage src={employee.photoUrl} alt="" />}
              <AvatarFallback className="bg-emerald-500/15 text-lg font-semibold text-ink-accent">
                {initials(profile.name)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 space-y-1.5">
              <h1 className="break-words text-xl font-semibold text-foreground">{profile.name}</h1>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className={ROLE_CLASS[profile.role] ?? ROLE_CLASS_FALLBACK}>
                  {roleName}
                </Badge>
                <span className={cn('inline-flex items-center gap-1.5 text-sm', active ? 'text-ink-accent' : 'text-danger-text')}>
                  <span className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-emerald-400' : 'bg-red-400')} />
                  {active ? 'Active' : 'Blocked'}
                </span>
              </div>
              <p className="break-all text-sm text-muted-foreground">{profile.email}</p>
              <p className="text-xs text-muted-foreground">
                Last login {fmtLastLogin(profile.lastLoginAt)} · Member since {fmtDate(profile.createdAt)}
              </p>
            </div>
          </div>
          <Button variant="outline" className="h-11 w-full gap-1.5 sm:h-9 sm:w-auto" onClick={() => setEditOpen(true)}>
            <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit name
          </Button>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">Your role, email and outlet access are managed by the owner.</p>

      <Tabs
        value={tab}
        // replace: switching tabs should not pile up history entries; the param keeps reload/share working.
        onValueChange={(v) => setSearchParams(v === 'overview' ? {} : { tab: v }, { replace: true })}
        className="w-full"
      >
        <TabsList className="h-11 w-full justify-start bg-card sm:h-9 sm:w-auto">
          <TabsTrigger value="overview" className="min-h-9 flex-1 sm:flex-none">Overview</TabsTrigger>
          <TabsTrigger value="activity" className="min-h-9 flex-1 sm:flex-none">Activity</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 space-y-4">
          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-base text-foreground">Outlet access</CardTitle>
            </CardHeader>
            <CardContent>
              {roleSeesAllOutlets(profile.role) ? (
                <p className="text-sm text-muted-foreground">{roleName} accounts see every outlet.</p>
              ) : profile.outlets.length === 0 ? (
                <p className="text-sm text-muted-foreground">No outlets assigned.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {profile.outlets.map((o) => (
                    <Badge key={o.id} variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-ink-accent">
                      {o.name}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {employee && (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-base text-foreground">Employee record</CardTitle>
              </CardHeader>
              <CardContent className="space-y-0.5 text-sm">
                {canOpenEmployee ? (
                  <Link
                    to={`/employees/${employee.id}`}
                    className="inline-flex min-h-11 items-center text-ink-accent underline-offset-4 hover:underline sm:min-h-0"
                  >
                    {employee.fullName}
                  </Link>
                ) : (
                  <p className="text-foreground">{employee.fullName}</p>
                )}
                {employee.position && <p className="text-muted-foreground">{employee.position}</p>}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="activity" className="mt-4">
          <MyActivityPanel />
        </TabsContent>
      </Tabs>

      <EditNameDialog
        open={editOpen}
        currentName={profile.name}
        onOpenChange={setEditOpen}
        title="Edit name"
        description="This is the name other people see across ORION."
        saveName={saveName}
      />
    </PageContainer>
  )
}
