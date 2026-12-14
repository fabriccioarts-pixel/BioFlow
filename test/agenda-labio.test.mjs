import test from 'node:test';
import assert from 'node:assert/strict';
import { ehLabio, LABIO, comDuracaoDoLabio, horariosLivres, vagaExata } from '../agenda-livre.js';
import { montarHistorico } from '../agenda-historico.js';
import { mesmoProcedimento, protocoloTaxaLabio, PROTOCOLO_TAXA_PADRAO, protocoloJaEnviado } from '../agenda-marcar.js';

const DEB = { id: 71736, name: 'Dra. Débora Neres de Oliveira Meneses' };
const at = (id, dia, ini, fim, extra = {}) => ({ id, start_date: `${dia}T${ini}:00.000Z`, end_date: `${dia}T${fim}:00.000Z`, status: 'scheduled', user: DEB, agenda_event: { id: 182542, name: 'Avaliação Facial' }, patient: { id: 1, name: 'Ana' }, ...extra });
const horario = Array.from({ length: 7 }, (_, d) => ({ aberto: d !== 0, abre: '08:00', fecha: '18:00' }));
const base = { historico: [], procedimento: 'preenchimento labial', profissional: 'Dra. Débora', hoje: '2026-12-14', agoraMin: 600, horario };

test('reconhece preenchimento labial e só ele', () => {
    for (const p of ['preenchimento labial', 'Preenchimento nos lábios', 'preencher a boca', 'Lips Bee', 'LipsBee', 'procedimento de preenchimento labial']) assert.equal(ehLabio(p), true, p);
    for (const p of ['spa labial', 'perfiloplastia', 'preenchimento de glúteo', 'preenchimento em nariz, lábios e queixo', 'botox', 'consulta de avaliação', '']) assert.equal(ehLabio(p), false, p);
});

test('lábio vira Avaliação Facial com a Dra. Débora, com 2h livres', () => {
    const futuros = [at(1, '2026-12-18', '10:00', '10:30')];
    const v = vagaExata({ ...base, futuros, data: '2026-12-18', hora: '08:00' });
    assert.deepEqual([v.eventId, v.userId, v.procedimento, v.duracao], [182542, 71736, 'Preenchimento labial', 120]);
    assert.equal(vagaExata({ ...base, futuros, data: '2026-12-18', hora: '09:00' }), null);
    // quarta: Planaltina
    assert.equal(vagaExata({ ...base, futuros: [at(1, '2026-12-16', '10:00', '10:30')], data: '2026-12-16', hora: '08:00' }), null);
    assert.equal(horariosLivres({ ...base, futuros, periodo: 'manha' }).encontrado, true);
});

test('lábio marcado pela Nati segura as 2h', () => {
    const [a, b] = comDuracaoDoLabio([at(7, '2026-12-18', '08:00', '08:30'), at(8, '2026-12-18', '14:00', '14:30')], ['7']);
    assert.deepEqual([a.end_date, b.end_date], ['2026-12-18T10:00:00.000Z', '2026-12-18T14:30:00.000Z']);
});

test('aba Agendamentos mostra a observação e pede pra conferir o Pix', () => {
    const [i] = montarHistorico({ atendimentos: [at(7, '2026-12-18', '08:00', '08:30')], daNati: [{ attendance_id: '7', procedimento: LABIO.nome, phone: '5561999998888' }] });
    assert.deepEqual([i.procedimento, i.observacao, i.conferir_pix], ['Avaliação Facial', 'Preenchimento labial', true]);
    assert.equal(mesmoProcedimento('Avaliação Facial', LABIO.eventoNome), true);
});

test('protocolo da taxa no lábio: abate do preenchimento, sem falar de consulta', () => {
    const t = protocoloTaxaLabio(PROTOCOLO_TAXA_PADRAO);
    assert.doesNotMatch(t, /consulta|avaliação/);
    assert.match(t, /✅ \*Valor:\* R\$ 150,00\. Já faz parte/);
    assert.match(t, /✅ \*Volta pra você:\* os R\$ 150,00 são 100% abatidos/);
    assert.match(t, /24 horas antes e a gente devolve/);
    assert.equal(protocoloJaEnviado(t, [t]), true);
});
