export const UNEXPECTED_RESPONSE = 'O serviço de voos devolveu uma resposta inesperada. Tente de novo em instantes.';
export const NETWORK_ERROR = 'Não foi possível falar com o serviço de voos. Confira a conexão e tente de novo.';

/**
 * Faz a chamada e devolve o JSON como OBJETO, ou lança um erro com mensagem compreensível. Nunca devolve `{}` no lugar de
 * uma resposta inválida: HTML com status 200 (servidor sem a API, página de erro), corpo vazio, JSON que não é objeto,
 * erro HTTP e falha de rede são todos erros, e não "nenhum voo encontrado".
 */
async function requestJson(url, what) {
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(NETWORK_ERROR);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null; // corpo vazio, HTML ou texto
  }
  const isObject = data !== null && typeof data === 'object' && !Array.isArray(data);
  if (!res.ok) throw new Error((isObject && typeof data.error === 'string' && data.error.trim()) || `${what} indisponível (HTTP ${res.status}). Tente de novo em instantes.`);
  if (!isObject) throw new Error(UNEXPECTED_RESPONSE);
  return data;
}

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Passagens via função de servidor /api/flights (a chave do Travelpayouts fica lá).
// Garante `flights` como lista de objetos: lista vazia só vem de uma resposta válida da API ("sem preço guardado").
export async function fetchFlights({ origin, destination, date, month, returnDate, oneWay, adults }) {
  const params = new URLSearchParams({ origin, destination, adults: String(adults || 1) });
  if (date || month) params.set('departure_at', date || month);
  if (returnDate && !oneWay) params.set('return_at', returnDate);
  if (oneWay) params.set('one_way', 'true');
  const data = await requestJson(`/api/flights?${params}`, 'Serviço de voos');
  if (!Array.isArray(data.flights) || !data.flights.every(isRecord)) throw new Error(UNEXPECTED_RESPONSE);
  return data;
}

// Menor preço de cada mês dos próximos 12 para a rota.
export async function fetchCalendar({ origin, destination, oneWay }) {
  const params = new URLSearchParams({ origin, destination });
  if (oneWay) params.set('one_way', 'true');
  const data = await requestJson(`/api/calendar?${params}`, 'Calendário de preços');
  if (!Array.isArray(data.months) || !data.months.every((m) => isRecord(m) && typeof m.month === 'string')) throw new Error(UNEXPECTED_RESPONSE);
  return data;
}

// Datas flexíveis: menor preço por dia de ida dentro de um período.
export async function fetchFlex({ origin, destination, from, to, minStay, maxStay, oneWay, adults }) {
  const params = new URLSearchParams({ origin, destination, from, to, adults: String(adults || 1) });
  if (oneWay) params.set('one_way', 'true');
  else {
    if (minStay) params.set('min_stay', String(minStay));
    if (maxStay) params.set('max_stay', String(maxStay));
  }
  const res = await fetch(`/api/flex?${params}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `datas flexíveis ${res.status}`);
  return data;
}
