import { render } from 'preact'
import './ui/global.css'
import { createApp } from './app'
import { App } from './ui/App'
import { Invite } from './sync/invite'
import { startUpdates } from './update'
import { askToKeepStorage } from './data/storageKeep'

async function start() {
  const app = await createApp()
  // Ask the browser not to clear Spice's data when space runs low; again once signed in (it may say yes by then).
  void askToKeepStorage()
  app.settings.syncConfig.subscribe((c) => { if (c != null) void askToKeepStorage() })
  // An invite in the address (?server=…&code=…[&group=1], or a whole spice://join link in ?join=…) is the web's
  // version of tapping an invite link: confirm it in Settings → Sync.
  const q = new URLSearchParams(location.search)
  const joinLink = q.get('join') ?? (q.get('server') && q.get('code') ? `spice://join?${q.toString()}` : null)
  const inv = joinLink ? Invite.parse(joinLink) : null
  if (inv) app.sync.pendingInvite.set(inv)
  if (joinLink) history.replaceState(null, '', location.pathname)
  render(<App app={app} />, document.getElementById('app')!)
  ;(window as unknown as { __spiceStarted: boolean }).__spiceStarted = true
  sessionStorage.removeItem('spiceBootRetries')
}

void start()

startUpdates()
