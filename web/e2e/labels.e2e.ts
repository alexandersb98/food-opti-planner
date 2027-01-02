import { expect, test } from '@playwright/test'
import { logIn, openPage, sent, title } from './app'

// One flow through food labels, with the server's fake Jev (JEV_FAKE=true) and
// the fixture's three foods: make the label "Kind of food" with a tag, try it,
// run it, filter the foods at 80 %, correct one, add it, and see its tag on the
// ingredient. It makes its own label, tag and ingredient, and only needs the
// foods to be there. It is skipped when Jev is real or off; in CI it has to run.
//
// The fake Jev gives 90 % to the option at (length of the food's name) modulo
// (number of options) and shares out the rest. With these three options that is
// Base ingredient for TEST Oats and TEST Milk, and Complete dish for TEST
// Cheese. Try takes up to 20 foods at random, so here always all three, in any
// order.

test('make a label, try and run it, filter on it, correct a food and add it with its tag', async ({ page }) => {
  // Before anything else: with a real key, trying the label would ask the real Jev.
  const health = (await (await page.request.get('/api/health')).json()) as Record<string, boolean>
  if (process.env.CI) expect(health.jev_fake, 'the server in CI has the fake Jev').toBe(true)
  test.skip(!health.jev_fake, 'needs a server started with JEV_FAKE=true')
  await logIn(page)

  // A new label, from Settings.
  await openPage(page, 'Settings')
  await page.getByRole('link', { name: 'Your labels' }).click()
  await expect(title(page)).toHaveText('Labels')
  await page.getByRole('link', { name: 'New label' }).click()
  await expect(title(page)).toHaveText('New label')
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Kind of food')
  await page.getByRole('textbox', { name: 'Question' }).fill('What kind of food is this?')
  await page.getByRole('button', { name: 'Pick one' }).click()
  await page.getByRole('button', { name: 'Add an option' }).click()
  for (const [i, name] of ['Base ingredient', 'Dish component', 'Complete dish'].entries()) {
    await page.getByRole('textbox', { name: `Name of option ${i + 1}` }).fill(name)
  }
  await page.getByRole('textbox', { name: 'What Base ingredient means' }).fill('raw or barely processed, used for cooking')

  // Base ingredient gives a tag, made on the spot, from 80 %.
  await page.getByRole('checkbox', { name: 'Also add as a tag' }).check()
  await expect(page.getByRole('textbox', { name: 'When Jev is at least this sure' })).toHaveValue('80')
  const tagFor = page.getByRole('combobox', { name: 'Tag for Base ingredient' })
  await tagFor.selectOption({ label: 'New tag…' })
  const newTag = page.getByRole('dialog', { name: 'New tag' })
  await newTag.getByRole('textbox', { name: 'Name' }).fill('e2e base')
  await sent(page, 'POST', /^\/api\/tags$/, () => newTag.getByRole('button', { name: 'Add' }).click())
  await expect(newTag).toBeHidden()
  await expect(tagFor.locator('option:checked')).toHaveText('e2e base')

  // Try shows every number, before anything is saved.
  await page.getByRole('button', { name: 'Try on 20 foods' }).click()
  await expect(page.getByText('Jev’s answers for 3 foods:')).toBeVisible()
  const tried = page.getByRole('list', { name: 'Try it' })
  const triedFood = (name: string) => tried.locator(':scope > li').filter({ hasText: name })
  await expect(triedFood('TEST Oats')).toContainText(/90\s%\s*Base ingredient/)
  await expect(triedFood('TEST Milk')).toContainText(/90\s%\s*Base ingredient/)
  await expect(triedFood('TEST Cheese')).toContainText(/90\s%\s*Complete dish/)
  await expect(triedFood('TEST Cheese')).toContainText(/Base ingredient\s*5\s%/)

  // Saved, its own page opens: the trial stored nothing. Then the run.
  await sent(page, 'POST', /^\/api\/labels$/, () => page.getByRole('button', { name: 'Save', exact: true }).click())
  await expect(page).toHaveURL(/\/settings\/labels\/\d+$/)
  const answers = page.getByRole('region', { name: 'Answers' })
  await expect(answers).toContainText('0 of 3 answered')
  await answers.getByRole('button', { name: 'Run on 3 foods' }).click()
  await expect(answers).toContainText('3 foods answered.')
  await expect(answers).toContainText('3 of 3 answered')
  await expect(answers).toContainText('Every food is answered.')

  // Add from data source: all three foods, then those at least 80 % base
  // ingredient, which leaves out the cheese.
  await openPage(page, 'Ingredients')
  await page.getByRole('button', { name: 'Add an ingredient' }).click()
  await page.getByRole('button', { name: 'Add from data source' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add from data source' })
  const foods = sheet.getByRole('button', { name: /^TEST (Cheese|Milk|Oats)/ })
  await expect(foods).toHaveCount(3)
  await sheet.getByRole('button', { name: 'Filter on a label' }).click()
  const filter = sheet.getByRole('group', { name: 'Kind of food: Base ingredient' })
  await expect(filter.getByRole('textbox', { name: 'at least' })).toHaveValue('80')
  await expect(foods).toHaveText([/TEST Milk.*Base ingredient 90\s%/, /TEST Oats.*Base ingredient 90\s%/])

  // Without the filter the cheese is opened. Jev's answer gives it no tag.
  await sheet.getByRole('button', { name: 'Remove the filter on Kind of food: Base ingredient' }).click()
  await expect(foods).toHaveCount(3)
  await foods.filter({ hasText: 'TEST Cheese' }).click()
  const label = sheet.getByRole('group', { name: 'Kind of food', exact: true })
  const tags = sheet.getByRole('group', { name: 'Tags' })
  await expect(label).toContainText(/Complete dish 90\s%/)
  await expect(tags.getByRole('button')).toHaveText(['TEST Dairy'])

  // Corrected, it has the tag at once, and passes the filter as the user's.
  // Jev's own numbers stay in view.
  await sent(page, 'PUT', /^\/api\/labels\/\d+\/corrections\/\d+$/, () =>
    label.getByRole('combobox', { name: 'Your answer for Kind of food' }).selectOption({ label: 'Base ingredient' }),
  )
  await expect(label).toContainText('Base ingredient · yours')
  await expect(label).toContainText(/Jev’s answer\s*Complete dish 90\s%/)
  await expect(tags.getByRole('button')).toHaveText(['TEST Dairy', 'e2e base'])
  await expect(tags.getByRole('button', { name: 'e2e base' })).toHaveAttribute('aria-pressed', 'true')
  await sheet.getByRole('button', { name: 'Back to results' }).click()
  await sheet.getByRole('button', { name: 'Filter on a label' }).click()
  await expect(foods).toHaveText([/TEST Cheese.*Base ingredient · yours/, /TEST Milk/, /TEST Oats/])

  // Added, the ingredient has the tag, also after a reload.
  await foods.filter({ hasText: 'TEST Cheese' }).click()
  await sheet.getByRole('textbox', { name: 'Name' }).fill('Labelled cheese')
  await sheet.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByText('From TEST Source: TEST Cheese')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Labelled cheese')
  const ownTags = page.getByRole('group', { name: 'Tags' })
  await expect(ownTags.getByRole('button', { name: 'e2e base' })).toHaveAttribute('aria-pressed', 'true')
  await expect(ownTags.getByRole('button', { name: 'TEST Dairy' })).toHaveAttribute('aria-pressed', 'true')
})
