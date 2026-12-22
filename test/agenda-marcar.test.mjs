import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { semMarcaNati, telefoneAmigo, mesmoPrimeiroNome, quemAtende, PROTOCOLO_TAXA_PADRAO, protocoloJaEnviado, mesmoProcedimento, procedimentoFoiFalado, WHATSAPP_AI_TAXA_RESERVA_RULE, ehConsultaAvaliacao, validarDadosPaciente, horaFoiFalada, agendamentoDoFone, pacienteExistente, montarAtendimento, foneCanonico } from '../agenda-marcar.js';
import { motivoSemVaga, horariosLivres, vagaExata, somarDias } from '../agenda-livre.js';

const hoje = '2026-12-14';
const val = (nome, nascimento, ...textos) => validarDadosPaciente({ nome, nascimento, textos, hoje });

test('nome e nascimento só valem se o paciente escreveu', () => {
    for (const t of ['Maria da Silva 15/07/1994', 'maria da silva, 15.07.94', 'Maria da Silva nasci 15 de julho de 1994', 'MARIA DA SILVA 15071994', 'Maria da Silva 15 jul 94']) {
        assert.equal(val('Maria da Silva', '1994-07-15', t).ok, true, t);
    }
    assert.deepEqual(val('maria da silva', '1994-07-15', 'maria da silva', '15/7/1994'), { ok: true, nome: 'Maria da Silva', nascimento: '1994-07-15' });
    assert.equal(val('Maria Souza', '1994-07-15', 'Maria da Silva 15/07/1994').motivo, 'falta_nome_completo');
    assert.equal(val('Maria', '1994-07-15', 'Maria 15/07/1994').motivo, 'falta_nome_completo');
    assert.equal(val('Maria da Silva', '1990-01-01', 'Maria da Silva').motivo, 'falta_nascimento');
    assert.equal(val('Maria da Silva', '1994-07-16', 'Maria da Silva 15/07/1994').motivo, 'falta_nascimento');
    assert.equal(val('Maria da Silva', '1994-02-31', 'Maria da Silva 31/02/1994').motivo, 'falta_nascimento');
});

test('menor de idade fica com a equipe', () => {
    assert.equal(val('Ana Lima', '2008-12-15', 'Ana Lima 15/12/2008').motivo, 'menor_de_idade');
    assert.equal(val('Ana Lima', '2008-12-14', 'Ana Lima 14/12/2008').ok, true);
});

test('a hora precisa ter sido falada na conversa', () => {
    for (const t of ['tenho às 14h30', 'às 14:30', '14h e meia?', 'às 2 e meia', '14 e 30']) assert.equal(horaFoiFalada('14:30', [t]), true, t);
    for (const t of ['às 14h', 'dia 14/12', 'às 16:30']) assert.equal(horaFoiFalada('14:30', [t]), false, t);
    for (const t of ['às 16h', '16:00', 'as 16 horas', 'pode ser 16']) assert.equal(horaFoiFalada('16:00', [t]), true, t);
    for (const t of ['às 16h30', '16:30', 'dia 16/12']) assert.equal(horaFoiFalada('16:00', [t]), false, t);
});

const at = (o = {}) => ({ id: 1, start_date: '2026-12-16T14:00:00.000Z', end_date: '2026-12-16T15:30:00.000Z', status: 'scheduled', user: { id: 102962, name: 'Estética' }, agenda_event: { id: 7, name: 'Limpeza de Pele' }, patient: { id: 55, name: 'Maria Silva', contact_cellphone: '61999998888' }, ...o });

test('reconhece quem já tem horário ou cadastro, com ou sem 55 e nono dígito', () => {
    assert.equal(foneCanonico('5561999998888'), foneCanonico('6199998888'));
    assert.equal(agendamentoDoFone([at()], '556199998888').id, 1);
    assert.equal(agendamentoDoFone([at({ status: 'rescheduled' })], '5561999998888'), null);
    assert.equal(pacienteExistente([at()], '5561999998888', 'maria souza'), 55);
    assert.equal(pacienteExistente([at()], '5561999998888', 'Joana Silva'), null);
});

