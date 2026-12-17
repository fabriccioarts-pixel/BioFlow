// Fim de conversa da Nati (17/12/2026). Caso real: às 13h a paciente disse que
// respondia "amanhã à noite"; a Nati mandou "Bom descanso!" e, quando ela
// agradeceu de novo, "Tenha uma ótima noite!". Duas causas:
//   1) o prompt dava a hora, mas não o período do dia, e o modelo copiava o
//      "noite" da conversa -> periodoDoDiaRule();
//   2) cada "tá bom, obrigada" ganhava outra despedida, em loop ->
//      deveFicarQuieta(): se a nossa última mensagem não pergunta nada e a
//      paciente só agradeceu ou confirmou, não responde (nem chama o Gemini).
// Módulo puro: test/ia-encerramento.test.mjs.

export function periodoDoDia(hora) {
    const h = Number(hora);
    if (h >= 5 && h < 12) return 'manhã';
    if (h >= 12 && h < 18) return 'tarde';
    return 'noite';
}

export function periodoDoDiaRule(hora) {
    const p = periodoDoDia(hora);
    const cumprimento = { 'manhã': 'bom dia', tarde: 'boa tarde', noite: 'boa noite' }[p];
    return ` Agora é ${p === 'manhã' ? 'de manhã' : p === 'tarde' ? 'à tarde' : 'à noite'}: se for cumprimentar ou se despedir, use "${cumprimento}" ou algo neutro ("até mais", "um beijo"). Nunca deseje "boa noite", "bom descanso" ou "bom fim de dia" fora desse período, mesmo que a conversa fale de "amanhã à noite".`;
}

// Palavras de quem só agradece ou confirma (sem acento, minúsculas).
// Sem cumprimentos ("oi", "boa noite"): esses podem abrir conversa nova.
const SO_CONFIRMA = new Set([
    'ta', 'tah', 'esta', 'bom', 'ok', 'okay', 'okk', 'oki', 'certo', 'certinho', 'beleza', 'blz',
    'combinado', 'entendi', 'entendido', 'perfeito', 'otimo', 'show', 'joia', 'sim', 'aham', 'uhum',
    'obrigada', 'obrigado', 'obg', 'brigada', 'brigado', 'grata', 'grato', 'valeu', 'vlw', 'agradeco',
    'muito', 'mto', 'mt', 'demais', 'igualmente', 'tb', 'tbm', 'tambem', 'pra', 'voce', 'vc', 'e', 'a', 'o',
    'de', 'nada', 'amem', 'kk', 'kkk', 'kkkk', 'rs', 'rsrs', 'hehe', 'haha', 'ate', 'mais', 'depois', 'amanha',
]);

export function ehSoConfirmacao(texto) {
    const s = String(texto == null ? '' : texto)
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase();
    if (/\/api\/whatsapp\/media\/|https?:\/\//.test(s)) return false;   // mídia ou link: não é só confirmação
    const palavras = s.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    if (palavras.some(p => /\d/.test(p))) return false;                 // número (dia, hora, valor) é conteúdo
    if (palavras.length > 8) return false;
    return palavras.every(p => SO_CONFIRMA.has(p));                      // só emoji também conta
}

function ms(ts) {
    if (!ts) return NaN;
    let s = String(ts).trim();
    if (s.includes(' ') && !s.includes('T')) s = s.replace(' ', 'T') + 'Z';
    return Date.parse(s);
}

// rows: mensagens em ordem cronológica ({ direction, message, timestamp }).
// true = a Nati não deve responder: as últimas mensagens da paciente só
// agradecem/confirmam, e a nossa última leva de mensagens não pergunta nada e
// é recente (até 12h; depois disso um "ok" pode ser retomada da conversa).
export function deveFicarQuieta(rows, agoraMs = Date.now()) {
    const lista = Array.isArray(rows) ? rows.filter(Boolean) : [];
    let i = lista.length - 1;
    const delas = [];
    while (i >= 0 && lista[i].direction === 'in') delas.push(lista[i--]);
    if (!delas.length || i < 0) return false;
    if (!delas.every(r => ehSoConfirmacao(r.message))) return false;
    const nossas = [];
    while (i >= 0 && lista[i].direction === 'out') nossas.push(lista[i--]);
    if (!nossas.length) return false;
    if (nossas.some(r => String(r.message || '').includes('?'))) return false;
    const ultimaNossa = ms(nossas[0].timestamp);
    if (!Number.isFinite(ultimaNossa) || agoraMs - ultimaNossa > 12 * 3600000) return false;
    return true;
}
