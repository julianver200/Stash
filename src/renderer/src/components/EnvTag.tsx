// The environment as text (DESIGN.md env-tag): only prod and staging carry colour.
import { Badge } from '@/components/ui/badge'

export function envVariant(name = ''): 'env-prod' | 'env-staging' | 'env' {
  return /^prod/i.test(name) ? 'env-prod' : /^staging/i.test(name) ? 'env-staging' : 'env'
}

/** Kept for callers that style by class: ' prod', ' staging', or ''. */
export function envTone(name = ''): string {
  return /^prod/i.test(name) ? ' prod' : /^staging/i.test(name) ? ' staging' : ''
}

export function EnvTag({ name, srPrefix }: { name: string; srPrefix?: string }) {
  return (
    <Badge variant={envVariant(name)} className={`etag${envTone(name)}`} title={name}>
      {srPrefix ? <span className="sr-only">{srPrefix}</span> : null}
      <span className="truncate">{name}</span>
    </Badge>
  )
}
