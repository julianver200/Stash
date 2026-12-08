import icon from '../../../../resources/icon.svg'

export function BrandMark({ size = 48 }: { size?: number }) {
  return <img className="mark" src={icon} alt="" width={size} height={size} />
}
