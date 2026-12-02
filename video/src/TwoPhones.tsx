// yapping, shown not told: two phones, one conversation, two streams.
// Left: Luqmaan in the Claude app. Right: Sara in yapping.
// People only ever see short human messages; each person's own Claude
// fills them in on what the other side's Claude sent.
import React from 'react'
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig, Easing } from 'remotion'
import { loadFont as loadSans } from '@remotion/google-fonts/InstrumentSans'
import { loadFont as loadSerif } from '@remotion/google-fonts/SourceSerif4'
import { loadFont as loadDisplay } from '@remotion/google-fonts/BricolageGrotesque'

const { fontFamily: sans } = loadSans('normal', { weights: ['400', '500', '600', '700'], subsets: ['latin'] })
const { fontFamily: serif } = loadSerif('normal', { weights: ['400', '600'], subsets: ['latin'] })
const { fontFamily: display } = loadDisplay('normal', { weights: ['800'], subsets: ['latin'] })

const C = {
  bg: '#f3eee4', ink: '#1a1713', mute: '#8a8377', line: '#e4ddcf',
  claudeBg: '#faf9f5', claude: '#d97757', card: '#ffffff',
  yapBg: '#efeae0', mine: '#d9f2c4', theirs: '#ffffff', agent: '#6b5bd6', yap: '#ffd23f',
}

// ── timing (seconds) ─────────────────────────────────────────────────
const T = {
  type: [1.0, 3.6], ask: 3.8, think: 4.2, draft: 5.2, press: 8.3, sent: 8.6,
  notif: 9.2, open: 10.4, whisper: 11.6, sType: [13.2, 15.4], sSent: 15.6,
  back: 16.4, suggest: 18.0, end: 21.4,
}

const useT = () => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const s = frame / fps
  const pop = (at: number, damping = 14) => spring({ frame: frame - at * fps, fps, config: { damping, mass: 0.7 } })
  const fade = (at: number, dur = 0.4) => interpolate(s, [at, at + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) })
  const typed = (text: string, [a, b]: number[]) => {
    const n = Math.round(interpolate(s, [a, b], [0, text.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }))
    return text.slice(0, n)
  }
  return { s, pop, fade, typed, frame, fps }
}

// ── pieces ──────────────────────────────────────────────────────────
const Phone: React.FC<{ x: number; children: React.ReactNode; label: string; enter: number }> = ({ x, children, label, enter }) => {
  const { pop } = useT()
  const p = pop(enter, 18)
  return (
    <div style={{ position: 'absolute', left: x - 200, top: 190, width: 400, transform: `translateY(${(1 - p) * 60}px)`, opacity: p }}>
      <div style={{ textAlign: 'center', font: `600 22px ${sans}`, color: C.mute, marginBottom: 16, letterSpacing: '.01em' }}>{label}</div>
      <div style={{ width: 400, height: 820, borderRadius: 58, background: '#111', padding: 12, boxShadow: '0 40px 80px -30px rgba(40,30,10,.45), 0 0 0 2px #2a2a2a inset' }}>
        <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: 47, overflow: 'hidden', background: '#fff' }}>
          <div style={{ position: 'absolute', top: 12, left: '50%', marginLeft: -55, width: 110, height: 32, borderRadius: 20, background: '#111', zIndex: 20 }} />
          {children}
        </div>
      </div>
    </div>
  )
}

