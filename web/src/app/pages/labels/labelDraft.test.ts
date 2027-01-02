import { expect, test } from 'vitest'
import { label } from '../../../test-data'
import { draftErrors, draftOf, emptyDraft, emptyOption, isChanged, isReworded, moved, serverErrors, toFields, toUnnamed, withKind, withSavedIds, type LabelDraft } from './labelDraft'

const kindOfFood = label({ id: 1, name: 'Kind of food' })
const named = (...names: string[]) => names.map((name) => emptyOption(name))
const choice = (fields: Partial<LabelDraft> = {}): LabelDraft => ({
  ...emptyDraft('choice'),
  name: 'Kind',
  question: 'What is it?',
  options: named('A', 'B'),
  ...fields,
})
const refusal = (...errors: [(string | number)[], string][]) => ({ detail: errors.map(([loc, type]) => ({ loc: ['body', ...loc], type, msg: '' })) })

test('a stored label comes back as the fields it was made of', () => {
  expect(toFields(draftOf(kindOfFood))).toEqual({
    name: 'Kind of food',
    kind: 'choice',
    question: 'What kind of food is this?',
    add_tag: false,
    tag_cutoff: 80,
    options: [
      { id: 11, name: 'Base ingredient', description: 'raw or barely processed', tag_id: null },
      { id: 12, name: 'Complete dish', description: null, tag_id: null },
      { id: 13, name: 'Neither', description: null, tag_id: null },
    ],
  })
})

test('an empty draft has the options of its kind, and lacks a name and a question', () => {
  expect(emptyDraft('yes_no').options.map((o) => o.name)).toEqual(['No', 'Yes'])
  expect(draftErrors(emptyDraft('yes_no'))).toEqual({ name: { key: 'common.nameRequired' }, question: { key: 'labels.questionRequired' } })
  const draft = emptyDraft('score')
  expect(Object.keys(draftErrors(draft).rows!)).toEqual(draft.options.map((o) => String(o.key)))
})

test('texts are trimmed, names put on one line, and an empty description left out', () => {
  const [a, b] = named(' A\nlevel ', 'B')
  const fields = toFields(choice({ name: ' Kind ', question: ' What?\nReally ', options: [{ ...a!, description: '  ' }, { ...b!, description: ' b ' }] }))
  expect([fields.name, fields.question]).toEqual(['Kind', 'What?\nReally'])
  expect(fields.options).toEqual([
    { id: null, name: 'A level', description: null, tag_id: null },
    { id: null, name: 'B', description: 'b', tag_id: null },
  ])
})

test('only Yes and the options of pick one send a tag', () => {
  const tagged = (kind: LabelDraft['kind']) => {
    const draft = emptyDraft(kind)
    return toFields({ ...draft, addTag: true, options: draft.options.map((o) => ({ ...o, description: 'x', tagId: 5 })) })
  }
  expect(tagged('yes_no').options.map((o) => o.tag_id)).toEqual([null, 5])
  expect(tagged('choice').options.map((o) => o.tag_id)).toEqual([5, 5])
  const score = tagged('score')
  expect([score.add_tag, ...score.options.map((o) => [o.tag_id, o.description])]).toEqual([false, [null, null], [null, null]])
})

test('Try sends the draft without its name', () => {
  const body = toUnnamed(choice({ name: '' }))
  expect(body).not.toHaveProperty('name')
  expect(body.options).toHaveLength(2)
})

test('each limit is checked at its edge', () => {
  const long = (n: number) => 'x'.repeat(n)
  expect(draftErrors(choice({ name: long(100), question: long(1000), options: named(long(100), 'B') }))).toEqual({})
  const [a, b] = named(long(101), 'B')
  expect(draftErrors(choice({ name: long(101), question: long(1001), options: [a!, { ...b!, description: long(501) }] }))).toEqual({
    name: { key: 'labels.tooLong', named: { max: 100 } },
    question: { key: 'labels.tooLong', named: { max: 1000 } },
    rows: {
      [a!.key]: { name: { key: 'labels.tooLong', named: { max: 100 } } },
      [b!.key]: { description: { key: 'labels.tooLong', named: { max: 500 } } },
    },
  })
  expect(draftErrors({ ...choice({ options: named(long(200), 'B') }), kind: 'score' })).toEqual({})
  expect(draftErrors(choice({ name: '🍋'.repeat(100) }))).toEqual({})
  expect(draftErrors(choice({ options: named('A') })).options).toEqual({ key: 'labels.options.count', named: { min: 2, max: 20 } })
})

test('a name given twice is marked on the second one, whatever its case', () => {
  const options = named('Dish', ' dish ')
  expect(draftErrors(choice({ options })).rows).toEqual({ [options[1]!.key]: { name: { key: 'labels.options.duplicate' } } })
})

test('the cutoff is a whole percent from 1 to 100, and only counts when tags are added', () => {
  for (const cutoff of ['0', '101', '80.5', '', 'x', '-1']) {
    expect(draftErrors(choice({ addTag: true, cutoff })).cutoff?.key).toBe('labels.tags.cutoffRange')
    expect(draftErrors(choice({ addTag: false, cutoff }))).toEqual({})
    expect(toFields(choice({ cutoff })).tag_cutoff).toBe(80)
  }
  for (const cutoff of ['1', '100', ' 75 ']) expect(draftErrors(choice({ addTag: true, cutoff }))).toEqual({})
})

test('another kind has its own options, and changing back loses nothing', () => {
  const draft = choice()
  const score = withKind(draft, 'score')
  expect(score.options.map((o) => o.name)).toEqual(['', ''])
  expect(withKind(withKind(score, 'yes_no'), 'choice').options).toBe(draft.options)
})

