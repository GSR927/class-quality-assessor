// Detects whether an uploaded transcript is real English or English captions over another language
// (Zoom's English captions on a Malayalam class produce English-looking gibberish).
const COMMON = new Set(`the a an and or but to of in on at for with is are was were be been it this that you i we they he she me my your our us yes no okay ok so what which who how why when where can will do did does have has had not very good now one two three four five move moves king queen rook bishop knight pawn check mate checkmate board piece pieces next see here there then just like it's i'm don't let's come go take white black right wait time all class today please play game puzzle correct wrong try think understand clear sir ma'am mam thank thanks hello hi bye answer question let me him her them done well nice great excellent first last again also if from up out about after before square castle castling attack`.split(/\s+/));

export function englishShare(segments) {
  let total = 0, hit = 0;
  for (const s of segments) {
    for (const w of s.text.split(/\s+/)) {
      const k = w.toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, '');
      if (!k) continue;
      total++;
      if (COMMON.has(k)) hit++;
    }
  }
  return total ? hit / total : 0;
}
