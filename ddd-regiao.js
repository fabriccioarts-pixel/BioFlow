// Região pelo DDD do WhatsApp do paciente, pra IA confirmar se ele é de Brasília
// em vez de perguntar no escuro. Só lógica pura, testada em test/ddd-regiao.test.mjs.
//
// Pedido da clínica (08/12/2026): "quando ver o DDD do número, identificar a região
// e perguntar para o paciente se ele é de Brasília mesmo".

export const DDD_REGIAO = {
    11: 'São Paulo (capital e região)', 12: 'São José dos Campos e Vale do Paraíba (SP)', 13: 'Santos e Baixada Santista (SP)',
    14: 'Bauru e região (SP)', 15: 'Sorocaba e região (SP)', 16: 'Ribeirão Preto e região (SP)', 17: 'São José do Rio Preto e região (SP)',
    18: 'Presidente Prudente e região (SP)', 19: 'Campinas e região (SP)',
    21: 'Rio de Janeiro (capital e região)', 22: 'interior do Rio de Janeiro', 24: 'interior do Rio de Janeiro', 27: 'Vitória e região (ES)', 28: 'sul do Espírito Santo',
    31: 'Belo Horizonte e região (MG)', 32: 'Juiz de Fora e região (MG)', 33: 'Governador Valadares e região (MG)', 34: 'Uberlândia e Triângulo Mineiro (MG)',
    35: 'sul de Minas Gerais', 37: 'Divinópolis e região (MG)', 38: 'Montes Claros e norte de Minas (MG)',
    41: 'Curitiba e região (PR)', 42: 'Ponta Grossa e região (PR)', 43: 'Londrina e região (PR)', 44: 'Maringá e região (PR)', 45: 'Cascavel e Foz do Iguaçu (PR)', 46: 'sudoeste do Paraná',
    47: 'Joinville e norte de Santa Catarina', 48: 'Florianópolis e região (SC)', 49: 'oeste de Santa Catarina',
    51: 'Porto Alegre e região (RS)', 53: 'Pelotas e sul do Rio Grande do Sul', 54: 'Caxias do Sul e serra gaúcha (RS)', 55: 'Santa Maria e centro-oeste do Rio Grande do Sul',
    61: 'Brasília (DF) e Entorno', 62: 'Goiânia e região (GO)', 63: 'Tocantins', 64: 'Rio Verde e sul de Goiás',
    65: 'Cuiabá e região (MT)', 66: 'interior de Mato Grosso', 67: 'Mato Grosso do Sul', 68: 'Acre', 69: 'Rondônia',
    71: 'Salvador e região (BA)', 73: 'sul da Bahia', 74: 'norte da Bahia', 75: 'Feira de Santana e região (BA)', 77: 'oeste e sudoeste da Bahia', 79: 'Sergipe',
    81: 'Recife e região (PE)', 82: 'Alagoas', 83: 'Paraíba', 84: 'Rio Grande do Norte', 85: 'Fortaleza e região (CE)', 86: 'Teresina e norte do Piauí',
    87: 'interior de Pernambuco', 88: 'interior do Ceará', 89: 'sul do Piauí',
    91: 'Belém e região (PA)', 92: 'Manaus e região (AM)', 93: 'oeste do Pará', 94: 'sudeste do Pará', 95: 'Roraima', 96: 'Amapá', 97: 'interior do Amazonas',
    98: 'São Luís e região (MA)', 99: 'interior do Maranhão'
};

// { tipo: 'df' | 'fora' | 'internacional' | 'desconhecido', ddd?, regiao? }
export function regiaoDoTelefone(telefone) {
    const d = String(telefone || '').replace(/\D/g, '');
    if (!d) return { tipo: 'desconhecido' };
    if (d.startsWith('55') && d.length >= 12 && d.length <= 13) {
        const ddd = Number(d.slice(2, 4));
        const regiao = DDD_REGIAO[ddd];
        if (!regiao) return { tipo: 'desconhecido', ddd };
        return { tipo: ddd === 61 ? 'df' : 'fora', ddd, regiao };
    }
    if (d.length >= 10 && !d.startsWith('55')) return { tipo: 'internacional' };
    return { tipo: 'desconhecido' };
}

// Trecho do prompt da IA do WhatsApp. Vazio quando não dá pra saber.
export function regraDddParaIa(telefone) {
    const r = regiaoDoTelefone(telefone);
    const unidades = 'As unidades da clínica ficam no DF: Taguatinga e Planaltina.';
    const comum = '\n- Se o paciente já disse onde mora ou qual unidade prefere, NÃO pergunte de novo.\n- Pergunte isso UMA vez, no momento em que você já perguntaria a localização (nunca antes de responder o que ele perguntou, e nunca segurando o valor).';
    if (r.tipo === 'df') {
        return `\n\nLOCALIZAÇÃO PELO DDD:\nO WhatsApp do paciente é DDD 61 (${r.regiao}). ${unidades}\n- Não pergunte de forma aberta "você é de Brasília ou região?". Confirme numa pergunta só: "Você é daqui de Brasília mesmo?". A unidade (Taguatinga ou Planaltina) fica pra uma mensagem seguinte, se precisar: nunca as duas perguntas juntas.${comum}`;
    }
    if (r.tipo === 'fora') {
        return `\n\nLOCALIZAÇÃO PELO DDD:\nO WhatsApp do paciente é DDD ${r.ddd} (${r.regiao}), fora do DF. ${unidades}\n- Pergunte com naturalidade se ele está em Brasília, citando o DDD. Ex.: "Vi que seu número é de ${r.regiao}. Você está aqui em Brasília?"\n- Não presuma que ele mora lá: muita gente se muda e mantém o número. Se ele disser que está em Brasília, siga normalmente.\n- Se ele não estiver em Brasília, diga com gentileza que o atendimento é presencial no DF e pergunte se ele tem previsão de vir.${comum}`;
    }
    if (r.tipo === 'internacional') {
        return `\n\nLOCALIZAÇÃO PELO DDD:\nO WhatsApp do paciente é de fora do Brasil. ${unidades}\n- Pergunte com naturalidade se ele está em Brasília ou tem previsão de vir, porque o atendimento é presencial.${comum}`;
    }
    return '';
}
