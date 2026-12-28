// v2.4.32: Bijoy (SutonnyMJ, ANSI) → Unicode Bangla. PMUK's Excel files are often typed in SutonnyMJ, which
// stores Latin letters that only look Bangla in that font. Character table after bijoy2unicode (MIT);
// the pre-kar and reph re-ordering is our own.

const MAP: [string, string][] = [
  // multi-character first
  ['Av', 'আ'], ['„„', 'ৃ'], ['yy', 'ু'], ['vv', 'া'],
  // vowels
  ['A', 'অ'], ['B', 'ই'], ['C', 'ঈ'], ['D', 'উ'], ['E', 'ঊ'], ['F', 'ঋ'], ['G', 'এ'], ['H', 'ঐ'], ['I', 'ও'], ['J', 'ঔ'],
  // consonants
  ['K', 'ক'], ['L', 'খ'], ['M', 'গ'], ['N', 'ঘ'], ['O', 'ঙ'], ['P', 'চ'], ['Q', 'ছ'], ['R', 'জ'], ['S', 'ঝ'], ['T', 'ঞ'],
  ['U', 'ট'], ['V', 'ঠ'], ['W', 'ড'], ['X', 'ঢ'], ['Y', 'ণ'], ['Z', 'ত'], ['_', 'থ'], ['`', 'দ'], ['a', 'ধ'], ['b', 'ন'],
  ['c', 'প'], ['d', 'ফ'], ['e', 'ব'], ['f', 'ভ'], ['g', 'ম'], ['h', 'য'], ['i', 'র'], ['j', 'ল'], ['k', 'শ'], ['l', 'ষ'],
  ['m', 'স'], ['n', 'হ'], ['o', '\u09DC'], ['p', '\u09DD'], ['q', '\u09DF'], ['r', 'ৎ'], ['s', 'ং'], ['t', 'ঃ'], ['u', 'ঁ'],
  // digits
  ['0', '০'], ['1', '১'], ['2', '২'], ['3', '৩'], ['4', '৪'], ['5', '৫'], ['6', '৬'], ['7', '৭'], ['8', '৮'], ['9', '৯'],
  // kars
  ['•', 'ঙ্'], ['v', 'া'], ['w', 'ি'], ['x', 'ী'], ['y', 'ু'], ['z', 'ু'], ['“', 'ু'], ['–', 'ু'], ['~', 'ূ'], ['ƒ', 'ূ'], ['‚', 'ূ'],
  ['„', 'ৃ'], ['…', 'ৃ'], ['†', 'ে'], ['‡', 'ে'], ['ˆ', 'ৈ'], ['‰', 'ৈ'], ['Š', 'ৗ'], ['|', '।'], ['&', '্\u200c'],
  // conjuncts
  ['^', '্ব'], ['‘', '্তু'], ['’', '্থ'], ['‹', '্ক'], ['Œ', '্ক্র'], ['”', 'চ্'], ['—', '্ত'], ['˜', 'দ্'], ['™', 'দ্'], ['š', 'ন্'],
  ['›', 'ন্'], ['œ', '্ন'], ['Ÿ', '্ব'], ['¡', '্ব'], ['¢', '্ভ'], ['£', '্ভ্র'], ['¤', 'ম্'], ['¥', '্ম'], ['¦', '্ব'], ['§', '্ম'],
  ['¨', '্য'], ['©', '\uE000'], ['ª', '্র'], ['«', '্র'], ['¬', '্ল'], ['\u00ad', '্ল'], ['®', 'ষ্'], ['¯', 'স্'], ['°', 'ক্ক'],
  ['±', 'ক্ট'], ['²', 'ক্ষ্ণ'], ['³', 'ক্ত'], ['´', 'ক্ম'], ['µ', 'ক্র'], ['¶', 'ক্ষ'], ['·', 'ক্স'], ['¸', 'গু'], ['¹', 'জ্ঞ'],
  ['º', 'গ্দ'], ['»', 'গ্ধ'], ['¼', 'ঙ্ক'], ['½', 'ঙ্গ'], ['¾', 'জ্জ'], ['¿', '্ত্র'], ['À', 'জ্ঝ'], ['Á', 'জ্ঞ'], ['Â', 'ঞ্চ'],
  ['Ã', 'ঞ্ছ'], ['Ä', 'ঞ্জ'], ['Å', 'ঞ্ঝ'], ['Æ', 'ট্ট'], ['Ç', 'ড্ড'], ['È', 'ণ্ট'], ['É', 'ণ্ঠ'], ['Ê', 'ণ্ড'], ['Ë', 'ত্ত'],
  ['Ì', 'ত্থ'], ['Í', 'ত্ম'], ['Î', 'ত্র'], ['Ï', 'দ্দ'], ['Ð', '-'], ['Ñ', '-'], ['Ò', '"'], ['Ó', '"'], ['Ô', "'"], ['Õ', "'"],
  ['Ö', '্র'], ['×', 'দ্ধ'], ['Ø', 'দ্ব'], ['Ù', 'দ্ম'], ['Ú', 'ন্ঠ'], ['Û', 'ন্ড'], ['Ü', 'ন্ধ'], ['Ý', 'ন্স'], ['Þ', 'প্ট'],
  ['ß', 'প্ত'], ['à', 'প্প'], ['á', 'প্স'], ['â', 'ব্জ'], ['ã', 'ব্দ'], ['ä', 'ব্ধ'], ['å', 'ভ্র'], ['æ', 'ু'], ['ç', 'ম্ফ'],
  ['è', '্ন'], ['é', 'ল্ক'], ['ê', 'ল্গ'], ['ë', 'ল্ট'], ['ì', 'ল্ড'], ['í', 'ল্প'], ['î', 'ল্ফ'], ['ï', 'শু'], ['ð', 'শ্চ'],
  ['ñ', 'শ্ছ'], ['ò', 'ষ্ণ'], ['ó', 'ষ্ট'], ['ô', 'ষ্ঠ'], ['õ', 'ষ্ফ'], ['ö', 'স্খ'], ['÷', 'স্ট'], ['ø', '্ল'], ['ù', 'স্ফ'],
  ['ú', '্প'], ['û', 'হু'], ['ü', 'হৃ'], ['ý', 'হ্ন'], ['þ', 'হ্ম'], ['ÿ', 'ক্ষ'],
];
const SINGLE = new Map(MAP.filter(([k]) => k.length === 1));
const MULTI = MAP.filter(([k]) => k.length > 1);
const REPH = '\uE000';
const HAL = '্';
const isCons = (c: string | undefined) => !!c && /[\u0995-\u09B9\u09CE\u09DC-\u09DF]/.test(c);
const isPostKar = (c: string | undefined) => !!c && /[\u09BE\u09C0-\u09C4\u09D7\u09CB\u09CC]/.test(c);
const isPreKar = (c: string | undefined) => c === 'ি' || c === 'ে' || c === 'ৈ';

