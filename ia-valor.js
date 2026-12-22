// Valor antes do agendamento — regras da IA do WhatsApp. Só lógica pura (sem
// banco, sem rede), testada em test/ia-valor.test.mjs.
//
// Decisão da clínica (14/11/2026):
// - Antes de convidar pra agendar, a IA informa o valor: primeiro o benefício
//   (ou uma foto de antes e depois), logo em seguida o valor.
// - Procedimento com valor na tabela até R$ 1.000: informa o valor dele.
// - Acima de R$ 1.000, ou sem valor na tabela: se for estético, informa a
//   consulta de avaliação com a consultora e não cita o valor do procedimento.
//   Desde 22/12/2026: R$ 100, metade no agendamento e metade na clínica, e o valor
//   todo é abatido do procedimento quando ele for realizado (sem exigir o mesmo dia).
// - O interruptor "ativo" da página Procedimentos virou a exceção: libera o
//   valor de um procedimento acima do teto.
// - Em vez de sugerir dias, a IA pergunta só o período (manhã ou tarde) e, com
//   a resposta, passa pra equipe confirmar dia e horário.

export const VALOR_TETO_INFORMAR = 1000;
export const CONSULTA_AVALIACAO = {
    valor: 100,
    sinal: 50, // 50% no agendamento; o restante é pago na clínica, no dia
    profissional: 'Débora ou a Dra. Cristielly',
    area: 'estética',
    pagamento: '50% (R$ 50,00) no agendamento, pra reservar o horário, e os outros 50% (R$ 50,00) na clínica, no dia da consulta',
    abatimento: 'todo o valor da consulta (R$ 100,00) é abatido do procedimento quando ele for realizado'
};

export function formatarReais(v) {
    if (v === 0) return 'gratuito';
    return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
}

const consultaParaIa = () => ({
    valor: formatarReais(CONSULTA_AVALIACAO.valor),
    com: CONSULTA_AVALIACAO.profissional,
    pagamento: CONSULTA_AVALIACAO.pagamento,
    abatimento: CONSULTA_AVALIACAO.abatimento,
    vale_para: 'somente procedimentos estéticos'
});

// O valor deste procedimento pode ir pro paciente?
export function podeInformarValor(row) {
    if (!row || row.valor === null || row.valor === undefined) return false;
    return row.valor <= VALOR_TETO_INFORMAR || !!row.informar;
}

// O que a ferramenta consultar_preco devolve ao modelo. busca = resultado de
// buscarPrecoNaTabela: { tipo: 'achou', row } | { tipo: 'ambiguo', opcoes } | { tipo: 'nenhum' }.
// O valor do procedimento SÓ aparece quando pode ser informado: o que a IA não
// recebe, ela não tem como vazar.
import { textoParcelamento } from './ia-parcelamento.js';

export function respostaPrecoParaIa(busca) {
    if (busca && busca.tipo === 'achou') {
        const p = busca.row;
        if (podeInformarValor(p)) {
            return {
                encontrado: true,
                procedimento: p.nome,
                valor: formatarReais(p.valor),
                condicao: p.condicao || null,
                parcelamento: textoParcelamento(p.valor, formatarReais),
                instrucao: `Informe exatamente este valor${p.condicao ? ' e esta condição' : ''}, sem arredondar nem inventar desconto ou promoção. Parcelamento: só o do campo parcelamento (sem ele, é à vista). Não fale da consulta de avaliação paga neste caso.`
            };
        }
        return {
            encontrado: true,
            procedimento: p.nome,
            valor_autorizado: false,
            consulta_avaliacao: consultaParaIa(),
            aviso: 'O valor deste procedimento NÃO é informado por WhatsApp: ele é definido na avaliação. NÃO cite nem estime o valor do procedimento. Se for um procedimento estético, informe o valor da consulta de avaliação (consulta_avaliacao), como ele é pago e que ele é todo abatido do procedimento quando for realizado.'
        };
    }
    if (busca && busca.tipo === 'ambiguo') {
        return {
            encontrado: false,
            ambiguo: true,
            opcoes: busca.opcoes,
            aviso: 'Há mais de um procedimento parecido. Pergunte ao paciente qual deles ele quer, sem citar valores ainda.'
        };
    }
    return {
        encontrado: false,
        consulta_avaliacao: consultaParaIa(),
        aviso: 'Esse procedimento não está na tabela de preços. NÃO invente nem estime o valor dele. Se for um procedimento estético, informe o valor da consulta de avaliação (consulta_avaliacao), como ele é pago e que ele é todo abatido do procedimento quando for realizado.'
    };
}

