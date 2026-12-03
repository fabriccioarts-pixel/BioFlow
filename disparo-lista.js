// Lista importada na tela de Disparo: lê um CSV (nome;telefone) no navegador.
// Só lógica pura — não envia nada nem grava contato no banco.
// Testes: test/disparo-lista.test.mjs
(function (root) {
    const semAcento = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

    // Celular BR -> 55 + DDD + 9 dígitos; '' quando não é um celular válido.
    function celularBR(raw) {
        let d = String(raw || '').replace(/\D/g, '').replace(/^0+/, '');
        if ((d.length === 13 || d.length === 12) && d.startsWith('55')) d = d.slice(2);
        if (d.length === 10 && /^[6-9]$/.test(d[2])) d = d.slice(0, 2) + '9' + d.slice(2); // sem o 9º dígito
        return /^[1-9][1-9]9\d{8}$/.test(d) ? '55' + d : '';
    }

    // CSV com aspas, separado por ; , ou tabulação (o Excel em português usa ;).
    function lerCsv(texto) {
        const t = String(texto || '').replace(/^\uFEFF/, '').replace(/^sep=.\r?\n/i, '');
        const primeira = t.split(/\r?\n/, 1)[0];
        const sep = [';', '\t', ','].map(s => [s, primeira.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
        const linhas = [];
        let linha = [], campo = '', aspas = false;
        for (let i = 0; i < t.length; i++) {
            const c = t[i];
            if (aspas) {
                if (c === '"' && t[i + 1] === '"') { campo += '"'; i++; }
                else if (c === '"') aspas = false;
                else campo += c;
            } else if (c === '"' && campo === '') aspas = true;
            else if (c === sep) { linha.push(campo); campo = ''; }
            else if (c === '\n') { linha.push(campo); linhas.push(linha); linha = []; campo = ''; }
            else if (c !== '\r') campo += c;
        }
        if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
        return linhas.map(l => l.map(x => x.trim())).filter(l => l.some(Boolean));
    }

    // { contatos: [{ id, nome, telefone }], invalidos, repetidos } ou lança erro legível.
    function lerListaDisparo(texto) {
        let linhas = lerCsv(texto);
        if (!linhas.length) throw new Error('O arquivo está vazio.');
        const cab = linhas[0].map(semAcento);
        const acha = re => cab.findIndex(c => re.test(c));
        const temTelNaPrimeira = linhas[0].some(celularBR);
        let iTel = -1, iNome = -1;
        if (!temTelNaPrimeira) {
            iTel = acha(/^(telefone|celular|whats|fone|numero)/);
            iNome = acha(/^primeiro nome/);
            if (iNome < 0) iNome = acha(/^(nome|paciente|cliente)/);
            linhas = linhas.slice(1);
        }
        if (iTel < 0) {
            const exemplo = linhas.find(l => l.some(celularBR));
            iTel = exemplo ? exemplo.findIndex(celularBR) : -1;
        }
        if (iTel < 0) throw new Error('Não achei a coluna de telefone. O arquivo precisa ter as colunas "nome" e "telefone".');
        if (iNome < 0 && temTelNaPrimeira) iNome = linhas[0].findIndex((c, i) => i !== iTel && /[a-zà-ÿ]/i.test(c));
        if (iNome < 0) throw new Error('Não achei a coluna de nome. O arquivo precisa ter as colunas "nome" e "telefone".');

        const vistos = new Set(), contatos = [];
        let invalidos = 0, repetidos = 0;
        for (const l of linhas) {
            const telefone = celularBR(l[iTel]);
            const nome = String(l[iNome] || '').replace(/[<>&"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
            if (!telefone || !nome) { invalidos++; continue; }
            if (vistos.has(telefone)) { repetidos++; continue; }
            vistos.add(telefone);
            contatos.push({ id: 'lista-' + telefone, nome, telefone });
        }
        if (!contatos.length) throw new Error('Nenhuma linha tem nome e celular válido.');
        return { contatos, invalidos, repetidos };
    }

    // O Excel salva CSV em UTF-8 ou em Windows-1252; sem isso "José" vira "Jos�".
    function decodificarCsv(buffer) {
        const b = new Uint8Array(buffer);
        if (b[0] === 0x50 && b[1] === 0x4B) throw new Error('Esse arquivo é do Excel. Abra nele, use "Salvar como" e escolha CSV.');
        try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
        catch (e) { return new TextDecoder('windows-1252').decode(b); }
    }

    root.DisparoLista = { celularBR, lerListaDisparo, decodificarCsv };
})(typeof window !== 'undefined' ? window : globalThis);
