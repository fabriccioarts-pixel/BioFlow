// Anti-repetição da IA do WhatsApp. Só lógica pura (sem banco, sem rede), pra
// poder ser testada sozinha: test/ia-anti-repeticao.test.mjs.
//
// Caso real que motivou: a IA perguntou "manhã ou à tarde?", a paciente não
// respondeu e só pediu a localização; um minuto depois a IA refez a mesma
// pergunta com outras palavras e reescreveu o endereço que tinha acabado de
// mandar. Duas causas no prompt: (1) o contexto manda "sempre termine com uma
// pergunta" e o modo vendas manda fechar com "manhã ou tarde?", sem nenhuma
// exceção pra pergunta que já está na tela sem resposta; (2) nada dizia pra
// não repetir informação de uma resposta pra outra (a regra de formato só
// proibia repetir dentro da MESMA resposta).

export const FRASE_CONVITE_AGENDAMENTO = 'E, pra gente já ver a disponibilidade da agenda para realizar seu procedimento, você prefere o atendimento de manhã ou à tarde?';

// Sempre anexada, em qualquer modo.
export const WHATSAPP_AI_NAO_REPETIR_RULE = `

NÃO SE REPITA ENTRE UMA RESPOSTA E OUTRA (vale mais que qualquer instrução acima de terminar com pergunta ou de propor o próximo passo):
- Antes de responder, releia as SUAS últimas mensagens na conversa. O paciente já leu o que está lá.
- Pergunta sua que ficou sem resposta: se o paciente não respondeu e só pediu ou perguntou outra coisa, responda SÓ o que ele pediu agora e NÃO refaça a pergunta, nem com outras palavras. Ela continua na tela dele. Nesse caso a resposta termina SEM pergunta nenhuma. Exceção: o convite pra agendar, depois que você já respondeu outra coisa (ver [SUA ÚLTIMA PERGUNTA], quando houver): aí você retoma a condução.
- Informação que você acabou de dar (endereço, horário, formas de pagamento, explicação de procedimento): não escreva de novo. Só repita se o paciente pedir explicitamente de novo ou mostrar que não entendeu.
- Pedido de localização ("manda a localização", "me manda o mapa", "como chego"): se o contexto tiver o link do mapa da unidade, mande o link, numa mensagem curta. Se você já escreveu o endereço nas suas últimas mensagens, mande SÓ o link, sem reescrever o endereço. Se não houver link no contexto, passe o endereço uma única vez; nunca invente link.
- "Vou ver", "vou confirmar com fulano", "depois te falo": acolha em uma frase e espere. Não insista na mesma pergunta nas respostas seguintes.

CONDUZA, NUNCA DEIXE SOLTO (vale mais que qualquer instrução acima):
- Quem conduz pro agendamento é você; não deixe a decisão nas mãos do paciente. PROIBIDO: "quando quiser", "é só me avisar", "é só me chamar", "quando decidir, me fala", "fico à disposição", "qualquer dúvida estou aqui" e parecidas.
- Se a conversa esfriou (o paciente só reagiu ou não tem mais dúvida), conduza de volta com o convite do agendamento. Se ele disse que agora não dá, ofereça chamar numa data (REGRA DE RETORNO).`;

// Uma pergunta feita há mais tempo que isso pode ser retomada normalmente.
export const PERGUNTA_PENDENTE_MAX_HORAS = 12;

function textoDaMensagem(raw) {
    const s = String(raw || '').trim();
    if (!s || s.startsWith('[FILE:')) return '';
    return s;
}

// 'YYYY-MM-DD HH:MM:SS' (UTC, como o banco grava) -> ms. NaN se não der pra ler.
function tsParaMs(ts) {
    if (!ts) return NaN;
    return Date.parse(String(ts).replace(' ', 'T') + 'Z');
}

// Última frase interrogativa de um texto ("Sem problemas! Prefere manhã ou tarde?"
// -> "Prefere manhã ou tarde?").
export function extrairPergunta(texto) {
    const frases = String(texto || '').replace(/\s+/g, ' ').match(/[^.!?…]*\?+/g);
    if (!frases || !frases.length) return '';
    return frases[frases.length - 1].trim();
}

