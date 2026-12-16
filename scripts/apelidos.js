// Outros jeitos de escrever cidades conhecidas, em português do Brasil, de Portugal e em espanhol.
// Formato: nome original | país | apelidos
export const APELIDOS = `
Berlin|DE|berlim
London|GB|londres
New York|US|nova york,nova iorque,nueva york
Milano|IT|milao,milan
Torino|IT|turim,turin
Firenze|IT|florenca,florencia,florence
Venezia|IT|veneza,venecia,venice
Napoli|IT|napoles,naples
Genova|IT|genova,genoa
Bologna|IT|bolonha,bolonia
München|DE|munique,munich
Köln|DE|colonia,cologne
Hamburg|DE|hamburgo
Frankfurt am Main|DE|frankfurt,francoforte
Nürnberg|DE|nuremberg,nuremberga
Stuttgart|DE|estugarda
Dresden|DE|dresda,dresde
Wien|AT|viena,vienna
Zürich|CH|zurique
Genève|CH|genebra,ginebra,geneva
Bern|CH|berna
Basel|CH|basileia,basilea
Amsterdam|NL|amsterda,amesterdao
Rotterdam|NL|roterda,roterdao
Den Haag|NL|haia,la haya,the hague
Antwerpen|BE|antuerpia,amberes,antwerp
Bruxelles|BE|bruxelas,bruselas,brussels
Marseille|FR|marselha,marsella
Bordeaux|FR|bordeus,burdeos
Nice|FR|niza
Strasbourg|FR|estrasburgo
Toulouse|FR|tolosa
København|DK|copenhague,copenhaga,copenhagen
Stockholm|SE|estocolmo
Göteborg|SE|gotemburgo
Helsinki|FI|helsinque,helsinquia
Warszawa|PL|varsovia,warsaw
Kraków|PL|cracovia,krakow
Praha|CZ|praga,prague
București|RO|bucareste,bucarest,bucharest
Beograd|RS|belgrado,belgrade
Athina|GR|atenas,athens
Sevilla|ES|sevilha
Zaragoza|ES|saragoca
Edinburgh|GB|edimburgo
Dublin|IE|dublim
Philadelphia|US|filadelfia
Ciudad de México|MX|cidade do mexico,mexico city
La Habana|CU|havana
Montréal|CA|montreal
Toronto|CA|toronto
Tokyo|JP|toquio,tokio
Osaka|JP|osaca
Kyoto|JP|quioto,kioto
Beijing|CN|pequim,pekin
Shanghai|CN|xangai
Seoul|KR|seul
Taipei|TW|taipe,taipei
Bangkok|TH|bangcoc,banguecoque
Sydney|AU|sidney
Cape Town|ZA|cidade do cabo,ciudad del cabo
Istanbul|TR|istambul,estambul
Moscow|RU|moscou,moscovo,moscu
`.trim().split('\n').map((linha) => {
  const [nome, pais, apelidos] = linha.split('|');
  return { nome, pais, apelidos: apelidos.split(',') };
});
