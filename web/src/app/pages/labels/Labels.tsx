import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client'
import type { Label } from '../../../api/types'
import { figureText } from '../../../goals'
import type { Translate } from '../../../translator'
import { useLoad } from '../../hooks/useLoad'
import { useT } from '../../i18n/i18n'
import { useRunningHead } from '../../shell/runningHead'
import { labelRun } from '../../stores/labelRun'
import { buttonClass } from '../../ui/button/Button'
import { LoadState } from '../../ui/loadState/LoadState'
import './labels.css'

/** "2 592 of 2 606 answered", or that there is no food to answer for. */
export function answeredText(t: Translate, label: Label) {
  if (label.food_count === 0) return t('labels.noFoods')
  return t('labels.answered', { answered: figureText(String(label.answered)), foods: figureText(String(label.food_count)) })
}

function caption(t: Translate, label: Label) {
  const outdated = label.outdated > 0 ? [t('labels.outdated', { n: figureText(String(label.outdated)) }, label.outdated)] : []
  return [t(`labels.kind.${label.kind}`), answeredText(t, label), ...outdated].join(' · ')
}

/** The labels (`/settings/labels`, a lazy route): what one is, and each with
 * its kind and how many foods are answered, opening its page. */
export function Labels() {
  const t = useT()
  const labels = useLoad((signal) => api.GET('/api/labels', { signal }))
  useRunningHead(t('labels.title'))

  // A run goes on behind this page, which then shows its new numbers.
  const { done, end } = useSyncExternalStore(labelRun.subscribe, labelRun.getSnapshot)
  const { reload } = labels
  const shown = useRef({ done, end })
  useEffect(() => {
    if (shown.current.done === done && shown.current.end === end) return
    shown.current = { done, end }
    reload()
  }, [done, end, reload])

  return (
    <article className="labels">
      <Link className={buttonClass({ variant: 'text-plain' }, 'labels-back')} to="/settings">
        {t('labels.backToSettings')}
      </Link>
      <div className="cover labels-cover">
        <p className="kicker">{t('labels.kicker')}</p>
        <h1 className="cover-title display labels-title">{t('labels.title')}</h1>
        <p className="standfirst">{t('labels.lead')}</p>
      </div>
      {!labels.data ? (
        <LoadState of={labels} message={t('labels.loadFailed')} />
      ) : (
        <>
          {labels.data.length === 0 ? (
            <p className="labels-none">{t('labels.empty')}</p>
          ) : (
            <ul className="labels-list">
              {labels.data.map((label) => (
                <li key={label.id}>
                  <Link className="labels-entry" to={`/settings/labels/${label.id}`}>
                    <span className="labels-entry-text">
                      <span className="labels-entry-name">{label.name}</span>
                      <span className="labels-entry-meta">{caption(t, label)}</span>
                    </span>
                    <span className="labels-entry-chev" aria-hidden="true">
                      ›
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link className={buttonClass({}, 'labels-new')} to="/settings/labels/new">
            {t('labels.new')}
          </Link>
        </>
      )}
    </article>
  )
}
