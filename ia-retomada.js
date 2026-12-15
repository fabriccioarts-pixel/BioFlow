// Conversa retomada depois de uma pausa longa. Só lógica pura (sem banco, sem
// rede), testada em test/ia-retomada.test.mjs.
//
// Caso real que motivou: em 23/09 a paciente disse "tenho compromisso essa
// semana, deixa pra depois". Em 15/12 ela voltou clicando num anúncio novo
// ("Vi o anúncio do Combo de Depilação a Laser e gostaria de saber mais!") e a
// IA respondeu "Sem problemas!... Como essa semana está corrida pra você, posso
// te chamar na semana que vem?". O histórico ia pro modelo sem data nenhuma:
// pra ele, a objeção de três meses atrás era da mensagem anterior.

// Pausa a partir da qual a conversa conta como recomeço.
export const RETOMADA_MIN_DIAS = 3;

const DIA_MS = 24 * 3600 * 1000;

// 'YYYY-MM-DD HH:MM:SS' (UTC, como o banco grava) -> ms. NaN se não der pra ler.
function tsParaMs(ts) {
    if (!ts) return NaN;
    return Date.parse(String(ts).replace(' ', 'T') + 'Z');
}

// Data no fuso de Brasília (UTC-3, sem horário de verão), "DD/MM".
function dataBrasilia(ms) {
    const d = new Date(ms - 3 * 3600 * 1000);
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}`;
}

// rows: mensagens em ordem cronológica, { direction, message, timestamp }.
// Devolve a ÚLTIMA pausa longa seguida de mensagem do paciente:
// { indice (da 1ª mensagem depois da pausa), dias, antes: 'DD/MM', agora: 'DD/MM' }
// ou null se a conversa não teve pausa assim.
export function retomadaDaConversa(rows) {
    const lista = Array.isArray(rows) ? rows : [];
    for (let i = lista.length - 1; i >= 1; i--) {
        const r = lista[i];
        if (r.direction !== 'in') continue;
        const agora = tsParaMs(r.timestamp);
        const antes = tsParaMs(lista[i - 1].timestamp);
        if (!Number.isFinite(agora) || !Number.isFinite(antes)) continue;
        const dias = Math.floor((agora - antes) / DIA_MS);
        if (dias >= RETOMADA_MIN_DIAS) {
            return { indice: i, dias, antes: dataBrasilia(antes), agora: dataBrasilia(agora) };
        }
    }
    return null;
}

function textoPausa(dias) {
    if (dias >= 60) return `uns ${Math.round(dias / 30)} meses`;
    if (dias >= 14) return `umas ${Math.round(dias / 7)} semanas`;
    return `${dias} dias`;
}

// Marca no próprio histórico (contents do Gemini) onde a conversa recomeçou:
// uma parte de texto antes da 1ª mensagem depois da pausa. Não cria turno novo,
// então a alternância user/model continua igual. Muda `history` no lugar.
export function marcarRetomadaNoHistorico(history, info) {
    if (!info || !Array.isArray(history) || !history[info.indice]) return history;
    const msg = history[info.indice];
    msg.parts = [
        { text: `[${info.agora}: o paciente voltou a escrever depois de ${textoPausa(info.dias)} sem conversa. A última mensagem antes disso foi em ${info.antes}.]` },
        ...(msg.parts || [])
    ];
    return history;
}

// Bloco do prompt de sistema.
export function retomadaRule(info) {
    if (!info) return '';
    return `

CONVERSA RETOMADA (vale mais que qualquer instrução acima sobre seguir de onde a conversa parou):
- A conversa ficou parada ${textoPausa(info.dias)} (última mensagem em ${info.antes}) e o paciente voltou a escrever em ${info.agora}. No histórico isso está marcado entre colchetes.
- O que foi dito ANTES dessa pausa é de outro momento. Objeções e combinados de lá ("essa semana não dá", "tenho compromisso", "deixa pra depois", "vou ver", um dia ou horário que ficou de confirmar) NÃO valem mais: não responda a elas e não as cite ("sem problemas", "como essa semana está corrida pra você" etc. estão errados aqui).
- Responda ao que o paciente escreveu AGORA, como um recomeço: cumprimente de novo, de forma calorosa e curta, e atenda o que ele pediu. Se ele voltou por um anúncio, a conversa segue o anúncio ([ORIGEM DO LEAD]).
- Pode usar o que ele contou antes (queixa, região, unidade) pra não perguntar de novo, mas confirme em vez de dar como certo ("Ainda é pras axilas que você quer?").`;
}
