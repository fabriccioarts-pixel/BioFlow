// A Nati marcando horário de Taguatinga no Amigo. Só lógica pura (sem banco, sem
// rede): test/agenda-marcar.test.mjs. Quem chama é marcarHorarioParaIa (api-server.js).
//
// O modelo só PEDE a marcação; estas travas decidem. Nome e nascimento precisam ter
// sido escritos pelo paciente, e a hora precisa ter aparecido na conversa: assim um
// dado inventado nunca vira cadastro nem horário na agenda.

import { ehInjetavelDaEnfermagem } from './agenda-livre.js';
import { CONSULTA_AVALIACAO, formatarReais } from './ia-valor.js';

// Consulta de avaliação estética: valor, sinal no agendamento e restante na clínica.
const CONSULTA = formatarReais(CONSULTA_AVALIACAO.valor);
const SINAL = formatarReais(CONSULTA_AVALIACAO.sinal);
const RESTANTE = formatarReais(CONSULTA_AVALIACAO.valor - CONSULTA_AVALIACAO.sinal);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function foneCanonico(tel) {
    let d = String(tel || '').replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : '';
}

// Telefone como o Amigo guarda: DDD + 9 + número, sem o 55. O WhatsApp manda celular de
// DF sem o 9 ("556196351852" -> "61996351852").
export function telefoneAmigo(tel) {
    let d = String(tel || '').replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    return d.length === 10 && /[6-9]/.test(d[2]) ? d.slice(0, 2) + '9' + d.slice(2) : d;
}
// "(Nati)" no fim do nome dos pacientes novos: único jeito de ver DENTRO do Amigo quem ela
// marcou (a API não aceita observação). Tirado antes de o nome virar mensagem ou formulário.
export const MARCA_NATI = '(Nati)';
export const semMarcaNati = (nome) => String(nome || '').replace(/\s*\(Nati\)/gi, '').replace(/\s*CORTESIA LASER/g, '').trim();

// Cortesia da depilação a laser (aprovada pela Dra. em 18/12/2026): 1ª sessão de
// axila ou buço grátis pra quem nunca fez laser aqui, 1 por CPF. O Amigo ignora a
// observação, então a marca vai no nome do cadastro novo, no aviso e na aba Agendamentos.
export const MARCA_CORTESIA = 'CORTESIA LASER';
export const CORTESIA_TAG = 'CORTESIA 1ª sessão';
export const OBSERVACAO_CORTESIA = 'CORTESIA: 1ª sessão de axila ou buço GRÁTIS (não cobrar). Só pra quem nunca fez laser na clínica, 1 por CPF: conferir o CPF no cadastro. Apresentar os pacotes na sessão.';
export function ehCortesiaLaser(procedimento) {
    const p = norm(procedimento);
    return /\b(depila|laser)/.test(p) && /\b(axila|axilas|buco)\b/.test(p) && !/virilha|perna|linha alba|gluteo|perianal|barba|costas|braco|abdomen|rosto|face/.test(p);
}
export const mesmoPrimeiroNome = (a, b) => !!norm(a) && norm(a).split(' ')[0] === norm(b).split(' ')[0];

// textos: o que o PACIENTE escreveu. Devolve { ok, nome, nascimento } ou { ok: false, motivo }.
export function validarDadosPaciente({ nome, nascimento, textos, hoje }) {
    const tudo = (textos || []).map(norm).join(' \n ');
    const partes = String(nome || '').trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
    const escritas = new Set(tudo.split(/[^a-z]+/));
    if (partes.filter(p => p.length > 1).length < 2 || !partes.every(p => escritas.has(norm(p).replace(/[^a-z]/g, '')))) {
        return { ok: false, motivo: 'falta_nome_completo' };
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(nascimento || '').trim());
    const dt = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (!m || dt.getUTCMonth() !== +m[2] - 1 || +m[1] < 1900 || m[0] >= hoje) return { ok: false, motivo: 'falta_nascimento' };
    const [, a, mes, d] = m;
    const sep = '[\\s/.\\-]*(?:de\\s+)?';
    const re = new RegExp(`(?<!\\d)0?${+d}${sep}(?:0?${+mes}|${MESES[+mes - 1]}|${MESES[+mes - 1].slice(0, 3)})${sep}(?:${a}|${a.slice(2)})(?!\\d)`);
    if (!re.test(tudo)) return { ok: false, motivo: 'falta_nascimento' };
    const idade = +hoje.slice(0, 4) - +a - (hoje.slice(5) < `${mes}-${d}` ? 1 : 0);
    if (idade < 18) return { ok: false, motivo: 'menor_de_idade' };
    return { ok: true, nome: partes.map(p => (p === p.toLowerCase() || p === p.toUpperCase()) && p.length > 3 ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p).join(' '), nascimento: m[0] };
}

