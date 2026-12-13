// Offline barcode scanner (ui/scanner/ScannerScreen.kt): the camera through getUserMedia, decoded by the browser's
// BarcodeDetector where it has one, else by ZXing (the same library the Android app uses), loaded on demand.
// `linkToName` != null → link the code to that catalogue item (from Item Edit); otherwise hand it to the main screen.
import { useEffect, useRef, useState } from 'preact/hooks'
import type { SpiceApp } from '../../app'
import { Invite } from '../../sync/invite'
import type { Navigator } from '../nav'
import { IconButton, text, useStatusBar } from '../common/components'
import { TextButton } from '../common/dialogs'

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code']

interface Detected { text: string; format: string }
type Decoder = (v: HTMLVideoElement) => Promise<Detected | null>

/** BarcodeDetector if the browser has it (Chrome on Android does), else ZXing. Formats come back as "EAN_13" etc. */
async function makeDecoder(): Promise<Decoder> {
  const BD = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): { detect(s: CanvasImageSource): Promise<{ rawValue: string; format: string }[]> }; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector
  if (BD) {
    try {
      const supported = await BD.getSupportedFormats()
      const formats = FORMATS.filter((f) => supported.includes(f))
      if (formats.includes('qr_code') && formats.includes('ean_13')) {
        const d = new BD({ formats })
        return async (v) => {
          const r = (await d.detect(v)).find((x) => x.rawValue)
          return r ? { text: r.rawValue, format: r.format.toUpperCase() } : null
        }
      }
    } catch { /* fall back to ZXing */ }
  }
  const z = await import('@zxing/library')
  const hints = new Map<number, unknown>([
    [z.DecodeHintType.POSSIBLE_FORMATS, [z.BarcodeFormat.EAN_13, z.BarcodeFormat.EAN_8, z.BarcodeFormat.UPC_A, z.BarcodeFormat.UPC_E, z.BarcodeFormat.CODE_128, z.BarcodeFormat.QR_CODE]],
    [z.DecodeHintType.TRY_HARDER, true],
  ])
  const reader = new z.MultiFormatReader()
  reader.setHints(hints)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  return async (v) => {
    if (!v.videoWidth) return null
    canvas.width = v.videoWidth
    canvas.height = v.videoHeight
    ctx.drawImage(v, 0, 0)
    try {
      const src = new z.HTMLCanvasElementLuminanceSource(canvas)
      const r = reader.decodeWithState(new z.BinaryBitmap(new z.HybridBinarizer(src)))
      return { text: r.getText(), format: z.BarcodeFormat[r.getBarcodeFormat()] }
    } catch {
      // Light-on-dark codes (an invite shown in a dark theme) too.
      try {
        const src = new z.HTMLCanvasElementLuminanceSource(canvas).invert()
        const r = reader.decodeWithState(new z.BinaryBitmap(new z.HybridBinarizer(src)))
        return { text: r.getText(), format: z.BarcodeFormat[r.getBarcodeFormat()] }
      } catch {
        return null
      }
    } finally {
      reader.reset()
    }
  }
}

export function ScannerRoute({ nav, app, linkToName, onScanned, inviteMode = false }: {
  nav: Navigator
  app: SpiceApp
  linkToName: string | null
  onScanned: (code: string, format: string) => void
  inviteMode?: boolean
}) {
  useStatusBar('#000000')
  const video = useRef<HTMLVideoElement>(null)
  const [granted, setGranted] = useState(false)
  const [denied, setDenied] = useState(false)
  const [notInvite, setNotInvite] = useState(false)
  const [track, setTrack] = useState<MediaStreamTrack | null>(null)
  const [torch, setTorch] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const fired = useRef(false)

  const handle = async (code: string, format: string) => {
    if (fired.current) return
    fired.current = true
    if (inviteMode) {
      const invite = Invite.parse(code)
      if (!invite) {
        // Some other code: say so, and keep looking.
        setNotInvite(true)
        setTimeout(() => { setNotInvite(false); fired.current = false }, 1500)
      } else {
        nav.popBackStack()
        app.sync.pendingInvite.set(invite)
      }
      return
    }
    if (linkToName != null) await app.repo.linkBarcode(code, format, linkToName)
    else onScanned(code, format)
    nav.popBackStack()
  }

  useEffect(() => {
    let stream: MediaStream | null = null
    let stopped = false
    let timer = 0
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // More pixels per module than the default, for small or distant codes.
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
      } catch {
        setDenied(true)
        return
      }
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return }
      setGranted(true)
      setDenied(false)
      const v = video.current!
      v.srcObject = stream
      await v.play().catch(() => {})
      const t = stream.getVideoTracks()[0]
      setTrack(t)
      const decode = await makeDecoder()
      const loop = async () => {
        if (stopped) return
        const r = await decode(v).catch(() => null)
        if (r && !stopped) void handle(r.text, r.format)
        timer = window.setTimeout(loop, 120)
      }
      void loop()
    })()
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [attempt])

  const hasTorch = !!track && !!(track.getCapabilities?.() as { torch?: boolean } | undefined)?.torch
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#000000', overflow: 'hidden' }}>
      {granted ? (
        <>
          <video ref={video} playsInline muted style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
          {/* Viewfinder */}
          <div style={{
            position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: '280px',
            height: inviteMode ? '280px' : '180px', border: '3px solid rgba(255,255,255,0.9)', borderRadius: '16px', boxSizing: 'border-box',
          }} />
        </>
      ) : (
        <>
          <video ref={video} playsInline muted style={{ display: 'none' }} />
          <div style={{ position: 'absolute', left: 0, right: 0, top: '50%', transform: 'translateY(-50%)', padding: '32px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div style={text(16, 400, '#FFFFFF', { textAlign: 'center' })}>
              {denied ? 'Camera permission is needed to scan barcodes' : 'Waiting for camera permission…'}
            </div>
            {denied && (
              <>
                <div style={{ height: '12px' }} />
                <TextButton color="#56B8AD" onClick={() => setAttempt((a) => a + 1)}>Try again</TextButton>
              </>
            )}
          </div>
        </>
      )}
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, paddingTop: 'env(safe-area-inset-top)' }}>
        <div style={{ height: '56px', display: 'flex', alignItems: 'center' }}>
          <IconButton icon="ArrowBack" label="Back" onClick={() => nav.popBackStack()} />
          <div style={text(20, 500, '#FFFFFF', { flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })}>
            {inviteMode ? 'Scan Invite' : linkToName != null ? `Scan a barcode for ${linkToName}` : 'Scan Barcode'}
          </div>
          {granted && hasTorch && (
            <IconButton icon={torch ? 'FlashlightOff' : 'FlashlightOn'} label="Torch" onClick={() => {
              const on = !torch
              setTorch(on)
              void track!.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })
            }} />
          )}
        </div>
      </div>
      <div style={text(14, 400, 'rgba(255,255,255,0.85)', {
        position: 'absolute', left: 0, right: 0, bottom: 'calc(32px + env(safe-area-inset-bottom))', textAlign: 'center',
      })}>
        {notInvite ? "That isn't a Spice invite" : inviteMode ? "Point the camera at the invite's QR code" : 'Point the camera at a barcode'}
      </div>
    </div>
  )
}
