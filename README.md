# Parada Certa 🛣️

[![Testes](https://github.com/renatotester/planejador-de-viagem/actions/workflows/testes.yml/badge.svg)](https://github.com/renatotester/planejador-de-viagem/actions/workflows/testes.yml)

Planejador de viagens de carro **para qualquer país**. Você informa origem, destino, consumo do carro e hora de saída, e ele calcula quanto a viagem custa e onde parar.

**▶️ Abrir agora: https://renatotester.github.io/planejador-de-viagem/**

![Viagem de São Paulo a Belo Horizonte com custo e paradas](imagens/viagem.png)

## O problema

O GPS mostra o caminho mais rápido. Ele não junta, em um plano só, o custo do combustível, os pedágios, a hora do almoço e o momento de abastecer.

## O que faz

- Calcula o custo com **combustível e pedágios**, e divide entre as pessoas do carro
- Usa a **moeda e o preço médio da gasolina** do país de saída, e aceita consumo em km/L, L/100 km ou mpg
- **Avisa quando não sabe**: pedágio sem preço, vinheta, balsa e fronteira aparecem em avisos, e nunca como zero
- Entende nomes em português: Londres, Joanesburgo, Tóquio, "Paris, França"
- Marca as paradas para **abastecer antes da reserva**, **comer no horário** e **descansar a cada 2 horas**
- **Junta paradas próximas**: se o tanque vai acabar logo depois do almoço, você abastece no almoço
- Sugere até 3 postos, restaurantes ou cafés perto de cada parada, com link para as avaliações
- Abre a rota pronta no Google Maps, com as paradas escolhidas

## Como a conta é feita

A cada passo, o programa calcula três distâncias: até a reserva do tanque, até o próximo horário de refeição e até completar 2 horas ao volante. A menor delas é a próxima parada. As regras ficam em [`planejador.js`](docs/js/planejador.js), separadas da tela, e por isso são testadas sem navegador.

## Testes

```bash
npm install
npx playwright install chromium
npm test            # 90 testes do cálculo
npm run test:e2e    # 21 cenários, em computador e celular
```

| O que é testado | Exemplo |
|---|---|
| Regra de segurança | Em 108 combinações de carro e distância, o tanque nunca fica abaixo da reserva |
| Valores limite | Faltando 30 minutos para chegar não há parada; faltando um pouco mais, há |
| Países | Euro em Portugal, pedágio convertido de outra moeda, viagem com vinheta |
| Falhas de serviço | Rota fora do ar, lugar sem estrada, busca de locais com erro |
| Segurança | Nome de lugar com código HTML aparece como texto |
| Acessibilidade | Regras WCAG A e AA com axe-core, antes e depois do plano |

Os serviços externos são simulados nos testes, para o resultado não depender da internet.

### Bugs encontrados testando com rotas reais

| Bug | Como apareceu | Correção |
|---|---|---|
| Cobrava os pedágios do sentido contrário | A rota São Paulo → Curitiba mostrava 4 praças da Régis Bittencourt, que tem 6 | A direção da cabine no OpenStreetMap aponta para quem chega. A comparação foi invertida |
| A mesma praça era cobrada duas vezes | Jacareí e Mairiporã apareciam repetidas | Cabines da mesma praça são agrupadas |
| Lisboa a Nova York virava uma viagem de 42 km | O serviço de rotas leva o destino até a estrada mais próxima, mesmo do outro lado do oceano | O site confere se a rota chega perto do destino |
| "Joanesburgo" levava a uma rua em Minas Gerais | A busca só conhece o nome original das cidades | Lista de 4.562 cidades, com os nomes em português |
| "São Paulo" começava a viagem no interior | O primeiro resultado da busca era o estado | Estados saíram da lista de sugestões |

## Limites

- O tempo de viagem não considera o trânsito ao vivo, e as horas seguem o relógio do lugar de saída.
- Há cerca de 60 mil pedágios no mundo, mas só 2.700 têm preço cadastrado, a maioria no Brasil, nos Estados Unidos e na Noruega. Nos outros, o site avisa que o valor não está no total.
- A conta usa um só preço de combustível, o do país de saída.
- Os preços de pedágio são os cadastrados no OpenStreetMap para carro. Se a praça cobra mais no fim de semana, vale o maior preço. Praça sem preço usa o valor que você informar; em branco, fica fora da conta.
- As sugestões de locais seguem a distância até a estrada. As notas são vistas no Google Maps, porque não há fonte gratuita para elas.
- Rotas e endereços usam servidores públicos gratuitos, que podem ficar lentos.

Pedágios, cidades e preços são atualizados toda segunda-feira pelo GitHub Actions. Para atualizar à mão: `npm run dados`.

## Tecnologias

JavaScript sem framework, Leaflet, Playwright, axe-core e GitHub Actions. Dados: [OpenStreetMap](https://www.openstreetmap.org/copyright) (licença ODbL), [Photon](https://photon.komoot.io), [Valhalla](https://valhalla.openstreetmap.de), [OSRM](https://project-osrm.org), [OpenVan.camp](https://openvan.camp/) (preço do combustível, CC BY 4.0) e [ExchangeRate-API](https://www.exchangerate-api.com) (câmbio).
