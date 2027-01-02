import { expect, type Page } from '@playwright/test'

// What the flows through the real app share.

const password = process.env.E2E_PASSWORD
if (!password) throw new Error('Set E2E_PASSWORD to the login password')

/** The page's title (its level-1 heading). */
export const title = (page: Page) => page.getByRole('heading', { level: 1 })

/** Turns to a page through the Contents (the masthead's table of contents). */
export async function openPage(page: Page, name: string, heading = name) {
  await page.getByRole('button', { name: 'Contents', exact: true }).click()
  const contents = page.getByRole('dialog', { name: 'Contents' })
  await contents.getByRole('link', { name: new RegExp(`^${name}\\b`) }).click()
  await expect(contents).toBeHidden()
  await expect(title(page)).toHaveText(heading)
}

/** Does `action` and waits for the server to answer the call it makes. */
export async function sent(page: Page, method: string, path: RegExp, action: () => Promise<unknown>) {
  const answered = page.waitForResponse((r) => r.request().method() === method && path.test(new URL(r.url()).pathname))
  await action()
  expect((await answered).ok()).toBe(true)
}

export async function logIn(page: Page) {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login/)
  await page.getByLabel('Password').fill(password!)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(title(page)).toHaveText('Today')
}
