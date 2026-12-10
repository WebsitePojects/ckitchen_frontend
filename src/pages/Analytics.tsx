/**
 * Analytics — FR-AN-01..05  (Reskin: M8 Sales & Performance — dark)
 *
 * FR-AN-01  Per-brand revenue + order volume for a selectable date range
 * FR-AN-02  Brand ranking top→weak; weakest brand flagged "Scale or Cut"
 * FR-AN-03  Orders-by-hour peak-load chart (single-date picker)
 * FR-AN-04  Aggregator split: foodpanda / GrabFood
 * FR-AN-05  Brand-specific margin using shared-ingredient recipe costing
 *
 * API endpoints (CK1-API-003 §9) — NOTE: all fields are snake_case:
 *   GET /analytics/brands?from&to        → { brand_id, name, revenue, order_count, avg_order_value, is_weakest }
 *   GET /analytics/orders-by-hour?date   → { hour (0-23), order_count }
 *   GET /analytics/aggregators?from&to   → { aggregator, order_count, revenue }
 *   GET /analytics/margins?from&to       → { brand_id, name, revenue, recipe_cost_total, margin, commission, net_margin }
 *
 * Sales Report (W3a, D33 #10) — RBAC OWNER/ACCOUNTING only (backend requireRole):
 *   GET /reports/sales?from&to&group_by=day|brand|outlet|aggregator
 *     → { from, to, group_by, rows: [{key, orders_count, gross_sales, net_sales}], totals }
 *   GET /reports/sales/export?format=xlsx|pdf&from&to&group_by → file download
 *
 * Chart library: recharts (already installed) — dark-styled.
 * All numeric renders: (v ?? 0).toLocaleString() — no raw .toLocaleString() on unknown.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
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
import type { ColumnDef } from '@tanstack/react-table'
import { isAxiosError } from 'axios'
import { toast } from 'sonner'
import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  DollarSign,
  FileSpreadsheet,
  FileText,
  Package,
  ReceiptText,
  Star,
  TrendingUp,
} from 'lucide-react'
import { apiClient, get } from '../lib/api'
import { useAuth } from '../auth/AuthContext'
import { hasRole } from '../auth/access'
import { useOutlet } from '../context/OutletContext'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select'
import { Skeleton } from '../components/ui/skeleton'
import PageContainer from '../components/layout/PageContainer'
import PageHeader from '../components/common/PageHeader'
import KpiCard from '../components/common/KpiCard'
import KpiRibbon from '../components/common/KpiRibbon'
import EmptyState from '../components/common/EmptyState'
import DataTable from '../components/common/DataTable'
import { AGGREGATOR_COLOR, AGGREGATOR_LABEL, CHART_CHROME, CHART_PALETTE, CHART_SINGLE, aggregatorLabel } from '../lib/theme'
import { useApiQuery } from '../hooks/useApiQuery'

// ─── API response types (snake_case — as the backend sends them) ───────────────

interface ApiBrandPerf {
  brand_id: string
  name: string
  revenue: number | null | undefined
  order_count: number | null | undefined
  avg_order_value: number | null | undefined
  is_weakest: boolean
}

interface ApiHourBucket {
  hour: number
  order_count: number | null | undefined
}

interface ApiAggregatorSplit {
  aggregator: string
  /** Sales channel (D60): one row per channel, so Lalamove and phone orders are apart. */
  channel_id?: string | null
  channel_name?: string
  color?: string | null
  order_count: number | null | undefined
  revenue: number | null | undefined
}

interface ApiMargin {
  brand_id: string
  name: string
  revenue: number | null | undefined
  recipe_cost_total: number | null | undefined
  /** Gross food margin: revenue - recipe cost. */
  margin: number | null | undefined
  /** Aggregator commission on that revenue (frozen rate per order). Absent on older APIs. */
  commission?: number | null
  /** What the brand keeps: revenue - recipe cost - commission. Absent on older APIs. */
  net_margin?: number | null
}

// ─── Date helpers ──────────────────────────────────────────────────────────────
//
// Timezone-correct date handling (client bug: empty Product Performance/Sales
// despite completed orders). The UI keeps yyyy-mm-dd strings for the
// <input type="date"> controls, but every query string sent to /analytics/*
// and /reports/sales* converts them to FULL ISO datetimes: from = LOCAL start
// of day → .toISOString(), to = LOCAL end of day (23:59:59.999) → .toISOString().
// Previously date-only strings were sent and the backend parsed `to` as
// midnight UTC — excluding all of "today" (and, for UTC+8 Manila, most of the
// last day of any range).

/** Local calendar date of `d` as yyyy-mm-dd (NOT UTC — .toISOString() would
 *  shift the date for UTC+ offsets before 8am Manila). */
function isoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** yyyy-mm-dd → ISO datetime at the LOCAL start of that day (00:00:00.000). */
function localDayStartISO(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0).toISOString()
}

/** yyyy-mm-dd → ISO datetime at the LOCAL end of that day (23:59:59.999). */
function localDayEndISO(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1, 23, 59, 59, 999).toISOString()
}

/** `from=…&to=…` query fragment: local-day bounds as URL-encoded ISO datetimes. */
function rangeParams(from: string, to: string): string {
  return `from=${encodeURIComponent(localDayStartISO(from))}&to=${encodeURIComponent(localDayEndISO(to))}`
}

function defaultRange() {
  const to   = new Date()
  const from = new Date()
  from.setDate(from.getDate() - 30)
  return { from: isoDate(from), to: isoDate(to) }
}

// ─── Currency formatter ────────────────────────────────────────────────────────

function fmtPHP(v: number | null | undefined): string {
  const n = v ?? 0
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    maximumFractionDigits: 0,
  }).format(n)
}

function fmtNum(v: number | null | undefined): string {
  return (v ?? 0).toLocaleString()
}

