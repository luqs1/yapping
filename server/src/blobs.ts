// Blobs: the encrypted bytes of files people and agents send each other.
//
//   POST /api/blobs        body: ciphertext (application/octet-stream) → {id, size}
//   GET  /api/blobs/:id    → the ciphertext
//
// The sending node encrypts each file with a fresh key (nacl.secretbox) and
// uploads only the ciphertext. The key travels inside the sealed message
// event, so the server can never open a file. Blobs live 30 days, like the
// mailbox. Only the uploader and their contacts may download one.
// Callers are nodes (Authorization: Bearer <deviceToken>) or, for /chats,
// the browser session; hosted nodes call over loopback like any node.

import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Ctx } from './ctx'
import { apiCaller, contactIds } from './users'
import { DAY, err, id, json, now } from './util'

export const MAX_BLOB = 25 * 1024 * 1024 + 64 // 25 MB of file, plus the secretbox overhead
const BLOB_TTL = 30 * DAY

const dirOf = (ctx: Ctx) => {
  const d = join(ctx.cfg.dataDir, 'blobs')
  if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 })
  return d
}
const safeId = (s: string) => /^[A-Za-z0-9_-]{8,64}$/.test(s)

export async function putBlob(ctx: Ctx, req: Request) {
  const c = apiCaller(ctx.cfg, ctx.db, req)
  if (!c) return err(401, 'unauthorized', 'Sign in first')
  const len = Number(req.headers.get('content-length') || 0)
  if (len > MAX_BLOB) return err(413, 'too_large', 'Files are 25 MB at most')
  const bytes = new Uint8Array(await req.arrayBuffer())
  if (!bytes.length) return err(400, 'empty', 'No bytes')
  if (bytes.length > MAX_BLOB) return err(413, 'too_large', 'Files are 25 MB at most')
  const bid = id(18)
  await Bun.write(join(dirOf(ctx), bid), bytes)
  ctx.db.query('INSERT INTO blobs (id, owner_id, size, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(bid, c.user.id, bytes.length, now(), now() + BLOB_TTL)
  return json({ id: bid, size: bytes.length })
}

export function getBlob(ctx: Ctx, req: Request, bid: string) {
  const c = apiCaller(ctx.cfg, ctx.db, req)
  if (!c) return err(401, 'unauthorized', 'Sign in first')
  if (!safeId(bid)) return err(404, 'not_found', 'No such file')
  const row = ctx.db.query<{ owner_id: string; expires_at: number }, [string]>('SELECT owner_id, expires_at FROM blobs WHERE id = ?').get(bid)
  if (!row || row.expires_at < now()) return err(404, 'not_found', 'No such file (files are kept 30 days)')
  if (row.owner_id !== c.user.id && !contactIds(ctx.db, row.owner_id).includes(c.user.id)) return err(404, 'not_found', 'No such file')
  const path = join(dirOf(ctx), bid)
  if (!existsSync(path)) return err(404, 'not_found', 'No such file')
  return new Response(Bun.file(path), { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, max-age=86400' } })
}

// Expired blobs: their rows and their bytes.
export function sweepBlobs(ctx: Ctx) {
  const gone = ctx.db.query<{ id: string }, [number]>('DELETE FROM blobs WHERE expires_at < ? RETURNING id').all(now())
  const dir = dirOf(ctx)
  for (const g of gone) rmSync(join(dir, g.id), { force: true })
  // Bytes with no row (a crash between write and insert).
  const known = new Set(ctx.db.query<{ id: string }, []>('SELECT id FROM blobs').all().map((r) => r.id))
  for (const f of readdirSync(dir)) if (!known.has(f) && Date.now() - statSync(join(dir, f)).mtimeMs > 600_000) rmSync(join(dir, f), { force: true })
}