// A hora marcada foi falada na conversa (oferecida pela Nati ou pedida pelo paciente)?
export function horaFoiFalada(hora, textos) {
    const [h, m] = String(hora || '').split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return false;
    // "14h30", "14:30", "14h e meia", "2 e meia", "16 horas", "16" (mas não "16/12")
    const re = /(?<![\d/:])(\d{1,2})(?:\s*(?:horas?|hs?|:)\s*(?:e\s*)?(\d{2}|meia)?|\s*e\s*(\d{2}|meia))?(?![\d/])/g;
    return (textos || []).some(t => [...norm(t).matchAll(re)].some(x => {
        const min = x[2] || x[3] || '0';
        return (Number(x[1]) === h || Number(x[1]) + 12 === h) && (min === 'meia' ? 30 : Number(min)) === m;
    }));
}

// O procedimento que a Nati quer marcar apareceu na conversa? Em 14/12/2026 ela marcou
// limpeza de pele numa conversa só de botox. Compara pela palavra que distingue o
// procedimento ("limpeza", "botox"), não pelas genéricas ("pele", "laser").
const GENERICAS = new Set(['pele', 'facial', 'corporal', 'laser', 'consulta', 'sessao', 'estetica', 'tratamento', 'aplicacao', 'para', 'com']);
const radical = (p) => p.slice(0, 6);
export function procedimentoFoiFalado(procedimento, textos) {
    const p = norm(procedimento), tudo = (textos || []).map(norm).join(' \n ');
    if (ehConsultaAvaliacao(p)) return /avalia|consulta/.test(tudo);
    if (/\bbotox\b|\btoxina\b/.test(p)) return /botox|toxina/.test(tudo);
    const ps = p.split(/[^a-z0-9]+/).filter(x => x.length > 2);
    const fortes = ps.filter(x => x.length > 3 && !GENERICAS.has(x));
    const ditas = tudo.split(/[^a-z0-9]+/).map(radical);
    return (fortes.length ? fortes : ps).some(x => ditas.includes(radical(x)));
}

// O horário que o paciente já tem é deste mesmo procedimento?
export function mesmoProcedimento(nomeNoAmigo, procedimento) {
    if (ehConsultaAvaliacao(procedimento)) return /avaliacao|consulta estetica/.test(norm(nomeNoAmigo));
    return norm(nomeNoAmigo) === norm(procedimento);
}

// Próximo horário que esse telefone já tem marcado (remarcado/cancelado não conta).
export function agendamentoDoFone(futuros, phone) {
    const alvo = foneCanonico(phone);
    if (!alvo) return null;
    return (futuros || []).filter(a => !a.canceled && !['canceled', 'rescheduled', 'done', 'missed'].includes(a.status)
        && foneCanonico(a.patient?.contact_cellphone || a.patient?.cellphone || a.patient?.phone) === alvo)
        .sort((x, y) => (x.start_date < y.start_date ? -1 : 1))[0] || null;
}

// Cadastro que o paciente já tem no Amigo: mesmo telefone E mesmo primeiro nome (o
// telefone pode ser de mãe e filha).
export function pacienteExistente(atendimentos, phone, nome) {
    const alvo = foneCanonico(phone), primeiro = norm(nome).split(' ')[0];
    const a = (atendimentos || []).find(x => x.patient?.id && alvo
        && foneCanonico(x.patient.contact_cellphone || x.patient.cellphone || x.patient.phone) === alvo
        && norm(x.patient.name).split(' ')[0] === primeiro);
    return a ? a.patient.id : null;
}

