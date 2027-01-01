import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '../../../api/client'
import { fieldErrors } from '../../../api/errors'
import type { Tag, TagFields } from '../../../api/types'
import { useT } from '../../i18n/i18n'
import { Button } from '../../ui/button/Button'
import { Field } from '../../ui/field/Field'
import { Select } from '../../ui/select/Select'
import { Sheet } from '../../ui/sheet/Sheet'

/** A new tag, from an answer's tag choice: its name and its rule for
 * recipes. Add stores it and hands it to `onCreated`. Mount it afresh (a new
 * `key`) for each opening. */
export function NewTag({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (tag: Tag) => void }) {
  const t = useT()
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [derive, setDerive] = useState<TagFields['derive']>('all')
  const [errors, setErrors] = useState<{ name?: string; save?: string }>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (errors.name) nameRef.current?.focus()
  }, [errors])

  async function add(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const typed = name.trim()
    if (!typed) return setErrors({ name: t('common.nameRequired') })
    setErrors({})
    setSaving(true)
    try {
      const { data, error } = await api.POST('/api/tags', { body: { name: typed, derive } })
      if (data) return onCreated(data)
      setErrors(fieldErrors(error).name === 'name_in_use' ? { name: t('tags.nameInUse') } : { save: t('common.saveFailed') })
    } catch {
      setErrors({ save: t('common.saveFailed') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('labels.tags.newTitle')} initialFocus={nameRef}>
      <form className="labels-new-tag" noValidate aria-busy={saving || undefined} onSubmit={(event) => void add(event)}>
        <Field label={t('common.name')} error={errors.name}>
          {(control) => (
            <input {...control} ref={nameRef} name="name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
          )}
        </Field>
        <Field label={t('tags.deriveLabel')}>
          {(control) => (
            <Select
              {...control}
              value={derive}
              options={(['all', 'any'] as const).map((value) => ({ value, label: t(`tags.derive.${value}`) }))}
              onValueChange={(value) => setDerive(value as TagFields['derive'])}
            />
          )}
        </Field>
        {errors.save ? (
          <p className="field-error" role="alert">
            {errors.save}
          </p>
        ) : null}
        <div className="sheet-actions">
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {t('labels.tags.newAdd')}
          </Button>
        </div>
      </form>
    </Sheet>
  )
}
