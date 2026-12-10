/**
 * Menu & Availability — Module 3
 *
 * Implements:
 *   FR-MN-01  Per-brand menu list with availability status
 *   FR-MN-02  Availability cycle: AVAILABLE → PAUSED → SOLD_OUT (PATCH + optimistic)
 *   FR-MN-03  Add new menu item dialog (SUPER_ADMIN | BRAND_MANAGER)
 *   FR-MN-04  Channel visibility toggles (local-only; backend has no per-channel field)
 *   FR-MN-05  Stock alerts side panel (low-threshold inventory items)
 *
 * RBAC: Writes (availability PATCH, add item) = OWNER (+ legacy SUPER_ADMIN) | BRAND_MANAGER.
 * Channel visibility (foodpanda / GrabFood / Direct) is presentational — local state only.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  MoreVertical,
  Pencil,
  PauseCircle,
  Percent,
  Plus,
  Tag,
  Trash2,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react'
import type { ColumnDef } from '@tanstack/react-table'
import { toast } from 'sonner'
import { CKApiError, del, get, patch, post, put } from '../lib/api'
import { useAuth } from '../auth/AuthContext'
import { useOutlet } from '../context/OutletContext'
import { outletScopedPath } from '../lib/outletScope'
import { hasRole } from '../auth/access'
import { cn } from '../lib/utils'
import { Button } from '../components/ui/button'
import MenuItemDiscountsDialog, {
  type DiscountMenuItemRef,
  type ItemDiscount,
} from '../components/MenuItemDiscountsDialog'
import RecipeEditor, { type RecipeLine } from '../components/RecipeEditor'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu'
import { Input } from '../components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select'
import { Switch } from '../components/ui/switch'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import PageHeader from '../components/common/PageHeader'
import KpiCard from '../components/common/KpiCard'
import KpiRibbon from '../components/common/KpiRibbon'
import DataTable from '../components/common/DataTable'
import EmptyState from '../components/common/EmptyState'
import BrandList from '../components/menu/BrandList'
import SearchableDropdown from '../components/SearchableDropdown'
import { formatQuantity } from '../lib/units'

// ─── Types ────────────────────────────────────────────────────────────────────

type Availability = 'AVAILABLE' | 'PAUSED' | 'SOLD_OUT'

interface Brand {
  id: string
  name: string
  color: string
  isActive?: boolean
  /** From GET /brands (one query); the selected brand's count is taken from its loaded menu. */
  menuItemCount?: number
}

interface MenuItem {
  id: string
  brandId: string
  name: string
  price: string
  prepTimeMin: number
  stationId: string
  availability: Availability
  // MOTM 2026-07-01
  itemNo?: string | null
  remarks?: string | null
  imageUrl?: string | null
  // Local-only channel visibility (not persisted to backend)
  _channels?: { foodpanda: boolean; grabfood: boolean; direct: boolean }
}

/** Inserts Cloudinary transforms into a delivery URL for a small, fast thumbnail. */
function thumb(url: string): string {
  return url.replace('/upload/', '/upload/w_80,h_80,c_fill,f_auto,q_auto/')
}

interface Station {
  id: string
  name: string
  locationId: string
  defaultPrinterId: string | null
}

/**
 * GET /inventory?warehouse=KITCHEN row shape — matches Inventory.tsx's
 * `StockLine` (ckitchen_backend src/modules/inventory/routes.ts nests
 * ingredient fields under `ingredient`, not flat `name`/`qty`/`threshold`
 * as this interface previously assumed). Same shape/query key as
 * Inventory.tsx's KITCHEN tier so the two pages share one cache entry.
 */
interface StockLine {
  id: string
  ingredientId: string
  quantity: string
  ingredient: { id: string; name: string; unit: string; unitCost: string; lowStockThreshold: string }
  below_threshold: boolean
}

/**
 * GET /menu/:id/recipe line — read defensively across camel/snake shapes and a
 * possibly-joined `ingredient` object (the parallel backend may emit either).
 */
interface RecipeGetLine {
  id?: string
  ingredientId?: string
  ingredient_id?: string
  portionQty?: string | number
  portion_qty?: string | number
  ingredient?: { id?: string }
  /** What was typed and its unit (D57); portionQty is always in the stock unit. */
  enteredQuantity?: string | null
  enteredUnit?: string | null
  unit?: string
}

/** Normalize a GET /menu/:id/recipe payload into the editor's RecipeLine shape. */
function toRecipeLines(rows: RecipeGetLine[]): RecipeLine[] {
  if (!Array.isArray(rows)) return []
  return rows
    .map(r => ({
      ingredientId: r.ingredientId ?? r.ingredient_id ?? r.ingredient?.id ?? '',
      // Show what was typed (250 g); older lines fall back to the stock-unit amount.
      portionQty: trimDecimal(String(r.enteredQuantity ?? r.portionQty ?? r.portion_qty ?? '')),
      unit: r.enteredUnit ?? r.unit ?? undefined,
    }))
    .filter(l => l.ingredientId)
}

/** Build the PUT /menu/:id/recipe body from editor lines (drops incomplete rows). */
/** Saves exactly what was typed (string, any decimals) and its unit; the server converts (D57). */
/** "250.000000" -> "250", "0.250000" -> "0.25" (stored values carry 6 decimals). */
function trimDecimal(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
}

function recipePutBody(lines: RecipeLine[]): { lines: { ingredient_id: string; quantity: string; unit?: string }[] } {
  return {
    lines: lines
      .filter(l => l.ingredientId && Number(l.portionQty) > 0)
      .map(l => ({ ingredient_id: l.ingredientId, quantity: l.portionQty.trim(), ...(l.unit ? { unit: l.unit } : {}) })),
  }
}

// ─── Availability cycle helpers ───────────────────────────────────────────────

const AVAIL_CYCLE: Record<Availability, Availability> = {
  AVAILABLE: 'PAUSED',
  PAUSED: 'SOLD_OUT',
  SOLD_OUT: 'AVAILABLE',
}

const AVAIL_LABEL: Record<Availability, string> = {
  AVAILABLE: 'Available',
  PAUSED: 'Paused',
  SOLD_OUT: 'Sold Out',
}