// Enviado como "observation", mas a API do Amigo NÃO tem esse campo e ignora (visto em
// 14/12/2026: lá aparece o texto padrão da integração). Quem marcou e o sinal pendente
// ficam na aba Agendamentos e no aviso do CRM. Mantido caso o Amigo passe a aceitar.
export const OBSERVACAO_NATI = 'AGENDADO PELA NATI (IA) - WhatsApp / CRM';
export const OBSERVACAO_SINAL = 'SINAL PENDENTE (conferir o Pix)';

// SÁBADO SÓ COM SINAL (escala 5x2, pedido da clínica em 18/12/2026): todo horário de
// sábado reserva com sinal. Mínimo de R$ 50, abatido do procedimento. Consulta de
// avaliação segue com o sinal dela (metade da consulta) e preenchimento labial com a
// taxa de R$ 150; não somam com o de sábado.
// A 1ª sessão cortesia do laser não entra: é de graça, não tem do que abater.
export const SINAL_SABADO = 50;
export const TAXA_LABIO = 150;
export const ehSabado = (data) => /^\d{4}-\d{2}-\d{2}$/.test(String(data || '')) && new Date(`${data}T12:00:00Z`).getUTCDay() === 6;
export function sinalDoAgendamento({ data, avaliacao = false, labio = false, cortesia = false }) {
    if (labio) return TAXA_LABIO;
    if (avaliacao) return CONSULTA_AVALIACAO.sinal;
    if (ehSabado(data) && !cortesia) return SINAL_SABADO;
    return null;
}
// Protocolo da taxa pro sinal do sábado: troca só as linhas do valor e do abatimento.
// Qual explicação vai: a do lábio, a da consulta ou a do sábado. Decide pelo procedimento
// e não pelo valor: o sinal da consulta e o de sábado são os dois R$ 50.
export const protocoloDaTaxa = (texto, { labio = false, avaliacao = false, sinal = null } = {}) =>
    labio ? protocoloTaxaLabio(texto) : sinal && !avaliacao ? protocoloTaxaSabado(texto) : texto;
export const protocoloTaxaSabado = (texto) => String(texto || '')
    .replace(/^(.*\*Valor:\*).*$/m, `$1 R$ ${SINAL_SABADO},00. Aos sábados todo horário é reservado com esse sinal, e ele já faz parte do valor do procedimento.`)
    .replace(/^(.*\*Volta pra você:\*).*$/m, `$1 os R$ ${SINAL_SABADO},00 são 100% abatidos do valor do procedimento. Você paga só o restante no dia.`);

export const WHATSAPP_AI_SINAL_SABADO_RULE = `

SÁBADO SÓ COM SINAL (vale mais que "os outros procedimentos não têm taxa" e que a regra do Pix sobre procedimento com valor da tabela):
- Todo horário de SÁBADO, de qualquer procedimento, é reservado com um sinal de no mínimo R$ ${SINAL_SABADO},00, abatido do valor do procedimento. A consulta de avaliação continua com o sinal dela (${SINAL}, metade da consulta) e o preenchimento labial com a taxa de R$ ${TAXA_LABIO},00: o de sábado não soma com eles. A 1ª sessão cortesia do laser não tem sinal.
- Quando o paciente ESCOLHER um horário de sábado, na MESMA mensagem em que pede o nome e o nascimento, avise em uma frase: "Aos sábados, pra reservar o horário, tem um sinal de R$ ${SINAL_SABADO},00, que é abatido do valor do procedimento". Não fale disso ao oferecer horários de segunda a sexta.
- Se ele não quiser pagar sinal, ofereça um horário de segunda a sexta (sem sinal), sem pressionar.
- O resto é igual à TAXA DE RESERVA acima: a cobrança vem só depois do horário escolhido (e confirmado, quando quem lança é a equipe), remarcar ou cancelar com 24 horas de antecedência, e em agendar_horario com agendado: true e sinal_pendente: true chame enviar_pix com tipo "sinal" e o valor de "sinal" que a ferramenta devolveu.`;

