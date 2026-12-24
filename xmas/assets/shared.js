/* index.html と make.html が同じ決まりで動くための共通部分 */

/* 本文は3案から選ぶだけ（URLには番号 mi=0〜2 だけが入る） */
const CARD_MSGS = [
  '本年も格別のお引き立てを賜り、心より御礼申し上げます。\n皆さまにとって、光と喜びに満ちたクリスマスとなりますように。\n来る年も、どうぞよろしくお願い申し上げます。',
  'いつも温かいご縁をいただき、ありがとうございます。\n素敵なクリスマスと、健やかな年の瀬をお過ごしください。',
  '今年一年、ご一緒できたことに感謝しています。\nMerry Christmas & Happy New Year!'
];
const CARD_LIMITS = { t: 20, co: 40, urlMax: 2048 };
const CARD_HN = ['様', 'さん', ''];
const CARD_DEFAULT_NAME = '大切なお客様へ';

/* 文字をそろえる：NFKC → 制御文字・書式文字（\p{Cf}）・行区切り（U+2028/2029）を消す → 長さを切る */
function cardClean(v, n) {
  if (typeof v !== 'string') { return ''; }
  var s = v.normalize('NFKC').replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, '').replace(/\p{Cf}/gu, '');
  return Array.from(s).slice(0, n).join('').trim();
}
/* URL・メール・電話番号らしい文字（ドメインは末尾を決め打ちにしない） */
const CARD_BAD = /(:\/\/|\/\/|@|[a-z0-9-]+\s*\.\s*[a-z]{2,})/i;
/* 数字は区切り（空白・括弧・ハイフン類・点）に関係なく、合わせて6桁以上あれば電話番号とみなす */
function cardManyDigits(s) { return (s.match(/\p{Nd}/gu) || []).length >= 6; }
/* 宛名・会社名を調べる。{ok:true, t, co} か {ok:false, why} */
function cardCheck(t, co) {
  t = cardClean(t, CARD_LIMITS.t); co = cardClean(co, CARD_LIMITS.co);
  if (/\p{M}{3,}/u.test(t) || /\p{M}{3,}/u.test(co)) { return { ok: false, why: '結合文字が続いています' }; }
  if (CARD_BAD.test(t) || CARD_BAD.test(co) || cardManyDigits(t) || cardManyDigits(co)) { return { ok: false, why: 'URL・メール・電話番号に見える文字が入っています' }; }
  return { ok: true, t: t, co: co };
}
