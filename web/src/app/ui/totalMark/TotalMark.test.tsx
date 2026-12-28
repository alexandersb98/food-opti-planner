import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { I18nProvider } from '../../i18n/i18n'
import { TotalMark, type TotalMarkProps } from './TotalMark'

afterEach(cleanup)

function failOnMissing(key: string): never {
  throw new Error(`No message for "${key}"`)
}

const cost = { name: 'Cost', unit: 'kr', is_price: true }
const protein = { name: 'Protein', unit: 'g', is_price: false }
const oats = { name: 'Oats', to: '/ingredients/1' }
const milk = { name: 'Milk', to: '/ingredients/2' }

function mount(props: Partial<TotalMarkProps>) {
  const submits: number[] = []
  const all: TotalMarkProps = { attribute: protein, value: '92', generic: '0', genericIngredients: [], missingIngredients: [], fromProduct: true, ...props }
  const view = render(
    <I18nProvider onMissing={failOnMissing}>
      <MemoryRouter>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submits.push(1)
          }}
        >
          <output>
            <TotalMark {...all} />
          </output>
        </form>
      </MemoryRouter>
    </I18nProvider>,
  )
  return { ...view, submits, user: userEvent.setup() }
}

/** The total as it is printed, without what only a screen reader hears. */
function printed() {
  const total = screen.getByRole('status').cloneNode(true) as HTMLElement
  total.querySelectorAll('.visually-hidden').forEach((el) => el.remove())
  return total.textContent
}

const FORMS: Array<[string, Partial<TotalMarkProps>, string]> = [
  ['all from products', {}, '92 g'],
  ['a unit-less attribute', { attribute: { ...protein, unit: '' } }, '92'],
  ['with its name and what follows it', { named: true, after: ', under 120' }, 'Protein 92 g, under 120'],
  ['a generic part, with both', { named: true, after: ', under 120', generic: '15', genericIngredients: [oats] }, 'Protein 92 g, under 120 · 15 g generic'],
  ['everything missing, with both', { named: true, after: ', under 120', value: '0', missingIngredients: [oats], fromProduct: false }, 'Protein 0 g, under 120 + 1 missing'],
  ['a generic part', { generic: '15', genericIngredients: [oats] }, '92 g · 15 g generic'],
  ['all of it generic', { generic: '92', genericIngredients: [oats], fromProduct: false }, '92 g · all generic'],
  ['a generic part that rounds to 0', { genericIngredients: [oats] }, '92 g · 1 generic'],
  ['two that round to 0', { genericIngredients: [oats, milk] }, '92 g · 2 generic'],
  ['nothing but typed zeros', { value: '0', genericIngredients: [oats], fromProduct: false }, '0 g · all generic'],
  ['one missing', { missingIngredients: [oats] }, '92 g + 1 missing'],
  ['some unpriced', { attribute: cost, value: '38', missingIngredients: [oats, milk] }, '38 kr + 2 unpriced'],
  ['everything unpriced', { attribute: cost, value: '0', missingIngredients: [oats, milk], fromProduct: false }, '2 unpriced'],
  ['everything missing', { value: '0', missingIngredients: [oats], fromProduct: false }, '1 missing'],
  [
    'everything unpriced but a typed 0',
    { attribute: cost, value: '0', genericIngredients: [oats], missingIngredients: [milk], fromProduct: false },
    '1 unpriced',
  ],
  [
    'all generic but one missing',
    { value: '18.8', generic: '18.8', genericIngredients: [oats], missingIngredients: [milk], fromProduct: false },
    '18.8 g · all generic + 1 missing',
  ],
  ['a product’s 0 and a missing one', { value: '0', missingIngredients: [oats] }, '0 g + 1 missing'],
  [
    'both marks',
    { attribute: cost, value: '38', generic: '5.5', genericIngredients: [oats], missingIngredients: [milk] },
    '38 kr · 5.5 kr generic + 1 unpriced',
  ],
  // A plan's totals are rounded otherwise than the sum of its marks.
  ['a rounded plan, all generic', { value: '3.64', generic: '3.65', genericIngredients: [oats], fromProduct: false }, '3.64 g · all generic'],
  ['a generic part above the total', { value: '3.64', generic: '3.65', genericIngredients: [oats] }, '3.64 g · 1 generic'],
  ['a generic part of a total that rounds to 0', { value: '0', generic: '0.1', genericIngredients: [oats] }, '0 g · 1 generic'],
]

test.each(FORMS)('%s', (_, props, text) => {
  mount(props)
  expect(printed()).toBe(text)
  expect(screen.queryAllByRole('button')).toHaveLength(props.genericIngredients || props.missingIngredients ? 1 : 0)
})

test('the mark opens by keyboard and lists the ingredients of each kind; closing returns the focus', async () => {
  const { user, submits } = mount({
    attribute: cost,
    value: '38',
    generic: '5.5',
    genericIngredients: [oats],
    missingIngredients: [milk, { name: 'Unknown ingredient' }],
  })
  await user.tab()
  const mark = screen.getByRole('button', { name: '· 5.5 kr generic + 2 unpriced, show the ingredients behind Cost' })
  expect(document.activeElement).toBe(mark)
  expect(mark.getAttribute('aria-haspopup')).toBe('dialog')
  await user.keyboard('{Enter}')
  const sheet = within(await screen.findByRole('dialog', { name: 'Cost: 38 kr' }))
  // what is missing comes first: it is what makes the total wrong
  expect(sheet.getAllByRole('region').map((group) => group.querySelector('h3')?.textContent)).toEqual(['2 unpriced', '5.5 kr generic'])
  const unpriced = within(sheet.getByRole('region', { name: '2 unpriced' }))
  expect(unpriced.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Milk', 'Unknown ingredient'])
  expect(unpriced.getByRole('link', { name: 'Milk' }).getAttribute('href')).toBe('/ingredients/2')
  expect(unpriced.getAllByRole('link')).toHaveLength(1)
  expect(unpriced.getByText('They have no price, so they add nothing to the total.')).toBeDefined()
  const generic = within(sheet.getByRole('region', { name: '5.5 kr generic' }))
  expect(generic.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Oats'])
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(document.activeElement).toBe(mark)
  expect(submits).toEqual([])
})

test('with everything missing the list has no total, and one ingredient is written as one', async () => {
  const { user } = mount({ value: '0', missingIngredients: [oats], fromProduct: false })
  await user.click(screen.getByRole('button'))
  const sheet = within(await screen.findByRole('dialog', { name: 'Protein' }))
  expect(sheet.getByText('It has no value for this, so it adds nothing to the total.')).toBeDefined()
})

test('the typed 0 is still listed when the count stands alone, and the title says no 0 kr', async () => {
  const { user } = mount({ attribute: cost, value: '0', genericIngredients: [milk], missingIngredients: [oats], fromProduct: false })
  await user.click(screen.getByRole('button'))
  const sheet = within(await screen.findByRole('dialog', { name: 'Cost' }))
  expect(within(sheet.getByRole('region', { name: '1 unpriced' })).getByRole('link').textContent).toBe('Oats')
  expect(within(sheet.getByRole('region', { name: '1 generic' })).getByRole('link').textContent).toBe('Milk')
})
