import test from 'node:test';
import assert from 'node:assert/strict';
import { vagasDoAmigo, horariosLivres, vagaExata, vagaParaEquipe, combinadosComoAgenda } from '../agenda-livre.js';
import { montarHistorico } from '../agenda-historico.js';
import { agendamentoDoFone } from '../agenda-marcar.js';

const horario = Array.from({ length: 7 }, (_, d) => ({ aberto: d !== 0, abre: '08:00', fecha: '18:00' }));
const futuros = Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(2026, 11, 14 + i)).toISOString().slice(0, 10))
    .map((d, i) => ({ id: i, start_date: `${d}T17:00:00.000Z`, end_date: `${d}T17:30:00.000Z`, status: 'scheduled', user: { id: 1, name: 'Outra' }, agenda_event: { name: 'X' }, patient: { name: 'Ana', contact_cellphone: '61911112222' } }));
const base = { historico: [], futuros, procedimento: 'preenchimento labial', profissional: 'Dra. Débora', hoje: '2026-12-14', agoraMin: 600, horario, amigo: vagasDoAmigo([]) };
const comb = { id: 3, phone: '556196351852', data: '2026-12-15', hora: '08:00', duracao: 120, procedimento: 'Preenchimento labial', profissional: 'Dra. Débora Neres de Oliveira Meneses', nome: 'Joana Silva', nascimento: '1991-03-12', created_at: '2026-12-14 16:00:00' };

test('sem agenda liberada no Amigo, oferece pela rotina e avisa que a equipe lança', () => {
    const r = horariosLivres({ ...base, periodo: 'manha' });
    assert.deepEqual([r.encontrado, r.equipe_lanca, r.opcoes[0].data], [true, true, '2026-12-15']);
    assert.equal(vagaExata({ ...base, data: '2026-12-15', hora: '08:00' }), null);
    assert.equal(vagaParaEquipe({ ...base, data: '2026-12-15', hora: '08:00' }).userId, 71736);
    assert.equal(vagaParaEquipe({ ...base, data: '2026-12-16', hora: '08:00' }), null); // Planaltina
});

test('se o Amigo abriu aquele dia, vale só a lista dele', () => {
    const amigo = vagasDoAmigo([{ date: '2026-12-15', slotsByUser: [{ user: { id: 71736 }, slots: [{ start: '14:00' }] }] }]);
    assert.equal(vagaParaEquipe({ ...base, amigo, data: '2026-12-15', hora: '08:00' }), null);
    assert.equal(horariosLivres({ ...base, amigo, periodo: 'tarde' }).equipe_lanca, undefined);
});

test('combinado segura a vaga pra outra pessoa', () => {
    const f = futuros.concat(combinadosComoAgenda([comb]));
    assert.equal(vagaParaEquipe({ ...base, futuros: f, data: '2026-12-15', hora: '09:00' }), null);
    assert.ok(vagaParaEquipe({ ...base, futuros: f, data: '2026-12-15', hora: '10:00' }));
    assert.equal(agendamentoDoFone(f, '5561996351852').combinado, true);
});

test('aba mostra "Lançar no Amigo" até a equipe lançar', () => {
    const i = montarHistorico({ atendimentos: futuros, combinados: [comb] }).find(x => x.status === 'a_lancar');
    assert.deepEqual([i.status_nome, i.observacao], ['Lançar no Amigo', 'nascimento 12/03/1991']);
    const lancado = { ...futuros[1], id: 99, patient: { name: 'Joana', contact_cellphone: '61996351852' } };
    assert.equal(montarHistorico({ atendimentos: [...futuros, lancado], combinados: [comb] }).some(x => x.status === 'a_lancar'), false);
});

test('Dr. Julimar: dia sem nenhum paciente dele não é oferecido', () => {
    const J = { id: 71734, name: 'Dr. Julimar de Meneses Barbosa' };
    const cons = (d, h) => ({ id: d + h, start_date: `${d}T${h}:00.000Z`, end_date: `${d}T${h.slice(0, 2)}:20:00.000Z`, status: 'scheduled', user: J, agenda_event: { id: 176894, name: 'Consulta Ortomolecular' }, patient: { name: 'Ana' } });
    const historico = ['2026-11-17', '2026-11-24', '2026-12-01', '2026-12-08'].map(d => cons(d, '09:00'));
    const r = horariosLivres({ ...base, historico, futuros: futuros.concat(cons('2026-12-22', '09:00')), procedimento: 'consulta ortomolecular', profissional: '', periodo: 'manha' });
    assert.deepEqual([r.equipe_lanca, r.opcoes.map(o => o.data)], [true, ['2026-12-22']]);
    // só tem paciente de manhã: a tarde não é oferecida
    const tarde = horariosLivres({ ...base, historico, futuros: futuros.concat(cons('2026-12-22', '09:00')), procedimento: 'consulta ortomolecular', profissional: '', periodo: 'tarde' });
    assert.equal(tarde.encontrado, false);
});