test('moving keeps each option, with its key', () => {
  const options = named('A', 'B', 'C')
  expect(moved(options, 2, -1)).toEqual([options[0], options[2], options[1]])
  expect(moved(options, 0, 1)).toEqual([options[1], options[0], options[2]])
})

test('the draft is changed by what would be stored, not by spaces', () => {
  const draft = draftOf(kindOfFood)
  expect(isChanged(draft, kindOfFood)).toBe(false)
  expect(isChanged({ ...draft, name: 'Kind of food ' }, kindOfFood)).toBe(false)
  expect(isChanged({ ...draft, name: 'Kind' }, kindOfFood)).toBe(true)
  expect(isChanged({ ...draft, options: moved(draft.options, 0, 1) }, kindOfFood)).toBe(true)
  const tagged = { ...kindOfFood, add_tag: true }
  expect(isChanged({ ...draftOf(tagged), cutoff: '' }, tagged)).toBe(true)
})

test('a new wording is another question, or an option new, gone, renamed or described anew; not its name, tag or place', () => {
  const change = (at: number, fields: object) => ({ ...kindOfFood, options: kindOfFood.options.map((o, i) => (i === at ? { ...o, ...fields } : o)) })
  expect(isReworded(kindOfFood, { ...kindOfFood, question: 'Else?' })).toBe(true)
  expect(isReworded(kindOfFood, change(1, { name: 'Dish' }))).toBe(true)
  expect(isReworded(kindOfFood, change(1, { description: 'a meal' }))).toBe(true)
  expect(isReworded(kindOfFood, change(1, { id: 99 }))).toBe(true)
  expect(isReworded(kindOfFood, { ...kindOfFood, options: kindOfFood.options.slice(1) })).toBe(true)
  expect(isReworded(kindOfFood, { ...change(1, { tag_id: 3 }), name: 'Kind', tag_cutoff: 50 })).toBe(false)
  expect(isReworded(kindOfFood, { ...kindOfFood, options: [...kindOfFood.options].reverse() })).toBe(false)
})

test('after a save the options sent are the stored ones, and what was typed meanwhile stays', () => {
  const sent = choice()
  const typed = { ...sent, name: 'Kind 2', options: [...moved(sent.options, 0, 1), emptyOption('C')] }
  const saved = label({ id: 1, name: 'Kind', options: [11, 12].map((id) => ({ id, name: '', description: null, tag_id: null })) })
  const after = withSavedIds(typed, sent, saved)
  expect([after.name, ...after.options.map((o) => [o.name, o.id])]).toEqual(['Kind 2', ['B', 12], ['A', 11], ['C', null]])
})

test('refusals land on their fields, an option’s on the option that was sent there', () => {
  const sent = choice({ addTag: true })
  const [a, b] = sent.options
  expect(
    serverErrors(
      refusal(
        [['name'], 'name_in_use'],
        [['kind'], 'kind_fixed'],
        [['question'], 'string_too_long'],
        [['tag_cutoff'], 'less_than_equal'],
        [['options', 0, 'id'], 'unknown_option'],
        [['options', 1, 'name'], 'duplicate'],
        [['options', 1, 'tag_id'], 'unknown_tag'],
      ),
      sent,
    ),
  ).toEqual({
    name: { key: 'labels.nameInUse' },
    kind: { key: 'labels.kind.fixed' },
    question: { key: 'labels.tooLong', named: { max: 1000 } },
    cutoff: { key: 'labels.tags.cutoffRange', named: { min: 1, max: 100 } },
    rows: {
      [a!.key]: { name: { key: 'labels.options.gone' } },
      [b!.key]: { name: { key: 'labels.options.duplicate' }, tagId: { key: 'labels.tags.gone' } },
    },
  })
  expect(serverErrors(refusal([['options', 0, 'tag_id'], 'source_tag']), sent).rows).toEqual({ [a!.key]: { tagId: { key: 'labels.tags.source' } } })
})

test('a refusal with no field in sight is said of the save', () => {
  expect(serverErrors(undefined, choice())).toEqual({ save: { key: 'common.saveFailed' } })
  expect(serverErrors(refusal([['confirm'], 'bool_type']), choice())).toEqual({ save: { key: 'common.saveFailed' } })
  expect(serverErrors(refusal([['options', 0, 'tag_id'], 'unknown_tag']), choice())).toEqual({ save: { key: 'labels.tags.hiddenProblem' } })
  // No and Yes show no name field
  const yesNo = { ...emptyDraft('yes_no'), addTag: true }
  expect(serverErrors(refusal([['options', 1, 'name'], 'yes_no_options']), yesNo).rows).toEqual({ [yesNo.options[1]!.key]: { description: { key: 'labels.refused' } } })
})

test('a refusal is put on the draft as it is now: an option removed since has no row, and a tag may be out of sight', () => {
  const sent = choice({ addTag: true })
  const [a, b] = sent.options
  const error = refusal([['options', 0, 'id'], 'unknown_option'], [['options', 1, 'tag_id'], 'unknown_tag'])
  expect(serverErrors(error, sent, { ...sent, options: [b!] })).toEqual({ rows: { [b!.key]: { tagId: { key: 'labels.tags.gone' } } } })
  expect(serverErrors(error, sent, { ...sent, options: [a!], addTag: false })).toEqual({ rows: { [a!.key]: { name: { key: 'labels.options.gone' } } } })
  expect(serverErrors(error, sent, { ...sent, options: [] })).toEqual({ save: { key: 'common.saveFailed' } })
  expect(serverErrors(error, sent, { ...sent, options: [b!], addTag: false })).toEqual({ save: { key: 'labels.tags.hiddenProblem' } })
})
