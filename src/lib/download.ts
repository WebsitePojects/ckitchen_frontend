import { isAxiosError } from 'axios'

/** Pulls `filename="..."` out of a Content-Disposition header; falls back if absent/unparseable. */
export function filenameFromContentDisposition(header: string | undefined, fallback: string): string {
  if (!header) return fallback
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header)
  return match?.[1] ?? fallback
}

/**
 * Triggers a browser download from an in-memory Blob. Needed because file endpoints
 * require the JWT + X-Outlet-Id headers (via apiClient) — a plain
 * <a href="/api/...">  link can't carry those, so the file must be fetched as a
 * blob first and then "downloaded" via a throwaway object URL + anchor click.
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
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
 * so the failure toast shows the real backend reason.
 */
export async function resolveBlobErrorMessage(err: unknown, fallback = 'Download failed.'): Promise<string> {
  if (isAxiosError(err) && err.response?.data instanceof Blob) {
    try {
      const text = await err.response.data.text()
      const parsed = JSON.parse(text) as { error?: { message?: string } }
      if (parsed?.error?.message) return parsed.error.message
    } catch {
      // Not JSON (or empty) — fall through to the generic message below.
    }
  }
  return err instanceof Error ? err.message : fallback
}
