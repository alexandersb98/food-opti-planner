import { memo, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import { Link } from 'react-router'
import type { IngredientProduct } from '../../../api/types'
import { defaultProduct } from '../../../products'
import { useT } from '../../i18n/i18n'
import * as answers from '../../stores/reviewAnswers'
import type { Writing } from '../../stores/reviewAnswers'
import { Button } from '../../ui/button/Button'
import { AcceptSheet, useAcceptQuestions, type AcceptAnswers, type Candidate } from '../ingredient/AcceptProduct'
import { FindProductSheet } from '../ingredient/FindProductSheet'
import { answerText, lacksDefault } from './answerText'
import { suggestions, type ReviewRow } from './reviewRows'
import { entry, isIn, moveFocus, nextOpen, reveal, rowId, usesKeyboard } from './rowFocus'
import { Conversion, NoLongerSold, Options } from './RowOptions'
import { acceptWrite, canUndo, noneWrite, noProductWrite, undoWrite } from './rowWrites'

type Opened = { sheet: 'find' } | { sheet: 'accept'; product: IngredientProduct }

/**
 * One ingredient: its suggestions with the best one chosen, and the ways to
 * answer. An answer shows at once and the focus goes on to the next
 * ingredient, while the server is still storing it (`writing`); a refusal
 * opens the ingredient again with what was wrong. The row stays where it is
 * with its height, saying what was answered, and Undo takes that back.
 */
export const Row = memo(function Row({
  row,
  writing,
  storeOff,
  fallback,
}: {
  row: ReviewRow
  /** The change of it that is on its way. */
  writing: Writing | undefined
  storeOff: boolean
  /** Takes the focus when no ingredient of the section is left to answer. */
  fallback: () => HTMLElement | null
}) {
  const t = useT()
  const rowRef = useRef<HTMLLIElement>(null)
  const nameId = useId()
  const [chosenId, setChosenId] = useState<number | null>(null)
  // The products whose suggested conversion the user doesn't agree to.
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set())
  // The last sheet opened stays drawn, closed, while it slides away.
  // `tried`: something was accepted from it, so a failure is about that.
  const [sheet, setSheet] = useState<{ opened: Opened; open: boolean; count: number; tried: boolean } | null>(null)

  const { id, section, answer } = row
  // The answer being given, unless the change takes one back.
  const pending = writing?.write.meant ?? null
  const food = pending && writing ? writing.write.food : row.food
  const isOpen = answer === null && !writing
  const options = suggestions(food)
  const current = defaultProduct(food)
  // What the row last knew is then out of date.
  const isMoved = answer?.kind === 'unsure' && answer.moved === true
  const chosen = options.find((product) => product.product_id === chosenId) ?? options[0]
  const agreed = chosen !== undefined && !unticked.has(chosen.product_id)
  const mark = answer?.kind === 'noProduct' && answer.earlier === true
  const questionsFor = useAcceptQuestions(row.now)

  // On to the next ingredient once this one is closed; back into it once an
  // undo has opened it, unless the user has gone on.
  const focusTo = useRef<{ where: 'next' | 'here'; byKeyboard: boolean } | null>(null)
  useEffect(() => {
    const wanted = focusTo.current
    if (!wanted || !rowRef.current) return
    if (wanted.where === 'next' ? isOpen : writing) return
    focusTo.current = null
    if (wanted.where === 'here' && !isIn(rowRef.current)) return
    const target = wanted.where === 'here' ? entry(rowRef.current) : (nextOpen(rowRef.current) ?? fallback())
    if (target) moveFocus(target, wanted.byKeyboard)
  }, [isOpen, writing, fallback])

  // A closed sheet leaves the focus where the answer would have, or in the row.
  const finalFocus = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        if (!rowRef.current) return null
        const open = rowRef.current.hasAttribute('data-open') // as drawn just now
        const target = open ? entry(rowRef.current) : (nextOpen(rowRef.current) ?? fallback())
        if (target && document.activeElement?.matches(':focus-visible')) reveal(target)
        return target
      },
    }),
    [fallback],
  )

  const close = () => setSheet((last) => last && { ...last, open: false })
  const show = (opened: Opened) => setSheet((last) => ({ opened, open: true, count: (last?.count ?? 0) + 1, tried: false }))

  function give(write: answers.Write) {
    focusTo.current = { where: 'next', byKeyboard: usesKeyboard() }
    void answers.send(write)
  }

  /** Accepts from a sheet, where the user waits: so before others that wait. */
  async function acceptAsked(product: Candidate, given: AcceptAnswers) {
    setSheet((last) => last && { ...last, tried: true })
    const result = await answers.send(acceptWrite(row, product, given), { first: true })
    if (!result) return undefined
    return result.unsure ? 'unsure' : result.outcome
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!isOpen || storeOff || !chosen) return
    const product = agreed ? chosen : { ...chosen, conversion: null }
    const { unit, current } = questionsFor(product)
    // A suggested conversion is agreed to, or not, on the row itself.
    if (current || (unit && !chosen.conversion)) return show({ sheet: 'accept', product })
    give(acceptWrite(row, chosen, { conversion: product.conversion, makeDefault: null }))
  }

  function undo() {
    const byKeyboard = usesKeyboard()
    const write = undoWrite(row)
    if (!writing && !write) return
    focusTo.current = { where: 'here', byKeyboard }
    if (writing) answers.cancel(id)
    else if (write) void answers.send(write)
  }

  const again = storeOff ? null : (
    <Button variant="text-plain" aria-label={t('review.againOf', { name: food.name })} onClick={() => show({ sheet: 'find' })}>
      {t('review.again')}
    </Button>
  )
  const undoButton = (
    <Button variant="text" aria-label={t('review.undoOf', { name: food.name })} aria-busy={!!writing && !pending} onClick={undo}>
      {t('review.undo')}
    </Button>
  )
  const failure = row.message === 'added' || row.message === 'gone' ? null : row.message

  return (
    <li
      ref={rowRef}
      id={rowId(id)}
      className="rev-row"
      data-open={isOpen || undefined}
      data-answered={(pending ?? answer)?.kind}
      data-mark={mark || undefined}
    >
      <form
        aria-labelledby={nameId}
        noValidate
        onSubmit={submit}
        // A key held down must not go on to answer the next ingredient.
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === 'Enter' && event.repeat) event.preventDefault()
        }}
      >
        <div className="rev-head">
          <h3 id={nameId} className="rev-name">
            {answer?.kind === 'deleted' ? food.name : <Link to={`/ingredients/${id}`}>{food.name}</Link>}
          </h3>
          <span className="rev-unit" translate="no">
            {food.unit}
          </span>
        </div>
        {!mark && !isMoved && current?.removed_at ? <NoLongerSold product={current} inUse={defaultProduct(row.now)?.product_id === current.product_id} /> : null}
        {mark ? null : chosen ? (
          <>
            <Options food={food} options={options} chosen={chosen} disabled={!isOpen} onChoose={setChosenId} />
            <Conversion
              food={food}
              product={chosen}
              agreed={agreed}
              disabled={!isOpen}
              storeOff={storeOff}
              onAgree={(agree) => {
                const next = new Set(unticked)
                if (agree) next.delete(chosen.product_id)
                else next.add(chosen.product_id)
                setUnticked(next)
              }}
              onChange={() => show({ sheet: 'accept', product: chosen })}
            />
          </>
        ) : section === 'without_match' || !food.products_searched ? null : ( // the section says so already
          <p className="rev-no-match">{t('review.noMatch')}</p>
        )}
        <div className="rev-answers">
          {/* An answer takes the buttons' place without changing the row's height. */}
          {mark ? null : (
            <div className="rev-actions" data-hidden={!isOpen || undefined} inert={!isOpen}>
              {chosen ? (
                <>
                  {storeOff ? null : (
                    <Button type="submit" small variant="primary" aria-label={t('review.acceptOf', { name: food.name })}>
                      {t('review.accept')}
                    </Button>
                  )}
                  <Button small aria-label={t('review.noneOf', { name: food.name })} onClick={() => give(noneWrite(row.now))}>
                    {t('review.none')}
                  </Button>
                </>
              ) : null}
              <span className="rev-words">
                {again}
                <Button variant="text-plain" aria-label={t('review.needNoneOf', { name: food.name })} onClick={() => give(noProductWrite(row.now))}>
                  {t('review.needNone')}
                </Button>
              </span>
            </div>
          )}
          {pending && writing?.state !== 'checking' ? (
            <div className="rev-answered">
              <p className="rev-answer" data-pending>
                {t(pending.kind === 'accepted' ? 'review.accepting' : 'review.saving')}
              </p>
              {writing?.state === 'queued' ? undoButton : null}
            </div>
          ) : answer ? (
            <div className="rev-answered">
              <p className="rev-answer" role={answer.kind === 'unsure' ? 'alert' : undefined}>
                {mark ? '' : answerText(t, answer, food, row.now)}
              </p>
              {answer.kind === 'none' && !writing ? again : null}
              {answer.kind === 'unsure' ? (
                <Button
                  small
                  aria-label={t('review.checkOf', { name: food.name })}
                  aria-busy={!!writing}
                  onClick={() => {
                    focusTo.current = { where: 'here', byKeyboard: usesKeyboard() }
                    void answers.check(answer.check)
                  }}
                >
                  {t('review.check')}
                </Button>
              ) : null}
              {lacksDefault(answer, row.now) ? (
                <Link className="rev-open" to={`/ingredients/${id}`} aria-label={t('review.openOf', { name: food.name })}>
                  {t('review.open')}
                </Link>
              ) : null}
              {canUndo(answer) ? undoButton : null}
            </div>
          ) : null}
        </div>
        {row.message && !writing ? (
          <p className="prod-alert rev-alert" role="alert">
            {row.message === 'unit' || row.message === 'gone' || row.message === 'added'
              ? t(`review.failure.${row.message}`)
              : t(`products.failure.${row.message}`)}
          </p>
        ) : null}
      </form>
      {sheet ? (
        <>
          <FindProductSheet
            open={sheet.open && sheet.opened.sheet === 'find'}
            onClose={close}
            finalFocus={finalFocus}
            ingredient={row.now}
            onSuggested={(now, asked) => {
              setChosenId(null)
              setUnticked(new Set())
              answers.heard(now, asked)
            }}
            accepting={{ busy: !!writing, send: acceptAsked }}
            onChange={(now) => answers.heard(now)}
            onReread={() => answers.reread(id)}
          />
          {sheet.opened.sheet === 'accept' ? (
            <AcceptSheet
              key={sheet.count}
              open={sheet.open && answer === null}
              onClose={close}
              finalFocus={finalFocus}
              ingredient={row.now}
              product={sheet.opened.product}
              busy={!!writing}
              failure={!sheet.tried || writing ? null : row.message === 'gone' ? 'changed' : failure}
              onAccept={(given) => void acceptAsked((sheet.opened as { product: IngredientProduct }).product, given)}
            />
          ) : null}
        </>
      ) : null}
    </li>
  )
})
