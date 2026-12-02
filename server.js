// server.js: local dev backend.
// Runs the real Netlify functions in netlify/functions, so local dev behaves exactly like
// the live site. Run with: node server.js (or npm run dev, which also starts Vite).
import express from 'express'
import cors from 'cors'
import { createRequire } from 'module'
import { existsSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import * as dotenv from 'dotenv'
dotenv.config()

const require   = createRequire(import.meta.url)
const FUNCTIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'netlify', 'functions')
const PORT      = 3001

const app = express()
app.use(cors({ origin: ['http://localhost:5173', 'http://127.0.0.1:5173'] }))
app.use(express.text({ type: '*/*', limit: '10mb' }))

app.all('/api/:name', async (req, res) => {
  const { name } = req.params
  const file = path.join(FUNCTIONS, `${name}.js`)
  // Files starting with _ are shared helpers, not endpoints.
  if (!/^[a-z0-9-]+$/.test(name) || !existsSync(file)) {
    return res.status(404).json({ error: 'Not found' })
  }
  try {
    const { handler } = require(file)
    const result = await handler({
      httpMethod: req.method,
      headers: { 'x-forwarded-for': req.ip, ...req.headers },
      queryStringParameters: req.query,
      body: typeof req.body === 'string' && req.body.length ? req.body : null,
    })
    res.status(result.statusCode || 200)
    for (const [k, v] of Object.entries(result.headers || {})) res.setHeader(k, v)
    res.send(result.body ?? '')
  } catch (err) {
    console.error(`${name} crashed:`, err)
    res.status(500).json({ error: 'Something went wrong' })
  }
})

app.listen(PORT, () => console.log(`API running on http://localhost:${PORT}`))
