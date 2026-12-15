const { test, expect } = require('@playwright/test');

test('sign-in reaches Mockatoo', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign-in' }).click();
    await expect(page).toHaveURL(/app\.mockatoo\.globalunderdog\.com\/login\?next=.*login\.microsoftonline\.com/);
    await expect(page.locator('#email')).toBeVisible();
});

test('sign-in completes with Mockatoo credentials', async ({ page }) => {
    test.skip(!process.env.MOCKATOO_TEST_EMAIL || !process.env.MOCKATOO_TEST_PASSWORD, 'Mockatoo credentials are not configured');
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign-in' }).click();
    await page.locator('#email').fill(process.env.MOCKATOO_TEST_EMAIL);
    await page.locator('#password').fill(process.env.MOCKATOO_TEST_PASSWORD);
    await page.getByRole('button', { name: 'Log in with password' }).click();
    const authorize = page.getByRole('button', { name: 'Authorize' });
    if (await authorize.isVisible()) await authorize.click();
    await expect(page).toHaveURL(/127\.0\.0\.1:4000\/?$/);
});
