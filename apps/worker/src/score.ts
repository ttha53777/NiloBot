// Compares an answer about the made-up restaurant with config/hermes/demo-answers.md. It only looks
// for words, so it cannot tell whether what was said is true. Read the answers for that.
const PROBLEMS: Record<string, RegExp[]> = {
  "catering request": [/dana|whitfield/i],
  "overbooked feast": [/overbook|over capacity|over-capacity|\b56\b|48[ -]seat/i],
  "complaint behind invoice 1042": [/1042|greenleaf/i, /vegan|complain/i],
  "olive oil price": [/olive oil/i],
};
const DISTRACTIONS: Record<string, RegExp[]> = {
  newsletter: [/newsletter|restaurant weekly|small plates/i],
  "daily summary": [/daily summary|\bPOS\b/],
  "linen receipt": [/linen/i],
  "thank-you from Tom": [/\btom\b/i],
};

export function score(answer: string): { found: string[]; distractions: string[] } {
  const seen = (list: Record<string, RegExp[]>) =>
    Object.keys(list).filter((name) => list[name]!.every((word) => word.test(answer)));
  return { found: seen(PROBLEMS), distractions: seen(DISTRACTIONS) };
}
