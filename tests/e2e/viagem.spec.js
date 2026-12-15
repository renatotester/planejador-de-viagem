import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Os serviços externos são simulados: o teste é rápido, repetível e não gasta o serviço gratuito.
const CIDADES = {
  Origem: { lon: -46, estado: 'São Paulo' },
  Destino: { lon: -46 + 300 / 111.32, estado: 'Minas Gerais' },
};
const local = (nome, tipo, lon, lat = 0) => ({
  properties: { name: nome, osm_value: tipo, osm_key: 'amenity', countrycode: 'BR' },
  geometry: { coordinates: [lon, lat] },
});

async function simular(page, { rota, locais } = {}) {
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await page.route('https://photon.komoot.io/api/**', (r) => {
    const texto = new URL(r.request().url()).searchParams.get('q');
    const achados = Object.entries(CIDADES).filter(([n]) => n.startsWith(texto));
    r.fulfill({ json: { features: [
      { properties: { name: texto, osm_key: 'place', osm_value: 'state', countrycode: 'BR' }, geometry: { coordinates: [0, 0] } },
      ...achados.map(([name, c]) => ({
        properties: { name, state: c.estado, osm_key: 'place', osm_value: 'municipality', countrycode: 'BR' },
        geometry: { coordinates: [c.lon, 0] },
      })),
    ] } });
  });
  await page.route('https://photon.komoot.io/reverse**', locais ?? ((r) => {
    const q = new URL(r.request().url()).searchParams;
    const lon = Number(q.get('lon'));
    const tipo = q.get('osm_tag').split(':')[1];
    r.fulfill({ json: { features: [local('Longe', tipo, lon, 0.03), local('Perto', tipo, lon)] } });
  }));
  await page.route('https://router.project-osrm.org/**', rota ?? ((r) => {
    // 300 km em linha reta, a 100 km/h.
    const n = 60;
    r.fulfill({ json: { code: 'Ok', routes: [{
      geometry: { coordinates: Array.from({ length: n + 1 }, (_, i) => [-46 + (i * 5) / 111.32, 0]) },
      legs: [{ annotation: { distance: Array(n).fill(5000), duration: Array(n).fill(180) } }],
    }] } });
  }));
  await page.route('**/dados/pedagios.json', (r) => r.fulfill({ json: {
    atualizadoEm: '2026-01-31', pedagios: [[0, -46 + 100 / 111.32, 'Praça Teste', 15.5, 270], [0, -45, 'Sentido contrário', 99, 90]],
  } }));
}

async function escolher(page, id, texto) {
  await page.locator(`#${id}`).fill(texto);
  await page.getByRole('option', { name: texto }).click();
}

async function planejar(page) {
  await escolher(page, 'origem', 'Origem');
  await escolher(page, 'destino', 'Destino');
  await page.getByLabel('Hora de saída').fill('10:00');
  await page.getByRole('button', { name: 'Planejar viagem' }).click();
}

test('planeja a viagem com custo, almoço e pedágio', async ({ page }) => {
  await simular(page);
  await page.goto('/');
  await planejar(page);
  // 300 km / 12 km/L x R$ 6,20 = R$ 155,00, mais R$ 15,50 de pedágio.
  await expect(page.locator('#total')).toHaveText(/170,50/);
  await expect(page.locator('#estrada > li')).toHaveCount(3);
  await expect(page.locator('#estrada > li').nth(1)).toContainText('12:00');
  await expect(page.locator('#estrada > li').nth(1)).toContainText('Almoço');
  await expect(page.getByRole('row', { name: /Praça Teste/ })).toContainText('15,50');
  await expect(page.getByText('Sentido contrário')).toHaveCount(0);
});

test('mostra primeiro o local mais perto e leva a escolha para o Google Maps', async ({ page }) => {
  await simular(page);
  await page.goto('/');
  await planejar(page);
  const link = page.locator('#abrir-maps');
  await expect(page.getByRole('radio').first()).toBeChecked();
  await expect(page.getByRole('radio', { name: /Perto/ })).toBeChecked();
  const antes = await link.getAttribute('href');
  expect(antes).toContain('waypoints=');
  await page.getByRole('radio', { name: /Longe/ }).check();
  await expect(link).not.toHaveAttribute('href', antes);
});

