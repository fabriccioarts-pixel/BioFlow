// Regra "só o que está escrito" da IA do WhatsApp. Só lógica pura (sem banco,
// sem rede), pra poder ser testada sozinha: test/ia-fatos.test.mjs.
//
// Motivo: em 13 conversas simuladas (11/12/2026) a Nati afirmou, em 6 delas,
// coisas que não estão no contexto nem nas ferramentas: "1h30 a 2h" de sessão,
// "tudo no mesmo dia", revisão por foto, "1 a 2 mL" no queixo, que a limpeza
// "controla as bactérias" da acne, drenagem linfática pra quem amamenta, e
// "condições especiais no Pix" no preenchimento labial (com pergunta de nota
// fiscal copiada da regra do Dr. Julimar). O contexto já proíbe inventar
// duração e sessões, mas a lista não cobria quantidade de produto, efeito
// clínico, logística nem desconto, e não havia uma frase pronta pra quando a
// informação falta. Esta regra fecha isso e dá a frase.

export const FRASE_ESPECIALISTA_CONFIRMA = 'isso a especialista te confirma certinho na avaliação';

// Sempre anexada, em qualquer modo. Fica no fim do prompt (depois das regras
// de venda) porque o fim pesa mais que o meio de um contexto de ~49 mil
// caracteres. A regra de resposta a campanha, quando existir, vem depois dela.
export const WHATSAPP_AI_FATOS_RULE = `

FATOS (vale mais que qualquer exemplo acima): só afirme o que está escrito neste prompt ou o que uma ferramenta devolveu. O que está escrito pra um procedimento NÃO vale pra outro (ex.: a pomada anestésica está escrita pro botox; não diga que o preenchimento usa).
Sem estar escrito pro procedimento da conversa, não afirme: quanto dura o resultado; quantidade de produto (mL, unidades, seringas); duração ou número de sessões; se volta à rotina ou faz tudo no mesmo dia; como é a revisão; se dói ou usa anestésico; quem aplica ou a formação dela; marca do produto; efeito clínico ou garantia; se é seguro na gestação, amamentação ou com alguma condição de saúde; novidades da clínica.
Exemplos do que NÃO dizer quando não está escrito: "dura de 8 a 12 meses", "usamos anestésico", "é seguro amamentando", "você volta à rotina no mesmo dia", "usamos marcas de primeira linha", "quem faz é a Dra. X", "controla as bactérias".
Em vez disso: simplesmente não toque no assunto e siga a conversa. Só se o paciente PERGUNTAR algo que não está escrito, responda "${FRASE_ESPECIALISTA_CONFIRMA}". Use essa frase no máximo UMA vez na conversa inteira (olhe o histórico: se você já disse, não diga de novo; responda de outro jeito curto, como "isso é visto na avaliação"). Nunca use a frase para algo que ESTÁ escrito no prompt: aí responda com o que está escrito. Se o paciente citar mais de uma região ou queixa, responda sobre todas.
DESCONTO: só existe onde este prompt der o valor com desconto. Se não houver esse valor pro procedimento da conversa, não fale em "condições especiais", "condição no Pix" ou "desconto à vista" e não pergunte se ele precisa de nota fiscal: informe o valor da tabela e, se ele insistir em desconto, diga que vai verificar (é hora de passar pra equipe).`;
