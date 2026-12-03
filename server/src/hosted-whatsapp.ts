// WhatsApp on hosted nodes (people with no Mac), behind a switch.
//
// Off by default. With YAP_HOSTED_WHATSAPP=1 and a Linux build of the
// sidecar (yap-wa) at $YAP_WA_BIN, a hosted node runs the same WhatsApp
// bridge a Mac does, and /chats may call `bridge` to link it by phone number
// (WhatsApp › Linked devices › Link with phone number: an 8-character code,
// all on one phone, no QR to scan).
//
// What that means, stated on /privacy before this is switched on: the
// WhatsApp session keys and a cache of recent messages live on this server
// under $YAP_DATA/hosted/<userId>/bridges/whatsapp, like the rest of a
// hosted node. See docs/launch/whatsapp-connect.md.

export function hostedWhatsAppEnabled(env: Record<string, string | undefined> = process.env) {
  return env.YAP_HOSTED_WHATSAPP === '1' && !!env.YAP_WA_BIN
}

// The `bridges` option for a hosted node's startNode().
export function hostedBridges(env: Record<string, string | undefined> = process.env) {
  return hostedWhatsAppEnabled(env) ? {} : { whatsapp: false as const }
}

// Which RPC methods /chats may not call for this server.
export function chatsBlocked(env: Record<string, string | undefined> = process.env) {
  return new Set(hostedWhatsAppEnabled(env) ? ['sign_in'] : ['sign_in', 'bridge'])
}
