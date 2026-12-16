import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Os serviços externos são simulados: o teste é rápido, repetível e não gasta o serviço gratuito.
const CIDADES = {
  Origem: { lon: -46, estado: 'São Paulo', pais: 'BR' },
  Destino: { lon: -46 + 300 / 111.32, estado: 'Minas Gerais', pais: 'BR' },
  Lisboa: { lon: -46, estado: '', pais: 'PT' },
  London: { lon: -46, estado: 'England', pais: 'GB' },
  Luanda: { lon: -46, estado: '', pais: 'AO' },
};
const local = (nome, tipo, lon, lat = 0) => ({
  properties: { name: nome, osm_value: tipo, osm_key: 'amenity', countrycode: 'BR' },
  geometry: { coordinates: [lon, lat] },
});

const PAISES = {
  BR: { moeda: 'BRL', litro: 6.2 }, PT: { moeda: 'EUR', litro: 2 }, GB: { moeda: 'GBP', litro: 1.5 }, AO: { moeda: 'AOA', litro: null },
};

// 300 km em linha reta, a 100 km/h.
const N = 60;
const reta = {
  geometry: { coordinates: Array.from({ length: N + 1 }, (_, i) => [-46 + (i * 5) / 111.32, 0]) },
  annotation: { distance: Array(N).fill(5000), duration: Array(N).fill(180) },
};
/** Resposta do Valhalla. partes: [país, ponto inicial, tem pedágio] */
const valhalla = (partes, modo = 'driving') => (r) => r.fulfill({ json: { code: 'Ok', routes: [{
  geometry: reta.geometry,
  legs: [{
    annotation: reta.annotation,
    admins: partes.map(([iso_3166_1]) => ({ iso_3166_1 })),
    steps: [{ mode: modo, intersections: partes.map(([, geometry_index, toll], admin_index) => ({ geometry_index, admin_index, classes: toll ? ['toll'] : [] })) }],
  }],
}] } });
const PRACA = [0, -46 + 100 / 111.32, 'Praça Teste', 15.5, 270, 'BRL'];