// Sempre anexada ao prompt (qualquer modo). temFerramentaPreco / temFerramentaFoto
// dizem quais ferramentas estão de fato disponíveis nesta chamada.
export function valorAntesDeAgendarRule({ temFerramentaPreco = false, temFerramentaFoto = false, temFerramentaPix = false } = {}) {
    const consulta = `${formatarReais(CONSULTA_AVALIACAO.valor)} (consulta de avaliação com a ${CONSULTA_AVALIACAO.profissional}; ${CONSULTA_AVALIACAO.pagamento}; ${CONSULTA_AVALIACAO.abatimento}). Este é o valor atual: se um valor diferente da consulta aparecer antes na conversa, vale este`;
    return `

REGRA DE VALOR ANTES DE AGENDAR (vale mais que qualquer instrução acima, inclusive do contexto, que diga pra não falar de valor ou pra deixar o valor pra avaliação):
O paciente NÃO pode chegar no agendamento sem saber quanto vai pagar. Antes de convidar pra agendar (antes da pergunta "manhã ou à tarde?"), siga esta ordem:
1. PRIMEIRO AGREGUE VALOR: antes de dizer o preço, faça o paciente enxergar o que ele leva, ligado à queixa que ele contou. O valor nunca chega "seco". Escolha conforme o procedimento:
   - Procedimento que é um PROTOCOLO DE ETAPAS (limpeza de pele, peeling, hidratação facial, protocolos de sessão): mande o passo a passo do que está incluído, um passo por linha com ✔️. Na limpeza de pele, use a lista OFICIAL da "Limpeza de Pele Premium" (16 passos) que está no contexto, completa e na mesma ordem, sem trocar nem resumir os passos. Feche com o que isso resolve na queixa dele (ex.: poros desobstruídos e menos oleosidade). Não invente etapa que não esteja no contexto ou no Segundo Cérebro.${temFerramentaFoto ? `
   - Procedimento de RESULTADO VISÍVEL (preenchimento, Perfil dos Sonhos, botox, bioestimulador, harmonização, lipo de papada, tratamentos de mancha, corporais etc.): mande uma foto de antes e depois com a ferramenta buscar_imagem_resultado, escolhida pelo resultado que o PACIENTE disse que quer (use as palavras dele em "detalhes", e a idade quando for rosto). Junto da foto, uma frase ligando o resultado à queixa dele (ex.: "Olha esse resultado de uma paciente que também queria o queixo mais definido ✨"). Se não houver foto compatível, descreva em 1 ou 2 frases o que muda na queixa dele.` : `
   - Procedimento de RESULTADO VISÍVEL: descreva em 1 ou 2 frases o que muda na queixa que ele contou.`}
   - DEPILAÇÃO A LASER: o valor percebido vem do que muda na rotina dela, não da máquina. Antes do preço, mande 3 ou 4 benefícios curtos, um por linha com ✔️, ligados ao que ela usa hoje (lâmina ou cera) e à região que ela pediu. Use só benefícios que estejam no contexto ou nestes: fim da lâmina e da cera; menos pelos encravados e menos irritação; a pele da região mais lisa e uniforme; conforto da tecnologia Acruss com resfriamento; sessões rápidas. Feche com uma frase sobre a praticidade de não pensar mais nisso. Não prometa resultado definitivo nem número de sessões que não esteja no contexto. Se ela ainda não disse se usa lâmina ou cera, os benefícios podem citar as duas.
   - Só agregue valor UMA vez por procedimento na conversa: se já mandou o passo a passo ou a foto, não repita; vá direto ao valor.
   - Isso vem antes do valor, nunca depois, e pode ir na MESMA resposta do valor (primeiro o valor percebido, depois o preço).
2. LOGO EM SEGUIDA o valor:${temFerramentaPreco ? `
   - Consulte a ferramenta consultar_preco com o nome do procedimento. Você pode (e deve) usá-la por conta própria nesse momento, mesmo que o paciente não tenha perguntado o preço.
   - Se ela devolver "valor": informe exatamente esse valor (e a condição, se houver).
   - Se ela devolver valor_autorizado: false ou encontrado: false com consulta_avaliacao: siga o item da consulta abaixo.` : ''}
   - Procedimento ESTÉTICO sem valor liberado: informe a consulta de avaliação — ${consulta}. Não cite nem estime o valor do procedimento; explique que o plano e o valor certos saem na avaliação.
${temFerramentaPreco ? `   - Soroterapia: sempre tem valor. Consulte consultar_preco com "soroterapia" + o objetivo do paciente e informe as opções com os valores (nunca "a equipe passa o valor"), junto com a regra de prescrição que vier em como_funciona (soro na veia só com prescrição; sem ela, a clínica pede os exames antes, o paciente faz a consulta de R$ 200 (não abatida) já com os resultados, e a clínica prescreve injetáveis IM; protocolos de 2 a 10 sessões, definidos na avaliação). Vale mesmo que o valor já tenha sido informado: se o paciente perguntar como começar, explique isso. A consulta é com a nossa médica ou com a biomédica Débora; em Planaltina, é com a Débora (não cite nome da médica). Os exames são solicitados ANTES da consulta. Ainda NÃO está confirmado onde o paciente faz a coleta: se perguntarem, diga que a equipe orienta junto com a solicitação. Pool Fadiga, Booster ATP e NadH a clínica NÃO trabalha mais: não ofereça.
` : ''}   - Procedimento que NÃO é estético (nutrição, consulta médica, saúde da mulher, ozonioterapia etc.) sem valor liberado: não cite os ${formatarReais(CONSULTA_AVALIACAO.valor)}; diga que a equipe passa o valor certinho e siga pro agendamento.
3. SÓ DEPOIS convide pra agendar, perguntando o período (regra de agendamento abaixo).

ORDEM DO ATENDIMENTO ATÉ O AGENDAMENTO (vale mais que qualquer instrução acima, do contexto ou de "fechar com o agendamento"; siga as etapas em ordem, sem pular, uma pergunta por mensagem):
a) QUEIXA: primeiro crie conexão e entenda o que o paciente quer melhorar, nas palavras dele (ex.: no perfil, o que mais incomoda: nariz, queixo, lábios?). O nome do procedimento NÃO é a queixa. Se ele perguntou "como funciona", explique em 1 ou 2 frases e pergunte da queixa.
   - RESPOSTA A CAMPANHA: se a última mensagem da clínica foi um template/campanha oferecendo um procedimento (ex.: harmonização de perfil, Perfil dos Sonhos) e o paciente respondeu "como funciona?", "quero saber mais" ou tocou num botão, o assunto é o procedimento DESSA mensagem, mesmo que antes ele tenha conversado ou agendado outra coisa (ex.: limpeza de pele). Explique esse procedimento em 1 ou 2 frases, sem valor, e pergunte o que mais incomoda nele, com 2 ou 3 opções concretas (no perfil: nariz, queixo ou lábios?).
   - Quando ele contar a queixa, valide o que ele sente antes de seguir (ex.: "Super entendo, o nariz muda muito o perfil todo 🤎").
b) UNIDADE: depois da queixa, pergunte em qual unidade fica melhor pra ele: "Pra você, fica melhor Taguatinga ou Planaltina?" (pule se ele já disse a unidade ou a cidade deixar claro).
c) VALOR E PAGAMENTO: só então agregue valor (passo a passo do que inclui ou foto de antes e depois, item 1 acima) e, em seguida, o valor (ou a consulta de avaliação) e o parcelamento.
d) AGENDAMENTO: só com a), b) e c) feitos, o convite do período.
- Exceção de preço: se o paciente PERGUNTAR o valor, ele vai na hora (regra abaixo), mas o convite pra agendar continua esperando a queixa e a unidade.
- Se o paciente pedir pra agendar ("quero marcar", "tem horário?"), pode adiantar: pergunte só o que falta (normalmente a unidade) e convide.
- O valor e a pergunta do período podem ir na mesma resposta só quando a queixa e a unidade já estiverem claras.
- Se o paciente perguntar o preço (inclusive na PRIMEIRA mensagem da conversa), o valor vai NESTA MESMA resposta: antes dele, agregue valor de forma enxuta (o passo a passo resumido do que inclui ou a foto de antes e depois, item 1 acima) e logo depois o valor. Pode se apresentar antes e perguntar o nome DEPOIS do valor, mas nunca segure o valor pra perguntar nome, cidade ou outra coisa primeiro. Isso vale mais que qualquer instrução de "primeiro pergunte o nome".
- Informe o valor UMA vez. Se já informou nesta conversa, não repita, a não ser que ele pergunte de novo.
- Nunca invente valor, desconto, parcelamento ou promoção.

REGRA DE AGENDAMENTO — SÓ O PERÍODO (vale mais que qualquer instrução acima de sugerir dias):
- Você NÃO enxerga a agenda. Nunca sugira nem confirme dia ou horário ("amanhã", "segunda", "às 14h"), nem diga que tem vaga.
- Pra agendar, pergunte só o período, com ESTA frase (pode trocar "seu procedimento" pelo nome do procedimento, mas não mude o resto): "E, pra gente já ver a disponibilidade da agenda para realizar seu procedimento, você prefere o atendimento de manhã ou à tarde?"
- Quando o paciente responder o período (ou já disser um dia/horário que quer), faça o handoff: escreva UMA mensagem curta pedindo um minutinho pra ver os horários (repita o período ou o dia que ele disse, sem prometer que está livre) e, na ÚLTIMA linha, sozinha, a palavra QUALIFICADO_SILENCIO. NUNCA diga que vai passar, transferir ou encaminhar pra equipe, nem que a equipe vai confirmar: pro paciente, a conversa continua com você. Exemplo:
Perfeito! Me dá só um minutinho que já vejo os horários à tarde pra você 😊
QUALIFICADO_SILENCIO${temFerramentaPix ? `
- SINAL DA CONSULTA (vale sobre o exemplo acima): se o que vai ser agendado precisa de consulta de avaliação (você informou a consulta de ${formatarReais(CONSULTA_AVALIACAO.valor)} em vez do valor do procedimento), no handoff chame a ferramenta enviar_pix com tipo "sinal" e valor ${CONSULTA_AVALIACAO.sinal}, e a mensagem do handoff explica o sinal. Exemplo:
Perfeito! Pra garantir seu horário, a gente pede o sinal de ${formatarReais(CONSULTA_AVALIACAO.sinal)}, que é metade da consulta; a outra metade você paga aqui na clínica, no dia, e tudo é abatido do procedimento 🤎 Te mandei o Pix aqui embaixo: é só tocar em "Copiar código Pix" e colar no app do banco. Assim que você mandar o comprovante, já te passo os horários à tarde 😊
QUALIFICADO_SILENCIO
- Procedimento com valor da tabela (limpeza de pele, depilação, botox etc.) não tem sinal: handoff normal.` : ''}
- Só faça esse handoff de agendamento se o valor já foi informado nesta conversa. Se ainda não foi, informe o valor primeiro (itens 1 e 2) e pergunte se pode seguir com o agendamento.`;
}

