// The investment mandate (Averato Investment Platform, from the Messenger): the
// only text the wallet signs for it, built from the form and checked against
// what the platform sends back, byte for byte, before signing. Fixed vocabulary:
//   Averato investment mandate / Investor / Mandate / Kinds / Cities / Highest risk
//   / Longest term / At most per project / Budget / Valid until / Cancel window / Network
// (LF, no trailing newline). Anything else is not a mandate and is not signed.
export const KINDS = ['vending', 'car_wash']
export const RISKS = ['low', 'medium', 'high']
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const CITY = "[\\p{L}][\\p{L} .'-]{0,39}"
const TEXT = new RegExp(
  '^Averato investment mandate\\n' +
  `Investor: (${UUID})\\n` +
  `Mandate: (${UUID})\\n` +
  `Kinds: (any|(?:${KINDS.join('|')})(?:,(?:${KINDS.join('|')}))*)\\n` +
  `Cities: (any|${CITY}(?:,${CITY})*)\\n` +
  `Highest risk: (${RISKS.join('|')})\\n` +
  'Longest term: ([1-9][0-9]{0,2}) months\\n' +
  'At most per project: ([1-9][0-9]{0,8}) EUR\\n' +
  'Budget: ([1-9][0-9]{0,8}) EUR\\n' +
  'Valid until: (20[0-9]{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01]))\\n' +
  'Cancel window: 4 days\\n' +
  'Network: aver$', 'u')

export function readMandate(text) {
  const m = TEXT.exec(String(text ?? ''))
  if (!m) return null
  const [, investor, mandate, kinds, cities, risk, term, perProject, budget, until] = m
  if (Number(perProject) > Number(budget)) return null
  return { investor, mandate, kinds: kinds === 'any' ? 'any' : kinds.split(','), cities: cities === 'any' ? 'any' : cities.split(','),
           risk, term: Number(term), perProject: Number(perProject), budget: Number(budget), until }
}

// The phone's own build of the text, from the form, to compare with the platform's.
export function buildMandate({ investor, mandate, kinds, cities, risk, term, perProject, budget, until }) {
  const list = (v) => (v === 'any' || !v || (Array.isArray(v) && v.length === 0) ? 'any' : (Array.isArray(v) ? v : [v]).map((x) => String(x).trim()).join(','))
  return ['Averato investment mandate', `Investor: ${investor}`, `Mandate: ${mandate}`, `Kinds: ${list(kinds)}`, `Cities: ${list(cities)}`,
    `Highest risk: ${risk}`, `Longest term: ${term} months`, `At most per project: ${perProject} EUR`, `Budget: ${budget} EUR`,
    `Valid until: ${until}`, 'Cancel window: 4 days', 'Network: aver'].join('\n')
}
