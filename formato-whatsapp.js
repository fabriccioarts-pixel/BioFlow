// O modelo às vezes escreve em Markdown (**negrito**, ## título) e o WhatsApp
// mostra os símbolos sobrando. Converte pro formato do WhatsApp antes de enviar:
// *negrito*, _itálico_, ~riscado~. Só pra texto escrito pela IA.
// Também corrige palavra em inglês que escapou no meio da frase (ia-idioma.js).
import { corrigirInglesDetalhado } from './ia-idioma.js';

export function formatoWhatsapp(texto) {
    const idioma = corrigirInglesDetalhado(texto);
    if (idioma.trocas) console.warn(`[idioma] ${idioma.trocas} palavra(s) em inglês corrigida(s) antes de enviar`);
    let s = idioma.texto;
    s = s.replace(/\*\*\*([^*\n]+?)\*\*\*/g, '*$1*');      // ***x*** -> *x*
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, '*$1*');          // **x**   -> *x*
    s = s.replace(/__([^_\n]+?)__/g, '_$1_');              // __x__   -> _x_
    s = s.replace(/~~([^~\n]+?)~~/g, '~$1~');              // ~~x~~   -> ~x~
    s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '');        // "## Título" -> "Título"
    s = s.replace(/\*\*/g, '');                            // ** solto que sobrou
    return s;
}
