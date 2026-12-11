import { test, expect } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Pure filesystem guard: no `page` fixture, so it runs without a browser.
// (playwright.config.ts still boots its global webServers for any spec run.)
const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const ALLOWED_FILE = join('src', 'components', 'ui', 'password-input.tsx')
const BARE_PASSWORD_TYPE = /type\s*=\s*(?:"password"|'password'|\{\s*(?:'password'|"password"|`password`)\s*\})/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

test('password fields only exist inside the shared PasswordInput', () => {
  const offenders: string[] = []
  for (const file of sourceFiles(SRC_DIR)) {
    const repoRelative = relative(join(SRC_DIR, '..'), file)
    if (repoRelative === ALLOWED_FILE) continue
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .forEach((line, i) => {
        if (BARE_PASSWORD_TYPE.test(line)) offenders.push(`${repoRelative.split(sep).join('/')}:${i + 1}`)
      })
  }
  expect(offenders, 'use <PasswordInput> (show/hide toggle) instead of a bare type="password"').toEqual([])
})