// Consulta de avaliação estética: a Nati marca com o sinal pendente e a equipe confere
// o Pix depois (decisão da clínica, 14/12/2026). Exige "avaliação" no pedido: "consulta
// com a Dra. Erica" ou consulta médica não são ela.
export function ehConsultaAvaliacao(procedimento) {
    const p = norm(procedimento);
    return /\bavaliacao\b/.test(p) && !/ortomolecular|medic|nutri|capilar|online|esportiv|erica|julimar/.test(p);
}

// Com quem marcar (regra da clínica, 14/12/2026): protocolo próprio ("... Bee"),
// harmonização facial, perfiloplastia e preenchimento labial são com a
// Dra. Débora, inclusive a avaliação dele; o resto segue o pedido do paciente.
// textos: [{ dir: 'in' | 'out', t }], a conversa recente. '' = quem tiver vaga.
// "lábios" sozinho não conta: está na mensagem automática do link da bio.
const PROTOCOLO_PROPRIO = /\b(harmone|porcelain|remove|lips)\s?bee\b|\bbee\b|\bharmonizacao (facial|jovem|do rosto)|protocolo harmonizacao|perfiloplastia|\bpreench\w* (labial|(d?[aeo]s? |n[ao]s? |meus? )*(labios?|boca))\b/;
export function quemAtende({ procedimento, profissional, textos }) {
    const p = norm(procedimento);
    if (ehInjetavelDaEnfermagem(p)) return 'Enfermagem';
    if (/\bdepila/.test(p)) return 'Estética';
    if (PROTOCOLO_PROPRIO.test(p)) return 'Dra. Débora';
    if (/\b(avaliacao|consulta)\b/.test(p) && !/ortomolecular|medic|nutri|capilar|online/.test(p) && (textos || []).some(x => PROTOCOLO_PROPRIO.test(norm(x.t)))) return 'Dra. Débora';
    const pedido = String(profissional || '').trim();
    if (pedido) return pedido;
    // O paciente falou num nome e o modelo esqueceu de mandar: vale o pedido dele.
    const fala = (textos || []).filter(x => x.dir === 'in').map(x => norm(x.t)).join(' \n ');
    return /\bdebora\b/.test(fala) ? 'Dra. Débora' : /\bcristi\w*/.test(fala) ? 'Dra. Cristielly' : '';
}

// Mesmo formato do /api/agendar (tela da equipe).
export function montarAtendimento({ data, hora, vaga, nome, nascimento, phone, pacienteId, sinalPendente = false, cortesia = false, placeId = 32337 }) {
    const fone = telefoneAmigo(phone);
    const obs = sinalPendente ? `${OBSERVACAO_SINAL} - ${OBSERVACAO_NATI}` : OBSERVACAO_NATI;
    return {
        start_date: `${data} ${hora}`,
        place_id: placeId,
        event_id: vaga.eventId,
        user_id: vaga.userId,
        observation: cortesia ? `${OBSERVACAO_CORTESIA} - ${obs}` : obs,
        // Já tem cadastro: só o id, sem mexer nos dados dele. Novo: nome inteiro em "name"
        // (o Amigo não tem campo de sobrenome e ignora "last_name").
        ...(pacienteId ? { patient_id: pacienteId } : {
            patient: { name: `${nome} ${MARCA_NATI}${cortesia ? ' ' + MARCA_CORTESIA : ''}`, cellphone: fone, contact_cellphone: fone, phone: fone, born: nascimento, email: '' }
        })
    };
}

