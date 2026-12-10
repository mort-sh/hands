#!/usr/bin/env node
// node scripts/show.mjs <title substring> [maxLines]  — full error text for matching tests from test-results/results.json
import { readFileSync } from 'node:fs'
const [, , q, n = '40'] = process.argv
const r = JSON.parse(readFileSync(new URL('../test-results/results.json', import.meta.url).pathname, 'utf8'))
const walk = (suite, trail) => {
  for (const s of suite.suites ?? []) walk(s, [...trail, s.title])
  for (const spec of suite.specs ?? []) for (const t of spec.tests) {
    const title = [...trail, spec.title].join(' › ')
    if (!title.includes(q)) continue
    const last = t.results.at(-1)
    console.log(`=== [${t.projectName}] ${title} (${t.status})`)
    console.log((last?.error?.message ?? '').replace(/\x1b\[[0-9;]*m/g, '').split('\n').slice(0, Number(n)).join('\n'))
    const tr = (last?.attachments ?? []).find((a) => a.name === 'trace')?.path
    if (tr) console.log('trace:', tr)
  }
}
for (const s of r.suites) walk(s, [])
