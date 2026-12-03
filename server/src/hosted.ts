// Hosted nodes: yapping for people with no Mac.
//
// Someone who only has a phone uses yapping from the Claude or ChatGPT app
// through /mcp. Every tool there is an RPC to one of their nodes, so this
// server runs a node for them: the same node code a Mac runs (node/src),
// in this process, with its home under $YAP_DATA/hosted/<userId>. It has its
// own device keys, connects to /ws/node over loopback like any Mac, and
// gets its copy of every message the usual way, sealed to its device.
//
// The trade: a hosted node's keys and messages live on this server, so for
// that person (only) the server can read their messages. A Mac stays the
// private option; when one is online the gateway prefers it (hub.ts).
//
// A hosted node starts the first time its owner calls /mcp with no Mac
// linked (mcp.ts), and again whenever the server starts.

import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Ctx } from './ctx'
import { getUser, publicUser, type DeviceRow } from './users'
import { id, now, secret, sha256 } from './util'
import { loadKeys, publicKeys } from '../../node/src/crypto'
import { loadConfig, saveConfig } from '../../node/src/paths'
import { startNode, type YapNode } from '../../node/src/node'
import { hostedBridges } from './hosted-whatsapp'

export const HOSTED_NAME = 'yapping cloud'
const CONNECT_TIMEOUT_MS = 10_000

export class Hosted {
  private nodes = new Map<string, YapNode>()
  private starting = new Map<string, Promise<void>>()
  private internalUrl = ''

  constructor(private ctx: Ctx) {}

  // Where hosted nodes reach this server (loopback; set once it's listening).
  listen(url: string) { this.internalUrl = url.replace(/\/+$/, '') }

  homeOf(userId: string) { return join(this.ctx.cfg.dataDir, 'hosted', userId) }

  deviceOf(userId: string) {
    return this.ctx.db.query<DeviceRow, [string]>('SELECT * FROM devices WHERE user_id = ? AND hosted = 1').get(userId)
  }

  // Does this person have a Mac (a node of their own) linked?
  hasOwnDevice(userId: string) {
    return !!this.ctx.db.query('SELECT 1 FROM devices WHERE user_id = ? AND hosted = 0').get(userId)
  }

  running(userId: string) { return this.nodes.has(userId) }

  // The running node, after ensure() (for /chats, which calls it directly).
  node(userId: string) { return this.nodes.get(userId) }

  // Make sure this person's hosted node exists, runs and is connected.
  ensure(userId: string): Promise<void> {
    if (this.nodes.has(userId) && this.connected(userId)) return Promise.resolve()
    const busy = this.starting.get(userId)
    if (busy) return busy
    const p = this.boot(userId).finally(() => this.starting.delete(userId))
    this.starting.set(userId, p)
    return p
  }

  private connected(userId: string) {
    const d = this.deviceOf(userId)
    return !!d && this.ctx.hub.isConnected(d.id)
  }

  private async boot(userId: string) {
    if (!this.internalUrl) throw new Error('hosted: the server is not listening yet')
    const user = getUser(this.ctx.db, userId)
    if (!user) throw new Error('hosted: no such user')
    const home = this.homeOf(userId)
    let device = this.deviceOf(userId)

    // First time, or the home was lost: (re)make the keys and the device.
    if (!device || !existsSync(join(home, 'keys.json'))) {
      if (device) this.ctx.db.query('DELETE FROM devices WHERE id = ?').run(device.id)
      const keys = publicKeys(loadKeys(home))
      const deviceId = id(9)
      const token = secret('ydt')
      this.ctx.db.query('INSERT INTO devices (id, user_id, name, box_pub, sign_pub, token_hash, created_at, hosted) VALUES (?, ?, ?, ?, ?, ?, ?, 1)')
        .run(deviceId, userId, HOSTED_NAME, keys.boxPub, keys.signPub, sha256(token), now())
      saveConfig(home, { ...loadConfig(home, {}), server: this.internalUrl, deviceName: HOSTED_NAME, deviceToken: token, deviceId, user: publicUser(user) })
      device = this.deviceOf(userId)!
    } else {
      // The port can change between runs; the name and email can too.
      saveConfig(home, { ...loadConfig(home, {}), server: this.internalUrl, user: publicUser(user) })
    }

    if (!this.nodes.has(userId)) {
      const node = await startNode({
        home,
        bridges: hostedBridges(), // WhatsApp only with YAP_HOSTED_WHATSAPP=1 (hosted-whatsapp.ts); else on a person's own Mac only
        localFiles: false, // never read or write this server's disk for someone
        openUrl: () => {}, // never a browser here
        log: (...a) => { if (this.ctx.cfg.dev) console.log(`[hosted ${userId}]`, ...a) },
      })
      this.nodes.set(userId, node)
    }
    await this.waitConnected(device.id)
  }

  private async waitConnected(deviceId: string) {
    const until = Date.now() + CONNECT_TIMEOUT_MS
    while (!this.ctx.hub.isConnected(deviceId)) {
      if (Date.now() > until) throw new Error('hosted: the node did not connect')
      await Bun.sleep(50)
    }
  }

  // Every hosted node, at startup. Failures are logged, not fatal.
  async startAll() {
    const rows = this.ctx.db.query<{ user_id: string }, []>('SELECT user_id FROM devices WHERE hosted = 1').all()
    await Promise.all(rows.map((r) => this.ensure(r.user_id).catch((e) => console.error('[yapping] hosted', r.user_id, (e as Error).message))))
  }

  async stop(userId: string) {
    const node = this.nodes.get(userId)
    this.nodes.delete(userId)
    await node?.stop().catch(() => {})
  }

  // The device was removed from the account: stop it and forget everything.
  async remove(userId: string) {
    await this.stop(userId)
    rmSync(this.homeOf(userId), { recursive: true, force: true })
  }

  async stopAll() {
    await Promise.all([...this.nodes.keys()].map((u) => this.stop(u)))
  }
}