test('marca só vaga livre, com profissional e tipo certos, no formato do Amigo', () => {
    const historico = [];
    for (let i = 1; i <= 56; i++) { const d = somarDias(hoje, -i); historico.push(at({ start_date: `${d}T09:00:00.000Z`, end_date: `${d}T10:30:00.000Z` })); }
    const horario = [{ aberto: false }, ...Array(5).fill({ aberto: true, abre: '08:00', fecha: '18:00' }), { aberto: true, abre: '08:00', fecha: '12:00' }];
    const base = { historico, futuros: [at()], procedimento: 'limpeza de pele', data: '2026-12-16', hoje, agoraMin: 540, horario };
    assert.equal(vagaExata({ ...base, hora: '14:00' }), null);
    assert.equal(vagaExata({ ...base, hora: '15:00' }), null);
    assert.equal(vagaExata({ ...base, hora: '09:00', procedimento: 'consulta de avaliação' }), null);
    const vaga = vagaExata({ ...base, hora: '15:30' });
    assert.deepEqual([vaga.eventId, vaga.userId, vaga.duracao], [7, 102962, 90]);
    const p = montarAtendimento({ data: '2026-12-16', hora: '15:30', vaga, nome: 'Ana Lima', nascimento: '1994-07-15', phone: '5561977776666' });
    assert.deepEqual([p.start_date, p.place_id, p.event_id, p.user_id, p.patient_id], ['2026-12-16 15:30', 32337, vaga.eventId, vaga.userId, undefined]);
    assert.deepEqual(p.patient, { name: 'Ana Lima (Nati)', cellphone: '61977776666', contact_cellphone: '61977776666', phone: '61977776666', born: '1994-07-15', email: '' });
    const ja = montarAtendimento({ data: '2026-12-16', hora: '15:30', vaga, nome: 'Ana Lima', nascimento: '1994-07-15', phone: '5561977776666', pacienteId: 55 });
    assert.deepEqual([ja.patient_id, ja.patient], [55, undefined]);
});

test('consulta de avaliação: marca como Consulta Estética, com o sinal pendente na observação', () => {
    for (const p of ['consulta de avaliação', 'Avaliação estética']) assert.equal(ehConsultaAvaliacao(p), true, p);
    for (const p of ['consulta', 'consulta ortomolecular', 'avaliação nutricional', 'consulta com a Dra. Erica', 'avaliação capilar']) assert.equal(ehConsultaAvaliacao(p), false, p);
    const historico = [];
    for (let i = 1; i <= 56; i++) {
        const d = somarDias(hoje, -i);
        historico.push(at({ start_date: `${d}T09:00:00.000Z`, end_date: `${d}T10:00:00.000Z`, agenda_event: { id: 8, name: 'Avaliação Estética' } }));
        historico.push(at({ start_date: `${d}T10:00:00.000Z`, end_date: `${d}T11:00:00.000Z`, agenda_event: { id: 9, name: 'Consulta Estética' } }));
    }
    const horario = [{ aberto: false }, ...Array(5).fill({ aberto: true, abre: '08:00', fecha: '18:00' }), { aberto: true, abre: '08:00', fecha: '12:00' }];
    const vaga = vagaExata({ historico, futuros: [at()], procedimento: 'consulta de avaliação', data: '2026-12-16', hora: '09:00', hoje, agoraMin: 540, horario });
    assert.deepEqual([vaga.eventId, vaga.userId], [9, 102962]);
    const base = { data: '2026-12-16', hora: '09:00', vaga, nome: 'Ana Lima', nascimento: '1994-07-15', phone: '5561977776666' };
    assert.match(montarAtendimento({ ...base, sinalPendente: true }).observation, /^SINAL PENDENTE.*NATI/);
    assert.doesNotMatch(montarAtendimento(base).observation, /SINAL/);
});

test('taxa de reserva: cobra só depois do horário, com remarcação e devolução', () => {
    for (const re of [/a cobrança vem só DEPOIS/, /procura está alta/, /até 24 horas antes do horário, ele pode remarcar sem pagar de novo ou cancelar e a clínica devolve o valor/, /vale pros dois/, /Nunca invente número de vagas/]) assert.match(WHATSAPP_AI_TAXA_RESERVA_RULE, re);
    const api = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
    assert.match(api, /args\.tipo === 'sinal' && !agendou\?\.sinal_pendente && !jaAgendado\.avaliacao/);
});

test('só marca o procedimento da conversa (caso real: pediu botox, saiu limpeza de pele)', () => {
    const conversa = ['Quero agendar um botox', 'A linha horizontal da testa', 'suaviza e deixa a pele mais lisinha'];
    assert.equal(procedimentoFoiFalado('limpeza de pele', conversa), false);
    assert.equal(procedimentoFoiFalado('Botox', conversa), true);
    assert.equal(procedimentoFoiFalado('toxina botulínica', conversa), true);
    assert.equal(procedimentoFoiFalado('Depilação a Laser', ['quero depilar a axila']), true);
    assert.equal(procedimentoFoiFalado('Consulta Ortomolecular', ['quero uma consulta', 'a limpeza']), false);
    assert.equal(procedimentoFoiFalado('consulta de avaliação', ['a consulta fica R$ 150,00']), true);
});

test('horário já marcado só conta como "já marcado" se for o mesmo procedimento', () => {
    assert.equal(mesmoProcedimento('Limpeza de Pele', 'Botox'), false);
    assert.equal(mesmoProcedimento('Botox', 'botox'), true);
    assert.equal(mesmoProcedimento('Consulta Estética', 'consulta de avaliação'), true);
});

