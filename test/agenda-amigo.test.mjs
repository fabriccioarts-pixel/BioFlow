import test from 'node:test';
import assert from 'node:assert/strict';
import { vagasDoAmigo, horariosLivres, vagaExata, motivoSemVaga } from '../agenda-livre.js';

const DEB = { id: 71736, name: 'Dra. Débora Neres de Oliveira Meneses' };
const horario = Array.from({ length: 7 }, (_, d) => ({ aberto: d !== 0, abre: '08:00', fecha: '18:00' }));
// um paciente de outra agenda por dia: a clínica abre
const futuros = Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(2026, 11, 14 + i)).toISOString().slice(0, 10))
    .map((d, i) => ({ id: i, start_date: `${d}T17:00:00.000Z`, end_date: `${d}T17:30:00.000Z`, status: 'scheduled', user: { id: 1, name: 'Outra' }, agenda_event: { name: 'X' }, patient: { name: 'Ana' } }));
const dia = (date, ...hs) => ({ date, slotsByUser: [{ user: DEB, slots: hs.map(start => ({ start })) }] });
const base = { historico: [], futuros, procedimento: 'preenchimento labial', profissional: 'Dra. Débora', hoje: '2026-12-14', agoraMin: 600, horario };

test('só oferece o que o Amigo libera, no minuto dele', () => {
    const amigo = vagasDoAmigo([dia('2026-12-15', '08:20', '09:00'), dia('2026-12-18', '08:00')]);
    const r = horariosLivres({ ...base, amigo, periodo: 'manha' });
    assert.deepEqual(r.opcoes.map(o => [o.data, ...o.horarios]), [['2026-12-15', '08:20', '09:00'], ['2026-12-18', '08:00']]);
    assert.ok(vagaExata({ ...base, amigo, data: '2026-12-15', hora: '08:20' }));
    assert.equal(vagaExata({ ...base, amigo, data: '2026-12-15', hora: '08:30' }), null);
    assert.equal(motivoSemVaga({ ...base, amigo, data: '2026-12-15' }), 'horario_ocupado');
});

test('agenda fechada no Amigo vai pra equipe, não vira "só em janeiro"', () => {
    const amigo = vagasDoAmigo([dia('2027-01-08', '08:00', '09:00')]);
    assert.deepEqual(horariosLivres({ ...base, amigo, periodo: 'manha' }), { encontrado: false, motivo: 'agenda_a_confirmar', procedimento: 'Preenchimento labial' });
    assert.equal(motivoSemVaga({ ...base, amigo, data: '2026-12-15' }), 'dia_a_confirmar');
});

test('dia pedido fechado no Amigo, com outros abertos perto', () => {
    const amigo = vagasDoAmigo([dia('2026-12-18', '08:00')]);
    const r = horariosLivres({ ...base, amigo, periodo: 'manha', data: '2026-12-15', hora: '09:00' });
    assert.deepEqual([r.encontrado, r.dia_a_confirmar, r.hora_pedida_livre, r.opcoes[0].data], [true, true, false, '2026-12-18']);
});
