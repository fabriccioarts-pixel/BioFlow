import test from 'node:test';
import assert from 'node:assert/strict';
import { montarHistorico, periodoValido } from '../agenda-historico.js';

const at = (id, o = {}) => ({ id, start_date: '2026-12-16T14:00:00.000Z', status: 'scheduled', patient: { name: 'Ana Lima [MKT]', contact_cellphone: '(61) 99999-8888' }, user: { name: 'Estética' }, agenda_event: { name: 'Limpeza de Pele' }, ...o });
const nati = (id) => ({ attendance_id: String(id), phone: '5561999998888', data: '2026-12-17', hora: '10:00', nome: 'Ana Lima', procedimento: 'Limpeza de Pele', created_at: '2026-12-14 12:00:00' });

test('diz quem marcou: Nati, equipe pelo CRM ou direto no Amigo', () => {
    const r = montarHistorico({ atendimentos: [at(1), at(2), at(3)], daNati: [nati(1)], doCrm: [{ attendance_id: '2', agendado_por: 'carol' }] });
    assert.deepEqual(Object.fromEntries(r.map(i => [i.id, [i.por, i.por_nome]])), { 1: ['nati', 'Nati (IA)'], 2: ['crm', 'carol'], 3: ['amigo', ''] });
    assert.equal(r[0].paciente, 'Ana Lima');
});

test('cancelado aparece, bloqueio não, e o que a Nati marcou nunca some do histórico', () => {
    const r = montarHistorico({ atendimentos: [at(1, { canceled: true }), at(2, { agenda_event: { name: 'AGENDA BLOQUEADA' } })], daNati: [nati(9)], doCrm: [] });
    assert.deepEqual(r.map(i => [i.id, i.status_nome]), [['9', 'Fora da agenda'], ['1', 'Cancelado']]);
});

test('período', () => {
    assert.equal(periodoValido('2026-11-01', '2026-12-31'), true);
    for (const [a, b] of [['2026-12-31', '2026-11-01'], ['2026-01-01', '2026-12-31'], ['x', '2026-12-31'], [undefined, undefined]]) assert.equal(periodoValido(a, b), false);
});
