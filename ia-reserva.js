// MODELO RESERVA DA NATI (22/12/2026). Naquela manhã o Google recusou o
// gemini-3.6-flash com 503 ("high demand") e quem escreveu ficou sem resposta:
// a Nati só tentava uma vez, num modelo só. Agora, se o principal falhar ou
// demorar demais, o Flash-Lite responde no lugar.
// O reserva é mais fraco (testado em 10 conversas reais): acerta preço, mas
// promete retorno sem programar e pula pergunta. Por isso RESERVA_RULE.
// Módulo puro (fetch e relógio injetáveis): test/ia-reserva.test.mjs.

export const MODELO_NATI = 'gemini-3.6-flash';
import { CONSULTA_AVALIACAO, formatarReais } from './ia-valor.js';
import { TAXA_LABIO, SINAL_SABADO } from './agenda-marcar.js';

const CONSULTA = formatarReais(CONSULTA_AVALIACAO.valor);
export const MODELO_NATI_RESERVA = 'gemini-3.5-flash-lite';
export const LIMITE_PRINCIPAL_MS = 25000;
export const LIMITE_RESERVA_MS = 30000;
// Depois de uma falha, vai direto pro reserva por este tempo: sem isso cada
// paciente esperaria o principal falhar de novo.
export const PAUSA_PRINCIPAL_MS = 2 * 60 * 1000;

export const RESERVA_RULE = `

ATENÇÃO REDOBRADA NESTA RESPOSTA:
- Responda a TODAS as perguntas das últimas mensagens do paciente antes de seguir para o próximo passo.
- Se ele disse quando quer ser chamado (ex.: "no início da semana"), use a ferramenta agendar_retorno AGORA, nesta resposta. É proibido escrever que vai chamar, avisar ou "dar um toque" sem a ferramenta ter devolvido agendado: true.
- Você consegue ouvir as notas de voz que chegam junto da conversa: ouça e responda ao que foi dito. Nunca diga que não consegue ouvir áudio.
- VALOR EM REAIS: escreva somente valores que consultar_preco devolveu nesta resposta ou que já estão na conversa. Para dizer qualquer preço, chame consultar_preco antes. Se ela devolver encontrado: false ou "ambiguo", é PROIBIDO dizer valor ou "a partir de" do tratamento: em tratamento facial (como HiPRO), apresente a consulta de avaliação de ${CONSULTA}, abatida do procedimento quando ele for realizado.`;

// Vale a pena tentar outro modelo? Pedido inválido (400) ou chave recusada
// (401/403) falhariam igual.
export function deveUsarReserva(status) {
    return !status || status === 404 || status === 408 || status === 429 || status >= 500;
}

// O Gemini 3 exige thoughtSignature nas chamadas de ferramenta, e a assinatura
// só vale no modelo que a criou. Na troca no meio da resposta vai o valor que o
// Google documenta para histórico vindo de outro modelo.
export const ASSINATURA_NEUTRA = 'skip_thought_signature_validator';
export function corpoParaReserva(body) {
    const contents = (body.contents || []).map(c => ({
        ...c,
        parts: (c.parts || []).map(p => {
            if (p.functionCall) return { ...p, thoughtSignature: ASSINATURA_NEUTRA };
            if (!p.thoughtSignature) return p;
            const { thoughtSignature, ...resto } = p;
            return resto;
        }),
    }));
    const sys = body.systemInstruction;
    const systemInstruction = sys ? { ...sys, parts: [...(sys.parts || []), { text: RESERVA_RULE }] } : { parts: [{ text: RESERVA_RULE }] };
    return { ...body, contents, systemInstruction };
}

const _estado = { pausadoAte: 0 };