test('a lista de cidades não oferece o estado e funciona pelo teclado', async ({ page }) => {
  await simular(page);
  await page.goto('/');
  const campo = page.getByRole('combobox', { name: 'Saindo de' });
  await campo.fill('Origem');
  await expect(page.getByRole('option')).toHaveCount(1);
  await campo.press('ArrowDown');
  await campo.press('Enter');
  await expect(campo).toHaveValue('Origem, São Paulo');
});

test('formulário incompleto mostra o erro no campo', async ({ page }) => {
  await simular(page);
  await page.goto('/');
  await page.getByLabel('Consumo').fill('0');
  await page.getByRole('button', { name: 'Planejar viagem' }).click();
  await expect(page.locator('#erro-origem')).toHaveText('Digite e escolha um lugar da lista.');
  await expect(page.locator('#erro-consumo')).toContainText('entre 1 e 50');
  await expect(page.getByLabel('Saindo de')).toBeFocused();
});

test('erro em campo escondido abre os ajustes', async ({ page }) => {
  await simular(page);
  await page.goto('/');
  await page.getByText('Ajustar refeições').click();
  await page.getByLabel('Pessoas no carro').fill('1,5');
  await page.getByText('Ajustar refeições').click();
  await planejar(page);
  await expect(page.getByLabel('Pessoas no carro')).toBeFocused();
});

test('serviço de rotas fora do ar: explica e deixa tentar de novo', async ({ page }) => {
  await simular(page, { rota: (r) => r.fulfill({ status: 503, body: 'fora do ar' }) });
  await page.goto('/');
  await planejar(page);
  await expect(page.getByRole('status')).toContainText('O serviço de rotas não respondeu');
  await expect(page.getByRole('button', { name: 'Planejar viagem' })).toBeEnabled();
});

test('sem caminho de carro: avisa com clareza', async ({ page }) => {
  await simular(page, { rota: (r) => r.fulfill({ status: 400, json: { code: 'NoRoute' } }) });
  await page.goto('/');
  await planejar(page);
  await expect(page.getByRole('status')).toContainText('Não existe caminho de carro');
});

test('busca de locais fora do ar não derruba o plano', async ({ page }) => {
  let falhar = true;
  await simular(page, { locais: (r) => (falhar ? r.fulfill({ status: 500, body: '' })
    : r.fulfill({ json: { features: [local('Voltou', 'restaurant', -44)] } })) });
  await page.goto('/');
  await planejar(page);
  await expect(page.locator('#total')).toBeVisible();
  const tentar = page.getByRole('button', { name: 'Tentar de novo' });
  await expect(tentar).toBeVisible();
  falhar = false;
  await tentar.click();
  await expect(page.getByRole('radio', { name: /Voltou/ })).toBeChecked();
});

test('nome de lugar com HTML aparece como texto', async ({ page }) => {
  const malicioso = '<img src=x onerror="window.invadido=1">';
  await simular(page, { locais: (r) => r.fulfill({ json: { features: [local(malicioso, 'restaurant', -44)] } }) });
  await page.goto('/');
  await planejar(page);
  await expect(page.getByText(malicioso)).toBeVisible();
  expect(await page.evaluate(() => window.invadido)).toBeUndefined();
});

test('lembra os dados do carro na próxima visita', async ({ page }) => {
  await simular(page);
  await page.goto('/');
  await page.getByLabel('Consumo').fill('9,5');
  await planejar(page);
  await expect(page.locator('#total')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Consumo')).toHaveValue('9,5');
});

test('acessível e sem rolagem lateral, antes e depois do plano', async ({ page }) => {
  await simular(page);
  await page.goto('/');
  const conferir = async () => {
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  };
  await conferir();
  await planejar(page);
  await expect(page.getByRole('radio').first()).toBeVisible();
  await conferir();
});
