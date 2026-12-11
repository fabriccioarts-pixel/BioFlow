// node --test test/agenda-bloqueio.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ehBloqueio, bloqueioNoHorario, minutosDoDia, BLOQUEIO_RE } from '../agenda-bloqueio.js';

const att = (nome, ini, fim, extra = {}) => ({
    patient: { name: nome }, agenda_event: { name: 'Consulta Ortomolecular' }, user: { id: 71736 },
    start_date: `2026-12-14T${ini}:00.000Z`, end_date: `2026-12-14T${fim}:00.000Z`, canceled: false, ...extra
});

test('reconhece os jeitos combinados de marcar ausência', () => {
    for (const n of ['BLOQUEIO', 'Bloqueado', 'DANI NÃO ESTARÁ', 'nao estara', 'FOLGA', 'Dra ausente']) assert.ok(ehBloqueio(att(n, '08:00', '10:00')), n);
    assert.ok(ehBloqueio({ patient: { name: 'X' }, agenda_event: { name: 'Bloqueio de agenda' } }));
    assert.equal(ehBloqueio(att('Maria Bloqueiro', '08:00', '10:00')), true, 'prefixo "bloquei" conta (melhor sobrar que faltar)');
    assert.equal(ehBloqueio(att('Ana Paula', '08:00', '10:00')), false);
    assert.equal(ehBloqueio(att('BLOQUEIO', '08:00', '10:00', { canceled: true })), false, 'bloqueio cancelado não vale');
});

test('hora local do Amigo lida do texto (vem com Z mas é Brasília)', () => {
    assert.equal(minutosDoDia('2026-12-14T08:00:00.000Z'), 480);
    assert.equal(minutosDoDia('2026-12-14 17:59'), 17 * 60 + 59);
});

test('cruza o horário pedido só do mesmo profissional e dia', () => {
    const lista = [att('BLOQUEIO', '08:00', '17:59'), att('Paciente', '18:00', '18:20')];
    assert.ok(bloqueioNoHorario(lista, { userId: 71736, data: '2026-12-14', hora: '09:00', duracaoMin: 20 }));
    assert.ok(bloqueioNoHorario(lista, { userId: 71736, data: '2026-12-14', hora: '07:50', duracaoMin: 20 }), 'termina dentro do bloqueio');
    assert.equal(bloqueioNoHorario(lista, { userId: 71736, data: '2026-12-14', hora: '18:00', duracaoMin: 20 }), null);
    assert.equal(bloqueioNoHorario(lista, { userId: 999, data: '2026-12-14', hora: '09:00' }), null, 'outro profissional');
    assert.equal(bloqueioNoHorario(lista, { userId: 71736, data: '2026-12-15', hora: '09:00' }), null, 'outro dia');
});

test('app.js usa a mesma expressão e o /api/agendar confere antes de mandar pro Amigo', () => {
    const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
    assert.ok(app.includes(BLOQUEIO_RE.source), 'regex do app.js diferente da do servidor');
    const src = fs.readFileSync(new URL('../api-server.js', import.meta.url), 'utf8');
    const i = src.indexOf("app.post('/api/agendar'");
    const rota = src.slice(i, src.indexOf('\n});', i));
    assert.ok(rota.indexOf('bloqueioNoHorario(') > 0, 'rota não confere bloqueio');
    assert.ok(rota.indexOf('bloqueioNoHorario(') < rota.indexOf('const response = await fetch(endpoint'), 'confere antes do POST');
});