async function simular(page, { rota, locais, reserva, pedagios } = {}) {
  await page.route('https://valhalla1.openstreetmap.de/**', rota ?? valhalla([['BR', 0, true]]));
  await page.route('https://open.er-api.com/**', (r) => r.fulfill({ json: { rates: { EUR: 1, BRL: 5 } } }));
  await page.route('**/dados/paises.json', (r) => r.fulfill({ json: { atualizadoEm: '2026-01-31', paises: PAISES } }));
  await page.route('**/dados/cidades.json', (r) => r.fulfill({ json: { cidades: [[['Londres', 'London'], 0, -46, 'GB', 9e6]] } }));
  await page.route('**/dados/pedagios/*.json', (r) => r.fulfill({ json: r.request().url().endsWith('indice.json')
    ? { atualizadoEm: '2026-01-31', blocos: ['0_-50', '0_-45'] }
    : r.request().url().endsWith('0_-50.json') ? pedagios ?? [PRACA, [0, -45.5, 'Sentido contrário', 99, 90, 'BRL']] : [] }));
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await page.route('https://photon.komoot.io/api/**', (r) => {
    const texto = new URL(r.request().url()).searchParams.get('q');
    const achados = Object.entries(CIDADES).filter(([n]) => n.startsWith(texto));
    r.fulfill({ json: { features: [
      { properties: { name: texto, osm_key: 'place', osm_value: 'state', countrycode: 'BR' }, geometry: { coordinates: [0, 0] } },
      ...achados.map(([name, c]) => ({
        properties: { name, state: c.estado, osm_key: 'place', osm_value: 'city', type: 'city', countrycode: c.pais },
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
  await page.route('https://router.project-osrm.org/**', reserva ?? ((r) => r.fulfill({ json: {
    code: 'Ok', routes: [{ geometry: reta.geometry, legs: [{ annotation: reta.annotation, steps: [] }] }],
  } })));
}

async function escolher(page, id, texto) {
  await page.locator(`#${id}`).fill(texto);
  await page.getByRole('option', { name: texto }).first().click();
}

async function planejar(page, origem = 'Origem') {
  await escolher(page, 'origem', origem);
  await escolher(page, 'destino', 'Destino');
  await page.getByLabel('Hora de saída').fill('10:00');
  await page.getByRole('button', { name: 'Planejar viagem' }).click();
}

const foraDoAr = (r) => r.fulfill({ status: 503, body: 'fora do ar' });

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

test('em Portugal a conta sai em euro, com o preço médio de lá', async ({ page }) => {
  await simular(page, { rota: valhalla([['PT', 0, false]]), pedagios: [] });
  await page.goto('/');
  await planejar(page, 'Lisboa');
  // 300 km / 12 km/L x € 2,00.
  await expect(page.locator('#total')).toHaveText(/€\s50,00/);
  await expect(page.locator('.placa')).toContainText('nenhum no mapa');
  await expect(page.locator('#dica-preco')).toContainText('Portugal');
});

test('pedágio sem preço: avisa e não inventa valor', async ({ page }) => {
  await simular(page, { rota: valhalla([['PT', 0, true]]), pedagios: [[0, -45, '', null, 270]] });
  await page.goto('/');
  await planejar(page, 'Lisboa');
  await expect(page.locator('#total')).toHaveText(/€\s50,00/);
  await expect(page.locator('.placa')).toContainText('Custo estimado, sem os pedágios');
  await expect(page.locator('.aviso').first()).toContainText('pedágio sem preço informado (Portugal)');
  await expect(page.getByRole('row', { name: /sem preço/ })).toHaveCount(1);
});

test('pedágio em outra moeda é convertido', async ({ page }) => {
  await simular(page, { rota: valhalla([['PT', 0, true]]) });
  await page.goto('/');
  await planejar(page, 'Lisboa');
  // R$ 15,50 a 5 reais por euro = € 3,10.
  await expect(page.locator('#total')).toHaveText(/€\s53,10/);
});

test('viagem por vários países: vinheta, fronteira e balsa', async ({ page }) => {
  await simular(page, { rota: valhalla([['AT', 0, true], ['HU', 30, true]], 'ferry'), pedagios: [] });
  await page.goto('/');
  await planejar(page, 'Lisboa');
  await expect(page.getByText(/vinheta.*Áustria e Hungria/)).toBeVisible();
  await expect(page.getByText(/Países no caminho/)).toBeVisible();
  await expect(page.getByText(/usa balsa/)).toBeVisible();
  await expect(page.getByText(/sem preço informado/)).toHaveCount(0);
});

test('rota reserva: diz que não há informação de pedágio', async ({ page }) => {
  await simular(page, { rota: foraDoAr, pedagios: [] });
  await page.goto('/');
  await planejar(page);
  await expect(page.locator('#total')).toBeVisible();
  await expect(page.locator('.placa')).toContainText('sem informação');
  await expect(page.getByText('Não há informação de pedágio para esta rota')).toBeVisible();
});

test('"Londres" encontra a capital da Inglaterra', async ({ page }) => {
  await simular(page);
  await page.goto('/');
  await page.getByLabel('Saindo de').fill('Londres');
  await page.locator('#lista-origem [role=option]').first().click();
  await expect(page.getByLabel('Saindo de')).toHaveValue('Londres, London, Reino Unido');
  await expect(page.locator('.moeda').first()).toHaveText('£');
});

test('país sem preço médio pede o valor do litro', async ({ page }) => {
  await simular(page, { rota: valhalla([['AO', 0, false]]), pedagios: [] });
  await page.goto('/');
  await planejar(page, 'Luanda');
  await expect(page.locator('#erro-precoLitro')).toHaveText('Informe o preço do litro.');
  await page.locator('#precoLitro').fill('300');
  await page.getByRole('button', { name: 'Planejar viagem' }).click();
  await expect(page.locator('#total')).toContainText('7.500,00');
});

test('consumo em L/100 km converte o valor e dá o mesmo custo', async ({ page }) => {
  await simular(page);
  await page.goto('/');
  await page.getByLabel('Consumo').fill('12,5');
  await page.getByLabel('Medida usada').selectOption('l100');
  await expect(page.getByLabel('Consumo')).toHaveValue('8');
  await planejar(page);
  // 24 L x R$ 6,20 + R$ 15,50.
  await expect(page.locator('#total')).toHaveText(/164,30/);
  await page.reload();
  await expect(page.getByLabel('Medida usada')).toHaveValue('l100');
});

test.describe('aparelho de Portugal', () => {
  test.use({ locale: 'pt-PT' });
  test('já abre em euro', async ({ page }) => {
    await simular(page);
    await page.goto('/');
    await expect(page.getByLabel(/Combustível/)).toHaveValue('2');
    await expect(page.locator('.moeda').first()).toHaveText('€');
  });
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
  await expect(page.locator('#lista-origem [role=option]')).toHaveCount(1);
  await campo.press('ArrowDown');
  await campo.press('Enter');
  await expect(campo).toHaveValue('Origem, São Paulo, Brasil');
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
  await simular(page, { rota: foraDoAr, reserva: foraDoAr });
  await page.goto('/');
  await planejar(page);
  await expect(page.getByRole('status')).toContainText('O serviço de rotas não respondeu');
  await expect(page.getByRole('button', { name: 'Planejar viagem' })).toBeEnabled();
});

test('sem caminho de carro: avisa com clareza', async ({ page }) => {
  await simular(page, { rota: foraDoAr, reserva: (r) => r.fulfill({ status: 400, json: { code: 'NoRoute' } }) });
  await page.goto('/');
  await planejar(page);
  await expect(page.getByRole('status')).toContainText('Não existe caminho de carro');
});

test('destino do outro lado do oceano: não inventa uma rota curta', async ({ page }) => {
  // O serviço devolve uma rota que termina na praia, longe do destino.
  const praia = { ...reta, geometry: { coordinates: reta.geometry.coordinates.map(([lon, lat]) => [lon - 20, lat]) } };
  await simular(page, { rota: foraDoAr, reserva: (r) => r.fulfill({ json: {
    code: 'Ok', routes: [{ geometry: praia.geometry, legs: [{ annotation: praia.annotation, steps: [] }] }],
  } }) });
  await page.goto('/');
  await planejar(page);
  await expect(page.getByRole('status')).toContainText('Não existe caminho de carro');
  await expect(page.locator('#total')).toBeHidden();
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
