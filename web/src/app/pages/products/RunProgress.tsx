import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useT } from '../../i18n/i18n'
import { milestone, secondsLeft, type RunAnswer, type RunState } from '../../stores/productRun'
import { Button } from '../../ui/button/Button'
import './run.css'

/** ms after which a call says that the store can be slow. It asks for ten
 * products at a second or more each, and the AI twice. */
const SLOW = 45_000

/** What a run says of itself while it goes on. */
export interface RunWords {
  /** Before the first answer. */
  starting: string
  progress: (so: { done: number; total: number }) => string
  /** What to expect, until there is a time left to give. */
  first: string
  /** When a call takes long. */
  slow: string
  /** What the user can do meanwhile, and what closing the tab does. */
  leave: string
  /** After Stop, what becomes of the call on its way. */
  stopping: string
}

/**
 * The place of a run on the Products page: what starts it (`children`), or
 * how far it has come with a Stop, and how it ended (`outcome`). The focus
 * stays in it when the button that had it goes. It is told to screen readers
 * now and then, and its end at once.
 */
export function RunPlace({
  name,
  words,
  run,
  onStop,
  outcome,
  problem,
  children,
}: {
  /** What the run is called, as on its button. */
  name: string
  words: RunWords
  run: RunState<RunAnswer>
  onStop: () => void
  /** How the last run ended, in words; null when there is nothing to say. */
  outcome: string | null
  /** Whether the end is something that went wrong. */
  problem: boolean
  children: ReactNode
}) {
  const active = run.phase !== 'idle'
  const place = useRef<HTMLDivElement>(null)
  const hadFocus = useRef(false)
  useLayoutEffect(() => {
    const focused = document.activeElement
    if (hadFocus.current && (!focused || focused === document.body)) place.current?.focus({ preventScroll: true })
  }, [active])

  const said = milestone(run.answers, run.before.reduce((sum, answer) => sum + answer.done, 0))
  return (
    <div
      ref={place}
      className="run"
      role="group"
      aria-label={name}
      tabIndex={-1}
      onFocus={() => (hadFocus.current = true)}
      onBlur={() => (hadFocus.current = false)}
    >
      {active ? <Progress name={name} words={words} run={run} onStop={onStop} /> : null}
      <div role="status">
        {active ? (
          <span className="visually-hidden">{said ? words.progress(said) : words.starting}</span>
        ) : outcome ? (
          <p className="run-outcome" data-problem={problem || undefined}>
            {outcome}
          </p>
        ) : null}
      </div>
      {active ? null : children}
    </div>
  )
}

function Progress({ name, words, run, onStop }: { name: string; words: RunWords; run: RunState<RunAnswer>; onStop: () => void }) {
  const t = useT()
  const { phase, done, failed, remaining } = run
  const taken = done + failed.length
  const total = remaining === null ? null : taken + remaining
  const slow = useSlow(`${phase} ${run.answers.length}`)
  const left = secondsLeft(run)
  const count =
    phase === 'waiting' ? t('review.run.waiting') : total === null ? words.starting : words.progress({ done, total })

  function note() {
    if (phase === 'stopping') return words.stopping
    const pace = slow && phase === 'running' ? words.slow : left === null ? words.first : leftText(left)
    return `${pace} ${words.leave}`
  }
  function leftText(seconds: number) {
    const minutes = Math.ceil(seconds / 60)
    return minutes <= 1 ? t('review.run.leftLittle') : t('review.run.left', { n: minutes })
  }

  return (
    <>
      <div className="run-line">
        <p className="run-count">{count}</p>
        <Button variant="text" aria-disabled={phase === 'stopping' || undefined} onClick={phase === 'stopping' ? undefined : onStop}>
          {t(phase === 'stopping' ? 'review.run.stopping' : 'review.run.stop')}
        </Button>
      </div>
      <div
        className="run-ruler"
        role="progressbar"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={total ?? undefined}
        aria-valuenow={total === null ? undefined : taken}
        aria-valuetext={count}
        data-waiting={phase === 'waiting' || undefined}
        style={{ '--share': total ? taken / total : 0 } as CSSProperties}
      >
        <i />
        <span>
          <b />
        </span>
      </div>
      <p className="run-note">{note()}</p>
    </>
  )
}

/** Whether what `key` names has gone on for long. */
function useSlow(key: string) {
  const [slow, setSlow] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(key), SLOW)
    return () => clearTimeout(timer)
  }, [key])
  return slow === key
}
