import { test, expect } from '@playwright/test';

const healthPayload = JSON.stringify({ status: 'ok' });

async function prepareApp(page) {
  await page.route('**/healthz', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: healthPayload,
  }));
}

test('home opens with an explicit untested AI provider state', async ({ page }) => {
  await prepareApp(page);
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Clareza para o próximo passo.' })).toBeVisible();
  await expect(page.locator('.system-pill')).toHaveText('API ativa');
  await expect(page.getByText('IA ainda não testada')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Mensagem para Giselle' })).toBeVisible();
});

test('chat success updates provider status and renders the returned answer', async ({ page }) => {
  await prepareApp(page);
  await page.route('**/api/v1/chat/completions', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      choices: [{ message: { role: 'assistant', content: 'Resposta mock do provedor.' } }],
      giselle_safety: { redactions: 0 },
    }),
  }));
  await page.goto('/');

  await page.getByRole('textbox', { name: 'Mensagem para Giselle' }).fill('Diz olá');
  await page.getByRole('button', { name: 'Enviar mensagem' }).click();
  await expect(page.getByText('Resposta mock do provedor.')).toBeVisible();
  await expect(page.getByText('RESPONDE').first()).toBeVisible();
});

test('mobile navigation, settings state, reduced motion and viewport fit work', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await prepareApp(page);
  await page.goto('/');

  const nav = page.getByRole('navigation', { name: 'Navegação móvel' });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('button', { name: 'Rotina' }).click();
  await expect(page.getByRole('heading', { name: 'Pequenas coisas, no seu ritmo.' })).toBeVisible();
  await page.getByRole('button', { name: 'Configurações' }).click();
  await expect(page.getByRole('heading', { name: 'Estado do sistema' })).toBeVisible();
  await expect(page.getByText('NÃO TESTADA')).toBeVisible();
  await expect(page.locator('.view')).toHaveCSS('animation-name', 'none');

  const width = await page.evaluate(() => ({ viewport: window.innerWidth, content: document.documentElement.scrollWidth }));
  expect(width.content).toBeLessThanOrEqual(width.viewport);
  await page.screenshot({ path: testInfo.outputPath('mobile-settings.png'), fullPage: true });
});
