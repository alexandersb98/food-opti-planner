import { useId } from 'react'
import { Link } from 'react-router'
import { useT } from '../../i18n/i18n'

/** The way to the labels, with what they are in a sentence. */
export function LabelsLink() {
  const t = useT()
  const headingId = useId()
  return (
    <section className="settings-part" aria-labelledby={headingId}>
      <h2 id={headingId} className="settings-heading">
        {t('labels.title')}
      </h2>
      <p className="settings-text serif-text">{t('labels.settingsText')}</p>
      <div className="settings-sources">
        <Link className="settings-source settings-source-plain" to="/settings/labels">
          <span className="settings-source-name">{t('labels.settingsLink')}</span>
          <span className="settings-source-chev" aria-hidden="true">
            ›
          </span>
        </Link>
      </div>
    </section>
  )
}
