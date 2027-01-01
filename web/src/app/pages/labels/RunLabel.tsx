import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client'
import type { Label } from '../../../api/types'
import { figureText } from '../../../goals'
import type { Translate } from '../../../translator'
import { useLoad } from '../../hooks/useLoad'
import { useT } from '../../i18n/i18n'
import { labelRun, startLabelRun, stopLabelRun, type LabelRunEnd, type LabelRunState } from '../../stores/labelRun'
import { Button } from '../../ui/button/Button'
import { useConfirm } from '../../ui/confirm/Confirm'
import '../products/run.css'

/** Ends that are nothing gone wrong. */
const PLAIN: readonly (LabelRunEnd | null)[] = [null, 'finished', 'stopped', 'already_running']

/**
 * Running a saved label: how many foods are due, with Run and Run all again;
 * during a run how far it has come, with Stop; and how the last one ended.
 * Laid out as a run on the Products page. The focus stays here when the button
 * that had it goes.
 */
export function RunLabel({
  label,
  unsaved,
  off,
}: {
  label: Label
  /** The form has edits that a run wouldn't know of. */
  unsaved: boolean
  /** The server has no key for Jev. */
  off: boolean
}) {
  const t = useT()
  const run = useSyncExternalStore(labelRun.subscribe, labelRun.getSnapshot)
  const [confirm, confirmSheet] = useConfirm()
  const leadId = useId()
  const place = useRef<HTMLDivElement>(null)
  const hadFocus = useRef(false)
  const confirmed = useRef(false)
  const isMine = run.labelId === label.id
  const isActive = isMine && run.phase !== 'idle'
  const other = !isMine && run.phase !== 'idle' ? run.labelId : null

  useEffect(() => {
    const focused = document.activeElement
    // After the question the focus goes back to its button, which is gone.
    if (confirmed.current || (hadFocus.current && (!focused || focused === document.body))) place.current?.focus({ preventScroll: true })
    confirmed.current = false
  }, [isActive])

  async function runAgain() {
    const n = figureText(String(label.food_count))
    const ok = await confirm({
      title: t('labels.run.again'),
      message: <p>{t('labels.run.askAgain', { n }, label.food_count)}</p>,
      confirmLabel: t('labels.run.askYes'),
    })
    if (!ok) return
    confirmed.current = true
    void startLabelRun(label.id, { again: true })
  }

  const unanswered = label.food_count - label.answered - label.outdated
  const isBlocked = off || unsaved || other !== null
  return (
    <>
      {confirmSheet}
      <div
        ref={place}
        className="run labels-run"
        role="group"
        aria-label={t('labels.run.title')}
        tabIndex={-1}
        onFocus={() => (hadFocus.current = true)}
        onBlur={() => (hadFocus.current = false)}
      >
        {isActive ? <Progress run={run} foods={label.food_count} /> : null}
        <div role="status">
          {isActive ? (
            <Said run={run} foods={label.food_count} />
          ) : isMine && run.end ? (
            <p className="run-outcome" data-problem={!PLAIN.includes(run.end) || undefined}>
              {outcomeText(t, run, label)}
            </p>
          ) : null}
        </div>
        {isActive || label.food_count === 0 ? null : (
          <>
            <p id={leadId} className="run-lead">
              {off ? (
                t('labels.run.off')
              ) : other !== null ? (
                <OtherRun labelId={other} />
              ) : unsaved ? (
                t('labels.run.saveFirst')
              ) : unanswered > 0 ? (
                t('labels.run.unanswered', { n: figureText(String(unanswered)) }, unanswered)
              ) : label.due === 0 ? (
                t('labels.run.allAnswered')
              ) : (
                t('labels.run.onlyOutdated')
              )}
            </p>
            <div className="labels-run-buttons">
              {label.due > 0 ? (
                <Button variant="primary" disabled={isBlocked} aria-describedby={leadId} onClick={() => void startLabelRun(label.id, { again: false })}>
                  {t('labels.run.start', { n: figureText(String(label.due)) }, label.due)}
                </Button>
              ) : null}
              {/* with no up-to-date answer Run asks about all of them too */}
              {label.answered > 0 ? (
                <Button variant="text" disabled={isBlocked} aria-describedby={leadId} onClick={() => void runAgain()}>
                  {t('labels.run.again')}
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </>
  )
}

/** Which label is being run, when it is another one. */
function OtherRun({ labelId }: { labelId: number }) {
  const t = useT()
  const other = useLoad((signal) => api.GET('/api/labels/{label_id}', { params: { path: { label_id: labelId } }, signal }), labelId)
  return (
    <>
      {t('labels.run.other')} <Link to={`/settings/labels/${labelId}`}>{other.data?.name ?? t('labels.run.otherLink')}</Link>
    </>
  )
}

/** The foods answered, of the source's `foods`. When the label is reworded
 * during its run, those answered before are asked again, and the run has
 * counted them twice. */
const answeredOf = ({ done, failed, remaining }: LabelRunState, foods: number) => Math.max(0, Math.min(done, foods - failed - (remaining ?? 0)))

const takenOf = (run: LabelRunState, foods: number) => answeredOf(run, foods) + run.failed

function progressText(t: Translate, run: LabelRunState, foods: number) {
  if (run.remaining === null) return t('labels.run.starting')
  const taken = takenOf(run, foods)
  return t('labels.run.progress', { done: figureText(String(taken)), total: figureText(String(taken + run.remaining)) })
}

function Progress({ run, foods }: { run: LabelRunState; foods: number }) {
  const t = useT()
  const isStopping = run.phase === 'stopping'
  const taken = takenOf(run, foods)
  const total = run.remaining === null ? null : taken + run.remaining
  const count = progressText(t, run, foods)
  return (
    <>
      <div className="run-line">
        <p className="run-count">{count}</p>
        <Button variant="text" aria-disabled={isStopping || undefined} onClick={isStopping ? undefined : stopLabelRun}>
          {t(isStopping ? 'labels.run.stopping' : 'labels.run.stop')}
        </Button>
      </div>
      <div
        className="run-ruler"
        role="progressbar"
        aria-label={t('labels.run.title')}
        aria-valuemin={0}
        aria-valuemax={total ?? undefined}
        aria-valuenow={total === null ? undefined : taken}
        aria-valuetext={count}
        style={{ '--share': total ? taken / total : 0 } as CSSProperties}
      >
        <i />
        <span>
          <b />
        </span>
      </div>
      <p className="run-note">{t(isStopping ? 'labels.run.stoppingNote' : 'labels.run.leave')}</p>
    </>
  )
}

/** The progress for those who listen instead of look: at the first answer and
 * at each quarter after it, so a long run doesn't talk all the time. */
function Said({ run, foods }: { run: LabelRunState; foods: number }) {
  const t = useT()
  const [said, setSaid] = useState({ quarter: -1, run })
  const taken = takenOf(run, foods)
  const total = taken + (run.remaining ?? 0)
  const quarter = run.remaining === null ? -1 : total === 0 ? 4 : Math.floor((4 * taken) / total)
  if (quarter > said.quarter) setSaid({ quarter, run })
  return <span className="visually-hidden">{progressText(t, said.run, foods)}</span>
}

/** How the label's last run ended: why it stopped, what it came to, and how
 * many foods remain. */
function outcomeText(t: Translate, run: LabelRunState, label: Label): string {
  const { end, again, done, failed, remaining } = run
  if (end === 'label_gone') return t('labels.gone')
  const counted = (key: string, n: number) => (n > 0 ? [t(key, { n: figureText(String(n)) }, n)] : [])
  if (end === 'finished' && done + failed === 0) return t('labels.run.nothing')
  function notAgain() {
    if (remaining !== null) return counted('labels.run.remainingAgain', remaining)
    // What a lost call came to isn't known.
    return end === 'lost' ? [] : [t('labels.run.noneAgain')]
  }
  // What remains is counted on the label as it is now: an edit after the run
  // can make more foods due. The skipped ones are due too.
  return [
    ...(end === 'finished' ? [] : [t(`labels.run.end.${end!}`)]),
    ...counted('labels.run.answered', answeredOf(run, label.food_count)),
    ...counted('labels.skipped', failed),
    ...(end === 'finished' ? [] : again ? notAgain() : counted('labels.run.remaining', label.due - failed)),
  ].join(' ')
}
