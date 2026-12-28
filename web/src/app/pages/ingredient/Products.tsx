import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client'
import type { Attribute, Ingredient, IngredientProduct } from '../../../api/types'
import { shortDay } from '../../../dates'
import { isAccepted, priceUse, unitToAsk } from '../../../products'
import { MATHEM_PAGE, useMathemMapping } from '../../hooks/useMathemMapping'
import { useStoreConfigured } from '../../hooks/useStoreConfigured'
import { useUnits } from '../../hooks/useUnits'
import { useLocale, useT } from '../../i18n/i18n'
import { toast } from '../../shell/toast'
import { Button } from '../../ui/button/Button'
import {
  acceptCall,
  acceptStored,
  Accepting,
  AcceptSheet,
  NO_QUESTIONS,
  useAcceptQuestions,
  WriteAlert,
  type AcceptAnswers,
} from './AcceptProduct'
import { FindProductSheet } from './FindProductSheet'
import { ProductConversion } from './ProductConversion'
import { ProductFacts, ProductName } from './ProductFacts'
import { usePieceWords } from './pieceWords'
import { RemoveProduct } from './RemoveProduct'
import { SectionHead } from './SectionHead'
import { useProductWrite, type Aftermath, type ProductHost, type WriteFailure } from './useProductWrite'
import './products.css'

type Opened =
  | { sheet: 'find' }
  | { sheet: 'accept' | 'remove'; product: IngredientProduct }
  | { sheet: 'convert'; product: IngredientProduct; unit: string }

/**
 * A saved ingredient's products at Mathem: the accepted ones, the default
 * first, with what is wrong with them, then those suggested, and the search
 * for more. Every act is saved at once through the API, apart from the form
 * around it. With Mathem off what is there stays, and can be switched and
 * removed.
 */
