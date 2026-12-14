import test from 'node:test';
import assert from 'node:assert/strict';
import { BIOESTIMULADOR, acharProcedimento, vagasDoAmigo, vagaExata, vagaParaEquipe } from '../agenda-livre.js';

const E = { id: 102962, name: 'Estética' };
const at = (d, i, f) => ({ id: d + i, status: 'scheduled', start_date: `${d}T${i}:00.000Z`, end_date: `${d}T${f}:00.000Z`, user: E, agenda_event: { id: 1, name: 'Botox' }, patient: { name: 'Ana' } });
const historico = ['2026-11-17', '2026-11-24', '2026-12-01', '2026-12-08'].map(d => at(d, '10:00', '11:00'));
const base = { historico, futuros: [at('2026-12-15', '10:00', '11:00')], procedimento: 'bioestimulador', hoje: '2026-12-14', agoraMin: 600, data: '2026-12-15',
    horario: Array.from({ length: 7 }, (_, d) => ({ aberto: d !== 0, abre: '08:00', fecha: '18:00' })), amigo: vagasDoAmigo([{ date: '2026-12-15', slotsByUser: [{ user: { id: 102962 }, slots: [{ start: '08:00' }, { start: '09:00' }] }] }]) };

test('bioestimulador: Cristielly e Débora, 1h30', () => {
    for (const p of ['bioestimulador', 'bioestimulador de colágeno', 'Bioestimulador Elleva Plus Face e Pescoço', 'bio estimulador injetável']) assert.equal(acharProcedimento(historico, p), BIOESTIMULADOR, p);
    const v = vagaExata({ ...base, hora: '08:00' });
    assert.deepEqual([v.profissional, v.duracao], ['Estética', 90]);
    assert.equal(vagaExata({ ...base, hora: '09:00' }), null); // 1h30 cruzaria com as 10h
    assert.equal(vagaParaEquipe({ ...base, profissional: 'Dra. Débora', hora: '09:00' }).userId, 71736);
    assert.equal(vagaExata({ ...base, profissional: 'Dra. Cristielly', hora: '08:00' }).userId, 102962);
});