function availBadgeClass(av: Availability): string {
  switch (av) {
    case 'AVAILABLE':
      return 'bg-emerald-500/15 text-ink-accent ring-1 ring-inset ring-emerald-500/30 hover:bg-emerald-500/25'
    case 'PAUSED':
      return 'bg-amber-500/15 text-warn-text ring-1 ring-inset ring-amber-500/30 hover:bg-amber-500/25'
    case 'SOLD_OUT':
      return 'bg-red-500/15 text-danger-text ring-1 ring-inset ring-red-500/30 hover:bg-red-500/25'
  }
}

// ─── Channel visibility (presentational) ─────────────────────────────────────

const DEFAULT_CHANNELS = { foodpanda: true, grabfood: true, direct: true }

// ─── Menu page ────────────────────────────────────────────────────────────────

export default function Menu() {
  const { user } = useAuth()
  const canWrite = hasRole(user?.role, ['BRAND_MANAGER'])
  const { selectedOutletId } = useOutlet()
  const queryClient = useQueryClient()

  // Data state (brand selector)
  const [selectedBrandId, setSelectedBrandId] = useState<string>('')

  // ── Cache-first reads (perf) ────────────────────────────────────────────
  // Same query keys as Brands.tsx / Inventory.tsx so navigating between
  // those pages and Menu reuses one cache entry instead of refetching.
  const {
    data: brands = [],
    isLoading: loadingBrands,
    error: brandsQueryError,
  } = useQuery({
    queryKey: ['brands', selectedOutletId],
    queryFn: async () => (await get<Brand[]>(outletScopedPath('/brands', selectedOutletId))).data,
  })
  const errorBrands = brandsQueryError
    ? brandsQueryError instanceof Error ? brandsQueryError.message : 'Failed to load brands.'
    : null

  const { data: stations = [] } = useQuery({
    queryKey: ['stations', selectedOutletId],
    queryFn: async () => (await get<Station[]>(outletScopedPath('/stations', selectedOutletId))).data,
  })

  const { data: kitchenStock = [] } = useQuery({
    queryKey: ['inventory', 'KITCHEN', selectedOutletId],
    queryFn: async () => (await get<StockLine[]>('/inventory?warehouse=KITCHEN')).data,
  })
  const lowStockItems = useMemo(() => kitchenStock.filter(i => i.below_threshold), [kitchenStock])

  // ── "No kitchen stock" check before saving a recipe ───────────────────────
  // An item whose ingredients have no kitchen stock gets flagged or refused at the counter,
  // so the owner is asked once, at save time, with the names. "Save anyway" re-runs the
  // same save with the check skipped.
  const [stockPrompt, setStockPrompt] = useState<{ names: string[]; proceed: () => void } | null>(null)
  function unstockedIngredientNames(lines: RecipeLine[]): string[] {
    const inKitchen = new Map(kitchenStock.map(r => [r.ingredientId, Number(r.quantity)]))
    const catalogue = queryClient.getQueryData<Array<{ id: string; name: string }>>(['ingredients']) ?? []
    const nameOf = (id: string) => catalogue.find(i => i.id === id)?.name ?? kitchenStock.find(r => r.ingredientId === id)?.ingredient.name ?? 'An ingredient'
    const ids = [...new Set(lines.filter(l => l.ingredientId && l.portionQty.trim() !== '').map(l => l.ingredientId))]
    return ids.filter(id => !((inKitchen.get(id) ?? 0) > 0)).map(nameOf)
  }

  // ── Per-item promo badge (MOTM 2026-07-01 #2b/#7) ─────────────────────────
  // One brand-wide fetch mapped by menuItemId, rather than N per-row queries —
  // cheap enough to keep the table lightweight. Refetched whenever
  // MenuItemDiscountsDialog reports a change (create/toggle/delete).
  const discountsQueryKey = useMemo(
    () => ['discounts', 'brand', selectedBrandId] as const,
    [selectedBrandId],
  )
  const { data: brandDiscounts = [] } = useQuery({
    queryKey: discountsQueryKey,
    queryFn: async () => (await get<ItemDiscount[]>(`/discounts?brand_id=${selectedBrandId}`)).data,
    enabled: !!selectedBrandId,
  })
  const activeDiscountCountByItem = useMemo(() => {
    const map = new Map<string, number>()
    for (const d of brandDiscounts) {
      if (d.scope === 'ITEM' && d.active && d.menuItemId) {
        map.set(d.menuItemId, (map.get(d.menuItemId) ?? 0) + 1)
      }
    }
    return map
  }, [brandDiscounts])

  // Menus are kept for active brands only; inactive brands stay out of the picker.
  const activeBrands = useMemo(
    () => brands.filter((b) => b.isActive !== false).sort((a, b) => a.name.localeCompare(b.name)),
    [brands],
  )
  const selectedBrandName = activeBrands.find((b) => b.id === selectedBrandId)?.name ?? ''

  // Default to the first active brand once the brand list loads.
  useEffect(() => {
    if (!selectedBrandId && activeBrands.length > 0) {
      setSelectedBrandId(activeBrands[0].id)
    }
  }, [activeBrands, selectedBrandId])

  const menuQueryKey = useMemo(
    () => ['menu', selectedOutletId, selectedBrandId] as const,
    [selectedOutletId, selectedBrandId],
  )

  const {
    data: menuItems = [],
    isLoading: loadingMenu,
    error: menuQueryError,
  } = useQuery({
    queryKey: menuQueryKey,
    queryFn: async () => {
      const res = await get<MenuItem[]>(`/brands/${selectedBrandId}/menu`)
      // Attach default channel visibility (local only, not persisted)
      return (res.data ?? []).map(item => ({ ...item, _channels: { ...DEFAULT_CHANNELS } }))
    },
    enabled: !!selectedBrandId,
  })
  const errorMenu = menuQueryError
    ? menuQueryError instanceof Error ? menuQueryError.message : 'Failed to load menu.'
    : null

  /** Imperative cache update for optimistic add/toggle/cycle — mirrors the
   *  old `setMenuItems(prev => ...)` local-state pattern, but writes through
   *  the query cache so the change survives a re-navigation. */
  const setMenuItems = useCallback(
    (updater: (prev: MenuItem[]) => MenuItem[]) => {
      queryClient.setQueryData<MenuItem[]>(menuQueryKey, prev => updater(prev ?? []))
    },
    [queryClient, menuQueryKey],
  )

  // In-flight guard for the availability-cycle badge (double-submit race —
  // the badge previously had no pending state at all, so a fast double-click
  // could fire two overlapping PATCHes and race the optimistic update).
  const [togglingAvailabilityIds, setTogglingAvailabilityIds] = useState<Set<string>>(new Set())

  // Add item dialog state
  const [addOpen, setAddOpen] = useState(false)
  const [addName, setAddName] = useState('')
  const [addPrice, setAddPrice] = useState('')
  const [addPrep, setAddPrep] = useState('')
  const [addStation, setAddStation] = useState('')
  const [addAvailability, setAddAvailability] = useState<Availability>('AVAILABLE')
  const [addSubmitting, setAddSubmitting] = useState(false)
  // MOTM 2026-07-01: item number, remarks, photo
  const [addItemNo, setAddItemNo] = useState('')
  const [addRemarks, setAddRemarks] = useState('')
  const [addImageUrl, setAddImageUrl] = useState('')
  const [addUploading, setAddUploading] = useState(false)
  // Recipe lines for the new item. `addRecipeTouched` gates whether we PUT the
  // recipe at all — an untouched editor must never send an (empty) recipe.
  const [addRecipeLines, setAddRecipeLines] = useState<RecipeLine[]>([])
  const [addRecipeTouched, setAddRecipeTouched] = useState(false)

  // Edit item dialog state — parallel to the Add form above, pre-filled from
  // the row being edited. `editOriginal` is kept alongside the editable
  // fields so the submit handler can PATCH only what actually changed.
  const [editOpen, setEditOpen] = useState(false)
  const [editOriginal, setEditOriginal] = useState<MenuItem | null>(null)
  const [editName, setEditName] = useState('')
  const [editPrice, setEditPrice] = useState('')
  const [editPrep, setEditPrep] = useState('')
  const [editStation, setEditStation] = useState('')
  const [editAvailability, setEditAvailability] = useState<Availability>('AVAILABLE')
  const [editSubmitting, setEditSubmitting] = useState(false)
  const [editItemNo, setEditItemNo] = useState('')
  const [editRemarks, setEditRemarks] = useState('')
  const [editImageUrl, setEditImageUrl] = useState('')
  const [editUploading, setEditUploading] = useState(false)
  // Existing recipe lines pre-loaded from GET /menu/:id/recipe on open.
  // `editRecipeTouched` stays false through the pre-load so an unedited recipe
  // is left untouched on save (no PUT → existing lines preserved).
  const [editRecipeLines, setEditRecipeLines] = useState<RecipeLine[]>([])
  const [editRecipeTouched, setEditRecipeTouched] = useState(false)
  const [editRecipeLoading, setEditRecipeLoading] = useState(false)

  // Discounts / Promo dialog state — controlled, opened from the row actions
  // dropdown, same imperative-open pattern as openEditDialog() below.
  const [discountsOpen, setDiscountsOpen] = useState(false)
  const [discountsItem, setDiscountsItem] = useState<DiscountMenuItemRef | null>(null)

  const openDiscountsDialog = useCallback((item: MenuItem) => {
    setDiscountsItem({ id: item.id, brandId: item.brandId, name: item.name })
    setDiscountsOpen(true)
  }, [])

  // Station lookup map
  const stationMap = useMemo(
    () => new Map(stations.map((s) => [s.id, s.name])),
    [stations],
  )

  // ── KPI counts ────────────────────────────────────────────────────────────
  const kpi = useMemo(
    () => ({
      total: menuItems.length,
      available: menuItems.filter((i) => i.availability === 'AVAILABLE').length,
      paused: menuItems.filter((i) => i.availability === 'PAUSED').length,
      soldOut: menuItems.filter((i) => i.availability === 'SOLD_OUT').length,
    }),
    [menuItems],
  )

  // ── Availability toggle (optimistic + PATCH) ──────────────────────────────
  const cycleAvailability = useCallback(
    async (item: MenuItem) => {
      if (!canWrite) {
        toast.error('Permission denied', { description: 'You need BRAND_MANAGER or SUPER_ADMIN role.' })
        return
      }
      // Atomic check-and-set via the functional updater — a second click on
      // this badge before re-render sees the item already toggling and
      // no-ops, instead of firing a second overlapping PATCH (which would
      // also race the optimistic-update rollback below).
      let alreadyToggling = false
      setTogglingAvailabilityIds(prev => {
        if (prev.has(item.id)) {
          alreadyToggling = true
          return prev
        }
        return new Set(prev).add(item.id)
      })
      if (alreadyToggling) return

      const next = AVAIL_CYCLE[item.availability]

      // Optimistic update
      setMenuItems((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, availability: next } : m)),
      )

      try {
        await patch(`/menu/${item.id}`, { availability: next })
        toast.success(`"${item.name}" marked as ${AVAIL_LABEL[next]}`)
      } catch (e) {
        // Rollback on error
        setMenuItems((prev) =>
          prev.map((m) => (m.id === item.id ? { ...m, availability: item.availability } : m)),
        )
        const msg = e instanceof Error ? e.message : 'Failed to update availability.'
        toast.error('Update failed', { description: msg })
      } finally {
        setTogglingAvailabilityIds(prev => {
          const nextSet = new Set(prev)
          nextSet.delete(item.id)
          return nextSet
        })
      }
    },
    [canWrite],
  )

  // ── Channel toggle (local only) ───────────────────────────────────────────
  const toggleChannel = useCallback(
    (itemId: string, channel: keyof typeof DEFAULT_CHANNELS) => {
      setMenuItems((prev) =>
        prev.map((m) =>
          m.id === itemId
            ? { ...m, _channels: { ...m._channels!, [channel]: !m._channels![channel] } }
            : m,
        ),
      )
    },
    [],
  )

  // ── Add item submit ────────────────────────────────────────────────────────
  async function handleAddItem(e?: FormEvent, skipStockCheck = false) {
    e?.preventDefault()
    if (addSubmitting) return
    if (!selectedBrandId) return
    if (!skipStockCheck && addRecipeTouched) {
      const names = unstockedIngredientNames(addRecipeLines)
      if (names.length > 0) {
        setStockPrompt({ names, proceed: () => void handleAddItem(undefined, true) })
        return
      }
    }
    setAddSubmitting(true)

    try {
      const res = await post<MenuItem>(`/brands/${selectedBrandId}/menu`, {
        name: addName.trim(),
        price: addPrice.trim(),
        prep_time_min: Number(addPrep) || 0,
        station_id: addStation || null,
        availability: addAvailability,
        item_no: addItemNo.trim() || undefined,
        remarks: addRemarks.trim() || undefined,
        image_url: addImageUrl || undefined,
      })
      const newItem: MenuItem = { ...res.data, _channels: { ...DEFAULT_CHANNELS } }
      setMenuItems((prev) => [newItem, ...prev])

      // Save the recipe only if the user touched the editor. A failure here
      // must NOT lose the just-created item — surface it so they can retry
      // from Edit, but keep the item and close the dialog.
      if (addRecipeTouched) {
        try {
          await put(`/menu/${newItem.id}/recipe`, recipePutBody(addRecipeLines))
          toast.success(`"${newItem.name}" added to the menu`)
        } catch (recipeErr) {
          const rmsg = recipeErr instanceof Error ? recipeErr.message : 'Unknown error.'
          toast.error(`"${newItem.name}" saved, but recipe failed: ${rmsg}`, {
            description: 'Retry the recipe from the item’s Edit dialog.',
          })
        }
      } else {
        toast.success(`"${newItem.name}" added to the menu`)
      }

      setAddOpen(false)
      resetAddForm()
    } catch (e) {
      // Surface a duplicate product number clearly.
      const msg = e instanceof Error ? e.message : 'Failed to add item.'
      toast.error('Add failed', { description: msg })
    } finally {
      setAddSubmitting(false)
    }
  }

  /** Reads a chosen image file, uploads it to Cloudinary via the backend, stores the URL. */
  async function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-selecting the same file later
    if (!file) return
    setAddUploading(true)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(new Error('Could not read the file.'))
        reader.readAsDataURL(file)
      })
      const res = await post<{ url: string }>('/menu/upload-photo', { data_url: dataUrl })
      setAddImageUrl(res.data.url)
      toast.success('Photo uploaded')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed.'
      toast.error('Photo upload failed', { description: msg })
    } finally {
      setAddUploading(false)
    }
  }

  function resetAddForm() {
    setAddName('')
    setAddPrice('')
    setAddPrep('')
    setAddStation('')
    setAddAvailability('AVAILABLE')
    setAddItemNo('')
    setAddRemarks('')
    setAddImageUrl('')
    setAddRecipeLines([])
    setAddRecipeTouched(false)
  }

  // ── Edit item ──────────────────────────────────────────────────────────────

  /** Opens the Edit dialog pre-filled with the row's current values + recipe. */
  const openEditDialog = useCallback((item: MenuItem) => {
    setEditOriginal(item)
    setEditName(item.name)
    setEditPrice(item.price)
    setEditPrep(item.prepTimeMin != null ? String(item.prepTimeMin) : '')
    setEditStation(item.stationId || '')
    setEditAvailability(item.availability)
    setEditItemNo(item.itemNo ?? '')
    setEditRemarks(item.remarks ?? '')
    setEditImageUrl(item.imageUrl ?? '')
    // Pre-load the existing recipe. Kept as "untouched" so a save that doesn't
    // edit the recipe skips the PUT and preserves the existing lines.
    setEditRecipeLines([])
    setEditRecipeTouched(false)
    setEditRecipeLoading(true)
    setEditOpen(true)
    void get<RecipeGetLine[]>(`/menu/${item.id}/recipe`)
      .then(res => setEditRecipeLines(toRecipeLines(res.data)))
      .catch(() => {
        // Non-fatal — start with an empty recipe the user can build.
        setEditRecipeLines([])
      })
      .finally(() => setEditRecipeLoading(false))
  }, [])

  function resetEditForm() {
    setEditOriginal(null)
    setEditName('')
    setEditPrice('')
    setEditPrep('')
    setEditStation('')
    setEditAvailability('AVAILABLE')
    setEditItemNo('')
    setEditRemarks('')
    setEditImageUrl('')
    setEditRecipeLines([])
    setEditRecipeTouched(false)
    setEditRecipeLoading(false)
  }

  /** Same Cloudinary upload flow as Add, targeting the Edit form's photo field. */
  async function handleEditPhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setEditUploading(true)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(new Error('Could not read the file.'))
        reader.readAsDataURL(file)
      })
      const res = await post<{ url: string }>('/menu/upload-photo', { data_url: dataUrl })
      setEditImageUrl(res.data.url)
      toast.success('Photo uploaded')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed.'
      toast.error('Photo upload failed', { description: msg })
    } finally {
      setEditUploading(false)
    }
  }

  /**
   * PATCH /menu/:id with only the fields that actually changed. `station_id`
   * on the backend's update schema is `.optional()` but NOT `.nullable()` —
   * unlike item_no/remarks/image_url it can't be explicitly cleared via this
   * endpoint, so an empty/"_none" selection is simply omitted rather than
   * sent as null (which the backend would reject as a validation error).
   */
  async function handleEditItem(e?: FormEvent, skipStockCheck = false) {
    e?.preventDefault()
    if (editSubmitting) return
    if (!editOriginal) return
    if (!skipStockCheck && editRecipeTouched) {
      const names = unstockedIngredientNames(editRecipeLines)
      if (names.length > 0) {
        setStockPrompt({ names, proceed: () => void handleEditItem(undefined, true) })
        return
      }
    }
    setEditSubmitting(true)

    const payload: Record<string, unknown> = {}

    const trimmedName = editName.trim()
    if (trimmedName !== editOriginal.name) payload.name = trimmedName

    const trimmedPrice = editPrice.trim()
    if (trimmedPrice !== editOriginal.price) payload.price = trimmedPrice

    const prep = Number(editPrep) || 0
    if (prep !== (editOriginal.prepTimeMin ?? 0)) payload.prep_time_min = prep

    const stationVal = editStation && editStation !== '_none' ? editStation : ''
    if (stationVal && stationVal !== (editOriginal.stationId ?? '')) {
      payload.station_id = stationVal
    }

    if (editAvailability !== editOriginal.availability) payload.availability = editAvailability

    const trimmedItemNo = editItemNo.trim()
    if (trimmedItemNo !== (editOriginal.itemNo ?? '')) payload.item_no = trimmedItemNo || null

    const trimmedRemarks = editRemarks.trim()
    if (trimmedRemarks !== (editOriginal.remarks ?? '')) payload.remarks = trimmedRemarks || null

    if (editImageUrl !== (editOriginal.imageUrl ?? '')) payload.image_url = editImageUrl || null

    const patchNeeded = Object.keys(payload).length > 0

    // Nothing changed (no field edits, recipe untouched) — just close.
    if (!patchNeeded && !editRecipeTouched) {
      setEditSubmitting(false)
      setEditOpen(false)
      return
    }

    try {
      let updatedName = editOriginal.name
      if (patchNeeded) {
        const res = await patch<MenuItem>(`/menu/${editOriginal.id}`, payload)
        const updated: MenuItem = { ...res.data, _channels: editOriginal._channels ?? { ...DEFAULT_CHANNELS } }
        setMenuItems((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
        updatedName = updated.name
      }

      // Recipe is only written when the user touched it (PUT REPLACES all
      // lines). A recipe failure after a successful field PATCH keeps the
      // field changes and surfaces a distinct toast to retry.
      if (editRecipeTouched) {
        try {
          await put(`/menu/${editOriginal.id}/recipe`, recipePutBody(editRecipeLines))
        } catch (recipeErr) {
          const rmsg = recipeErr instanceof Error ? recipeErr.message : 'Unknown error.'
          toast.error(`Changes saved, but recipe failed: ${rmsg}`, {
            description: 'Reopen Edit to retry the recipe.',
          })
          setEditOpen(false)
          resetEditForm()
          return
        }
      }

      toast.success(`"${updatedName}" updated`)
      setEditOpen(false)
      resetEditForm()
    } catch (err) {
      // Surfaces the backend's descriptive 409 (duplicate product no.) or other errors as-is.
      const msg = err instanceof Error ? err.message : 'Failed to update item.'
      toast.error('Update failed', { description: msg })
    } finally {
      setEditSubmitting(false)
    }
  }

  // ── Duplicate item ─────────────────────────────────────────────────────────

  /**
   * POST /brands/{id}/menu with a copy of the row. `item_no` is intentionally
   * NOT copied — it's unique per brand, so the duplicate starts without a
   * product number until the user assigns one via Edit.
   */
  const duplicatingIdsRef = useRef<Set<string>>(new Set())

  const handleDuplicate = useCallback(
    async (item: MenuItem) => {
      if (!canWrite) {
        toast.error('Permission denied', { description: 'You need BRAND_MANAGER or SUPER_ADMIN role.' })
        return
      }
      if (!selectedBrandId) return
      // A dropdown menu closes on select, but guard anyway in case a second
      // "Duplicate" click lands before it unmounts — a ref check is atomic
      // and needs no re-render to take effect.
      if (duplicatingIdsRef.current.has(item.id)) return
      duplicatingIdsRef.current.add(item.id)
      try {
        const res = await post<MenuItem>(`/brands/${selectedBrandId}/menu`, {
          name: `${item.name} (copy)`,
          price: item.price,
          prep_time_min: item.prepTimeMin || undefined,
          station_id: item.stationId || undefined,
          availability: item.availability,
          remarks: item.remarks ?? undefined,
          image_url: item.imageUrl ?? undefined,
        })
        const newItem: MenuItem = { ...res.data, _channels: { ...DEFAULT_CHANNELS } }
        setMenuItems((prev) => [newItem, ...prev])
        toast.success(`"${newItem.name}" duplicated`)
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Failed to duplicate item.'
        toast.error('Duplicate failed', { description: msg })
      } finally {
        duplicatingIdsRef.current.delete(item.id)
      }
    },
    [canWrite, selectedBrandId],
  )

  // ── Delete item ────────────────────────────────────────────────────────────

  // Confirm-dialog target; null = closed. DELETE /menu/:id hard-deletes only
  // items with no order history — the backend 409s (HAS_ORDERS) otherwise,
  // because past orders must keep referencing what was actually sold.
  const [deleteTarget, setDeleteTarget] = useState<MenuItem | null>(null)
  const [deleteSubmitting, setDeleteSubmitting] = useState(false)

  const handleDeleteConfirm = useCallback(async () => {
    if (deleteSubmitting) return
    if (!deleteTarget) return
    setDeleteSubmitting(true)
    try {
      await del(`/menu/${deleteTarget.id}`)
      setMenuItems((prev) => prev.filter((i) => i.id !== deleteTarget.id))
      toast.success(`"${deleteTarget.name}" deleted`)
      setDeleteTarget(null)
    } catch (e) {
      if (e instanceof CKApiError && e.code === 'HAS_ORDERS') {
        toast.error('Cannot delete — item has order history', {
          description: 'Past orders reference this product. Set its availability to Paused to retire it instead.',
        })
        setDeleteTarget(null)
      } else {
        const msg = e instanceof Error ? e.message : 'Failed to delete item.'
        toast.error('Delete failed', { description: msg })
      }
    } finally {
      setDeleteSubmitting(false)
    }
  }, [deleteTarget, deleteSubmitting, setMenuItems])

  // ── Table columns ─────────────────────────────────────────────────────────
  const columns = useMemo<ColumnDef<MenuItem, unknown>[]>(
    () => [
      {
        id: 'photo',
        header: '',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.imageUrl ? (
            <img
              src={thumb(row.original.imageUrl)}
              alt={row.original.name}
              loading="lazy"
              className="h-9 w-9 rounded-md object-cover ring-1 ring-border"
            />
          ) : (
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-secondary text-muted-foreground">
              <UtensilsCrossed className="h-4 w-4" />
            </div>
          ),
      },
      {
        accessorKey: 'name',
        header: 'Name',
        cell: ({ row }) => {
          const promoCount = activeDiscountCountByItem.get(row.original.id) ?? 0
          return (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-foreground">{row.original.name}</span>
                {promoCount > 0 && (
                  <span
                    title={`${promoCount} active discount${promoCount === 1 ? '' : 's'}`}
                    className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-ink-accent ring-1 ring-inset ring-emerald-500/30"
                  >
                    <Tag className="h-2.5 w-2.5" aria-hidden />
                    {promoCount}
                  </span>
                )}
              </div>
              {row.original.remarks && (
                <span className="block truncate text-[11px] text-muted-foreground" title={row.original.remarks}>
                  {row.original.remarks}
                </span>
              )}
            </div>
          )
        },
      },
      {
        id: 'itemNo',
        header: 'Product No.',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-muted-foreground">{row.original.itemNo ?? '—'}</span>
        ),
      },
      {
        id: 'station',
        header: 'Station',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {stationMap.get(row.original.stationId) ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'prepTimeMin',
        header: 'Prep (min)',
        cell: ({ row }) => (
          <span className="tabular-nums text-sm text-muted-foreground">
            {row.original.prepTimeMin ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'price',
        header: 'Price',
        cell: ({ row }) => (
          <span className="tabular-nums text-sm font-medium text-foreground">
            ₱{Number(row.original.price).toFixed(2)}
          </span>
        ),
      },
      {
        id: 'availability',
        header: 'Availability',
        enableSorting: false,
        cell: ({ row }) => {
          const av = row.original.availability as Availability
          const isToggling = togglingAvailabilityIds.has(row.original.id)
          return (
            <button
              type="button"
              onClick={() => void cycleAvailability(row.original)}
              disabled={!canWrite || isToggling}
              title={canWrite ? `Click to cycle: currently ${AVAIL_LABEL[av]}` : AVAIL_LABEL[av]}
              className={cn(
                'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide transition-colors duration-200',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50',
                availBadgeClass(av),
                (!canWrite || isToggling) && 'cursor-default opacity-70',
              )}
            >
              {AVAIL_LABEL[av]}
            </button>
          )
        },
      },
      {
        id: 'channels',
        header: 'Channel Visibility',
        enableSorting: false,
        cell: ({ row }) => {
          const ch = row.original._channels ?? DEFAULT_CHANNELS
          return (
            <div className="flex items-center gap-3">
              <label className="flex flex-col items-center gap-0.5" title="Show this item on foodpanda">
                <Switch
                  checked={ch.foodpanda}
                  onCheckedChange={() => toggleChannel(row.original.id, 'foodpanda')}
                  className="data-[state=checked]:bg-[#E2136E]"
                />
                <span className="text-[10px] text-muted-foreground">foodpanda</span>
              </label>
              <label className="flex flex-col items-center gap-0.5" title="Show this item on GrabFood">
                <Switch
                  checked={ch.grabfood}
                  onCheckedChange={() => toggleChannel(row.original.id, 'grabfood')}
                  className="data-[state=checked]:bg-[#00B14F]"
                />
                <span className="text-[10px] text-muted-foreground">GrabFood</span>
              </label>
              <label
                className="flex flex-col items-center gap-0.5"
                title="Direct orders — your own ordering channel, not via an aggregator"
              >
                <Switch
                  checked={ch.direct}
                  onCheckedChange={() => toggleChannel(row.original.id, 'direct')}
                  className="data-[state=checked]:bg-emerald-600"
                />
                <span className="text-[10px] text-muted-foreground">Direct</span>
              </label>
            </div>
          )
        },
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                aria-label="Row actions"
              >
                <MoreVertical className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem
                className="gap-2 text-xs"
                disabled={!canWrite}
                onSelect={() => openEditDialog(row.original)}
              >
                <Pencil className="h-3 w-3" />
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem
                className="gap-2 text-xs"
                disabled={!canWrite}
                onSelect={() => void handleDuplicate(row.original)}
              >
                <Plus className="h-3 w-3" />
                Duplicate
              </DropdownMenuItem>
              <DropdownMenuItem
                className="gap-2 text-xs"
                onSelect={() => openDiscountsDialog(row.original)}
              >
                <Percent className="h-3 w-3" />
                Discounts / Promo
              </DropdownMenuItem>
              <DropdownMenuItem
                className="gap-2 text-xs text-danger-text focus:text-danger-text"
                disabled={!canWrite}
                onSelect={() => setDeleteTarget(row.original)}
              >
                <Trash2 className="h-3 w-3" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [
      stationMap,
      cycleAvailability,
      togglingAvailabilityIds,
      toggleChannel,
      canWrite,
      openEditDialog,
      handleDuplicate,
      openDiscountsDialog,
      activeDiscountCountByItem,
    ],
  )

  // ── Add Item Dialog ───────────────────────────────────────────────────────
  const addItemDialog = (
    <Dialog
      open={addOpen}
      onOpenChange={(open) => {
        setAddOpen(open)
        if (!open) resetAddForm()
      }}
    >
      <DialogTrigger asChild>
        <Button
          size="sm"
          disabled={!canWrite || !selectedBrandId}
          className="gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="h-3.5 w-3.5" />
          <span className="max-w-[14rem] truncate">{selectedBrandName ? `Add item to ${selectedBrandName}` : 'Add item'}</span>
        </Button>
      </DialogTrigger>
      {/* max-h + overflow-y-auto keep the taller recipe-enabled form scrollable
          on small screens (restates the base DialogContent behavior). */}
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Menu Item</DialogTitle>
          <DialogDescription>
            Add a new item to{' '}
            <span className="font-semibold text-foreground">
              {brands.find((b) => b.id === selectedBrandId)?.name ?? 'the selected brand'}
            </span>
            .
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleAddItem(e)} className="space-y-4">
          {/* Name */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Name</label>
            <Input
              required
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="e.g. Chicken Inasal"
            />
          </div>

          {/* Price */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Price (₱)</label>
            <Input
              required
              type="number"
              min="0"
              step="0.01"
              value={addPrice}
              onChange={(e) => setAddPrice(e.target.value)}
              placeholder="e.g. 150.00"
            />
          </div>

          {/* Prep time */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Prep Time (min)</label>
            <Input
              type="number"
              min="0"
              value={addPrep}
              onChange={(e) => setAddPrep(e.target.value)}
              placeholder="e.g. 15"
            />
          </div>

          {/* Station */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Kitchen Station</label>
            <Select value={addStation} onValueChange={setAddStation}>
              <SelectTrigger>
                <SelectValue placeholder="Select station…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_none">— None —</SelectItem>
                {stations.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Availability */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Initial Availability</label>
            <Select
              value={addAvailability}
              onValueChange={(v) => setAddAvailability(v as Availability)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AVAILABLE">Available</SelectItem>
                <SelectItem value="PAUSED">Paused</SelectItem>
                <SelectItem value="SOLD_OUT">Sold Out</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Product number (MOTM) */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Product No. (optional)</label>
            <Input
              value={addItemNo}
              maxLength={32}
              onChange={(e) => setAddItemNo(e.target.value)}
              placeholder="e.g. TH-001 (unique per brand)"
            />
          </div>

          {/* Remarks (MOTM) */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Remarks (optional)</label>
            <textarea
              value={addRemarks}
              maxLength={500}
              rows={2}
              onChange={(e) => setAddRemarks(e.target.value)}
              placeholder="Notes about this item…"
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          {/* Photo (MOTM) */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Photo (optional)</label>
            <div className="flex items-center gap-3">
              {addImageUrl ? (
                <img
                  src={thumb(addImageUrl)}
                  alt="menu item preview"
                  className="h-14 w-14 rounded-lg object-cover ring-1 ring-border"
                />
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
                  <UtensilsCrossed className="h-5 w-5" />
                </div>
              )}
              <label className="cursor-pointer rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary/60">
                {addUploading ? 'Uploading…' : addImageUrl ? 'Replace photo' : 'Upload photo'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={addUploading}
                  onChange={(e) => void handlePhotoChange(e)}
                />
              </label>
              {addImageUrl && (
                <button
                  type="button"
                  onClick={() => setAddImageUrl('')}
                  className="rounded text-xs text-muted-foreground transition-colors duration-200 hover:text-danger-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                >
                  Remove
                </button>
              )}
            </div>
          </div>

          {/* Recipe (ingredients consumed per serving) */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Recipe (optional)</label>
            <RecipeEditor
              lines={addRecipeLines}
              sellingPrice={Number(addPrice) || undefined}
              onChange={(next) => {
                setAddRecipeLines(next)
                setAddRecipeTouched(true)
              }}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAddOpen(false)}
              disabled={addSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={addSubmitting || addUploading}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {addSubmitting ? 'Adding…' : 'Add Item'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )

  // ── Edit Item Dialog ──────────────────────────────────────────────────────
  // Parallel to addItemDialog above (same field markup/order) — no
  // DialogTrigger of its own; opened imperatively via openEditDialog() from
  // the row actions dropdown, same pattern as Kitchen.tsx's cancel-reason
  // dialog.
  const editItemDialog = (
    <Dialog
      open={editOpen}
      onOpenChange={(open) => {
        setEditOpen(open)
        if (!open) resetEditForm()
      }}
    >
      {/* max-h + overflow-y-auto keep the taller recipe-enabled form scrollable
          on small screens (restates the base DialogContent behavior). */}
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Menu Item</DialogTitle>
          <DialogDescription>
            Update{' '}
            <span className="font-semibold text-foreground">{editOriginal?.name ?? 'this item'}</span>.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleEditItem(e)} className="space-y-4">
          {/* Name */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Name</label>
            <Input
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="e.g. Chicken Inasal"
            />
          </div>

          {/* Price */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Price (₱)</label>
            <Input
              required
              type="number"
              min="0"
              step="0.01"
              value={editPrice}
              onChange={(e) => setEditPrice(e.target.value)}
              placeholder="e.g. 150.00"
            />
          </div>

          {/* Prep time */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Prep Time (min)</label>
            <Input
              type="number"
              min="0"
              value={editPrep}
              onChange={(e) => setEditPrep(e.target.value)}
              placeholder="e.g. 15"
            />
          </div>

          {/* Station */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Kitchen Station</label>
            <Select value={editStation} onValueChange={setEditStation}>
              <SelectTrigger>
                <SelectValue placeholder="Select station…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_none">— None —</SelectItem>
                {stations.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Availability */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Availability</label>
            <Select
              value={editAvailability}
              onValueChange={(v) => setEditAvailability(v as Availability)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AVAILABLE">Available</SelectItem>
                <SelectItem value="PAUSED">Paused</SelectItem>
                <SelectItem value="SOLD_OUT">Sold Out</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Product number (MOTM) */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Product No. (optional)</label>
            <Input
              value={editItemNo}
              maxLength={32}
              onChange={(e) => setEditItemNo(e.target.value)}
              placeholder="e.g. TH-001 (unique per brand)"
            />
          </div>

          {/* Remarks (MOTM) */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Remarks (optional)</label>
            <textarea
              value={editRemarks}
              maxLength={500}
              rows={2}
              onChange={(e) => setEditRemarks(e.target.value)}
              placeholder="Notes about this item…"
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          {/* Photo (MOTM) */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Photo (optional)</label>
            <div className="flex items-center gap-3">
              {editImageUrl ? (
                <img
                  src={thumb(editImageUrl)}
                  alt="menu item preview"
                  className="h-14 w-14 rounded-lg object-cover ring-1 ring-border"
                />
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
                  <UtensilsCrossed className="h-5 w-5" />
                </div>
              )}
              <label className="cursor-pointer rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary/60">
                {editUploading ? 'Uploading…' : editImageUrl ? 'Replace photo' : 'Upload photo'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={editUploading}
                  onChange={(e) => void handleEditPhotoChange(e)}
                />
              </label>
              {editImageUrl && (
                <button
                  type="button"
                  onClick={() => setEditImageUrl('')}
                  className="rounded text-xs text-muted-foreground transition-colors duration-200 hover:text-danger-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                >
                  Remove
                </button>
              )}
            </div>
          </div>

          {/* Recipe (ingredients consumed per serving) — pre-loaded from
              GET /menu/:id/recipe; PUT only when touched (see handleEditItem). */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Recipe</label>
            {editRecipeLoading ? (
              <p className="rounded-md border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
                Loading recipe…
              </p>
            ) : (
              <RecipeEditor
                lines={editRecipeLines}
                sellingPrice={Number(editPrice) || undefined}
                onChange={(next) => {
                  setEditRecipeLines(next)
                  setEditRecipeTouched(true)
                }}
              />
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditOpen(false)}
              disabled={editSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={editSubmitting || editUploading}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {editSubmitting ? 'Saving…' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )

  // ── Delete confirm dialog ──────────────────────────────────────────────────
  const deleteDialog = (
    <Dialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open && !deleteSubmitting) setDeleteTarget(null) }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-danger-text">
            <Trash2 className="h-4 w-4" />
            Delete menu item
          </DialogTitle>
          <DialogDescription>
            Permanently delete <span className="font-medium text-foreground">&ldquo;{deleteTarget?.name}&rdquo;</span> and
            its recipe from this brand? Items that already appear in orders cannot be
            deleted — pause them instead. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={deleteSubmitting}
            onClick={() => setDeleteTarget(null)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={deleteSubmitting}
            className="bg-red-600 text-white hover:bg-red-500"
            onClick={() => void handleDeleteConfirm()}
          >
            {deleteSubmitting ? 'Deleting…' : 'Delete item'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  // ── Render: brand load error ───────────────────────────────────────────────
  if (errorBrands) {
    return (
      <div className="flex min-h-full flex-col gap-6 px-4 py-6 sm:px-6">
        <PageHeader
          title="Menu & Availability"
          subtitle="Items, availability and channel visibility"
        />
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-center">
          <p className="text-sm font-medium text-danger-text">{errorBrands}</p>
          <p className="mt-1 text-xs text-red-500/70">
            Make sure the backend is running on :4000
          </p>
        </div>
      </div>
    )
  }

  // ── Main render ────────────────────────────────────────────────────────────
  return (
    <div className="flex min-h-full flex-col gap-6 px-4 py-6 sm:px-6">

      {/* ── Page header ────────────────────────────────────────────────────── */}
      <PageHeader
        title="Menu & Availability"
        subtitle="Items, availability and channel visibility"
        actions={addItemDialog}
      />

      {/* ── Brand picker (phones/tablets); laptops get the brand list beside the menu ── */}
      <div className="lg:hidden">
        <SearchableDropdown
          options={activeBrands.map((b) => ({ id: b.id, label: b.name, color: b.color, hint: b.menuItemCount === 0 ? 'No items yet' : undefined }))}
          onSelect={setSelectedBrandId}
          placeholder={loadingBrands ? 'Loading brands…' : selectedBrandName || 'Choose a brand'}
          searchPlaceholder="Search brands"
          emptyText="No brand matches."
          disabled={loadingBrands || activeBrands.length === 0}
        />
      </div>

      <div className="flex min-w-0 flex-col gap-ws-gap lg:flex-row lg:items-start">
      <aside className="hidden w-60 shrink-0 lg:block xl:w-64">
        <BrandList
          brands={activeBrands.map((b) => (b.id === selectedBrandId && !loadingMenu ? { ...b, menuItemCount: menuItems.length } : b))}
          selectedId={selectedBrandId}
          onSelect={setSelectedBrandId}
        />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-6">
      {/* ── KPI ribbon ─────────────────────────────────────────────────────── */}
      <KpiRibbon loading={loadingBrands || loadingMenu}>
        <KpiCard icon={UtensilsCrossed} label="Total Items" value={kpi.total} />
        <KpiCard icon={CheckCircle2} label="Available" value={kpi.available} />
        <KpiCard icon={PauseCircle} label="Paused" value={kpi.paused} />
        <KpiCard icon={XCircle} label="Sold Out" value={kpi.soldOut} />
      </KpiRibbon>

      {/* ── Main content: table + stock alerts ─────────────────────────────── */}
      <div className="flex min-w-0 flex-col gap-4 2xl:flex-row">

        {/* ── Menu table ─────────────────────────────────────────────────── */}
        <section className="flex min-w-0 flex-1 flex-col gap-3">
          {errorMenu ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-danger-text">
              {errorMenu}
            </div>
          ) : (
            <DataTable<MenuItem>
              columns={columns}
              data={menuItems}
              loading={loadingMenu}
              searchPlaceholder="Search items…"
              emptyTitle={selectedBrandId ? 'No items yet' : 'Select a brand above'}
              emptyDescription={
                selectedBrandId
                  ? 'Add your first menu item with the button above.'
                  : 'Choose a brand to see its menu.'
              }
              pageSize={15}
            />
          )}

          {/* Channel visibility note */}
          <p className="text-[11px] text-muted-foreground">
            Channel visibility toggles (FP / GF / Direct) are presentational — stored locally only.
            Backend has no per-channel availability field.
          </p>
        </section>

        {/* ── Stock Alerts panel ──────────────────────────────────────────── */}
        <aside className="w-full shrink-0 2xl:w-72">
          <Card className="border-border bg-card">
            <CardHeader className="pb-2 pt-4">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <AlertTriangle className="h-4 w-4 text-warn-text" aria-hidden />
                Stock Alerts
                {lowStockItems.length > 0 && (
                  <span className="ml-auto rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold tabular-nums text-warn-text ring-1 ring-inset ring-amber-500/30">
                    {lowStockItems.length}
                  </span>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              {lowStockItems.length === 0 ? (
                <EmptyState
                  icon={AlertTriangle}
                  title="No stock alerts"
                  description="All kitchen ingredients are above threshold."
                  className="border-none bg-transparent py-6"
                />
              ) : (
                <ul className="space-y-2">
                  {lowStockItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn-text" aria-hidden />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-foreground">{item.ingredient.name}</p>
                        <p className="mt-0.5 tabular-nums text-[11px] text-muted-foreground">
                          {formatQuantity(item.quantity, item.ingredient.unit)} (threshold: {formatQuantity(item.ingredient.lowStockThreshold, item.ingredient.unit)})
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>

      </div>
      </div>

      {/* Edit dialog — no DialogTrigger; opened via openEditDialog() from row actions */}
      {editItemDialog}

      <Dialog open={stockPrompt !== null} onOpenChange={o => { if (!o) setStockPrompt(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>No kitchen stock for {stockPrompt?.names.length === 1 ? 'this ingredient' : 'these ingredients'}</DialogTitle>
            <DialogDescription>
              Orders for this item will be flagged (delivery apps) or refused (walk-in) until the kitchen has stock.
              Receive a delivery from the recipe line, or transfer from the main warehouse in Inventory.
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-0.5 pl-5 text-sm text-foreground">
            {stockPrompt?.names.map(n => <li key={n}>{n}</li>)}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStockPrompt(null)}>
              Go back
            </Button>
            <Button
              onClick={() => {
                const proceed = stockPrompt?.proceed
                setStockPrompt(null)
                proceed?.()
              }}
            >
              Save anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {deleteDialog}

      {/* Discounts / Promo dialog — no DialogTrigger; opened via openDiscountsDialog() from row actions */}
      <MenuItemDiscountsDialog
        item={discountsItem}
        open={discountsOpen}
        onOpenChange={setDiscountsOpen}
        canWrite={canWrite}
        onChanged={() => queryClient.invalidateQueries({ queryKey: discountsQueryKey })}
      />
    </div>
  )
}