export const AGENDAR_TOOL_DECLARATION = {
    name: 'agendar_horario',
    description: 'MARCA de verdade o horário na agenda de TAGUATINGA. Só chame depois que o paciente escolheu um dia e horário livre E escreveu o nome completo e a data de nascimento. Soroterapia e injetáveis só se o paciente já disse que tem a prescrição médica. Não use pra Planaltina, remarcação ou cancelamento.',
    parameters: {
        type: 'OBJECT',
        properties: {
            procedimento: { type: 'STRING', description: 'O procedimento que O PACIENTE pediu nesta conversa, o mesmo usado em consultar_horarios ("consulta de avaliação" quando o que se agenda é a consulta).' },
            profissional: { type: 'STRING', description: 'O mesmo profissional usado em consultar_horarios, quando o paciente pediu um (ex.: "Dra. Débora"). Senão, não mande.' },
            data: { type: 'STRING', description: 'AAAA-MM-DD do horário que o paciente escolheu.' },
            hora: { type: 'STRING', description: 'HH:MM do horário que o paciente escolheu.' },
            nome_completo: { type: 'STRING', description: 'Nome e sobrenome exatamente como o paciente escreveu.' },
            nascimento: { type: 'STRING', description: 'Data de nascimento que o paciente escreveu, em AAAA-MM-DD.' },
            tem_prescricao: { type: 'BOOLEAN', description: 'Só pra soroterapia e injetáveis: true se o paciente DISSE nesta conversa que já tem a prescrição médica. Nunca deduza.' },
            cortesia_laser: { type: 'BOOLEAN', description: 'Depilação a laser: true quando o horário é a 1ª sessão GRÁTIS de axila ou de buço (cortesia pra quem nunca fez laser na Natuclinic). Mande o procedimento com a área ("depilação a laser axila" ou "depilação a laser buço").' }
        },
        required: ['procedimento', 'data', 'hora', 'nome_completo', 'nascimento']
    }
};

