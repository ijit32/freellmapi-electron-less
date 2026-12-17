import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, ArrowUpRight, CheckCircle2, CircleArrowUp, Info, Loader2, X } from 'lucide-react'
import { Dialog, DialogClose, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { CopyButton } from '@/components/copy-button'
import { UPDATE_CHECK_CHANGED_EVENT } from '@/components/update-reminder'
import { apiFetch } from '@/lib/api'
import { RELEASES_URL } from '@/lib/updates'
import { useI18n } from '@/i18n'

type Installation = 'source' | 'unknown'

interface CheckResult {
  status: 'current' | 'available' | 'ahead' | 'diverged' | 'unknown' | 'unsupported' | 'disabled'
  installation: Installation
  localSha: string | null
  version: string | null
  selfUpdate?: boolean
}

const SOURCE_COMMAND = 'git fetch https://github.com/tashfeenahmed/freellmapi.git main && git merge --ff-only FETCH_HEAD && npm ci && npm run build'

/**
 * The one place updates live: opened from the ⋯ menu or the update pill.
 * Shows the running version, one status line and at most one action.
 */
export function UpdatesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Focus starts on the popup, not the dismiss button; the content moves it
          to the main action once the check has an answer. */}
      <DialogPopup
        maxWidth="max-w-md"
        className="p-0"
        initialFocus={() => document.querySelector<HTMLElement>('[data-slot="dialog-popup"]')}
      >
        {/* Mounted only while open, so every opening starts a fresh check. */}
        {open && <UpdatesContent />}
      </DialogPopup>
    </Dialog>
  )
}

