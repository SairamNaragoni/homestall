// Used by the pages (live checklist) and by the server (the check that counts).
const COMMON = 'password passwort passcode qwerty qwertyuiop qwertz azerty asdfgh asdfghjkl zxcvbn zxcvbnm letmein welcome admin administrator iloveyou monkey dragon football baseball cricket sunshine princess superman batman master shadow login secret changeme trustno starwars homestall whatever freedom michael jordan default guest test testing hello abc abcd abcdef'.split(' ');
const plain = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const unleet = s => plain(s).replace(/[@4]/g, 'a').replace(/0/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[$5]/g, 's').replace(/7/g, 't');
function hasRun(p) { // aaaa, 1234, dcba
  for (let i = 3; i < p.length; i++) { const [a, b, c, d] = [3, 2, 1, 0].map(k => p.charCodeAt(i - k)), s = b - a; if (Math.abs(s) <= 1 && c - b === s && d - c === s && /^[a-z0-9]+$|^(.)\1+$/.test(p.slice(i - 3, i + 1))) return true; } return false;
}
export function passwordChecks(p, { first, last, email, born } = {}) {
  p = String(p ?? ''); const low = plain(p), own = [first, last, String(email || '').split('@')[0]].map(plain).filter(x => x.length >= 3), [y, m, d] = String(born || '').split('-');
  const letters = [plain(p), unleet(p)].map(s => s.replace(/[^a-z]/g, '')), dates = y && m && d ? [y + m + d, d + m + y, m + d + y, d + m + y.slice(2), m + d + y.slice(2)] : [], digits = p.replace(/\D/g, '');
  return [
    ['10 to 128 characters', p.length >= 10 && p.length <= 128], ['A small and a capital letter', /\p{Ll}/u.test(p) && /\p{Lu}/u.test(p)], ['A number', /\d/.test(p)], ['A symbol, such as ! or -', /[^\p{L}\p{N}\s]/u.test(p)],
    ['Not a common password', !!p && !letters.some(l => COMMON.includes(l) || COMMON.includes(l.replace(/i+$/, '')))], ['No runs such as 1234 or aaaa', !!p && !hasRun(low)], ['Without your name, email or birth date', !!p && !own.some(x => low.includes(x)) && !dates.some(x => digits.includes(x))],
  ];
}
export const GENDERS = { male: 'Male', female: 'Female', other: 'Other' };
