import { test, expect, type Page } from '@playwright/test'

const click = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' }).click()
const total = (page: Page) => page.locator('.group-ticket .total > b')
const group = (page: Page) => page.getByRole('dialog', { name: 'Group order' })
const setName = async (page: Page, name: string) => {
  await page.getByLabel('Your name').fill(name)
  await click(page, 'Save preferences')
}

test('Two diners choose dishes and the host freezes, reopens and confirms the shared order', async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors: string[] = []
  for (const p of [guest, host]) {
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text())
    })
  }
  try {
    await host.goto('/')
    await click(host, 'Preferences')
    await setName(host, 'Riya')
    await click(host, 'Group order')
    await click(host, 'Start a group at Chaat Hub 1')
    const invite = await host.getByRole('textbox', { name: 'Invite link' }).inputValue()
    await guest.goto(invite)
    await expect(group(guest)).toContainText('Join a group meal?')
    expect(await guest.evaluate(() => location.hash)).toBe('')
    await expect(group(host)).toContainText('1 person')
    await click(guest, 'Edit preferences before joining')
    await guest.getByLabel('Peanuts').check()
    await setName(guest, 'Kabir')
    await click(guest, 'Join group')
    await expect(group(guest)).toContainText('2 people')
    await click(guest, 'Add my dishes')
    await expect(group(guest)).toContainText('Masala Dosa')
    await expect(group(guest)).not.toContainText('Lemon Rice')
    await click(guest, 'Add Idli Sambar')
    await click(guest, 'Increase Idli Sambar')
    await expect(total(guest)).toHaveText('₹572')
    await expect(group(guest).getByRole('button', { name: /Review group/ })).toHaveCount(0)
    await expect(group(host)).toContainText('Kabir')
    await click(host, 'Add my dishes')
    await click(host, 'Add Mysore Masala Dosa')
    await expect(total(host)).toHaveText('₹915')
    await expect(total(guest)).toHaveText('₹915')
    await click(host, 'All groups')
    await click(host, /Chaat Hub 1.*Hosting/)
    await expect(total(host)).toHaveText('₹915')
    await expect(group(host).getByRole('textbox')).toHaveCount(0)
    if (process.env.CAPTURE_DOCS) await host.screenshot({ path: 'docs/group.png' })
    await click(host, /Review group order/)
    await expect(host.getByRole('button', { name: /Confirm order/ })).toBeEnabled()
    await expect(group(guest)).toContainText('In review')
    await expect(group(guest).getByRole('button', { name: 'Add my dishes' })).toHaveCount(0)
    await expect(host.locator('.cart-panel .quantity')).toHaveCount(0)
    await click(host, 'Open group order to change dishes')
    host.once('dialog', (d) => d.accept())
    await click(host, 'Reopen for edits')
    await expect(group(guest)).toContainText('Choosing dishes')
    await click(guest, 'Decrease Idli Sambar')
    await expect(total(host)).toHaveText('₹629')
    await click(host, /Review group order/)
    await expect(host.locator('.receipt')).toContainText('₹629')
    await expect(host.locator('.timeline')).toHaveCount(0)
    await click(host, /Confirm order/)
    await expect(host.locator('.timeline')).toContainText('Order placed')
    await expect(group(guest)).toContainText('Order placed')
    await expect(group(guest)).not.toContainText('city centre')
    expect(errors).toEqual([])
  } finally {
    await guest.close()
  }
})
