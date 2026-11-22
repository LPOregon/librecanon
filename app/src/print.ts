// Print stylesheet shared by the screens that print (Combined, Reports): chrome hidden, black on white.
export const PRINT_CSS = `@media print {
  ins { text-decoration: underline; }
  del { text-decoration: line-through; }
  .no-print, .easter-egg { display: none !important; }
  body, main, div, span, p, li, sup, del, ins { color: #000 !important; background: #fff !important; }
}`;