// rows: mensagens em ordem cronológica, { direction: 'in'|'out', message, timestamp }.
// Devolve a última pergunta que a clínica fez e o que o paciente escreveu
// depois dela, ou null se não há pergunta recente.
export function ultimaPerguntaFeita(rows, agoraMs = Date.now()) {
    const lista = Array.isArray(rows) ? rows : [];
    for (let i = lista.length - 1; i >= 0; i--) {
        const r = lista[i];
        if (r.direction !== 'out') continue;
        const pergunta = extrairPergunta(textoDaMensagem(r.message));
        if (!pergunta) continue;
        const feitaEm = tsParaMs(r.timestamp);
        if (Number.isFinite(feitaEm) && agoraMs - feitaEm > PERGUNTA_PENDENTE_MAX_HORAS * 3600 * 1000) return null;
        const depois = lista.slice(i + 1)
            .filter(x => x.direction === 'in')
            .map(x => textoDaMensagem(x.message))
            .filter(Boolean);
        // A clínica já respondeu alguma coisa depois da pergunta (ex.: mandou a
        // foto de antes e depois que o paciente pediu)? Então o desvio já foi
        // atendido e a pergunta pode ser retomada.
        const desvioAtendido = lista.slice(i + 1).some(x => x.direction === 'out');
        return { pergunta, depois, desvioAtendido };
    }
    return null;
}

// Bloco dinâmico do prompt: mostra à IA, com todas as letras, a pergunta que
// ela mesma já fez e o que o paciente escreveu depois. Quem decide se aquilo
// responde ou não a pergunta é o modelo — aqui só se garante que ele veja.
// Pergunta do convite pra agendar ("...manhã ou à tarde?").
export function ehConviteAgendamento(pergunta) {
    return /manh[ãa].*\btarde/i.test(String(pergunta || ''));
}

export function perguntaPendenteRule(rows, agoraMs = Date.now()) {
    const p = ultimaPerguntaFeita(rows, agoraMs);
    if (!p || !p.depois.length) return '';
    const cortar = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
    const falas = p.depois.slice(-4).map(t => `"${cortar(t, 200)}"`).join(' / ');
    return `

[SUA ÚLTIMA PERGUNTA] Você já perguntou ao paciente: "${cortar(p.pergunta, 300)}"
Depois disso ele escreveu: ${falas}
- Se isso RESPONDE a sua pergunta, siga a conversa a partir da resposta dele.
- Se NÃO responde (ele pediu outra coisa, fez outra pergunta ou disse que vai ver/confirmar depois), a pergunta continua pendente e visível pra ele: atenda só o que ele pediu agora, NÃO refaça essa pergunta nem uma parecida, e termine a resposta SEM pergunta.${ehConviteAgendamento(p.pergunta) && p.desvioAtendido ? `
- EXCEÇÃO (esta é o convite pra agendar e você JÁ respondeu outra coisa depois dela, então ele não está mais na tela como sua última mensagem): a regra de terminar SEM pergunta NÃO vale aqui. Responda o que ele pediu agora (curto) e, NA MESMA resposta, feche puxando pro próximo passo da ORDEM DO ATENDIMENTO (a etapa que ainda falta: queixa, unidade ou valor; com tudo isso feito, um pitch de agendamento): uma frase que puxe pro próximo passo usando o que ele acabou de contar (ex.: se ele quer fazer mais regiões, "Dá pra fazer tudo na mesma sessão" só se isso estiver documentado; senão, "Bora já garantir o seu horário?") e a pergunta do período. Não repita a frase do convite anterior palavra por palavra: varie (ex.: "Pra eu já ver um horário pra você, fica melhor de manhã ou à tarde?"). Se ele só reagiu ("legal", "ok", "entendi", "show", emoji), faça só esse pitch. Se ele disse que vai pensar/ver depois, acolha e siga a REGRA DE RETORNO (ofereça chamar numa data), sem deixar a decisão solta.` : ''}`;
}