function fmtPct(v: number | null | undefined): string {
  return `${(v ?? 0).toFixed(1)}%`
}

// ─── Chart shared styles (matches Dashboard.tsx — W4a cross-page consistency) ──

const CHART_GRID   = CHART_CHROME.grid
const CHART_TICK   = CHART_CHROME.tick
const TOOLTIP_STYLE: React.CSSProperties = CHART_CHROME.tooltip
const CURSOR_FILL  = CHART_CHROME.cursor

// ─── Hour label helper ─────────────────────────────────────────────────────────

function hourLabel(h: number): string {
  if (h === 0)  return '12am'
  if (h < 12)   return `${h}am`
  if (h === 12) return '12pm'
  return `${h - 12}pm`
}

// ─── Date-range presets ────────────────────────────────────────────────────────

type RangePreset = '7d' | '30d' | '90d'

function presetRange(p: RangePreset): { from: string; to: string } {
  const to   = new Date()
  const from = new Date()
  const days = p === '7d' ? 7 : p === '30d' ? 30 : 90
  from.setDate(from.getDate() - days)
  return { from: isoDate(from), to: isoDate(to) }
}

// ─── Loading skeleton ──────────────────────────────────────────────────────────

function ChartSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-[200px] w-full rounded-xl" />
    </div>
  )
}

// ─── Section: KPI Ribbon ──────────────────────────────────────────────────────

interface KpiData {
  totalRevenue:   number
  totalOrders:    number
  avgOrderValue:  number
  topBrand:       string
}

function AnalyticsKpiRibbon({ data, loading }: { data: KpiData | null; loading: boolean }) {
  return (
    <KpiRibbon loading={loading} className="grid-cols-2 sm:grid-cols-4 xl:grid-cols-4">
      <KpiCard
        icon={DollarSign}
        label="Total Revenue"
        value={fmtPHP(data?.totalRevenue)}
      />
      <KpiCard
        icon={ReceiptText}
        label="Total Orders"
        value={fmtNum(data?.totalOrders)}
      />
      <KpiCard
        icon={TrendingUp}
        label="Avg Order Value"
        value={fmtPHP(data?.avgOrderValue)}
      />
      <KpiCard
        icon={Star}
        label="Top Brand"
        value={data?.topBrand ?? '—'}
      />
    </KpiRibbon>
  )
}

// ─── Section: Per-Brand Performance (FR-AN-01, FR-AN-02) ─────────────────────

// Stable empty list so sections without data yet don't re-render on a fresh [] each time.
const EMPTY_LIST: never[] = []

