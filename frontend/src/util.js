export const FEES = { five_rand: 5, ten_rand: 10, ais_atr: 20 };
export const LABEL = { five_rand: 'R5 raffle', ten_rand: 'R10 raffle', ais_atr: 'AIS vs ATR raffle' };
export const SHORT = { five_rand: 'R5', ten_rand: 'R10', ais_atr: 'AIS' };

export const money = (n) => 'R' + Number(n || 0).toLocaleString('en-ZA');
export const ord = (i) => {
  const n = i + 1, s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};export const fullName = (p) => `${p.name} ${p.surname}`;

// Local date as YYYY-MM-DD (the raffle day is the organiser's local day, not UTC)
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