export const WHATSAPP_AI_AGENDAR_RULE = `

MARCAR O HORÁRIO (ferramenta agendar_horario — vale mais que a regra AGENDA acima quando ela diz que você não marca e que a escolha do horário já é handoff):
- Vale SÓ em Taguatinga, pra procedimento com valor da tabela que você já informou (limpeza de pele, depilação a laser, botox, preenchimento labial, drenagem, consulta ortomolecular etc.) e pra consulta de avaliação estética (procedimento "consulta de avaliação"). Os outros injetáveis, Planaltina, remarcar e cancelar continuam como antes: handoff com QUALIFICADO_SILENCIO, sem chamar agendar_horario.
- PREENCHIMENTO LABIAL: você MARCA, com procedimento "preenchimento labial" e profissional "Dra. Débora". Ao falar com o paciente, chame de preenchimento labial com a Dra. Débora. Tem TAXA DE RESERVA de R$ 150,00, abatida do valor do preenchimento. Quando ele escolher o horário, na MESMA mensagem em que você pede o nome e o nascimento, avise em uma frase: "Pra reservar, tem a taxa de R$ 150,00, que é abatida do valor do preenchimento". Depois de marcar, siga a regra da CONSULTA DE AVALIAÇÃO abaixo (enviar_pix tipo "sinal", valor 150, referente "Taxa de reserva - preenchimento labial", comprovante e QUALIFICADO_SILENCIO). Se perguntarem, a Dra. Débora avalia antes de aplicar.
- 1) Quando o paciente ESCOLHER o horário, não faça handoff: repita o procedimento que ele pediu, o dia e a hora ("Botox na terça (dia 22) às 11h, então") e peça, numa mensagem só, o nome completo e a data de nascimento dele, "pra eu já deixar marcado". ANTES de pedir, releia a conversa inteira: se ele já escreveu algum dos dois (mesmo pra outra pessoa da equipe, mesmo muitas mensagens atrás), use o que ele escreveu e peça só o que falta; se já escreveu os dois, não peça nada e vá pro passo 2. Pedir de novo um dado que ele já mandou é erro grave.
- 2) Com os dois dados escritos por ele, chame agendar_horario. Nunca chame com dado que ele não escreveu.
- 3) agendado: true → confirme em uma mensagem curta: procedimento, dia e hora, e o endereço de Taguatinga. Aqui (e só aqui) pode dizer "agendado". NÃO escreva QUALIFICADO_SILENCIO e não faça outra pergunta de agendamento.
- CONSULTA DE AVALIAÇÃO (vale mais que a regra do sinal acima, que manda o Pix antes de marcar): siga os mesmos passos 1 e 2, SEM falar do Pix ainda. Quando agendar_horario devolver agendado: true com sinal_pendente: true, chame enviar_pix com tipo "sinal" e o valor de "sinal" que a ferramenta devolveu (${SINAL}, metade da consulta). Na mensagem final: diga que o horário ficou reservado (dia, hora e endereço), avise que mandou logo abaixo como funciona a taxa de reserva e o Pix, e peça o comprovante aqui. Nunca diga que o pagamento foi recebido. Na ÚLTIMA linha, sozinha, QUALIFICADO_SILENCIO (a equipe confere o Pix). Se agendado for false, NÃO mande o Pix.
- Se depois de marcado o paciente disser que o procedimento, o dia ou qualquer dado está errado, você NÃO consegue corrigir: nunca diga que ajustou, trocou ou corrigiu. Peça desculpa, diga que vai verificar a correção e faça o handoff (QUALIFICADO_SILENCIO).
- agendado: false com combinado: true → o horário está COMBINADO, mas ainda não confirmado. Diga em uma mensagem curta que anotou o procedimento, o dia e a hora, e que vai confirmar esse horário e já retorna por aqui. NUNCA diga "agendado", "marcado", "reservado", "confirmado" ou "te esperamos". NÃO mande Pix nem cobre a taxa agora. Na ÚLTIMA linha, sozinha, QUALIFICADO_SILENCIO. Ex.: "Perfeito, Ana! Anotei aqui: consulta ortomolecular na terça (dia 22) às 9h. Vou confirmar esse horário e já te retorno 😊"
- agendado: false sem combinado → NUNCA diga que marcou. motivo "horario_ocupado": diga que esse horário não está disponível (nunca "acabou de ser preenchido" nem outro porquê) e ofereça as "opcoes" devolvidas; se não vier nenhuma, faça o handoff. "profissional_em_planaltina": nesse dia o profissional atende em Planaltina; explique isso e ofereça as "opcoes" de Taguatinga. "clinica_fechada": a clínica não abre nesse dia; ofereça as "opcoes". "dia_a_confirmar": NUNCA diga que está ocupado; diga que vai confirmar esse dia e faça o handoff. "data_alem_da_agenda": a data é longe e a equipe é quem confirma; NUNCA diga que está ocupado ou preenchido, diga que vai confirmar esse horário e faça o handoff. "precisa_de_prescricao": pergunte se ele já tem a prescrição médica do soro; sem ela não dá pra combinar. "precisa_de_avaliacao": esse procedimento começa pela consulta de avaliação; ofereça horário de consultar_horarios com procedimento "consulta de avaliação". "falta_nome_completo" ou "falta_nascimento": peça só esse dado. "procedimento_diferente": você mandou um procedimento que não foi falado na conversa; releia o que o paciente pediu e chame de novo com o certo, sem comentar com ele. Qualquer outro motivo: faça o handoff (um minutinho pra confirmar + QUALIFICADO_SILENCIO), sem explicar o motivo.`;

