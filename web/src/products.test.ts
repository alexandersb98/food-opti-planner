import { expect, test } from 'vitest'
import { catalogue } from './app/stores/units'
import { money, packSize, priceUse, productPage, smallMoney, unitToAsk, type Priced } from './products'
import { conversion, productHit, unitCatalogue } from './test-data'

const units = catalogue(unitCatalogue().units)

test.each([
  ['4', '4.00'],
  ['3.95', '3.95'],
  ['19.7', '19.70'],
  ['19.755', '19.76'],
  ['1234.5', '1234.50'],
  ['0.004', '0.00'],
])('money: %s is %s', (amount, text) => {
  expect(money(amount)).toBe(text)
})

test('a pack is an amount in the app’s own format, or the store’s words when it has none', () => {
  const pack = { pack_text: 'Sverige, 1,5 kg', pack_amount: '1.5', pack_unit: 'kg' }
  expect(packSize(pack)).toBe('1.5 kg')
  expect(packSize({ ...pack, pack_amount: null, pack_unit: null })).toBe('Sverige, 1,5 kg')
})

test('only a web address becomes a link', () => {
  expect(productPage({ url: 'https://store.invalid/products/1/' })).toBe('https://store.invalid/products/1/')
  for (const url of ['javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', '//store.invalid/', '']) {
    expect(productPage({ url })).toBeNull()
  }
})

/** A product's prices, as "10 st" and "kg" (a unit price's unit). */
function priced(pack: string | null, unitPrice: string | null): Priced {
  const [amount, unit] = pack?.split(' ') ?? [null, null]
  return productHit({
    store_id: '1', name: 'x', pack_amount: amount!, pack_unit: unit!, unit_price: unitPrice && '10', unit_price_unit: unitPrice,
  })
}

const st = (factor: string) => conversion({ id: 1, unit: 'st', factor })
const fine = { kind: 'fine' }

test.each([
  ['a pack by weight', 'g', [], priced('200 g', 'kg'), null, fine],
  ['a piece with a price by weight', 'g', [], priced('1 st', 'kg'), null, fine],
  ['the same, though the ingredient has a piece', 'g', [st('60')], priced('1 st', 'kg'), null, fine],
  ['pieces only', 'g', [], priced('10 st', 'st'), null, { kind: 'unusable', unit: 'st' }],
  ['pieces only, the pack unreadable', 'g', [], priced(null, 'st'), null, { kind: 'unusable', unit: 'st' }],
  ['no price with a unit', 'g', [], priced(null, null), null, { kind: 'unusable', unit: '' }],
  ['pieces by the ingredient’s own', 'g', [st('60')], priced('10 st', 'st'), null, { kind: 'piece', unit: 'st', factor: '60', fix: 'st', own: false }],
  ['pieces by the product’s own', 'g', [st('60')], priced('10 st', 'st'), st('58'), fine],
  ['pieces for pieces, counted in the pack', 'st', [], priced('10 st', 'st'), null, fine],
  ['one piece for pieces', 'st', [], priced('1 st', 'st'), null, { kind: 'piece', unit: 'st', factor: '1', fix: null, own: true }],
  ['a price per piece without a count', 'st', [], priced(null, 'st'), null, { kind: 'piece', unit: 'st', factor: '1', fix: null, own: true }],
  ['the same, the pack by weight', 'st', [], priced('500 g', 'st'), null, { kind: 'piece', unit: 'st', factor: '1', fix: 'g', own: true }],
  ['one piece for pieces, with a price by weight', 'st', [], priced('1 st', 'kg'), null, { kind: 'piece', unit: 'st', factor: '1', fix: 'kg', own: true }],
  ['the same, when the weight converts', 'st', [conversion({ id: 1, unit: 'kg', factor: '16' })], priced('1 st', 'kg'), null, fine],
  ['a volume for a weight', 'g', [], priced('1000 ml', 'l'), null, { kind: 'unusable', unit: 'ml' }],
  ['the same with the ingredient’s dl', 'g', [conversion({ id: 1, unit: 'dl', factor: '100' })], priced('1000 ml', 'l'), null, fine],
  ['the store’s own word', 'g', [], priced('1 bunt', null), null, { kind: 'unusable', unit: 'bunt' }],
])('how a price is used: %s', (_, unit, conversions, product, own, expected) => {
  expect(priceUse(units, { unit, conversions }, product, own)).toEqual(expected)
})

test.each([
  ['st', 'g', 'st'],
  ['bunt', 'g', 'bunt'],
  ['ml', 'g', 'dl'],
  ['ml', 'kg', 'l'],
  ['ml', 'st', 'l'],
  ['g', 'st', 'kg'],
  ['kg', 'dl', 'kg'],
])('a product’s %s is asked for %s as 1 %s', (unit, own, asked) => {
  expect(unitToAsk(units, unit, own)).toBe(asked)
})

test('a small price keeps enough decimals to be less than a tenth wrong', () => {
  expect(['4/58', '153/10000', '8/1000', '12/1', '0/1'].map((text) => {
    const [num, den] = text.split('/').map(BigInt)
    return smallMoney({ num: num!, den: den! })
  })).toEqual(['0.07', '0.015', '0.008', '12.00', '0.00'])
})