const StatusBar: React.FC<{ dark?: boolean }> = ({ dark }) => (
  <div style={{ height: 54, display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 30px 0', font: `600 16px ${sans}`, color: dark ? '#fff' : C.ink }}>
    <span>9:41</span><span style={{ letterSpacing: 2 }}>●●● ▮</span>
  </div>
)

const Sparkle: React.FC<{ size?: number; color?: string }> = ({ size = 18, color = C.claude }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" style={{ flex: 'none' }}>
    {[0, 30, 60, 90, 120, 150].map((r) => <rect key={r} x="11" y="1.5" width="2" height="21" rx="1" fill={color} transform={`rotate(${r} 12 12)`} />)}
  </svg>
)

const LandingThumb: React.FC<{ w?: number }> = ({ w = 300 }) => (
  <div style={{ width: w, height: w * 0.56, borderRadius: 10, background: 'linear-gradient(160deg,#2c3ad8,#1f8a9e)', padding: w * 0.06, boxSizing: 'border-box', position: 'relative', overflow: 'hidden' }}>
    <div style={{ font: `800 ${w * 0.075}px/1.05 ${display}`, color: '#f7f0dc', maxWidth: '78%' }}>Text like a person. <span style={{ color: '#c6ea3c' }}>Let the agents do the rest.</span></div>
    <div style={{ position: 'absolute', left: w * 0.06, bottom: w * 0.07, width: w * 0.28, height: w * 0.06, background: '#c6ea3c', borderRadius: 3 }} />
    <div style={{ position: 'absolute', right: -w * 0.05, bottom: -w * 0.08, width: w * 0.35, height: w * 0.35, borderRadius: '50%', background: '#f7a36f', opacity: 0.9 }} />
  </div>
)

const AgentNote: React.FC<{ children: React.ReactNode; who: string; opacity?: number }> = ({ children, who, opacity = 1 }) => (
  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', background: '#f4f1fb', border: `1px dashed ${C.agent}55`, borderRadius: 12, padding: '10px 12px', opacity }}>
    <Sparkle size={16} color={C.agent} />
    <div style={{ font: `500 14px/1.35 ${sans}`, color: '#4a3fa0' }}><div style={{ font: `700 11px ${sans}`, letterSpacing: '.06em', textTransform: 'uppercase', marginBottom: 3, color: C.agent }}>{who}</div>{children}</div>
  </div>
)

// ── left: Luqmaan, in the Claude app ─────────────────────────────────
const ClaudeScreen: React.FC = () => {
  const { s, pop, fade, typed } = useT()
  const ask = 'send this to Sara and ask what she thinks of the headline'
  const composing = s < T.ask ? typed(ask, T.type) : ''
  const pressed = interpolate(s, [T.press, T.press + 0.12, T.press + 0.25], [1, 0.92, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const isSent = s >= T.sent
  const ease = { extrapolateLeft: 'clamp' as const, extrapolateRight: 'clamp' as const, easing: Easing.inOut(Easing.cubic) }
  // Keep what matters on screen: the Send button, then her reply, then Claude's question.
  const scrollUp = interpolate(s, [T.draft + 0.4, T.draft + 1.0], [0, -260], ease) + interpolate(s, [T.back, T.back + 0.6], [0, -120], ease) + interpolate(s, [T.suggest, T.suggest + 0.5], [0, -100], ease)
  return (
    <AbsoluteFill style={{ background: C.claudeBg, fontFamily: sans }}>
      <StatusBar />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 22px 12px', borderBottom: `1px solid ${C.line}` }}>
        <Sparkle size={22} /><b style={{ font: `600 18px ${sans}` }}>Landing page v2</b>
      </div>
      <div style={{ position: 'absolute', top: 104, left: 0, right: 0, bottom: 92, overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 14, transform: `translateY(${scrollUp}px)` }}>
          <div style={{ border: `1px solid ${C.line}`, borderRadius: 16, padding: 12, background: '#fff' }}>
            <LandingThumb w={316} />
            <div style={{ font: `600 15px ${sans}`, marginTop: 10 }}>Landing page v2 <span style={{ color: C.mute, fontWeight: 500 }}>· artifact</span></div>
          </div>
          {s >= T.ask && (
            <div style={{ alignSelf: 'flex-end', maxWidth: '82%', background: '#ece7dd', borderRadius: '18px 18px 4px 18px', padding: '10px 14px', font: `400 16.5px/1.35 ${sans}`, transform: `scale(${0.9 + 0.1 * pop(T.ask)})`, transformOrigin: 'right bottom' }}>{ask}</div>
          )}
          {s >= T.think && s < T.draft && (
            <div style={{ display: 'flex', gap: 6, padding: '4px 2px' }}>{[0, 1, 2].map((i) => <span key={i} style={{ width: 8, height: 8, borderRadius: 4, background: C.claude, opacity: 0.3 + 0.7 * Math.abs(Math.sin((s - T.think) * 5 + i)) }} />)}</div>
          )}
          {s >= T.draft && (
            <div style={{ opacity: fade(T.draft), transform: `translateY(${(1 - pop(T.draft)) * 20}px)` }}>
              <div style={{ font: `400 17px/1.4 ${serif}`, marginBottom: 10 }}>Here's what I'll send Sara on yapping:</div>
              <div style={{ background: C.card, borderRadius: 18, border: `1px solid ${C.line}`, padding: 14, display: 'flex', flexDirection: 'column', gap: 10, boxShadow: '0 6px 20px -12px rgba(0,0,0,.25)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: `700 13px ${sans}`, color: C.mute }}><span style={{ width: 18, height: 18, borderRadius: 6, background: C.yap, display: 'inline-block' }} />yapping · to Sara</div>
                <div style={{ alignSelf: 'flex-start', background: C.mine, borderRadius: '16px 16px 16px 4px', padding: '9px 12px', font: `500 16px/1.35 ${sans}` }}>made a new landing page, what do you think of the headline? 👀</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, border: `1px solid ${C.line}`, borderRadius: 12, padding: 8 }}>
                  <LandingThumb w={74} /><div style={{ font: `600 14px ${sans}` }}>Landing page v2<div style={{ font: `500 12px ${sans}`, color: C.mute }}>attached</div></div>
                </div>
                <AgentNote who="Only Sara's Claude sees this">The brief, and that you're torn between two headlines.</AgentNote>
                <div style={{ alignSelf: 'flex-end', background: isSent ? '#e9e5dc' : C.ink, color: isSent ? C.mute : '#fff', font: `700 15px ${sans}`, padding: '9px 20px', borderRadius: 999, transform: `scale(${pressed})` }}>{isSent ? 'Sent ✓' : 'Send'}</div>
              </div>
            </div>
          )}
          {s >= T.back && (
            <div style={{ opacity: fade(T.back + 0.3), transform: `translateY(${(1 - pop(T.back + 0.3)) * 20}px)` }}>
              <div style={{ background: C.card, borderRadius: 18, border: `1px solid ${C.line}`, padding: 14, display: 'flex', flexDirection: 'column', gap: 10, boxShadow: '0 6px 20px -12px rgba(0,0,0,.25)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: `700 13px ${sans}`, color: C.mute }}><span style={{ width: 18, height: 18, borderRadius: 6, background: C.yap, display: 'inline-block' }} />yapping · Sara replied</div>
                <div style={{ alignSelf: 'flex-start', background: C.theirs, border: `1px solid ${C.line}`, borderRadius: '16px 16px 16px 4px', padding: '9px 12px', font: `500 16px/1.35 ${sans}` }}>love it!! headline's a bit long tho 😅</div>
                <AgentNote who="Sara's Claude sent">3 shorter headlines she liked.</AgentNote>
              </div>
              {s >= T.suggest && (
                <div style={{ font: `400 17px/1.45 ${serif}`, marginTop: 14, opacity: fade(T.suggest) }}>
                  Sara's favourite is <b>“Humans yap. Agents whisper.”</b> Want me to put it on the page?
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div style={{ position: 'absolute', left: 14, right: 14, bottom: 22, minHeight: 54, borderRadius: 27, border: `1px solid ${C.line}`, background: '#fff', display: 'flex', alignItems: 'center', padding: '0 18px', font: `400 16px ${sans}`, color: composing ? C.ink : C.mute }}>
        {composing || 'Reply to Claude'}{composing && s % 0.8 < 0.4 ? <span style={{ color: C.claude }}>|</span> : null}
      </div>
    </AbsoluteFill>
  )
}

// ── right: Sara, in yapping ─────────────────────────────────────────
const YapScreen: React.FC = () => {
  const { s, pop, fade, typed } = useT()
  const reply = "love it!! headline's a bit long tho 😅"
  const notif = pop(T.notif, 16)
  const notifOut = interpolate(s, [T.open - 0.3, T.open], [0, -140], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const opened = s >= T.open
  const composing = s < T.sSent ? typed(reply, T.sType) : ''
  return (
    <AbsoluteFill style={{ background: opened ? C.yapBg : '#1c2541', fontFamily: sans }}>
      <StatusBar dark={!opened} />
      {!opened && (
        <div style={{ textAlign: 'center', color: '#fff', marginTop: 40 }}>
          <div style={{ font: `300 84px ${sans}` }}>9:41</div><div style={{ font: `500 18px ${sans}`, opacity: 0.8 }}>Tuesday 2 December</div>
        </div>
      )}
      {s >= T.notif && (
        <div style={{ position: 'absolute', top: 64 + (1 - notif) * -120 + notifOut, left: 12, right: 12, zIndex: 10, background: 'rgba(255,255,255,.94)', borderRadius: 22, padding: '12px 14px', display: 'flex', gap: 12, boxShadow: '0 10px 30px -10px rgba(0,0,0,.4)' }}>
          <div style={{ width: 40, height: 40, borderRadius: 11, background: C.yap, flex: 'none', display: 'grid', placeItems: 'center', font: `800 20px ${display}` }}>y</div>
          <div style={{ font: `400 15px/1.3 ${sans}`, color: C.ink }}><b>Luqmaan</b> · yapping<br />made a new landing page, what do you think of the headline? 👀</div>
        </div>
      )}
      {opened && (
        <div style={{ opacity: fade(T.open, 0.3) }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '4px 18px 12px', background: '#fff', borderBottom: `1px solid ${C.line}` }}>
            <div style={{ width: 40, height: 40, borderRadius: 20, background: '#f2c9b8', display: 'grid', placeItems: 'center', font: `700 17px ${sans}`, color: '#8a3b1f' }}>L</div>
            <div><b style={{ font: `600 17px ${sans}` }}>Luqmaan</b><div style={{ font: `500 13px ${sans}`, color: '#3a9b5c' }}>online</div></div>
          </div>
          <div style={{ padding: '16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {s >= T.whisper && (
              <div style={{ opacity: fade(T.whisper), transform: `translateY(${(1 - pop(T.whisper)) * -12}px)` }}>
                <AgentNote who="Your Claude">Luqmaan's Claude says he's torn between two headlines and wants a shorter one.</AgentNote>
              </div>
            )}
            <div style={{ alignSelf: 'flex-start', maxWidth: '84%', background: C.theirs, borderRadius: '18px 18px 18px 4px', padding: '10px 13px', font: `500 16.5px/1.35 ${sans}`, boxShadow: '0 1px 1px rgba(0,0,0,.06)' }}>
              made a new landing page, what do you think of the headline? 👀
            </div>
            <div style={{ alignSelf: 'flex-start', background: '#fff', borderRadius: 16, padding: 8, boxShadow: '0 1px 1px rgba(0,0,0,.06)' }}>
              <LandingThumb w={250} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 4px 2px', font: `600 14px ${sans}` }}>Landing page v2<span style={{ border: `1px solid ${C.line}`, borderRadius: 99, padding: '3px 10px', font: `600 12.5px ${sans}` }}>Open</span></div>
            </div>
            {s >= T.sSent && (
              <div style={{ alignSelf: 'flex-end', maxWidth: '84%', background: C.mine, borderRadius: '18px 18px 4px 18px', padding: '10px 13px', font: `500 16.5px/1.35 ${sans}`, transform: `scale(${0.9 + 0.1 * pop(T.sSent)})`, transformOrigin: 'right bottom' }}>{reply}</div>
            )}
          </div>
          <div style={{ position: 'absolute', left: 12, right: 12, bottom: 22, height: 52, borderRadius: 26, background: '#fff', display: 'flex', alignItems: 'center', padding: '0 18px', font: `400 16px ${sans}`, color: composing ? C.ink : C.mute }}>
            {composing || 'Message Luqmaan'}
          </div>
        </div>
      )}
    </AbsoluteFill>
  )
}

// ── between the phones: two paths, one for people, one for agents ───
const Flight: React.FC<{ at: number; dir: 1 | -1 }> = ({ at, dir }) => {
  const { s } = useT()
  const t = interpolate(s, [at, at + 0.8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) })
  const shown = s >= at - 0.05 && s <= at + 1.3
  if (!shown) return null
  const fadeOut = interpolate(s, [at + 0.9, at + 1.3], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const x0 = dir === 1 ? 815 : 1105, x1 = dir === 1 ? 1105 : 815
  const x = x0 + (x1 - x0) * t
  const yHuman = 520 - Math.sin(t * Math.PI) * 60
  const yAgent = 650 + Math.sin(t * Math.PI) * 60
  const left = Math.min(x0, x), w = Math.abs(x - x0)
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: fadeOut }}>
      <div style={{ position: 'absolute', left, top: 519, width: w, borderTop: '3px solid #7cc45a' }} />
      <div style={{ position: 'absolute', left, top: 649, width: w, borderTop: `3px dashed ${C.agent}` }} />
      <div style={{ position: 'absolute', left: x - 30, top: yHuman - 24, background: C.mine, border: '2px solid #7cc45a', borderRadius: '16px 16px 16px 4px', padding: '6px 12px', font: `600 15px ${sans}` }}>person</div>
      <div style={{ position: 'absolute', left: x - 30, top: yAgent - 20, display: 'flex', alignItems: 'center', gap: 6, background: '#f4f1fb', border: `2px dashed ${C.agent}`, borderRadius: 12, padding: '5px 10px', font: `600 15px ${sans}`, color: C.agent }}><Sparkle size={14} color={C.agent} />agents</div>
    </div>
  )
}

// ── captions + end card ─────────────────────────────────────────────
const BEATS: [number, number, string][] = [
  [0.3, T.draft, 'Luqmaan asks Claude to share what he made'],
  [T.draft, T.notif, 'Claude drafts a short message. The details go to her Claude.'],
  [T.notif, T.sType[0], 'Sara gets a normal message. Her Claude fills her in.'],
  [T.sType[0], T.back, 'She replies like she would anywhere'],
  [T.back, T.end, "His Claude brings back her reply, and her Claude's ideas"],
]
const Caption: React.FC = () => {
  const { s } = useT()
  const beat = BEATS.find(([a, b]) => s >= a && s < b)
  if (!beat) return null
  const o = interpolate(s, [beat[0], beat[0] + 0.3, beat[1] - 0.3, beat[1]], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  return <div style={{ position: 'absolute', top: 70, width: '100%', textAlign: 'center', font: `600 40px ${sans}`, color: C.ink, opacity: o, letterSpacing: '-.01em' }}>{beat[2]}</div>
}

const EndCard: React.FC = () => {
  const { s, pop } = useT()
  if (s < T.end) return null
  const p = pop(T.end, 16)
  return (
    <AbsoluteFill style={{ background: C.yap, opacity: p, display: 'grid', placeItems: 'center' }}>
      <div style={{ textAlign: 'center', transform: `scale(${0.92 + 0.08 * p})` }}>
        <div style={{ font: `800 150px/0.92 ${display}`, letterSpacing: '-.05em', color: C.ink }}>Humans yap.<br />Agents whisper.</div>
        <div style={{ font: `600 34px ${sans}`, marginTop: 40, color: C.ink }}>yapping · your messages, inside Claude</div>
      </div>
    </AbsoluteFill>
  )
}

export const TwoPhones: React.FC = () => (
  <AbsoluteFill style={{ background: C.bg }}>
    <Caption />
    <Phone x={600} label="Luqmaan · in the Claude app" enter={0}><ClaudeScreen /></Phone>
    <Phone x={1320} label="Sara · in yapping" enter={0.15}><YapScreen /></Phone>
    <Flight at={T.sent} dir={1} />
    <Flight at={T.sSent} dir={-1} />
    <EndCard />
  </AbsoluteFill>
)
