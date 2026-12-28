import { defaultProduct } from '../../../products'
import type { Translate } from '../../../translator'
import type { Answer, Food } from '../../stores/reviewAnswers'
import { suggestions } from './reviewRows'

/** An answer in words. `food` is what the row shows, `now` the ingredient
 * after the answer. */
export function answerText(t: Translate, answer: Answer, food: Food, now: Food): string {
  const current = defaultProduct(now)
  switch (answer.kind) {
    case 'unsure':
      return t(answer.moved ? 'review.answered.moved' : 'review.answered.unsure')
    case 'settled':
      return current ? t('review.answered.settled', { current: current.name }) : t('review.answered.noDefault', { product: acceptedName(now) })
    case 'accepted': {
      const { store_id, name } = answer.product
      if (current && current.store_id !== store_id) return t('review.answered.acceptedNotDefault', { current: current.name })
      if (!current) return t('review.answered.noDefault', { product: name })
      const isInSight = suggestions(food).some((p) => p.store_id === store_id)
      return isInSight ? t('review.answered.accepted') : t('review.answered.acceptedName', { product: name })
    }
    default:
      return t(`review.answered.${answer.kind}`)
  }
}

/** Whether accepted products are there and the default is none of them, or one
 * that is no longer sold: that can only be put right on the ingredient's page. */
export function needsDefault(answer: Answer, now: Food) {
  if (answer.kind !== 'settled' && answer.kind !== 'accepted') return false
  const current = defaultProduct(now)
  return current ? current.removed_at !== null : acceptedName(now) !== ''
}

const acceptedName = (now: Food) => now.products.find((p) => p.status === 'accepted')?.name ?? ''
