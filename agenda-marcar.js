// A Nati marcando horário de Taguatinga no Amigo. Só lógica pura (sem banco, sem
// rede): test/agenda-marcar.test.mjs. Quem chama é marcarHorarioParaIa (api-server.js).
//
// O modelo só PEDE a marcação; estas travas decidem. Nome e nascimento precisam ter
// sido escritos pelo paciente, e a hora precisa ter aparecido na conversa: assim um
// dado inventado nunca vira cadastro nem horário na agenda.

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function foneCanonico(tel) {
    let d = String(tel || '').replace(/\D/g, '');
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : '';
}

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

// Aparece na observação do atendimento dentro do Amigo. Sem emoji: campo de outro sistema.
export const OBSERVACAO_NATI = 'AGENDADO PELA NATI (IA) - WhatsApp / CRM';
export const OBSERVACAO_SINAL = 'SINAL PENDENTE (conferir o Pix)';

// Consulta de avaliação estética: a Nati marca com o sinal pendente e a equipe confere
// o Pix depois (decisão da clínica, 14/12/2026). Exige "avaliação" no pedido: "consulta
// com a Dra. Erica" ou consulta médica não são ela.
export function ehConsultaAvaliacao(procedimento) {
    const p = norm(procedimento);
    return /\bavaliacao\b/.test(p) && !/ortomolecular|medic|nutri|capilar|online|esportiv|erica|julimar/.test(p);
}

// Mesmo formato do /api/agendar (tela da equipe).
export function montarAtendimento({ data, hora, vaga, nome, nascimento, phone, pacienteId, sinalPendente = false, placeId = 32337 }) {
    const [primeiro, ...resto] = nome.split(' ');
    const fone = String(phone || '').replace(/\D/g, '');
    return {
        start_date: `${data} ${hora}`,
        place_id: placeId,
        event_id: vaga.eventId,
        user_id: vaga.userId,
        observation: sinalPendente ? `${OBSERVACAO_SINAL} - ${OBSERVACAO_NATI}` : OBSERVACAO_NATI,
        patient: {
            ...(pacienteId ? { id: pacienteId } : {}),
            name: primeiro,
            last_name: pacienteId ? resto.join(' ') : `${resto.join(' ')} [MKT]`,
            cellphone: fone, contact_cellphone: fone, phone: fone,
            born: nascimento, email: ''
        }
    };
}

export const AGENDAR_TOOL_DECLARATION = {
    name: 'agendar_horario',
    description: 'MARCA de verdade o horário na agenda de TAGUATINGA. Só chame depois que o paciente escolheu um dia e horário livre E escreveu o nome completo e a data de nascimento. Não use pra injetáveis, Planaltina, remarcação ou cancelamento.',
    parameters: {
        type: 'OBJECT',
        properties: {
            procedimento: { type: 'STRING', description: 'O procedimento que O PACIENTE pediu nesta conversa, o mesmo usado em consultar_horarios ("consulta de avaliação" quando o que se agenda é a consulta).' },
            data: { type: 'STRING', description: 'AAAA-MM-DD do horário que o paciente escolheu.' },
            hora: { type: 'STRING', description: 'HH:MM do horário que o paciente escolheu.' },
            nome_completo: { type: 'STRING', description: 'Nome e sobrenome exatamente como o paciente escreveu.' },
            nascimento: { type: 'STRING', description: 'Data de nascimento que o paciente escreveu, em AAAA-MM-DD.' }
        },
        required: ['procedimento', 'data', 'hora', 'nome_completo', 'nascimento']
    }
};

