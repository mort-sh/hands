import { appendFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from '@playwright/test'

const FILE = resolve(__dirname, '..', 'metrics', 'metrics.jsonl')

/** Append a measured number set to e2e/metrics/metrics.jsonl (aggregated into RESULTS.md) and to the test annotations. */
export function recordMetric(name: string, data: Record<string, number | string | boolean | null>) {
  const info = test.info()
  mkdirSync(resolve(__dirname, '..', 'metrics'), { recursive: true })
  appendFileSync(FILE, JSON.stringify({ name, project: info.project.name, test: info.title, ...data }) + '\n')
  info.annotations.push({ type: `metric:${name}`, description: JSON.stringify(data) })
}
