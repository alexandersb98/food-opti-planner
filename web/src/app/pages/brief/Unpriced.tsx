import { Link } from 'react-router'
import { api } from '../../../api/client'
import type { Unpriced as UnpricedAnswer } from '../../../api/types'
import { sortByName } from '../../../lists'
import { useLoad } from '../../hooks/useLoad'
import { useT } from '../../i18n/i18n'
import * as planSetup from '../../stores/planSetup'
import { Disclosure } from '../../ui/disclosure/Disclosure'
import './unpriced.css'

/** How many ingredients the note names before "and 12 more". */
const SHOWN = 5

const TEXT_ID = 'plan-unpriced-text'

/**
 * With a goal on the price, a note naming the ingredients without one in the
 * recipes the plan could use, each a link to its page. Only a note: nothing
 * waits for it, and it stays away when it can't be had. Asked every time the
 * review opens, so an ingredient just given a price is gone from it, and
 * after the setup's changes are saved, as the server reads its own setup.
 */
export function Unpriced() {
  const t = useT()
  const { data } = useLoad<UnpricedAnswer | null>(async (signal) => {
    await planSetup.settled()
    return api.GET('/api/plan/unpriced', { signal })
  })
  if (!data || data.ingredients.length === 0) return null
  const { attribute, ingredients } = data
  const sorted = sortByName(ingredients)
  const rest = sorted.slice(SHOWN)
  return (
    <div className="plan-unpriced" role="note" aria-labelledby={TEXT_ID}>
      <p id={TEXT_ID} className="plan-unpriced-text">
        {t('brief.unpriced.text', { attribute }, ingredients.length)}
      </p>
      <Names of={sorted.slice(0, SHOWN)} />
      {rest.length ? (
        <Disclosure className="plan-unpriced-rest" summary={t('brief.unpriced.more', rest.length)}>
          <Names of={rest} />
        </Disclosure>
      ) : null}
    </div>
  )
}

function Names({ of }: { of: UnpricedAnswer['ingredients'] }) {
  return (
    <ul className="plan-unpriced-names">
      {of.map(({ id, name }) => (
        <li key={id}>
          <Link to={`/ingredients/${id}`}>{name}</Link>
        </li>
      ))}
    </ul>
  )
}