test('vaga exata aceita hora fora da grade de 30 min, e data longe não vira "ocupado"', () => {
    const historico = [];
    for (let i = 1; i <= 56; i++) { const d = somarDias(hoje, -i); historico.push(at({ start_date: `${d}T09:00:00.000Z`, end_date: `${d}T10:00:00.000Z` })); }
    const horario = [{ aberto: false }, ...Array(5).fill({ aberto: true, abre: '08:00', fecha: '18:00' }), { aberto: true, abre: '08:00', fecha: '12:00' }];
    const base = { historico, procedimento: at().agenda_event.name, data: '2026-12-16', hoje, agoraMin: 540, horario };
    const futuros = [at({ start_date: '2026-12-16T09:00:00.000Z', end_date: '2026-12-16T10:20:00.000Z' })];
    assert.ok(vagaExata({ ...base, futuros, hora: '10:20' }));
    assert.equal(vagaExata({ ...base, futuros, hora: '10:10' }), null);
    assert.equal(vagaExata({ ...base, futuros, hora: '07:50' }), null);
    assert.equal(vagaExata({ ...base, futuros, hora: '17:40' }), null);
    assert.equal(horariosLivres({ ...base, futuros, data: somarDias(hoje, 40) }).motivo, 'data_alem_da_agenda');
});

test('protocolo da taxa: conteúdo certo e não repete na conversa', () => {
    for (const re of [/R\$ 50,00, metade da consulta de avaliação \(R\$ 100,00\)/, /Não é uma cobrança a mais/, /quando você realizar/, /remarcar\?\* Avise até 24 horas antes/, /cancelar\?\* Avise até 24 horas antes e a gente devolve/]) assert.match(PROTOCOLO_TAXA_PADRAO, re);
    assert.equal(protocoloJaEnviado(PROTOCOLO_TAXA_PADRAO, ['Oi', PROTOCOLO_TAXA_PADRAO.replace(/\*/g, '')]), true);
    assert.equal(protocoloJaEnviado(PROTOCOLO_TAXA_PADRAO, ['a taxa de reserva é de R$ 150,00']), false);
});

test('Dra. Débora: quarta e quinta em Planaltina, resto da semana em Taguatinga, e recusa com o motivo certo', () => {
    const debora = { id: 71736, name: 'Dra. Débora Neres de Oliveira Meneses' };
    const ev = { id: 9, name: 'Consulta Estética' };
    const historico = [];
    for (let i = 1; i <= 56; i++) {
        const d = somarDias(hoje, -i);
        historico.push(at({ start_date: `${d}T09:00:00.000Z`, end_date: `${d}T10:00:00.000Z`, agenda_event: ev }));
        if (new Date(d + 'T12:00Z').getUTCDay() === 2) historico.push(at({ start_date: `${d}T09:00:00.000Z`, end_date: `${d}T09:30:00.000Z`, agenda_event: ev, user: debora }));
    }
    const horario = [{ aberto: false }, ...Array(5).fill({ aberto: true, abre: '08:00', fecha: '18:00' }), { aberto: true, abre: '08:00', fecha: '12:00' }];
    const marcado = (d, o = {}) => at({ start_date: `${d}T10:00:00.000Z`, end_date: `${d}T10:30:00.000Z`, agenda_event: ev, user: debora, ...o });
    // 15 ter, 16 qua, 17 qui, 18 sex, 19 sáb, 21 seg
    const futuros = ['2026-12-15', '2026-12-18', '2026-12-19', '2026-12-21'].map(d => marcado(d)).concat(['2026-12-16', '2026-12-17'].map(d => marcado(d, { user: { id: 102962, name: 'Estética' } })));
    const b = { historico, futuros, procedimento: 'consulta de avaliação', profissional: 'Dra. Débora', hoje, agoraMin: 540, horario };
    for (const data of ['2026-12-15', '2026-12-18', '2026-12-19', '2026-12-21']) assert.equal(vagaExata({ ...b, data, hora: '09:00' })?.userId, 71736, data);
    for (const data of ['2026-12-16', '2026-12-17']) {
        assert.equal(vagaExata({ ...b, data, hora: '09:00' }), null);
        assert.equal(motivoSemVaga({ ...b, data }), 'profissional_em_planaltina');
        assert.equal(horariosLivres({ ...b, data }).profissional_em_planaltina_nesse_dia, true);
    }
    assert.equal(vagaExata({ ...b, data: '2026-12-15', hora: '10:00' }), null);
    assert.equal(motivoSemVaga({ ...b, data: '2026-12-15' }), 'horario_ocupado');
    assert.equal(motivoSemVaga({ ...b, data: '2026-12-22' }), 'dia_a_confirmar');
    assert.equal(motivoSemVaga({ ...b, data: '2026-12-20' }), 'clinica_fechada');
    // Sábado em Goiânia continua fora
    const goiania = at({ start_date: '2026-12-19T08:00:00.000Z', end_date: '2026-12-19T09:00:00.000Z', agenda_event: { id: 1, name: 'AGENDA BLOQUEADA' }, patient: { name: 'Atendimento em Goiânia' }, user: debora });
    assert.equal(vagaExata({ ...b, futuros: [...futuros, goiania], data: '2026-12-19', hora: '09:00' }), null);
    assert.equal(horariosLivres({ ...b, profissional: 'Dra. Fulana' }).motivo, 'profissional_fora_da_agenda');
});

