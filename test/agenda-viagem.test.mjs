import test from 'node:test';
import assert from 'node:assert/strict';
import { periodoDoRecado, comAusencias, lerRecado, horariosLivres, vagaParaEquipe, vagasDoAmigo } from '../agenda-livre.js';

const J = { id: 71734, name: 'Dr. Julimar de Meneses Barbosa' };
const bloq = (d, nome, i = '08:00', f = '08:20', user = J) => ({ id: 'b' + d, status: 'scheduled', start_date: `${d}T${i}:00.000Z`, end_date: `${d}T${f}:00.000Z`, user, agenda_event: { id: 212418, name: 'AGENDA BLOQUEADA' }, patient: { name: nome } });
const per = (d, nome, ...x) => { const p = periodoDoRecado(bloq(d, nome, ...x)); return p && `${p.de} ${p.ate}`; };

test('período escrito no bloqueio', () => {
    assert.equal(per('2026-12-21', 'Viagem até 05/01'), '2026-12-21 2027-01-05');
    assert.equal(per('2026-12-14', 'VIAGEM DE 26/12 A 05/01'), '2026-12-26 2027-01-05');
    assert.equal(per('2026-12-14', 'Férias 26/12/2026 até 05/01/2027'), '2026-12-26 2027-01-05');
    assert.equal(per('2026-12-21', 'Viagem de 26 a 30/12'), '2026-12-26 2026-12-30');
    assert.equal(per('2026-12-21', 'Viagem 26/12 - 30/12'), '2026-12-26 2026-12-30');
    assert.equal(per('2026-12-21', 'Viagem até dia 5'), '2026-12-21 2027-01-05');
    assert.equal(per('2026-12-21', 'Agenda fechada até 23/12', '08:00', '18:00'), '2026-12-21 2026-12-23');
});

test('recados que a equipe já usa continuam iguais', () => {
    for (const n of ['Atendimentos até 12:00h', 'kEREN NÃO ESTARÁ ATÉ ÀS 11H', 'JU ESTARÁ ATÉ ÀS 15:20', 'Laser em Taguatinga', 'Atendimento Taguatinga', 'Atendimentos Irão iniciar às 09:30', 'Atendimento em Goiânia', 'Viagem', 'Viagem até 45/99']) assert.equal(per('2026-12-21', n), null, n);
    assert.equal(lerRecado(bloq('2026-12-21', 'Viagem', '14:00', '18:00')).tipo, 'ausente');
});

const cons = (d, h) => ({ id: d + h, status: 'scheduled', start_date: `${d}T${h}:00.000Z`, end_date: `${d}T${h.slice(0, 2)}:20:00.000Z`, user: J, agenda_event: { id: 176894, name: 'Consulta Ortomolecular' }, patient: { name: 'Ana' } });
const historico = ['2026-11-17', '2026-11-24', '2026-12-01', '2026-12-08'].map(d => cons(d, '09:00'));
const marcados = ['2026-12-15', '2026-12-22', '2026-12-29', '2027-01-05', '2027-01-12'].map(d => cons(d, '09:00'));
const dias = (hist, fut) => {
    const futuros = comAusencias(hist, fut, '2026-12-14');
    const base = { historico: hist, futuros, hoje: '2026-12-14', agoraMin: 1000, procedimento: 'consulta ortomolecular', horario: Array.from({ length: 7 }, (_, d) => ({ aberto: d !== 0, abre: '08:00', fecha: '18:00' })), amigo: vagasDoAmigo([]) };
    assert.equal(!!vagaParaEquipe({ ...base, data: '2026-12-29', hora: '10:00' }), !fut.concat(hist).some(a => /viagem/i.test(a.patient.name)));
    return (horariosLivres({ ...base, periodo: 'manha' }).opcoes || []).map(o => o.data);
};

test('viagem: nenhum dia do período é oferecido, mesmo com paciente já marcado', () => {
    assert.deepEqual(dias(historico, marcados), ['2026-12-15', '2026-12-22', '2026-12-29']);
    assert.deepEqual(dias(historico, marcados.concat(bloq('2026-12-21', 'Viagem até 05/01'))), ['2026-12-15', '2027-01-12']);
    // lançado hoje pra uma viagem futura: hoje e amanhã continuam livres
    assert.deepEqual(dias(historico, marcados.concat(bloq('2026-12-15', 'Viagem de 21/12 a 05/01'))), ['2026-12-15', '2027-01-12']);
    // viagem que começou antes de hoje
    assert.deepEqual(dias(historico.concat(bloq('2026-12-10', 'Viagem até 05/01')), marcados), ['2027-01-12']);
});