// Modo atual (pedido da clínica, 14/12/2026): a Nati NÃO marca em nenhum procedimento. Ela
// combina o horário e a equipe lança no Amigo. Vai por último no prompt porque corrige as
// regras de marcar e da taxa. Pra voltar a marcar sozinha: whatsapp_ai_lancamento = 'auto'.
export const WHATSAPP_AI_COMBINAR_RULE = `

QUEM LANÇA O HORÁRIO É A EQUIPE (vale mais que TODAS as regras acima sobre marcar, agendar, reservar e mandar o Pix da taxa):
- Vale pra TODO procedimento e consulta em Taguatinga, inclusive injetáveis e soroterapia: ofereça os horários de consultar_horarios e deixe o paciente escolher. Só faça o handoff antes disso se a ferramenta não devolver horário. Planaltina, remarcação e cancelamento continuam indo direto pra equipe.
- "consulta de avaliação" é SÓ pra procedimento ESTÉTICO (pele, rosto, corpo). Nunca a ofereça no lugar de soroterapia, injetável de vitamina, ortomolecular, nutrição, exame ou consulta médica: se consultar_horarios não achar um desses, não troque por outra coisa, faça o handoff.
- SOROTERAPIA E INJETÁVEIS são com a equipe de enfermagem. Antes de oferecer horário, é OBRIGATÓRIO o paciente ter respondido se já tem a prescrição médica do ativo ("quero agendar" não responde isso: pergunte de novo).
  * TEM prescrição: pergunte o período, chame consultar_horarios com procedimento "soroterapia" (ou o nome do injetável), ofereça e combine como nos outros. Peça também uma foto da prescrição por aqui, pra equipe conferir. Em agendar_horario mande tem_prescricao: true.
  * NÃO TEM: não ofereça horário de soro nem de consulta. Explique que primeiro a clínica manda a solicitação dos exames e depois vem a consulta, diga que já vai pedir pra te enviarem e faça o handoff (QUALIFICADO_SILENCIO).
- Quando ele escolher, peça numa mensagem só o que faltar do nome completo e da data de nascimento, "pra eu já deixar anotado" (nunca "marcado" nem "agendado").
- Com os dois dados, chame agendar_horario: aqui ela ANOTA o horário e avisa a equipe, não marca. Ela devolve combinado: true. Responda curto: anotei [procedimento], [dia] às [hora]; vou confirmar esse horário e já te retorno por aqui. NUNCA diga "agendado", "marcado", "reservado", "garantido", "confirmado" nem "te esperamos". Última linha, sozinha: QUALIFICADO_SILENCIO.
- TAXA DE RESERVA (consulta de avaliação, preenchimento labial e todo horário de SÁBADO, com o sinal mínimo de R$ 50): continue avisando que existe e explicando se perguntarem, mas NÃO mande o Pix da taxa: a cobrança vem depois que o horário for confirmado. Se ele pedir o Pix da taxa antes, diga que manda assim que confirmar o horário.`;

// Pedido da doutora (áudios de 14/12/2026): cobrar só depois do horário escolhido,
// falar da procura alta e explicar remarcação e devolução. Vai depois da regra de
// marcar. A ordem também é travada no código (enviar_pix em api-server.js).
export const WHATSAPP_AI_TAXA_RESERVA_RULE = `

TAXA DE RESERVA E PROCURA ALTA (vale mais que qualquer instrução acima sobre o sinal da consulta):
- ORDEM: primeiro o paciente escolhe o dia e o horário; a cobrança vem só DEPOIS, pra reservar aquele horário. Nunca mande nem peça o sinal antes disso. Em Planaltina, onde você não marca, faça o handoff pra ver os horários SEM cobrar e sem chamar enviar_pix: a equipe cobra quando o horário for escolhido.
- Chame o sinal de "taxa de reserva". Ela existe SÓ em dois casos. Na consulta de avaliação (${CONSULTA}), é metade do valor da consulta: ${SINAL} no agendamento, e os outros ${RESTANTE} a pessoa paga na clínica, no dia (não é um valor a mais). Todo o valor da consulta é abatido do procedimento quando ele for realizado, mesmo que não seja no mesmo dia. Se a pessoa preferir pagar a consulta inteira de uma vez, pode. No preenchimento labial, é de R$ 150,00 e já faz parte do valor do preenchimento: o paciente paga o restante no dia. Os outros procedimentos com valor da tabela (botox, limpeza de pele, depilação...) não têm taxa.
- PROCURA ALTA: ao oferecer os horários, diga com leveza que a procura está alta e os horários são preenchidos rápido (por isso a clínica já reserva). Uma frase curta. Nunca invente número de vagas ou de pessoas, nem "última vaga" ou prazo pra pagar, e não pressione.
- PROTOCOLO: a clínica tem uma mensagem pronta que explica a taxa inteira (valor, pra que serve, abatimento, remarcação e devolução). Ela sai SOZINHA logo depois da sua mensagem quando você manda o Pix da taxa: não repita essas explicações, só avise que está logo abaixo.
- DÚVIDA OU RESISTÊNCIA à taxa antes disso ("não entendi esse sinal", "tem que pagar antes?", "pago no dia", "mando mais perto", "e se eu não puder ir?", "é golpe?"): acolha e responda em uma ou duas frases curtas exatamente o que ele perguntou, chame enviar_protocolo_taxa e avise que está mandando abaixo certinho como funciona. Não discuta, não pressione, não ameace perder a vaga e não dispense a taxa nem ofereça desconto. Se a ferramenta disser ja_enviado, só responda a dúvida. Depois siga do ponto em que a conversa estava (se falta escolher o horário, volte a isso). Se ele recusar de vez, ou pedir pra pagar só no dia, diga que vai verificar e faça o handoff.
- REMARCAR E CANCELAR: avisando até 24 horas antes do horário, ele pode remarcar sem pagar de novo ou cancelar e a clínica devolve o valor. O prazo de 24 horas vale pros dois: sempre que falar de devolução, diga o prazo junto. Se o paciente quiser remarcar ou cancelar faltando menos de 24 horas, ou perguntar o que acontece nesse caso, ou em quanto tempo e como o valor volta, não invente nem diga que ele perde o valor: faça o handoff pra equipe responder.
- Exemplo depois de marcar: "Prontinho, reservei quarta (dia 23) às 10h pra você na unidade de Taguatinga (QNE 1, Lote 17/20, Loja 02) 🤎 Te mandei aqui embaixo como funciona a taxa de reserva e o Pix: é só tocar em "Copiar código Pix" e colar no app do banco. Depois me manda o comprovante por aqui 😊"
- Se o paciente pedir pra remarcar ou cancelar, responda com acolhimento, confirme essa regra se ele pagou a taxa, e faça o handoff (QUALIFICADO_SILENCIO). Não diga que já remarcou, cancelou ou devolveu.`;

