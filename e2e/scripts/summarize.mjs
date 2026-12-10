#!/usr/bin/env node
// Summarise test-results/results.json: counts + one line per failure (first error line).
import { readFileSync } from 'node:fs'
const path = process.argv[2] ?? new URL('../test-results/results.json', import.meta.url).pathname
const r = JSON.parse(readFileSync(path, 'utf8'))
const rows = []
const walk = (suite, trail) => {
  for (const s of suite.suites ?? []) walk(s, [...trail, s.title])
  for (const spec of suite.specs ?? []) for (const t of spec.tests) {
    const last = t.results.at(-1)
    rows.push({ project: t.projectName, title: [...trail, spec.title].filter(Boolean).join(' › '), status: t.status, ms: last?.duration ?? 0, err: (last?.error?.message ?? '').replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter(Boolean).slice(0, 3).join(' | ').slice(0, 300), attach: (last?.attachments ?? []).find((a) => a.name === 'trace')?.path })
  }
}
for (const s of r.suites) walk(s, [])
const by = {}
for (const x of rows) { (by[x.project] ??= { expected: 0, unexpected: 0, flaky: 0, skipped: 0 })[x.status === 'expected' ? 'expected' : x.status === 'unexpected' ? 'unexpected' : x.status === 'flaky' ? 'flaky' : 'skipped']++ }
console.log(JSON.stringify(by))
for (const x of rows.filter((x) => x.status === 'unexpected' || x.status === 'flaky')) console.log(`${x.status.toUpperCase()} [${x.project}] ${x.title}\n    ${x.err}`)
