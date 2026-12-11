/**
 * Dashboard — Unified Order Feed (FR-OD-01..07)  [Reskin: M1 dark mockup]
 *
 * Implements:
 *   FR-OD-01  One chronological feed across all brands + aggregators
 *   FR-OD-02  Brand color chip + aggregator badge (pink=FoodPanda, green=GrabFood)
 *   FR-OD-03  Real-time: order.created prepends; order.updated updates in place
 *   FR-OD-04  Distinct audible alert on order.created; mute toggle
 *   FR-OD-06  Filters by brand / aggregator / status + per-stage counts
 *   NFR-05    Responsive layout (phone / tablet / desktop)
 *
 * Business Rule #6: web app NEVER prints — only shows print-job status.
 * Business Rule #9: real-time within ~2 s; distinct audible alert.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  BarChart3,
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Flame,
  PackageCheck,
  ReceiptText,
  XCircle,
} from 'lucide-react'
import type { ColumnDef } from '@tanstack/react-table'
import { toast } from 'sonner'
import { get } from '../lib/api'
import { getSocket, initSocket, joinLocation, joinLocations, onSocketEvent, onSocketReconnect } from '../lib/socket'
import { useOutlet } from '../context/OutletContext'
import { outletScopedPath } from '../lib/outletScope'
import { Button } from '../components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Skeleton } from '../components/ui/skeleton'
import PageHeader from '../components/common/PageHeader'
import PageHero from '../components/common/PageHero'
import { useAuth } from '../auth/AuthContext'
import KpiCard from '../components/common/KpiCard'
import KpiRibbon from '../components/common/KpiRibbon'
import PendingValue from '../components/common/PendingValue'
import DataTable from '../components/common/DataTable'
import StatusBadge from '../components/common/StatusBadge'
import AggregatorBadge from '../components/common/AggregatorBadge'
import BrandChip from '../components/common/BrandChip'
import EmptyState from '../components/common/EmptyState'
import SimulatorPanel from '../components/SimulatorPanel'
import OrdersByHourByBrandChart from '../components/charts/OrdersByHourByBrandChart'
import { AGGREGATOR_COLOR, AGGREGATOR_LABEL, CHART_CHROME, CHART_SINGLE, type Aggregator } from '../lib/theme'

// ─── Public types (consumed by SimulatorPanel) ────────────────────────────────

export interface Brand {
  id: string
  name: string
  color: string
  isActive: boolean
  locationId: string
  salesPerfId: string
}

export interface Station {
  id: string
  name: string
  locationId: string
  defaultPrinterId: string | null
}

export interface KotItem {
  qty: number
  name: string
  notes?: string | null
}

export interface PrintJobSummary {
  id: string
  status: 'PENDING' | 'PRINTED' | 'FAILED'
  stationId: string
  error: string | null
}

export interface OrderDetail {
  id: string
  brandId: string
  aggregator: 'FOODPANDA' | 'GRABFOOD' | 'OTHER'
  externalRef: string
  customerName: string | null
  status: 'NEW' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELLED'
  total: string
  placedAt: string
  items: KotItem[]
  printJobs: PrintJobSummary[]
}

// ─── Internal raw shapes from the API ────────────────────────────────────────

interface RawOrder {
  id: string
  brandId: string
  aggregator: 'FOODPANDA' | 'GRABFOOD' | 'OTHER'
  externalRef: string
  customerName: string | null
  status: 'NEW' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELLED'
  total: string
  placedAt: string
}

interface RawPrintJobPayload {
  station?: string
  items?: Array<{ qty: number; name: string; notes?: string | null }>
  [key: string]: unknown
}

interface RawPrintJob {
  id: string
  status: 'PENDING' | 'PRINTED' | 'FAILED'
  stationId: string
  error: string | null
  payload: RawPrintJobPayload | null
}

interface RawOrderDetail extends RawOrder {
  items: Array<{ id: string; menuItemId: string; qty: number; stationId: string; notes: string | null }>
  print_jobs: RawPrintJob[]
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** "Good morning, Ana" in the outlets' own timezone (Asia/Manila), not the viewer's device clock. */
function greetingFor(name: string | undefined): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Manila' }).format(new Date()),
  )
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'
  const first = name?.trim().split(/\s+/)[0]
  return first ? `Good ${part}, ${first}` : `Good ${part}`
}

