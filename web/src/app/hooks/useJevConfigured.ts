import { api } from '../../api/client'
import { useLoad } from './useLoad'

/** Whether the server can ask Jev: null until the health check answers. An
 * answer that can't be read counts as yes, as nobody has said it is off, and
 * a run then says what is wrong itself. */
export function useJevConfigured(): boolean | null {
  const health = useLoad((signal) => api.GET('/api/health', { signal }))
  return health.data ? health.data.jev_configured : health.failed ? true : null
}
