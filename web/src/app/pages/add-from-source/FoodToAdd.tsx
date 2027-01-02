import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../../api/client'
import { fieldErrors } from '../../../api/errors'
import type { DataSourceSummary, FoodPreview, FoodSummary } from '../../../api/types'
import { useLoad, type Load } from '../../hooks/useLoad'
import { findNew } from '../../stores/productRun'
import { useT } from '../../i18n/i18n'
import { buttonClass } from '../../ui/button/Button'
import { Chip, Chips } from '../../ui/chips/Chips'
import { Field, Fieldset } from '../../ui/field/Field'
import { LoadState } from '../../ui/loadState/LoadState'
import { FoodLabels } from './FoodLabels'
import type { Corrections, FoodCorrections } from './useCorrections'

/** The tags a food gives: its food groups', then its labels'. */
const tagsOf = (preview: FoodPreview) => [...preview.groups, ...preview.label_tags]

/** The chosen food: the ingredient it would become, its name and tags to
 * change, its labels to correct, what is not copied, an earlier ingredient
 * from the same food, and Add. */
export function FoodToAdd({
  source,
  food,
  corrections: allCorrections,
  onBack,
}: {
  source: DataSourceSummary
  food: FoodSummary
  corrections: Corrections
  onBack: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  // Loaded again after each correction. What is shown meanwhile, or when that
  // fails, is known by its version to be from before it.
  const version = allCorrections.versionOf(food.id)
  const preview = useLoad(
    async (signal) => {
      const { data } = await api.GET('/api/data-sources/{key}/foods/{food_id}', {
        params: { path: { key: source.key, food_id: food.id } },
        signal,
      })
      return { data: data && { food: data, version } }
    },
    version,
    { group: food.id },
  )
  // The name as typed; until then the preview's.
  const [typedName, setTypedName] = useState<string | null>(null)
  // The tags switched off. The others are on, also one a correction brings.
  const [tagsOff, setTagsOff] = useState<ReadonlySet<number>>(() => new Set())
  const [errors, setErrors] = useState<{ name?: string; save?: string }>({})
  const [adding, setAdding] = useState(false)
  const busy = useRef(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const tagsId = useId()

  // the food takes the results' place: focus moves to its name
  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  const data = preview.data?.food
  const name = typedName ?? data?.suggested_name ?? ''
  const loadedVersion = preview.data?.version ?? 0
  const corrections = allCorrections.of(food.id, loadedVersion)
  // While the food is older than a correction its tags may be wrong.
  const wait = corrections.isSaving ? 'saving' : preview.loading ? 'loading' : loadedVersion !== version ? 'old' : null

  const toggleTag = (tagId: number) => {
    const next = new Set(tagsOff)
    if (!next.delete(tagId)) next.add(tagId)
    setTagsOff(next)
  }

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!data || busy.current || wait) return
    setErrors({})
    const typed = name.trim()
    if (!typed) {
      setErrors({ name: t('common.nameRequired') })
      nameRef.current?.focus()
      return
    }
    busy.current = true
    setAdding(true)
    try {
      const { data: added, error } = await api.POST('/api/ingredients/from-source', {
        body: {
          food_id: data.id,
          name: typed,
          tag_ids: tagsOf(data).flatMap((tag) => (tagsOff.has(tag.tag_id) ? [] : [tag.tag_id])),
        },
      })
      if (added) {
        findNew(added.id)
        void navigate(`/ingredients/${added.id}`)
        return
      }
      const byField = fieldErrors(error)
      if (byField.name === 'name_in_use') {
        setErrors({ name: t('ingredients.nameInUse') })
        nameRef.current?.focus()
      } else if (byField.food_id === 'withdrawn') {
        preview.reload() // the preview now says so, and Add is off
      } else if (Object.keys(byField).some((field) => field.startsWith('tag_ids'))) {
        setErrors({ save: t('addFromSource.tagsChanged') })
        preview.reload() // with the tags there are now
      } else {
        setErrors({ save: t('common.saveFailed') })
      }
    } catch {
      setErrors({ save: t('common.saveFailed') })
    } finally {
      busy.current = false
      setAdding(false)
    }
  }

  return (
    <section className="afs-chosen" aria-labelledby={`${tagsId}-food`}>
      <p className="afs-from">
        <span className="afs-dot" aria-hidden="true" style={{ backgroundColor: data?.source.colour ?? source.colour }} />
        {t('addFromSource.from', { source: data?.source.name ?? source.name })}
      </p>
      <h3 ref={headingRef} id={`${tagsId}-food`} className="afs-food-title" tabIndex={-1}>
        {data?.name ?? food.name}
      </h3>
      {!data ? (
        <>
          <LoadState of={preview} message={t('addFromSource.loadFoodFailed')} />
          <div className="sheet-actions">
            <button type="button" className={buttonClass({ variant: 'ghost' })} onClick={onBack}>
              {t('addFromSource.backToResults')}
            </button>
          </div>
        </>
      ) : (
        <Preview
          preview={data}
          name={name}
          tagsOff={tagsOff}
          corrections={corrections}
          reload={preview}
          wait={wait}
          errors={errors}
          adding={adding}
          nameRef={nameRef}
          onName={setTypedName}
          onToggleTag={toggleTag}
          onSubmit={add}
          onBack={onBack}
        />
      )}
    </section>
  )
}

