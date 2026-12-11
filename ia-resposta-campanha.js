// Resposta a uma campanha (disparo de template) — regra da Nati.
//
// Caso real (Leandro, 10/12/2026): a campanha dizia "tenho uma pergunta rápida
// para você. Posso te perguntar?". Ele respondeu "qual a pergunta?" e a Nati
// mandou, em 8 segundos, "como está a sua pele?" + "o que você mais gostaria de
// melhorar no seu rosto hoje? ... pode até me mandar uma foto". Ficou com cara
// de "tem algo errado com a sua cara" e ele respondeu com figurinha de careta.
//
// Este bloco entra no prompt só quando a conversa visível começou por um
// template da clínica e o paciente acabou de responder a ele.

// Quantas mensagens do paciente depois do template ainda contam como "acabou de
// responder à campanha". Depois disso a conversa já andou e vale o fluxo normal.
export const CAMPANHA_MAX_RESPOSTAS = 3;

function textoDe(msg) {
    return String(msg || '');
}

// Nome do template de uma mensagem gravada no histórico, ou '' se não for template.
export function nomeDoTemplate(mensagem) {
    const t = textoDe(mensagem);
    const m = t.match(/_Template: ([^\n]+?)_[ \t]*(?:\n|$)/) || t.match(/Template enviado: \*([^*\n]+)\*/);
    return m ? m[1].trim() : '';
}

// Corpo do template sem o cabeçalho "📋 _Template: nome_".
function corpoDoTemplate(mensagem) {
    return textoDe(mensagem)
        .replace(/^.*?_Template: [^\n]+?_[ \t]*\n?/s, '')
        .replace(/^.*?Template enviado: \*[^*\n]+\*\s*/s, '')
        .trim();
}

// rows: histórico em ordem cronológica { direction: 'in'|'out', message }.
// Devolve { template, texto, respostas } quando o paciente está respondendo a
// uma campanha; senão null.
export function respostaACampanha(rows) {
    const lista = Array.isArray(rows) ? rows : [];
    let idx = -1;
    for (let i = lista.length - 1; i >= 0; i--) {
        if (lista[i].direction === 'out' && nomeDoTemplate(lista[i].message)) { idx = i; break; }
    }
    if (idx < 0) return null;
    // A conversa tem que ter COMEÇADO pelo template: se o paciente já tinha
    // falado antes (ex.: template de retorno no meio de um atendimento), ele já
    // contou o que quer e esta regra não se aplica.
    if (lista.slice(0, idx).some(r => r.direction === 'in')) return null;
    const respostas = lista.slice(idx + 1).filter(r => r.direction === 'in').map(r => textoDe(r.message)).filter(Boolean);
    if (!respostas.length || respostas.length > CAMPANHA_MAX_RESPOSTAS) return null;
    return { template: nomeDoTemplate(lista[idx].message), texto: corpoDoTemplate(lista[idx].message), respostas };
}

export function respostaCampanhaRule(rows) {
    const c = respostaACampanha(rows);
    if (!c) return '';
    const cortar = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
    return `

[RESPOSTA A UMA CAMPANHA] O paciente está respondendo a uma mensagem de campanha que a clínica mandou ("${c.template}"):
"${cortar(c.texto.replace(/\s+/g, ' '), 400)}"
Vale mais que qualquer instrução do contexto sobre como abrir a conversa ou conduzir o atendimento:
- Entregue EXATAMENTE o que a campanha prometeu (ex.: "uma pergunta rápida" é UMA pergunta), em UMA mensagem só, curta e leve. Nada de segunda mensagem com outra pergunta: espere ele responder.
- NÃO suponha que ele tem um problema ou algo a corrigir: não pergunte "o que mais te incomoda", "o que você gostaria de melhorar no rosto/corpo", não fale em "região", "queixa" ou "imperfeição". Pergunte de forma aberta e positiva, ex.: "como você daria nota pra sua pele hoje, de 0 a 10?" ou "como anda sua pele ultimamente?".
- NÃO peça foto e não use a ferramenta de imagem agora. Foto só depois que ele mesmo contar uma queixa estética e ela ajudar a orientar, e mesmo assim como opção ("se quiser").
- Não ofereça procedimento, valor nem agendamento nesta resposta, a não ser que ele pergunte.
- Se ele respondeu só com figurinha, emoji ou risada, entre na brincadeira em poucas palavras e refaça a pergunta de um jeito ainda mais leve, sem cobrar resposta.`;
}