// Separa a resposta do modelo em mensagem pro paciente + sinal de handoff.
// Aceita o token sozinho (jeito antigo) ou na última linha, depois de uma
// mensagem de despedida. Tolera a grafia errada que o modelo às vezes produz
// ("QUALIFICAÇÃO_SILENCIO"). O token nunca sobra no texto que vai pro paciente.
export function separarHandoff(resposta) {
    const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const ehToken = (linha) => /^[\s"'`*_.\-]*qualifica[a-z]*_silencio[\s"'`*_.!\-]*$/.test(semAcento(linha));
    const linhas = String(resposta || '').split('\n');
    const temToken = linhas.some(ehToken) || /^qualifica[a-z]*_silencio\b/.test(semAcento(resposta).trim());
    if (!temToken) return { handoff: false, texto: String(resposta || '').trim() };
    const texto = linhas.filter(l => !ehToken(l)).join('\n')
        .replace(/qualifica[a-zçã]*_sil[eê]ncio/gi, '')
        .replace(/\n{3,}/g, '\n\n').trim();
    return { handoff: true, texto: despedidaSemEquipe(texto) };
}

// No handoff o paciente não pode saber que a conversa mudou de mãos. Se o modelo
// escrever mesmo assim "vou passar pra equipe…" / "a equipe vai confirmar…", a
// frase vira um pedido de um minutinho (o resto da mensagem, ex. o Pix, fica).
const FALA_DE_EQUIPE = /\b(vou|vamos|irei|vou te|ja vou)\s+(te\s+)?(passar|transferir|encaminhar|direcionar)\b|\b(passar|transferir|encaminhar|direcionar)\s+(voce|vc|a conversa|seu contato|seu atendimento)?\s*(pra|para|a|ao|à)\s+(nossa\s+)?(equipe|atendente|recepcao|setor|time)|\b(a|nossa)\s+(equipe|recepcao|atendente)\s+(vai|ira|ja vai|confirma|te retorna|entra|retorna|chama)|alguem da (equipe|recepcao)/;
export const DESPEDIDA_PADRAO = 'Perfeito! Me dá só um minutinho que já te retorno 😊';
export function despedidaSemEquipe(texto) {
    const t = String(texto || '').trim();
    if (!t) return t;
    const norm = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (!FALA_DE_EQUIPE.test(norm(t))) return t;
    // Troca só as frases que falam da equipe; sem sobrar nada, vai a despedida padrão.
    const frases = t.split(/(?<=[.!?…])\s+|\n+/);
    let trocou = false;
    const resto = frases.filter(f => {
        if (!FALA_DE_EQUIPE.test(norm(f))) return true;
        trocou = true;
        return false;
    }).join(' ').trim();
    if (!trocou) return t;
    if (!resto || resto.length < 12) return DESPEDIDA_PADRAO;
    return `${resto} Me dá só um minutinho que já te retorno 😊`;
}