function UpdatesContent() {
  const { t } = useI18n()
  const [result, setResult] = useState<CheckResult | null>(null)
  const [checking, setChecking] = useState(true)
  const [failed, setFailed] = useState(false)
  const [autoCheck, setAutoCheck] = useState<boolean | null>(null)
  // Asked separately from the check, so the version still shows when it fails.
  const [serverVersion, setServerVersion] = useState<string | null>(null)

  const [attempt, setAttempt] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)

  // The answer arrives after the dialog opens. If the person has not moved
  // focus yet, put it on the main action so Enter does the obvious thing.
  useEffect(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement && active.dataset.slot !== 'dialog-popup') return
    bodyRef.current?.querySelector<HTMLElement>('[data-updates-action] :is(a[href], button:not([disabled]))')?.focus()
  })

  // Runs on open and on every retry; state is only set once answers are back.
  useEffect(() => {
    let cancelled = false
    async function check() {
      try {
        const url = attempt > 0 ? '/api/update/check?force=1' : '/api/update/check'
        const response = await apiFetch<CheckResult>(url)
        if (!cancelled) setResult(response)
      } catch {
        if (!cancelled) setFailed(true)
      } finally {
        if (!cancelled) setChecking(false)
      }
    }
    void check()
    return () => { cancelled = true }
  }, [attempt])

  useEffect(() => {
    let cancelled = false
    apiFetch<{ enabled: boolean }>('/api/settings/update-check')
      .then(r => { if (!cancelled) setAutoCheck(r.enabled) })
      .catch(() => { /* leave the switch out rather than claim a state */ })
    apiFetch<{ version: string | null }>('/api/settings/version')
      .then(r => { if (!cancelled) setServerVersion(r.version ?? null) })
      .catch(() => { /* the subtitle falls back to the bare name */ })
    return () => { cancelled = true }
  }, [])

  function retry() {
    setChecking(true)
    setFailed(false)
    setAttempt(n => n + 1)
  }

  async function toggleAutoCheck(enabled: boolean) {
    const previous = autoCheck
    setAutoCheck(enabled)
    try {
      const r = await apiFetch<{ enabled: boolean }>('/api/settings/update-check', {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      })
      setAutoCheck(r.enabled)
      window.dispatchEvent(new Event(UPDATE_CHECK_CHANGED_EVENT))
    } catch {
      setAutoCheck(previous)
    }
  }

  // The server setting wins over the switch, so the switch cannot change anything.
  const checksOff = result?.status === 'disabled'
  const version = result?.version ?? serverVersion
  const subtitle = version ? `FreeLLMAPI v${version}` : result?.localSha ? `FreeLLMAPI ${result.localSha}` : 'FreeLLMAPI'
  const releaseNotes = (
    <a href={RELEASES_URL} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
      {t('updates.releaseNotes')}
      <ArrowUpRight className="size-3" aria-hidden />
    </a>
  )
  // A failed check or install can always fall back to the installer on the
  // releases page, so an updater that cannot fix itself is not a dead end.
  const manualDownload = (
    <a href={RELEASES_URL} target="_blank" rel="noreferrer noopener" className="mt-1.5 inline-flex items-center gap-0.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
      {t('settings.downloadUpdate')}
      <ArrowUpRight className="size-3" aria-hidden />
    </a>
  )
  const retryButton = (
    <Button size="sm" variant="outline" onClick={retry}>{t('updates.tryAgain')}</Button>
  )

  function body(): ReactNode {
    if (failed) {
      return (
        <Status icon="error" title={t('settings.checkFailed')} detail={t('updates.offline')} action={retryButton}>
          {manualDownload}
        </Status>
      )
    }

    if (checking && !result) return <Status icon="busy" title={t('keys.checking')} />
    if (!result) return <Status icon="busy" title={t('keys.checking')} />

    switch (result.status) {
      case 'current':
        return <Status icon="ok" title={t('settings.upToDate')} />
      case 'available':
        if (result.installation === 'source') {
          const command = SOURCE_COMMAND
          return (
            <Status icon="new" title={t('settings.updateAvailable')} detail={releaseNotes}>
              <div className="mt-3 flex items-start gap-2 rounded-lg bg-muted/60 py-1.5 ps-3 pe-1.5">
                <code className="min-w-0 flex-1 break-all py-1 font-mono text-[11px] text-muted-foreground">{command}</code>
                <CopyButton text={command} className="size-7 shrink-0" label={t('common.copy')} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{t('settings.restartAfterUpdate')}</p>
            </Status>
          )
        }
        return (
          <Status
            icon="new"
            title={t('settings.updateAvailable')}
            action={(
              <a href={RELEASES_URL} target="_blank" rel="noreferrer noopener" className={buttonVariants({ size: 'sm' })}>
                {t('updates.releaseNotes')}
                <ArrowUpRight aria-hidden />
              </a>
            )}
          />
        )
      case 'ahead':
        return <Status icon="info" title={t('settings.buildAhead')} />
      case 'diverged':
        return <Status icon="info" title={t('settings.buildDiverged')} />
      case 'unknown':
        if (result.installation !== 'source') {
          if (checking) return <Status icon="busy" title={t('keys.checking')} />
          return <Status icon="info" title={t('settings.checkFailed')} detail={releaseNotes} action={retryButton} />
        }
        return <Status icon="info" title={t('settings.buildUnknown')} detail={releaseNotes} />
      case 'disabled':
        // FREELLMAPI_UPDATE_CHECK=off: the server will not ask GitHub, so
        // there is no answer to give. Say why, not "not a git install".
        return (
          <Status icon="info" title={t('updates.checksOffTitle')} detail={t('updates.checksOffDetail')}>
            <div className="mt-1.5">{releaseNotes}</div>
          </Status>
        )
      default:
        return <Status icon="info" title={t('settings.notGitInstall')} detail={releaseNotes} />
    }
  }

  return (
    <>
        <div className="flex items-start justify-between gap-4 px-5 pt-5">
          <div className="min-w-0">
            <DialogTitle>{t('settings.updatesTitle')}</DialogTitle>
            <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{subtitle}</p>
          </div>
          <DialogClose
            aria-label={t('common.dismiss')}
            className="-me-1 rounded-lg p-1 text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <X className="size-4" />
          </DialogClose>
        </div>
        <div ref={bodyRef} aria-live="polite" className="px-5 pt-4 pb-5">{body()}</div>
        {autoCheck !== null && (
          <label className={`flex items-center justify-between gap-4 border-t px-5 py-3.5 text-sm ${checksOff ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
            <span className="min-w-0">
              <span className="block text-muted-foreground">{t('settings.autoUpdateCheck')}</span>
              {checksOff && <span id="auto-check-off" className="mt-0.5 block text-xs text-muted-foreground/80">{t('updates.checksOffSwitch')}</span>}
            </span>
            <Switch
              aria-label={t('settings.autoUpdateCheck')}
              aria-describedby={checksOff ? 'auto-check-off' : undefined}
              checked={checksOff ? false : autoCheck}
              disabled={checksOff}
              onCheckedChange={checked => void toggleAutoCheck(checked)}
            />
          </label>
        )}
    </>
  )
}

const ICONS = {
  busy: <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />,
  ok: <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />,
  new: <CircleArrowUp className="size-4 text-foreground" aria-hidden />,
  info: <Info className="size-4 text-muted-foreground" aria-hidden />,
  error: <AlertCircle className="size-4 text-destructive" aria-hidden />,
}

function Status({
  icon,
  title,
  detail,
  action,
  stacked = false,
  children,
}: {
  icon: keyof typeof ICONS
  title: string
  /** Put the action under the text. For a title or detail too long to share a row. */
  stacked?: boolean
  detail?: ReactNode
  action?: ReactNode
  children?: ReactNode
}) {
  return (
    <div>
      <div className="flex items-center gap-3">
        {/* Icon and text are one group, so the icon stays on the title's first
            line (h-5 is its line height) however tall the action is. */}
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="flex h-5 w-4 shrink-0 items-center">{ICONS[icon]}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-balance">{title}</p>
            {detail && (
              <div className="mt-0.5 break-words text-xs text-pretty text-muted-foreground [overflow-wrap:anywhere]">{detail}</div>
            )}
          </div>
        </div>
        {action && !stacked && <div data-updates-action className="shrink-0">{action}</div>}
      </div>
      {action && stacked && <div data-updates-action className="mt-3 ps-7">{action}</div>}
      {children && <div className="ps-7">{children}</div>}
    </div>
  )
}