/**
 * Aggregate item names + quantities across all print-job payloads for an order.
 * Items in the KOT payload have names; raw order_items only have menuItemId.
 */
function aggregateItems(printJobs: RawPrintJob[]): KotItem[] {
  const map = new Map<string, KotItem>()
  // Defensive: a malformed/partial payload could have print_jobs missing — never
  // let one bad order crash the whole dashboard with "X is not iterable".
  for (const job of Array.isArray(printJobs) ? printJobs : []) {
    for (const item of job.payload?.items ?? []) {
      const existing = map.get(item.name)
      if (existing) {
        map.set(item.name, { ...existing, qty: existing.qty + item.qty })
      } else {
        map.set(item.name, { qty: item.qty, name: item.name, notes: item.notes ?? null })
      }
    }
  }
  return [...map.values()]
}

function toOrderDetail(data: RawOrderDetail): OrderDetail {
  return {
    id: data.id,
    brandId: data.brandId,
    aggregator: data.aggregator,
    externalRef: data.externalRef,
    customerName: data.customerName,
    status: data.status,
    total: data.total,
    placedAt: data.placedAt,
    items: aggregateItems(data.print_jobs),
    printJobs: (Array.isArray(data.print_jobs) ? data.print_jobs : []).map(j => ({
      id: j.id,
      status: j.status,
      stationId: j.stationId,
      error: j.error,
    })),
  }
}

/** Per-event detail fetch (order.created/order.updated socket handlers) — one request per
 *  live event is fine (Business Rule #9); the N+1 this file used to have was the INITIAL
 *  load fetching this once per order on the board (see load() below, now a single bulk call). */
async function fetchOrderDetail(id: string): Promise<OrderDetail | null> {
  try {
    const { data } = await get<RawOrderDetail>(`/orders/${id}`)
    return toOrderDetail(data)
  } catch {
    return null
  }
}

// ─── Audio alert (Business Rule #9: distinct audible alert on order.created) ──
//
// Client review 2026-07-08: alerts must sound FORMAL, not game-like. Single
// soft sine tone, very fast attack, ~0.18 s exponential decay, low gain — no
// second tone, no sweeps. Audio fires ONLY for order.created (here and on the
// KDS); warning/error paths (lowstock.alert, stock.risk, error toasts) are
// silent by design.

function playBeep(): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Ctor = (window.AudioContext ?? (window as any).webkitAudioContext) as typeof AudioContext | undefined
    if (!Ctor) return
    const ctx = new Ctor()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.type = 'sine'
    // Single soft professional notification tone
    osc.frequency.setValueAtTime(620, ctx.currentTime)
    gain.gain.setValueAtTime(0.0001, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.07, ctx.currentTime + 0.012) // fast attack
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.19) // ~0.18 s decay
    osc.start(ctx.currentTime)
    osc.stop(ctx.currentTime + 0.2)
    osc.onended = () => { void ctx.close() }
  } catch {
    // Web Audio unavailable or blocked — fail silently
  }
}

// ─── Time helpers ─────────────────────────────────────────────────────────────

