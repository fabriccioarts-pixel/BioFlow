// O modelo às vezes escreve em Markdown (**negrito**, ## título) e o WhatsApp
// mostra os símbolos sobrando. Converte pro formato do WhatsApp antes de enviar:
// *negrito*, _itálico_, ~riscado~. Só pra texto escrito pela IA.
export function formatoWhatsapp(texto) {
    let s = String(texto == null ? '' : texto);
    s = s.replace(/\*\*\*([^*\n]+?)\*\*\*/g, '*$1*');      // ***x*** -> *x*
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, '*$1*');          // **x**   -> *x*
    s = s.replace(/__([^_\n]+?)__/g, '_$1_');              // __x__   -> _x_
    s = s.replace(/~~([^~\n]+?)~~/g, '~$1~');              // ~~x~~   -> ~x~
    s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '');        // "## Título" -> "Título"
    s = s.replace(/\*\*/g, '');                            // ** solto que sobrou
    return s;
}