function mapChars(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; ) {
    const m = MULTI.find(([k]) => s.startsWith(k, i));
    if (m) { out.push(...m[1]); i += m[0].length; continue; }
    const c = s[i];
    if (c === 'Í' && out[out.length - 1] === '্') { out.push('ত'); i += 1; continue; } // šÍ = ন্ত, ¯Í = স্ত
    const u = SINGLE.get(c);
    if (u !== undefined) out.push(...u); else out.push(c);
    i += 1;
  }
  return out;
}

/** Convert one Bijoy string to Unicode Bangla. */
export function bijoyToUnicode(src: string): string {
  if (!src) return src;
  let a = [...mapChars(src.replace(/ +/g, ' ')).join('').replace(/্্/g, '্')];
  // 1) pre-kars (ি ে ৈ) are typed before their consonant cluster: move them after it; ে…া → ো, ে…ৗ → ৌ
  for (let i = 0; i < a.length; i++) {
    if (!isPreKar(a[i]) || !isCons(a[i + 1])) continue;
    let j = i + 1;
    while (a[j + 1] === HAL && isCons(a[j + 2])) j += 2;
    const kar = a[i];
    const cluster = a.slice(i + 1, j + 1);
    let k = kar; let skip = 0;
    if (kar === 'ে' && a[j + 1] === 'া') { k = 'ো'; skip = 1; } else if (kar === 'ে' && a[j + 1] === 'ৗ') { k = 'ৌ'; skip = 1; }
    a = [...a.slice(0, i), ...cluster, k, ...a.slice(j + 1 + skip)];
    i = j;
  }
  // 2) reph (©) is typed after its consonant cluster (and any post-kar): put র্ before the cluster
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== REPH) continue;
    let k = i - 1;
    while (k >= 0 && (isPostKar(a[k]) || isPreKar(a[k]))) k--;
    if (k < 0 || !isCons(a[k])) { a.splice(i, 1, 'র', HAL); i++; continue; }
    while (a[k - 1] === HAL && isCons(a[k - 2])) k -= 2;
    a.splice(i, 1);
    a.splice(k, 0, 'র', HAL);
    i++;
  }
  let s = a.join('');
  // 3) chandrabindu after the kar; hasanta-kar order; small fixes
  s = s.replace(/ঁ([\u09BE\u09C0-\u09C4\u09CB\u09CC])/g, '$1ঁ').replace(/অা/g, 'আ').replace(/্্/g, '্')
    .replace(/([০-৯])ঃ/g, '$1:').replace(/ ঃ/g, ':');
  return s.normalize('NFC');
}

