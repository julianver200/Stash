// Indeterminate progress (DESIGN.md components.progress): the nearby copy names what is running.
export function Progress({ label }: { label: string }) {
  return (
    <div className="progress" role="progressbar" aria-label={label} aria-busy="true">
      <span />
    </div>
  )
}
