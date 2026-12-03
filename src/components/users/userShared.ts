/** Types and helpers shared by the Users list, the user profile page and their dialogs. */

// Mirrors the backend admin API (ckitchen_backend src/modules/admin/routes.ts).
export interface AdminUser {
  id: string
  name: string
  email: string
  role: string
  status: 'ACTIVE' | 'BLOCKED'
  createdAt: string
  lastLoginAt: string | null
  outletIds: string[]
  brandIds: string[]
  /** Has signed in with Clerk at least once (absent on older APIs). */
  clerkLinked?: boolean
  /** The employee record this login belongs to (D58: at most one), or null. */
  employee?: { id: string; fullName: string } | null
}

/** One react-query key for the user list so the Users page and profile pages share a cache. */
export const ADMIN_USERS_KEY = ['admin', 'users'] as const

export const ROLE_CLASS: Record<string, string> = {
  // v1
  SUPER_ADMIN: 'bg-emerald-500/15 text-ink-accent border-emerald-500/30',
  BRAND_MANAGER: 'bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/30',
  KITCHEN_STAFF: 'bg-amber-500/15 text-warn-text border-amber-500/30',
  WAREHOUSE: 'bg-violet-500/15 text-violet-700 dark:text-violet-400 border-violet-500/30',
  SUPPLIER_COORDINATOR: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-500/30',
  ACCOUNTANT: 'bg-teal-500/15 text-teal-700 dark:text-teal-400 border-teal-500/30',
  RIDER: 'bg-zinc-500/15 text-foreground border-zinc-500/30',
  // v2
  OWNER: 'bg-emerald-500/15 text-ink-accent border-emerald-500/30',
  OUTLET_MANAGER: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-400 border-indigo-500/30',
  KITCHEN_CREW: 'bg-amber-500/15 text-warn-text border-amber-500/30',
  WAREHOUSE_MAIN: 'bg-violet-500/15 text-violet-700 dark:text-violet-400 border-violet-500/30',
  WAREHOUSE_OUTLET: 'bg-purple-500/15 text-purple-700 dark:text-purple-400 border-purple-500/30',
  PURCHASING: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 border-cyan-500/30',
  HR: 'bg-pink-500/15 text-pink-700 dark:text-pink-400 border-pink-500/30',
  ACCOUNTING: 'bg-teal-500/15 text-teal-700 dark:text-teal-400 border-teal-500/30',
}

export const ROLE_CLASS_FALLBACK = 'bg-zinc-500/15 text-foreground border-zinc-500/30'

export function initials(name: string) {
  return name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
}

export function fmtLastLogin(iso: string | null): string {
  if (!iso) return 'Never'
  return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback
}
