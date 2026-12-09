// Pix "copia e cola" (BR Code estático) a partir da chave Pix da clínica.
// Segue o Manual do BR Code do Banco Central: campos EMV "ID + tamanho + valor"
// e CRC16-CCITT (polinômio 0x1021, início 0xFFFF) no fim. O código já leva o
// valor, então o paciente só cola no app do banco e confirma.
// Estático: o CRM não fica sabendo sozinho que foi pago (isso exigiria um PSP
// como Asaas ou Efí); a equipe confere no extrato.

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');

// Descobre o tipo da chave e devolve a forma que vai no código.
// Tipos no formato que a Meta usa no order_details: CPF, CNPJ, EMAIL, PHONE, EVP.
export function normalizarChavePix(chave) {
    const bruta = String(chave || '').trim();
    if (!bruta) return null;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bruta)) {
        return { tipo: 'EVP', chave: bruta.toLowerCase() };
    }
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bruta)) return { tipo: 'EMAIL', chave: bruta.toLowerCase() };
    const dig = bruta.replace(/\D/g, '');
    // Telefone: começa com + ou tem cara de celular com DDD (+55 é obrigatório no código).
    if (bruta.startsWith('+')) return dig.length >= 12 ? { tipo: 'PHONE', chave: '+' + dig } : null;
    if (dig.length === 14) return { tipo: 'CNPJ', chave: dig };
    if (dig.length === 11 && /[.\-]/.test(bruta)) return { tipo: 'CPF', chave: dig };
    if (dig.length === 11) {
        // 11 dígitos sem pontuação: CPF se o dígito verificador fechar, senão celular.
        return cpfValido(dig) ? { tipo: 'CPF', chave: dig } : { tipo: 'PHONE', chave: '+55' + dig };
    }
    if (dig.length === 13 && dig.startsWith('55')) return { tipo: 'PHONE', chave: '+' + dig };
    return null;
}

export function cpfValido(cpf) {
    const d = String(cpf).replace(/\D/g, '');
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    const dv = (n) => {
        let soma = 0;
        for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
        const r = (soma * 10) % 11;
        return r === 10 ? 0 : r;
    };
    return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

export function crc16(str) {
    let crc = 0xFFFF;
    const bytes = Buffer.from(str, 'utf8');
    for (const b of bytes) {
        crc ^= b << 8;
        for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
}

const campo = (id, valor) => {
    const v = String(valor);
    const tam = Buffer.byteLength(v, 'utf8');
    if (tam > 99) throw new Error(`Campo ${id} do Pix passou de 99 caracteres.`);
    return id + String(tam).padStart(2, '0') + v;
};

// Texto livre do código: sem acento e só caracteres que os bancos aceitam.
const limpo = (s, max) => semAcento(s).replace(/[^A-Za-z0-9 .,\-\/]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

// txid do Pix estático: até 25 letras/números.
export function gerarTxid(prefixo = 'NC') {
    const base = (prefixo + Date.now().toString(36) + Math.random().toString(36).slice(2)).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return base.slice(0, 25);
}

// { chave, nome, cidade, valor (reais, número), descricao?, txid? } -> { codigo, chave, tipo, txid }
export function gerarPixCopiaECola({ chave, nome, cidade, valor, descricao = '', txid } = {}) {
    const k = normalizarChavePix(chave);
    if (!k) throw new Error('Chave Pix inválida.');
    const nomeOk = limpo(nome, 25);
    const cidadeOk = limpo(cidade, 15);
    if (!nomeOk) throw new Error('Informe o nome do recebedor do Pix.');
    if (!cidadeOk) throw new Error('Informe a cidade do recebedor do Pix.');
    const v = Number(valor);
    if (!Number.isFinite(v) || v <= 0) throw new Error('Valor do Pix inválido.');
    if (v > 999999.99) throw new Error('Valor do Pix alto demais.');
    const id = (String(txid || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 25)) || gerarTxid();

    // Descrição cabe no que sobra dos 99 do campo 26.
    const gui = campo('00', 'br.gov.bcb.pix') + campo('01', k.chave);
    const sobra = 99 - gui.length - 4;
    const desc = sobra > 0 ? limpo(descricao, sobra) : '';
    const conta = gui + (desc ? campo('02', desc) : '');

    const semCrc =
        campo('00', '01') +
        campo('01', '12') +
        campo('26', conta) +
        campo('52', '0000') +
        campo('53', '986') +
        campo('54', v.toFixed(2)) +
        campo('58', 'BR') +
        campo('59', nomeOk) +
        campo('60', cidadeOk) +
        campo('62', campo('05', id)) +
        '6304';
    return { codigo: semCrc + crc16(semCrc), chave: k.chave, tipo: k.tipo, txid: id };
}

// Mensagem do WhatsApp com o botão "Copiar código Pix" (order_details da Meta, Brasil).
export function montarPedidoPixWhatsapp({ to, codigo, chave, tipo, nomeRecebedor, valor, itemNome, texto, txid }) {
    const centavos = Math.round(Number(valor) * 100);
    const dinheiro = (n) => ({ value: n, offset: 100 });
    return {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'interactive',
        interactive: {
            type: 'order_details',
            body: { text: texto },
            action: {
                name: 'review_and_pay',
                parameters: {
                    reference_id: txid,
                    type: 'digital-goods',
                    payment_type: 'br',
                    payment_settings: [{
                        type: 'pix_dynamic_code',
                        pix_dynamic_code: { code: codigo, merchant_name: String(nomeRecebedor).slice(0, 100), key: chave, key_type: tipo }
                    }],
                    currency: 'BRL',
                    total_amount: dinheiro(centavos),
                    order: {
                        status: 'pending',
                        items: [{ retailer_id: 'servico-1', name: String(itemNome).slice(0, 60), amount: dinheiro(centavos), quantity: 1 }],
                        subtotal: dinheiro(centavos)
                    }
                }
            }
        }
    };
}