// Uma instância por resposta: quem caiu no reserva termina nele.
// chamar(body) -> { json, modelo, reserva }. Lança erro se os dois falharem.
export function criarChamadaNati({ apiKey, fetchFn = fetch, agora = Date.now, estado = _estado, aviso = console.warn,
    limitePrincipal = LIMITE_PRINCIPAL_MS, limiteReserva = LIMITE_RESERVA_MS }) {
    let noReserva = false;
    const pedir = async (modelo, body, limite) => {
        const r = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(limite),
        });
        const json = await r.json().catch(() => null);
        if (!r.ok || !json) {
            const e = new Error(json?.error?.message || `Gemini respondeu ${r.status}`);
            e.status = r.ok ? 502 : r.status;
            throw e;
        }
        return json;
    };
    return async function chamar(body) {
        if (!noReserva && agora() >= estado.pausadoAte) {
            try { return { json: await pedir(MODELO_NATI, body, limitePrincipal), modelo: MODELO_NATI, reserva: false }; }
            catch (e) {
                if (!deveUsarReserva(e.status)) throw e;
                estado.pausadoAte = agora() + PAUSA_PRINCIPAL_MS;
                aviso(`IA: ${MODELO_NATI} falhou (${e.status || e.name}), usando ${MODELO_NATI_RESERVA}`);
            }
        }
        noReserva = true;
        return { json: await pedir(MODELO_NATI_RESERVA, corpoParaReserva(body), limiteReserva), modelo: MODELO_NATI_RESERVA, reserva: true };
    };
}

// ---- Conferência do texto do reserva ----
// Nos testes ele inventou preço de HiPRO ("R$ 2.500", "a partir de R$ 1.500")
// com a tabela dizendo que não havia valor. A regra no prompt não basta: aqui
// o código confere antes de sair.
const VALORES_FIXOS = [CONSULTA_AVALIACAO.valor, CONSULTA_AVALIACAO.sinal, TAXA_LABIO, SINAL_SABADO]; // consulta e metade dela / reserva do lábio / sábado

export function valoresEmReais(texto) {
    return [...String(texto || '').matchAll(/R\$\s*(\d[\d.]*(?:,\d{1,2})?)(\s*mil\b)?/gi)]
        .map(x => Number(x[1].replace(/\.(?=\d{3}(?!\d))/g, '').replace(/\.$/, '').replace(',', '.')) * (x[2] ? 1000 : 1));
}

// contents: a conversa que o modelo leu, com as respostas das ferramentas.
// { grave, avisos }: grave = não pode sair de jeito nenhum.
export function conferirReserva(texto, contents) {
    const partes = (contents || []).flatMap(c => c.parts || []);
    const conhecidos = new Set([...VALORES_FIXOS, ...partes.flatMap(p => valoresEmReais(p.functionResponse ? JSON.stringify(p.functionResponse.response) : p.text))]);
    const inventados = valoresEmReais(texto).filter(v => !conhecidos.has(v));
    const avisos = [];
    if (inventados.length) avisos.push(`Você escreveu valor em reais que não veio de consultar_preco nem está na conversa. Chame consultar_preco para o procedimento; se ela não devolver o valor, não escreva preço do tratamento (em tratamento facial, apresente a consulta de avaliação de ${CONSULTA}).`);
    const programou = partes.some(p => p.functionResponse?.name === 'agendar_retorno' && p.functionResponse.response?.agendado === true);
    if (!programou && /\bte (chamo|dou um (toque|al[ôo]|oi))\b|\b(vou|pra|para) te (chamar|dar um (toque|al[ôo]|oi))\b/i.test(texto)) avisos.push('Você prometeu chamar o paciente sem programar. Use agendar_retorno agora, ou não prometa.');
    if (/n[ãa]o (consigo|consegui|posso|d[áa] (pra|para)) (te )?(ouvir|escutar)/i.test(texto) && partes.some(p => /^audio\//.test(p.inlineData?.mimeType || ''))) avisos.push('O áudio do paciente está anexado nesta conversa e você consegue ouvir. Ouça e responda ao que foi dito; se não der para entender, pergunte o que ele procura, sem dizer que não ouve áudio.');
    return { grave: inventados.length > 0, avisos };
}

export function pedidoDeCorrecao(avisos) {
    return { role: 'user', parts: [{ text: `[CORREÇÃO INTERNA, o paciente não vê isto] Sua mensagem NÃO foi enviada. ${avisos.join(' ')} Escreva de novo a mensagem inteira para o paciente, sem mencionar esta correção.` }] };
}