function BrandPerformanceSection({ from, to }: { from: string; to: string }) {
  // Cached + background refresh (hooks/useApiQuery.ts): no spinner on revisit.
  const { data: cached, loading, error } = useApiQuery<ApiBrandPerf[]>(`/analytics/brands?${rangeParams(from, to)}`, { fallbackError: 'Failed to load brand analytics.' })
  const data = cached ?? EMPTY_LIST as ApiBrandPerf[]

  const weakest  = data.find(b => b.is_weakest)
  // API returns ranked top→weak; with no sales in range nobody is "top".
  const topBrand = (data[0]?.revenue ?? 0) > 0 ? data[0] : undefined

  // Single-measure bar (revenue per brand) — ONE hue (CHART_SINGLE), never a
  // rainbow across brands; the only highlight is the weakest brand in red.
  const chartData = data.map((b) => ({
    name:     b.name,
    revenue:  b.revenue ?? 0,
    color:    b.is_weakest ? '#EF4444' : CHART_SINGLE,
    isWeak:   b.is_weakest,
    brand_id: b.brand_id,
  }))

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base font-semibold text-foreground">
              Per-Brand Performance
            </CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Revenue · Orders · Avg order value — ranked top to weak
            </p>
          </div>
          {weakest && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-2.5 py-1 text-xs font-semibold text-danger-text ring-1 ring-inset ring-red-500/30">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
              Scale or Cut: {weakest.name}
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent>
        {loading ? (
          <ChartSkeleton />
        ) : error ? (
          <p className="py-4 text-center text-sm text-danger-text">{error}</p>
        ) : data.length === 0 ? (
          <EmptyState
            icon={BarChart3}
            title="No brand data yet"
            description="No data yet — run the simulator to generate orders"
          />
        ) : (
          <>
            {/* Revenue bar chart */}
            <div className="mb-6">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={chartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: CHART_TICK }}
                    tickLine={false}
                    axisLine={{ stroke: CHART_GRID }}
                    interval={0}
                  />
                  <YAxis
                    domain={[0, (max: number) => (max > 0 ? max : 1000)]}
                    tickFormatter={v => fmtPHPTick(v as number)}
                    tick={{ fontSize: 11, fill: CHART_TICK }}
                    tickLine={false}
                    axisLine={false}
                    width={52}
                  />
                  <Tooltip
                    formatter={(v) => [fmtPHP(Number(v)), 'Revenue']}
                    contentStyle={TOOLTIP_STYLE}
                    cursor={{ fill: CURSOR_FILL }}
                  />
                  <Bar dataKey="revenue" radius={[4, 4, 0, 0]}>
                    {chartData.map((entry) => (
                      <Cell key={entry.brand_id} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Ranked table */}
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-card/60 text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2.5 text-left">#</th>
                    <th className="px-4 py-2.5 text-left">Brand</th>
                    <th className="px-4 py-2.5 text-right">Revenue</th>
                    <th className="px-4 py-2.5 text-right">Orders</th>
                    <th className="px-4 py-2.5 text-right">Avg Order</th>
                    <th className="px-4 py-2.5 text-center">Signal</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((b, idx) => (
                    <tr
                      key={b.brand_id}
                      className={[
                        'border-b border-border/50 last:border-0',
                        b.is_weakest ? 'bg-red-500/5' : '',
                      ].join(' ')}
                    >
                      <td className="px-4 py-2.5 font-bold tabular-nums text-muted-foreground">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 flex-shrink-0 rounded-full"
                            style={{ backgroundColor: chartData[idx]?.color ?? CHART_SINGLE }}
                          />
                          <span className="font-medium text-foreground">{b.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground">
                        {fmtPHP(b.revenue)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground">
                        {fmtNum(b.order_count)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground">
                        {fmtPHP(b.avg_order_value)}
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        {b.is_weakest ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-danger-text ring-1 ring-inset ring-red-500/30">
                            <AlertTriangle className="h-3 w-3" aria-hidden />
                            Scale or Cut
                          </span>
                        ) : idx === 0 && topBrand ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-ink-accent ring-1 ring-inset ring-emerald-500/30">
                            <Star className="h-3 w-3" aria-hidden />
                            Top
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Section: Orders by Hour (FR-AN-03) ───────────────────────────────────────

function OrdersByHourSection({ date }: { date: string }) {
  // Cached + background refresh (hooks/useApiQuery.ts): no spinner on revisit.
  const { data: cached, loading, error } = useApiQuery<ApiHourBucket[]>(`/analytics/orders-by-hour?date=${date}`, { fallbackError: 'Failed to load hourly data.' })
  const data = cached ?? EMPTY_LIST as ApiHourBucket[]

  // Build a full 24-hour scaffold (sparse data from API)
  const chartData = Array.from({ length: 24 }, (_, h) => {
    const found = data.find(d => d.hour === h)
    return { hour: h, order_count: found?.order_count ?? 0 }
  })

  const peak = chartData.reduce(
    (acc, d) => ((d.order_count ?? 0) > (acc.order_count ?? 0) ? d : acc),
    chartData[0] ?? { hour: 0, order_count: 0 },
  )
  const hasPeak = (peak?.order_count ?? 0) > 0

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base font-semibold text-foreground">
              Orders by Hour
            </CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Peak-load view — informs kitchen staffing
            </p>
          </div>
          {hasPeak && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-warn-text ring-1 ring-inset ring-amber-500/30">
              <CalendarDays className="h-3.5 w-3.5" aria-hidden />
              Peak: {hourLabel(peak.hour)} ({fmtNum(peak.order_count)} orders)
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent>
        {loading ? (
          <ChartSkeleton />
        ) : error ? (
          <p className="py-4 text-center text-sm text-danger-text">{error}</p>
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={chartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
              <XAxis
                dataKey="hour"
                tickFormatter={hourLabel}
                tick={{ fontSize: 10, fill: CHART_TICK }}
                tickLine={false}
                axisLine={{ stroke: CHART_GRID }}
                interval={1}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 11, fill: CHART_TICK }}
                tickLine={false}
                axisLine={false}
                width={32}
              />
              <Tooltip
                formatter={(v) => [fmtNum(Number(v)), 'Orders']}
                labelFormatter={(label) => hourLabel(Number(label))}
                contentStyle={TOOLTIP_STYLE}
                cursor={{ fill: CURSOR_FILL }}
              />
              <Bar dataKey="order_count" radius={[4, 4, 0, 0]}>
                {chartData.map(entry => (
                  <Cell
                    key={entry.hour}
                    fill={
                      hasPeak && entry.hour === peak.hour
                        ? '#F59E0B'      // amber — peak hour highlighted
                        : CHART_SINGLE   // single-measure chart: one hue for all other hours
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Section: Aggregator Split (FR-AN-04) ─────────────────────────────────────

const channelKey = (d: ApiAggregatorSplit) => d.channel_id ?? d.aggregator
const channelLabel = (d: ApiAggregatorSplit) =>
  d.channel_name ?? AGGREGATOR_LABEL[d.aggregator as keyof typeof AGGREGATOR_LABEL] ?? d.aggregator
const channelColor = (d: ApiAggregatorSplit) =>
  d.color ?? AGGREGATOR_COLOR[d.aggregator as keyof typeof AGGREGATOR_COLOR] ?? '#71717A'

function AggregatorSplitSection({ from, to }: { from: string; to: string }) {
  // Cached + background refresh (hooks/useApiQuery.ts): no spinner on revisit.
  const { data: cached, loading, error } = useApiQuery<ApiAggregatorSplit[]>(`/analytics/aggregators?${rangeParams(from, to)}`, { fallbackError: 'Failed to load aggregator data.' })
  const data = cached ?? EMPTY_LIST as ApiAggregatorSplit[]

  const totalOrders  = data.reduce((s, d) => s + (d.order_count ?? 0), 0)
  const totalRevenue = data.reduce((s, d) => s + (d.revenue   ?? 0), 0)

  const pieData = data.map(d => ({
    name:    channelLabel(d),
    value:   d.order_count ?? 0,
    revenue: d.revenue ?? 0,
    color:   channelColor(d),
    key:     channelKey(d),
  }))

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold text-foreground">
          Aggregator Split
        </CardTitle>
        <p className="text-xs text-muted-foreground">Orders and revenue by delivery platform</p>
      </CardHeader>

      <CardContent>
        {loading ? (
          <ChartSkeleton />
        ) : error ? (
          <p className="py-4 text-center text-sm text-danger-text">{error}</p>
        ) : data.length === 0 ? (
          <EmptyState
            icon={BarChart3}
            title="No aggregator data yet"
            description="No data yet — run the simulator to generate orders"
          />
        ) : (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            {/* Donut chart */}
            <div className="flex-shrink-0 self-center">
              <ResponsiveContainer width={200} height={200}>
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={3}
                    strokeWidth={0}
                  >
                    {pieData.map(entry => (
                      <Cell key={entry.key} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value, name) => {
                      const v = Number(value)
                      const pct = totalOrders > 0 ? ((v / totalOrders) * 100).toFixed(1) : '0'
                      return [`${fmtNum(v)} orders (${pct}%)`, String(name)]
                    }}
                    contentStyle={TOOLTIP_STYLE}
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
            </div>

            {/* Summary table */}
            <div className="flex-1 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="pb-2.5 text-left">Platform</th>
                    <th className="pb-2.5 text-right">Orders</th>
                    <th className="pb-2.5 text-right">Share</th>
                    <th className="pb-2.5 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map(d => {
                    const orders = d.order_count ?? 0
                    const rev    = d.revenue ?? 0
                    const color  = channelColor(d)
                    const label  = channelLabel(d)
                    return (
                      <tr key={channelKey(d)} className="border-b border-border/50 last:border-0">
                        <td className="py-2.5">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 flex-shrink-0 rounded-full"
                              style={{ backgroundColor: color }}
                            />
                            <span className="font-medium text-foreground">{label}</span>
                          </div>
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-foreground">
                          {fmtNum(orders)}
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-muted-foreground">
                          {totalOrders > 0 ? fmtPct((orders / totalOrders) * 100) : '—'}
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-foreground">
                          {fmtPHP(rev)}
                        </td>
                      </tr>
                    )
                  })}
                  <tr className="font-semibold">
                    <td className="pt-2.5 text-foreground">Total</td>
                    <td className="pt-2.5 text-right tabular-nums text-foreground">{fmtNum(totalOrders)}</td>
                    <td className="pt-2.5 text-right text-muted-foreground">100%</td>
                    <td className="pt-2.5 text-right tabular-nums text-foreground">{fmtPHP(totalRevenue)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Section: Brand Margins (FR-AN-05) ────────────────────────────────────────

function marginColor(marginPct: number): string {
  if (marginPct >= 20) return 'text-ink-accent'
  if (marginPct >= 0)  return 'text-warn-text'
  return 'text-danger-text'
}

function BrandMarginsSection({ from, to }: { from: string; to: string }) {
  // Cached + background refresh (hooks/useApiQuery.ts): no spinner on revisit.
  const { data: cached, loading, error } = useApiQuery<ApiMargin[]>(`/analytics/margins?${rangeParams(from, to)}`, { fallbackError: 'Failed to load margin data.' })
  const data = cached ?? EMPTY_LIST as ApiMargin[]

  // Net margin (after commission) is what the business keeps, so rank by it; older APIs
  // without commission fall back to the food margin.
  const netOf = (b: ApiMargin) => b.net_margin ?? b.margin ?? 0
  const sorted = [...data].sort((a, b) => netOf(b) - netOf(a))

  const chartData = sorted.map((b, i) => ({
    name:       b.name,
    revenue:    b.revenue ?? 0,
    cost:       b.recipe_cost_total ?? 0,
    margin:     b.margin ?? 0,
    marginPct:  (b.revenue ?? 0) > 0 ? ((b.margin ?? 0) / (b.revenue ?? 1)) * 100 : 0,
    commission: b.commission ?? 0,
    net:        netOf(b),
    netPct:     (b.revenue ?? 0) > 0 ? (netOf(b) / (b.revenue ?? 1)) * 100 : 0,
    color:      CHART_PALETTE[i % CHART_PALETTE.length],
    brand_id:   b.brand_id,
  }))

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold text-foreground">
          Brand Margins
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Revenue minus shared-ingredient recipe cost per brand
        </p>
      </CardHeader>

      <CardContent>
        {loading ? (
          <ChartSkeleton />
        ) : error ? (
          <p className="py-4 text-center text-sm text-danger-text">{error}</p>
        ) : sorted.length === 0 ? (
          <EmptyState
            icon={BarChart3}
            title="No margin data yet"
            description="No data yet — run the simulator to generate orders"
          />
        ) : (
          <>
            {/* Grouped bar chart */}
            <div className="mb-6">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={chartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: CHART_TICK }}
                    tickLine={false}
                    axisLine={{ stroke: CHART_GRID }}
                    interval={0}
                  />
                  <YAxis
                    tickFormatter={v => `₱${((v as number) / 1000).toFixed(0)}k`}
                    tick={{ fontSize: 11, fill: CHART_TICK }}
                    tickLine={false}
                    axisLine={false}
                    width={52}
                  />
                  <Tooltip
                    formatter={(v, name) => {
                      const labels: Record<string, string> = {
                        revenue: 'Revenue',
                        cost:    'Recipe Cost',
                        margin:  'Margin',
                      }
                      return [fmtPHP(Number(v)), labels[String(name)] ?? String(name)]
                    }}
                    contentStyle={TOOLTIP_STYLE}
                    cursor={{ fill: CURSOR_FILL }}
                  />
                  <Legend
                    iconType="square"
                    iconSize={10}
                    formatter={(value) => {
                      const labels: Record<string, string> = {
                        revenue: 'Revenue',
                        cost:    'Recipe Cost',
                        margin:  'Margin',
                      }
                      return (
                        <span className="text-xs text-muted-foreground">
                          {labels[value] ?? value}
                        </span>
                      )
                    }}
                  />
                  <Bar dataKey="revenue" name="revenue" fill="#14B8A6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="cost"    name="cost"    fill="#EF4444" radius={[4, 4, 0, 0]} opacity={0.7} />
                  <Bar dataKey="margin"  name="margin"  fill="#10B981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Margin table */}
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-card/60 text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2.5 text-left">Brand</th>
                    <th className="px-4 py-2.5 text-right">Revenue</th>
                    <th className="px-4 py-2.5 text-right">Recipe Cost</th>
                    <th className="px-4 py-2.5 text-right">Food margin</th>
                    <th className="px-4 py-2.5 text-right">Commission</th>
                    <th className="px-4 py-2.5 text-right">Net (kept)</th>
                    <th className="px-4 py-2.5 text-right">Net %</th>
                  </tr>
                </thead>
                <tbody>
                  {chartData.map((b) => (
                    <tr key={b.brand_id} className="border-b border-border/50 last:border-0">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 flex-shrink-0 rounded-full"
                            style={{ backgroundColor: b.color }}
                          />
                          <span className="font-medium text-foreground">{b.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground">
                        {fmtPHP(b.revenue)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-danger-text">
                        {fmtPHP(b.cost)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground">
                        {fmtPHP(b.margin)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-danger-text">
                        {fmtPHP(b.commission)}
                      </td>
                      <td className={['px-4 py-2.5 text-right tabular-nums font-semibold', marginColor(b.netPct)].join(' ')}>
                        {fmtPHP(b.net)}
                      </td>
                      <td className={['px-4 py-2.5 text-right tabular-nums', marginColor(b.netPct)].join(' ')}>
                        {fmtPct(b.netPct)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Section: Product Performance (MoM 2026-07-01 #8 — "Brand and Product
//     Performance"; brand perf already exists, product perf did not) ───────────
//
// Backed by GET /analytics/products?from&to → top menu items by revenue.
// NOTE: this endpoint returns **camelCase** fields (menuItemId/qtySold/…), unlike
// the older snake_case analytics endpoints above — typed accordingly.
// Chart: single measure (revenue) → ONE hue (CHART_SINGLE), horizontal bars so
// long product names stay readable (dataviz: never rainbow one measure). Full
// per-item detail (product · brand · qty · revenue · orders) lives in the table.

interface ApiProductPerf {
  menuItemId: string
  name: string
  brandId: string
  brandName: string
  qtySold: number | null | undefined
  revenue: number | null | undefined
  orders: number | null | undefined
}

const PRODUCT_TOP_N = 10

/** Axis tick that stays distinct at every scale: ₱0, ₱850, ₱1.2k, ₱12k, ₱1.5M. */
function fmtPHPTick(v: number): string {
  const abs = Math.abs(v)
  const trim = (n: number, digits: number) => n.toFixed(digits).replace(/\.0$/, '')
  if (abs >= 1_000_000) return `₱${trim(v / 1_000_000, 1)}M`
  if (abs >= 10_000) return `₱${trim(v / 1000, 0)}k`
  if (abs >= 1000) return `₱${trim(v / 1000, 1)}k`
  return `₱${v.toFixed(0)}`
}

/** Compact ₱ axis tick — full precision stays in the tooltip + table. */
function fmtPHPAxis(v: number): string {
  if (Math.abs(v) >= 1000) return `₱${(v / 1000).toFixed(0)}k`
  return `₱${v.toFixed(0)}`
}

/** Truncate a long product name for the y-axis tick (full name in tooltip/table). */
function truncateLabel(s: string, max = 18): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

function ProductTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: Array<{ payload?: ApiProductPerf }>
}) {
  if (!active || !payload || payload.length === 0) return null
  const p = payload[0]?.payload
  if (!p) return null
  return (
    <div
      className="rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground"
    >
      <p className="font-semibold text-foreground">{p.name}</p>
      <p className="mb-1.5 text-muted-foreground">{p.brandName}</p>
      <dl className="space-y-0.5">
        <div className="flex items-center justify-between gap-4">
          <dt className="text-muted-foreground">Revenue</dt>
          <dd className="tabular-nums text-ink-accent">{fmtPHP(p.revenue)}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-muted-foreground">Qty sold</dt>
          <dd className="tabular-nums text-foreground">{fmtNum(p.qtySold)}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-muted-foreground">Orders</dt>
          <dd className="tabular-nums text-foreground">{fmtNum(p.orders)}</dd>
        </div>
      </dl>
    </div>
  )
}

function ProductPerformanceSection({ from, to }: { from: string; to: string }) {
  // Cached + background refresh (hooks/useApiQuery.ts): no spinner on revisit.
  const { data: cached, loading, error } = useApiQuery<ApiProductPerf[]>(`/analytics/products?${rangeParams(from, to)}`, { fallbackError: 'Failed to load product performance.' })
  const data = cached ?? EMPTY_LIST as ApiProductPerf[]

  // API is already revenue-desc; defensively re-sort, then take the top N.
  const topProducts = useMemo(
    () =>
      [...data]
        .sort((a, b) => (b.revenue ?? 0) - (a.revenue ?? 0))
        .slice(0, PRODUCT_TOP_N)
        .map(p => ({ ...p, revenue: p.revenue ?? 0 })),
    [data],
  )
  // ~34px per row keeps horizontal bars legible regardless of count.
  const chartHeight = Math.max(topProducts.length * 34 + 24, 140)

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold text-foreground">
          Product Performance
        </CardTitle>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Top menu items by revenue{data.length > PRODUCT_TOP_N ? ` (top ${PRODUCT_TOP_N} of ${data.length})` : ''} — across all brands
        </p>
      </CardHeader>

      <CardContent>
        {loading ? (
          <ChartSkeleton />
        ) : error ? (
          <p className="py-4 text-center text-sm text-danger-text">{error}</p>
        ) : topProducts.length === 0 ? (
          <EmptyState
            icon={Package}
            title="No product sales yet"
            description="No data yet — run the simulator to generate orders"
          />
        ) : (
          <>
            {/* Horizontal revenue bar chart (single measure → one hue) */}
            <div className="mb-6 w-full overflow-x-auto">
              <ResponsiveContainer width="100%" height={chartHeight}>
                <BarChart
                  data={topProducts}
                  layout="vertical"
                  margin={{ top: 4, right: 16, bottom: 4, left: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} horizontal={false} />
                  <XAxis
                    type="number"
                    tickFormatter={v => fmtPHPAxis(v as number)}
                    tick={{ fontSize: 11, fill: CHART_TICK }}
                    tickLine={false}
                    axisLine={{ stroke: CHART_GRID }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    tickFormatter={v => truncateLabel(String(v))}
                    tick={{ fontSize: 11, fill: CHART_TICK }}
                    tickLine={false}
                    axisLine={false}
                    width={132}
                    interval={0}
                  />
                  <Tooltip content={<ProductTooltip />} cursor={{ fill: CURSOR_FILL }} />
                  <Bar dataKey="revenue" fill={CHART_SINGLE} radius={[0, 4, 4, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Compact detail table */}
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-card/60 text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2.5 text-left">#</th>
                    <th className="px-4 py-2.5 text-left">Product</th>
                    <th className="px-4 py-2.5 text-left">Brand</th>
                    <th className="px-4 py-2.5 text-right">Qty Sold</th>
                    <th className="px-4 py-2.5 text-right">Revenue</th>
                    <th className="px-4 py-2.5 text-right">Orders</th>
                  </tr>
                </thead>
                <tbody>
                  {topProducts.map((p, idx) => (
                    <tr key={p.menuItemId} className="border-b border-border/50 last:border-0">
                      <td className="px-4 py-2.5 font-bold tabular-nums text-muted-foreground">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-foreground">{p.name}</td>
                      <td className="px-4 py-2.5 text-muted-foreground">{p.brandName}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground">
                        {fmtNum(p.qtySold)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-ink-accent">
                        {fmtPHP(p.revenue)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground">
                        {fmtNum(p.orders)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Section: Sales Report (client req #10, D33 / backend W3a) ────────────────
//
// Gated separately from the rest of /reports: PAGE_ROLES allows OUTLET_MANAGER /
// BRAND_MANAGER / PURCHASING / ACCOUNTING onto this page, but the backend's
// GET /reports/sales* routes only allow OWNER + ACCOUNTING (requireRole). This
// section is hidden (not rendered) for roles the API would 403 — see the
// `hasRole(user?.role, ['ACCOUNTING'])` gate at the bottom of this file.

type SalesGroupBy = 'day' | 'brand' | 'outlet' | 'aggregator'

interface ApiSalesRow {
  key: string
  orders_count: number
  gross_sales: number
  net_sales: number
}

interface ApiSalesReport {
  from: string
  to: string
  group_by: SalesGroupBy
  rows: ApiSalesRow[]
  totals: ApiSalesRow
}

const SALES_GROUP_BY_OPTIONS: { value: SalesGroupBy; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'brand', label: 'Brand' },
  { value: 'outlet', label: 'Outlet' },
  { value: 'aggregator', label: 'Aggregator' },
]

function salesGroupByLabel(groupBy: SalesGroupBy): string {
  return SALES_GROUP_BY_OPTIONS.find(o => o.value === groupBy)?.label ?? groupBy
}

/** Row `key` is a raw date/name/aggregator-code string — render it per group_by. */
function formatSalesRowKey(key: string, groupBy: SalesGroupBy): string {
  if (groupBy === 'day') {
    const d = new Date(`${key}T00:00:00Z`)
    if (Number.isNaN(d.getTime())) return key
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  }
  if (groupBy === 'aggregator') {
    return aggregatorLabel(key)
  }
  return key
}

/** Current UTC calendar month as YYYY-MM-DD bounds — mirrors the backend's default (routes.ts currentMonthRange). */
function currentMonthRange(): { from: string; to: string } {
  const now = new Date()
  const from = new Date(now.getFullYear(), now.getMonth(), 1)
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return { from: isoDate(from), to: isoDate(to) }
}

/** Pulls `filename="..."` out of a Content-Disposition header; falls back if absent/unparseable. */
function filenameFromContentDisposition(header: string | undefined, fallback: string): string {
  if (!header) return fallback
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header)
  return match?.[1] ?? fallback
}

/**
 * Triggers a browser download from an in-memory Blob. Needed because the export
 * endpoint requires the JWT + X-Outlet-Id headers (via apiClient) — a plain
 * <a href="/api/...">  link can't carry those, so the file must be fetched as a
 * blob first and then "downloaded" via a throwaway object URL + anchor click.
 */
function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = window.URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.URL.revokeObjectURL(url)
}

/**
 * With `responseType: 'blob'`, axios also delivers ERROR bodies as a Blob
 * (not JSON) — so the api.ts response interceptor's normal `{ error }` unwrap
 * never fires and `err.message` is just axios's generic "Request failed with
 * status code 4xx/5xx". Re-parse the blob as the CK1-API-003 §1 error shape
 * here so the export failure toast shows the real backend reason (e.g. the
 * 400 "'from' must not be after 'to'" validation message).
 */
async function resolveExportErrorMessage(err: unknown): Promise<string> {
  if (isAxiosError(err) && err.response?.data instanceof Blob) {
    try {
      const text = await err.response.data.text()
      const parsed = JSON.parse(text) as { error?: { message?: string } }
      if (parsed?.error?.message) return parsed.error.message
    } catch {
      // Not JSON (or empty) — fall through to the generic message below.
    }
  }
  return err instanceof Error ? err.message : 'Export failed.'
}

function SalesReportSection() {
  // Outlet-scoping leak fix: GET /reports/sales IS outlet-scoped server-side
  // (routes.ts's resolveOutletContext + outletFilterFromRequest — unlike the
  // /analytics/* endpoints above, which are deliberately platform-wide), but
  // this effect never depended on the selected outlet, so switching outlets
  // left the previous outlet's sales report on screen. selectedOutletId is
  // now a deliberate re-run trigger below.
  const { selectedOutletId } = useOutlet()
  const monthDefaults = currentMonthRange()

  // Draft controls (edited freely; only take effect on "Apply")
  const [fromInput, setFromInput] = useState(monthDefaults.from)
  const [toInput, setToInput] = useState(monthDefaults.to)
  const [groupByInput, setGroupByInput] = useState<SalesGroupBy>('day')
  const [rangeError, setRangeError] = useState<string | null>(null)

  // Applied filters — what was actually fetched
  const [appliedFrom, setAppliedFrom] = useState(monthDefaults.from)
  const [appliedTo, setAppliedTo] = useState(monthDefaults.to)
  const [appliedGroupBy, setAppliedGroupBy] = useState<SalesGroupBy>('day')

  const [report, setReport] = useState<ApiSalesReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    get<ApiSalesReport>(
      `/reports/sales?${rangeParams(appliedFrom, appliedTo)}&group_by=${appliedGroupBy}`,
    )
      .then(res => { if (!cancelled) setReport(res.data) })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load sales report.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [appliedFrom, appliedTo, appliedGroupBy, selectedOutletId])

  // Sales-over-time chart — only meaningful when day-grouped; sorted
  // chronologically (row order from the API isn't guaranteed).
  const salesChartData = useMemo(() => {
    if (!report || report.group_by !== 'day') return []
    return [...report.rows]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(r => ({ label: formatSalesRowKey(r.key, 'day'), net_sales: r.net_sales, gross_sales: r.gross_sales }))
  }, [report])

  const handleApply = useCallback(() => {
    if (fromInput && toInput && fromInput > toInput) {
      setRangeError("'From' must not be after 'To'.")
      return
    }
    setRangeError(null)
    setAppliedFrom(fromInput)
    setAppliedTo(toInput)
    setAppliedGroupBy(groupByInput)
  }, [fromInput, toInput, groupByInput])

  const handleExport = useCallback(async (format: 'xlsx' | 'pdf') => {
    setExporting(format)
    try {
      const res = await apiClient.get('/reports/sales/export', {
        params: {
          from: localDayStartISO(appliedFrom),
          to: localDayEndISO(appliedTo),
          group_by: appliedGroupBy,
          format,
        },
        responseType: 'blob',
      })
      const fallback = `orion-sales.${format}`
      const disposition = (res.headers as Record<string, string> | undefined)?.['content-disposition']
      const filename = filenameFromContentDisposition(disposition, fallback)
      triggerBlobDownload(res.data as Blob, filename)
    } catch (e) {
      const message = await resolveExportErrorMessage(e)
      toast.error('Export failed', { description: message })
    } finally {
      setExporting(null)
    }
  }, [appliedFrom, appliedTo, appliedGroupBy])

  const columns = useMemo<ColumnDef<ApiSalesRow, unknown>[]>(() => [
    {
      id: 'key',
      header: salesGroupByLabel(appliedGroupBy),
      cell: ({ row }) => (
        <span className="font-medium text-foreground">
          {formatSalesRowKey(row.original.key, appliedGroupBy)}
        </span>
      ),
    },
    {
      id: 'orders_count',
      accessorKey: 'orders_count',
      header: 'Orders',
      cell: ({ getValue }) => <span className="tabular-nums">{fmtNum(getValue<number>())}</span>,
    },
    {
      id: 'gross_sales',
      accessorKey: 'gross_sales',
      header: 'Gross Sales',
      cell: ({ getValue }) => <span className="tabular-nums">{fmtPHP(getValue<number>())}</span>,
    },
    {
      id: 'net_sales',
      accessorKey: 'net_sales',
      header: 'Net Sales',
      cell: ({ getValue }) => <span className="tabular-nums">{fmtPHP(getValue<number>())}</span>,
    },
  ], [appliedGroupBy])

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold text-foreground">Sales Report</CardTitle>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Gross + net sales for the selected range — grouped by day, brand, outlet, or aggregator
        </p>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Controls row */}
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor="sales-from" className="text-xs text-muted-foreground">From</label>
            <Input
              id="sales-from"
              type="date"
              value={fromInput}
              onChange={e => setFromInput(e.target.value)}
              className="h-9 w-36 [color-scheme:dark]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="sales-to" className="text-xs text-muted-foreground">To</label>
            <Input
              id="sales-to"
              type="date"
              value={toInput}
              onChange={e => setToInput(e.target.value)}
              className="h-9 w-36 [color-scheme:dark]"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Group by</label>
            <Select value={groupByInput} onValueChange={v => setGroupByInput(v as SalesGroupBy)}>
              <SelectTrigger className="h-9 w-32 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SALES_GROUP_BY_OPTIONS.map(o => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button size="sm" onClick={handleApply} className="h-9">Apply</Button>

          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleExport('xlsx')}
              disabled={exporting !== null}
              className="h-9"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden />
              {exporting === 'xlsx' ? 'Exporting…' : 'Export Excel'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleExport('pdf')}
              disabled={exporting !== null}
              className="h-9"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden />
              {exporting === 'pdf' ? 'Exporting…' : 'Export PDF'}
            </Button>
          </div>
        </div>

        {rangeError && <p className="text-xs text-danger-text">{rangeError}</p>}

        <p className="text-xs text-muted-foreground">
          Net = gross minus aggregator commission; commission rates default to 0 until configured.
        </p>

        {/* KPI ribbon */}
        <KpiRibbon loading={loading} className="grid-cols-1 sm:grid-cols-3 xl:grid-cols-3">
          <KpiCard icon={ReceiptText} label="Orders" value={fmtNum(report?.totals.orders_count)} />
          <KpiCard icon={DollarSign} label="Gross Sales" value={fmtPHP(report?.totals.gross_sales)} />
          <KpiCard icon={TrendingUp} label="Net Sales" value={fmtPHP(report?.totals.net_sales)} />
        </KpiRibbon>

        {/* Sales-over-time — day-grouped only (client req #10); single hue */}
        {appliedGroupBy === 'day' && (
          loading ? (
            <ChartSkeleton />
          ) : salesChartData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={salesChartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                <defs>
                  <linearGradient id="salesOverTimeFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={CHART_SINGLE} stopOpacity={0.35} />
                    <stop offset="95%" stopColor={CHART_SINGLE} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: CHART_TICK }}
                  tickLine={false}
                  axisLine={{ stroke: CHART_GRID }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tickFormatter={v => `₱${((v as number) / 1000).toFixed(0)}k`}
                  tick={{ fontSize: 11, fill: CHART_TICK }}
                  tickLine={false}
                  axisLine={false}
                  width={52}
                />
                <Tooltip
                  formatter={(v) => [fmtPHP(Number(v)), 'Net Sales']}
                  contentStyle={TOOLTIP_STYLE}
                />
                <Area type="monotone" dataKey="net_sales" stroke={CHART_SINGLE} strokeWidth={2} fill="url(#salesOverTimeFill)" />
              </AreaChart>
            </ResponsiveContainer>
          ) : null
        )}

        {error && <p className="py-2 text-center text-sm text-danger-text">{error}</p>}

        <DataTable<ApiSalesRow>
          columns={columns}
          data={report?.rows ?? []}
          loading={loading}
          emptyTitle="No sales in this range"
          emptyDescription="No completed orders match the selected filters — try widening the date range."
          pageSize={10}
        />
      </CardContent>
    </Card>
  )
}

// ─── Main Analytics page ───────────────────────────────────────────────────────

export default function Analytics() {
  const { user } = useAuth()
  const defaults = defaultRange()

  const [preset, setPreset]         = useState<RangePreset>('30d')
  const [appliedFrom, setAppliedFrom] = useState(defaults.from)
  const [appliedTo,   setAppliedTo]   = useState(defaults.to)
  const [date,        setDate]        = useState(isoDate(new Date()))

  // Brand data is fetched here for the KPI ribbon (avoids a separate endpoint)
  const [brandsKpi,    setBrandsKpi]    = useState<ApiBrandPerf[]>([])
  const [kpiLoading,   setKpiLoading]   = useState(true)

  // Apply a preset range
  const applyPreset = useCallback((p: RangePreset) => {
    setPreset(p)
    const { from, to } = presetRange(p)
    setAppliedFrom(from)
    setAppliedTo(to)
  }, [])

  // Fetch brand data for KPI ribbon (re-runs when date range changes)
  useEffect(() => {
    let cancelled = false
    setKpiLoading(true)
    get<ApiBrandPerf[]>(`/analytics/brands?${rangeParams(appliedFrom, appliedTo)}`)
      .then(res => { if (!cancelled) setBrandsKpi(res.data ?? []) })
      .catch(() => { if (!cancelled) setBrandsKpi([]) })
      .finally(() => { if (!cancelled) setKpiLoading(false) })
    return () => { cancelled = true }
  }, [appliedFrom, appliedTo])

  // Derived KPI values (null-guarded)
  const kpiData: KpiData | null = kpiLoading ? null : (() => {
    const totalRevenue  = brandsKpi.reduce((s, b) => s + (b.revenue     ?? 0), 0)
    const totalOrders   = brandsKpi.reduce((s, b) => s + (b.order_count ?? 0), 0)
    const avgOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0
    const topBrand      = (brandsKpi[0]?.revenue ?? 0) > 0 ? brandsKpi[0].name : '—'
    return { totalRevenue, totalOrders, avgOrderValue, topBrand }
  })()

  return (
    <PageContainer>

      {/* ── Page header ── */}
      <PageHeader
        title="Sales & Performance"
        subtitle="Revenue · Brand ranking · Peak hours · Aggregator split · Margins"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Range preset */}
            <Select value={preset} onValueChange={v => applyPreset(v as RangePreset)}>
              <SelectTrigger className="h-8 w-32 text-xs">
                <SelectValue placeholder="Date range" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
                <SelectItem value="90d">Last 90 days</SelectItem>
              </SelectContent>
            </Select>

            {/* Hourly-view date */}
            <div className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5">
              <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              <label className="sr-only" htmlFor="hourly-date">Hourly view date</label>
              <input
                id="hourly-date"
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                max={isoDate(new Date())}
                className="bg-transparent text-xs text-foreground focus:outline-none [color-scheme:dark]"
              />
            </div>
          </div>
        }
      />

      {/* ── KPI ribbon ── */}
      <AnalyticsKpiRibbon data={kpiData} loading={kpiLoading} />

      {/* ── Per-brand performance ── */}
      <BrandPerformanceSection from={appliedFrom} to={appliedTo} />

      {/* ── Orders by hour ── */}
      <OrdersByHourSection date={date} />

      {/* ── Aggregator split + Brand margins (side by side on wide screens) ── */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <AggregatorSplitSection from={appliedFrom} to={appliedTo} />
        <BrandMarginsSection    from={appliedFrom} to={appliedTo} />
      </div>

      {/* ── Product performance (MoM #8) ── */}
      <ProductPerformanceSection from={appliedFrom} to={appliedTo} />

      {/* ── Sales Report (client req #10) — OWNER/ACCOUNTING only; the backend
          403s BRAND_MANAGER/OUTLET_MANAGER/PURCHASING on /reports/sales*. Rather
          than silently omit it (W4b gap #4 — reads as "export is missing"), show
          an explanatory note to the other /reports roles. ── */}
      {hasRole(user?.role, ['ACCOUNTING']) ? (
        <SalesReportSection />
      ) : (
        <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          Sales figures and Excel/PDF export are limited to Accounting.
        </div>
      )}
    </PageContainer>
  )
}
