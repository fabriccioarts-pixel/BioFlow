// ============================================================================
// Paciente que adia ("vou dar um tempinho", "vou pensar") e retorno combinado.
// Caso real de 15/12/2026: a Nati aceitou o "vou dar um tempinho" na hora,
// ofereceu "posso te mandar uma mensagem no início do mês que vem?" e a
// paciente respondeu com 👍. Reação não faz a IA responder, então o retorno
// nunca foi programado e ninguém ia chamar a paciente.
//
// Só lógica pura (sem banco, sem rede): test/ia-retorno.test.mjs.
// ============================================================================

export const WHATSAPP_AI_ADIAMENTO_RULE = `

REGRA QUANDO O PACIENTE ADIA ("vou dar um tempinho", "vou pensar", "depois eu vejo", "assim que der eu te chamo", "agora não dá"):
Adiar quase sempre esconde um motivo. NÃO aceite de primeira e NÃO ofereça te chamar depois logo na primeira vez.
1. Acolha em uma frase curta e faça UMA pergunta leve pra entender o motivo real, com opções. Ex.: "Claro, sem problema! Só pra eu entender e te ajudar melhor: é mais pelo investimento agora no fim do mês, pela agenda, ou você quer pensar com calma?"
2. Na resposta dele, trate O MOTIVO que ele disse, com o que está no contexto e nas ferramentas:
   - Investimento: mostre um caminho que caiba, só com valores e condições que existam (parcelamento sem juros da tabela, começar por uma região ou um pacote menor e deixar o resto pra depois, a consulta de avaliação). Se houver presente/condição do anúncio, lembre que vale pra quem começa. Nunca invente desconto.
   - Agenda: ofereça um período (manhã, tarde ou sábado) ou uma data mais à frente já marcada.
   - Quer pensar / conversar com alguém: pergunte qual dúvida ficou e tire essa dúvida.
3. Só se ele MANTIVER que quer esperar depois disso: proponha UMA data concreta pra você chamar ("posso te chamar no dia 5 de janeiro?") e, quando ele concordar, use agendar_retorno.
Uma tentativa só: se ele repetir que não dá agora, respeite e siga pro passo 3. Se ele disse claramente que não quer, não insista.`;

// Reação que vale como "sim" a uma pergunta nossa.
const POSITIVAS = new Set(['👍', '❤', '♥', '🥰', '😍', '🙏', '😊', '☺', '👏', '✅', '🤝', '😘', '💖', '💕', '🤎', '💗', '💓', '😁', '😀', '🙌', '👌', '💯', '😃', '🫶']);
export function ehReacaoPositiva(emoji) {
    // tira tom de pele e seletor de variação (👍🏽, ❤️)
    const base = String(emoji || '').replace(/[\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]/gu, '').trim();
    return POSITIVAS.has(base);
}

const ACAO_RE = /\b(te|lhe)\s+(mand(ar|o)|cham(ar|o)|escrev(er|o)|procur(ar|o)|chamo|lembr(ar|o)|aviso|avisar|retorn(ar|o))|\b(mand(ar|o)|enviar|envio)\s+(uma\s+)?(mensagem|msg)|\bentr(ar|o)\s+em\s+contato\b|\bretom(ar|o|amos)\b|\bvolt(ar|o|amos)\s+a\s+(falar|conversar)\b/i;
const QUANDO_RE = /\b(m[eê]s\s+que\s+vem|pr[oó]xim[oa]\s+(m[eê]s|semana)|semana\s+que\s+vem|in[ií]cio\s+d[oe]|come[cç]o\s+d[oe]|final\s+d[oe]|fim\s+d[oe]|dia\s+\d{1,2}|\d{1,2}\/\d{1,2}|amanh[ãa]|depois\s+d[aoe]s?|ap[oó]s|janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|segunda|ter[cç]a|quarta|quinta|sexta|s[áa]bado|feriados?|festas|ano\s+novo|virada)\b/i;

// Mensagem NOSSA que propõe chamar o paciente depois e pergunta se pode.
export function ehPropostaDeRetorno(texto) {
    const t = String(texto || '');
    if (!/\?/.test(t)) return false;
    return ACAO_RE.test(t) && QUANDO_RE.test(t);
}

// "05/01 às 09:30" (schedFmtBr) -> "no dia 05/01"
export function mensagemDeConfirmacao(nome, dataHoraBr) {
    const primeiro = String(nome || '').trim().split(/\s+/)[0] || '';
    const dia = String(dataHoraBr || '').split(/\s|,/)[0];
    const quando = /^\d{2}\/\d{2}$/.test(dia) ? `no dia ${dia}` : 'na data que combinamos';
    return `Combinado${primeiro ? ', ' + primeiro : ''}! 🤎 Te chamo ${quando}, então. Se antes disso surgir qualquer dúvida, é só me chamar por aqui.`;
}

// Pedido pro Gemini transformar a proposta em data/hora/mensagem do agendar_retorno.
export function pedidoDeRetorno({ proposta, nome, procedimento }) {
    return `A clínica propôs ao paciente: "${String(proposta || '').slice(0, 500)}". O paciente concordou (reagiu com um joinha). Programe esse retorno.
Responda SÓ um JSON: {"data":"AAAA-MM-DD","hora":"HH:MM","mensagem":"...","motivo":"...","procedimento":"..."}
- data: o dia que a proposta indica, num dia útil (segunda a sábado). "Início do mês que vem" = dia útil entre 1 e 3 do mês seguinte (evite 1º de janeiro). Nunca domingo, no máximo 60 dias à frente.
- hora: a que a proposta disser; senão 09:30.
- mensagem: curta, chamando pelo primeiro nome${nome ? ` (${String(nome).split(/\s+/)[0]})` : ''}, retomando o combinado${procedimento ? ` sobre ${procedimento}` : ''} e terminando com uma pergunta fácil (ex.: período pra agendar). Sem preço.
- motivo: uma frase pra equipe com o que foi combinado.
- procedimento: o que ela procura, curto e em minúsculas, como ela falaria (ex.: "depilação a laser nas axilas"); vazio se não souber.`;
}

// Variáveis do template de retorno (fora da janela de 24h). Template de 1
// variável: só o nome (modo antigo). De 2 ou mais: nome e procedimento — por
// nome da variável quando o template usa variáveis nomeadas, senão na ordem.
const VAR_NOME_RE = /nome|name|cliente|costumer|customer|paciente/i;
const VAR_PROC_RE = /proc|servi|tratament|assunto|interesse/i;
export function varsDoTemplateRetorno(varNames, { nome, procedimento }) {
    const n = String(nome || '').trim() || 'tudo bem';
    const p = String(procedimento || '').trim() || 'seu atendimento';
    const nomes = Array.isArray(varNames) ? varNames : [];
    const nomeadas = nomes.some(v => !/^\d+$/.test(String(v)));
    return nomes.map((v, i) => {
        if (nomeadas) {
            if (VAR_PROC_RE.test(v)) return p;
            if (VAR_NOME_RE.test(v)) return n;
        }
        return i === 0 ? n : i === 1 ? p : '-';
    });
}