export function Products({
  ingredient,
  attributes,
  ...host
}: { ingredient: Ingredient; attributes: readonly Attribute[] } & ProductHost) {
  const t = useT()
  const headId = useId()
  const suggestedId = useId()
  const storeOn = useStoreConfigured()
  const mapping = useMathemMapping()
  const { busy, write } = useProductWrite(host)
  const questionsFor = useAcceptQuestions(ingredient)
  // The last sheet opened stays drawn, closed, while it slides away.
  const [sheet, setSheet] = useState<{ opened: Opened; open: boolean; count: number } | null>(null)
  const [tried, setTried] = useState<{ id: number; failure: WriteFailure | null } | null>(null)
  // The name of a product that was gone when it was to be changed.
  const [gone, setGone] = useState<string | null>(null)
  // The product whose link takes the focus when the button pressed is gone,
  // or the section's head when the whole row is.
  const [focusOn, setFocusOn] = useState<{ id: number } | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const findRef = useRef<HTMLButtonElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  // Where a closing sheet leaves the focus when its opener went with the
  // change: looked up then, as the row may have moved.
  const returnTo = useRef<(() => HTMLElement | null) | null>(null)
  const finalFocus = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return returnTo.current?.() ?? null
      },
    }),
    [],
  )

  useEffect(() => {
    if (focusOn) (linkOf(sectionRef.current, focusOn.id) ?? headRef.current)?.focus()
  }, [focusOn])

  const accepted = ingredient.products.filter((p) => p.status === 'accepted')
  const suggested = ingredient.products.filter((p) => p.status === 'suggested')
  const opened = sheet?.opened
  const show = (next: Opened) => {
    setTried(null)
    setGone(null)
    returnTo.current = null
    setSheet((last) => ({ opened: next, open: true, count: (last?.count ?? 0) + 1 }))
  }
  // The sheet of this render: an answer that comes after it was left must not
  // close another one opened since.
  const count = sheet?.count
  const close = () => setSheet((last) => (last && last.count === count ? { ...last, open: false } : last))
  const isOpen = (name: Opened['sheet']) => sheet?.open === true && opened?.sheet === name

  /** The product a change was about is gone: its row, and what was open
   * about it, give way to a word at the section's head. */
  function tellGone(product: IngredientProduct) {
    setTried(null)
    setGone(product.name)
    returnTo.current = () => headRef.current
    setFocusOn({ id: product.product_id })
    close()
  }

  /** Makes a change from a product's row; true once it is stored. */
  async function change(product: IngredientProduct, call: Parameters<typeof write>[0], done: string, after: Aftermath) {
    if (busy) return false
    setGone(null)
    setTried({ id: product.product_id, failure: null })
    const failure = await write(call, after)
    if (failure === undefined) return false
    if (failure === 'gone') {
      tellGone(product)
      return false
    }
    setTried(failure ? { id: product.product_id, failure } : null)
    if (failure) return false
    toast(done)
    setFocusOn({ id: product.product_id })
    return true
  }

  const makeDefault = (product: IngredientProduct) =>
    change(
      product,
      () =>
        api.PUT('/api/ingredients/{ingredient_id}/products/{product_id}', {
          params: { path: { ingredient_id: ingredient.id, product_id: product.product_id } },
          body: { make_default: true },
        }),
      t('products.nowDefault', { name: product.name }),
      {
        stored: (now) => now.products.some((p) => p.product_id === product.product_id && p.is_default),
        exists: isAccepted(product.product_id),
      },
    )

  async function accept(product: IngredientProduct, answers: AcceptAnswers) {
    const done = t('products.nowAccepted', { name: product.name })
    const after: Aftermath = {
      stored: acceptStored(product, answers),
      exists: (now) => now.products.some((p) => p.product_id === product.product_id),
    }
    if (!(await change(product, () => acceptCall(ingredient, product, answers), done, after))) return
    returnTo.current = () => linkOf(sectionRef.current, product.product_id)
    close()
  }

  function choose(product: IngredientProduct) {
    if (busy) return
    const { unit, current } = questionsFor(product)
    if (unit || current) show({ sheet: 'accept', product })
    else void accept(product, NO_QUESTIONS)
  }

  const failureOf = (product: IngredientProduct) => (tried?.id === product.product_id ? tried.failure : null)

  return (
    <section ref={sectionRef} className="ingredient-section prod" aria-labelledby={headId}>
      <div ref={headRef} tabIndex={-1} className="prod-head">
        <SectionHead number="iv" id={headId}>
          {t('products.title')}
        </SectionHead>
      </div>
      {gone === null ? null : (
        <p className="prod-alert prod-gone" role="alert">
          {t('products.gone', { name: gone })}
        </p>
      )}
      {accepted.length === 0 ? (
        <p className="ingredient-note">{t('products.empty')}</p>
      ) : (
        <ul className="prod-list" aria-label={t('products.listLabel')}>
          {accepted.map((product) => (
            <li key={product.product_id} className="prod-row" data-product={product.product_id}>
              <div className="prod-about">
                <ProductName product={product} />
                {product.is_default ? <span className="prod-default">{t('products.default')}</span> : null}
                <ProductFacts product={product} />
                <Checked product={product} />
              </div>
              <Units
                ingredient={ingredient}
                attributes={attributes}
                product={product}
                onConvert={(unit) => show({ sheet: 'convert', product, unit })}
              />
              <WriteAlert failure={failureOf(product)} />
              <div className="prod-actions">
                {product.is_default ? null : (
                  <Button
                    variant="text-plain"
                    aria-label={t('products.makeDefaultOf', { name: product.name })}
                    aria-busy={busy && tried?.id === product.product_id}
                    aria-disabled={busy}
                    onClick={() => void makeDefault(product)}
                  >
                    {t('products.makeDefault')}
                  </Button>
                )}
                <Button
                  variant="text"
                  aria-label={t('products.removeOf', { name: product.name })}
                  onClick={() => show({ sheet: 'remove', product })}
                >
                  {t('products.remove')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {mapping?.nutrition === false && (accepted.length > 0 || storeOn) ? (
        <p className="ingredient-note">
          {t('products.noNutrition')} <Link to={MATHEM_PAGE}>{t('products.chooseFills')}</Link>
        </p>
      ) : null}

      {storeOn === false ? (
        <p className="ingredient-note prod-off">{t('products.off')}</p>
      ) : storeOn === null ? (
        <div className="prod-find-wait" />
      ) : (
        <Button ref={findRef} variant="text" className="prod-find-button" onClick={() => show({ sheet: 'find' })}>
          {t('products.find')}
        </Button>
      )}

      {suggested.length > 0 ? (
        <div className="prod-suggested">
          <h3 id={suggestedId} className="prod-suggested-title">
            {t('products.suggested')}
          </h3>
          <p className="ingredient-note">{t('products.suggestedNote')}</p>
          <ul className="prod-list" aria-labelledby={suggestedId}>
            {suggested.map((product) => (
              <li key={product.product_id} className="prod-row prod-hit" data-product={product.product_id}>
                <div className="prod-about">
                  <ProductName product={product} />
                  <ProductFacts product={product} />
                </div>
                {!storeOn ? null : (
                  <Button
                    small
                    aria-label={t('products.acceptOf', { name: product.name })}
                    aria-busy={busy && tried?.id === product.product_id}
                    aria-disabled={busy}
                    onClick={() => choose(product)}
                  >
                    {t('products.accept')}
                  </Button>
                )}
                {tried?.id === product.product_id && !isOpen('accept') ? (
                  <div className="prod-notes">
                    <Accepting busy={busy} />
                    <WriteAlert failure={tried.failure} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <FindProductSheet open={isOpen('find')} onClose={close} ingredient={ingredient} {...host} />
      {opened?.sheet === 'accept' ? (
        <AcceptSheet
          key={count}
          open={isOpen('accept')}
          onClose={close}
          finalFocus={finalFocus}
          ingredient={ingredient}
          product={opened.product}
          busy={busy}
          failure={failureOf(opened.product)}
          onAccept={(answers) => void accept(opened.product, answers)}
        />
      ) : null}
      {opened?.sheet === 'convert' ? (
        <ProductConversion
          key={count}
          open={isOpen('convert')}
          onClose={close}
          finalFocus={finalFocus}
          onSaved={() => {
            toast(t('products.conversionSaved'))
            returnTo.current = () => linkOf(sectionRef.current, opened.product.product_id)
            close()
          }}
          onGone={() => tellGone(opened.product)}
          ingredient={ingredient}
          product={ingredient.products.find((p) => p.product_id === opened.product.product_id) ?? opened.product}
          unit={opened.unit}
          {...host}
        />
      ) : null}
      {opened?.sheet === 'remove' ? (
        <RemoveProduct
          key={count}
          open={isOpen('remove')}
          onClose={close}
          onRemoved={() => {
            toast(t('products.nowRemoved', { name: opened.product.name }))
            // Its row is gone: focus goes on to the search, or to the section.
            returnTo.current = () => findRef.current ?? headRef.current
            close()
          }}
          onGone={() => tellGone(opened.product)}
          finalFocus={finalFocus}
          ingredient={ingredient}
          product={opened.product}
          storeOff={storeOn === false}
          {...host}
        />
      ) : null}
    </section>
  )
}

/** A product's name in the section, where the focus goes after its change. */
function linkOf(section: HTMLElement | null, id: number) {
  return section?.querySelector<HTMLElement>(`[data-product="${id}"] a`) ?? null
}

/** When the store's page was last read, and that it is gone. */
function Checked({ product }: { product: IngredientProduct }) {
  const t = useT()
  const { locale } = useLocale()
  return (
    <>
      <p className="prod-quiet">
        {product.fetched_at ? t('products.checked', { date: shortDay(product.fetched_at, locale.code) }) : t('products.notChecked')}
      </p>
      {product.removed_at ? <p className="prod-warning">{t('products.removed')}</p> : null}
    </>
  )
}

/** How the product's units meet the ingredient's: its own conversion, what
 * one piece is taken to be when nothing else can tell, and what can't be used
 * for want of a conversion, with the one to add. */
function Units({
  ingredient,
  attributes,
  product,
  onConvert,
}: {
  ingredient: Ingredient
  attributes: readonly Attribute[]
  product: IngredientProduct
  onConvert: (unit: string) => void
}) {
  const t = useT()
  const units = useUnits()
  const own = ingredient.unit
  const { conversion } = product
  const use = units.units.length > 0 ? priceUse(units, ingredient, product, conversion) : null
  const pieceMeans = usePieceWords()
  // A conversion helps when the product has a unit and the ingredient's own is
  // what it lacks. One that helps with both is offered once, after both.
  const found = problems(ingredient, attributes, product, use).map((problem) => ({
    ...problem,
    unit: problem.from && problem.to === own ? unitToAsk(units, problem.from, own) : null,
  }))
  return (
    <>
      {conversion ? (
        <p className="prod-unit">
          <span>{t('products.conversion', { unit: conversion.unit, factor: conversion.factor, own })}</span>{' '}
          <Button variant="text-plain" aria-label={t('products.editOf', { name: product.name })} onClick={() => onConvert(conversion.unit)}>
            {t('products.edit')}
          </Button>
        </p>
      ) : null}
      {use?.kind === 'piece' ? (
        <p className="prod-unit">
          <span>
            {use.own
              ? t('products.pieceIsOwn')
              : `${t('products.piece', { unit: use.unit, factor: use.factor, own })} ${pieceMeans(product, use.unit)}`}
          </span>{' '}
          {use.fix && !conversion ? (
            <Button
              variant="text-plain"
              aria-label={t('products.correctOf', { name: product.name })}
              onClick={() => onConvert(unitToAsk(units, use.fix!, own))}
            >
              {t('products.correct')}
            </Button>
          ) : null}
        </p>
      ) : null}
      {found.map(({ what, from, to, unit }, i) => (
        <div key={what} className="prod-problem">
          <p className="prod-warning">{from ? t(`products.${what}Unused`, { from, to }) : t('products.priceNoUnit')}</p>
          {unit === null || found.slice(i + 1).some((later) => later.unit === unit) ? null : conversion ? (
            <p className="prod-quiet">{t('products.underConversions', { unit, own })}</p>
          ) : (
            <Button
              variant="text"
              aria-label={t('products.addConversionOf', { unit, own, name: product.name })}
              onClick={() => onConvert(unit)}
            >
              {t('products.addConversion', { unit, own })}
            </Button>
          )}
        </div>
      ))}
    </>
  )
}

interface Unused {
  what: 'price' | 'nutrition'
  from: string
  to: string
}

/** What of the product can't be used: for the default as the server says, one
 * line for the price and one for the nutrition; for another product its
 * price, which is all that can be told before it is the default. */
function problems(
  ingredient: Ingredient,
  attributes: readonly Attribute[],
  product: IngredientProduct,
  use: ReturnType<typeof priceUse> | null,
): Unused[] {
  if (!product.is_default) {
    return use?.kind === 'unusable' ? [{ what: 'price', from: use.unit, to: ingredient.unit }] : []
  }
  const prices = new Set(attributes.filter((a) => a.is_price).map((a) => a.id))
  const found = new Map<Unused['what'], Unused>()
  for (const { attribute_id, problem } of ingredient.values_in_use) {
    const what = prices.has(attribute_id) ? 'price' : 'nutrition'
    if (problem && !found.has(what)) found.set(what, { what, from: problem.from_unit, to: problem.to_unit })
  }
  return [...found.values()].sort((a, b) => b.what.localeCompare(a.what)) // the price first
}
