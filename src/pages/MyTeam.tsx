import { useMemo, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Search, Users } from 'lucide-react'
import { get, patch } from '../lib/api'
import { cn } from '../lib/utils'
import { useAuth } from '../auth/AuthContext'
import { canManageTeam, normalizeRole, ROLE_LANDING } from '../auth/access'
import { useOutlet } from '../context/OutletContext'
import { usePermissions } from '../context/PermissionsContext'
import PageContainer from '../components/layout/PageContainer'
import { useInPageTitle } from '../components/layout/PageHeaderContext'
import EmptyState from '../components/common/EmptyState'
import EditNameDialog from '../components/profile/EditNameDialog'
import { ROLE_LABEL } from '../components/users/roles'
import { ADMIN_USERS_KEY, ROLE_CLASS, ROLE_CLASS_FALLBACK, errMsg, initials } from '../components/users/userShared'
import { Avatar, AvatarFallback } from '../components/ui/avatar'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Skeleton } from '../components/ui/skeleton'

// Mirrors GET /team/users (backend team routes); already filtered to people this manager may edit.
interface TeamUser {
  id: string
  name: string
  role: string
  status: 'ACTIVE' | 'BLOCKED'
  outletIds: string[]
  employee: { id: string; fullName: string } | null
}

type RenamedUser = Pick<TeamUser, 'id' | 'name' | 'role' | 'status' | 'outletIds'>

const TEAM_USERS_KEY = ['team', 'users'] as const
// Past this many, the row shows a count so a wide-scope person cannot stretch the card.
const MAX_OUTLET_NAMES = 2

/** "My team": managers rename the staff below them. Everything else stays owner-only. */
export default function MyTeam() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { outlets } = useOutlet()
  const [search, setSearch] = useState('')
  // `editing` outlives `editOpen` so the dialog keeps its text during the close animation.
  const [editing, setEditing] = useState<TeamUser | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const { canAccessPage } = usePermissions()
  useInPageTitle()

  const allowed = canManageTeam(user?.role)
  // Brand managers have no Employees page, so a link there would bounce them.
  const canOpenEmployee = canAccessPage('/employees')

  const { data: team, isPending, error, refetch } = useQuery({
    queryKey: TEAM_USERS_KEY,
    queryFn: async () => (await get<TeamUser[]>('/team/users')).data,
    enabled: allowed,
  })

  const outletName = useMemo(() => new Map(outlets.map((o) => [o.id, o.name])), [outlets])
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? (team ?? []).filter((m) => m.name.toLowerCase().includes(q)) : (team ?? [])
  }, [team, search])

  // Same bounce as the other self-gated pages; the API enforces the role regardless.
  if (!allowed) {
    const landing = user ? (ROLE_LANDING[normalizeRole(user.role)] ?? '/') : '/'
    return <Navigate to={landing} replace />
  }

  async function saveName(name: string) {
    if (!editing) return
    const { data } = await patch<RenamedUser>(`/team/users/${editing.id}`, { name })
    // In place: the response already carries the new row, so no list refetch is needed.
    queryClient.setQueryData<TeamUser[]>(TEAM_USERS_KEY, (old) =>
      old?.map((m) => (m.id === data.id ? { ...m, name: data.name } : m)),
    )
    void queryClient.invalidateQueries({ queryKey: ADMIN_USERS_KEY })
  }

  function outletLabel(ids: string[]): string {
    if (ids.length === 0) return 'No outlets'
    if (ids.length > MAX_OUTLET_NAMES) return `${ids.length} outlets`
    return ids.map((id) => outletName.get(id) ?? 'Unknown outlet').join(', ')
  }

  return (
    <PageContainer>
      <h1 className="sr-only">My team</h1>
      <p className="text-xs text-muted-foreground">
        Only the name can be changed here. Email, role and outlet access are managed by the owner.
      </p>

      {isPending && !error ? (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : error ? (
        <EmptyState
          icon={Users}
          title="Could not load your team"
          description={errMsg(error, 'Failed to load your team.')}
          action={
            <Button variant="outline" className="h-11 sm:h-9" onClick={() => void refetch()}>
              Retry
            </Button>
          }
        />
      ) : team.length === 0 ? (
        <EmptyState icon={Users} title="No one on your team can be edited here yet." />
      ) : (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              aria-label="Search team by name"
              placeholder="Search by name"
              className="h-11 pl-9 sm:h-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {visible.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No one matches “{search.trim()}”.</p>
          ) : (
            <ul className="space-y-2">
              {visible.map((m) => (
                <li
                  key={m.id}
                  className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <Avatar className="h-10 w-10 shrink-0">
                      <AvatarFallback className="bg-emerald-500/15 text-sm font-semibold text-ink-accent">
                        {initials(m.name)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 space-y-1">
                      <p className="break-words text-sm font-medium text-foreground">{m.name}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className={ROLE_CLASS[m.role] ?? ROLE_CLASS_FALLBACK}>
                          {ROLE_LABEL[m.role] ?? m.role}
                        </Badge>
                        {m.status === 'BLOCKED' && (
                          <Badge variant="outline" className={cn('border-red-500/30 bg-red-500/10 text-danger-text')}>
                            Blocked
                          </Badge>
                        )}
                      </div>
                      <p className="break-words text-xs text-muted-foreground">{outletLabel(m.outletIds)}</p>
                      {m.employee && canOpenEmployee && (
                        <Link
                          to={`/employees/${m.employee.id}`}
                          className="inline-flex min-h-11 items-center text-xs text-ink-accent underline-offset-4 hover:underline sm:min-h-0"
                        >
                          Employee record
                        </Link>
                      )}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    className="h-11 w-full shrink-0 gap-1.5 sm:h-9 sm:w-auto"
                    onClick={() => {
                      setEditing(m)
                      setEditOpen(true)
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit name
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <EditNameDialog
        open={editOpen}
        currentName={editing?.name ?? ''}
        onOpenChange={setEditOpen}
        title="Edit name"
        description={editing ? `Change how ${editing.name} appears across ORION.` : ''}
        saveName={saveName}
      />
    </PageContainer>
  )
}