// Mensagem de protocolo da taxa de reserva. O texto que vale é o da mensagem rápida
// "taxadereserva" do CRM (a clínica edita por lá, e a equipe usa o mesmo atalho);
// este é o padrão se ela for apagada.
export const PROTOCOLO_TAXA_ATALHO = 'taxadereserva';
// No preenchimento labial a taxa sai do valor do próprio preenchimento: troca só as duas
// linhas que falam da consulta; o resto segue o texto que a clínica editou.
export const protocoloTaxaLabio = (texto) => String(texto || '')
    .replace(/^(.*\*Valor:\*).*$/m, '$1 R$ 150,00. Já faz parte do valor do preenchimento labial, não é uma cobrança a mais.')
    .replace(/^(.*\*Volta pra você:\*).*$/m, '$1 os R$ 150,00 são 100% abatidos do valor do preenchimento. Você paga só o restante no dia.');
export const PROTOCOLO_TAXA_PADRAO = `*Como funciona a taxa de reserva* 🤎

✅ *Valor:* ${SINAL}, metade da consulta de avaliação (${CONSULTA}). Não é uma cobrança a mais: os outros ${RESTANTE} você paga na clínica, no dia.

✅ *Pra que serve:* deixar o horário reservado só pra você. A procura está alta e as vagas são preenchidas rápido.

✅ *Volta pra você:* os ${CONSULTA} da consulta são 100% abatidos do valor do procedimento quando você realizar.

✅ *Precisou remarcar?* Avise até 24 horas antes e você não paga de novo.

✅ *Precisou cancelar?* Avise até 24 horas antes e a gente devolve o valor.

O pagamento é por Pix, no nome da Natuclinic. Depois é só mandar o comprovante por aqui 😊`;

// Já foi mandada nesta conversa? Compara o começo, sem formatação nem emoji.
export function protocoloJaEnviado(texto, mensagensDaClinica) {
    const limpo = (s) => norm(s).replace(/[^a-z0-9]+/g, '');
    const alvo = limpo(texto).slice(0, 80);
    return !!alvo && (mensagensDaClinica || []).some(m => limpo(m).startsWith(alvo));
}

export const PROTOCOLO_TOOL_DECLARATION = {
    name: 'enviar_protocolo_taxa',
    description: 'Manda ao paciente a mensagem pronta da clínica que explica a taxa de reserva (consulta de avaliação ou preenchimento labial). Use quando ele não entender, questionar ou resistir à taxa/sinal. Não manda Pix.'
};