function Preview({
  preview,
  name,
  tagsOff,
  corrections,
  reload,
  wait,
  errors,
  adding,
  nameRef,
  onName,
  onToggleTag,
  onSubmit,
  onBack,
}: {
  preview: FoodPreview
  name: string
  tagsOff: ReadonlySet<number>
  corrections: FoodCorrections
  /** The load of the preview, which may fail when it is loaded again. */
  reload: Pick<Load<unknown>, 'loading' | 'failed' | 'reload'>
  /** Why it can't be added yet: a correction is being saved, the food is
   * being loaded again, or that failed and it is older than a correction. */
  wait: 'saving' | 'loading' | 'old' | null
  errors: { name?: string; save?: string }
  adding: boolean
  nameRef: RefObject<HTMLInputElement | null>
  onName: (name: string) => void
  onToggleTag: (tagId: number) => void
  onSubmit: (event: FormEvent) => void
  onBack: () => void
}) {
  const t = useT()
  const oldId = useId()
  const tags = tagsOf(preview)
  return (
    <form className="afs-form" onSubmit={onSubmit} noValidate>
      <Field label={t('common.name')} error={errors.name}>
        {(control) => (
          <input
            {...control}
            ref={nameRef}
            className="afs-name"
            name="name"
            autoComplete="off"
            value={name}
            onChange={(event) => onName(event.target.value)}
          />
        )}
      </Field>

      <div className="afs-copied">
        <p className="sheet-preview afs-measured">{t('addFromSource.measured', { unit: preview.unit, basis: preview.basis })}</p>
        {preview.values.length > 0 ? (
          <dl className="afs-values">
            {preview.values.map((value) => (
              <div key={value.attribute_id} className="afs-value">
                <dt>{value.attribute_name}</dt>
                <dd>
                  {value.value} {value.attribute_unit}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="afs-quiet">{t('addFromSource.valuesNone')}</p>
        )}
        {preview.skipped.length > 0 ? (
          <p className="afs-skipped">{t('addFromSource.skipped', { names: preview.skipped.join(', ') })}</p>
        ) : null}
      </div>

      <FoodLabels labels={preview.labels} corrections={corrections} />

      <Fieldset legend={t('addFromSource.tags')}>
        {tags.length === 0 ? (
          <p className="afs-quiet">{t('addFromSource.noTags')}</p>
        ) : (
          <Chips>
            {tags.map((tag) => (
              <Chip key={tag.tag_id} pressed={!tagsOff.has(tag.tag_id)} onClick={() => onToggleTag(tag.tag_id)}>
                {tag.name}
              </Chip>
            ))}
          </Chips>
        )}
      </Fieldset>

      {preview.existing.length > 0 ? (
        <p className="afs-note">{t('addFromSource.duplicate', { names: preview.existing.map((e) => e.name).join(', ') })}</p>
      ) : null}
      {preview.withdrawn ? (
        <p className="afs-alert" role="alert">
          {t('addFromSource.withdrawn')}
        </p>
      ) : null}
      {reload.failed ? (
        <div id={oldId}>
          <LoadState of={reload} message={t(wait === 'old' ? 'addFromSource.reloadFailed' : 'addFromSource.loadFoodFailed')} />
        </div>
      ) : null}
      {errors.save ? (
        <p className="afs-alert" role="alert">
          {errors.save}
        </p>
      ) : null}

      <div className="sheet-actions">
        <button type="button" className={buttonClass({ variant: 'ghost' })} onClick={onBack}>
          {t('addFromSource.backToResults')}
        </button>
        <button
          type="submit"
          className={buttonClass({ variant: 'primary' })}
          disabled={preview.withdrawn}
          aria-disabled={wait ? true : undefined} // not `disabled`, which would drop the focus
          aria-busy={adding || wait === 'saving' || wait === 'loading'}
          aria-describedby={wait === 'old' ? oldId : undefined}
        >
          {t(wait === 'saving' ? 'addFromSource.waitSaving' : wait === 'loading' ? 'addFromSource.waitLoading' : 'addFromSource.add')}
        </button>
      </div>
    </form>
  )
}
