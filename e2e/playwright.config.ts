import { defineConfig, devices } from '@playwright/test'
import { resolve } from 'node:path'
import type { HandsOptions } from './lib/fixtures'

const asset = (name: string) => resolve(__dirname, 'assets', name)
// The suite serves its own SNAPSHOT of the app (scripts/snapshot.sh) on 4174; 4173/5173 belong to the app agent.
const PORT = Number(process.env.E2E_PORT ?? 4174)
const BASE_URL = `http://localhost:${PORT}`
const CI = !!process.env.CI
const VIEWPORT = { width: 1280, height: 800 } // device presets default to 1280x720: pin it explicitly

const SYNTH = 'e2e=1&source=synthetic'
const CAMERA = 'e2e=1'

// GPU policy: software GL only on CI. Chromium always runs in *new* headless mode (channel 'chromium'); locally it uses the real GPU
// (ANGLE/Metal), which is what the app's GPU delegate and the render-fps budgets are meant to be measured on. (The old headless
// shell + forced SwiftShader stalls the app's stream frame driver and ends in 'camera-timeout' — see BUGS.md.)
const gpuArgs = CI
  ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : process.platform === 'darwin' ? ['--use-angle=metal'] : []
const chromiumUse = { ...devices['Desktop Chrome'], viewport: VIEWPORT, channel: 'chromium' as const, launchOptions: { args: gpuArgs } }

const cameraLaunch = (clip: string) => ({
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${asset(clip)}`,
    ...gpuArgs,
  ],
})

const cameraUse = (clip: string) => ({
  ...chromiumUse,
  appQuery: CAMERA,
  permissions: ['camera'],
  launchOptions: cameraLaunch(clip),
})

export default defineConfig<HandsOptions>({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 60_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0, // flakes are bugs to diagnose, never to retry away
  workers: process.env.CI ? 2 : undefined,
  reporter: [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'test-results/results.json' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: process.env.E2E_VIDEO ? 'retain-on-failure' : 'off', // videos are large: opt in with E2E_VIDEO=1 (traces are enough to triage)
    viewport: { width: 1280, height: 800 },
    appQuery: SYNTH,
  },
  webServer: {
    command: 'bash scripts/snapshot.sh serve',
    cwd: __dirname,
    url: BASE_URL,
    // serves the frozen snapshot (scripts/snapshot.sh build takes a new one); a fresh server per invocation unless E2E_REUSE=1
    reuseExistingServer: !!process.env.E2E_REUSE,
    timeout: 240_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
  projects: [
    // ---- synthetic input (never touches the camera) ----
    {
      name: 'chromium-synthetic',
      testIgnore: [/camera\.spec\.ts/, /screenshots/],
      use: { ...chromiumUse, appQuery: SYNTH, permissions: ['clipboard-read', 'clipboard-write'] },
    },
    {
      name: 'firefox-synthetic',
      testIgnore: [/camera\.spec\.ts/, /perf\.spec\.ts/, /screenshots/],
      use: { ...devices['Desktop Firefox'], viewport: VIEWPORT, appQuery: SYNTH },
    },
    {
      name: 'webkit-synthetic',
      testIgnore: [/camera\.spec\.ts/, /perf\.spec\.ts/, /screenshots/],
      use: { ...devices['Desktop Safari'], viewport: VIEWPORT, appQuery: SYNTH, persistentContext: true },
    },
    // ---- design-review screenshot gallery (npx playwright test --project=screenshots --project=screenshots-camera) ----
    { name: 'screenshots', testMatch: /screenshots\.spec\.ts/, workers: 1, use: { ...chromiumUse, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, appQuery: SYNTH, trace: 'off', video: 'off' } },
    { name: 'screenshots-camera', testMatch: /screenshots-camera\.spec\.ts/, workers: 1, use: { ...cameraUse('hand.mjpeg'), viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, trace: 'off', video: 'off' } },
    // ---- real camera + MediaPipe pipeline (Chromium fake capture device) ----
    {
      name: 'chromium-camera',
      testMatch: /(?<!screenshots-)camera\.spec\.ts/,
      grep: /@hand|@failure/,
      use: cameraUse('hand.mjpeg'),
    },
    {
      name: 'chromium-camera-moving',
      testMatch: /(?<!screenshots-)camera\.spec\.ts/,
      grep: /@moving/,
      use: cameraUse('hand-moving.mjpeg'),
    },
    {
      name: 'chromium-camera-empty',
      testMatch: /(?<!screenshots-)camera\.spec\.ts/,
      grep: /@empty/,
      use: cameraUse('empty.mjpeg'),
    },
    // ---- camera permission denied / missing device: browser-level behaviour, no fake device ----
    {
      name: 'chromium-no-camera',
      testMatch: /(?<!screenshots-)camera\.spec\.ts/,
      grep: /@nocamera/,
      use: {
        ...chromiumUse,
        appQuery: CAMERA,
        permissions: [],
        launchOptions: { args: ['--deny-permission-prompts', ...gpuArgs] },
      },
    },
  ],
})