function formatTime(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true })
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function formatElapsed(isoStart: string): string {
  const secs = Math.floor((Date.now() - new Date(isoStart).getTime()) / 1000)
  if (secs < 60) return `${secs}s`
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins}m`
  return `${Math.floor(mins / 60)}h ${mins % 60}m`
}

// (hourLabel moved into OrdersByHourByBrandChart with the "Orders Today" swap.)

// ─── Chart shared styles (LOCKED W4a palette — see lib/theme.ts) ──────────────
// Same grid/tooltip/skeleton treatment as Analytics.tsx for cross-page consistency.

const CHART_GRID = CHART_CHROME.grid
const CHART_TICK = CHART_CHROME.tick
const CHART_TOOLTIP_STYLE = CHART_CHROME.tooltip
const CHART_CURSOR_FILL = CHART_CHROME.cursor

// ─── Filters interface ────────────────────────────────────────────────────────

interface Filters {
  brand_id: string
  aggregator: string
  status: string
  station_id: string
}

/** Most orders the live board loads at once (business day + open orders, newest first). */
const BOARD_LIMIT = 500

// ─── Dashboard ────────────────────────────────────────────────────────────────

export default function Dashboard() {
  const { selectedOutletId, outlets } = useOutlet()
  const { user } = useAuth()
  const [muted, setMuted]       = useState(false)
  // Default the feed to NEW orders (user directive 2026-07-07): the dashboard's
  // job is incoming work; switch to All/other statuses via the filter row.
  const [filters, setFilters]   = useState<Filters>({ brand_id: '', aggregator: '', status: 'NEW', station_id: '' })

  // Keep muted state accessible inside stale socket callbacks
  const mutedRef = useRef(muted)
  mutedRef.current = muted

  // ── Cache-first summary data (perf) ─────────────────────────────────────
  // Brands/stations rarely change — same query keys as Brands.tsx / Menu.tsx
  // / Inventory.tsx so navigating here reuses their cache entry instead of
  // refetching. This is the "Dashboard summary data" half of the migration;
  // the order feed below stays on the realtime socket-driven path (Business
  // Rule #9), NOT useQuery.
  const { data: brands = [] } = useQuery({
    queryKey: ['brands', selectedOutletId],
    queryFn: async () => (await get<Brand[]>(outletScopedPath('/brands', selectedOutletId))).data,
  })
  const { data: stations = [] } = useQuery({
    queryKey: ['stations', selectedOutletId],
    queryFn: async () => (await get<Station[]>(outletScopedPath('/stations', selectedOutletId))).data,
  })

  const brandMap = useMemo(() => new Map(brands.map(b => [b.id, b])), [brands])

  // ── Order feed (the live board) ──────────────────────────────────────────
  // Only the current business day plus still-open orders (server-side scope=board,
  // newest first, capped), never the whole order history. Kept in the query cache, so
  // coming back to the dashboard shows the last board instantly while a background
  // refetch (on every mount) catches anything missed while away; socket events then
  // patch the cache in place. The X-Outlet-Id header comes from the api interceptor,
  // so the outlet is part of the cache key.
  const queryClient = useQueryClient()
  const boardKey = useMemo(() => ['orders', 'board', selectedOutletId] as const, [selectedOutletId])
  const {
    data: orders = [],
    isLoading: loading,
    error: boardError,
  } = useQuery({
    queryKey: boardKey,
    queryFn: async () => {
      const { data: rawOrders } = await get<RawOrderDetail[]>(`/orders?detail=1&scope=board&limit=${BOARD_LIMIT}`)
      // Defensive: a proxy/edge error page could yield a non-array body.
      return (Array.isArray(rawOrders) ? rawOrders : []).map(toOrderDetail)
    },
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const error = boardError ? (boardError instanceof Error ? boardError.message : 'Failed to load orders.') : null
  const setOrders = useCallback(
    (updater: (prev: OrderDetail[]) => OrderDetail[]) => {
      queryClient.setQueryData<OrderDetail[]>(boardKey, (prev) => updater(prev ?? []))
    },
    [queryClient, boardKey],
  )
  const load = useCallback(() => queryClient.invalidateQueries({ queryKey: boardKey }), [queryClient, boardKey])

  // ── Socket connect + room join ──────────────────────────────────────────
  // Runs whenever `brands` (from the cache-first query above) changes — this
  // covers the initial load regardless of whether brands or orders resolves
  // first, now that they're no longer a single Promise.all.
  useEffect(() => {
    if (!getSocket()) initSocket()
    // Join the room(s) for the SELECTED outlet — NOT brands[0].locationId, which
    // was whichever brand happened to sort first (wrong for any specific outlet
    // pick). 'ALL' (HQ scope) joins every outlet's room. Mirrors useKitchenOrders'
    // M2 fix so the Dashboard feed re-scopes when the header outlet switches (P6).
    if (selectedOutletId === 'ALL') {
      if (outlets.length > 0) joinLocations(outlets.map((o) => o.id))
    } else {
      joinLocation(selectedOutletId)
    }
  }, [selectedOutletId, outlets])

  // ── Reconnect recovery ─────────────────────────────────────────────────────
  // A dropped-then-restored socket may have missed order.created/updated
  // events entirely — refetch orders AND rejoin the room (a reconnected
  // socket has left every room server-side) to catch up (Business Rule #9).
  useEffect(() => {
    return onSocketReconnect(() => {
      if (!getSocket()) initSocket()
      if (selectedOutletId === 'ALL') {
        if (outlets.length > 0) joinLocations(outlets.map((o) => o.id))
      } else {
        joinLocation(selectedOutletId)
      }
      void load()
    })
  }, [load, selectedOutletId, outlets])

  // ── Socket subscriptions (FR-OD-03, FR-OD-04) ────────────────────────────
  useEffect(() => {
    const unsubCreated = onSocketEvent('order.created', payload => {
      const orderId = payload.order_id
      if (!orderId) return

      // Audible alert — Business Rule #9
      if (!mutedRef.current) playBeep()

      void fetchOrderDetail(orderId).then(detail => {
        if (!detail) return
        setOrders(prev => {
          if (prev.some(o => o.id === detail.id)) return prev
          return [detail, ...prev]
        })
      })
    })

    const unsubUpdated = onSocketEvent('order.updated', payload => {
      const orderId = payload.order_id
      if (!orderId) return
      const newStatus = payload.status
      setOrders(prev =>
        prev.map(o => o.id === orderId ? { ...o, status: newStatus } : o),
      )
    })

    const unsubPrint = onSocketEvent('print.status', payload => {
      const { print_job_id: jobId, status: jobStatus, error: jobError } = payload
      setOrders(prev =>
        prev.map(o => {
          if (!o.printJobs.some(j => j.id === jobId)) return o
          return {
            ...o,
            printJobs: o.printJobs.map(j =>
              j.id === jobId
                ? { ...j, status: jobStatus, error: jobError ?? j.error }
                : j,
            ),
          }
        }),
      )
    })

    // Low-stock alert toast (FR-OD-XX)
    const unsubLowStock = onSocketEvent('lowstock.alert', payload => {
      toast.warning('Low stock alert', {
        description: `${payload.ingredientName} is running low (${payload.quantity} remaining, threshold: ${payload.threshold}).`,
      })
    })

    return () => {
      unsubCreated()
      unsubUpdated()
      unsubPrint()
      unsubLowStock()
    }
  }, [])

  // ── Derived state ─────────────────────────────────────────────────────────

  const filteredOrders = useMemo(() => {
    return orders.filter(o => {
      if (filters.brand_id   && o.brandId    !== filters.brand_id)   return false
      if (filters.aggregator && o.aggregator !== filters.aggregator)  return false
      if (filters.status     && o.status     !== filters.status)      return false
      if (filters.station_id) {
        const hasStation = o.printJobs.some(j => j.stationId === filters.station_id)
        if (!hasStation) return false
      }
      return true
    })
  }, [orders, filters])

  const stageCounts = useMemo(
    () => ({
      NEW:       orders.filter(o => o.status === 'NEW').length,
      PREPARING: orders.filter(o => o.status === 'PREPARING').length,
      READY:     orders.filter(o => o.status === 'READY').length,
      COMPLETED: orders.filter(o => o.status === 'COMPLETED').length,
    }),
    [orders],
  )

  // ── Chart data (derived client-side from the already-loaded `orders` +
  //    `brands` state — no extra endpoints/GETs) ─────────────────────────────
  //
  // NOTE: "Orders Today" is now a stacked-by-brand chart (MoM #9 — "which brand
  // is it?") backed by GET /analytics/orders-by-hour-by-brand and rendered by
  // <OrdersByHourByBrandChart/>, which owns its own fetch + loading/empty/error
  // states. The old client-side hourly bucketing lived here; it was removed with
  // the swap. The two charts below still derive from the loaded order set.

  /** Aggregator split across the loaded order set (fixed brand colors, D-locked). */
  const aggregatorData = useMemo(() => {
    const counts: Record<Aggregator, number> = { FOODPANDA: 0, GRABFOOD: 0, OTHER: 0 }
    for (const o of orders) {
      const key = (o.aggregator in counts ? o.aggregator : 'OTHER') as Aggregator
      counts[key] += 1
    }
    return (Object.keys(counts) as Aggregator[])
      .map(agg => ({ aggregator: agg, name: AGGREGATOR_LABEL[agg], value: counts[agg], color: AGGREGATOR_COLOR[agg] }))
      .filter(d => d.value > 0)
  }, [orders])

  /** Top 6 brands by order count (single-hue bar — never rainbow one measure). */
  const topBrandsData = useMemo(() => {
    const counts = new Map<string, number>()
    for (const o of orders) counts.set(o.brandId, (counts.get(o.brandId) ?? 0) + 1)
    return [...counts.entries()]
      .map(([brandId, count]) => ({ brandId, name: brandMap.get(brandId)?.name ?? 'Unknown', count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6)
  }, [orders, brandMap])

  /** Today's orders bucketed by hour × brand — client-side from the loaded,
   *  outlet-scoped order set (so it's correctly per-outlet AND works for every
   *  Dashboard role; the /analytics endpoints aren't outlet-scoped and 403 for
   *  OUTLET_MANAGER). Live: recomputes as the socket feed updates `orders`. */
  const hourBrandData = useMemo(() => {
    const now = new Date()
    const y = now.getFullYear(), m = now.getMonth(), d = now.getDate()
    const byHour = new Map<number, Map<string, { name: string; count: number }>>()
    for (const o of orders) {
      const dt = new Date(o.placedAt)
      if (dt.getFullYear() !== y || dt.getMonth() !== m || dt.getDate() !== d) continue
      const hour = dt.getHours()
      let bm = byHour.get(hour)
      if (!bm) { bm = new Map(); byHour.set(hour, bm) }
      const name = brandMap.get(o.brandId)?.name ?? 'Unknown'
      const prev = bm.get(o.brandId)
      if (prev) prev.count += 1
      else bm.set(o.brandId, { name, count: 1 })
    }
    return Array.from({ length: 24 }, (_, hour) => ({
      hour,
      brands: [...(byHour.get(hour)?.entries() ?? [])].map(([brandId, v]) => ({
        brandId, brandName: v.name, count: v.count,
      })),
    }))
  }, [orders, brandMap])

  const hasActiveFilters = !!(filters.brand_id || filters.aggregator || filters.status || filters.station_id)

  function clearFilters() {
    setFilters({ brand_id: '', aggregator: '', status: '', station_id: '' })
  }

  // ── Table columns (memoized; captures brandMap via closure) ───────────────

  const columns = useMemo<ColumnDef<OrderDetail, unknown>[]>(
    () => [
      {
        accessorKey: 'externalRef',
        header: 'Order #',
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums text-foreground">
            {row.original.externalRef}
          </span>
        ),
      },
      {
        accessorKey: 'placedAt',
        header: 'Time',
        sortingFn: 'datetime',
        cell: ({ row }) => (
          <span className="tabular-nums text-xs text-muted-foreground">
            <span className="block">{formatTime(row.original.placedAt)}</span>
            <span className="text-muted-foreground">{formatDate(row.original.placedAt)}</span>
          </span>
        ),
      },
      {
        accessorKey: 'aggregator',
        header: 'Platform',
        cell: ({ row }) => (
          <AggregatorBadge aggregator={row.original.aggregator} />
        ),
      },
      {
        id: 'brand',
        header: 'Brand',
        enableSorting: false,
        cell: ({ row }) => (
          <BrandChip brand={brandMap.get(row.original.brandId)} />
        ),
      },
      {
        accessorKey: 'customerName',
        header: 'Customer',
        cell: ({ row }) => (
          <span className="text-sm text-foreground">
            {row.original.customerName ?? '—'}
          </span>
        ),
      },
      {
        id: 'items',
        header: 'Items',
        enableSorting: false,
        cell: ({ row }) => {
          const totalQty = row.original.items.reduce((s, i) => s + i.qty, 0)
          return (
            <span className="tabular-nums text-sm text-muted-foreground">
              {totalQty > 0 ? totalQty : '—'}
            </span>
          )
        },
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <StatusBadge status={row.original.status} />
        ),
      },
      {
        id: 'prep',
        header: 'Prep',
        enableSorting: false,
        cell: ({ row }) => {
          const { status, placedAt } = row.original
          if (status === 'COMPLETED' || status === 'CANCELLED') {
            return <span className="text-muted-foreground text-xs">—</span>
          }
          return (
            <span className="tabular-nums text-xs text-muted-foreground">
              {formatElapsed(placedAt)}
            </span>
          )
        },
      },
    ],
    [brandMap],
  )

  // ── Render ────────────────────────────────────────────────────────────────

  // Error state (full-page)
  if (error) {
    return (
      <div className="flex min-h-full flex-col gap-6 px-4 py-6 sm:px-6">
        <PageHeader
          title="Unified Order Dashboard"
          subtitle="All orders across every brand & platform, in real time"
        />
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-center">
          <p className="text-sm font-medium text-danger-text">{error}</p>
          <p className="mt-1 text-xs text-red-500/70">
            Make sure the backend is running on :4000
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-full flex-col gap-6 px-4 py-6 sm:px-6">

      {/* ── Page header ────────────────────────────────────────────────────── */}
      <PageHero
        eyebrow={greetingFor(user?.name)}
        title={<>Every outlet, <em className="not-italic text-ink-accent">one</em> view</>}
        lead="All orders across every brand & platform, in real time"
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => setMuted(m => !m)}
            aria-label={muted ? 'Unmute order alerts' : 'Mute order alerts'}
            className={
              muted
                ? 'border-border text-muted-foreground hover:text-foreground'
                : 'border-emerald-500/40 text-ink-accent hover:border-emerald-500/70 hover:text-ink-accent'
            }
          >
            {muted
              ? <><BellOff className="h-3.5 w-3.5" />Muted</>
              : <><Bell className="h-3.5 w-3.5" />Alert on</>
            }
          </Button>
        }
      />

      {/* ── KPI ribbon ─────────────────────────────────────────────────────── */}
      <KpiRibbon loading={loading}>
        <KpiCard
          icon={ReceiptText}
          label="Total Orders"
          value={orders.length}
        />
        <KpiCard
          icon={Clock}
          label="New"
          value={stageCounts.NEW}
        />
        <KpiCard
          icon={Flame}
          label="Preparing"
          value={stageCounts.PREPARING}
        />
        <KpiCard
          icon={CheckCircle2}
          label="Ready"
          value={stageCounts.READY}
        />
        <KpiCard
          icon={PackageCheck}
          label="Completed"
          value={stageCounts.COMPLETED}
        />
      </KpiRibbon>

      {/* ── Charts (W4a — Dashboard's biggest gap; derived client-side from the
          orders/brands state already fetched above, no new endpoints) ────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">

        {/* Orders today, by hour, STACKED BY BRAND (MoM 2026-07-01 #9 — "which
            brand is it?"). Backed by /analytics/orders-by-hour-by-brand via the
            self-contained chart component (owns its own fetch + states); the
            socket feed / simulator / order table below are untouched. */}
        <Card className="border-border bg-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold text-foreground">Orders Today</CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">Hourly order volume by brand, today</p>
          </CardHeader>
          <CardContent>
            {/* Derived from the order list: until it loads, "no orders" would be a guess. */}
            {loading ? (
              <Skeleton className="h-[240px] w-full rounded-xl" />
            ) : (
              <OrdersByHourByBrandChart brands={brands} buckets={hourBrandData} />
            )}
          </CardContent>
        </Card>

        {/* Aggregator split — fixed brand colors + legend + direct labels */}
        <Card className="border-border bg-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold text-foreground">Aggregator Split</CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">Loaded orders by platform</p>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-[240px] w-full rounded-xl" />
            ) : aggregatorData.length === 0 ? (
              <EmptyState
                icon={BarChart3}
                title="No orders yet"
                description="Platform share appears once orders come in."
                className="border-none bg-transparent py-10"
              />
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <PieChart>
                  <Pie
                    data={aggregatorData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={86}
                    paddingAngle={3}
                    strokeWidth={0}
                    label={({ percent }) => `${((percent ?? 0) * 100).toFixed(0)}%`}
                    labelLine={false}
                  >
                    {aggregatorData.map(entry => (
                      <Cell key={entry.aggregator} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value, name) => [`${value} orders`, String(name)]}
                    contentStyle={CHART_TOOLTIP_STYLE}
                  />
                  <Legend
                    iconType="circle"
                    iconSize={8}
                    formatter={(value) => (
                      <span className="text-xs text-muted-foreground">{value}</span>
                    )}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        {/* Top brands by order count — single-measure bar, brand emerald */}
        <Card className="border-border bg-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold text-foreground">Top Brands</CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">Orders by brand, top 6</p>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-[240px] w-full rounded-xl" />
            ) : topBrandsData.length === 0 ? (
              <EmptyState
                icon={BarChart3}
                title="No orders yet"
                description="Brand ranking appears once orders come in."
                className="border-none bg-transparent py-10"
              />
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                {/* Horizontal bars: up to six brand names never fit under vertical bars in a third-width card. */}
                <BarChart data={topBrandsData} layout="vertical" margin={{ top: 4, right: 12, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: CHART_TICK }}
                    tickLine={false}
                    axisLine={{ stroke: CHART_GRID }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    tick={{ fontSize: 11, fill: CHART_TICK }}
                    tickLine={false}
                    axisLine={false}
                    interval={0}
                    width={104}
                  />
                  <Tooltip
                    formatter={(v) => [`${v} orders`, 'Orders']}
                    contentStyle={CHART_TOOLTIP_STYLE}
                    cursor={{ fill: CHART_CURSOR_FILL }}
                  />
                  <Bar dataKey="count" fill={CHART_SINGLE} radius={[0, 4, 4, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Feed + Simulator ────────────────────────────────────────────────── */}
      <div className="flex min-w-0 flex-col gap-4 lg:flex-row">

        {/* ── Order feed ─────────────────────────────────────────────────── */}
        <section className="flex min-w-0 flex-1 flex-col gap-3">

          {/* Filter bar */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Brand */}
            <Select
              value={filters.brand_id || '_all'}
              onValueChange={v => setFilters(f => ({ ...f, brand_id: v === '_all' ? '' : v }))}
            >
              <SelectTrigger className="h-8 w-36 text-xs">
                <SelectValue placeholder="All Brands" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_all">All Brands</SelectItem>
                {brands.map(b => (
                  <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Aggregator */}
            <Select
              value={filters.aggregator || '_all'}
              onValueChange={v => setFilters(f => ({ ...f, aggregator: v === '_all' ? '' : v }))}
            >
              <SelectTrigger className="h-8 w-36 text-xs">
                <SelectValue placeholder="All Platforms" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_all">All Platforms</SelectItem>
                <SelectItem value="FOODPANDA">foodpanda</SelectItem>
                <SelectItem value="GRABFOOD">GrabFood</SelectItem>
                <SelectItem value="OTHER">Other</SelectItem>
              </SelectContent>
            </Select>

            {/* Status */}
            <Select
              value={filters.status || '_all'}
              onValueChange={v => setFilters(f => ({ ...f, status: v === '_all' ? '' : v }))}
            >
              <SelectTrigger className="h-8 w-36 text-xs">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_all">All Statuses</SelectItem>
                <SelectItem value="NEW">New</SelectItem>
                <SelectItem value="PREPARING">Preparing</SelectItem>
                <SelectItem value="READY">Ready</SelectItem>
                <SelectItem value="COMPLETED">Completed</SelectItem>
                <SelectItem value="CANCELLED">Cancelled</SelectItem>
              </SelectContent>
            </Select>

            {/* Station */}
            {stations.length > 0 && (
              <Select
                value={filters.station_id || '_all'}
                onValueChange={v => setFilters(f => ({ ...f, station_id: v === '_all' ? '' : v }))}
              >
                <SelectTrigger className="h-8 w-36 text-xs">
                  <SelectValue placeholder="All Stations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="_all">All Stations</SelectItem>
                  {stations.map(s => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {/* Clear */}
            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearFilters}
                className="h-8 gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <XCircle className="h-3.5 w-3.5" />
                Clear
              </Button>
            )}

            {/* Count */}
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">
              <PendingValue loading={loading}>
                {filteredOrders.length} order{filteredOrders.length !== 1 ? 's' : ''}
                {filteredOrders.length !== orders.length ? ` of ${orders.length}` : ''}
              </PendingValue>
            </span>
          </div>

          {/* DataTable */}
          <DataTable<OrderDetail>
            columns={columns}
            data={filteredOrders}
            loading={loading}
            searchPlaceholder="Search by order #, customer..."
            emptyTitle={hasActiveFilters ? 'No matching orders' : 'No orders yet'}
            emptyDescription={
              hasActiveFilters
                ? 'Try adjusting the filters above.'
                : 'Start the simulator in the panel on the right, or wait for a live order.'
            }
            pageSize={15}
          />
        </section>

        {/* ── Simulator panel ─────────────────────────────────────────────── */}
        <aside className="w-full shrink-0 lg:w-72">
          <SimulatorPanel brands={brands} />
        </aside>
      </div>
    </div>
  )
}
