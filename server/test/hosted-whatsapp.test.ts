import { expect, test } from 'bun:test'
import { chatsBlocked, hostedBridges, hostedWhatsAppEnabled } from '../src/hosted-whatsapp'

test('WhatsApp on hosted nodes is off unless switched on and the sidecar is there', () => {
  expect(hostedWhatsAppEnabled({})).toBe(false)
  expect(hostedWhatsAppEnabled({ YAP_HOSTED_WHATSAPP: '1' })).toBe(false)
  expect(hostedWhatsAppEnabled({ YAP_HOSTED_WHATSAPP: '1', YAP_WA_BIN: '/opt/yap-wa' })).toBe(true)
  expect(hostedBridges({})).toEqual({ whatsapp: false })
  expect(hostedBridges({ YAP_HOSTED_WHATSAPP: '1', YAP_WA_BIN: '/opt/yap-wa' })).toEqual({})
  expect(chatsBlocked({}).has('bridge')).toBe(true)
  expect(chatsBlocked({ YAP_HOSTED_WHATSAPP: '1', YAP_WA_BIN: '/opt/yap-wa' }).has('bridge')).toBe(false)
  expect(chatsBlocked({ YAP_HOSTED_WHATSAPP: '1', YAP_WA_BIN: '/opt/yap-wa' }).has('sign_in')).toBe(true)
})
