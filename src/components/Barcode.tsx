import { useEffect, useRef } from 'react'
import JsBarcode from 'jsbarcode'
/** Code 128 barcode as SVG. The barcode encodes the variant code only — never a price. */
export function Barcode({ value, height = 40, width = 1.6, fontSize = 10, showText = true }: { value: string; height?: number; width?: number; fontSize?: number; showText?: boolean }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => { if (ref.current) { try { JsBarcode(ref.current, value, { format: 'CODE128', height, width, fontSize, displayValue: showText, margin: 0 }) } catch { /* invalid value */ } } }, [value, height, width, fontSize, showText])
  return <svg ref={ref} role="img" aria-label={`Barcode ${value}`} style={{ maxWidth: '100%' }} />
}
