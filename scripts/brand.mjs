import { chromium } from 'playwright-core'
import { mkdir, readFile } from 'node:fs/promises'
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const logo = await readFile('public/brand/mark.svg', 'utf8')
  await mkdir('src-tauri/icons', { recursive: true })
  for (const size of [16, 24, 32, 48, 64, 128, 256]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } })
    await page.setContent('<style>html,body{margin:0}svg{display:block;width:100vw;height:100vh}</style>' + logo)
    await page.screenshot({ path: 'src-tauri/icons/' + size + '.png', omitBackground: true })
    await page.close()
  }
} finally { await browser.close() }
