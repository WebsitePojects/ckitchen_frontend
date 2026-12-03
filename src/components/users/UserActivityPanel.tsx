import { useQuery } from '@tanstack/react-query'
import { History } from 'lucide-react'
import { get } from '../../lib/api'
import EmptyState from '../common/EmptyState'
import { Skeleton } from '../ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import { errMsg } from './userShared'

// Mirrors GET /admin/users/:id/activity (ckitchen_backend src/modules/admin/routes.ts).
interface ActivityRow {
  id: string
  action: string
  description: string | null
  entityType: string | null
  entityId: string | null
  createdAt: string
}

function fmtActivityTime(iso: string): string {
  return new Date(iso).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function ActionTag({ action }: { action: string }) {
  return (
    <span className="inline-block break-all rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-ink-accent">
      {action}
    </span>
  )
}

/** A user's audited actions. Table from `sm` up; stacked cards on phones so nothing scrolls sideways. */
export default function UserActivityPanel({ userId }: { userId: string }) {
  const { data: rows = [], isLoading, error } = useQuery({
    queryKey: ['admin', 'users', userId, 'activity'],
    queryFn: async () => (await get<ActivityRow[]>(`/admin/users/${userId}/activity`)).data,
  })

  if (isLoading) {
    return (
      <div className="space-y-2" aria-busy="true">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    )
  }
  if (error) return <p className="p-4 text-sm text-danger-text">{errMsg(error, 'Failed to load activity.')}</p>
  if (rows.length === 0) {
    return <EmptyState icon={History} title="No activity yet" description="This user hasn't performed any audited actions." />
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
            <p className="mt-1.5 text-sm text-muted-foreground">{r.description ?? '—'}</p>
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