test('com quem marcar: protocolo Bee é com a Dra. Débora; Cristielly é a agenda Estética', () => {
    const bee = [{ dir: 'out', t: 'a gente tem o protocolo Porcelain Bee®, que faz o clareamento' }];
    assert.equal(quemAtende({ procedimento: 'consulta de avaliação', textos: bee }), 'Dra. Débora');
    assert.equal(quemAtende({ procedimento: 'consulta de avaliação', profissional: 'Cristiely', textos: bee }), 'Dra. Débora');
    assert.equal(quemAtende({ procedimento: 'Remove bee', textos: [] }), 'Dra. Débora');
    assert.equal(quemAtende({ procedimento: 'botox', textos: bee }), '');
    assert.equal(quemAtende({ procedimento: 'consulta ortomolecular', textos: bee }), '');
    assert.equal(quemAtende({ procedimento: 'botox', textos: [{ dir: 'in', t: 'quero com a Débora' }] }), 'Dra. Débora');
    assert.equal(quemAtende({ procedimento: 'botox', textos: [{ dir: 'in', t: 'com a cristiely' }] }), 'Dra. Cristielly');
    const historico = [];
    for (let i = 1; i <= 56; i++) { const d = somarDias(hoje, -i); historico.push(at({ start_date: `${d}T09:00:00.000Z`, end_date: `${d}T10:00:00.000Z`, agenda_event: { id: 5, name: 'Botox' } })); }
    const horario = [{ aberto: false }, ...Array(6).fill({ aberto: true, abre: '08:00', fecha: '18:00' })];
    const r = horariosLivres({ historico, futuros: [at({ start_date: '2026-12-16T09:00:00.000Z', end_date: '2026-12-16T10:00:00.000Z' })], procedimento: 'botox', profissional: 'Cristiely', hoje, agoraMin: 540, horario });
    assert.deepEqual([r.encontrado, r.profissional], [true, 'Dra. Cristielly']);
});

test('harmonização facial, perfiloplastia e preenchimento labial são com a Dra. Débora', () => {
    const q = (t) => quemAtende({ procedimento: 'consulta de avaliação', textos: [{ dir: 'in', t }] });
    for (const t of ['quero harmonização facial', 'quanto custa a perfiloplastia?', 'preenchimento labial', 'queria preencher os lábios', 'fazer preenchimento na boca']) assert.equal(q(t), 'Dra. Débora', t);
    for (const t of ['Quero saber sobre tratamentos para o rosto (HIPRO, botox, lábios).', 'harmonização de glúteos', 'preenchimento de olheira']) assert.equal(q(t), '', t);
    assert.equal(quemAtende({ procedimento: 'preenchimento labial', textos: [] }), 'Dra. Débora');
});

test('depilação a laser é sempre na agenda Estética', () => {
    assert.equal(quemAtende({ procedimento: 'Depilação a Laser', profissional: 'Dra. Débora', textos: [{ dir: 'in', t: 'com a Débora' }] }), 'Estética');
});

test('telefone e nome no formato do Amigo', () => {
    for (const [a, b] of [['556196351852', '61996351852'], ['5561996351852', '61996351852'], ['61996351852', '61996351852'], ['556133334444', '6133334444'], ['(61) 99635-1852', '61996351852']]) assert.equal(telefoneAmigo(a), b);
    assert.equal(mesmoPrimeiroNome('Fabricio Rodrigues Alves', 'Fabrício R. Alves'), true);
    assert.equal(mesmoPrimeiroNome('Maria', 'Joana'), false);
});

test('marca "(Nati)" sai do nome antes de virar mensagem', () => {
    assert.equal(semMarcaNati('Ana Lima (Nati)'), 'Ana Lima');
    assert.equal(semMarcaNati('Natália Nati'), 'Natália Nati');
    assert.equal(semMarcaNati(undefined), '');
    assert.equal(mesmoPrimeiroNome('Ana Lima (Nati)', 'Ana Lima'), true);
});