// strong signs of Bijoy: Latin-1 letters/symbols and the Windows-1252 extras it uses for kars and conjuncts
const SPECIAL = /[\u00A1-\u00D6\u00D8-\u00F6\u00F8-\u00FF\u0152\u0153\u0160\u0161\u0178\u0192\u02C6\u02DC\u2020\u2021\u2030\u2039\u203A\u2122]/;
// weak signs: also normal punctuation in English text
const WEAK = /[\u2013\u2014\u2018-\u201E\u2022\u2026]/;
const BANGLA = /[\u0980-\u09FF]/;
/** Does this text look like Bijoy (SutonnyMJ) rather than English or Unicode Bangla? */
export function looksBijoy(s: string): boolean {
  if (!s || BANGLA.test(s)) return false;
  if (SPECIAL.test(s)) return true;
  // ASCII-only Bijoy (or with weak signs): lower→upper inside words (PvKgv, XvKv) or typical kar letters
  const pattern = /[a-z][A-Z]/.test(s) || /(^|\s)(Av|w[a-zA-Z])/.test(s) || /\b[A-Za-z]*[vwx][A-Z`_]/.test(s);
  if (pattern) {
    // …unless most words read as English (a vowel in the first three letters)
    const words = s.split(/[^A-Za-z]+/).filter((w) => w.length > 2);
    const eng = words.filter((w) => /[aeiou]/i.test(w.slice(0, 3)) && !/[a-z][A-Z]/.test(w)).length;
    return words.length === 0 || eng / words.length < 0.6;
  }
  return WEAK.test(s) && !/[aeiou]{1}[a-z]*\s+[a-z]*[aeiou]/i.test(s);
}
export const NUMERICISH = /^[\s\d০-৯.,:/\-+()]*$/;
export const bnDigitsToAscii = (s: string) => s.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

/** In a column that is mostly Bijoy, convert a cell unless it plainly reads as English (Title Case or ALL CAPS words). */
export function convertCell(s: string, bijoyColumn: boolean): string {
  const t = s.trim();
  if (!t || BANGLA.test(t) || NUMERICISH.test(t)) return t;
  if (looksBijoy(t)) return bijoyToUnicode(t);
  if (!bijoyColumn) return t;
  // plain English: Title Case words that read like English (a vowel early on), or ALL CAPS
  const english = (w: string) => /^[A-Z]{1,3}\.$/.test(w) || /^(md|mst|mohd|mr|mrs|ms|dr|sk)\.?$/i.test(w) || (/^[A-Z][a-z]+\.?$/.test(w) && /[aeiouAEIOU]/.test(w.slice(0, 3)));
  if (t.split(/\s+/).every(english) || /^[A-Z][A-Z.\s]+$/.test(t)) return t;
  return bijoyToUnicode(t);
}
