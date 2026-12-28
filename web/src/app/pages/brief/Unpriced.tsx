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

/**
 * With a goal on the price, a note naming the ingredients without one in the
 * recipes the plan could use, each a link to its page. Only a note: nothing
 * waits for it, and it stays away when it can't be had. Asked every time the
 * review opens, so an ingredient just given a price is gone from it, and
 * after the setup's changes are saved, as the server reads its own setup.
 * Its sentence is announced: the live region is there, empty, before it.
 */
export function Unpriced() {
  const t = useT()
  const { data } = useLoad<UnpricedAnswer | null>(async (signal) => {
    await planSetup.settled()
    return api.GET('/api/plan/unpriced', { signal })
  })
  const sorted = sortByName(data?.ingredients ?? [])
  const shown = data && sorted.length > 0
  const rest = sorted.slice(SHOWN)
  return (
    <div className={shown ? 'plan-unpriced' : undefined}>
      <p className="plan-unpriced-text" role="status">
        {shown ? t('brief.unpriced.text', { attribute: data.attribute }, sorted.length) : null}
      </p>
      {shown ? <Names of={sorted.slice(0, SHOWN)} /> : null}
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
