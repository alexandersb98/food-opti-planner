import { Link } from 'react-router'
import type { TodayPlan } from '../../../api/types'
import { portionAmount, portionFigure } from '../../../portions'
import { useT } from '../../i18n/i18n'

/**
 * Today's meals from the plan used for today, set like a day of The Menu:
 * each meal's name, then its dish and portion. A meal opens that plan at
 * today with the meal open; a skipped one opens it at today.
 */
export function TodayMeals({ today }: { today: TodayPlan }) {
  const t = useT()
  return (
    <ul className="today-meals" aria-label={t('today.meals')}>
      {today.meals.map((meal, index) => {
        const search = meal.planned ? `?day=${today.day}&meal=${index}` : `?day=${today.day}`
        const portion = portionAmount(meal.portion ?? '1')
        return (
          <li key={index}>
            <Link className="today-meal" to={`/plans/${today.id}${search}`}>
              <span className="today-name">
                {meal.name}
                <span className="visually-hidden">: </span>
              </span>
              {meal.planned ? (
                <span className="today-dish">
                  <span className="today-recipe">{meal.recipe}</span>
                  {portion === 1 ? null : (
                    <>
                      <span className="today-portion" aria-hidden="true">
                        × {portionFigure(portion)}
                      </span>
                      <span className="visually-hidden">, {t('today.portions', { n: portion }, portion)}</span>
                    </>
                  )}
                </span>
              ) : (
                <span className="today-skipped">{t('today.skipped')}</span>
              )}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