export const WHATSAPP_AI_AGENDAR_RULE = `

MARCAR O HORÁRIO (ferramenta agendar_horario — vale mais que a regra AGENDA acima quando ela diz que você não marca e que a escolha do horário já é handoff):
- Vale SÓ em Taguatinga, pra procedimento com valor da tabela que você já informou (limpeza de pele, depilação a laser, botox, drenagem, consulta ortomolecular etc.) e pra consulta de avaliação estética (procedimento "consulta de avaliação"). Injetáveis, Planaltina, remarcar e cancelar continuam como antes: handoff com QUALIFICADO_SILENCIO, sem chamar agendar_horario.
- 1) Quando o paciente ESCOLHER o horário, não faça handoff: repita o procedimento que ele pediu, o dia e a hora ("Botox na terça (dia 22) às 11h, então") e peça, numa mensagem só, o nome completo e a data de nascimento dele, "pra eu já deixar marcado". ANTES de pedir, releia a conversa inteira: se ele já escreveu algum dos dois (mesmo pra outra pessoa da equipe, mesmo muitas mensagens atrás), use o que ele escreveu e peça só o que falta; se já escreveu os dois, não peça nada e vá pro passo 2. Pedir de novo um dado que ele já mandou é erro grave.
- 2) Com os dois dados escritos por ele, chame agendar_horario. Nunca chame com dado que ele não escreveu.
- 3) agendado: true → confirme em uma mensagem curta: procedimento, dia e hora, e o endereço de Taguatinga. Aqui (e só aqui) pode dizer "agendado". NÃO escreva QUALIFICADO_SILENCIO e não faça outra pergunta de agendamento.
- CONSULTA DE AVALIAÇÃO (vale mais que a regra do sinal acima, que manda o Pix antes de marcar): siga os mesmos passos 1 e 2, SEM falar do Pix ainda. Quando agendar_horario devolver agendado: true com sinal_pendente: true, chame enviar_pix com tipo "sinal" e o valor da consulta. Na mensagem final: diga que o horário ficou reservado (dia, hora e endereço), explique a taxa de reserva (regra TAXA DE RESERVA abaixo) e peça o comprovante aqui. Nunca diga que o pagamento foi recebido. Na ÚLTIMA linha, sozinha, QUALIFICADO_SILENCIO (a equipe confere o Pix). Se agendado for false, NÃO mande o Pix.
- Se depois de marcado o paciente disser que o procedimento, o dia ou qualquer dado está errado, você NÃO consegue corrigir: nunca diga que ajustou, trocou ou corrigiu. Peça desculpa, diga que vai verificar a correção e faça o handoff (QUALIFICADO_SILENCIO).
- agendado: false → NUNCA diga que marcou. motivo "horario_ocupado": diga que esse horário não está mais disponível (sem inventar o porquê) e ofereça as "opcoes" devolvidas; se não vier nenhuma, faça o handoff. "data_alem_da_agenda": a data é longe e a equipe é quem confirma; NUNCA diga que está ocupado ou preenchido, diga que vai confirmar esse horário e faça o handoff. "falta_nome_completo" ou "falta_nascimento": peça só esse dado. "procedimento_diferente": você mandou um procedimento que não foi falado na conversa; releia o que o paciente pediu e chame de novo com o certo, sem comentar com ele. Qualquer outro motivo: faça o handoff (um minutinho pra confirmar + QUALIFICADO_SILENCIO), sem explicar o motivo.`;

// Pedido da doutora (áudios de 14/12/2026): cobrar só depois do horário escolhido,
// falar da procura alta e explicar remarcação e devolução. Vai depois da regra de
// marcar. A ordem também é travada no código (enviar_pix em api-server.js).
export const WHATSAPP_AI_TAXA_RESERVA_RULE = `

TAXA DE RESERVA E PROCURA ALTA (vale mais que qualquer instrução acima sobre o sinal da consulta):
- ORDEM: primeiro o paciente escolhe o dia e o horário; a cobrança vem só DEPOIS, pra reservar aquele horário. Nunca mande nem peça o sinal antes disso. Em Planaltina, onde você não marca, faça o handoff pra ver os horários SEM cobrar e sem chamar enviar_pix: a equipe cobra quando o horário for escolhido.
- Chame o sinal de "taxa de reserva". Ela existe SÓ na consulta de avaliação, é o próprio valor da consulta (não é um valor a mais) e é abatida do procedimento como já combinado. Procedimento com valor da tabela não tem taxa.
- PROCURA ALTA: ao oferecer os horários, e de novo ao explicar a taxa, diga com leveza que a procura está alta e os horários são preenchidos rápido (por isso a clínica já reserva). Uma frase curta de cada vez, com palavras diferentes. Nunca invente número de vagas ou de pessoas, nem "última vaga" ou prazo pra pagar, e não pressione.
- REMARCAR E CANCELAR: junto com a taxa, tranquilize em uma frase: se precisar remarcar, é só avisar até 24 horas antes do horário que não paga de novo; se precisar cancelar, a clínica devolve o valor. O prazo de 24 horas é da remarcação: não diga que ele vale pro cancelamento. Se o paciente quiser remarcar faltando menos de 24 horas, ou perguntar o que acontece nesse caso, ou em quanto tempo e como o valor volta, não invente nem diga que ele perde o valor: faça o handoff pra equipe responder.
- Exemplo depois de marcar: "Prontinho, reservei quarta (dia 23) às 10h pra você 🤎 Como a procura está bem alta, a gente trabalha com uma taxa de reserva de R$ 150,00, que é o próprio valor da consulta. Se precisar remarcar, é só avisar até 24 horas antes que não paga de novo, e se precisar cancelar a gente devolve 😊"
- Se o paciente pedir pra remarcar ou cancelar, responda com acolhimento, confirme essa regra se ele pagou a taxa, e faça o handoff (QUALIFICADO_SILENCIO). Não diga que já remarcou, cancelou ou devolveu.`;
