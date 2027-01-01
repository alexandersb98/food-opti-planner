import { useId, useState, type FormEvent } from 'react'
import { api } from '../../../api/client'
import type { LabelTried } from '../../../api/types'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { Field } from '../../ui/field/Field'
import { percentText, scoreText } from './figures'
import { toUnnamed, type LabelDraft } from './labelDraft'
import { Part } from './LabelForm'

type TriedFood = LabelTried['foods'][number]
/** What a trial came to, and what was asked: the form may change after it. */
type Trial = { tried: LabelTried; asked: Asked; word: string }
type Asked = ReturnType<typeof toUnnamed>

/** What of a label Jev is asked, to compare: not its tags or cutoff. */
const wordingOf = ({ kind, question, options }: Asked) => JSON.stringify([kind, question, options.map(({ name, description }) => [name, description])])

/** Trying the label as the form stands, saved or not, on 20 foods: every
 * number Jev gives for them, of which nothing is stored. */
export function TryLabel({
  draft,
  check,
  off,
}: {
  draft: LabelDraft
  /** Marks what is wrong with the form, and says whether it can be asked. */
  check: () => boolean
  /** The server has no key for Jev. */
  off: boolean
}) {
  const t = useT()
  const noteId = useId()
  const [word, setWord] = useState('')
  const [trying, setTrying] = useState(false)
  const [trial, setTrial] = useState<Trial | null>(null)
  const [hasFailed, setFailed] = useState(false)

  async function tryIt(event: FormEvent) {
    event.preventDefault()
    if (off || trying || !check()) return
    setTrying(true)
    setTrial(null)
    setFailed(false)
    const sent = { label: toUnnamed(draft), word: word.trim() }
    try {
      const { data } = await api.POST('/api/labels/try', { body: sent })
      if (data) setTrial({ tried: data, asked: sent.label, word: sent.word })
      else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setTrying(false)
    }
  }

  const isOld = trial !== null && trial.tried.foods.length > 0 && wordingOf(trial.asked) !== wordingOf(toUnnamed(draft))

  function outcome({ tried: { foods, failed, stopped }, word }: Trial) {
    if (!stopped && foods.length + failed === 0) return word ? t('labels.try.noMatch', { word }) : t('labels.noFoods')
    return [
      ...(stopped ? [t(`labels.try.stopped.${stopped}`)] : []),
      ...(foods.length > 0 ? [t('labels.try.answered', foods.length)] : []),
      ...(failed > 0 ? [t('labels.skipped', failed)] : []),
    ].join(' ')
  }

  return (
    <Part title={t('labels.try.title')}>
      <form noValidate onSubmit={(event) => void tryIt(event)}>
        <p id={noteId} className="run-lead">
          {t(off ? 'labels.try.off' : 'labels.try.lead')}
        </p>
        <div className="labels-try">
          <Field label={t('labels.try.word')}>
            {(control) => <input {...control} name="word" autoComplete="off" value={word} onChange={(event) => setWord(event.target.value)} />}
          </Field>
          <Button type="submit" disabled={off} aria-disabled={trying || undefined} aria-describedby={noteId}>
            {t(trying ? 'labels.try.trying' : 'labels.try.start')}
          </Button>
        </div>
      </form>
      <div role="status">
        {trying ? <span className="visually-hidden">{t('labels.try.trying')}</span> : null}
        {trial ? (
          <p className="run-outcome labels-tried-outcome" data-problem={trial.tried.stopped ? true : undefined}>
            {outcome(trial)}
          </p>
        ) : null}
        {isOld ? <p className="labels-note labels-tried-old">{t('labels.try.changed')}</p> : null}
      </div>
      {hasFailed ? (
        <p className="field-error" role="alert">
          {t('labels.try.failed')}
        </p>
      ) : null}
      {trial && trial.tried.foods.length > 0 ? (
        <ul className="labels-tried" aria-label={t('labels.try.title')}>
          {trial.tried.foods.map((food, i) => (
            <li key={i} className="labels-tried-food">
              <Answer food={food} asked={trial.asked} />
            </li>
          ))}
        </ul>
      ) : null}
    </Part>
  )
}

/** A food with its numbers: first the one that says most, then the others. */
function Answer({ food, asked }: { food: TriedFood; asked: Asked }) {
  const t = useT()
  const { probabilities, score, confidence } = food
  const names = asked.options.map((option) => option.name)
  const sure = confidence === null ? null : t('labels.try.confidence', { percent: percentText(confidence) })
  // Yes/no has the one number, of yes; No is the rest of it.
  const top = asked.kind === 'yes_no' ? 1 : probabilities.indexOf(Math.max(...probabilities))
  return (
    <>
      <div className="labels-tried-name">
        <p>{food.name}</p>
        {food.groups.length > 0 ? <p className="labels-tried-groups">{food.groups.join(', ')}</p> : null}
      </div>
      <p className="labels-tried-top">
        <b className="num">{score === null ? percentText(probabilities[top] ?? 0) : scoreText(score)}</b>{' '}
        <span>{score === null ? names[top] : t('labels.try.score', { max: names.length - 1 })}</span>
      </p>
      {asked.kind === 'choice' ? (
        <ul className="labels-tried-rest">
          {probabilities.map((p, i) =>
            i === top ? null : (
              <li key={i}>
                {names[i]} <b className="num">{percentText(p)}</b>
              </li>
            ),
          )}
          {sure ? <li>{sure}</li> : null}
        </ul>
      ) : null}
      {asked.kind === 'score' ? (
        <div className="labels-tried-rest">
          <dl className="labels-tried-levels">
            {probabilities.map((p, i) => (
              <div key={i}>
                <dt title={names[i]}>
                  <span className="visually-hidden">{t('labels.options.levelN', { n: i })}</span>
                  <span aria-hidden="true">{i}</span>
                </dt>
                <dd className="num">{percentText(p)}</dd>
              </div>
            ))}
          </dl>
          {sure ? <p>{sure}</p> : null}
        </div>
      ) : null}
    </>
  )
}
