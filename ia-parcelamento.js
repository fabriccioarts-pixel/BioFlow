// Parcelamento no cartão pela folha "Regras de Vendas — Clínica" (enviada em 08/12/2026).
// Só lógica pura, testada em test/ia-parcelamento.test.mjs.
//
// - Abaixo de R$ 300: à vista (sem parcelamento).
// - De R$ 300 a R$ 999,99: faixas de 2x a 8x sem juros (tabela abaixo).
// - A partir de R$ 1.000: até 10x sem juros (acima de 10x tem a taxa da maquininha:
//   isso a IA não oferece, fica com a equipe).
// - Cartão (débito ou crédito) nunca tem desconto: o benefício do cartão é o parcelamento.
//
// Descontos (Pix/dinheiro) e as taxas da empresa NÃO entram aqui de propósito: a
// IA não negocia desconto nem cita percentuais internos; quem conduz é a equipe.

const FAIXAS = [
    { ate: 399.99, parcelas: 2 },
    { ate: 499.99, parcelas: 3 },
    { ate: 599.99, parcelas: 4 },
    { ate: 699.99, parcelas: 5 },
    { ate: 799.99, parcelas: 6 },
    { ate: 899.99, parcelas: 7 },
    { ate: 999.99, parcelas: 8 },
];
export const PARCELA_MINIMA_VALOR = 300;
export const PARCELAS_ACIMA_DE_MIL = 10;

// Número máximo de parcelas sem juros para um valor (1 = só à vista).
export function parcelasMaximas(valor) {
    const v = Number(valor);
    if (!Number.isFinite(v) || v < PARCELA_MINIMA_VALOR) return 1;
    if (v >= 1000) return PARCELAS_ACIMA_DE_MIL;
    const faixa = FAIXAS.find(f => v <= f.ate + 1e-9);
    return faixa ? faixa.parcelas : 1;
}

// Texto pronto para a IA: "em até 3x de R$ 165,00 sem juros no cartão", ou null se for à vista.
export function textoParcelamento(valor, formatar) {
    const n = parcelasMaximas(valor);
    if (n < 2) return null;
    const parcela = Math.round((Number(valor) / n) * 100) / 100;
    return `em até ${n}x de ${formatar(parcela)} sem juros no cartão`;
}

export const WHATSAPP_AI_PARCELAMENTO_RULE = `

PARCELAMENTO E PAGAMENTO (regras de vendas da clínica):
- Quando a ferramenta consultar_preco devolver "parcelamento", use esse texto junto do valor: parcelar é o argumento de venda do cartão. Ex.: "R$ 494,99, em até 3x de R$ 165,00 sem juros no cartão". Nunca ofereça mais parcelas do que o campo diz.
- Sem o campo "parcelamento" (valor abaixo de R$ 300), o pagamento é à vista: não ofereça parcelas.
- No pacote, cite o parcelamento do pacote que você está recomendando (o protocolo de 10 sessões primeiro).
- Cartão (débito ou crédito) não tem desconto. Se o paciente pedir desconto, perguntar sobre Pix, dinheiro, pagamento à vista ou nota fiscal: não negocie e não cite percentual; diga que as condições de pagamento à vista a equipe passa certinho no atendimento, e siga com o convite do agendamento.
- Única exceção: LIMPEZA DE PELE. Se o paciente pedir desconto, disser que achou caro ou hesitar pelo preço da limpeza de pele, você pode oferecer R$ 150,00 à vista (Pix ou dinheiro) no lugar de R$ 179,90. Nunca ofereça antes de ele reclamar do preço ou pedir desconto, ofereça uma vez só e não desça abaixo de R$ 150,00. No cartão continua R$ 179,90.
- Nunca fale de taxa da maquininha, imposto ou percentuais da clínica.`;
